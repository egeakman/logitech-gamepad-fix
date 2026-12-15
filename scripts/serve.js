// Serves the repository over HTTP on 127.0.0.1, so dev/preview.html can load
// the extension's pages and modules (browsers refuse ES modules from file://).
//
//   pnpm preview            then open the printed URL
//   pnpm preview 9000       on another port

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_PORT = 8765;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export function serve(port) {
  const server = createServer(async (req, res) => {
    // Everything that can throw is inside the try. A rejected handler would
    // stop the server, and decodeURIComponent throws on a broken escape.
    try {
      const path = normalize(join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!path.startsWith(ROOT) || path.split(sep).includes('node_modules')) {
        res.writeHead(403).end();
        return;
      }
      const body = await readFile(path);
      res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch (_) {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2]) || DEFAULT_PORT;
  const { url } = await serve(port);
  console.log(`Serving the repository at ${url}`);
  console.log(`Panel preview: ${url}/dev/preview.html?page=panel&state=connected`);
  console.log(`Setup preview: ${url}/dev/preview.html?page=setup&state=new`);
  console.log('The states are listed in dev/states.js. Press Ctrl-C to stop.');
}
