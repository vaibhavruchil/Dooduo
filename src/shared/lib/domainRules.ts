import type { ActivityType, InvitationStatus } from '../types/database';

/**
 * Pure domain rules enforcing Dooduo's locked product requirements.
 * Decoupled from UI & transport so both Expo mobile and web preview share exact invariants.
 */

export const MAX_CONNECTION_MEMBERS = 2;
export const MEMORY_TRASH_RECOVERY_DAYS = 30;

// ---------------------------------------------------------------------------
// 1. Two-Person Connection & Invitation Guards
// ---------------------------------------------------------------------------
export interface ConnectionMembershipSnapshot {
  connectionId: string;
  activeMemberIds: string[];
}

export interface JoinValidationResult {
  allowed: boolean;
  reason?: string;
}

export function canAcceptInvitation(params: {
  candidateUserId: string;
  candidateHasActiveConnection: boolean;
  connection: ConnectionMembershipSnapshot;
  invitationStatus: InvitationStatus;
  inviterId: string;
  expiresAtIso: string;
  nowIso: string;
}): JoinValidationResult {
  const {
    candidateUserId,
    candidateHasActiveConnection,
    connection,
    invitationStatus,
    inviterId,
    expiresAtIso,
    nowIso,
  } = params;

  if (invitationStatus !== 'pending') {
    return { allowed: false, reason: `Invitation is already ${invitationStatus}.` };
  }

  if (Date.parse(expiresAtIso) <= Date.parse(nowIso)) {
    return { allowed: false, reason: 'Invitation has expired.' };
  }

  if (candidateUserId === inviterId) {
    return { allowed: false, reason: 'You cannot accept your own pairing invitation.' };
  }

  if (candidateHasActiveConnection) {
    return {
      allowed: false,
      reason: 'An account can only have one active Dooduo connection at a time.',
    };
  }

  if (connection.activeMemberIds.includes(candidateUserId)) {
    return { allowed: false, reason: 'User is already a member of this connection.' };
  }

  if (connection.activeMemberIds.length >= MAX_CONNECTION_MEMBERS) {
    return {
      allowed: false,
      reason: 'This Dooduo space already has two members and cannot accept a third.',
    };
  }

  return { allowed: true };
}

// ---------------------------------------------------------------------------
// 2. Shared Memory Soft-Delete & Trash Recovery
// ---------------------------------------------------------------------------
export interface SoftDeleteState {
  deletedAt: string | null;
  deletedBy: string | null;
  purgeAfter: string | null;
}

export function buildSoftDeleteState(deletedByUserId: string, nowIso: string): SoftDeleteState {
  const nowMs = Date.parse(nowIso);
  const purgeMs = nowMs + MEMORY_TRASH_RECOVERY_DAYS * 24 * 60 * 60 * 1000;
  return {
    deletedAt: new Date(nowMs).toISOString(),
    deletedBy: deletedByUserId,
    purgeAfter: new Date(purgeMs).toISOString(),
  };
}

export function canRecoverFromTrash(state: SoftDeleteState, nowIso: string): boolean {
  if (!state.deletedAt || !state.purgeAfter) {
    return false;
  }
  return Date.parse(nowIso) < Date.parse(state.purgeAfter);
}

export function canPermanentlyDelete(state: SoftDeleteState, explicitConfirmation: boolean, nowIso: string): boolean {
  if (!state.deletedAt || !state.purgeAfter) {
    // Locked requirement: deleted memories MUST enter recoverable trash first
    return false;
  }
  if (explicitConfirmation) {
    return true;
  }
  return Date.parse(nowIso) >= Date.parse(state.purgeAfter);
}

// ---------------------------------------------------------------------------
// 3. Offline Queue & Honest Delivery State Machine
// ---------------------------------------------------------------------------
export type OfflineSyncState = 'queued' | 'syncing' | 'synced' | 'failed';

