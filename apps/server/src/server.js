// Node's http server in front of meta(), the only Node-specific code. Node 24 runs meta.ts by stripping
// its types.
import { createServer } from 'node:http';
import { meta } from './meta.ts';

const env = (key, fallback) => process.env[key] ?? fallback;
if (!process.env.APP_ORIGIN) throw new Error('APP_ORIGIN is required');

const handle = meta({
  appOrigin: process.env.APP_ORIGIN,
  upstream: env('UPSTREAM', 'http://translation-server:1969'),
  trustedProxy: env('TRUSTED_PROXY', '172.30.0.10'),
  deadlineMs: 10_000,
  holdMs: 20_000,
  slots: Number(env('SLOTS', 4)),
  queue: Number(env('QUEUE', 16)),
  perClient: { slots: 2, perMinute: Number(env('PER_CLIENT', 60)) },
  perHostPerMinute: Number(env('PER_HOST', 30)),
  fetch,
  now: Date.now,
  log: (line) => console.log(JSON.stringify(line)),
});

// A request Node can't read or turn into a Request (aborted mid-body, a header fetch refuses) gets a 400; a
// rejection here would otherwise stop the process.
const server = createServer((req, res) =>
  serve(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }),
);

async function serve(req, res) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) return res.writeHead(413).end();
    chunks.push(chunk);
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const response = await handle(
    new Request(`http://meta${req.url}`, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : null }),
    req.socket.remoteAddress ?? '',
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}
server.requestTimeout = 5_000;
server.listen(8080);
