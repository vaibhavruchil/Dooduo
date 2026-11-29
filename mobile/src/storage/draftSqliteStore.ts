import * as SQLite from 'expo-sqlite';
import type { CanvasVisibility } from '../../../src/shared/types/database';
import type { DraftSyncStatus, DrawingDocumentV1 } from '../../../src/shared/drawing/types';
import {
  deserializeDrawingDocument,
  serializeDrawingDocument,
} from '../../../src/shared/drawing/drawingEngine';

const DB_NAME = 'dooduo_studio_v1.db';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export interface LocalDraftSummary {
  id: string;
  title: string;
  visibility: CanvasVisibility;
  background: string;
  strokeCount: number;
  syncStatus: DraftSyncStatus;
  previewUri: string | null;
  updatedAt: string;
}

export interface PendingSyncOperationRow {
  client_operation_id: string;
  draft_id: string;
  operation_type: 'append_strokes' | 'toggle_undo' | 'save_doodle';
  payload_json: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;

        CREATE TABLE IF NOT EXISTS local_doodle_drafts (
          id TEXT PRIMARY KEY NOT NULL,
          owner_id TEXT NOT NULL,
          connection_id TEXT,
          visibility TEXT NOT NULL CHECK (visibility IN ('private', 'shared')),
          title TEXT NOT NULL,
          background TEXT NOT NULL,
          stroke_count INTEGER NOT NULL DEFAULT 0,
          document_json TEXT NOT NULL,
          preview_uri TEXT,
          sync_status TEXT NOT NULL DEFAULT 'local_only'
            CHECK (sync_status IN ('local_only', 'queued_offline', 'synced', 'sync_error')),
          remote_session_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_local_drafts_owner_updated
          ON local_doodle_drafts (owner_id, visibility, updated_at DESC);

        CREATE TABLE IF NOT EXISTS offline_sync_queue (
          client_operation_id TEXT PRIMARY KEY NOT NULL,
          draft_id TEXT NOT NULL,
          operation_type TEXT NOT NULL
            CHECK (operation_type IN ('append_strokes', 'toggle_undo', 'save_doodle')),
          payload_json TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_offline_queue_created
          ON offline_sync_queue (created_at ASC);
      `);
      return db;
    })();
  }
  return dbPromise;
}

export async function initDraftDatabase(): Promise<void> {
  await getDb();
}

export async function saveLocalDraft(
  doc: DrawingDocumentV1,
  options?: { previewUri?: string | null; remoteSessionId?: string | null }
): Promise<void> {
  const db = await getDb();
  const serialized = serializeDrawingDocument(doc);
  const activeStrokeCount = doc.strokes.filter((s) => !s.isUndone).length;

  await db.runAsync(
    `INSERT INTO local_doodle_drafts (
       id, owner_id, connection_id, visibility, title, background,
       stroke_count, document_json, preview_uri, sync_status, remote_session_id,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       background = excluded.background,
       stroke_count = excluded.stroke_count,
       document_json = excluded.document_json,
       preview_uri = COALESCE(excluded.preview_uri, local_doodle_drafts.preview_uri),
       sync_status = excluded.sync_status,
       remote_session_id = COALESCE(excluded.remote_session_id, local_doodle_drafts.remote_session_id),
       updated_at = excluded.updated_at`,
    [
      doc.id,
      doc.ownerId,
      doc.connectionId,
      doc.visibility,
      doc.title,
      doc.background,
      activeStrokeCount,
      serialized,
      options?.previewUri ?? null,
      doc.syncStatus,
      options?.remoteSessionId ?? null,
      doc.createdAt,
      doc.updatedAt,
    ]
  );
}

export async function listLocalDrafts(
  ownerId: string,
  visibility?: CanvasVisibility
): Promise<LocalDraftSummary[]> {
  const db = await getDb();
  const rows = visibility
    ? await db.getAllAsync<{
        id: string;
        title: string;
        visibility: CanvasVisibility;
        background: string;
        stroke_count: number;
        sync_status: DraftSyncStatus;
        preview_uri: string | null;
        updated_at: string;
      }>(
        `SELECT id, title, visibility, background, stroke_count, sync_status, preview_uri, updated_at
           FROM local_doodle_drafts
          WHERE owner_id = ? AND visibility = ?
          ORDER BY updated_at DESC`,
        [ownerId, visibility]
      )
    : await db.getAllAsync<{
        id: string;
        title: string;
        visibility: CanvasVisibility;
        background: string;
        stroke_count: number;
        sync_status: DraftSyncStatus;
        preview_uri: string | null;
        updated_at: string;
      }>(
        `SELECT id, title, visibility, background, stroke_count, sync_status, preview_uri, updated_at
           FROM local_doodle_drafts
          WHERE owner_id = ?
          ORDER BY updated_at DESC`,
        [ownerId]
      );

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    visibility: row.visibility,
    background: row.background,
    strokeCount: row.stroke_count,
    syncStatus: row.sync_status,
    previewUri: row.preview_uri,
    updatedAt: row.updated_at,
  }));
}

export async function getLocalDraft(draftId: string): Promise<{
  document: DrawingDocumentV1;
  remoteSessionId: string | null;
  previewUri: string | null;
} | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{
    document_json: string;
    remote_session_id: string | null;
    preview_uri: string | null;
  }>(
    `SELECT document_json, remote_session_id, preview_uri
       FROM local_doodle_drafts
      WHERE id = ?`,
    [draftId]
  );

  if (!row) return null;
  return {
    document: deserializeDrawingDocument(row.document_json),
    remoteSessionId: row.remote_session_id,
    previewUri: row.preview_uri,
  };
}

export async function deleteLocalDraft(draftId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(`DELETE FROM offline_sync_queue WHERE draft_id = ?`, [draftId]);
  await db.runAsync(`DELETE FROM local_doodle_drafts WHERE id = ?`, [draftId]);
}

export async function updateDraftSyncStatus(
  draftId: string,
  syncStatus: DraftSyncStatus,
  remoteSessionId?: string | null
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE local_doodle_drafts
        SET sync_status = ?,
            remote_session_id = COALESCE(?, remote_session_id),
            updated_at = ?
      WHERE id = ?`,
    [syncStatus, remoteSessionId ?? null, new Date().toISOString(), draftId]
  );
}

export async function enqueueOfflineSyncOperation(op: {
  clientOperationId: string;
  draftId: string;
  operationType: 'append_strokes' | 'toggle_undo' | 'save_doodle';
  payload: unknown;
}): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR IGNORE INTO offline_sync_queue (
       client_operation_id, draft_id, operation_type, payload_json, attempts, created_at
     ) VALUES (?, ?, ?, ?, 0, ?)`,
    [
      op.clientOperationId,
      op.draftId,
      op.operationType,
      JSON.stringify(op.payload),
      new Date().toISOString(),
    ]
  );
}

export async function listPendingSyncOperations(): Promise<PendingSyncOperationRow[]> {
  const db = await getDb();
  return db.getAllAsync<PendingSyncOperationRow>(
    `SELECT client_operation_id, draft_id, operation_type, payload_json, attempts, last_error, created_at
       FROM offline_sync_queue
      ORDER BY created_at ASC`
  );
}

export async function markSyncOperationCompleted(clientOperationId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(`DELETE FROM offline_sync_queue WHERE client_operation_id = ?`, [
    clientOperationId,
  ]);
}
