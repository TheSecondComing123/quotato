// The PoC's real-Safari checks (plan M6 step 2), through safaridriver on port 4444 against the built
// app on 4173: `node e2e/real-safari.mjs app|lateness`. Clicks, typing and the selection drag are real
// WebDriver input. Each WebDriver session starts with empty website data, which stands in for "clear
// site data". The script overwrites the system clipboard and puts its plain text back at the end.
import { execFileSync } from 'node:child_process';
import { copyFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, resolve } from 'node:path';

const D = 'http://localhost:4444';
const APP = 'http://localhost:4173';
const JOULE = resolve('packages/fixtures/pdfs/arxiv-2410.24217-joule-expansion-quantum-gas.pdf');
const SOULS = resolve('packages/fixtures/pdfs/souls-of-black-folk-1903.pdf');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const call = async (method, path, body) => {
  const r = await fetch(D + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const j = await r.json();
  if (j.value?.error) throw new Error(`${path}: ${j.value.error} ${j.value.message}`);
  return j.value;
};

async function session() {
  const { sessionId, capabilities } = await call('POST', '/session', {
    capabilities: { alwaysMatch: { browserName: 'safari' } },
  });
  const S = `/session/${sessionId}`;
  const id = (ref) => Object.values(ref)[0];
  const s = {
    version: capabilities.browserVersion,
    go: (url) => call('POST', `${S}/url`, { url: APP + url }),
    js: (script, args = []) => call('POST', `${S}/execute/sync`, { script, args }),
    jsAsync: (script, args = []) => call('POST', `${S}/execute/async`, { script, args }),
    el: async (css) => id(await call('POST', `${S}/element`, { using: 'css selector', value: css })),
    xel: async (xpath) => id(await call('POST', `${S}/element`, { using: 'xpath', value: xpath })),
    click: (el) => call('POST', `${S}/element/${el}/click`, {}),
    type: (el, text) => call('POST', `${S}/element/${el}/value`, { text }),
    frame: (n) => call('POST', `${S}/frame`, { id: n }),
    parent: () => call('POST', `${S}/frame/parent`, {}),
    actions: (actions) => call('POST', `${S}/actions`, { actions }),
    close: () => call('DELETE', S).catch(() => {}),
    button: async (name) => s.click(await s.xel(`//button[normalize-space()='${name}']`)),
    sources: async () => s.click(await s.xel("//nav//a[starts-with(normalize-space(),'Sources')]")),
    link: async (name) => s.click(await s.xel(`//a[normalize-space()='${name}']`)),
    until: async (script, label, ms = 30_000, args = []) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const v = await s.js(script, args).catch(() => null);
        if (v) return v;
        await sleep(250);
      }
      throw new Error(`timeout: ${label}`);
    },
    text: (t, ms) => s.until('return document.body.innerText.includes(arguments[0])', t, ms, [t]),
    saved: () => s.until("return document.body.innerText.split('\\n').includes('Saved')", 'Saved'),
    ready: () => s.until('const q = window.quotato?.state?.(); return q && (q.pages || q.off) && q', 'reader', 90_000),
  };
  return s;
}

async function newProjectWithFile(s, title, pdf) {
  await s.go('/');
  await s.text('Open a backup');
  const empty = await s.js("return document.body.innerText.includes('No projects yet.')");
  await s.button('New project');
  await s.type(await s.el('dialog[open] input'), title);
  await s.button('Create project');
  await s.saved();
  await s.sources();
  await s.button('Fill in by hand');
  const titleInput = await s.xel(
    "//form[contains(@class,'source-form')]//label[starts-with(normalize-space(),'Title')]//input",
  );
  await s.type(titleInput, 'A source');
  await s.button('Save source');
  await s.type(await s.el('input[aria-label="Attach a PDF"]'), pdf);
  await s.until("return document.querySelector('ul.files li.q-file')", 'file listed', 60_000);
  return { empty };
}

const copied = async (s, css) => {
  execFileSync('pbcopy', { input: 'before' });
  await s.js('delete window.quotato.lastCopy');
  await s.click(await s.el(css));
  const bytes = await s.until('return window.quotato.lastCopy', 'lastCopy', 10_000);
  await sleep(500);
  const plain = execFileSync('pbpaste', { env: { ...process.env, LANG: 'en_US.UTF-8' } }).toString();
  let html = execFileSync('osascript', ['-e', 'the clipboard as «class HTML»']).toString().trim();
  if (html.startsWith('«data HTML')) html = Buffer.from(html.slice(10, -1), 'hex').toString();
  return { bytes, clipboard: { plain, html } };
};

