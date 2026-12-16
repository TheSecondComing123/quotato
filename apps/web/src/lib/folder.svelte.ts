import { err, type Result } from '@quotato/core/errors';
import {
  buildFolderFile,
  checkFile,
  type Files,
  type Manifest,
  type PageText,
  sha256,
} from '@quotato/core/file/backup';
import { mergePreview } from '@quotato/core/file/merge';
import type { BlobRef } from '@quotato/core/model/types';
import { readProject } from '@quotato/core/model/ydoc';
import { strToU8 } from 'fflate';
import * as Y from 'yjs';
import { checkMerged, newStaged, readBackupFile, refsOf, restore, safeName, stage, takeBack } from './backup.ts';
import { listProjects } from './projects.ts';
import { getBytes, getPageText, hasBytes } from './storage/files.ts';
import { dbName, type ProjectSession, readSnapshot, summaryOf } from './storage/project.svelte.ts';
import { quotaCheck } from './storage/quota.svelte.ts';
import { strings } from './strings.ts';

// Folder storage, the read side (decision 0018). On Chromium the student picks a folder once. It holds a subfolder
// per project with one doc-only `.quotato` file per browser, and attachments/ with every PDF and page text, kept once
// by hash. A project is the Yjs merge of all its files, matched by manifest.projectId, never by name.
type Entry = (FileSystemDirectoryHandle | FileSystemFileHandle) & { kind: 'directory' | 'file' };
type Dir = FileSystemDirectoryHandle & {
  queryPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
  values(): AsyncIterable<Entry>;
};
type Picker = (o: object) => Promise<Dir>;
const picker = () => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;
export const canUseFolder = () => !!picker();
const KEY = 'folder';

// The folder's handle, kept in IndexedDB. Not `quotato:…`: Start lists those databases as projects.
function handles<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('quotato-handles');
    open.onupgradeneeded = () => open.result.createObjectStore('handles');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const req = run(db.transaction('handles', mode).objectStore('handles'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.transaction?.addEventListener('complete', () => db.close());
    };
  });
}

// none: no folder picked; ready: the app may read it; reconnect: the browser wants a click before it lets the app
// read it again. `unreadable`: files the last scan couldn't read. `why`: the folder itself couldn't be read.
export const folder = $state({
  name: '',
  state: 'none' as 'none' | 'ready' | 'reconnect',
  unreadable: [] as string[],
  why: '',
});
// What the last merge into the open project did, for its banner. `copy`: it failed its checks, and what the other
// browsers wrote can open as a copy; `why`: it couldn't.
export const brought = $state({ projectId: '', text: '', copy: false, why: '' });
// The project whose failed merge the banner has told of. Every focus checks again, but says so once: until a merge
// passes, or the project is opened again, which finds a failure again.
let told = '';
function endFailure() {
  told = '';
  if (brought.copy) {
    brought.text = '';
    brought.copy = false;
    brought.why = '';
  }
}

let dir: Dir | undefined;

// Chrome keeps an installed app's folder permission without asking each visit, so the app offers Install. The event
// comes once per page, when Chrome finds the app installable and not installed.
type InstallPrompt = Event & { prompt(): Promise<unknown> };
export const install = $state({ prompt: undefined as InstallPrompt | undefined });
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  install.prompt = e as InstallPrompt;
});
export async function installApp() {
  await install.prompt?.prompt();
  install.prompt = undefined; // Chrome allows one prompt per event
}

export async function loadFolder() {
  if (!canUseFolder()) return;
  dir = await handles<Dir | undefined>('readonly', (s) => s.get(KEY));
  folder.name = dir?.name ?? '';
  folder.state = !dir
    ? 'none'
    : (await dir.queryPermission({ mode: 'readwrite' })) === 'granted'
      ? 'ready'
      : 'reconnect';
}

