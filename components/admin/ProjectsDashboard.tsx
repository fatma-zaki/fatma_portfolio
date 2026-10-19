"use client";

/**
 * Dashboard for the Projects section. Edits `data/projects.json` through the
 * API routes in `app/api/admin` and uploads screenshots into `/public` — image
 * sizes are measured on the way in, so nothing has to be typed by hand.
 *
 * Locally a save rewrites the file and the dev server hot-reloads. In
 * production a save is one GitHub commit (JSON + any new images) and the live
 * site updates when Vercel finishes redeploying.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  ExternalLink,
  ImagePlus,
  LogOut,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  GalleryImage,
  Project,
  ProjectVisual,
  ProjectsData,
  Screenshot,
} from "@/data/projects";
import { cn } from "@/lib/utils";
import { DialogProvider, useDialogs } from "./Dialogs";

type ListKey = keyof ProjectsData;
type Selection = { list: ListKey; index: number } | null;
type CardMode = "shots" | "image" | "visual" | "none";

const VISUALS: ProjectVisual[] = ["golink", "boh", "awar", "commerce"];

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const cardMode = (p: Project): CardMode =>
  p.shots ? "shots" : p.image !== undefined ? "image" : p.visual ? "visual" : "none";

/** Folder the project's images already live in, else one named after its id. */
const imageFolder = (p: Project) => {
  const src = p.shots?.desktop.src ?? p.image ?? p.gallery?.[0]?.src;
  const fromSrc = src?.split("/").filter(Boolean)[0];
  return fromSrc && src!.split("/").filter(Boolean).length > 1 ? fromSrc : p.id || "project";
};

/** Drops empty optional fields and keeps keys in the order the type lists them. */
function normalize(p: Project): Project {
  return {
    id: p.id.trim(),
    category: p.category.trim(),
    scope: p.scope.trim(),
    title: p.title.trim(),
    ...(p.titleAccent?.trim() ? { titleAccent: p.titleAccent.trim() } : {}),
    description: p.description.trim(),
    techStack: p.techStack.map((t) => t.trim()).filter(Boolean),
    ...(p.shots?.desktop.src ? { shots: p.shots.mobile?.src ? p.shots : { desktop: p.shots.desktop } } : {}),
    ...(p.image ? { image: p.image } : {}),
    ...(p.visual ? { visual: p.visual } : {}),
    ...(p.gallery?.length ? { gallery: p.gallery } : {}),
    ...(p.liveUrl?.trim() ? { liveUrl: p.liveUrl.trim() } : {}),
    ...(p.caseStudyUrl?.trim() ? { caseStudyUrl: p.caseStudyUrl.trim() } : {}),
  };
}

function measure(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error(`Couldn't load ${url}`));
    img.src = url;
  });
}

/** Committed-but-not-deployed images are served from GitHub through this route. */
const proxied = (src: string) => `/api/admin/image?src=${encodeURIComponent(src)}`;

/** Fetch for the admin API: JSON in/out, and a signed-out session goes back to the login page. */
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (res.status === 401) {
    window.location.href = "/admin/login";
    throw new Error("Signed out");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json as T;
}

/**
 * Vercel caps request bodies at 4.5 MB. Bigger screenshots are re-encoded as
 * WebP (keeps transparency) and, if still too big, scaled down until they fit.
 */
const MAX_UPLOAD = 4_000_000;
async function fitForUpload(file: File): Promise<File> {
  if (file.size <= MAX_UPLOAD || file.type === "image/svg+xml" || file.type === "image/gif") return file;
  const bitmap = await createImageBitmap(file);
  const name = file.name.replace(/\.[^.]+$/, "") + ".webp";
  for (let scale = 1; scale > 0.2; scale *= 0.8) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.9));
    if (blob && blob.size <= MAX_UPLOAD) return new File([blob], name, { type: "image/webp" });
  }
  throw new Error(`${file.name} is too large to upload`);
}

interface UploadResult {
  src: string;
  pending?: PendingFile;
}

interface PendingFile {
  path: string;
  sha: string;
}

/** Shared with the image fields, so they don't need the dashboard's state threaded through. */
const AdminContext = createContext<{
  github: boolean;
  upload: (file: File, folder: string) => Promise<Screenshot>;
  previews: Map<string, string>;
}>({ github: false, upload: async () => Promise.reject(), previews: new Map() });

