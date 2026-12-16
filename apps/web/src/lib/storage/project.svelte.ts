import type { Backup } from '@quotato/core/file/badge';
import { createProject, listNotes, listSources, readProject } from '@quotato/core/model/ydoc';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import { strings } from '#lib/strings.ts';
import { quotaCheck } from './quota.svelte.ts';

// R9 / D5: one writer per project. The Web Lock holder attaches y-indexeddb; any other tab loads a
// one-shot snapshot, never writes, and can take the lock over.
export type Mode = 'loading' | 'writer' | 'reader' | 'failed'; // failed: the browser's storage refused to open it

export const dbName = (projectId: string) => `quotato:${projectId}`;

// Reads y-indexeddb's update log without attaching a provider: IndexeddbPersistence writes on every
// open, and a non-holder must never write. Relies on y-indexeddb's store name, so y-indexeddb is pinned.
export function readSnapshot(projectId: string, doc: Y.Doc): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(dbName(projectId));
    // The database doesn't exist yet: abort so this read doesn't create it.
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onerror = () => (open.error?.name === 'AbortError' ? resolve() : reject(open.error));
    open.onsuccess = () => {
      const db = open.result;
      // Closed on every outcome: an open connection blocks deleting the database.
      try {
        const all = db.transaction('updates').objectStore('updates').getAll();
        all.onsuccess = () => {
          db.close();
          try {
            Y.transact(doc, () => {
              for (const u of all.result as Uint8Array[]) Y.applyUpdate(doc, u);
            });
            resolve();
          } catch (e) {
            reject(e);
          }
        };
        all.onerror = () => {
          db.close();
          reject(all.error);
        };
      } catch (e) {
        db.close();
        reject(e);
      }
    };
  });
}

// For the project list: read a project's title and counts without taking its lock or writing. Notes
// whose source was deleted aren't counted, as in the sidebar.
export async function readSummary(projectId: string) {
  const doc = new Y.Doc();
  await readSnapshot(projectId, doc);
  return summaryOf(doc);
}

export function summaryOf(doc: Y.Doc) {
  const live = new Set(listSources(doc).map((s) => s.id));
  return {
    title: readProject(doc).title ?? strings.untitledProject,
    sources: live.size,
    notes: listNotes(doc).filter((n) => live.has(n.sourceId)).length,
  };
}

// R14: the last verified backup of a project and the edits made here since, kept on this device.
const backupKey = (projectId: string) => `quotato:backup:${projectId}`;
export function readBackup(projectId: string): Backup | undefined {
  const v = localStorage.getItem(backupKey(projectId));
  return v ? (JSON.parse(v) as Backup) : undefined;
}
export const writeBackup = (projectId: string, b: Backup) =>
  localStorage.setItem(backupKey(projectId), JSON.stringify(b));

// R14: ask once, on the first save, for storage the browser won't clear on its own; the answer is kept.
// `persisted` is what the badge shows, so a grant on this page updates it in place.
export const storage = $state<{ persisted: boolean | undefined }>({ persisted: undefined });
let persistAsked = false;
let decided = false; // persist() answered on this page; a status read started before it is stale
export function askPersist() {
  if (persistAsked || localStorage.getItem('quotato:persist') !== null) return;
  persistAsked = true;
  navigator.storage?.persist?.().then((granted) => {
    decided = true;
    storage.persisted = granted;
    localStorage.setItem('quotato:persist', String(granted));
  });
}
// Safari, not added to the Dock or Home Screen (core/file/badge).
export const evictable = () =>
  /^((?!chrome|chromium|crios|fxios|edg|android).)*safari/i.test(navigator.userAgent) &&
  !(navigator as Navigator & { standalone?: boolean }).standalone &&
  !matchMedia('(display-mode: standalone)').matches;
// A Chromebook, where a managed sign-out can clear the browser and its Downloads folder (VD11).
export const chromeOS = () => /\bCrOS\b/.test(navigator.userAgent);
export function readPersisted() {
  navigator.storage?.persisted?.().then((p) => {
    if (!decided) storage.persisted = p;
  });
}

const sameBytes = (a: unknown, b: Uint8Array) =>
  a instanceof Uint8Array && a.length === b.length && a.every((x, i) => x === b[i]);

// The sessions this tab has open; an update reloads the tab once they've saved (lib/update.svelte.ts).
export const openSessions = new Set<ProjectSession>();

export class ProjectSession {
  mode: Mode = $state('loading');
  version = $state(0); // bumps on every doc change so views re-read
  saving = $state(0); // writes not yet committed to IndexedDB
  unsaved = $state(false); // a write the browser refused; cleared only by `retry`
  edits = 0; // local updates since this tab opened the project
  doc = new Y.Doc();
  private provider: IndexeddbPersistence | undefined;
  private release: (() => void) | undefined;
  closed = false;
  private waiting: (() => void)[] = [];

  constructor(
    readonly projectId: string,
    private readonly newTitle: string = strings.untitledProject,
  ) {}

  async open() {
    openSessions.add(this);
    try {
      if (await this.acquire(false)) await this.attach();
      else {
        await readSnapshot(this.projectId, this.doc);
        if (this.closed) return;
        this.watch();
        this.mode = 'reader';
      }
    } catch {
      if (!this.closed) this.mode = 'failed';
    }
  }

  // "Use it here": steal the lock, then re-read IndexedDB with a fresh doc. The old tab's in-flight
  // writes were issued before this tab's read transaction, so IndexedDB orders them first.
  async takeOver() {
    await this.acquire(true);
    this.doc.destroy();
    this.doc = new Y.Doc();
    try {
      await this.attach();
    } catch {
      if (!this.closed) this.mode = 'failed';
    }
  }

