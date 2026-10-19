/**
 * FEATURED PROJECTS — a collection of independent projects.
 *
 * The list is open-ended. The first entry renders as the wide featured panel;
 * every other entry joins the same flat grid (3 / 2 / 1 columns), in order.
 * Numbers ("01", "02", …) come from position. The entries themselves live in
 * `projects.json` — edit them from the dashboard at /admin (`npm run dev`)
 * or by hand; nothing else needs to change.
 *
 * Visuals, in order of preference:
 *   shots   real screenshots cut out of their backgrounds — a desktop window
 *           and optionally a phone — composed on the glass
 *   image   a single real screenshot in /public, used as a cover
 *   visual  one of the coded product mockups (structure only — skeleton rows,
 *           no invented metrics)
 *   —       none: a neutral blueprint plate in the house style
 *
 * `gallery` lists the screens shown when the card is clicked. Projects
 * without one simply aren't clickable.
 */

import { brand } from "@/lib/brand";
import data from "./projects.json";

export type ProjectVisual = "golink" | "boh" | "awar" | "commerce";

export interface Screenshot {
  src: string;
  width: number;
  height: number;
}

export interface GalleryImage extends Screenshot {
  caption: string;
}

export interface Project {
  id: string;
  category: string;
  /** Technical scope, e.g. "Web + Backend + Cloud". */
  scope: string;
  title: string;
  /** Leading part of the title set in gold, e.g. "Task" in TaskFlow. */
  titleAccent?: string;
  description: string;
  techStack: string[];
  /** Transparent cut-outs: a desktop window, plus a phone laid over it. */
  shots?: { desktop: Screenshot; mobile?: Screenshot };
  /** Optional real screenshot; used when there are no `shots`. */
  image?: string;
  visual?: ProjectVisual;
  /** Screens shown in the lightbox when the card is clicked. */
  gallery?: GalleryImage[];
  /** Written case study — preferred target of the card's action. */
  caseStudyUrl?: string;
  /** Live product — the action when there's no case study, a second link when there is. */
  liveUrl?: string;
}

/** Shape of `projects.json`. */
export interface ProjectsData {
  projects: Project[];
  /** Not currently rendered — kept complete so any can be moved back as-is. */
  archivedProjects: Project[];
}

export const projects = (data as ProjectsData).projects;

export const archivedProjects = (data as ProjectsData).archivedProjects;

/** Where "Explore more engineering work" leads. */
export const moreProjectsUrl = brand.githubUrl;

/** Two-digit index from list position: 0 → "01". */
export const projectNumber = (index: number) => String(index + 1).padStart(2, "0");
