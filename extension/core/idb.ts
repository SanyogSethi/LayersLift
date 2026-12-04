const DB_NAME = 'layerslift_blobs';
const STORE_NAME = 'blobs';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => {
      resolve(req.result);
    };
    req.onerror = () => {
      reject(req.error ?? new Error('Failed to open IndexedDB.'));
    };
  });
}

export function idbKey(moduleId: string, key: string): string {
  return `mod:${moduleId}:${key}`;
}

export async function putModuleBlob(moduleId: string, key: string, value: Blob): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, idbKey(moduleId, key));
      tx.oncomplete = () => {
        resolve();
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('Failed to write IndexedDB blob.'));
      };
    });
  } finally {
    db.close();
  }
}

export async function getModuleBlob(moduleId: string, key: string): Promise<Blob | undefined> {
  const db = await openDb();
  try {
    return await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(idbKey(moduleId, key));
      req.onsuccess = () => {
        resolve(req.result instanceof Blob ? req.result : undefined);
      };
      req.onerror = () => {
        reject(req.error ?? new Error('Failed to read IndexedDB blob.'));
      };
    });
  } finally {
    db.close();
  }
}

export async function deleteModuleIdbNamespace(moduleId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    return;
  }
  const prefix = `mod:${moduleId}:`;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openKeyCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          return;
        }
        if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
          store.delete(cursor.key);
        }
        cursor.continue();
      };
      tx.oncomplete = () => {
        resolve();
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('Failed to delete module blobs from IndexedDB.'));
      };
    });
  } finally {
    db.close();
  }
}

export async function clearAllIdbBlobs(): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        resolve();
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('Failed to clear IndexedDB store.'));
      };
    });
  } finally {
    db.close();
  }
}
