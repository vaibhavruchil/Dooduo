import type { ConnectionStatus, InvitationStatus } from '../types/database';
import { parsePairingInput } from './validation';

/**
 * Deterministic in-memory mirror of Phase 2 PostgreSQL RPCs & RLS policies
 * used strictly by automated unit/integration tests (`phase2.test.ts`) to
 * verify multi-account invariants, rate limiting, and disconnect isolation.
 */

export interface TestProfile {
  id: string;
  displayName: string;
  timezone: string;
}

export interface TestConnection {
  id: string;
  status: ConnectionStatus;
  connectionTimezone: string;
  pairedAt: string | null;
  disconnectedAt: string | null;
  disconnectedBy: string | null;
}

export interface TestMember {
  connectionId: string;
  userId: string;
  role: 'initiator' | 'partner';
  isActive: boolean;
}

export interface TestInvitation {
  id: string;
  connectionId: string;
  inviterId: string;
  inviteeId: string | null;
  pairingCode: string;
  inviteToken: string;
  status: InvitationStatus;
  expiresAtMs: number;
}

export interface TestContentItem {
  id: string;
  ownerId: string;
  connectionId: string | null;
  visibility: 'private' | 'shared';
}

interface RateLimitEntry {
  userId: string;
  action: 'create_invite' | 'lookup_invite' | 'respond_invite';
  attemptedAtMs: number;
}

export class PairingStateMachine {
  profiles = new Map<string, TestProfile>();
  connections = new Map<string, TestConnection>();
  members: TestMember[] = [];
  invitations = new Map<string, TestInvitation>();
  content: TestContentItem[] = [];
  rateLimits: RateLimitEntry[] = [];
  private seq = 1;

  registerProfile(profile: TestProfile): void {
    this.profiles.set(profile.id, profile);
  }

  addContent(item: TestContentItem): void {
    this.content.push(item);
  }

  private assertRateLimit(
    userId: string,
    action: RateLimitEntry['action'],
    maxAttempts: number,
    windowMs: number,
    nowMs: number
  ): void {
    const cutoff = nowMs - windowMs;
    this.rateLimits = this.rateLimits.filter(
      (r) => !(r.userId === userId && r.action === action && r.attemptedAtMs < cutoff)
    );
    const recent = this.rateLimits.filter(
      (r) => r.userId === userId && r.action === action && r.attemptedAtMs >= cutoff
    );
    if (recent.length >= maxAttempts) {
      throw new Error('Too many pairing attempts. Please wait a few minutes before trying again.');
    }
    this.rateLimits.push({ userId, action, attemptedAtMs: nowMs });
  }

  private expireStale(nowMs: number): void {
    for (const inv of this.invitations.values()) {
      if (inv.status === 'pending' && inv.expiresAtMs <= nowMs) {
        inv.status = 'expired';
        const conn = this.connections.get(inv.connectionId);
        const activeMembers = this.members.filter(
          (m) => m.connectionId === inv.connectionId && m.isActive
        );
        if (conn && conn.status === 'pending' && activeMembers.length <= 1) {
          conn.status = 'disconnected';
          conn.disconnectedAt = new Date(nowMs).toISOString();
          activeMembers.forEach((m) => {
            m.isActive = false;
          });
        }
      }
    }
  }

  private getActiveConnectionForUser(userId: string): TestConnection | null {
    const membership = this.members.find((m) => {
      if (m.userId !== userId || !m.isActive) return false;
      const conn = this.connections.get(m.connectionId);
      return conn !== undefined && (conn.status === 'pending' || conn.status === 'active');
    });
    return membership ? (this.connections.get(membership.connectionId) ?? null) : null;
  }

  createInvitation(actorId: string, nowMs: number, expiresInHours = 48): {
    reused: boolean;
    invitation: TestInvitation;
  } {
    this.assertRateLimit(actorId, 'create_invite', 5, 900_000, nowMs);
    this.expireStale(nowMs);

    const profile = this.profiles.get(actorId);
    if (!profile) {
      throw new Error('Complete your profile setup before creating a pairing invitation.');
    }

    const existingConn = this.getActiveConnectionForUser(actorId);
    if (existingConn) {
      if (existingConn.status === 'active') {
        throw new Error('You are already paired in an active Dooduo connection.');
      }
      const existingInvite = Array.from(this.invitations.values()).find(
        (i) =>
          i.inviterId === actorId &&
          i.connectionId === existingConn.id &&
          i.status === 'pending' &&
          i.expiresAtMs > nowMs
      );
      if (existingInvite) {
        return { reused: true, invitation: existingInvite };
      }
    }

    const connectionId = existingConn?.id ?? `conn-${this.seq++}`;
    if (!existingConn) {
      this.connections.set(connectionId, {
        id: connectionId,
        status: 'pending',
        connectionTimezone: profile.timezone,
        pairedAt: null,
        disconnectedAt: null,
        disconnectedBy: null,
      });
      this.members.push({
        connectionId,
        userId: actorId,
        role: 'initiator',
        isActive: true,
      });
    }

    const suffix = String(this.seq++).padStart(4, '0');
    const invitation: TestInvitation = {
      id: `inv-${suffix}`,
      connectionId,
      inviterId: actorId,
      inviteeId: null,
      pairingCode: `DUO${suffix}A`,
      inviteToken: `00000000-0000-4000-8000-00000000${suffix}`,
      status: 'pending',
      expiresAtMs: nowMs + expiresInHours * 3600_000,
    };
    this.invitations.set(invitation.id, invitation);
    return { reused: false, invitation };
  }

