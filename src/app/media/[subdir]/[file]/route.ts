import path from "node:path";
import fs from "node:fs/promises";
import { MEDIA_ROOT } from "@/lib/products";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ subdir: string; file: string }> }
) {
  const { subdir, file } = await ctx.params;
  if (
    !subdir || !file ||
    subdir.includes(".") || subdir.includes("/") || subdir.includes("\\") ||
    file.includes("/") || file.includes("\\")
  ) {
    return new Response("Invalid path", { status: 400 });
  }
  const base = path.resolve(MEDIA_ROOT, subdir);
  const full = path.resolve(base, file);
  if (!full.startsWith(base + path.sep)) return new Response("Forbidden", { status: 403 });
  try {
    const buf = await fs.readFile(full);
    const ext = path.extname(full).toLowerCase();
    const type = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": type,
        "Content-Length": String(buf.length),
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch {
    return new Response("Photo not found", { status: 404 });
  }
}
