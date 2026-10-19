/**
 * Serves a committed image from GitHub, for dashboard previews of screenshots
 * that are saved but not live yet (the redeploy takes about a minute).
 */

import { NextResponse } from "next/server";
import { StorageError, readImage, storageMode } from "@/lib/admin/storage";

export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
};

export async function GET(request: Request) {
  const src = new URL(request.url).searchParams.get("src") ?? "";
  const ext = src.split(".").pop()?.toLowerCase() ?? "";

  if (storageMode() !== "github" || !/^\/[A-Za-z0-9_\-/.@ ]+$/.test(src) || src.includes("..") || !TYPES[ext]) {
    return new NextResponse(null, { status: 404 });
  }

  try {
    const res = await readImage(src);
    return new NextResponse(res.body, {
      headers: {
        "Content-Type": TYPES[ext],
        "Cache-Control": "private, max-age=300",
        // SVGs come from the repo, but never let one run script in this origin.
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      },
    });
  } catch (e) {
    return new NextResponse(null, { status: e instanceof StorageError ? e.status : 500 });
  }
}
