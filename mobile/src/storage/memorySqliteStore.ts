import * as SQLite from 'expo-sqlite';
import type {
  PhotoUploadTask,
  SharedMemoryItem,
} from '../../../src/shared/memories/types';

const DB_NAME = 'dooduo_memories_v1.db';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getMemoriesDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;

        CREATE TABLE IF NOT EXISTS pending_photo_uploads (
          client_operation_id TEXT PRIMARY KEY NOT NULL,
          payload_json TEXT NOT NULL,
          status TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          error_message TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_pending_uploads_updated
          ON pending_photo_uploads (updated_at DESC);

        CREATE TABLE IF NOT EXISTS cached_memory_timeline (
          id TEXT PRIMARY KEY NOT NULL,
          connection_id TEXT NOT NULL,
          memory_date TEXT NOT NULL,
          created_at TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_cached_memories_conn_date
          ON cached_memory_timeline (connection_id, memory_date DESC, created_at DESC);
      `);
      return db;
    })();
  }
  return dbPromise;
}

export async function upsertPendingPhotoUpload(task: PhotoUploadTask): Promise<void> {
  const db = await getMemoriesDb();
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO pending_photo_uploads (
       client_operation_id, payload_json, status, attempts, error_message, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(client_operation_id) DO UPDATE SET
       payload_json = excluded.payload_json,
       status = excluded.status,
       attempts = excluded.attempts,
       error_message = excluded.error_message,
       updated_at = excluded.updated_at`,
    [
      task.clientOperationId,
      JSON.stringify(task),
      task.status,
      task.attempts,
      task.errorMessage,
      now,
    ]
  );
}

export async function removePendingPhotoUpload(clientOperationId: string): Promise<void> {
  const db = await getMemoriesDb();
  await db.runAsync(
    'DELETE FROM pending_photo_uploads WHERE client_operation_id = ?',
    [clientOperationId]
  );
}

export async function listPendingPhotoUploads(): Promise<PhotoUploadTask[]> {
  const db = await getMemoriesDb();
  const rows = await db.getAllAsync<{ payload_json: string }>(
    'SELECT payload_json FROM pending_photo_uploads ORDER BY updated_at DESC'
  );
  const parsed: PhotoUploadTask[] = [];
  for (const row of rows) {
    try {
      parsed.push(JSON.parse(row.payload_json) as PhotoUploadTask);
    } catch {
      // Ignore corrupt local entry
    }
  }
  return parsed;
}

export async function cacheMemoryTimeline(
  connectionId: string,
  items: readonly SharedMemoryItem[]
): Promise<void> {
  const db = await getMemoriesDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM cached_memory_timeline WHERE connection_id = ?', [
      connectionId,
    ]);
    for (const item of items) {
      await db.runAsync(
        `INSERT INTO cached_memory_timeline (id, connection_id, memory_date, created_at, payload_json)
         VALUES (?, ?, ?, ?, ?)`,
        [item.id, connectionId, item.memoryDate, item.createdAt, JSON.stringify(item)]
      );
    }
  });
}

export async function loadCachedMemoryTimeline(
  connectionId: string
): Promise<SharedMemoryItem[]> {
  const db = await getMemoriesDb();
  const rows = await db.getAllAsync<{ payload_json: string }>(
    `SELECT payload_json FROM cached_memory_timeline
     WHERE connection_id = ?
     ORDER BY memory_date DESC, created_at DESC`,
    [connectionId]
  );
  const results: SharedMemoryItem[] = [];
  for (const row of rows) {
    try {
      results.push(JSON.parse(row.payload_json) as SharedMemoryItem);
    } catch {
      // Ignore corrupt entry
    }
  }
  return results;
}

/**
 * Invoked immediately upon sign-out or connection disconnect so partner photos
 * and cached memories never linger in local SQLite storage.
 */
export async function clearLocalMemoriesStore(): Promise<void> {
  const db = await getMemoriesDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM pending_photo_uploads');
    await db.runAsync('DELETE FROM cached_memory_timeline');
  });
}
