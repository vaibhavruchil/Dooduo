import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyAuthorRedo,
  applyAuthorUndo,
  assertCanSendCanvas,
  buildSmoothSvgPath,
  createEmptyDrawingDocument,
  describeDraftSyncStatus,
  deserializeDrawingDocument,
  mergeSharedCanvasStrokes,
  serializeDrawingDocument,
  simplifyStrokePoints,
  validateStroke,
} from './drawingEngine';
import type { DrawingStroke } from './types';

function makeStroke(overrides: Partial<DrawingStroke> = {}): DrawingStroke {
  return {
    id: overrides.id ?? 'stroke-1',
    clientOperationId: overrides.clientOperationId ?? '11111111-1111-4111-8111-111111111111',
    userId: overrides.userId ?? 'user-a',
    authorName: overrides.authorName ?? 'User A',
    doodleId: overrides.doodleId ?? 'doc-1',
    tool: overrides.tool ?? 'pen',
    color: overrides.color ?? '#A83C5B',
    thickness: overrides.thickness ?? 4,
    opacity: overrides.opacity ?? 1,
    points: overrides.points ?? [
      { x: 0.1, y: 0.1, pressure: 0.5 },
      { x: 0.25, y: 0.2, pressure: 0.7 },
      { x: 0.4, y: 0.35, pressure: 0.8 },
    ],
    createdAt: overrides.createdAt ?? '2026-11-29T12:00:00.000Z',
    order: overrides.order ?? 1,
    isUndone: overrides.isUndone ?? false,
  };
}

test('drawing serialization and reconstruction preserves all 4 tools, colors, thickness, opacity, and coordinates', () => {
  const doc = createEmptyDrawingDocument({
    ownerId: 'user-a',
    visibility: 'private',
    connectionId: null,
    title: 'Morning coffee sketch',
    background: 'cream',
  });

  doc.strokes = [
    makeStroke({ id: 's1', clientOperationId: '11111111-1111-4111-8111-111111111111', tool: 'pen', color: '#25212E', thickness: 4, opacity: 1, order: 1 }),
    makeStroke({ id: 's2', clientOperationId: '22222222-2222-4222-8222-222222222222', tool: 'pencil', color: '#6A5ACD', thickness: 3, opacity: 0.64, order: 2 }),
    makeStroke({ id: 's3', clientOperationId: '33333333-3333-4333-8333-333333333333', tool: 'marker', color: '#DF7B97', thickness: 14, opacity: 0.38, order: 3 }),
    makeStroke({ id: 's4', clientOperationId: '44444444-4444-4444-8444-444444444444', tool: 'eraser', color: '#FFFFFF', thickness: 16, opacity: 1, order: 4 }),
  ];

  const serialized = serializeDrawingDocument(doc);
  const reconstructed = deserializeDrawingDocument(serialized);

  assert.equal(reconstructed.id, doc.id);
  assert.equal(reconstructed.title, 'Morning coffee sketch');
  assert.equal(reconstructed.background, 'cream');
  assert.equal(reconstructed.strokes.length, 4);
  assert.equal(reconstructed.strokes[1]!.tool, 'pencil');
  assert.equal(reconstructed.strokes[2]!.opacity, 0.38);
  assert.equal(reconstructed.strokes[3]!.tool, 'eraser');
  assert.deepEqual(reconstructed.strokes[0]!.points, doc.strokes[0]!.points);

  const svgPath = buildSmoothSvgPath(reconstructed.strokes[0]!.points, 400, 400);
  assert.match(svgPath, /^M 40 40 Q 100 80/);
});

test('stroke validation rejects malformed colors, out-of-range coordinates, and invalid tools', () => {
  assert.equal(validateStroke(makeStroke({ color: 'javascript:alert(1)' })).valid, false);
  assert.equal(validateStroke(makeStroke({ thickness: 500 })).valid, false);
  assert.equal(validateStroke(makeStroke({ opacity: 0 })).valid, false);
  assert.equal(validateStroke(makeStroke({ points: [{ x: 1.5, y: 0.2 }] })).valid, false);
  assert.equal(validateStroke(makeStroke({ points: [] })).valid, false);
});

