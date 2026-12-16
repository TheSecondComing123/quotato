import fc from 'fast-check';
import { strToU8, unzipSync, type Zippable, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { dismiss, snapshot } from '../checks/engine';
import { check } from '../checks/rules';
import type { QErrorCode } from '../errors';
import { emptyForm, saveForm } from '../model/forms';
import { uuidv7 } from '../model/id';
import type { BlobRef, Note } from '../model/types';
import {
  addBlobRef,
  column,
  createNote,
  createProject,
  createQuestion,
  createSource,
  deleteQuestion,
  fileNote,
  listCopies,
  listSources,
  MIN_CLIENT_VERSION,
  placeNote,
  rememberCopy,
  SCHEMA_VERSION,
  setCsl,
  tombstone,
} from '../model/ydoc';
import { MAX_CLIP_BYTES, MAX_CLIP_SIDE } from '../reader/clip';
import { png } from '../reader/png.testing';
import {
  backupSize,
  buildBackup,
  buildFolderFile,
  canonical,
  exportBackup,
  type Files,
  importBackup,
  LIMITS,
  refsOf,
  sha256,
  summarize,
} from './backup';
import { badge } from './badge';

const notesOf = (doc: Y.Doc, id: string) => doc.getMap<Y.Map<unknown>>('notes').get(id) as Y.Map<unknown>;
const blob = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>]);
const pdf = strToU8('%PDF-1.7 a small file\n%%EOF');
const pages = ['First page & more', 'Second page'];

// A project with everything H4 names: a typed source with an escaped "&", an edited field, a file with page
// text, a highlight note, a long typed quote, a deleted note and a dismissed finding. Plus V0's question
// with a note filed under it, and a deleted question.
async function project() {
  const doc = new Y.Doc();
  createProject(doc, { id: uuidv7(), title: 'History Day', style: 'mla-9' });
  const book = saveForm(doc, { ...emptyForm('book'), title: 'Tom & Jerry', people: [{ given: 'A', family: 'B' }] });
  const article = createSource(doc, {
    csl: { type: 'article-journal', title: 'Old' },
    provenance: { title: 'crossref' },
  });
  setCsl(doc, article, 'title', 'Edited', 'typed');
  const sha = await sha256(pdf);
  const pageText = { extractor: 1, sha256: await sha256(strToU8(JSON.stringify(pages))) };
  addBlobRef(doc, book, {
    sha256: sha,
    mime: 'application/pdf',
    bytes: pdf.length,
    name: 'a.pdf',
    pageOffset: 4,
    pageText,
  });
  const filed = createNote(doc, {
    sourceId: book,
    evidence: {
      quote: 'First page',
      selectors: [
        { type: 'PageSelector', page: 1, extractor: 1 },
        { type: 'TextPositionSelector', start: 0, end: 10 },
        { type: 'TextQuoteSelector', exact: 'First page', prefix: '', suffix: ' & more' },
      ],
      locator: { label: 'page', value: '5' },
      blob: sha,
    },
  });
  fileNote(doc, filed, createQuestion(doc, 'Why did salt get iodized?'));
  deleteQuestion(doc, createQuestion(doc, 'A deleted question'));
  createNote(doc, { sourceId: article, evidence: { quote: 'x'.repeat(6000), selectors: [] } });
  tombstone(doc, 'note', createNote(doc, { sourceId: article, thinking: { kind: 'idea', text: 'hmm', blind: false } }));
  const [finding] = check(snapshot(doc));
  if (finding) dismiss(doc, snapshot(doc), finding);
  const files: Files = { blobs: new Map([[sha, pdf]]), pagetext: [{ sha, extractor: 1, pages }] };
  return { doc, files, sha, book };
}

const update = (doc: Y.Doc) => Y.encodeStateAsUpdateV2(doc);

async function rejects(file: Uint8Array | Blob, code: QErrorCode, limits = LIMITS) {
  const r = await importBackup(file instanceof Blob ? file : blob(file), undefined, limits);
  expect(r.ok ? 'imported' : r.error).toMatchObject({ code });
}

