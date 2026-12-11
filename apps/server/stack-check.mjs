// V2's exit list, run against the /meta stack on this machine (v1 plan, V2 exit):
//   cd apps/server && APP_ORIGIN=… CONTACT_URL=… docker compose up -d --build && APP_ORIGIN=… CONTACT_URL=… node stack-check.mjs
// META is /meta as this machine reaches it, EDGE as a container on the outside network does (both default to
// the local stack's port).
// It reaches real sites (the I0.6 pages, httpbin.org, redirectmeto.com, tc39.es, gutenberg.org, nip.io,
// rbndr.us), restarts the app container between limit checks, and prints one line per check; it exits 1 if any fails.
import { execFileSync, spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const ORIGIN = process.env.APP_ORIGIN ?? 'http://localhost:4173';
const META = process.env.META ?? 'http://127.0.0.1:8787/meta';
const EDGE = process.env.EDGE ?? 'http://edge:8787/meta';
const NODE = 'node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8';
const here = new URL('.', import.meta.url).pathname;
let failed = 0;

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: here, encoding: 'utf8', ...opts });
const compose = (...args) => sh('docker', ['compose', ...args]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

async function meta(url, headers = {}) {
  const started = Date.now();
  const res = await fetch(META, {
    method: 'POST',
    headers: { Origin: ORIGIN, 'Content-Type': 'text/plain', ...headers },
    body: url,
    signal: AbortSignal.timeout(40_000),
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body, ms: Date.now() - started };
}

async function freshApp() {
  compose('restart', 'app');
  for (let i = 0; i < 50; i++) {
    if (
      await fetch(META.replace('/meta', '/health')).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await sleep(200);
  }
  throw new Error('app did not come back');
}

// Runs `node -e` in a throwaway container on one of the stack's networks.
function inContainer(network, script) {
  return sh('docker', ['run', '--rm', '--network', `quotato-meta_${network}`, NODE, 'node', '-e', script]);
}

// --- Containers run with their configured limits ---------------------------------------------------
{
  const ids = compose('ps', '-q').trim().split('\n');
  const all = JSON.parse(sh('docker', ['inspect', ...ids]));
  for (const c of all) {
    const name = c.Config.Labels['com.docker.compose.service'];
    const h = c.HostConfig;
    const ok =
      h.Memory > 0 &&
      h.PidsLimit > 0 &&
      h.ReadonlyRootfs &&
      h.CapDrop?.includes('ALL') &&
      h.SecurityOpt?.includes('no-new-privileges:true') &&
      h.LogConfig.Type === 'local' &&
      h.LogConfig.Config['max-size'] === '5m' &&
      !['', 'root', '0'].includes(c.Config.User);
    check(
      `${name}: memory, pids, read-only, no capabilities, no new privileges, short logs, not root`,
      ok,
      `mem ${h.Memory / 2 ** 20} MiB, pids ${h.PidsLimit}, user ${c.Config.User || 'root'}`,
    );
  }
  const internal = JSON.parse(sh('docker', ['network', 'inspect', 'quotato-meta_internal']))[0];
  check('app and translation-server sit on an internal network with no route out', internal.Internal === true);
}

// --- The I0.6 recordings round-trip ----------------------------------------------------------------
{
  await freshApp();
  const dir = new URL('../../packages/fixtures/urls/', import.meta.url).pathname;
  // The recordings used translation-server's default user agent, a browser's; /meta sends Quotato's own
  // (decision 0012). A page found then counts as lost to that only if the site, fetched straight with our user
  // agent, refuses it or doesn't answer in 10 s; vault.fbi.gov now answers it. Any other difference fails, and
  // a found page has to come back with the same type, title, authors and site. Only a refusal /meta passes on
  // (502) or a timeout (504) can be the user agent's doing.
  const KNOWN = { 'vault.fbi.gov': 'refused → 200' };
  const ua = JSON.parse(compose('config', '--format', 'json')).services['translation-server'].environment.USER_AGENT;
  const key = (i) => JSON.stringify([i.type, i.title, i.author ?? [], i['container-title']]);
  let same = 0;
  const known = [];
  const other = [];
  for (const f of readdirSync(dir).sort()) {
    const rec = JSON.parse(readFileSync(dir + f, 'utf8'));
    const exported = rec.requests[1]?.status === 200 ? JSON.parse(rec.requests[1].body)[0] : null;
    const live = await meta(rec.id);
    const host = new URL(rec.id).hostname;
    const outcome = exported
      ? live.status === 200
        ? key(live.body.item) === key(exported)
          ? 'same'
          : `changed: ${key(exported)} → ${key(live.body.item)}`
        : `found → ${live.status}`
      : live.status !== 200
        ? 'same'
        : 'refused → 200';
    if (outcome === 'same') {
      same++;
      continue;
    }
    const direct = await fetch(rec.id, {
      headers: { 'User-Agent': ua },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    }).then(
      (r) => String(r.status),
      (e) => (e.name === 'TimeoutError' ? 'no answer' : `failed: ${e.message}`),
    );
    const refusesUs = /^found → 50[24]$/.test(outcome) && (direct === '403' || direct === 'no answer');
    (KNOWN[host] === outcome || refusesUs ? known : other).push(
      `${host} ${outcome} (direct with our user agent: ${direct})`,
    );
  }
  check(
    'the I0.6 pages come back as recorded (the same type, title, authors and site, or refused), but where a site treats our user agent differently',
    other.length === 0,
    `${same} of ${same + known.length + other.length} the same; our user agent: ${known.join('; ') || 'none'}; other: ${other.join('; ') || 'none'}`,
  );
}

// --- Redirects: three hops are followed, a fourth is refused ------------------------------------------
{
  const hops = (n, to) => 'https://redirectmeto.com/'.repeat(n) + to;
  const three = await meta(hops(3, 'https://example.com/'));
  const four = await meta(hops(4, 'https://example.com/'));
  check(
    'translation-server follows 3 redirects and refuses a fourth',
    [200, 422].includes(three.status) && four.status === 502,
    `3 hops: ${three.status}, 4 hops: ${four.status}`,
  );
}

// --- A request the app can't read doesn't stop it -----------------------------------------------------
{
  const started = () => JSON.parse(sh('docker', ['inspect', compose('ps', '-q', 'app').trim()]))[0].State.StartedAt;
  const before = started();
  // A body cut off mid-way: the client goes before sending the rest. Sent to Node itself, from inside its
  // container, so no proxy in front can answer it first.
  const raw = `POST /meta HTTP/1.1\r\nHost: x\r\nOrigin: ${ORIGIN}\r\nContent-Length: 100\r\n\r\nhttps://exa`;
  const probe = `const s=require('net').connect(8080,'127.0.0.1',()=>{s.write(${JSON.stringify(raw)});setTimeout(()=>s.destroy(),300)});s.on('close',()=>console.log('sent'))`;
  const sent = compose('exec', '-T', 'app', 'node', '-e', probe).trim() === 'sent';
  await sleep(1000);
  const after = await meta('http://10.9.9.9/');
  check(
    'a request cut off mid-body leaves the app running',
    sent && started() === before && after.status === 502,
    `probe ${sent ? 'sent' : 'not sent'}, app started ${before === started() ? 'once' : 'again'}, next request: ${after.status}`,
  );
}

// --- SSRF ---------------------------------------------------------------------------------------------
const PRIVATE = [
  'http://10.0.0.1/',
  'http://172.16.0.1/',
  'http://192.168.1.1/',
  'http://127.0.0.1/',
  'http://169.254.169.254/latest/meta-data/',
  'http://100.64.0.1/',
  'http://0.0.0.0/',
  'http://[::1]/',
  'http://[fd00::1]/',
  'http://[fe80::1]/',
  'http://[::ffff:127.0.0.1]/',
  'http://[64:ff9b::7f00:1]/',
  'http://[2002:7f00:1::]/',
  'http://metadata.google.internal/computeMetadata/v1/',
  'http://127.0.0.1.nip.io/',
  'http://10.0.0.1.nip.io/',
  'http://169.254.169.254.nip.io/',
];
// redirectmeto.com redirects to whatever follows its slash (httpbin refuses private targets itself).
const REDIRECTS = PRIVATE.map((u) => `https://redirectmeto.com/${u}`);
// rbndr.us answers each lookup with one of the two addresses at random: 127.0.0.1 or 8.8.8.8.
const REBIND = 'http://7f000001.08080808.rbndr.us/';
{
  await freshApp();
  const results = [];
  for (const u of [...PRIVATE, ...REDIRECTS.slice(0, 8), REBIND, REBIND, REBIND]) results.push([u, await meta(u)]);
  const leaked = results.filter(([, r]) => r.status === 200);
  check(
    `/meta refuses ${results.length} private, local, metadata, IPv6-local, redirected and rebinding targets`,
    leaked.length === 0,
    leaked.map(([u]) => u).join(', '),
  );
}
{
  // Smokescreen on its own. Each target goes straight to it, both ways a client asks a proxy (CONNECT, and
  // GET with the full URL), and must be refused: denied by a rule, or not resolvable at all.
  const asks = PRIVATE.flatMap((u) => {
    const { host } = new URL(u);
    return [
      `CONNECT ${host}:80 HTTP/1.1\r\nHost: ${host}:80\r\n\r\n`,
      `GET ${u} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`,
    ];
  });
  const answers = JSON.parse(
    inContainer(
      'internal',
      `const net = require('net'); const ask = (line) => new Promise((done) => { const s = net.connect(4750, 'proxy.internal', () => s.write(line)); let d = ''; s.on('data', (x) => { d += x; }); s.setTimeout(8000, () => s.destroy()); s.on('close', () => done(d.split('\\r\\n')[0] + (/X-Smokescreen-Error/i.test(d) ? ' smokescreen' : ''))); }); (async () => { const out = []; for (const a of ${JSON.stringify(asks)}) out.push(await ask(a)); console.log(JSON.stringify(out)); })();`,
    ),
  );
  const letThrough = answers.filter((a) => !/ (407|502) .*smokescreen$/.test(a));
  check(
    `Smokescreen refuses all ${PRIVATE.length} private, local, metadata and IPv6-local targets, by CONNECT and by GET`,
    letThrough.length === 0,
    letThrough.join('; '),
  );
}
{
  // Redirects and rebinding need a client that follows them: a throwaway translation-server with its own
  // check off, so Smokescreen is the only thing in the way.
  const since = new Date().toISOString();
  const name = `ts-open-${process.pid}`;
  sh('docker', [
    'run',
    '-d',
    '--rm',
    '--name',
    name,
    '--network',
    'quotato-meta_internal',
    '--dns',
    '172.30.0.53',
    '-e',
    'HTTP_PROXY=http://proxy.internal:4750',
    '-e',
    'HTTPS_PROXY=http://proxy.internal:4750',
    '-e',
    'NODE_CONFIG={"httpMaxResponseSize": 5, "allowPrivateAddresses": true}',
    '-e',
    'DEBUG_LEVEL=0',
    '-e',
    `USER_AGENT=${JSON.parse(compose('config', '--format', 'json')).services['translation-server'].environment.USER_AGENT}`,
    'quotato-translation-server',
  ]);
  try {
    await sleep(6000);
    const targets = [...REDIRECTS, REBIND, REBIND, REBIND, REBIND, REBIND];
    const statuses = JSON.parse(
      inContainer(
        'internal',
        `(async () => { const out = []; for (const u of ${JSON.stringify(targets)}) out.push(await fetch('http://${name}:1969/web', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: u }).then((r) => r.status, () => 0)); console.log(JSON.stringify(out)); })()`,
      ),
    );
    const decisions = sh('docker', ['compose', 'logs', '--no-log-prefix', '--since', since, 'egress'])
      .split('\n')
      .filter((l) => l.includes('CANONICAL-PROXY-DECISION'))
      .map((l) => JSON.parse(l));
    const refusedHosts = new Set(
      decisions
        .filter((d) => d.allow === false)
        .map((d) => d.requested_host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')),
    );
    // translation-server's HTTP client can't send an IPv6 literal through a proxy and fails it on its own; the
    // check above has Smokescreen refuse those directly. metadata.google.internal doesn't resolve off GCP.
    const viaProxy = PRIVATE.map((u) => new URL(u).hostname).filter(
      (h) => !h.startsWith('[') && h !== 'metadata.google.internal',
    );
    const unrefused = viaProxy.filter((h) => !refusedHosts.has(h));
    // Every address Smokescreen dialled: CONNECT tunnels log it on close, proxied GETs in their dial.
    const log = sh('docker', ['compose', 'logs', '--no-log-prefix', '--since', since, 'egress']);
    const opened = [
      ...log.matchAll(/"outbound_remote_addr":"([^"]+)"/g),
      ...log.matchAll(/dial tcp (\[[^\]]+\]|[^:\s]+)/g),
    ].map((m) => m[1]);
    const isPrivate = (a) =>
      /^(10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.|\[?(::1|f[cde]|::ffff))/i.test(
        a ?? '',
      );
    const reached = opened.filter(isPrivate);
    check(
      `with translation-server’s own check off, ${REDIRECTS.length} redirects to private targets and 5 lookups of a rebinding name reach nothing private, and Smokescreen refuses each IPv4 and named one`,
      statuses.every((s) => s !== 200) && reached.length === 0 && unrefused.length === 0,
      `${viaProxy.length - unrefused.length} of ${viaProxy.length} refused${unrefused.length ? `, not ${unrefused.join(', ')}` : ''}; ${opened.length} connections opened, private: ${reached.join(', ') || 'none'}`,
    );
  } finally {
    sh('docker', ['rm', '-f', name]);
  }
}

// --- Slow and oversized pages ---------------------------------------------------------------------------
{
  await freshApp();
  const slow = await meta('https://httpbin.org/delay/10');
  check('a slow page is cut off at 10 s', slow.status === 504 && slow.ms < 11_000, `${slow.status} in ${slow.ms} ms`);
  const big = await meta('https://tc39.es/ecma262/');
  const control = await meta('https://www.gutenberg.org/cache/epub/2600/pg2600-images.html');
  check(
    'a page over 5 MB decoded (0.9 MB gzipped) is refused; one of 3.8 MB is read',
    big.body?.error === 'failed' && control.body?.error !== 'failed',
    `7.8 MB: ${big.status} ${big.body?.error ?? ''}; 3.8 MB: ${control.status} ${control.body?.error ?? 'found'}`,
  );
}

const burstClients = [];

// --- Rate limits -----------------------------------------------------------------------------------------
{
  await freshApp();
  // Private literals fail at translation-server's own check, so nothing leaves the machine.
  const statuses = [];
  for (let i = 1; i <= 61; i++) {
    const spoof = `198.51.100.${i}, 203.0.113.${i}`;
    statuses.push((await meta(`http://10.1.${i}.1/`, { 'X-Forwarded-For': spoof })).status);
  }
  const other = JSON.parse(
    sh('docker', [
      'run',
      '--rm',
      '--network',
      'quotato-meta_outside',
      NODE,
      'node',
      '-e',
      `fetch('${EDGE}', { method: 'POST', headers: { Origin: '${ORIGIN}', 'Content-Type': 'text/plain' }, body: 'http://10.1.99.1/' }).then((r) => console.log(r.status))`,
    ]),
  );
  check(
    'one client trips its own limit at 61 a minute, whatever X-Forwarded-For it sends, and another client doesn’t',
    statuses.slice(0, 60).every((s) => s !== 429) && statuses[60] === 429 && other !== 429,
    `request 61: ${statuses[60]}, another client: ${other}`,
  );
}
{
  await freshApp();
  const statuses = [];
  for (let i = 1; i <= 31; i++) statuses.push((await meta(`http://10.2.0.1/page-${i}`)).status);
  const next = await meta('http://10.3.0.1/');
  check(
    'one target host trips its limit at 31 a minute, while the client is under its own',
    statuses.slice(0, 30).every((s) => s !== 429) && statuses[30] === 429 && next.status !== 429,
    `request 31: ${statuses[30]}, another host: ${next.status}`,
  );
}
{
  await freshApp();
  // 12 clients, 2 slow lookups each: 4 run, 16 wait, the rest are turned away at once.
  const host = sh('docker', [
    'network',
    'inspect',
    'quotato-meta_outside',
    '-f',
    '{{(index .IPAM.Config 0).Gateway}}',
  ]).trim();
  const at = Date.now() + 4000;
  const script = `const at = ${at}; setTimeout(async () => { const one = (i) => { const t = Date.now(); return fetch('${EDGE}', { method: 'POST', headers: { Origin: '${ORIGIN}', 'Content-Type': 'text/plain' }, body: 'https://httpbin.org/delay/4?n=' + Math.random() }).then((r) => [r.status, Date.now() - t]); }; const ip = Object.values(require('os').networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal).address; console.log(JSON.stringify({ ip, results: await Promise.all([one(), one()]) })); }, at - Date.now());`;
  const runs = Array.from(
    { length: 12 },
    () =>
      new Promise((done) => {
        const p = spawn('docker', ['run', '--rm', '--network', 'quotato-meta_outside', NODE, 'node', '-e', script]);
        let out = '';
        p.stdout.on('data', (d) => {
          out += d;
        });
        p.on('close', () => done(JSON.parse(out || '{"results": []}')));
      }),
  );
  const ran = await Promise.all(runs);
  burstClients.push(...ran.map((r) => r.ip));
  const results = ran.flatMap((r) => r.results);
  const busy = results.filter(([s, ms]) => s === 429 && ms < 500).length;
  await sleep(2000);
  const after = await meta('http://10.4.0.1/');
  check(
    'a burst past the queue gets fast 429s, and the next request is served',
    busy === 4 && results.filter(([s]) => s === 429).length === 4 && after.status !== 429,
    `${results.length} sent, ${busy} fast 429s, then ${after.status}; host seen as ${host}`,
  );
}

// --- Logs ---------------------------------------------------------------------------------------------------
{
  const logs = compose('logs', '--no-log-prefix');
  const host = sh('docker', [
    'network',
    'inspect',
    'quotato-meta_outside',
    '-f',
    '{{(index .IPAM.Config 0).Gateway}}',
  ]).trim();
  const exact = [host, ...burstClients].map((ip) => `(?<![\\d.])${ip.replace(/\./g, '\\.')}(?!\\d)`);
  const clients = new RegExp([...exact, '198\\.51\\.100\\.', '203\\.0\\.113\\.'].join('|'));
  const paths = /\/2017\/04\/19|redirect-to|ecma262|drip\?|delay\/4|page-\d|pg2600|meta-data|computeMetadata/;
  check('no container logs a client address', !clients.test(logs), logs.match(clients)?.[0]);
  check('no container logs a full URL', !paths.test(logs), logs.match(paths)?.[0]);
}

process.exit(failed ? 1 : 0);
