import { buildBackup, fileName, recordBackup } from './backup.ts';
import { type ProjectSession, readBackup } from './storage/project.svelte.ts';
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
});

// Not `quotato:…`: Start lists those databases as projects.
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

let current:
  | { session: ProjectSession; handle?: Handle; timer?: ReturnType<typeof setTimeout>; written: number }
  | undefined;
const granted = async (h: Handle) => (await h.queryPermission({ mode: 'readwrite' })) === 'granted';

export async function attachFile(session: ProjectSession) {
  const c: NonNullable<typeof current> = { session, written: session.edits };
  current = c;
  const handle = await handles<Handle | undefined>('readonly', (s) => s.get(session.projectId));
  if (current !== c || !handle) return;
  c.handle = handle;
  file.name = handle.name;
  file.why = '';
  file.state = (await granted(handle)) ? 'fresh' : 'paused';
  // Edits from a session whose writes didn't land (closed early, paused, failed) are due now.
  if (file.state === 'fresh' && (readBackup(session.projectId)?.edits ?? 1) > 0) write(c);
}

export function detachFile(session: ProjectSession) {
  if (current?.session !== session) return;
  clearTimeout(current.timer);
  current = undefined;
  file.name = '';
}

export function changed(session: ProjectSession) {
  const c = current;
  if (!c?.handle || c.session !== session || session.edits === c.written) return;
  if (file.state === 'fresh') file.state = 'dirty';
  clearTimeout(c.timer);
  c.timer = setTimeout(() => write(c), IDLE_MS);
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
    throw e;
  }
  await handles('readwrite', (s) => s.put(handle, session.projectId));
  c.handle = handle;
  file.name = handle.name;
  await write(c);
}

// On a click: Resume asks for the permission again (it needs the click), Try again just writes.
export async function resume() {
  const c = current;
  if (!c?.handle) return;
  if ((await c.handle.requestPermission({ mode: 'readwrite' })) === 'granted') await write(c);
}

function fail(why: string) {
  file.state = 'failed';
  file.why = why;
}

async function write(c: NonNullable<typeof current>) {
  clearTimeout(c.timer);
  const { session, handle } = c;
  if (!handle) return;
  await navigator.locks.request(`quotato:file:${session.projectId}`, async () => {
    if (current !== c || session.mode !== 'writer') return;
    if (!(await granted(handle))) {
      file.state = 'paused';
      return;
    }
    file.state = 'writing';
    const r = await buildBackup(session);
    if (!r.ok)
      return fail(
        r.error.code === 'F003' ? strings.overCap(r.error.detail ?? '') : strings.backupCheckFailed(r.error.code),
      );
    // A backup without some of the PDFs would replace one that has them.
    if (r.value.missing.length) return fail(strings.filesLeftOut(r.value.missing.length));
    // Another tab may have taken the project while this one built the backup.
    if (current !== c || session.mode !== 'writer') return;
    let w: FileSystemWritableFileStream | undefined;
    try {
      w = await handle.createWritable();
      await w.write(r.value.zip as Uint8Array<ArrayBuffer>);
      await w.close();
    } catch (e) {
      await w?.abort().catch(() => {});
      return fail(strings.fileNotWritten((e as DOMException).name));
    }
    c.written = r.value.edits;
    recordBackup(session, r.value.edits);
    file.why = '';
    file.state = session.edits === c.written ? 'fresh' : 'dirty';
    if (file.state === 'dirty') c.timer = setTimeout(() => write(c), IDLE_MS);
  });
}
