"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { Project } from "@/data/projects";
import { cn } from "@/lib/utils";

/**
 * A full-screen lightbox for a project's screens.
 *
 *   stage       the current screen, contained — desktop and phone shots both
 *               fit without cropping; swipe, arrows or ← / → to move
 *   caption     what the screen is, and a counter
 *   filmstrip   every screen as a thumbnail, the current one framed in gold
 *
 * Esc or the backdrop closes it. Page scroll is locked while open and focus
 * returns to whatever opened it. Rendered into <body> so no section's
 * stacking context can trap it under the navbar.
 */

const EASE = [0.22, 1, 0.36, 1] as const;
const pad = (n: number) => String(n).padStart(2, "0");

export function ProjectGallery({
  project,
  num,
  onClose,
}: {
  project: Project | null;
  /** Two-digit project number, shown in the header. */
  num?: string;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {project?.gallery?.length ? (
        <GalleryDialog key={project.id} project={project} num={num} onClose={onClose} />
      ) : null}
    </AnimatePresence>,
    document.body
  );
}

function GalleryDialog({
  project,
  num,
  onClose,
}: {
  project: Project;
  num?: string;
  onClose: () => void;
}) {
  const images = project.gallery!;
  const reduce = useReducedMotion();
  const [[index, dir], setState] = useState<[number, number]>([0, 0]);
  const closeRef = useRef<HTMLButtonElement>(null);
  const stripRef = useRef<HTMLUListElement>(null);

  const go = useCallback(
    (step: number) =>
      setState(([i]) => [(i + step + images.length) % images.length, step]),
    [images.length]
  );
  const jump = (i: number) => setState(([cur]) => [i, i > cur ? 1 : -1]);

  // keyboard, scroll lock, focus in and back out
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, [go, onClose]);

  // keep the current thumbnail in view
  useEffect(() => {
    const thumb = stripRef.current?.children[index] as HTMLElement | undefined;
    thumb?.scrollIntoView({ block: "nearest", inline: "center", behavior: reduce ? "auto" : "smooth" });
  }, [index, reduce]);

  const image = images[index];
  const many = images.length > 1;
  const shift = reduce ? 0 : 60;

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={`${project.title} gallery`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
      className="fixed inset-0 z-[200] flex flex-col bg-abyss/95 backdrop-blur-md"
      onClick={onClose}
    >
      {/* header */}
      <div
        className="flex items-center justify-between gap-4 border-b border-line/80 px-4 py-3 sm:px-8 sm:py-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex items-center gap-3 font-tech uppercase whitespace-nowrap text-[9.5px] tracking-[0.22em]">
          {num && <span className="text-gold-ink">{num}</span>}
          {num && <span className="text-gold-ink/50">/</span>}
          <span className="font-display normal-case text-base sm:text-lg tracking-[0.02em] text-primary truncate">
            {project.title}
          </span>
          <span className="hidden sm:inline text-muted">{project.category}</span>
        </div>

        <div className="flex items-center gap-4 sm:gap-6">
          {project.liveUrl && (
            <a
              href={project.liveUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="group/act hidden sm:inline-flex items-center gap-2 font-tech text-[9.5px] uppercase tracking-[0.22em] text-gold-ink hover:text-gold-soft transition-colors"
            >
              Live demo
              <ArrowUpRight size={12} className="transition-transform duration-300 group-hover/act:-translate-y-0.5 group-hover/act:translate-x-0.5" aria-hidden="true" />
            </a>
          )}
          <span className="font-tech text-[10px] tracking-[0.2em] text-muted" aria-live="polite">
            <span className="text-gold-ink">{pad(index + 1)}</span> / {pad(images.length)}
          </span>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close gallery"
            className="grid h-9 w-9 place-items-center rounded-[3px] border border-line-strong text-secondary transition-colors hover:border-gold/60 hover:text-gold-ink focus-visible:outline-none focus-visible:shadow-focus-gold"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* stage */}
      <div className="relative flex-1 min-h-0 px-4 py-4 sm:px-20 sm:py-8">
        <AnimatePresence initial={false} custom={dir} mode="popLayout">
          <motion.div
            key={image.src}
            custom={dir}
            initial={{ opacity: 0, x: dir * shift }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -dir * shift }}
            transition={{ duration: 0.45, ease: EASE }}
            drag={many && !reduce ? "x" : false}
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.25}
            onDragEnd={(_, info) => {
              if (info.offset.x < -60) go(1);
              else if (info.offset.x > 60) go(-1);
            }}
            className="flex h-full w-full items-center justify-center"
          >
            <Image
              src={image.src}
              alt={`${project.title} — ${image.caption}`}
              width={image.width}
              height={image.height}
              sizes="(max-width: 640px) 100vw, 90vw"
              priority
              draggable={false}
              onClick={(e) => e.stopPropagation()}
              className="h-auto w-auto max-h-full max-w-full select-none rounded-[6px] ring-1 ring-white/10 shadow-[0_30px_60px_-28px_rgba(0,0,0,0.95)]"
            />
          </motion.div>
        </AnimatePresence>

        {many && (
          <>
            <NavButton side="left" onClick={() => go(-1)} />
            <NavButton side="right" onClick={() => go(1)} />
          </>
        )}
      </div>

      {/* caption + filmstrip */}
      <div className="border-t border-line/80 px-4 pb-4 pt-3 sm:px-8" onClick={(e) => e.stopPropagation()}>
        <p className="mb-3 flex items-center gap-3 font-tech text-[10px] uppercase tracking-[0.24em] text-secondary">
          <span aria-hidden="true" className="h-[5px] w-[5px] rotate-45 bg-gold/70" />
          {image.caption}
        </p>
        {many && (
          <ul ref={stripRef} className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
            {images.map((img, i) => (
              <li key={img.src} className="flex-none">
                <button
                  type="button"
                  onClick={() => jump(i)}
                  aria-label={`Show ${img.caption}`}
                  aria-current={i === index}
                  className={cn(
                    "relative block h-14 sm:h-16 overflow-hidden rounded-[3px] border bg-abyss/60 transition-all duration-300 focus-visible:outline-none focus-visible:shadow-focus-gold",
                    i === index ? "border-gold/80 opacity-100" : "border-line-strong opacity-50 hover:opacity-90"
                  )}
                  style={{ aspectRatio: `${Math.max(img.width / img.height, 0.5)}` }}
                >
                  <Image src={img.src} alt="" fill sizes="120px" className="object-cover object-top" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </motion.div>
  );
}

function NavButton({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={side === "left" ? "Previous screen" : "Next screen"}
      className={cn(
        "absolute top-1/2 -translate-y-1/2 grid h-10 w-10 sm:h-11 sm:w-11 place-items-center rounded-full border border-gold/30 bg-abyss/80 text-gold-ink backdrop-blur",
        "transition-colors hover:border-gold/70 hover:text-gold-soft focus-visible:outline-none focus-visible:shadow-focus-gold",
        side === "left" ? "left-2 sm:left-6" : "right-2 sm:right-6"
      )}
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}
