/**
 * Reads and saves the projects for the /admin dashboard — to the local file in
 * dev, to GitHub in production (see lib/admin/storage). Access is checked in
 * middleware.ts.
 */

import { NextResponse } from "next/server";
import type { ProjectsData } from "@/data/projects";
import { authRequired } from "@/lib/admin/auth";
import {
  StorageError,
  githubBranch,
  loadProjects,
  saveProjects,
  storageMode,
  type PendingFile,
} from "@/lib/admin/storage";

export const dynamic = "force-dynamic";

const fail = (e: unknown) =>
  e instanceof StorageError
    ? NextResponse.json({ error: e.message }, { status: e.status })
    : NextResponse.json({ error: (e as Error).message ?? "Something went wrong" }, { status: 500 });

export async function GET() {
  try {
    const { data, version } = await loadProjects();
    const mode = storageMode();
    return NextResponse.json({
      data,
      version,
      storage: mode,
      branch: mode === "github" ? githubBranch() : undefined,
      auth: authRequired(),
    });
  } catch (e) {
    return fail(e);
  }
}

export async function PUT(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    data?: ProjectsData;
    version?: string;
    pending?: PendingFile[];
  } | null;
  const data = body?.data;

  if (!Array.isArray(data?.projects) || !Array.isArray(data?.archivedProjects)) {
    return NextResponse.json({ error: "Expected { data: { projects, archivedProjects } }" }, { status: 400 });
  }

  const all = [...data.projects, ...data.archivedProjects];
  const ids = all.map((p) => p.id);
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
  if (duplicate) {
    return NextResponse.json({ error: `Duplicate project id "${duplicate}"` }, { status: 400 });
  }
  if (all.some((p) => !p.id || !p.title?.trim())) {
    return NextResponse.json({ error: "Every project needs an id and a title" }, { status: 400 });
  }

  // Only commit uploads the saved data still uses.
  const used = JSON.stringify(data);
  const pending = (body?.pending ?? []).filter((p) => used.includes(`"/${p.path.replace(/^public\//, "")}"`));

  try {
    return NextResponse.json(await saveProjects(data, body?.version ?? "", pending));
  } catch (e) {
    return fail(e);
  }
}
