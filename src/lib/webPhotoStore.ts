/**
 * Web only: durable storage for job photos/videos waiting to upload. On
 * phones they're moved into the app's document folder (see photoFiles.ts); a
 * browser has no such folder, and the picker's blob: uri dies with the page —
 * so without this, a photo taken with no signal was lost the moment the
 * installed app was closed (iOS closes background web apps quickly).
 *
 * Each file is kept in IndexedDB under its pending photo id until the upload
 * lands or the photo is discarded. Every call is best-effort: a browser
 * without IndexedDB (or out of quota) just falls back to the old in-session
 * behaviour.
 */

const DB_NAME = 'oxwh-photo-queue';
const STORE = 'files';
/** Files saved this recently are never pruned (their queue entry may not be persisted yet). */
const PRUNE_GRACE_MS = 10 * 60 * 1000;

interface StoredFile {
  blob: Blob;
  savedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // Another tab upgrading the schema — let it, reopen next time.
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('IndexedDB open blocked'));
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

/** Run one transaction; resolves when it COMMITS (not just when the request succeeds). */
async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T> | void
): Promise<T | undefined> {
  const db = await openDb();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** Keep `blob` for pending photo `id` until it uploads. */
export async function saveQueuedFile(id: string, blob: Blob): Promise<void> {
  const record: StoredFile = { blob, savedAt: Date.now() };
  await withStore('readwrite', (store) => store.put(record, id));
}

/** A fresh blob: uri for pending photo `id`'s file, or null when it's gone. */
export async function queuedFileUri(id: string): Promise<string | null> {
  try {
    const record = (await withStore('readonly', (store) => store.get(id))) as
      | StoredFile
      | undefined;
    return record?.blob ? URL.createObjectURL(record.blob) : null;
  } catch {
    return null;
  }
}

/** Forget pending photo `id`'s file (uploaded or discarded). */
export async function deleteQueuedFile(id: string): Promise<void> {
  try {
    await withStore('readwrite', (store) => store.delete(id));
  } catch {
    // Best-effort; a leftover is removed by the next prune.
  }
}

/**
 * Drop files no queue entry points at any more (e.g. the queue was cleared
 * while a delete failed). Files saved in the last few minutes are kept — their
 * queue entry may not have been written yet.
 */
export async function pruneQueuedFiles(keepIds: Iterable<string>): Promise<void> {
  const keep = new Set(keepIds);
  const cutoff = Date.now() - PRUNE_GRACE_MS;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const cursorReq = tx.objectStore(STORE).openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const record = cursor.value as StoredFile | undefined;
        const id = String(cursor.key);
        if (!keep.has(id) && (record?.savedAt ?? 0) < cutoff) cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Best-effort.
  }
}