// On a click (Connect a folder, Choose another folder). Read and write from the start, so the browser asks once.
// Then every project in this browser goes into the folder.
export async function connectFolder() {
  const pick = picker();
  if (!pick) return;
  try {
    const d = await pick({ id: 'quotato', mode: 'readwrite' });
    await handles('readwrite', (s) => s.put(d, KEY));
  } catch (e) {
    // An admin policy can refuse file access (DefaultFileSystemWriteGuardSetting): projects stay in the browser.
    if ((e as DOMException).name !== 'AbortError') folder.why = strings.folderRefused((e as DOMException).name);
    return;
  }
  folder.why = '';
  where.clear();
  await loadFolder();
  await writeAll();
}

// On a click: the permission prompt needs one. Edits made meanwhile, in any project, are written then.
export async function reconnect() {
  if (!dir || (await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') return;
  folder.state = 'ready';
  await writeAll();
}

type Found = { manifest: Manifest; doc: Y.Doc; others: boolean }; // others: a browser besides this one wrote a file

// Every project in the folder: each browser's file read and checked in the worker, then merged. `skip`: a browser's
// name, whose files are left out.
// ponytail: reads every file on each call; index by subfolder when folders hold more than a few dozen projects.
async function scan(d: Dir, skip = ''): Promise<Map<string, Found>> {
  const found = new Map<string, Found>();
  const unreadable: string[] = [];
  for await (const sub of d.values()) {
    if (sub.kind !== 'directory' || sub.name === 'attachments') continue;
    for await (const f of (sub as Dir).values()) {
      // Chrome writes through a .crswap file and swaps it in on close(); Drive may sync that file too.
      if (f.kind !== 'file' || !f.name.endsWith('.quotato') || (skip && f.name.startsWith(skip))) continue;
      const r = await readBackupFile(await (f as FileSystemFileHandle).getFile());
      if (!r.ok) {
        unreadable.push(`${sub.name}/${f.name}`);
        continue;
      }
      const id = r.value.manifest.projectId;
      if (!found.has(id)) where.set(id, sub.name);
      const p = found.get(id) ?? { manifest: r.value.manifest, doc: new Y.Doc(), others: false };
      p.others ||= !f.name.startsWith(device());
      Y.applyUpdateV2(p.doc, r.value.update);
      found.set(id, p);
    }
  }
  folder.unreadable = unreadable;
  return found;
}

// The files a project refers to, from attachments/, each checked against its hash and size. One missing or not
// matching is left out. With `projectId`, only what that project doesn't hold yet is read; without, `missing` names
// the files left out.
async function attachments(d: Dir, refs: Map<string, BlobRef[]>, projectId?: string) {
  const files: Files = { blobs: new Map(), pagetext: [] };
  let a: FileSystemDirectoryHandle | undefined;
  try {
    a = await d.getDirectoryHandle('attachments');
  } catch {}
  const read = async (name: string) => {
    try {
      return a && new Uint8Array(await (await (await a.getFileHandle(name)).getFile()).arrayBuffer());
    } catch {
      return undefined; // not synced here yet, or never written
    }
  };
  const checked = async (name: string, data: Uint8Array | undefined) => data && (await checkFile(name, data, refs));
  for (const [sha, rs] of refs) {
    if (!projectId || !(await hasBytes(projectId, sha))) {
      const b = await checked(`blobs/${sha}`, await read(sha));
      if (b?.ok && b.value && 'data' in b.value) files.blobs.set(sha, b.value.data);
    }
    for (const ex of new Set(rs.flatMap((r) => (r.pageText ? [r.pageText.extractor] : [])))) {
      if (projectId && (await getPageText(projectId, sha, ex))) continue;
      const t = await checked(`pagetext/${sha}.e${ex}.json`, await read(`${sha}.e${ex}.json`));
      if (t?.ok && t.value && 'pages' in t.value) files.pagetext.push(t.value as PageText);
    }
  }
  return { ...files, missing: [...refs.keys()].filter((s) => !files.blobs.has(s)) };
}

const unreachable = (e: unknown) => {
  folder.why = strings.folderNotRead(folder.name, (e as DOMException).name ?? String(e));
};

// Start: the folder's projects, for the ones this browser doesn't have.
export async function folderProjects() {
  if (!dir || folder.state !== 'ready') return [];
  try {
    const found = await scan(dir);
    folder.why = '';
    return [...found].map(([id, p]) => ({ id, ...summaryOf(p.doc) }));
  } catch (e) {
    unreachable(e);
    return [];
  }
}

// A project only in the folder opens through restore, merged from every browser's file. `copy` is for a project this
// browser has: it opens what the other browsers wrote under a new id and leaves the project alone. This browser's own
// file is left out, since it is the project as last saved and only brings back the merge that failed.
export async function openFromFolder(
  id: string,
  copy = false,
): Promise<Result<{ projectId: string; missing: number }>> {
  if (!dir) return err('F015', 'no folder');
  const p = (await scan(dir, copy ? device() : '')).get(id);
  if (!p) return err('F001', 'not in the folder');
  const refs = await checkMerged(id, p.doc, { manifest: p.manifest, pagetext: [] });
  if (!refs.ok) return refs;
  const files = await attachments(dir, refs.value);
  return restore({ manifest: p.manifest, update: Y.encodeStateAsUpdateV2(p.doc), ...files }, copy);
}

// On open and whenever the tab gets focus, what other browsers wrote to the folder goes into the open project, and
// the project goes into the folder if this tab hasn't written it yet. The folder is looked up again each time: it may
// have been connected from Start in another tab.
export function watchFolder(session: ProjectSession) {
  const c: Open = { session, written: -1, lastEdit: 0 };
  current = c;
  endFailure();
  const run = () =>
    void loadFolder()
      .then(() => mergeFolder(session))
      .then(() => (c.written === -1 ? writeOpen(c) : undefined))
      .catch(unreachable);
  run();
  addEventListener('focus', run);
  return () => {
    removeEventListener('focus', run);
    clearTimeout(c.timer);
    if (current === c) current = undefined;
    if (save.projectId === session.projectId) save.projectId = ''; // closed: Start reads its record
  };
}

// In the tab that writes the project, under the lock its file writes take. Merging is sync, so it doesn't ask; a
// merge that removed anything says so. The merged doc passes the import checks and fits a backup, or nothing changes.
async function mergeFolder(session: ProjectSession) {
  const d = dir;
  const id = session.projectId;
  if (!d || folder.state !== 'ready') return;
  await navigator.locks.request(`quotato:file:${id}`, async () => {
    const p = (await scan(d)).get(id);
    for (;;) {
      if (!p || session.mode !== 'writer' || session.closed) return;
      await session.settled();
      const version = session.version;
      const preview = mergePreview(session.doc, p.doc);
      const refs = await checkMerged(id, preview.merged, { manifest: p.manifest, pagetext: [] });
      if (session.closed) return; // another project's banner isn't this one's to set or clear
      if (!refs.ok) {
        if (told !== id) {
          told = id;
          brought.projectId = id;
          const reason = strings.backupErrors[refs.error.code] ?? '';
          brought.text = p.others
            ? strings.folderNotMerged(refs.error.code, reason)
            : strings.folderOverChecks(refs.error.code, reason);
          brought.copy = p.others;
        }
        return;
      }
      endFailure();
      // Files the project lacks come in even when the docs already match: another browser may have attached them.
      const files = await attachments(d, refs.value, id);
      const staged = newStaged();
      try {
        await stage(id, files, staged);
        if (preview.same) return;
        // An edit meanwhile: the checks passed on an older project. Check again.
        if (session.version !== version) {
          await takeBack(session, staged);
          continue;
        }
        await session.merge(preview.update);
      } catch (e) {
        await takeBack(session, staged);
        throw e;
      }
      const { sources, notes, questions } = preview.removes;
      const removed = [
        sources.length && strings.mergeSources(sources),
        notes && strings.mergeNotes(notes),
        questions.length && strings.mergeQuestions(questions),
      ].filter((x): x is string => !!x);
      if (removed.length) {
        brought.projectId = id;
        brought.text = strings.broughtIn(removed);
      }
      return;
    }
  });
}

// Writing ---------------------------------------------------------------------------------------------------------
// Each browser writes only its own file, so no browser's write can replace another's. A doc-only file is small, so it
// goes out 3 s after the last edit.
export const SAVE_MS = 3_000;
type Open = { session: ProjectSession; written: number; lastEdit: number; timer?: ReturnType<typeof setTimeout> };
type Snapshot = { update: Uint8Array; refs: BlobRef[]; title: string };

// The open project's file. due: edits the folder doesn't have yet; failed: the last write didn't land (`why`).
export const save = $state({ projectId: '', state: 'saved' as 'saved' | 'due' | 'saving' | 'failed', why: '' });

// What each project's file is missing, kept here so Start can show it for projects that aren't open: due or failed;
// none is saved. Best effort: a full localStorage costs Start the warning, never the write.
const recordKey = (id: string) => `quotato:folder:${id}`;
function record(id: string, state: 'saved' | 'due' | 'failed') {
  try {
    if (state === 'saved') localStorage.removeItem(recordKey(id));
    else localStorage.setItem(recordKey(id), state);
  } catch (e) {
    if (!quotaCheck(e)) throw e;
  }
}
function setSave(id: string, state: typeof save.state, why = '') {
  save.projectId = id;
  save.state = state;
  save.why = why;
  record(id, state === 'saving' ? 'due' : state);
}

// A project's file, for the badge: undefined while there's no folder. Waiting on a click to reconnect is due.
export function folderState(id: string): 'saved' | 'due' | 'failed' | undefined {
  if (folder.state === 'none') return undefined;
  if (save.projectId === id) return save.state === 'saving' ? 'due' : save.state;
  const r = localStorage.getItem(recordKey(id));
  return r === 'due' || r === 'failed' ? r : 'saved';
}
let current: Open | undefined;
const where = new Map<string, string>(); // project id -> its subfolder, from the last scan or write

// This browser's name for its files, random and kept here. A new one (site data cleared) starts a new file; the old
// one stays in the folder and is still merged.
function device() {
  let d = localStorage.getItem('quotato:device');
  if (!d) {
    d = crypto.randomUUID().slice(0, 6);
    localStorage.setItem('quotato:device', d);
  }
  return d;
}

const has = (d: FileSystemDirectoryHandle, name: string) =>
  d.getFileHandle(name).then(
    () => true,
    () => false,
  );
const bytesOf = async (d: FileSystemDirectoryHandle, name: string) =>
  new Uint8Array(await (await (await d.getFileHandle(name)).getFile()).arrayBuffer());

// createWritable commits only on close(): a write that fails leaves the file as it was.
async function put(d: FileSystemDirectoryHandle, name: string, data: Uint8Array) {
  const w = await (await d.getFileHandle(name, { create: true })).createWritable();
  try {
    await w.write(data as Uint8Array<ArrayBuffer>);
    await w.close();
  } catch (e) {
    await w.abort().catch(() => {});
    throw e;
  }
}

// An attachment is written once, then read back and checked against its hash.
async function putChecked(d: FileSystemDirectoryHandle, name: string, data: Uint8Array, hash: string) {
  if ((await sha256(data)) !== hash) return; // this browser's copy is damaged: leave it to another
  await put(d, name, data);
  if ((await sha256(await bytesOf(d, name))) !== hash) throw new Error(`${name} reads back differently`);
}

// The project's subfolder: where its files are, else a new one named for its title, with part of its id when another
// folder has that name. A later rename leaves it: on Drive a rename reaches other computers as a delete and a create.
async function projectDir(d: Dir, id: string, title: string) {
  if (!where.has(id)) await scan(d);
  let name = where.get(id);
  if (!name) {
    name = safeName(title);
    if (
      await d.getDirectoryHandle(name).then(
        () => true,
        () => false,
      )
    )
      name = `${name} ${id.slice(-6)}`;
    where.set(id, name);
  }
  return d.getDirectoryHandle(name, { create: true });
}

// Attachments first, so this browser's file never refers to one the folder lacks; then the file, read back through
// the importer before it's written. Files this browser doesn't hold are left to the browsers that do.
async function writeProject(d: Dir, id: string, s: Snapshot) {
  const a = await d.getDirectoryHandle('attachments', { create: true });
  for (const ref of s.refs) {
    if (!(await has(a, ref.sha256))) {
      const bytes = await getBytes(id, ref.sha256);
      if (bytes) await putChecked(a, ref.sha256, new Uint8Array(bytes), ref.sha256);
    }
    if (!ref.pageText) continue;
    const name = `${ref.sha256}.e${ref.pageText.extractor}.json`;
    if (await has(a, name)) continue;
    const pages = await getPageText(id, ref.sha256, ref.pageText.extractor);
    if (pages) await putChecked(a, name, strToU8(JSON.stringify(pages)), ref.pageText.sha256);
  }
  const zip = buildFolderFile(s.update, new Date().toISOString());
  const back = await readBackupFile(new File([zip as Uint8Array<ArrayBuffer>], 'check.quotato'));
  if (!back.ok) throw new Error(strings.fileCheckFailed(back.error.code));
  await put(await projectDir(d, id, s.title), `${device()}.quotato`, zip);
}

const snapshot = (doc: Y.Doc): Snapshot => ({
  update: Y.encodeStateAsUpdateV2(doc),
  refs: refsOf(doc),
  title: readProject(doc).title,
});

// The open project, from its snapshot now: a write asked for as the project closes still goes out after.
async function writeOpen(c: Open, idle = false) {
  clearTimeout(c.timer);
  const d = dir;
  const { session } = c;
  const id = session.projectId;
  if (!d) return;
  const edits = session.edits;
  const snap = snapshot(session.doc);
  await navigator.locks.request(`quotato:file:${id}`, async () => {
    if (idle && Date.now() - c.lastEdit < SAVE_MS) return; // a later edit has its own timer
    if ((await d.queryPermission({ mode: 'readwrite' })) !== 'granted') {
      folder.state = 'reconnect';
      return setSave(id, 'due');
    }
    setSave(id, 'saving');
    try {
      await writeProject(d, id, snap);
      c.written = edits;
      setSave(id, session.edits === edits ? 'saved' : 'due');
    } catch (e) {
      setSave(id, 'failed', strings.fileNotWritten((e as DOMException).name ?? String(e)));
    }
  });
}

// After every change in the open project.
export function folderChanged(session: ProjectSession) {
  const c = current;
  if (!dir || c?.session !== session || session.edits === c.written) return;
  if (save.projectId !== session.projectId || save.state === 'saved') setSave(session.projectId, 'due');
  c.lastEdit = Date.now();
  clearTimeout(c.timer);
  c.timer = setTimeout(() => writeOpen(c, true), SAVE_MS);
}

// Leaving the project: a write due for edits made here goes out now. Closing the tab can't wait for it, so that asks
// first.
export const folderDue = (session: ProjectSession) =>
  !!dir && current?.session === session && current.lastEdit > 0 && session.edits !== current.written;
export function flushFolder(session: ProjectSession) {
  if (current && folderDue(session)) void writeOpen(current);
}

// On a click: Try again after a failed write.
export function retryFolder() {
  if (current) void writeOpen(current);
}

// A folder just picked or reconnected: every project in this browser goes in. One another tab has open is written by
// that tab, on its next focus.
async function writeAll() {
  const d = dir;
  if (!d || folder.state !== 'ready') return;
  try {
    for (const p of await listProjects()) {
      if (p.unreadable) continue;
      if (current?.session.projectId === p.id) {
        await writeOpen(current);
        continue;
      }
      await navigator.locks.request(dbName(p.id), { ifAvailable: true }, async (lock) => {
        if (!lock) return;
        const doc = new Y.Doc();
        await readSnapshot(p.id, doc);
        await navigator.locks.request(`quotato:file:${p.id}`, () => writeProject(d, p.id, snapshot(doc)));
        record(p.id, 'saved');
      });
    }
  } catch (e) {
    unreachable(e);
  }
}