// A hand-built archive around a doc, for files the exporter would never write.
function pack(doc: Y.Doc, extra: Zippable = {}, manifest: object = {}) {
  const meta = doc.getMap('meta');
  return zipSync(
    {
      'manifest.json': strToU8(
        JSON.stringify({
          format: 'quotato',
          formatVersion: 1,
          schemaVersion: SCHEMA_VERSION,
          minClientVersion: MIN_CLIENT_VERSION,
          appVersion: '0.1.0',
          projectId: meta.get('id'),
          title: meta.get('title'),
          exportedAt: 'now',
          ...manifest,
        }),
      ),
      'doc.yjs': update(doc),
      ...extra,
    },
    { level: 0 },
  );
}

const bare = () => {
  const doc = new Y.Doc();
  createProject(doc, { id: uuidv7(), title: 'T', style: 'mla-9' });
  return doc;
};

// Offsets of each entry's central-directory record and local header, for patching.
function layout(zip: Uint8Array) {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const eocd = zip.length - 22;
  const out = new Map<string, { cd: number; local: number }>();
  let p = v.getUint32(eocd + 16, true);
  for (let n = v.getUint16(eocd + 10, true); n > 0; n--) {
    const len = v.getUint16(p + 28, true);
    const name = String.fromCharCode(...zip.subarray(p + 46, p + 46 + len));
    out.set(name, { cd: p, local: v.getUint32(p + 42, true) });
    p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return { v, out, eocd };
}

describe('round trip (H4)', () => {
  it('a backup reads back equal: state vector, delete set, every record, every file and page text', async () => {
    const { doc, files } = await project();
    const r = await exportBackup(update(doc), files, '2026-12-09T00:00:00Z');
    if (!r.ok) throw new Error(r.error.code);
    expect(r.value.missing).toEqual([]);
    const back = await importBackup(blob(r.value.zip));
    if (!back.ok) throw new Error(`${back.error.code} ${back.error.detail}`);
    expect(canonical(await summarize(back.value.doc, back.value))).toBe(canonical(await summarize(doc, files)));
    expect(back.value.doc.getMap('notes').size).toBe(3); // the deleted note travels as a tombstone
    expect(Object.keys(back.value.doc.getMap('dismissed').toJSON())).toHaveLength(1);
    expect(back.value.doc.getMap('questions').size).toBe(2);
  });

  it('a project where two devices each added an eighth question backs up', async () => {
    const { doc, files } = await project();
    for (let i = 0; i < 6; i++) createQuestion(doc, `Q${i}`);
    const other = new Y.Doc();
    Y.applyUpdateV2(other, update(doc));
    createQuestion(doc, 'eighth here');
    createQuestion(other, 'eighth there');
    Y.applyUpdateV2(doc, update(other));
    const r = await exportBackup(update(doc), files, '2026-12-11T00:00:00Z');
    expect(r.ok ? 'ok' : `${r.error.code} ${r.error.detail}`).toBe('ok');
  });

  it('a column’s order comes back as it was put', async () => {
    const { doc, files } = await project();
    const q = createQuestion(doc, 'Order');
    const ns = [1, 2, 3].map(() => createNote(doc, { sourceId: listSources(doc)[0]?.id as string }));
    for (const n of ns) fileNote(doc, n, q);
    placeNote(doc, ns[2] as string, q, q, 0);
    const r = await exportBackup(update(doc), files, '2026-12-11T00:00:00Z');
    if (!r.ok) throw new Error(r.error.code);
    const back = await importBackup(blob(r.value.zip));
    if (!back.ok) throw new Error(back.error.code);
    expect(column(back.value.doc, q).map((n) => n.id)).toEqual([ns[2], ns[0], ns[1]]);
    // and the export's read-back compares the keys themselves
    expect(Object.keys((await summarize(doc, files)).records.orders as object)).toHaveLength(4);
  });

  it('what each copy gave comes back, and a copy in the wrong shape is refused', async () => {
    const { doc, files } = await project();
    const sourceId = listSources(doc)[0]?.id as string;
    const locator = { label: 'page', value: '12 n. 3' };
    rememberCopy(doc, { sourceId, style: 'chicago-17-notes', mode: 'noteFull', locator, text: 'Hale, Salt, 12 n. 3.' });
    const r = await exportBackup(update(doc), files, '2026-12-11T00:00:00Z');
    if (!r.ok) throw new Error(r.error.code);
    const back = await importBackup(blob(r.value.zip));
    if (!back.ok) throw new Error(back.error.code);
    expect(listCopies(back.value.doc, 'chicago-17-notes')).toEqual([
      expect.objectContaining({ sourceId, mode: 'noteFull', locator, text: 'Hale, Salt, 12 n. 3.' }),
    ]);
    expect(Object.keys((await summarize(doc, files)).records.copies as object)).toHaveLength(1);
    const wrong = bare();
    wrong.getMap('copies').set('x mla-9 entry', { text: 1 });
    await rejects(pack(wrong), 'F012');
  });

  it('a file this device no longer has is left out and comes back as missing', async () => {
    const { doc, files, sha } = await project();
    const r = await exportBackup(update(doc), { blobs: new Map(), pagetext: files.pagetext }, 'now');
    if (!r.ok) throw new Error(r.error.code);
    expect(r.value.missing).toEqual([sha]);
    const back = await importBackup(blob(r.value.zip));
    expect(back.ok && back.value.missing).toEqual([sha]);
  });

  it('files and page text nothing refers to are dropped', async () => {
    const doc = bare();
    const stray = await sha256(strToU8('stray'));
    const back = await importBackup(
      blob(pack(doc, { [`blobs/${stray}`]: strToU8('stray'), [`pagetext/${stray}.e1.json`]: strToU8('[]') })),
    );
    expect(back.ok && [back.value.blobs.size, back.value.pagetext.length]).toEqual([0, 0]);
  });
});

describe('hostile files are rejected (R13)', () => {
  it('not a zip, or cut short', async () => {
    await rejects(strToU8('just text'), 'F001');
    const zip = pack(bare());
    await rejects(zip.subarray(0, zip.length - 5), 'F001');
  });

  it('a zip that is not a Quotato backup', async () => {
    await rejects(zipSync({ 'README.txt': strToU8('hi') }), 'F001');
    await rejects(pack(bare(), {}, { format: 'other' }), 'F001');
  });

  it('corrupt: a changed byte, bad deflate, a local header that disagrees, junk before the first entry', async () => {
    const zip = pack(bare());
    const { out } = layout(zip);
    const flipped = zip.slice();
    const at = (out.get('doc.yjs')?.local as number) + 30 + 'doc.yjs'.length + 3;
    flipped[at] = (flipped[at] as number) ^ 0xff;
    await rejects(flipped, 'F002');

    const text = strToU8(Array.from({ length: 2000 }, (_, i) => (i * 7919).toString(36)).join(','));
    const deflated = zipSync({ 'manifest.json': strToU8('{}'), 'notes.json': [text, { level: 6 }] });
    const d = layout(deflated);
    const garbled = deflated.slice();
    garbled.fill(
      0xff,
      (d.out.get('notes.json')?.local as number) + 30 + 10,
      (d.out.get('notes.json')?.local as number) + 50,
    );
    await rejects(garbled, 'F002');

    const renamed = zip.slice();
    renamed[(out.get('doc.yjs')?.local as number) + 30] = 'x'.charCodeAt(0);
    await rejects(renamed, 'F002');

    const shifted = new Uint8Array(zip.length + 4);
    shifted.set(zip, 4);
    await rejects(shifted, 'F002');
  });

  it('encryption, ZIP64 and other compression methods', async () => {
    const zip = pack(bare());
    const { v, out, eocd } = layout(zip);
    const cd = out.get('doc.yjs')?.cd as number;
    const patched = (f: (d: DataView) => void) => {
      const z = zip.slice();
      f(new DataView(z.buffer));
      return z;
    };
    await rejects(
      patched((d) => d.setUint16(cd + 8, v.getUint16(cd + 8, true) | 1, true)),
      'F007',
    );
    await rejects(
      patched((d) => d.setUint32(cd + 20, 0xffffffff, true)),
      'F007',
    );
    await rejects(
      patched((d) => d.setUint16(cd + 10, 12, true)),
      'F007',
    );
    await rejects(
      patched((d) => d.setUint16(eocd + 10, 0xffff, true)),
      'F007',
    );
  });

  it('names off the allowlist: traversal, absolute, backslash, unknown, duplicate', async () => {
    for (const name of ['../doc.yjs', '/etc/passwd', 'blobs\\x', 'evil.js', 'blobs/../../x', 'pagetext/ab.e1.json']) {
      await rejects(pack(bare(), { [name]: strToU8('x') }), 'F008');
    }
    const a = `blobs/${'a'.repeat(64)}`;
    const b = `blobs/${'b'.repeat(64)}`;
    const zip = pack(bare(), { [a]: strToU8('1'), [b]: strToU8('2') });
    const { out } = layout(zip);
    for (const at of [(out.get(b)?.cd as number) + 46, (out.get(b)?.local as number) + 30]) zip.set(strToU8(a), at);
    await rejects(zip, 'F008');
  });

  it('a document that builds on updates it does not carry', async () => {
    const doc = bare();
    const before = Y.encodeStateVector(doc);
    createSource(doc, { csl: { type: 'book', title: 'Later' } });
    const zip = pack(bare(), {}, {});
    const partial = pack(doc, { 'doc.yjs': Y.encodeStateAsUpdateV2(doc, before) });
    await rejects(partial, 'F011');
    await rejects(pack(bare(), { 'doc.yjs': strToU8('not yjs at all') }), 'F011');
    expect((await importBackup(blob(zip))).ok).toBe(true);
  });

  it('records in the wrong shape', async () => {
    const wrongStyle = bare();
    wrongStyle.getMap('meta').set('style', 'apa');
    await rejects(pack(wrongStyle), 'F012');

    const orphan = bare();
    createNote(orphan, { sourceId: uuidv7(), evidence: { quote: 'q', selectors: [] } });
    await rejects(pack(orphan), 'F012');

    const plainCsl = bare();
    const id = createSource(plainCsl, { csl: { type: 'book' } });
    (plainCsl.getMap('sources').get(id) as Y.Map<unknown>).set('csl', { id, type: 'book' });
    await rejects(pack(plainCsl), 'F012');

    for (const bad of [{ author: 'Smith' }, { author: [{ family: 5 }] }, { issued: { 'date-parts': 2020 } }]) {
      const doc = bare();
      createSource(doc, { csl: { type: 'book', ...bad } as never });
      await rejects(pack(doc), 'F012');
    }

    const otherId = bare();
    await rejects(pack(otherId, {}, { projectId: uuidv7() }), 'F012');

    // Order keys placeAt can't read: in the order map, a legacy filing and Unsorted.
    for (const set of [
      (doc: Y.Doc, n: string, q: string) => doc.getMap('orders').set(`${n} ${q}`, 'zz'),
      (doc: Y.Doc, n: string, q: string) =>
        notesOf(doc, n).set('questions', new Y.Map([[q, { filedAt: 'x', order: 'a00' }]])),
      (doc: Y.Doc, n: string) => notesOf(doc, n).set('order', 'zz'),
    ]) {
      const doc = bare();
      const n = createNote(doc, { sourceId: createSource(doc, { csl: { type: 'book' } }) });
      const q = createQuestion(doc, 'q');
      fileNote(doc, n, q);
      set(doc, n, q);
      await rejects(pack(doc), 'F012');
    }

    const unknownQuestion = bare();
    const note = createNote(unknownQuestion, { sourceId: createSource(unknownQuestion, { csl: { type: 'book' } }) });
    const asked = createQuestion(unknownQuestion, 'q');
    fileNote(unknownQuestion, note, asked);
    unknownQuestion.getMap('questions').delete(asked);
    await rejects(pack(unknownQuestion), 'F012');

    const outOfRange = bare();
    (outOfRange.getMap('questions').get(createQuestion(outOfRange, 'q')) as Y.Map<unknown>).set('colour', 9);
    await rejects(pack(outOfRange), 'F012');
  });

  it('markup outside citeproc’s subset in a citation field (R4)', async () => {
    for (const csl of [
      { type: 'book', title: '<img src=x onerror=alert(1)>' },
      { type: 'book', author: [{ family: '<svg onload=alert(1)>' }] },
      { type: 'book', title: 'raw & unescaped' },
    ]) {
      const doc = bare();
      createSource(doc, { csl });
      await rejects(pack(doc), 'F013');
    }
  });

  it('markup in an indirect quote’s stub, and a stub in the wrong shape', async () => {
    const withSpeaker = (speaker: unknown) => {
      const doc = bare();
      const sourceId = createSource(doc, { csl: { type: 'book', title: 'Souls' } });
      createNote(doc, { sourceId, speaker: speaker as never });
      return pack(doc);
    };
    await rejects(withSpeaker({ name: '<img src=x onerror=alert(1)>' }), 'F013');
    await rejects(
      withSpeaker({ name: 'W', original: { author: [{ family: 'W' }], title: '<svg onload=alert(1)>' } }),
      'F013',
    );
    await rejects(withSpeaker({ name: '' }), 'F012');
    await rejects(withSpeaker({ name: 'W', original: { author: 'W' } }), 'F012');
  });

  it('made by a newer Quotato', async () => {
    await rejects(pack(bare(), {}, { formatVersion: 2 }), 'F009');
    await rejects(pack(bare(), {}, { minClientVersion: '9.0.0' }), 'F009');
    const doc = bare();
    doc.getMap('meta').set('minClientVersion', '0.10.0');
    await rejects(pack(doc), 'F009');
  });

  it('a file or page text that does not match its hash or size', async () => {
    const { doc, sha } = await project();
    const pt = `pagetext/${sha}.e1.json`;
    await rejects(pack(doc, { [`blobs/${sha}`]: strToU8('%PDF-1.7 something else') }), 'F010');
    await rejects(pack(doc, { [`blobs/${sha}`]: pdf, [pt]: strToU8('["tampered"]') }), 'F010');
  });
});

// V9: a clipped region of a scanned page is a note's own picture, a file the backup carries by its reference.
describe('scan clips', () => {
  // A clip note on the project's source, with a picture of these bytes and a reference altered by `over`.
  async function clip(doc: Y.Doc, data = png(120, 80), over: Partial<BlobRef> = {}) {
    const sha = await sha256(data);
    const image = { sha256: sha, mime: 'image/png', bytes: data.length, name: 'Clip, page 2.png', ...over };
    const evidence = {
      quote: 'A grey square.',
      selectors: [{ type: 'PageSelector' as const, page: 2, extractor: 1 }],
      locator: { label: 'page' as const, value: '2' },
      clip: { page: 2, rect: [10, 20, 70, 60] as [number, number, number, number], image },
    };
    const id = createNote(doc, { sourceId: listSources(doc)[0]?.id as string, evidence });
    return { id, sha, data, evidence };
  }
  const evidenceOf = (doc: Y.Doc, id: string) =>
    doc.getMap<Y.Map<unknown>>('notes').get(id)?.get('evidence') as Note['evidence'];
  const only = <T>(r: { ok: true; value: T } | { ok: false; error: { code: string; detail?: string } }) => {
    if (!r.ok) throw new Error(`${r.error.code} ${r.error.detail}`);
    return r.value;
  };

  it('are gathered with the source’s files: once for a shared picture, and from a deleted note too', async () => {
    const { doc, sha } = await project();
    const a = await clip(doc);
    await clip(doc); // the same region again: the same bytes, the same reference
    const b = await clip(doc, png(40, 30));
    tombstone(doc, 'note', b.id);
    expect(
      refsOf(doc)
        .map((r) => r.sha256)
        .sort(),
    ).toEqual([sha, a.sha, b.sha].sort());
    expect(refsOf(doc).find((r) => r.sha256 === a.sha)).toMatchObject({ mime: 'image/png', bytes: a.data.length });
  });

  it('come back byte for byte, with their note, after a backup', async () => {
    const { doc, files } = await project();
    const c = await clip(doc);
    const withClip: Files = { ...files, blobs: new Map([...files.blobs, [c.sha, c.data]]) };
    const zip = only(await exportBackup(update(doc), withClip, '2026-12-16T00:00:00Z')).zip;
    const back = only(await importBackup(blob(zip)));
    expect(back.missing).toEqual([]);
    expect(back.blobs.get(c.sha)).toEqual(c.data);
    expect(evidenceOf(back.doc, c.id)).toEqual(c.evidence);
    expect(canonical(await summarize(back.doc, back))).toBe(canonical(await summarize(doc, withClip)));
  });

  it('are missing when this device has no picture, and the rest of the backup holds', async () => {
    const { doc, files } = await project();
    const c = await clip(doc);
    const r = only(await exportBackup(update(doc), files, 'now'));
    expect(r.missing).toEqual([c.sha]);
  });

  it('are refused when the picture isn’t a PNG within the caps, even if its hash and size match', async () => {
    const text = strToU8('<svg onload=alert(1)>'.repeat(5));
    const tall = png(10, MAX_CLIP_SIDE + 1);
    for (const data of [text, tall, png(0, 5), png(10, 10).slice(0, -1)]) {
      const doc = (await project()).doc;
      const c = await clip(doc, data);
      await rejects(pack(doc, { [`blobs/${c.sha}`]: data }), 'F010');
    }
  });

  it('are refused when the picture’s hash or size isn’t its reference’s', async () => {
    const doc = (await project()).doc;
    const c = await clip(doc);
    await rejects(pack(doc, { [`blobs/${c.sha}`]: png(120, 81) }), 'F010');
    const wrongSize = (await project()).doc;
    const w = await clip(wrongSize, png(120, 80), { bytes: png(120, 80).length + 1 });
    await rejects(pack(wrongSize, { [`blobs/${w.sha}`]: w.data }), 'F010');
  });

  it('are refused when the reference isn’t a PNG’s or is past the cap, or the rectangle isn’t four numbers', async () => {
    const shapes: Partial<BlobRef>[] = [
      { mime: 'application/pdf' },
      { bytes: 0 },
      { bytes: MAX_CLIP_BYTES + 1 },
      { sha256: 'abc' },
    ];
    for (const over of shapes) {
      const doc = (await project()).doc;
      await clip(doc, png(120, 80), over);
      await rejects(pack(doc), 'F012');
    }
    const doc = (await project()).doc;
    const c = await clip(doc);
    const notes = doc.getMap<Y.Map<unknown>>('notes');
    const bent = (change: (e: NonNullable<Note['evidence']>) => void) => {
      const ev = structuredClone(evidenceOf(doc, c.id)) as NonNullable<Note['evidence']>;
      change(ev);
      notes.get(c.id)?.set('evidence', ev);
    };
    bent((e) => ((e.clip as { rect: number[] }).rect = [1, 2, 3]));
    await rejects(pack(doc), 'F012');
    bent((e) => ((e.clip as { rect: number[] }).rect = [1, 2, 3, -4]));
    await rejects(pack(doc), 'F012');
    bent((e) => delete (e.clip as { image?: unknown }).image);
    await rejects(pack(doc), 'F012');
  });

  it('count toward the 300 MB a backup holds', async () => {
    const { doc, files } = await project();
    const c = await clip(doc);
    const alone = backupSize(update(doc), [pdf.length], files.pagetext, 'now');
    expect(backupSize(update(doc), [pdf.length, c.data.length], files.pagetext, 'now')).toBe(alone + c.data.length);
  });
});

describe('caps (R13)', () => {
  it('each cap passes at its limit and fails one over', async () => {
    const doc = bare();
    const zip = pack(doc, { 'README.txt': strToU8('x'.repeat(100)) });
    const sizes = layout(zip);
    const total = [...sizes.out.keys()].reduce(
      (a, n) => a + sizes.v.getUint32((sizes.out.get(n)?.cd as number) + 24, true),
      0,
    );
    const docLen = update(doc).length;
    const at = (o: Partial<typeof LIMITS>) => ({ ...LIMITS, ...o });
    expect((await importBackup(blob(zip), undefined, at({ total, doc: docLen, entries: 3 }))).ok).toBe(true);
    await rejects(zip, 'F003', at({ total: total - 1 }));
    await rejects(zip, 'F004', at({ doc: docLen - 1 }));
    await rejects(zip, 'F005', at({ entries: 2 }));
  });

  it('a bomb is refused before anything is inflated', async () => {
    const bomb = zipSync({
      'manifest.json': strToU8('{}'),
      'README.txt': [new Uint8Array(50 * 1024 * 1024), { level: 9 }],
    });
    await rejects(bomb, 'F006');
    await rejects(pack(bare(), { 'doc.yjs': new Uint8Array(LIMITS.doc + 1) }), 'F004');
  });

  it('5,000 entries pass and 5,001 fail', async () => {
    const extra = (n: number) =>
      Object.fromEntries(
        Array.from({ length: n }, (_, i) => [`blobs/${i.toString(16).padStart(64, '0')}`, strToU8('x')]),
      );
    expect((await importBackup(blob(pack(bare(), extra(LIMITS.entries - 2))))).ok).toBe(true);
    await rejects(pack(bare(), extra(LIMITS.entries - 1)), 'F005');
  });

  it('a valid backup of exactly 300 MB unpacked imports, one byte more fails', { timeout: 120_000 }, async () => {
    const big = new Uint8Array(LIMITS.total);
    const doc = bare();
    const id = createSource(doc, { csl: { type: 'book' } });
    const build = async (len: number) => {
      const data = big.subarray(0, len);
      const d = new Y.Doc();
      d.clientID = 1; // a random id's encoded length would move the total between tries
      Y.applyUpdateV2(d, update(doc));
      addBlobRef(d, id, { sha256: await sha256(data), mime: 'application/pdf', bytes: len, name: 'big.pdf' });
      return { d, data, sha: await sha256(data) };
    };
    const totalOf = (zip: Uint8Array) => {
      const { v, out } = layout(zip);
      return [...out.values()].reduce((a, e) => a + v.getUint32(e.cd + 24, true), 0);
    };
    // The blob's size is in the doc, so settle the size and the doc together.
    let len = LIMITS.total - 4096;
    let built = await build(len);
    let zip = pack(built.d, { [`blobs/${built.sha}`]: built.data });
    for (let i = 0; i < 4 && totalOf(zip) !== LIMITS.total; i++) {
      len += LIMITS.total - totalOf(zip);
      built = await build(len);
      zip = pack(built.d, { [`blobs/${built.sha}`]: built.data });
    }
    expect(totalOf(zip)).toBe(LIMITS.total);
    const r = await importBackup(blob(zip));
    expect(r.ok ? r.value.blobs.size : r.error).toBe(1);
    const { d, data, sha } = built;
    await rejects(pack(d, { [`blobs/${sha}`]: data, 'README.txt': strToU8('!') }), 'F003');
  });

  it('a valid backup at exactly 20:1 imports, one byte more fails', async () => {
    const doc = bare();
    const make = (n: number) => pack(doc, { 'README.txt': [new Uint8Array(n), { level: 9 }] });
    const totalOf = (zip: Uint8Array) => {
      const { v, out } = layout(zip);
      return [...out.values()].reduce((a, e) => a + v.getUint32(e.cd + 24, true), 0);
    };
    // Unpacked minus 20 x packed climbs by 1 per added byte and drops by 19 when the packed size grows:
    // find where it crosses zero, then step to the exact boundary and just past it.
    const gap = (n: number) => totalOf(make(n)) - LIMITS.ratio * make(n).length;
    let lo = 1;
    let hi = 1 << 20;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (gap(mid) < 0) lo = mid;
      else hi = mid;
    }
    let n = Math.max(1, lo - 200);
    while (gap(n) !== 0) n++;
    expect((await importBackup(blob(make(n)))).ok).toBe(true);
    let over = n + 1;
    while (gap(over) <= 0) over++;
    await rejects(make(over), 'F006');
  });
});