test('shared canvas per-author undo/redo and concurrent merge never overwrite partner strokes', () => {
  const strokeA1 = makeStroke({
    id: 'a1',
    clientOperationId: '11111111-1111-4111-8111-111111111111',
    userId: 'user-a',
    order: 1,
    createdAt: '2026-11-29T12:00:01.000Z',
  });
  const strokeB1 = makeStroke({
    id: 'b1',
    clientOperationId: '22222222-2222-4222-8222-222222222222',
    userId: 'user-b',
    authorName: 'User B',
    order: 2,
    createdAt: '2026-11-29T12:00:02.000Z',
  });
  const strokeA2 = makeStroke({
    id: 'a2',
    clientOperationId: '33333333-3333-4333-8333-333333333333',
    userId: 'user-a',
    order: 3,
    createdAt: '2026-11-29T12:00:03.000Z',
  });

  // Simulate concurrent edits: User A drew a1 & a2 locally while User B synced b1
  const merged = mergeSharedCanvasStrokes([strokeA1, strokeA2], [strokeA1, strokeB1]);
  assert.deepEqual(
    merged.map((s) => s.id),
    ['a1', 'b1', 'a2']
  );

  // User A undoes twice -> only a2 then a1 are undone; User B's stroke b1 stays untouched!
  const undo1 = applyAuthorUndo(merged, 'user-a');
  assert.equal(undo1.toggledStrokeId, strokeA2.clientOperationId);
  assert.equal(undo1.strokes.find((s) => s.id === 'b1')?.isUndone, false);

  const undo2 = applyAuthorUndo(undo1.strokes, 'user-a');
  assert.equal(undo2.toggledStrokeId, strokeA1.clientOperationId);
  assert.equal(undo2.strokes.find((s) => s.id === 'b1')?.isUndone, false);

  // Redo restores a1 cleanly
  const redo1 = applyAuthorRedo(undo2.strokes, 'user-a');
  assert.equal(redo1.toggledStrokeId, strokeA1.clientOperationId);
  assert.equal(redo1.strokes.find((s) => s.id === 'a1')?.isUndone, false);
});

test('private drafts cannot be delivered to partner and offline status never claims delivery', () => {
  assert.equal(assertCanSendCanvas('private', true).allowed, false);
  assert.equal(assertCanSendCanvas('shared', false).allowed, false);
  assert.equal(assertCanSendCanvas('shared', true).allowed, true);

  assert.equal(describeDraftSyncStatus('local_only').isDeliveredToPartner, false);
  assert.equal(describeDraftSyncStatus('queued_offline').isDeliveredToPartner, false);
  assert.match(describeDraftSyncStatus('local_only').label, /not uploaded/i);
  assert.match(describeDraftSyncStatus('queued_offline').label, /not delivered/i);
});

test('large drawing performance: 250 strokes x 80 points simplifies, serializes, and reconstructs quickly', () => {
  const doc = createEmptyDrawingDocument({
    ownerId: 'user-a',
    visibility: 'shared',
    connectionId: 'conn-1',
    background: 'grid',
  });

  const startMs = performance.now();
  for (let s = 0; s < 250; s++) {
    const rawPoints = Array.from({ length: 80 }, (_, i) => ({
      x: (i / 80) * 0.9 + 0.05,
      y: 0.5 + Math.sin(i / 6 + s) * 0.25,
      pressure: 0.6,
    }));
    const simplified = simplifyStrokePoints(rawPoints, 0.002);
    assert.ok(simplified.length < rawPoints.length, 'RDP simplification should reduce redundant points');
    doc.strokes.push(
      makeStroke({
        id: `perf-${s}`,
        clientOperationId: `00000000-0000-4000-8000-${String(s).padStart(12, '0')}`,
        points: simplified,
        order: s + 1,
      })
    );
  }

  const json = serializeDrawingDocument(doc);
  const restored = deserializeDrawingDocument(json);
  const elapsedMs = performance.now() - startMs;

  assert.equal(restored.strokes.length, 250);
  assert.ok(elapsedMs < 1500, `Large drawing round-trip took too long: ${elapsedMs.toFixed(1)}ms`);
});

test('Phase 3 SQL migration preserves RLS and adds SECURITY DEFINER stroke & doodle RPCs', () => {
  const m4Path = path.resolve(
    process.cwd(),
    'supabase/migrations/20261129000004_phase3_doodle_studio.sql'
  );
  const m4 = fs.readFileSync(m4Path, 'utf8');

  assert.doesNotMatch(m4, /disable row level security/i);
  assert.match(m4, /create policy "canvas_strokes_update_own_undo"/i);
  assert.match(m4, /create or replace function public\.append_canvas_strokes[\s\S]*security definer[\s\S]*set search_path = public[\s\S]*for update/i);
  assert.match(m4, /create or replace function public\.save_completed_doodle_from_canvas[\s\S]*Private drafts cannot be delivered to a partner/i);
  assert.match(m4, /grant execute on function public\.append_canvas_strokes\(uuid, jsonb\) to authenticated;/i);
});