/**
 * An image preview that works before the image is live: a fresh upload shows
 * from memory, a committed-but-not-deployed one falls back to GitHub.
 */
function Thumb({ src, className }: { src: string; className?: string }) {
  const { github, previews } = useContext(AdminContext);
  const [url, setUrl] = useState(previews.get(src) ?? src);
  useEffect(() => setUrl(previews.get(src) ?? src), [src, previews]);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      className={className}
      onError={() => github && url === src && setUrl(proxied(src))}
    />
  );
}

const emptyProject = (): Project => ({
  id: "",
  category: "",
  scope: "",
  title: "",
  description: "",
  techStack: [],
});

/* -------------------------------------------------------------------------- */

interface LoadResponse {
  data: ProjectsData;
  version: string;
  storage: "local" | "github";
  branch?: string;
  auth: boolean;
}

/**
 * Problems worth stopping a save for. `blocking` ones the server would reject;
 * `warnings` are allowed but probably unintended.
 */
function review(data: ProjectsData) {
  const blocking: { text: string; list: ListKey; index: number }[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  (["projects", "archivedProjects"] as ListKey[]).forEach((list) =>
    data[list].forEach((p, index) => {
      const name = p.title || "Untitled project";
      if (!p.title) blocking.push({ text: "A project has no title.", list, index });
      else if (!p.id) blocking.push({ text: `“${name}” has no ID.`, list, index });
      else if (seen.has(p.id)) blocking.push({ text: `Two projects use the ID “${p.id}”.`, list, index });
      seen.add(p.id);
      if (list === "archivedProjects") return;
      const missing = [
        !p.category && "category",
        !p.description && "description",
        !p.techStack.length && "tech stack",
      ].filter(Boolean);
      if (missing.length) warnings.push(`${name}: no ${missing.join(", ")}`);
    }),
  );
  return { blocking, warnings };
}

export function ProjectsDashboard() {
  return (
    <DialogProvider>
      <Dashboard />
    </DialogProvider>
  );
}

function Dashboard() {
  const { confirm, notify } = useDialogs();
  const [data, setData] = useState<ProjectsData | null>(null);
  const [meta, setMeta] = useState<Omit<LoadResponse, "data"> | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [selection, setSelection] = useState<Selection>(null);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  /** Guards against a second save (e.g. Ctrl+S) while the first is still deciding. */
  const savingRef = useRef(false);
  /** Ids typed by hand stop following the title. */
  const [idLocked, setIdLocked] = useState(true);
  /** GitHub uploads staged as blobs, committed with the next save. */
  const pending = useRef<PendingFile[]>([]);
  const previews = useRef(new Map<string, string>()).current;
  const github = meta?.storage === "github";

  useEffect(() => {
    api<LoadResponse>("/api/admin/projects")
      .then(({ data: d, ...rest }) => {
        setData(d);
        setMeta(rest);
        setSaved(JSON.stringify(d));
        if (d.projects.length) setSelection({ list: "projects", index: 0 });
      })
      .catch((e) => setLoadError(`Couldn't load projects — ${(e as Error).message}`));
  }, []);

  const upload = useCallback(
    async (original: File, folder: string): Promise<Screenshot> => {
      const file = github ? await fitForUpload(original) : original;
      const local = URL.createObjectURL(file);
      const size = await measure(local);
      const form = new FormData();
      form.append("file", file);
      form.append("folder", folder);
      form.append("reserved", JSON.stringify(pending.current.map((p) => p.path.replace(/^public/, ""))));
      try {
        const result = await api<UploadResult>("/api/admin/upload", { method: "POST", body: form });
        if (result.pending) pending.current.push(result.pending);
        previews.set(result.src, local);
        return { src: result.src, ...size };
      } catch (e) {
        URL.revokeObjectURL(local);
        throw e;
      }
    },
    [github, previews],
  );

  const dirty = data !== null && JSON.stringify(data) !== saved;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = useCallback(async () => {
    if (!data || !meta || savingRef.current || JSON.stringify(data) === saved) return;
    const clean: ProjectsData = {
      projects: data.projects.map(normalize),
      archivedProjects: data.archivedProjects.map(normalize),
    };

    const { blocking, warnings } = review(clean);
    if (blocking.length) {
      setSelection({ list: blocking[0].list, index: blocking[0].index });
      notify({ kind: "error", text: `Can't save yet — ${blocking[0].text}` });
      return;
    }

    savingRef.current = true;
    if (
      warnings.length &&
      !(await confirm({
        tone: "warning",
        title: "Some details are missing",
        message: (
          <>
            <ul className="list-disc space-y-1 pl-5">
              {warnings.slice(0, 5).map((w) => (
                <li key={w}>{w}</li>
              ))}
              {warnings.length > 5 && <li>…and {warnings.length - 5} more</li>}
            </ul>
            <p className="mt-3">These cards will show up with gaps on the site.</p>
          </>
        ),
        confirmLabel: "Save anyway",
        cancelLabel: "Keep editing",
      }))
    ) {
      savingRef.current = false;
      return;
    }

    setSaving(true);
    try {
      const result = await api<{ version: string; commitUrl?: string }>("/api/admin/projects", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: clean, version: meta.version, pending: pending.current }),
      });
      pending.current = [];
      setMeta({ ...meta, version: result.version });
      setData(clean);
      setSaved(JSON.stringify(clean));
      if (result.commitUrl) {
        notify({
          kind: "success",
          text: "Committed — the live site updates in about a minute.",
          href: result.commitUrl,
          hrefLabel: "View commit",
        });
      } else {
        notify({ kind: "success", text: "Saved — the site reloads with your changes." });
      }
    } catch (e) {
      notify({ kind: "error", text: (e as Error).message });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [data, meta, saved, confirm, notify]);

  const logout = async () => {
    if (
      dirty &&
      !(await confirm({
        tone: "warning",
        title: "Sign out without saving?",
        message: "Your unsaved changes will be lost.",
        confirmLabel: "Sign out",
        cancelLabel: "Stay",
      }))
    ) {
      return;
    }
    await fetch("/api/admin/login", { method: "DELETE" });
    window.location.href = "/admin/login";
  };

  // Ctrl/Cmd + S saves.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const current = selection && data ? data[selection.list][selection.index] : null;

  const updateCurrent = (patch: Partial<Project> | ((p: Project) => Project)) => {
    if (!selection) return;
    setData((d) => {
      if (!d) return d;
      const list = [...d[selection.list]];
      const p = list[selection.index];
      list[selection.index] = typeof patch === "function" ? patch(p) : { ...p, ...patch };
      return { ...d, [selection.list]: list };
    });
  };

  const select = (list: ListKey, index: number) => {
    setSelection({ list, index });
    setIdLocked(true);
  };

  const addProject = () => {
    if (!data) return;
    setData({ ...data, projects: [...data.projects, emptyProject()] });
    setSelection({ list: "projects", index: data.projects.length });
    setIdLocked(false);
  };

  const move = (list: ListKey, index: number, delta: number) => {
    if (!data) return;
    const to = index + delta;
    const items = [...data[list]];
    if (to < 0 || to >= items.length) return;
    [items[index], items[to]] = [items[to], items[index]];
    setData({ ...data, [list]: items });
    if (selection?.list === list && selection.index === index) setSelection({ list, index: to });
    else if (selection?.list === list && selection.index === to) setSelection({ list, index });
  };

  const transfer = (from: ListKey, index: number) => {
    if (!data) return;
    const to: ListKey = from === "projects" ? "archivedProjects" : "projects";
    const item = data[from][index];
    setData({
      ...data,
      [from]: data[from].filter((_, i) => i !== index),
      [to]: [...data[to], item],
    });
    setSelection({ list: to, index: data[to].length });
  };

  const remove = async (list: ListKey, index: number) => {
    if (!data) return;
    const p = data[list][index];
    const name = p.title || "Untitled project";
    const ok = await confirm({
      tone: "danger",
      title: `Delete “${name}”?`,
      message: (
        <>
          It&apos;s removed from the dashboard now and from the site when you save. Its images stay in{" "}
          <code className="font-tech text-xs text-gold-ink">/public</code>.
          {list === "projects" && " To just hide it, use Archive instead."}
        </>
      ),
      confirmLabel: "Delete project",
    });
    if (!ok) return;
    setData((d) => d && { ...d, [list]: d[list].filter((_, i) => i !== index) });
    setSelection(null);
    notify({ kind: "info", text: `“${name}” deleted — save to apply.` });
  };

  const duplicateId = useMemo(() => {
    if (!data || !current) return false;
    return (
      [...data.projects, ...data.archivedProjects].filter((p) => p.id && p.id === current.id).length > 1
    );
  }, [data, current]);

  if (!data || !meta) {
    return (
      <Shell>
        <p className={cn("p-10", loadError ? "text-danger" : "text-secondary")}>{loadError || "Loading projects…"}</p>
      </Shell>
    );
  }

  return (
    <AdminContext.Provider value={{ github, upload, previews }}>
    <Shell>
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1">
            <p className="font-tech text-[11px] uppercase tracking-[0.2em] text-gold-ink">
              {github ? `Saves to GitHub · ${meta.branch}` : "Saves to this computer"}
            </p>
            <h1 className="font-display text-lg text-primary">Projects dashboard</h1>
          </div>
          <a
            href="/#projects"
            target="_blank"
            className="hidden items-center gap-1.5 rounded-brand border border-line px-3 py-2 text-sm text-secondary hover:text-primary sm:inline-flex"
          >
            View site <ExternalLink size={14} />
          </a>
          <button
            onClick={save}
            disabled={!dirty || saving}
            className="inline-flex items-center gap-2 rounded-brand bg-gold px-4 py-2 text-sm font-semibold text-abyss
                       transition disabled:cursor-not-allowed disabled:opacity-40"
            title="Save (Ctrl+S)"
          >
            <Save size={16} />
            {saving ? (github ? "Committing…" : "Saving…") : dirty ? "Save changes" : "Saved"}
          </button>
          {meta.auth && (
            <button
              onClick={logout}
              aria-label="Sign out"
              title="Sign out"
              className="grid h-9 w-9 place-items-center rounded-brand border border-line text-secondary hover:text-primary"
            >
              <LogOut size={15} />
            </button>
          )}
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[300px_1fr]">
        {/* ---------------------------------------------------------------- list */}
        <aside className="space-y-6 lg:sticky lg:top-24 lg:self-start">
          <button
            onClick={addProject}
            className="flex w-full items-center justify-center gap-2 rounded-card border border-dashed border-gold/50
                       px-4 py-3 text-sm font-medium text-gold-ink hover:bg-gold/10"
          >
            <Plus size={16} /> New project
          </button>

          <ProjectList
            label="On the site"
            hint="Order = order on the page. The first one is the wide featured card."
            list="projects"
            items={data.projects}
            selection={selection}
            onSelect={(index) => select("projects", index)}
            onMove={move}
          />
          <ProjectList
            label="Archived"
            hint="Kept, but hidden from the site."
            list="archivedProjects"
            items={data.archivedProjects}
            selection={selection}
            onSelect={(index) => select("archivedProjects", index)}
            onMove={move}
          />
        </aside>

        {/* -------------------------------------------------------------- editor */}
        {current && selection ? (
          <Editor
            key={`${selection.list}-${selection.index}`}
            project={current}
            archived={selection.list === "archivedProjects"}
            duplicateId={duplicateId}
            idLocked={idLocked}
            onIdLock={() => setIdLocked(true)}
            onChange={updateCurrent}
            onTransfer={() => transfer(selection.list, selection.index)}
            onDelete={() => remove(selection.list, selection.index)}
            onError={(t) => notify({ kind: "error", text: t })}
          />
        ) : (
          <div className="grid min-h-[300px] place-items-center rounded-card border border-line bg-surface/60 p-10 text-center text-secondary">
            Pick a project on the left, or add a new one.
          </div>
        )}
      </div>
    </Shell>
    </AdminContext.Provider>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-abyss font-body text-primary">{children}</div>;
}

/* -------------------------------------------------------------------------- */

function ProjectList(props: {
  label: string;
  hint: string;
  list: ListKey;
  items: Project[];
  selection: Selection;
  onSelect: (index: number) => void;
  onMove: (list: ListKey, index: number, delta: number) => void;
}) {
  const { label, hint, list, items, selection, onSelect, onMove } = props;
  return (
    <section>
      <h2 className="font-tech text-[11px] uppercase tracking-[0.2em] text-muted">
        {label} <span className="text-secondary">({items.length})</span>
      </h2>
      <p className="mb-2 mt-1 text-xs text-muted">{hint}</p>
      {items.length === 0 ? (
        <p className="rounded-brand border border-line px-3 py-2 text-sm text-muted">None</p>
      ) : (
        <ol className="space-y-1.5">
          {items.map((p, i) => {
            const active = selection?.list === list && selection.index === i;
            const thumb = p.shots?.desktop.src ?? p.image ?? p.gallery?.[0]?.src;
            return (
              <li
                key={i}
                className={cn(
                  "group flex items-center gap-2 rounded-brand border p-1.5 pr-1 transition",
                  active ? "border-gold/60 bg-gold/10" : "border-line bg-surface/60 hover:border-line-strong",
                )}
              >
                <button onClick={() => onSelect(i)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                  <span className="grid h-9 w-12 shrink-0 place-items-center overflow-hidden rounded bg-elevated">
                    {thumb ? (
                      <Thumb src={thumb} className="h-full w-full object-cover" />
                    ) : (
                      <span className="font-tech text-[10px] text-muted">
                        {list === "projects" ? String(i + 1).padStart(2, "0") : "—"}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-primary">
                      {p.title || <em className="text-muted">Untitled</em>}
                    </span>
                    <span className="block truncate text-xs text-muted">{p.category || "No category"}</span>
                  </span>
                </button>
                <span className="flex flex-col">
                  <IconButton label="Move up" disabled={i === 0} onClick={() => onMove(list, i, -1)}>
                    <ArrowUp size={13} />
                  </IconButton>
                  <IconButton label="Move down" disabled={i === items.length - 1} onClick={() => onMove(list, i, 1)}>
                    <ArrowDown size={13} />
                  </IconButton>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */

function Editor(props: {
  project: Project;
  archived: boolean;
  duplicateId: boolean;
  idLocked: boolean;
  onIdLock: () => void;
  onChange: (patch: Partial<Project> | ((p: Project) => Project)) => void;
  onTransfer: () => void;
  onDelete: () => void;
  onError: (text: string) => void;
}) {
  const { project: p, archived, duplicateId, idLocked, onIdLock, onChange, onTransfer, onDelete, onError } = props;
  const folder = imageFolder(p);
  const mode = cardMode(p);

  const setMode = (m: CardMode) =>
    onChange((prev) => {
      const { shots, image, visual, ...rest } = prev;
      if (m === "shots") return { ...rest, shots: shots ?? { desktop: { src: "", width: 0, height: 0 } } };
      if (m === "image") return { ...rest, image: image ?? "" };
      if (m === "visual") return { ...rest, visual: visual ?? "awar" };
      return rest;
    });


  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="min-w-0 flex-1 truncate font-display text-2xl">
          {p.titleAccent && p.title.startsWith(p.titleAccent) ? (
            <>
              <span className="text-gold-ink">{p.titleAccent}</span>
              {p.title.slice(p.titleAccent.length)}
            </>
          ) : (
            p.title || <span className="text-muted">Untitled project</span>
          )}
        </h2>
        <button
          onClick={onTransfer}
          className="inline-flex items-center gap-1.5 rounded-brand border border-line px-3 py-1.5 text-sm text-secondary hover:text-primary"
        >
          {archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
          {archived ? "Show on site" : "Archive"}
        </button>
        <button
          onClick={onDelete}
          className="inline-flex items-center gap-1.5 rounded-brand border border-danger/40 px-3 py-1.5 text-sm text-danger hover:bg-danger/10"
        >
          <Trash2 size={15} /> Delete
        </button>
      </div>

      <Panel title="Basics">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" required>
            <input
              className={inputCls}
              value={p.title}
              placeholder="TaskFlow"
              onChange={(e) =>
                onChange(idLocked ? { title: e.target.value } : { title: e.target.value, id: slugify(e.target.value) })
              }
            />
          </Field>
          <Field label="Gold part of the title" hint={`Optional — the leading word set in gold, e.g. "Task" in TaskFlow.`}>
            <input
              className={inputCls}
              value={p.titleAccent ?? ""}
              onChange={(e) => onChange({ titleAccent: e.target.value })}
            />
          </Field>
          <Field label="Category" required>
            <input
              className={inputCls}
              value={p.category}
              placeholder="Task Management"
              onChange={(e) => onChange({ category: e.target.value })}
            />
          </Field>
          <Field label="Scope" hint="What you built, e.g. Web + Mobile + Backend">
            <input
              className={inputCls}
              value={p.scope}
              placeholder="Web + Backend"
              onChange={(e) => onChange({ scope: e.target.value })}
            />
          </Field>
          <Field
            label="ID"
            required
            hint={duplicateId ? undefined : "Used internally. Follows the title until you edit it."}
            error={duplicateId ? "Another project already uses this ID" : undefined}
          >
            <input
              className={cn(inputCls, "font-tech")}
              value={p.id}
              onChange={(e) => {
                onIdLock();
                onChange({ id: slugify(e.target.value) });
              }}
            />
          </Field>
        </div>
        <Field label="Description" required hint={`${p.description.length} characters · 1–2 sentences reads best on the card`}>
          <textarea
            className={cn(inputCls, "min-h-[110px] resize-y")}
            value={p.description}
            onChange={(e) => onChange({ description: e.target.value })}
          />
        </Field>
        <Field group label="Tech stack" hint="Type and press Enter or comma. Drag order = shown order.">
          <TagInput value={p.techStack} onChange={(techStack) => onChange({ techStack })} />
        </Field>
      </Panel>

      <Panel title="Links">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Live site URL">
            <input
              className={inputCls}
              type="url"
              placeholder="https://…"
              value={p.liveUrl ?? ""}
              onChange={(e) => onChange({ liveUrl: e.target.value })}
            />
          </Field>
          <Field label="Case study URL" hint="If set, the card's main button opens this.">
            <input
              className={inputCls}
              type="url"
              placeholder="https://…"
              value={p.caseStudyUrl ?? ""}
              onChange={(e) => onChange({ caseStudyUrl: e.target.value })}
            />
          </Field>
        </div>
      </Panel>

      <Panel
        title="Card visual"
        description={
          <>
            Uploads go to <code className="font-tech text-gold-ink">/public/{folder}/</code>
          </>
        }
      >
        <div className="flex flex-wrap gap-1 rounded-brand border border-line bg-abyss/40 p-1">
          {(
            [
              ["shots", "Desktop + phone"],
              ["image", "Single image"],
              ["visual", "Coded mockup"],
              ["none", "None"],
            ] as [CardMode, string][]
          ).map(([m, label]) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={cn(
                "flex-1 whitespace-nowrap rounded px-3 py-1.5 text-sm transition",
                mode === m ? "bg-gold text-abyss font-semibold" : "text-secondary hover:text-primary",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === "shots" && (
          <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
            <ImageField
              label="Desktop window"
              hint="Transparent PNG cut-out works best"
              value={p.shots?.desktop}
              folder={folder}
              onError={onError}
              onChange={(desktop) =>
                onChange((prev) => ({ ...prev, shots: { ...prev.shots, desktop: desktop ?? emptyShot() } }))
              }
            />
            <ImageField
              label="Phone (optional)"
              value={p.shots?.mobile}
              folder={folder}
              onError={onError}
              tall
              onChange={(mobile) =>
                onChange((prev) => ({
                  ...prev,
                  shots: { desktop: prev.shots?.desktop ?? emptyShot(), ...(mobile ? { mobile } : {}) },
                }))
              }
            />
          </div>
        )}

        {mode === "image" && (
          <ImageField
            label="Cover image"
            value={p.image ? { src: p.image, width: 0, height: 0 } : undefined}
            folder={folder}
            onError={onError}
            onChange={(shot) => onChange({ image: shot?.src ?? "" })}
          />
        )}

        {mode === "visual" && (
          <Field label="Mockup" hint="One of the coded product mockups in ProjectVisuals.tsx">
            <select
              className={inputCls}
              value={p.visual}
              onChange={(e) => onChange({ visual: e.target.value as ProjectVisual })}
            >
              {VISUALS.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        )}

        {mode === "none" && (
          <p className="text-sm text-muted">The card shows the neutral blueprint plate.</p>
        )}
      </Panel>

      <Panel
        title="Gallery"
        description="Screens shown when the card is clicked. With no screens the card isn't clickable."
      >
        <GalleryEditor
          items={p.gallery ?? []}
          folder={folder}
          onError={onError}
          onChange={(gallery) => onChange({ gallery })}
          suggestions={[p.shots?.desktop, p.shots?.mobile].filter(
            (s): s is Screenshot => !!s?.src && !(p.gallery ?? []).some((g) => g.src === s.src),
          )}
        />
      </Panel>
    </div>
  );
}

const emptyShot = (): Screenshot => ({ src: "", width: 0, height: 0 });

/* -------------------------------------------------------------------------- */

function ImageField(props: {
  label: string;
  hint?: string;
  value?: Screenshot;
  folder: string;
  tall?: boolean;
  onChange: (value: Screenshot | undefined) => void;
  onError: (text: string) => void;
}) {
  const { label, hint, value, folder, tall, onChange, onError } = props;
  const { upload, github } = useContext(AdminContext);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(value?.src ?? "");
  useEffect(() => setDraft(value?.src ?? ""), [value?.src]);

  const handleFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      onChange(await upload(file, folder));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const commitPath = async () => {
    const src = draft.trim();
    if (src === (value?.src ?? "")) return;
    if (!src) return onChange(undefined);
    try {
      const size = await measure(src).catch((e) => (github ? measure(proxied(src)) : Promise.reject(e)));
      onChange({ src, ...size });
    } catch (e) {
      onError((e as Error).message);
    }
  };

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-secondary">{label}</p>
      <DropZone onFile={handleFile} busy={busy} className={tall ? "aspect-[9/16] max-h-[260px]" : "aspect-video"}>
        {value?.src ? (
          <Thumb src={value.src} className="h-full w-full object-contain" />
        ) : null}
      </DropZone>
      <div className="flex gap-2">
        <input
          className={cn(inputCls, "font-tech text-xs")}
          placeholder="/folder/image.png"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitPath}
          onKeyDown={(e) => e.key === "Enter" && commitPath()}
        />
        {value?.src && (
          <IconButton label="Remove image" onClick={() => onChange(undefined)}>
            <X size={15} />
          </IconButton>
        )}
      </div>
      <p className="text-xs text-muted">
        {value?.width ? `${value.width} × ${value.height}px` : null}
        {value?.width && hint ? " · " : null}
        {hint}
      </p>
    </div>
  );
}

/** Click or drop to upload. Children render the current preview. */
function DropZone(props: {
  onFile: (file?: File) => void;
  onFiles?: (files: File[]) => void;
  busy?: boolean;
  multiple?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const { onFile, onFiles, busy, multiple, className, children } = props;
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const take = (list: FileList | null) => {
    const files = Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));
    if (multiple && onFiles) onFiles(files);
    else onFile(files[0]);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files);
      }}
      className={cn(
        "group relative grid w-full cursor-pointer place-items-center overflow-hidden rounded-card border border-dashed bg-abyss/40 transition",
        over ? "border-gold bg-gold/10" : "border-line-strong hover:border-gold/60",
        className,
      )}
    >
      {children}
      <div
        className={cn(
          "absolute inset-0 grid place-items-center text-center text-sm transition",
          children ? "bg-abyss/70 opacity-0 group-hover:opacity-100" : "",
          busy && "opacity-100 bg-abyss/70",
        )}
      >
        <span className="flex flex-col items-center gap-1.5 px-4 text-secondary">
          {busy ? (
            "Uploading…"
          ) : (
            <>
              {multiple ? <ImagePlus size={20} /> : <Upload size={20} />}
              <span>
                {multiple ? "Drop screenshots here" : children ? "Replace image" : "Drop an image"} or click
              </span>
            </>
          )}
        </span>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple={multiple}
        hidden
        onChange={(e) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

const captionFromName = (name: string) => {
  const base = name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").replace(/@\dx$/i, "").trim();
  return base.charAt(0).toUpperCase() + base.slice(1);
};

function GalleryEditor(props: {
  items: GalleryImage[];
  folder: string;
  suggestions: Screenshot[];
  onChange: (items: GalleryImage[]) => void;
  onError: (text: string) => void;
}) {
  const { items, folder, suggestions, onChange, onError } = props;
  const { upload } = useContext(AdminContext);
  const [busy, setBusy] = useState(false);
  const latest = useRef(items);
  latest.current = items;

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    try {
      const added: GalleryImage[] = [];
      for (const file of files) {
        added.push({ ...(await upload(file, folder)), caption: captionFromName(file.name) });
      }
      onChange([...latest.current, ...added]);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const update = (i: number, patch: Partial<GalleryImage>) =>
    onChange(items.map((g, j) => (j === i ? { ...g, ...patch } : g)));

  const move = (i: number, delta: number) => {
    const to = i + delta;
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    [next[i], next[to]] = [next[to], next[i]];
    onChange(next);
  };

  return (
    <div className="space-y-3">
      {items.length > 0 && (
        <ol className="space-y-2">
          {items.map((g, i) => (
            <li key={`${g.src}-${i}`} className="flex items-center gap-3 rounded-brand border border-line bg-abyss/30 p-2">
              <span className="w-6 text-center font-tech text-xs text-muted">{i + 1}</span>
              <Thumb src={g.src} className="h-14 w-20 shrink-0 rounded bg-elevated object-contain sm:w-24" />
              <div className="min-w-0 flex-1 space-y-1">
                <input
                  className={inputCls}
                  value={g.caption}
                  placeholder="Caption"
                  onChange={(e) => update(i, { caption: e.target.value })}
                />
                <p className="truncate font-tech text-[11px] text-muted">
                  {g.src} · {g.width} × {g.height}
                </p>
              </div>
              <span className="flex flex-col">
                <IconButton label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp size={13} />
                </IconButton>
                <IconButton label="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown size={13} />
                </IconButton>
              </span>
              <IconButton label="Remove from gallery" onClick={() => onChange(items.filter((_, j) => j !== i))}>
                <X size={15} />
              </IconButton>
            </li>
          ))}
        </ol>
      )}

      <DropZone multiple busy={busy} onFile={() => {}} onFiles={addFiles} className="h-28" />

      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Also add:</span>
          {suggestions.map((s) => (
            <button
              key={s.src}
              onClick={() => onChange([...items, { ...s, caption: captionFromName(s.src.split("/").pop() ?? "") }])}
              className="inline-flex items-center gap-1 rounded-brand border border-line px-2 py-1 font-tech text-xs text-secondary hover:text-primary"
            >
              <Plus size={12} /> {s.src.split("/").pop()}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function TagInput({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const [dragFrom, setDragFrom] = useState<number | null>(null);

  const commit = () => {
    const parts = draft.split(",").map((s) => s.trim()).filter(Boolean);
    const fresh = parts.filter((t) => !value.includes(t));
    if (fresh.length) onChange([...value, ...fresh]);
    setDraft("");
  };

  return (
    <div className={cn(inputCls, "flex flex-wrap items-center gap-1.5 py-1.5")}>
      {value.map((t, i) => (
        <span
          key={t}
          draggable
          onDragStart={() => setDragFrom(i)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (dragFrom === null || dragFrom === i) return;
            const next = [...value];
            const [m] = next.splice(dragFrom, 1);
            next.splice(i, 0, m);
            onChange(next);
            setDragFrom(null);
          }}
          className="inline-flex cursor-grab items-center gap-1 rounded border border-gold/30 bg-gold/10 py-0.5 pl-2 pr-1 font-tech text-xs text-gold-ink"
        >
          {t}
          <button aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))} className="hover:text-primary">
            <X size={12} />
          </button>
        </span>
      ))}
      <input
        className="min-w-[120px] flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-muted"
        placeholder={value.length ? "Add more…" : "React, Next.js, …"}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            commit();
          } else if (e.key === "Backspace" && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={commit}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text");
          if (text.includes(",")) {
            e.preventDefault();
            const fresh = text.split(",").map((s) => s.trim()).filter((t) => t && !value.includes(t));
            onChange([...value, ...fresh]);
          }
        }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

const inputCls =
  "w-full rounded-brand border border-line bg-abyss/50 px-3 py-2 text-sm text-primary placeholder:text-muted " +
  "outline-none transition focus:border-gold/60 focus:shadow-focus-gold";

function Panel(props: { title: string; description?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-4 rounded-card border border-line bg-surface/70 p-4 shadow-card sm:p-5">
      <header>
        <h3 className="font-tech text-xs uppercase tracking-[0.2em] text-gold-ink">{props.title}</h3>
        {props.description && <p className="mt-1 text-sm text-muted">{props.description}</p>}
      </header>
      {props.children}
    </section>
  );
}

/** `group` renders a div — for controls containing buttons, which a <label> would click. */
function Field(props: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  group?: boolean;
  children: React.ReactNode;
}) {
  const Tag = props.group ? "div" : "label";
  return (
    <Tag className="block space-y-1.5">
      <span className="text-sm font-medium text-secondary">
        {props.label}
        {props.required && <span className="text-gold-ink"> *</span>}
      </span>
      {props.children}
      {props.error ? (
        <span className="block text-xs text-danger">{props.error}</span>
      ) : (
        props.hint && <span className="block text-xs text-muted">{props.hint}</span>
      )}
    </Tag>
  );
}

function IconButton(props: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className="grid h-7 w-7 shrink-0 place-items-center rounded text-muted transition hover:bg-elevated hover:text-primary disabled:pointer-events-none disabled:opacity-25"
    >
      {props.children}
    </button>
  );
}