export interface OfflineOperation {
  operationId: string;
  kind: 'send_doodle' | 'save_memory' | 'respond_prompt';
  state: OfflineSyncState;
  attempts: number;
  createdAtIso: string;
  serverConfirmedDelivery: boolean;
}

export function isDeliveredToPartner(op: OfflineOperation): boolean {
  // Locked requirement: never claim queued/offline content reached the partner before server confirmation
  return op.state === 'synced' && op.serverConfirmedDelivery === true;
}

export function computeRetryBackoffMs(attempts: number, baseMs = 1500, maxMs = 60_000): number {
  if (attempts <= 0) return baseMs;
  const computed = baseMs * Math.pow(2, attempts - 1);
  return Math.min(computed, maxMs);
}

export function enqueueIdempotentOperation(
  queue: readonly OfflineOperation[],
  incoming: Omit<OfflineOperation, 'state' | 'attempts' | 'serverConfirmedDelivery'>
): OfflineOperation[] {
  if (queue.some((item) => item.operationId === incoming.operationId)) {
    return [...queue];
  }
  return [
    ...queue,
    {
      ...incoming,
      state: 'queued',
      attempts: 0,
      serverConfirmedDelivery: false,
    },
  ];
}

// ---------------------------------------------------------------------------
// 4. Together Streak Evaluation (Backend-Consistent Logic)
// ---------------------------------------------------------------------------
export const QUALIFYING_STREAK_ACTIVITIES: ReadonlySet<ActivityType> = new Set<ActivityType>([
  'doodle_sent',
  'prompt_responded',
  'memory_saved',
  'challenge_completed',
  'photo_shared',
]);

export interface QualifyingActivityRecord {
  actorId: string;
  activityType: ActivityType | 'app_open';
  localDate: string; // YYYY-MM-DD in connection timezone
}

export function evaluateSharedStreak(params: {
  memberIds: [string, string];
  activities: readonly QualifyingActivityRecord[];
  todayLocalDate: string; // YYYY-MM-DD
}): { currentStreak: number; longestStreak: number; lastQualifiedDate: string | null } {
  const [memberA, memberB] = params.memberIds;

  // Map YYYY-MM-DD -> Set of qualifying actor IDs
  const actorsByDate = new Map<string, Set<string>>();
  for (const act of params.activities) {
    if (act.activityType === 'app_open' || !QUALIFYING_STREAK_ACTIVITIES.has(act.activityType)) {
      continue;
    }
    if (act.actorId !== memberA && act.actorId !== memberB) {
      continue;
    }
    const existing = actorsByDate.get(act.localDate) ?? new Set<string>();
    existing.add(act.actorId);
    actorsByDate.set(act.localDate, existing);
  }

  // Only dates where BOTH members performed a qualifying activity count
  const qualifiedDates = Array.from(actorsByDate.entries())
    .filter(([, actors]) => actors.has(memberA) && actors.has(memberB))
    .map(([date]) => date)
    .sort();

  if (qualifiedDates.length === 0) {
    return { currentStreak: 0, longestStreak: 0, lastQualifiedDate: null };
  }

  const dayDiff = (earlierYmd: string, laterYmd: string): number => {
    const a = Date.parse(`${earlierYmd}T00:00:00Z`);
    const b = Date.parse(`${laterYmd}T00:00:00Z`);
    return Math.round((b - a) / (24 * 60 * 60 * 1000));
  };

  let longestStreak = 1;
  let running = 1;
  for (let i = 1; i < qualifiedDates.length; i++) {
    if (dayDiff(qualifiedDates[i - 1]!, qualifiedDates[i]!) === 1) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 1;
    }
  }

  const lastQualifiedDate = qualifiedDates[qualifiedDates.length - 1]!;
  const gapToToday = dayDiff(lastQualifiedDate, params.todayLocalDate);

  // Active streak continues if both qualified today (gap 0) or yesterday (gap 1, waiting for today)
  const currentStreak = gapToToday <= 1 && gapToToday >= 0 ? running : 0;

  return { currentStreak, longestStreak, lastQualifiedDate };
}
