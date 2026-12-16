import { err, ok, type Result } from '@quotato/core/errors';
import {
  backupSize,
  checkDoc,
  type Files,
  type Imported,
  LIMITS,
  type PageText,
  summarize,
} from '@quotato/core/file/backup';
import { type MergePreview, mergePreview } from '@quotato/core/file/merge';
import { uuidv7 } from '@quotato/core/model/id';
import type { BlobRef } from '@quotato/core/model/types';
import { IMPORT, readSource } from '@quotato/core/model/ydoc';
import * as Y from 'yjs';
import { handoff } from './handoff.svelte.ts';
import { forgetFiles, forgetStaged, getBytes, getPageText, hasBytes, putBytes, putPageText } from './storage/files.ts';
import { askPersist, dbName, type ProjectSession, readSnapshot, writeBackup } from './storage/project.svelte.ts';
import { quotaCheck } from './storage/quota.svelte.ts';
import type { Req } from './workers/backup.worker.ts';

const WATCHDOG_MS = 10_000;

// A fresh worker per job, terminated after. Applying a Yjs update has no time bound of its own, so a
// hostile one is stopped from here.
function job<T>(req: Req, transfer: Transferable[] = []): Promise<Result<T>> {
  const worker = new Worker(new URL('./workers/backup.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (r: Result<T>) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(r);
    };
    worker.onmessage = ({ data }) => {
      if (data.type === 'applying') timer ??= setTimeout(() => done(err('F014')), WATCHDOG_MS);
      else done(data.result);
    };
    worker.onerror = (e) => done(err('F015', e.message));
    worker.postMessage(req, transfer);
  });
}

// Every file the doc refers to, tombstoned sources included (a backup is the exact snapshot).
export function refsOf(doc: Y.Doc): BlobRef[] {
  const out = new Map<string, BlobRef>();
  for (const id of doc.getMap('sources').keys()) {
    for (const ref of Object.values(readSource(doc, id)?.blobs ?? {}))
      out.set(`${ref.sha256}:${ref.pageText?.extractor}`, ref);
  }
  return [...out.values()];
}

async function filesOf(projectId: string, refs: BlobRef[]): Promise<Files> {
  const blobs = new Map<string, Uint8Array>();
  const pagetext: PageText[] = [];
  for (const ref of refs) {
    const bytes = blobs.has(ref.sha256) ? undefined : await getBytes(projectId, ref.sha256);
    if (bytes) blobs.set(ref.sha256, new Uint8Array(bytes));
    if (!ref.pageText) continue;
    const pages = await getPageText(projectId, ref.sha256, ref.pageText.extractor);
    if (pages) pagetext.push({ sha: ref.sha256, extractor: ref.pageText.extractor, pages });
  }
  return { blobs, pagetext };
}

// Attachments wait in line, so two picked at once can't both take room only one of them has.
let line: Promise<unknown> = Promise.resolve();
export function inLine<T>(fn: () => Promise<T>): Promise<T> {
  const run = line.then(fn);
  line = run.catch(() => undefined);
  return run;
}

// Plan V3: a backup is capped at LIMITS.total unpacked. What's left of it, counting each file once and every
// page text; and the project's files, biggest first, for when there's nothing left.
export async function backupRoom(session: ProjectSession) {
  const update = Y.encodeStateAsUpdateV2(session.doc);
  const refs = refsOf(session.doc);
  const files = new Map(refs.map((r) => [r.sha256, r]));
  const pagetext: PageText[] = [];
  for (const ref of refs) {
    if (!ref.pageText) continue;
    const pages = await getPageText(session.projectId, ref.sha256, ref.pageText.extractor);
    if (pages) pagetext.push({ sha: ref.sha256, extractor: ref.pageText.extractor, pages });
  }
  const used = backupSize(
    update,
    [...files.values()].map((r) => r.bytes),
    pagetext,
    new Date().toISOString(),
  );
  return {
    left: LIMITS.total - used,
    biggest: [...files.values()].sort((a, b) => b.bytes - a.bytes).map((r) => ({ name: r.name, bytes: r.bytes })),
  };
}

// A file name from a title: letters, digits, spaces, _ and - only.
export const safeName = (title: string) => title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'project';
export const fileName = (title: string, ext: string) => `${safeName(title)}.${ext}`;