  // Every edit goes through here; a tab without the lock refuses instead of writing.
  write(fn: (doc: Y.Doc) => void) {
    if (this.mode !== 'writer') throw new Error('not the writer');
    fn(this.doc);
  }

  // Work that isn't in the doc yet, such as a file still being stored, counts as a save until it lands.
  async track<T>(work: () => Promise<T>): Promise<T> {
    this.saving++;
    try {
      return await work();
    } finally {
      this.settle();
    }
  }

  // Resolves once every save issued so far has committed or failed.
  settled(): Promise<void> {
    return this.saving === 0 ? Promise.resolve() : new Promise((r) => this.waiting.push(r));
  }

  private settle() {
    if (--this.saving === 0) for (const r of this.waiting.splice(0)) r();
  }

  // Leaving the project: writes are refused from now on, and an open still in flight stops where it is.
  close() {
    openSessions.delete(this);
    this.closed = true;
    this.mode = 'loading';
    this.provider?.destroy();
    this.release?.();
  }

  private acquire(steal: boolean): Promise<boolean> {
    return new Promise((acquired) => {
      navigator.locks
        .request(dbName(this.projectId), steal ? { steal: true } : { ifAvailable: true }, (lock) => {
          if (!lock || this.closed) return acquired(false);
          acquired(true);
          return new Promise<void>((r) => {
            this.release = r;
          });
        })
        .catch((e: unknown) => {
          if (e instanceof DOMException && e.name === 'AbortError') this.lost();
        });
    });
  }

  private async attach() {
    if (this.closed) return;
    this.provider = new IndexeddbPersistence(dbName(this.projectId), this.doc);
    // A database that won't open rejects `_db`; `whenSynced` would wait forever.
    await Promise.all([this.provider._db, this.provider.whenSynced]);
    if (this.closed) return;
    // Tracked from the first write: every later update builds on it, so a refused one has to show.
    this.trackSaves(this.provider);
    if (this.doc.getMap('meta').size === 0) {
      createProject(this.doc, { id: this.projectId, title: this.newTitle, style: 'mla-9' });
      askPersist();
    }
    this.watch();
    this.mode = 'writer';
  }

  // y-indexeddb doesn't await its writes or check them, and a page that navigates away drops an
  // uncommitted IndexedDB transaction. Its listener issues the readwrite transaction first; a readonly one
  // on the same store, created after it, runs once that write has committed or aborted. The store's last
  // row tells which: this update's bytes, or an older row.
  private trackSaves(provider: IndexeddbPersistence) {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === provider || !provider.db || this.provider !== provider) return;
      this.saving++;
      this.edits++;
      const tx = provider.db.transaction('updates');
      const last = tx.objectStore('updates').openCursor(null, 'prev');
      let stored = false;
      last.onsuccess = () => {
        stored = sameBytes(last.result?.value, update);
      };
      tx.oncomplete = () => {
        if (!stored) this.unsaved = true;
        this.settle();
      };
      tx.onabort = tx.onerror = () => {
        this.unsaved = true;
        this.settle();
      };
      // After the save is tracked, so a refused localStorage write can't leave it pending.
      try {
        const backup = readBackup(this.projectId);
        if (backup) writeBackup(this.projectId, { ...backup, edits: backup.edits + 1 });
        askPersist();
      } catch (e) {
        if (!quotaCheck(e)) throw e;
      }
    });
  }

  // After a refused write the doc holds a change the database doesn't, and every later update from this
  // tab builds on it (Yjs can't apply them on load without it). So recovery stores the whole state as one
  // row, which y-indexeddb reads like any other update.
  retry() {
    const db = this.provider?.db;
    if (!db) return;
    this.saving++;
    const tx = db.transaction('updates', 'readwrite');
    tx.objectStore('updates').add(Y.encodeStateAsUpdate(this.doc));
    tx.oncomplete = () => {
      this.unsaved = false;
      this.settle();
    };
    tx.onabort = tx.onerror = () => {
      this.settle();
      quotaCheck(tx.error);
    };
  }

  // Merge on import: what the backup adds, stored as one row and committed before the doc takes it. Applied with the
  // provider as origin, so y-indexeddb doesn't store it again; it counts as one edit.
  async merge(update: Uint8Array) {
    const db = this.provider?.db;
    if (this.mode !== 'writer' || !db) throw new Error('not the writer');
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('updates', 'readwrite');
      tx.objectStore('updates').add(update);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => {
        quotaCheck(tx.error);
        reject(tx.error ?? new Error('the merge wasn’t saved'));
      };
    });
    Y.applyUpdate(this.doc, update, this.provider);
    this.edits++;
    // The merge stands from here: a failure to count it is reported, not thrown, so no caller takes it back.
    try {
      const backup = readBackup(this.projectId);
      if (backup) writeBackup(this.projectId, { ...backup, edits: backup.edits + 1 });
    } catch (e) {
      if (!quotaCheck(e)) reportError(e);
    }
  }

  // Another tab stole the lock: stop accepting edits now; destroy() closes the database only after
  // the transactions already issued have finished.
  private lost() {
    this.mode = 'reader';
    this.provider?.destroy();
    this.provider = undefined;
  }

  private watch() {
    this.doc.on('update', () => this.version++);
    this.version++;
  }

  get title() {
    this.version;
    return readProject(this.doc).title;
  }
}
