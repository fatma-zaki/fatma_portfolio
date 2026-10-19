/**
 * Where the dashboard reads and writes. Two backends, one interface:
 *
 *   local   `data/projects.json` and `public/` on this machine (npm run dev)
 *   github  the repository itself, through the GitHub API — used in production,
 *           or in dev with ADMIN_STORAGE=github. Every save is a single commit,
 *           which Vercel picks up and redeploys.
 *
 * GitHub uploads are staged: an image becomes a git blob straight away (no
 * commit, no deploy) and is only added to the tree on the next save, together
 * with the JSON. Five screenshots and an edit are one commit, one deploy.
 */

import { promises as fs } from "fs";
import path from "path";
import type { ProjectsData } from "@/data/projects";
import { isDev } from "./auth";

export type StorageMode = "local" | "github";

/** An uploaded image not yet committed — `path` is repo-relative, e.g. public/sijaf/home.png. */
export interface PendingFile {
  path: string;
  sha: string;
}

export class StorageError extends Error {
  constructor(
    message: string,
    public status = 500,
  ) {
    super(message);
  }
}

const JSON_PATH = "data/projects.json";
export const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".avif"]);
/** public/<folder>/<file> with the same rules the upload route enforces. */
const PENDING_PATH = /^public\/[A-Za-z0-9_-]+\/[a-z0-9-]+\.(png|jpe?g|webp|gif|svg|avif)$/;

export const storageMode = (): StorageMode =>
  !isDev || process.env.ADMIN_STORAGE === "github" ? "github" : "local";

