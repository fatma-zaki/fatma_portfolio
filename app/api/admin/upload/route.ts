/**
 * Saves a screenshot from the /admin dashboard into `public/<folder>/` — on
 * disk in dev, staged on GitHub in production (committed with the next save).
 */

import path from "path";
import { NextResponse } from "next/server";
import { IMAGE_EXTENSIONS, StorageError, storeImage } from "@/lib/admin/storage";

export const dynamic = "force-dynamic";

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export async function POST(request: Request) {
  const form = await request.formData();
  const file = form.get("file");
  const folder = String(form.get("folder") ?? "");
  const reserved = JSON.parse(String(form.get("reserved") ?? "[]")) as string[];

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file" }, { status: 400 });
  }
  if (!/^[A-Za-z0-9_-]+$/.test(folder)) {
    return NextResponse.json({ error: "Folder may only use letters, numbers, - and _" }, { status: 400 });
  }

  const ext = path.extname(file.name).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(ext)) {
    return NextResponse.json({ error: `Unsupported file type "${ext}"` }, { status: 400 });
  }

  try {
    const base = slug(path.basename(file.name, ext)) || "image";
    const bytes = Buffer.from(await file.arrayBuffer());
    return NextResponse.json(await storeImage(folder, base, ext, bytes, reserved));
  } catch (e) {
    const status = e instanceof StorageError ? e.status : 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