  private findInvitation(codeOrToken: string): TestInvitation | undefined {
    const parsed = parsePairingInput(codeOrToken);
    if (!parsed.valid || !parsed.normalized) {
      throw new Error(parsed.error ?? 'Invalid invitation input.');
    }
    return Array.from(this.invitations.values()).find((i) =>
      parsed.kind === 'token'
        ? i.inviteToken === parsed.normalized
        : i.pairingCode === parsed.normalized
    );
  }

  previewInvitation(actorId: string, codeOrToken: string, nowMs: number): {
    invitationId: string;
    inviterDisplayName: string;
  } {
    this.assertRateLimit(actorId, 'lookup_invite', 10, 900_000, nowMs);
    this.expireStale(nowMs);

    const inv = this.findInvitation(codeOrToken);
    if (!inv) throw new Error('Invitation not found.');
    if (inv.status !== 'pending') throw new Error(`Invitation is no longer available (${inv.status}).`);
    if (inv.inviterId === actorId) throw new Error('You created this invitation.');
    return {
      invitationId: inv.id,
      inviterDisplayName: this.profiles.get(inv.inviterId)?.displayName ?? 'Partner',
    };
  }

  acceptInvitation(actorId: string, codeOrToken: string, nowMs: number): TestConnection {
    this.assertRateLimit(actorId, 'respond_invite', 10, 900_000, nowMs);
    this.expireStale(nowMs);

    if (!this.profiles.has(actorId)) {
      throw new Error('Complete your profile setup before accepting an invitation.');
    }
    if (this.getActiveConnectionForUser(actorId)) {
      throw new Error('Your account already has an active or pending Dooduo connection.');
    }

    const inv = this.findInvitation(codeOrToken);
    if (!inv) throw new Error('Invitation not found.');
    if (inv.status !== 'pending') {
      throw new Error(`This invitation has already been ${inv.status} and cannot be reused.`);
    }
    if (inv.expiresAtMs <= nowMs) {
      inv.status = 'expired';
      throw new Error('This invitation has expired.');
    }
    if (inv.inviterId === actorId) {
      throw new Error('You cannot accept your own pairing invitation.');
    }

    const conn = this.connections.get(inv.connectionId);
    if (!conn || conn.status !== 'pending') {
      throw new Error('This Dooduo space is no longer accepting a partner.');
    }

    const activeCount = this.members.filter(
      (m) => m.connectionId === conn.id && m.isActive
    ).length;
    if (activeCount !== 1) {
      throw new Error('This Dooduo space already has two members and cannot accept a third.');
    }

    this.members.push({
      connectionId: conn.id,
      userId: actorId,
      role: 'partner',
      isActive: true,
    });
    conn.status = 'active';
    conn.pairedAt = new Date(nowMs).toISOString();
    inv.status = 'accepted';
    inv.inviteeId = actorId;
    return conn;
  }

  rejectInvitation(actorId: string, codeOrToken: string, nowMs: number): void {
    this.assertRateLimit(actorId, 'respond_invite', 10, 900_000, nowMs);
    this.expireStale(nowMs);

    const inv = this.findInvitation(codeOrToken);
    if (!inv || inv.status !== 'pending') {
      throw new Error('Invitation is no longer pending.');
    }
    if (inv.inviterId === actorId) {
      throw new Error('Use revoke to cancel your own invitation.');
    }
    inv.status = 'rejected';
    inv.inviteeId = actorId;

    const conn = this.connections.get(inv.connectionId);
    if (conn && conn.status === 'pending') {
      conn.status = 'disconnected';
      conn.disconnectedAt = new Date(nowMs).toISOString();
      this.members
        .filter((m) => m.connectionId === conn.id && m.isActive)
        .forEach((m) => {
          m.isActive = false;
        });
    }
  }

  disconnect(actorId: string, nowMs: number): void {
    const conn = this.getActiveConnectionForUser(actorId);
    if (!conn) {
      throw new Error('No active connection found to disconnect.');
    }
    conn.status = 'disconnected';
    conn.disconnectedAt = new Date(nowMs).toISOString();
    conn.disconnectedBy = actorId;

    this.members
      .filter((m) => m.connectionId === conn.id && m.isActive)
      .forEach((m) => {
        m.isActive = false;
      });
    for (const inv of this.invitations.values()) {
      if (inv.connectionId === conn.id && inv.status === 'pending') {
        inv.status = 'revoked';
      }
    }
  }

  // Mirrors RLS SELECT evaluation
  readConnectionAs(actorId: string, connectionId: string): TestConnection | null {
    const isActiveMember = this.members.some(
      (m) => m.connectionId === connectionId && m.userId === actorId && m.isActive
    );
    const conn = this.connections.get(connectionId);
    if (!isActiveMember || !conn || conn.status === 'disconnected') return null;
    return conn;
  }

  readAccessibleContentAs(actorId: string): TestContentItem[] {
    return this.content.filter((item) => {
      if (item.visibility === 'private') {
        return item.ownerId === actorId;
      }
      if (!item.connectionId) return false;
      return this.readConnectionAs(actorId, item.connectionId) !== null;
    });
  }
}
