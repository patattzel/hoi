/**
 * IndexedDB offline cache (last 30 days of threads & details) + Offline Outbox queue.
 * Gracefully degrades to no-op in environments without IndexedDB.
 */

const DB_NAME = 'hoi_offline_v1';
const DB_VERSION = 1;
const STORE_THREADS = 'threads_cache';
const STORE_DETAILS = 'thread_details';
const STORE_OUTBOX = 'outbox';
const MAX_CACHE_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface OutboxItem {
  id: string;
  createdAt: number;
  payload: Record<string, unknown>;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_THREADS)) {
          db.createObjectStore(STORE_THREADS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_DETAILS)) {
          db.createObjectStore(STORE_DETAILS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          db.createObjectStore(STORE_OUTBOX, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function cacheThreadList<T>(key: string, threads: T[]): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_THREADS, 'readwrite');
    tx.objectStore(STORE_THREADS).put({ key, updatedAt: Date.now(), threads });
  } catch {
    // Non-fatal
  }
}

export async function readCachedThreadList<T>(key: string): Promise<T[] | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_THREADS, 'readonly');
      const req = tx.objectStore(STORE_THREADS).get(key);
      req.onsuccess = () => {
        const record = req.result as { updatedAt?: number; threads?: T[] } | undefined;
        if (!record?.threads || !record.updatedAt) {
          resolve(null);
          return;
        }
        if (Date.now() - record.updatedAt > MAX_CACHE_AGE_MS) {
          resolve(null);
          return;
        }
        resolve(record.threads);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function cacheThreadDetail<T>(id: string, detail: T): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_DETAILS, 'readwrite');
    tx.objectStore(STORE_DETAILS).put({ id, updatedAt: Date.now(), detail });
  } catch {
    // Non-fatal
  }
}

export async function readCachedThreadDetail<T>(id: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DETAILS, 'readonly');
      const req = tx.objectStore(STORE_DETAILS).get(id);
      req.onsuccess = () => {
        const record = req.result as { updatedAt?: number; detail?: T } | undefined;
        if (!record?.detail || !record.updatedAt) {
          resolve(null);
          return;
        }
        if (Date.now() - record.updatedAt > MAX_CACHE_AGE_MS) {
          resolve(null);
          return;
        }
        resolve(record.detail);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function enqueueOutbox(payload: Record<string, unknown>): Promise<OutboxItem> {
  const item: OutboxItem = {
    id: `outbox-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    payload,
  };
  const db = await openDb();
  if (db) {
    try {
      const tx = db.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).put(item);
    } catch {
      // Non-fatal
    }
  }
  return item;
}

export async function listOutbox(): Promise<OutboxItem[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_OUTBOX, 'readonly');
      const req = tx.objectStore(STORE_OUTBOX).getAll();
      req.onsuccess = () => resolve((req.result as OutboxItem[]) || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function removeOutboxItem(id: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).delete(id);
  } catch {
    // Non-fatal
  }
}

export async function flushOutbox(
  sender: (payload: Record<string, unknown>) => Promise<unknown>
): Promise<number> {
  const items = await listOutbox();
  let sent = 0;
  for (const item of items) {
    try {
      await sender(item.payload);
      await removeOutboxItem(item.id);
      sent++;
    } catch {
      // Stop on first network failure; remaining items stay queued
      break;
    }
  }
  return sent;
}