// The highlight's rects and the selection's, relative to their page, sampled as in e2e/anchor.ts.
const COVER = `
  const [n, id, words] = arguments;
  const page = document.querySelector('.page[data-page="' + n + '"]').getBoundingClientRect();
  const marks = [...document.querySelectorAll('.page[data-page="' + n + '"] .hl[data-note="' + id + '"]')]
    .map((e) => e.getBoundingClientRect()).filter((r) => r.width >= 0.5 && r.height >= 0.5)
    .map((r) => ({ left: r.left - page.left, top: r.top - page.top, right: r.right - page.left, bottom: r.bottom - page.top }));
  if (!marks.length) return { cover: 0, excess: 1, marks: 0 };
  const inside = (rs, x, y) => rs.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
  let cover = 1;
  for (const w of words) {
    let hit = 0;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 3; j++)
      if (inside(marks, w.left + ((i + 0.5) / 8) * (w.right - w.left), w.top + ((j + 0.5) / 3) * (w.bottom - w.top))) hit++;
    cover = Math.min(cover, hit / 24);
  }
  let painted = 0, outside = 0;
  const L = Math.min(...marks.map((r) => r.left)), T = Math.min(...marks.map((r) => r.top));
  const R = Math.max(...marks.map((r) => r.right)), B = Math.max(...marks.map((r) => r.bottom));
  for (let x = L + 0.5; x < R; x++) for (let y = T + 0.5; y < B; y++) {
    if (!inside(marks, x, y)) continue;
    painted++;
    if (!inside(words, x, y)) outside++;
  }
  return { cover, excess: painted ? outside / painted : 1, marks: marks.length };`;

async function app() {
  const out = {};
  const a = await session();
  out.safari = a.version;
  try {
    const { empty } = await newProjectWithFile(a, 'Safari check', JOULE);
    out.startedEmpty = empty;
    out.persisted = await a.jsAsync('navigator.storage.persisted().then(arguments[0])');
    out.badgeBefore = await a.js("return document.querySelector('[data-badge]')?.dataset.badge");
    const project = await a.js('return location.pathname + location.search');

    // Highlight with a real mouse drag across the start of page 1's longest text line.
    await a.link('Read');
    out.reader = await a.ready();
    const host = await a.js(
      "const r = document.querySelector('iframe.reader-frame').getBoundingClientRect(); return [r.left, r.top]",
    );
    await a.frame(0);
    await a.until(
      'return document.querySelector(\'.page[data-page="1"] .textLayer span[role=presentation]\')',
      'text layer',
    );
    const span = await a.js(`
      const s = [...document.querySelectorAll('.page[data-page="1"] .textLayer span[role=presentation]')]
        .filter((x) => x.textContent.length > 40).sort((p, q) => q.getBoundingClientRect().width - p.getBoundingClientRect().width)[0];
      const r = s.getBoundingClientRect();
      return [r.left + 1, r.top + r.height / 2, Math.min(r.width - 2, 260)];`);
    const x = Math.round(host[0] + span[0]);
    const y = Math.round(host[1] + span[1]);
    await a.actions([
      {
        type: 'pointer',
        id: 'mouse',
        parameters: { pointerType: 'mouse' },
        actions: [
          { type: 'pointerMove', origin: 'viewport', x, y },
          { type: 'pointerDown', button: 0 },
          { type: 'pointerMove', origin: 'viewport', x: x + Math.round(span[2]), y, duration: 400 },
          { type: 'pointerUp', button: 0 },
        ],
      },
    ]);
    const sel = await a.js(`
      const sel = getSelection(); const range = sel.getRangeAt(0);
      const page = document.querySelector('.page[data-page="1"]').getBoundingClientRect();
      return { text: sel.toString(), words: [...range.getClientRects()].filter((r) => r.width >= 0.5 && r.height >= 0.5)
        .map((r) => ({ left: r.left - page.left, top: r.top - page.top, right: r.right - page.left, bottom: r.bottom - page.top })) };`);
    await a.parent();
    out.selected = sel.text;
    await a.until("return document.querySelector('section.capture blockquote')", 'capture panel');
    await a.button('Save note');
    const note = await a.until(
      "const q = window.quotato; const s = new URL(location.href).searchParams.get('source'); const n = q.listNotes(q.session.doc, s); return n.length === 1 && n[0]",
      'note saved',
    );
    await a.until('return window.quotato.session.saving === 0', 'note written');
    out.note = { id: note.id, quote: note.evidence.quote };
    out.quoteMatches = note.evidence.quote.replace(/\s+/g, ' ').trim() === sel.text.replace(/\s+/g, ' ').trim();
    await a.frame(0);
    out.coverA = await a.until(`const c = (() => {${COVER}})(); return c.marks && c`, 'highlight drawn', 10_000, [
      1,
      note.id,
      sel.words,
    ]);
    await a.parent();

    // Copy the note with its citation (user activation), then back up.
    await a.go(project);
    await a.saved();
    out.copyA = await copied(a, `li[data-note="${note.id}"] button`);
    const t0 = Date.now();
    await a.button('Back up');
    await a.until('return document.querySelector(\'[data-badge="backed-up"]\')', 'backed up', 30_000);
    out.badgeAfter = 'backed-up';
    const dir = `${homedir()}/Downloads`;
    let file;
    for (let i = 0; i < 40 && !file; i++) {
      file = readdirSync(dir)
        // Safari names a second file with the same name "x.quotato-2".
        .filter((f) => /\.quotato(-\d+)?$/.test(f) && statSync(`${dir}/${f}`).mtimeMs >= t0 - 1000)
        .map((f) => `${dir}/${f}`)[0];
      if (!file) await sleep(250);
    }
    out.download = file ?? null;
    // Moved out of Downloads so runs don't pile up there. It keeps Safari's name, "-2" and all.
    if (file) {
      const kept = `${tmpdir()}/${basename(file)}`;
      copyFileSync(file, kept);
      unlinkSync(file);
      file = kept;
    }
    out.summaryA = await a.jsAsync('window.quotato.summary().then(arguments[0])');
    await a.close();
    if (!file) throw new Error('no .quotato in ~/Downloads');

    // A new session: empty website data. Restore through Open a backup.
    const b = await session();
    try {
      await b.go('/');
      out.restoreStartedEmpty = await b.text('No projects yet.').then(
        () => true,
        () => false,
      );
      await b.type(await b.el('input[type=file]'), file);
      await b.text('Restored “Safari check”.', 60_000);
      await b.link('Safari check');
      await b.saved();
      await b.sources();
      out.summaryB = await b.jsAsync('window.quotato.summary().then(arguments[0])');
      out.summaryEqual = JSON.stringify(out.summaryA) === JSON.stringify(out.summaryB);
      out.copyB = await copied(b, `li[data-note="${note.id}"] button`);
      out.copyEqual = JSON.stringify(out.copyA.bytes) === JSON.stringify(out.copyB.bytes);
      await b.link('Read');
      out.readerB = await b.ready();
      await b.frame(0);
      await b.js('document.querySelector(\'.page[data-page="1"]\').scrollIntoView()');
      out.coverB = await b.until(`const c = (() => {${COVER}})(); return c.marks && c`, 'highlight redrawn', 15_000, [
        1,
        note.id,
        sel.words,
      ]);
    } finally {
      await b.close();
    }
  } catch (e) {
    out.error = String(e.stack ?? e);
    out.page = await a.js('return document.body.innerText').catch(() => null);
    await a.close();
  }
  return out;
}

