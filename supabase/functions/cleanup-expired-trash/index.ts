// ============================================================================
// Dooduo Phase 6 Supabase Edge Function: cleanup-expired-trash
// Runtime: Deno (Supabase Edge Functions — Scheduled Cron Invocation ONLY)
// Security:
//   * Verifies constant-time Bearer CRON_CLEANUP_SECRET (server-only env var)
//   * Calls service_role RPC `purge_expired_trash_batch(100)` which ONLY purges
//     rows strictly past server UTC `purge_after <= now()` and NEVER queues
//     storage paths still referenced by active memories or albums
//   * Removes ONLY unreferenced queued objects from private 'media' bucket
//   * Requires manual scheduling via Supabase Scheduled Functions or pg_cron
// ============================================================================

// @ts-nocheck — Deno Edge Runtime module (`supabase functions deploy cleanup-expired-trash`)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i]! ^ bb[i]!;
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const cronSecret = Deno.env.get('CRON_CLEANUP_SECRET');

  if (!supabaseUrl || !serviceRoleKey || !cronSecret) {
    return new Response(
      JSON.stringify({ error: 'Cleanup Edge Function secrets are not configured.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const expectedHeader = `Bearer ${cronSecret}`;
  if (!timingSafeEqual(authHeader, expectedHeader)) {
    return new Response(JSON.stringify({ error: 'Unauthorized cleanup invocation.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);

  // 1) Permanently delete database rows past 30-day retention & queue unreferenced files
  const { data: purgeSummary, error: purgeErr } = await admin.rpc('purge_expired_trash_batch', {
    p_batch_limit: 100,
  });

  if (purgeErr) {
    return new Response(
      JSON.stringify({ error: 'Failed to purge expired trash batch.', details: purgeErr.message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // 2) Process pending unreferenced storage deletions safely per bucket
  const { data: queuedRows, error: queueErr } = await admin
    .from('storage_cleanup_queue')
    .select('id, bucket_id, storage_path')
    .is('processed_at', null)
    .order('queued_at', { ascending: true })
    .limit(100);

  if (queueErr) {
    return new Response(
      JSON.stringify({ ok: false, purgeSummary, error: queueErr.message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const byBucket = new Map<string, Array<{ id: string; storage_path: string }>>();
  for (const row of queuedRows ?? []) {
    const list = byBucket.get(row.bucket_id) ?? [];
    list.push({ id: row.id, storage_path: row.storage_path });
    byBucket.set(row.bucket_id, list);
  }

  let deletedFiles = 0;
  let failedBuckets = 0;

  for (const [bucketId, entries] of byBucket.entries()) {
    const paths = entries.map((e) => e.storage_path);
    const ids = entries.map((e) => e.id);
    const { error: rmErr } = await admin.storage.from(bucketId).remove(paths);

    if (rmErr) {
      failedBuckets += 1;
      await admin
        .from('storage_cleanup_queue')
        .update({ last_error: rmErr.message })
        .in('id', ids);
    } else {
      deletedFiles += paths.length;
      await admin
        .from('storage_cleanup_queue')
        .update({ processed_at: new Date().toISOString(), last_error: null })
        .in('id', ids);
    }
  }

  return new Response(
    JSON.stringify({
      ok: failedBuckets === 0,
      purgeSummary,
      storageFilesRemoved: deletedFiles,
      failedBuckets,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
});