describe('badge (decision 0018)', () => {
  const at = (folder: 'saved' | 'due' | 'failed' | undefined, evictable = false, quotaError = false) =>
    badge({ folder, quotaError, evictable });
  it('says where the project is, and whether the folder has every edit', () => {
    expect(at('saved')).toBe('folder');
    expect(at('due')).toBe('folder-due');
    expect(at('failed')).toBe('folder-failed');
    expect(at(undefined)).toBe('browser');
  });
  it('warns only for a real risk: Safari not installed, or a quota error even with a folder', () => {
    expect(at(undefined, true)).toBe('at-risk');
    expect(at('saved', true)).toBe('folder');
    expect(at('saved', false, true)).toBe('at-risk');
  });
});

it('backupSize is the unpacked size the importer counts', async () => {
  const { doc, files } = await project();
  const update = Y.encodeStateAsUpdateV2(doc);
  const at = '2026-12-10T00:00:00.000Z';
  const entries = unzipSync(buildBackup(update, files, at));
  const unpacked = Object.values(entries).reduce((n, e) => n + e.length, 0);
  const sizes = [...files.blobs.values()].map((b) => b.length);
  expect(backupSize(update, sizes, files.pagetext, at)).toBe(unpacked);
});

// Decision 0018: each browser writes its own doc-only file; any order of reading them gives every browser's edits.
describe('folder files', () => {
  it('are refused nothing by the importer, say what they are, and hold no files', async () => {
    const doc = new Y.Doc();
    createProject(doc, { id: uuidv7(), title: 'Folder', style: 'mla-9' });
    const r = await importBackup(
      new Blob([buildFolderFile(Y.encodeStateAsUpdateV2(doc), 'now') as Uint8Array<ArrayBuffer>]),
    );
    expect(r.ok && r.value.manifest.storage).toBe('folder');
    expect(Object.keys(unzipSync(buildFolderFile(Y.encodeStateAsUpdateV2(doc), 'now')))).not.toContain('blobs/');
  });

  it('merged in any order hold every browser’s edits', async () => {
    const base = new Y.Doc();
    createProject(base, { id: uuidv7(), title: 'Folder', style: 'mla-9' });
    const start = Y.encodeStateAsUpdate(base);
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(fc.stringMatching(/^[a-z ]{0,8}$/), { maxLength: 4 }), { minLength: 1, maxLength: 4 }),
        fc.func(fc.integer()),
        async (devices, key) => {
          const files: Uint8Array[] = [];
          const titles: string[] = [];
          for (const added of devices) {
            const doc = new Y.Doc();
            Y.applyUpdate(doc, start);
            for (const title of added) createSource(doc, { csl: { type: 'book', title } });
            titles.push(...added);
            files.push(buildFolderFile(Y.encodeStateAsUpdateV2(doc), 'now'));
          }
          const merged = new Y.Doc();
          for (const f of [...files].sort((a, b) => key(a.length) - key(b.length))) {
            const r = await importBackup(new Blob([f as Uint8Array<ArrayBuffer>]));
            if (!r.ok) throw new Error(r.error.code);
            Y.applyUpdateV2(merged, r.value.update);
          }
          expect(
            listSources(merged)
              .map((s) => s.csl.title)
              .sort(),
          ).toEqual(titles.sort());
        },
      ),
      { numRuns: 50 },
    );
  });
});
