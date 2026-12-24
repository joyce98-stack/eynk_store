import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';

export const dynamic = 'force-dynamic';
const web = join(process.cwd(), 'frontend');
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

/** Serve the same files that `python -m http.server 5500` sees, with no HTML transformation. */
export async function GET(_req: Request, { params }: { params: Promise<{ site?: string[] }> }) {
  const parts = (await params).site ?? [];
  if (parts[0] === 'frontend') parts.shift();
  const name = parts.join('/') || 'index';
  if (parts[0] === 'api') return Response.json({ error: 'Endpoint not found.' }, { status: 404 });
  const page = /^[a-z][a-z0-9-]*(?:\.html)?$/.test(name);
  const path = page && !name.endsWith('.html') ? `${name}.html` : name;
  const asset = /^(?:assets|images)\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(path);
  const type = mime[extname(path)];
  if (type && (page || name === 'app.js' || name === 'style.css' || asset)) {
    try {
      const file = await readFile(join(web, path));
      return new Response(new Uint8Array(file), {
        headers: {
          'Content-Type': type,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': asset ? 'public, max-age=3600' : 'no-cache',
          'Referrer-Policy': 'same-origin',
        },
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return new Response(await readFile(join(web, '404.html'), 'utf8'), {
    status: 404,
    headers: { 'Content-Type': mime['.html'] },
  });
}