/** Env values are often pasted with quotes, spaces or a trailing slash. */
const cleanEnv = (value: string | undefined) => value?.trim().replace(/^["']|["']$/g, "").trim() ?? "";

export const githubBranch = () => cleanEnv(process.env.GITHUB_BRANCH).replace(/^refs\/heads\//, "") || "master";

/**
 * `owner/name`, also accepting the forms people paste: the GitHub URL,
 * the clone URL (with .git), or `github.com/owner/name`.
 */
export const githubRepo = () =>
  cleanEnv(process.env.GITHUB_REPO)
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "")
    .replace(/^git@github\.com:/i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");

const stringify = (data: ProjectsData) => JSON.stringify(data, null, 2) + "\n";

/* --------------------------------------------------------------- projects */

export async function loadProjects(): Promise<{ data: ProjectsData; version: string }> {
  if (storageMode() === "local") {
    const raw = await fs.readFile(path.join(process.cwd(), JSON_PATH), "utf8");
    return { data: JSON.parse(raw), version: "" };
  }
  const file = await gh<{ content: string; sha: string }>(
    `/contents/${JSON_PATH}?ref=${encodeURIComponent(githubBranch())}`,
  );
  return {
    data: JSON.parse(Buffer.from(file.content, "base64").toString("utf8")),
    version: file.sha,
  };
}

/**
 * `version` is the projects.json blob the editor started from; if the file has
 * changed on GitHub since, the save is refused rather than silently overwriting it.
 */
export async function saveProjects(
  data: ProjectsData,
  version: string,
  pending: PendingFile[],
): Promise<{ version: string; commitUrl?: string }> {
  if (storageMode() === "local") {
    await fs.writeFile(path.join(process.cwd(), JSON_PATH), stringify(data), "utf8");
    return { version: "" };
  }

  for (const p of pending) {
    if (!PENDING_PATH.test(p.path) || !/^[0-9a-f]{40}$/.test(p.sha)) {
      throw new StorageError(`Invalid upload "${p.path}"`, 400);
    }
  }

  const branch = encodeURIComponent(githubBranch());
  const ref = await gh<{ object: { sha: string } }>(`/git/ref/heads/${branch}`);
  const head = ref.object.sha;

  const currentJson = await gh<{ sha: string }>(`/contents/${JSON_PATH}?ref=${head}`);
  if (currentJson.sha !== version) {
    throw new StorageError(
      "projects.json changed on GitHub since you opened the dashboard. Reload to get the latest version, then redo your edit.",
      409,
    );
  }

  const headCommit = await gh<{ tree: { sha: string } }>(`/git/commits/${head}`);
  const jsonBlob = await gh<{ sha: string }>(`/git/blobs`, {
    method: "POST",
    body: { content: stringify(data), encoding: "utf-8" },
  });
  const tree = await gh<{ sha: string }>(`/git/trees`, {
    method: "POST",
    body: {
      base_tree: headCommit.tree.sha,
      tree: [
        { path: JSON_PATH, mode: "100644", type: "blob", sha: jsonBlob.sha },
        ...pending.map((p) => ({ path: p.path, mode: "100644", type: "blob", sha: p.sha })),
      ],
    },
  });

  const added = pending.length ? ` (+${pending.length} image${pending.length > 1 ? "s" : ""})` : "";
  const commit = await gh<{ sha: string; html_url: string }>(`/git/commits`, {
    method: "POST",
    body: { message: `Update projects from dashboard${added}`, tree: tree.sha, parents: [head] },
  });
  await gh(`/git/refs/heads/${branch}`, { method: "PATCH", body: { sha: commit.sha } });

  return { version: jsonBlob.sha, commitUrl: commit.html_url };
}

/* ----------------------------------------------------------------- images */

/**
 * Stores an image under public/<folder>/ with a name not already taken.
 * `reserved` lists srcs uploaded earlier this session but not yet committed.
 */
export async function storeImage(
  folder: string,
  baseName: string,
  ext: string,
  bytes: Buffer,
  reserved: string[],
): Promise<{ src: string; pending?: PendingFile }> {
  const taken = async (name: string) => {
    if (reserved.includes(`/${folder}/${name}`)) return true;
    if (storageMode() === "local") return exists(path.join(process.cwd(), "public", folder, name));
    return githubExists(`public/${folder}/${name}`);
  };

  let name = `${baseName}${ext}`;
  for (let n = 2; await taken(name); n++) name = `${baseName}-${n}${ext}`;
  const src = `/${folder}/${name}`;

  if (storageMode() === "local") {
    const dir = path.join(process.cwd(), "public", folder);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), bytes);
    return { src };
  }

  const blob = await gh<{ sha: string }>(`/git/blobs`, {
    method: "POST",
    body: { content: bytes.toString("base64"), encoding: "base64" },
  });
  return { src, pending: { path: `public/${folder}/${name}`, sha: blob.sha } };
}

/**
 * Raw bytes of a committed image, straight from GitHub — lets the dashboard
 * preview images that are committed but not yet live on the current deploy.
 */
export async function readImage(src: string): Promise<Response> {
  const res = await ghFetch(
    `/contents/public${src.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(githubBranch())}`,
    { headers: { Accept: "application/vnd.github.raw" } },
  );
  if (!res.ok) throw new StorageError("Image not found", res.status === 404 ? 404 : 502);
  return res;
}

/* ----------------------------------------------------------------- github */

function githubConfig() {
  const token = cleanEnv(process.env.GITHUB_TOKEN);
  const repo = githubRepo();
  if (!token || !repo) {
    throw new StorageError("GitHub storage isn't configured — set GITHUB_TOKEN and GITHUB_REPO.", 503);
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new StorageError(
      `GITHUB_REPO should look like "owner/name", e.g. "fatma-zaki/fatma_portfolio" — got "${repo}".`,
      503,
    );
  }
  return { token, repo };
}

async function ghFetch(
  endpoint: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const { token, repo } = githubConfig();
  return fetch(`https://api.github.com/repos/${repo}${endpoint}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
}

async function gh<T = unknown>(
  endpoint: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const res = await ghFetch(endpoint, init);
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    const hint =
      res.status === 401 || res.status === 403
        ? " — check GITHUB_TOKEN and that it has Contents: read & write on this repo"
        : res.status === 404
          ? ` — looked for repo "${githubRepo()}" on branch "${githubBranch()}". Check GITHUB_REPO and GITHUB_BRANCH (for a private repo, also that the token has access to it)`
          : "";
    throw new StorageError(`GitHub ${res.status}${hint}. ${detail.slice(0, 200)}`, 502);
  }
  return res.json() as Promise<T>;
}

async function githubExists(repoPath: string) {
  const res = await ghFetch(`/contents/${repoPath}?ref=${encodeURIComponent(githubBranch())}`, {
    method: "HEAD",
  });
  return res.ok;
}

async function exists(p: string) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