export function saveFile(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// R12: snapshot, read the files it refers to, build and verify in the worker. `edits` is the session's count at the
// snapshot; `missing` names files this device doesn't have, which the backup can't hold.
export async function buildBackup(
  session: ProjectSession,
): Promise<Result<{ zip: Uint8Array; missing: string[]; edits: number }>> {
  // A project over the cap (files attached before the check) keeps its last good backup and names its files.
  const room = await backupRoom(session);
  if (room.left < 0) return err('F003', room.biggest.map((f) => f.name).join(', '));
  const update = Y.encodeStateAsUpdateV2(session.doc);
  const refs = refsOf(session.doc); // read with the snapshot, before any await
  const edits = session.edits;
  const files = await filesOf(session.projectId, refs);
  const r = await job<{ zip: Uint8Array; missing: string[] }>(
    { type: 'export', update, files, exportedAt: new Date().toISOString() },
    [...files.blobs.values()].map((b) => b.buffer as ArrayBuffer),
  );
  return r.ok ? ok({ ...r.value, edits }) : r;
}

// The backup record once a file holding the snapshot is out: edits made since aren't in it. A full localStorage
// shows the quota banner; the file is out either way.
export function recordBackup(session: ProjectSession, edits: number) {
  try {
    writeBackup(session.projectId, { at: Date.now(), edits: session.edits - edits });
  } catch (e) {
    if (!quotaCheck(e)) throw e;
  }
}

// Back up as a download.
export async function backUp(session: ProjectSession): Promise<Result<{ missing: number }>> {
  const r = await buildBackup(session);
  if (!r.ok) return r;
  saveFile(
    fileName(session.title, 'quotato'),
    new Blob([r.value.zip as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }),
  );
  recordBackup(session, r.value.edits);
  return ok({ missing: r.value.missing.length });
}

// Creates a project's database as y-indexeddb would (its stores, then the whole state as one row), all in
// the transaction that creates it: the database appears only with its contents, and a refusal leaves no
// database behind. Its failure is reported, where y-indexeddb's whenSynced never settles.
export function writeDoc(projectId: string, doc: Y.Doc): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(dbName(projectId));
    let created = false;
    open.onupgradeneeded = () => {
      created = true;
      open.result.createObjectStore('updates', { autoIncrement: true }).add(Y.encodeStateAsUpdate(doc));
      open.result.createObjectStore('custom');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      open.result.close();
      if (created) resolve();
      else reject(new Error('the project already exists'));
    };
  });
}

const exists = async (projectId: string) => (await indexedDB.databases()).some((d) => d.name === dbName(projectId));

type Opened = { projectId: string; missing: number };
export type Incoming = Omit<Imported, 'doc'>;

// A backup read and checked in the worker; `here`: a project with its id is in this browser (R13: merge or copy).
export async function readBackupFile(file: File): Promise<Result<Incoming & { here: boolean }>> {
  const r = await job<Incoming>({ type: 'import', file });
  return r.ok ? ok({ ...r.value, here: await exists(r.value.manifest.projectId) }) : r;
}

// R13: Restore keeps the id when no project here has it; Open as copy takes a new one. The project's lock is held
// throughout, its files go in before its doc, and the doc is read back and compared before anything counts as done;
// on any failure everything written is removed.
export async function restore(incoming: Incoming, copy: boolean): Promise<Result<Opened>> {
  const { manifest, update, blobs, pagetext, missing } = incoming;
  const projectId = copy ? uuidv7() : manifest.projectId;
  return navigator.locks.request(dbName(projectId), { ifAvailable: true }, async (lock): Promise<Result<Opened>> => {
    if (!lock || (await exists(projectId))) return err('F015', 'the project appeared while opening');
    const doc = new Y.Doc();
    Y.applyUpdateV2(doc, update, IMPORT);
    if (copy) doc.transact(() => doc.getMap('meta').set('id', projectId), IMPORT);
    try {
      for (const [sha, data] of blobs) await putBytes(projectId, sha, data.buffer as ArrayBuffer);
      for (const t of pagetext) await putPageText(projectId, t.sha, t.extractor, t.pages);
      await writeDoc(projectId, doc);
      const back = new Y.Doc();
      await readSnapshot(projectId, back);
      if (!Y.equalSnapshots(Y.snapshot(back), Y.snapshot(doc)))
        throw new Error('the saved project reads back differently');
    } catch (e) {
      await new Promise((done) => {
        const del = indexedDB.deleteDatabase(dbName(projectId));
        del.onsuccess = del.onerror = del.onblocked = done;
      });
      await forgetFiles(projectId).catch(() => undefined);
      return err('F015', String(e));
    }
    askPersist(); // R14: a restore is this project's first save here
    return ok({ projectId, missing: missing.length });
  });
}

// Open a backup: one of a project that is here is handed to that project, whose writer tab offers merge or copy
// (`merge`); any other restores under its own id.
export async function openBackup(file: File): Promise<Result<Opened & { merge?: true }>> {
  const r = await readBackupFile(file);
  if (!r.ok) return r;
  // Restored alone it would look whole without its PDFs, which live in the folder's attachments/.
  if (r.value.manifest.storage === 'folder') return err('F017');
  const { projectId } = r.value.manifest;
  if (!r.value.here) return restore(r.value, false);
  handoff.merge = { projectId, incoming: r.value };
  return ok({ projectId, missing: 0, merge: true });
}

