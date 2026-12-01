// Durable IndexedDB Outbox Queue for Driver App (GPS Telemetry + Trip/Stop Actions)
// Protected by Web Locks API to prevent multi-tab / worker race conditions.

const DB_NAME = "zenia_etms_offline";
const DB_VERSION = 2;
const GPS_STORE = "gps_outbox";
const ACTION_STORE = "action_outbox";
const LOCK_NAME = "zenia_etms_outbox_lock";

let _seqCounter = Date.now();
function nextSequenceNumber() {
  _seqCounter = Math.max(_seqCounter + 1, Date.now());
  return _seqCounter;
}

function generateIdempotencyKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function withOutboxLock(fn) {
  if (typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function") {
    return navigator.locks.request(LOCK_NAME, { mode: "exclusive" }, fn);
  }
  return fn();
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      return reject(new Error("IndexedDB unavailable"));
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(GPS_STORE)) {
        db.createObjectStore(GPS_STORE, { keyPath: "qid", autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(ACTION_STORE)) {
        const actionStore = db.createObjectStore(ACTION_STORE, { keyPath: "qid", autoIncrement: true });
        actionStore.createIndex("by_seq", "sequenceNumber", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueGpsPing(ping) {
  return withOutboxLock(async () => {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(GPS_STORE, "readwrite");
        tx.objectStore(GPS_STORE).add({
          ...ping,
          idempotencyKey: ping.idempotencyKey || generateIdempotencyKey(),
          sequenceNumber: ping.sequenceNumber || nextSequenceNumber(),
          recorded_at: ping.recorded_at || new Date().toISOString(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (_) {}
  });
}

export async function enqueueDriverAction(actionType, payload) {
  return withOutboxLock(async () => {
    const item = {
      actionType,
      payload,
      idempotencyKey: payload?.idempotencyKey || generateIdempotencyKey(),
      sequenceNumber: nextSequenceNumber(),
      recordedAt: new Date().toISOString(),
    };
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(ACTION_STORE, "readwrite");
        tx.objectStore(ACTION_STORE).add(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (_) {}
    return item;
  });
}

export async function getOfflineQueueCount() {
  try {
    const db = await openDb();
    const count = await new Promise((resolve, reject) => {
      const stores = db.objectStoreNames.contains(ACTION_STORE) ? [GPS_STORE, ACTION_STORE] : [GPS_STORE];
      const tx = db.transaction(stores, "readonly");
      let total = 0;
      let pending = stores.length;
      stores.forEach((s) => {
        const req = tx.objectStore(s).count();
        req.onsuccess = () => {
          total += req.result || 0;
          if (--pending === 0) resolve(total);
        };
        req.onerror = () => reject(req.error);
      });
    });
    db.close();
    return count;
  } catch (_) {
    return 0;
  }
}

export async function flushGpsQueue(sendBatchFn) {
  return withOutboxLock(async () => {
    try {
      const db = await openDb();
      const rows = await new Promise((resolve, reject) => {
        const tx = db.transaction(GPS_STORE, "readonly");
        const req = tx.objectStore(GPS_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });

      if (!rows.length) {
        db.close();
        return 0;
      }

      rows.sort((a, b) => (a.sequenceNumber || 0) - (b.sequenceNumber || 0));
      const payloads = rows.map(({ qid, ...rest }) => rest);
      await sendBatchFn(payloads);

      await new Promise((resolve, reject) => {
        const tx = db.transaction(GPS_STORE, "readwrite");
        const store = tx.objectStore(GPS_STORE);
        for (const r of rows) {
          store.delete(r.qid);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });

      db.close();
      return rows.length;
    } catch (_) {
      return 0;
    }
  });
}

export async function flushActionQueue(sendActionFn) {
  return withOutboxLock(async () => {
    try {
      const db = await openDb();
      if (!db.objectStoreNames.contains(ACTION_STORE)) {
        db.close();
        return 0;
      }
      const rows = await new Promise((resolve, reject) => {
        const tx = db.transaction(ACTION_STORE, "readonly");
        const req = tx.objectStore(ACTION_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });

      if (!rows.length) {
        db.close();
        return 0;
      }

      // Process strictly in chronological sequenceNumber order
      rows.sort((a, b) => (a.sequenceNumber || 0) - (b.sequenceNumber || 0));
      let flushed = 0;

      for (const row of rows) {
        await sendActionFn(row);
        await new Promise((resolve, reject) => {
          const tx = db.transaction(ACTION_STORE, "readwrite");
          tx.objectStore(ACTION_STORE).delete(row.qid);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        flushed++;
      }

      db.close();
      return flushed;
    } catch (_) {
      return 0;
    }
  });
}
