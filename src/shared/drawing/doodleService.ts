import { getSupabaseBundle } from '../lib/supabase';
import type { ServiceResult } from '../lib/authService';
import type { CanvasVisibility, DoodleRow } from '../types/database';
import type { CanvasBackgroundId, DrawingDocumentV1, DrawingStroke } from './types';
import { serializeDrawingDocument, validateStroke } from './drawingEngine';

function unconfiguredError<T>(): ServiceResult<T> {
  const { statusMessage } = getSupabaseBundle();
  return {
    ok: false,
    code: 'SUPABASE_NOT_CONFIGURED',
    error: `${statusMessage} Cloud draft sync and doodle delivery require a connected Supabase project.`,
  };
}

export async function createRemoteCanvasSession(params: {
  visibility: CanvasVisibility;
  connectionId: string | null;
  title: string;
  background: CanvasBackgroundId;
}): Promise<ServiceResult<{ id: string; version: number }>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const {
    data: { user },
    error: userError,
  } = await client.auth.getUser();
  if (userError || !user) {
    return { ok: false, code: 'AUTH_ERROR', error: 'Sign in before saving to Supabase.' };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from('canvas_sessions') as any)
    .insert({
      owner_id: user.id,
      connection_id: params.visibility === 'shared' ? params.connectionId : null,
      visibility: params.visibility,
      title: params.title.trim() || 'Untitled Doodle',
      background_style: { type: 'preset', preset: params.background },
      last_edited_by: user.id,
    })
    .select('id, version')
    .single();

  if (error || !data) {
    return { ok: false, code: 'AUTH_ERROR', error: error?.message ?? 'Could not create canvas session.' };
  }

  return { ok: true, data: data as { id: string; version: number } };
}

export async function appendStrokesToSupabase(
  canvasSessionId: string,
  strokes: readonly DrawingStroke[]
): Promise<ServiceResult<{ version: number; inserted_count: number; latest_sequence: number }>> {
  for (const st of strokes) {
    const check = validateStroke(st);
    if (!check.valid) {
      return { ok: false, code: 'VALIDATION_ERROR', error: check.error };
    }
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('append_canvas_strokes', {
    p_canvas_session_id: canvasSessionId,
    p_strokes: strokes,
  });

  if (error || !data) {
    return { ok: false, code: 'AUTH_ERROR', error: error?.message ?? 'Could not sync strokes.' };
  }

  return {
    ok: true,
    data: data as { version: number; inserted_count: number; latest_sequence: number },
  };
}

export async function toggleStrokeUndoInSupabase(
  canvasSessionId: string,
  clientOperationId: string,
  isUndone: boolean
): Promise<ServiceResult<{ version: number }>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('set_stroke_undone', {
    p_canvas_session_id: canvasSessionId,
    p_client_operation_id: clientOperationId,
    p_is_undone: isUndone,
  });

  if (error || !data) {
    return { ok: false, code: 'AUTH_ERROR', error: error?.message ?? 'Could not update stroke undo state.' };
  }
  return { ok: true, data: data as { version: number } };
}

export async function saveCompletedDoodleToSupabase(params: {
  document: DrawingDocumentV1;
  clientOperationId: string;
  caption?: string;
  sendToPartner: boolean;
}): Promise<ServiceResult<{ doodle: DoodleRow; queued_for_delivery: boolean }>> {
  if (params.document.visibility === 'private' && params.sendToPartner) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      error: 'Private drafts cannot be delivered to a partner.',
    };
  }

  const serialized = serializeDrawingDocument(params.document);
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('save_completed_doodle_from_canvas', {
    p_canvas_session_id: params.document.id,
    p_client_operation_id: params.clientOperationId,
    p_caption: params.caption ?? null,
    p_vector_payload: JSON.parse(serialized),
    p_send_to_partner: params.sendToPartner,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not save completed doodle.',
    };
  }
  return {
    ok: true,
    data: data as { doodle: DoodleRow; queued_for_delivery: boolean },
  };
}

export async function uploadDoodlePreviewAsset(params: {
  doodleId: string;
  connectionId: string | null;
  visibility: CanvasVisibility;
  blob: Blob;
  width: number;
  height: number;
  variant: 'full' | 'thumbnail' | 'widget_preview';
}): Promise<ServiceResult<{ storagePath: string }>> {
  if (!['image/png', 'image/webp', 'image/jpeg'].includes(params.blob.type)) {
    return { ok: false, code: 'VALIDATION_ERROR', error: 'Preview asset must be PNG, WebP, or JPEG.' };
  }
  if (params.blob.size <= 0 || params.blob.size > 15 * 1024 * 1024) {
    return { ok: false, code: 'VALIDATION_ERROR', error: 'Preview asset exceeds 15 MB limit.' };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const {
    data: { user },
    error: userError,
  } = await client.auth.getUser();
  if (userError || !user) {
    return { ok: false, code: 'AUTH_ERROR', error: 'Sign in before uploading preview assets.' };
  }

  const ext = params.blob.type === 'image/webp' ? 'webp' : 'png';
  const folderPrefix =
    params.visibility === 'shared' && params.connectionId
      ? `${params.connectionId}/${user.id}`
      : `${user.id}`;
  const storagePath = `${folderPrefix}/${params.doodleId}_${params.variant}.${ext}`;

  const { error: uploadError } = await client.storage
    .from('doodles')
    .upload(storagePath, params.blob, {
      contentType: params.blob.type,
      upsert: true,
    });

  if (uploadError) {
    return { ok: false, code: 'STORAGE_ERROR', error: uploadError.message };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: metaError } = await (client.from('doodle_assets') as any).upsert(
    {
      doodle_id: params.doodleId,
      variant: params.variant,
      storage_path: storagePath,
      mime_type: params.blob.type,
      byte_size: params.blob.size,
      width: params.width,
      height: params.height,
    },
    { onConflict: 'doodle_id,variant' }
  );

  if (metaError) {
    return { ok: false, code: 'STORAGE_ERROR', error: metaError.message };
  }

  return { ok: true, data: { storagePath } };
}
