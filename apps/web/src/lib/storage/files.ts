import type { BlobRef, ID } from '@quotato/core/model/types';
import { addBlobRef, readSource } from '@quotato/core/model/ydoc';
import type { ProjectSession } from './project.svelte.ts';
import { quotaCheck } from './quota.svelte.ts';

// Files live outside the Y.Doc: `blobs` keyed projectId:sha256, `pagetext` keyed
// projectId:sha256:extractor (immutable once written). File bytes are stored as an ArrayBuffer: WebKit
// refuses Blobs in IndexedDB in ephemeral sessions (Safari private windows).
const DB = 'quotato-files';

let db: Promise<IDBDatabase> | undefined;
function open(): Promise<IDBDatabase> {
  db ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('blobs');
      r.result.createObjectStore('pagetext');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return db;
}

async function run<T>(store: 'blobs' | 'pagetext', mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>) {
  const tx = (await open()).transaction(store, mode);
  const req = op(tx.objectStore(store));
  return new Promise<T>((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => {
      // A failed request leaves tx.error null; the request holds the reason.
      const error = req.error ?? tx.error;
      quotaCheck(error);
      reject(error);
    };
  });
}

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256(bytes: ArrayBuffer) {
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}

export const putBytes = (projectId: ID, sha: string, bytes: ArrayBuffer) =>
  run('blobs', 'readwrite', (s) => s.put(bytes, `${projectId}:${sha}`));

export async function putBlob(projectId: ID, bytes: ArrayBuffer, mime: string, name: string): Promise<BlobRef> {
  const ref = { sha256: await sha256(bytes), mime, bytes: bytes.byteLength, name };
  await putBytes(projectId, ref.sha256, bytes);
  return ref;
}

// Removes every file and page text kept under a project (a restore that failed part way).
export async function forgetFiles(projectId: ID) {
  const keys = IDBKeyRange.bound(`${projectId}:`, `${projectId}:\uffff`);
  await run('blobs', 'readwrite', (s) => s.delete(keys));
  await run('pagetext', 'readwrite', (s) => s.delete(keys));
}

// A merge that failed before its commit takes back only what it staged.
export async function forgetStaged(projectId: ID, shas: string[], pagetext: [string, number][]) {
  for (const sha of shas) await run('blobs', 'readwrite', (s) => s.delete(`${projectId}:${sha}`));
  for (const [sha, ex] of pagetext) await run('pagetext', 'readwrite', (s) => s.delete(`${projectId}:${sha}:${ex}`));
}

// M2 stored Blobs; those are still read.
export async function getBytes(projectId: ID, sha: string): Promise<ArrayBuffer | undefined> {
  const v = await run<ArrayBuffer | Blob | undefined>('blobs', 'readonly', (s) => s.get(`${projectId}:${sha}`));
  return v instanceof Blob ? v.arrayBuffer() : v;
}

export const hasBytes = async (projectId: ID, sha: string) =>
  (await run('blobs', 'readonly', (s) => s.count(`${projectId}:${sha}`))) > 0;

export const putPageText = (projectId: ID, sha: string, extractor: number, pages: string[]) =>
  run('pagetext', 'readwrite', (s) => s.put(pages, `${projectId}:${sha}:${extractor}`));

export const getPageText = (projectId: ID, sha: string, extractor: number) =>
  run<string[] | undefined>('pagetext', 'readonly', (s) => s.get(`${projectId}:${sha}:${extractor}`));

// The blob is stored before the reference, so a reference never points at a missing file. Attaching the
// same file again keeps what the reader learned about it (page offset, page text).
export function attachBlob(session: ProjectSession, sourceId: ID, file: File) {
  return session.track(async () => {
    const ref = await putBlob(session.projectId, await file.arrayBuffer(), file.type, file.name);
    // Left the project mid-store (after the leave prompt): the bytes stay, unreferenced, and nothing is written.
    if (session.closed) return ref;
    session.write((doc) => addBlobRef(doc, sourceId, { ...readSource(doc, sourceId)?.blobs[ref.sha256], ...ref }));
    return ref;
  });
}
