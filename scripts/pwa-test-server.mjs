import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export async function startDistServer() {
  const distRoot = resolve(process.cwd(), 'dist');
  let swVersion = 1;
  let swFetchCount = 0;

  const server = createServer((req, res) => {
    const rawUrl = req.url ?? '/';
    const pathname = decodeURIComponent(rawUrl.split('?')[0] || '/');
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    let targetPath = resolve(distRoot, relPath);

    if (!targetPath.startsWith(distRoot) || !existsSync(targetPath)) {
      targetPath = join(distRoot, 'index.html');
    }

    const ext = extname(targetPath);
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';

    if (pathname === '/sw.js') {
      swFetchCount += 1;
      const baseSw = readFileSync(targetPath, 'utf8');
      const body = swVersion > 1 ? `${baseSw}\n// sw-v${swVersion}-update-test` : baseSw;
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      });
      res.end(body);
      return;
    }

    const isNoCache = pathname === '/' || pathname === '/index.html' || pathname === '/manifest.webmanifest';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': isNoCache
        ? 'no-cache, no-store, must-revalidate'
        : 'public, max-age=31536000, immutable',
    });
    res.end(readFileSync(targetPath));
  });

  await new Promise((resolveListen) => {
    server.listen(0, '127.0.0.1', () => resolveListen());
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 4175;

  return {
    url: `http://127.0.0.1:${port}`,
    setSwVersion(v) {
      swVersion = v;
    },
    getSwFetchCount() {
      return swFetchCount;
    },
    async close() {
      await new Promise((resolveClose) => server.close(() => resolveClose()));
    },
  };
}
