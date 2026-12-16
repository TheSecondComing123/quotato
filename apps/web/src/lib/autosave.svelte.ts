import { buildBackup, fileName, recordBackup } from './backup.ts';
import type { ProjectSession } from './storage/project.svelte.ts';
import { quotaCheck } from './storage/quota.svelte.ts';
import { strings } from './strings.ts';

// Autosave to a file (V8, VD5), where the browser has showSaveFilePicker (Chromium). The project's file handle is
// kept in IndexedDB; 30 s after the last change the app builds and verifies a backup, then writes it: one write at a
// time across tabs, by the tab that can write the project. The write commits only on close(); a failed one leaves the
// last good file. The backup record moves only after close, for the edits the snapshot holds.
export const IDLE_MS = 30_000;
type Handle = FileSystemFileHandle & {
  queryPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
};
type Picker = (o: object) => Promise<Handle>;
const picker = () => (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
export const canKeepFile = () => !!picker();

// The open project's file: `name` is empty when it has none. fresh: the file holds every edit; dirty: a write is due;
// paused: the browser wants a click before it lets the app write again; failed: the last write didn't land.
export const file = $state({
  name: '',
  state: 'fresh' as 'fresh' | 'dirty' | 'writing' | 'paused' | 'failed',
  why: '',
  taken: '', // a file picked that another project keeps
});

// Not `quotato:…`: Start lists those databases as projects.
export function handles<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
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

// What the kept file is missing, apart from the download record (a download says nothing about the file): `due`, edits
// it doesn't hold yet; `stopped`, paused or failed, which Start and Home read too.
type FileRecord = { due: boolean; stopped: boolean };
const recordKey = (id: string) => `quotato:file:${id}`;
const readRecord = (id: string): FileRecord | undefined =>
  JSON.parse(localStorage.getItem(recordKey(id)) ?? 'null') ?? undefined;
function setRecord(id: string, r: Partial<FileRecord>) {
  try {
    localStorage.setItem(recordKey(id), JSON.stringify({ due: true, stopped: false, ...readRecord(id), ...r }));
  } catch (e) {
    if (!quotaCheck(e)) throw e;
  }
}
export const fileStopped = (id: string) => readRecord(id)?.stopped ?? false;

let current:
  | {
      session: ProjectSession;
      handle?: Handle;
      timer?: ReturnType<typeof setTimeout>;
      written: number;
      lastEdit: number;
    }
  | undefined;
const granted = async (h: Handle) => (await h.queryPermission({ mode: 'readwrite' })) === 'granted';
const reason = (e: unknown) => strings.fileNotWritten((e as DOMException).name ?? String(e));

export async function attachFile(session: ProjectSession) {
  const c: NonNullable<typeof current> = { session, written: session.edits, lastEdit: 0 };
  current = c;
  const handle = await handles<Handle | undefined>('readonly', (s) => s.get(session.projectId));
  if (current !== c || !handle) return;
  c.handle = handle;
  file.name = handle.name;
  file.why = '';
  file.state = 'fresh';
  const r = readRecord(session.projectId);
  // Due: edits from a session whose writes didn't land, or made while the handle loaded. Stopped: write once to
  // find out whether it still is.
  if ((r?.due ?? true) || r?.stopped || session.edits !== c.written) write(c);
}

export function detachFile(session: ProjectSession) {
  if (current?.session !== session) return;
  clearTimeout(current.timer);
  current = undefined;
  file.name = '';
  file.taken = '';
}

export function changed(session: ProjectSession) {
  const c = current;
  if (!c?.handle || c.session !== session || session.edits === c.written) return;
  if (file.state === 'fresh') file.state = 'dirty';
  if (!readRecord(session.projectId)?.due) setRecord(session.projectId, { due: true });
  c.lastEdit = Date.now();
  clearTimeout(c.timer);
  c.timer = setTimeout(() => write(c, true), IDLE_MS);
}

// On a click: the picker, then the first write.
export async function pickFile(session: ProjectSession) {
  const pick = picker();
  const c = current;
  if (!pick || c?.session !== session) return;
  let handle: Handle;
  try {
    handle = await pick({
      suggestedName: fileName(session.title, 'quotato'),
      types: [{ description: strings.backupFileType, accept: { 'application/octet-stream': ['.quotato'] } }],
    });
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return;
    return fail(session.projectId, reason(e));
  }
  try {
    // Two projects writing one file would replace each other's backups: check and claim it under one lock.
    const taken = await navigator.locks.request('quotato:handles', async () => {
      const ids = await handles<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
      const all = await handles<Handle[]>('readonly', (s) => s.getAll());
      for (const [i, other] of all.entries())
        if (ids[i] !== session.projectId && (await other.isSameEntry(handle))) return true;
      await handles('readwrite', (s) => s.put(handle, session.projectId));
      return false;
    });
    file.taken = taken ? handle.name : '';
    if (taken) return;
  } catch (e) {
    return fail(session.projectId, reason(e));
  }
  setRecord(session.projectId, { due: true, stopped: false });
  c.handle = handle;
  file.name = handle.name;
  await write(c);
}

// On a click: Resume asks for the permission again (it needs the click), Try again just writes.
export async function resume() {
  const c = current;
  if (!c?.handle) return;
  try {
    if ((await c.handle.requestPermission({ mode: 'readwrite' })) === 'granted') await write(c);
  } catch (e) {
    fail(c.session.projectId, reason(e));
  }
}

function fail(id: string, why: string) {
  file.state = 'failed';
  file.why = why;
  setRecord(id, { stopped: true });
}
function pause(id: string) {
  file.state = 'paused';
  setRecord(id, { stopped: true });
}

// `idle`: started by an edit's timer, so it waits for 30 s after the last edit, which a write ahead of it may have
// pushed back.
async function write(c: NonNullable<typeof current>, idle = false) {
  clearTimeout(c.timer);
  const { session, handle } = c;
  if (!handle) return;
  const id = session.projectId;
  // Still the tab that writes this project: one that lost it mid-write leaves the records to the one that has it.
  const mine = () => current === c && session.mode === 'writer';
  await navigator.locks.request(`quotato:file:${id}`, async () => {
    if (!mine() || (idle && Date.now() - c.lastEdit < IDLE_MS)) return;
    let w: FileSystemWritableFileStream | undefined;
    try {
      if (!(await granted(handle))) return mine() && pause(id);
      file.state = 'writing';
      const r = await buildBackup(session);
      if (!mine()) return;
      if (!r.ok)
        return fail(
          id,
          r.error.code === 'F003' ? strings.overCap(r.error.detail ?? '') : strings.fileCheckFailed(r.error.code),
        );
      // A backup without some of the PDFs would replace one that has them.
      if (r.value.missing.length) return fail(id, strings.filesLeftOut(r.value.missing.length));
      w = await handle.createWritable();
      await w.write(r.value.zip as Uint8Array<ArrayBuffer>);
      await w.close();
      if (!mine()) return;
      c.written = r.value.edits;
      recordBackup(session, r.value.edits);
      file.why = '';
      file.state = session.edits === c.written ? 'fresh' : 'dirty';
      // An edit made meanwhile has its own timer (changed).
      setRecord(id, { due: file.state === 'dirty', stopped: false });
    } catch (e) {
      await w?.abort().catch(() => {});
      if (mine()) fail(id, reason(e));
    }
  });
}