// A merged doc must pass the import checks and fit a backup. Page text comes from what's arriving, else this project.
export async function checkMerged(
  projectId: string,
  merged: Y.Doc,
  incoming: Pick<Incoming, 'manifest' | 'pagetext'>,
): Promise<Result<Map<string, BlobRef[]>>> {
  const refs = checkDoc(merged, incoming.manifest);
  if (!refs.ok) return refs;
  const pagetext: PageText[] = [...incoming.pagetext];
  for (const [sha, rs] of refs.value)
    for (const ex of new Set(rs.flatMap((r) => (r.pageText ? [r.pageText.extractor] : []))))
      if (!pagetext.some((t) => t.sha === sha && t.extractor === ex)) {
        const pages = await getPageText(projectId, sha, ex);
        if (pages) pagetext.push({ sha, extractor: ex, pages });
      }
  const bytes = [...refs.value.values()].map((rs) => (rs[0] as BlobRef).bytes);
  const size = backupSize(Y.encodeStateAsUpdateV2(merged), bytes, pagetext, new Date().toISOString());
  return size > LIMITS.total ? err('F003') : refs;
}

export type Prepared = { preview: MergePreview; safety: Uint8Array; version: number };

// Merge on import, before the student confirms: a verified backup of the project as it is and the merged doc,
// both from one settled version. The merged doc must pass the import checks and fit a backup (Open as a copy is
// still there if it doesn't).
export async function prepareMerge(session: ProjectSession, incoming: Incoming): Promise<Result<Prepared>> {
  await session.settled();
  const version = session.version;
  const safety = await buildBackup(session);
  if (!safety.ok) return safety;
  const theirs = new Y.Doc();
  Y.applyUpdateV2(theirs, incoming.update);
  const preview = mergePreview(session.doc, theirs);
  const refs = await checkMerged(session.projectId, preview.merged, incoming);
  if (!refs.ok) return refs;
  // Files and page text the project refers to but doesn't hold, which the backup brings: a merge restores them
  // even when the documents already match. Files already new to the project are in the preview's adds.
  const here = new Set(refsOf(session.doc).map((r) => r.sha256));
  for (const [sha, rs] of refs.value) {
    if (!here.has(sha)) continue;
    const lacks =
      (incoming.blobs.has(sha) && !(await getBytes(session.projectId, sha))) ||
      (
        await Promise.all(
          incoming.pagetext
            .filter((t) => t.sha === sha)
            .map(async (t) => !(await getPageText(session.projectId, sha, t.extractor))),
        )
      ).some(Boolean);
    if (lacks) {
      preview.adds.files.push((rs[0] as BlobRef).name);
      preview.same = false;
    }
  }
  // An edit made while this ran: the safety backup and the preview describe an older project.
  if (session.version !== version) return prepareMerge(session, incoming);
  return ok({ preview, safety: safety.value.zip, version });
}

// On Merge: the safety backup downloads, the backup's files and page text the project lacks are staged, then the
// merge commits in one row. A failure before the commit takes back only what was staged.
export async function commitMerge(session: ProjectSession, incoming: Incoming, p: Prepared): Promise<Result<string>> {
  if (session.mode !== 'writer' || session.closed || session.version !== p.version) return err('F016');
  const name = fileName(`${session.title} before merge`, 'quotato');
  saveFile(name, new Blob([p.safety as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }));
  const staged = newStaged();
  try {
    await stage(session.projectId, incoming, staged);
    // An edit while the files staged: the student approved, and the safety backup holds, an older project.
    if (session.version !== p.version) {
      await takeBack(session, staged);
      return err('F016');
    }
    // Throws only when the merge's row didn't commit.
    await session.merge(p.preview.update);
  } catch (e) {
    await takeBack(session, staged);
    return err('F015', String(e));
  }
  return ok(name);
}

// What a merge stored before its doc commits, so a failure can take it back.
type Staged = { shas: string[]; texts: [string, number][] };
export const newStaged = (): Staged => ({ shas: [], texts: [] });

// The files and page text the project lacks, stored before the doc that refers to them.
export async function stage(projectId: string, files: Files, staged: Staged) {
  for (const [sha, data] of files.blobs)
    if (!(await hasBytes(projectId, sha))) {
      staged.shas.push(sha);
      await putBytes(projectId, sha, data.buffer as ArrayBuffer);
    }
  for (const t of files.pagetext)
    if (!(await getPageText(projectId, t.sha, t.extractor))) {
      staged.texts.push([t.sha, t.extractor]);
      await putPageText(projectId, t.sha, t.extractor, t.pages);
    }
}

// Taking back what was staged spares any key the project has come to use meanwhile (the same PDF attached).
export function takeBack(session: ProjectSession, staged: Staged) {
  const live = new Set(refsOf(session.doc).map((r) => r.sha256));
  return forgetStaged(
    session.projectId,
    staged.shas.filter((s) => !live.has(s)),
    staged.texts.filter(([s]) => !live.has(s)),
  ).catch(() => undefined);
}

// Test hook for the H4 gate: what a restore must reproduce, from what this device holds.
export async function summaryOf(session: ProjectSession) {
  return summarize(session.doc, await filesOf(session.projectId, refsOf(session.doc)));
}