// H3 in Safari: the M3 lateness probe without throttling (WebDriver can't throttle Safari). The probe
// starts once the read page has loaded, so it covers the reader's open and the scroll, not navigation.
async function lateness() {
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const s = await session();
    try {
      await newProjectWithFile(s, `Lateness ${i + 1}`, SOULS);
      await s.go(
        await s.js(
          "return new URL(document.querySelector('ul.files a').href).pathname + new URL(document.querySelector('ul.files a').href).search",
        ),
      );
      await s.js(`
        const probe = { worst: 0 }; window.probe = probe; let due = performance.now() + 50;
        const tick = () => { const now = performance.now(); probe.worst = Math.max(probe.worst, now - due); due = now + 50; setTimeout(tick, 50); };
        setTimeout(tick, 50);`);
      const state = await s.ready();
      await s.frame(0);
      for (const n of [2, 40, 100, 160, 220, 288]) {
        await s.js(`document.querySelector('.page[data-page="${n}"]').scrollIntoView()`);
        const sel = n < 284 ? '.textLayer span' : '.textLayer';
        await s.until(`return document.querySelector('.page[data-page="${n}"] ${sel}')`, `page ${n}`, 60_000);
      }
      await s.parent();
      await sleep(1000);
      runs.push({ pages: state.pages, worst: Math.round(await s.js('return window.probe.worst')) });
    } catch (e) {
      runs.push({ error: String(e.message ?? e) });
    } finally {
      console.error(`run ${i + 1}:`, JSON.stringify(runs[i]));
      await s.close();
    }
  }
  return runs;
}

const phase = process.argv[2];
const before = execFileSync('pbpaste').toString();
try {
  const result = phase === 'app' ? await app() : await lateness();
  writeFileSync(`e2e/results/safari-${phase}.json`, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 1));
  const passed =
    phase === 'app'
      ? !result.error &&
        result.startedEmpty &&
        result.restoreStartedEmpty &&
        result.badgeBefore === 'at-risk' &&
        result.quoteMatches &&
        result.summaryEqual &&
        result.copyEqual &&
        [result.copyA, result.copyB].every(
          (c) => c.clipboard.plain === c.bytes.text && c.clipboard.html.includes('<i'),
        ) &&
        [result.coverA, result.coverB].every((c) => c.cover >= 0.9 && c.excess <= 0.1)
      : result.every((r) => !r.error && r.worst < 200);
  if (!passed) process.exitCode = 1;
} finally {
  execFileSync('pbcopy', { input: before });
}
