import React, { useState } from 'react';
import {
  Check,
  Copy,
  HeartHandshake,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  Share2,
  ShieldAlert,
  UserPlus,
  XCircle,
} from 'lucide-react';
import type {
  ConnectionRow,
  InvitationPreview,
  PartnerSummary,
  PendingInvitationSummary,
  ProfileRow,
} from '../../shared/types/database';
import {
  acceptPairingInvitation,
  buildShareableInviteLinks,
  createPairingInvitation,
  disconnectActiveConnection,
  previewPairingInvitation,
  rejectPairingInvitation,
  revokePairingInvitation,
  updateConnectionSettings,
} from '../../shared/lib/pairingService';
import { signOut } from '../../shared/lib/authService';
import { formatPairingCode, parsePairingInput } from '../../shared/lib/validation';
import { DooduoBlob, DooduoDuoBlobs } from '../DoodleMotifs';
import type { Phase2ScreenId } from './Phase2FlowController';

const TIMEZONES = [
  'UTC',
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'Europe/London',
  'Europe/Paris',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Australia/Sydney',
];

function StatusMessage({ tone, text }: { tone: 'error' | 'success'; text: string }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-2xl px-3.5 py-2.5 text-center text-xs font-medium leading-relaxed ${
        tone === 'error'
          ? 'bg-[var(--dooduo-blush-soft)] text-[var(--dooduo-blush-ink)]'
          : 'bg-[var(--dooduo-mint-soft)] text-[var(--dooduo-mint-ink)]'
      }`}
    >
      {text}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 6. Create Invitation Screen (Board 2 — Create or join space)
// ---------------------------------------------------------------------------
export function CreateInvitationScreen({
  pendingInvitation,
  onCreated,
  onNavigate,
}: {
  pendingInvitation: PendingInvitationSummary | null;
  onCreated: (invite: PendingInvitationSummary) => void;
  onNavigate: (screen: Phase2ScreenId) => void;
}) {
  const [expiryHours, setExpiryHours] = useState<number>(48);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleGenerate = async () => {
    setError(null);
    setInfo(null);
    setBusy(true);
    const res = await createPairingInvitation(expiryHours);
    setBusy(false);

    if (!res.ok || !res.data) {
      setError(res.error ?? 'Could not create pairing invitation.');
      return;
    }

    const inv = res.data.invitation;
    if (res.data.reused) {
      setInfo('Existing active invitation loaded to prevent duplicate invitations.');
    }
    onCreated({
      id: inv.id,
      connection_id: inv.connection_id,
      pairing_code: inv.pairing_code,
      invite_token: inv.invite_token,
      status: inv.status,
      expires_at: inv.expires_at,
      created_at: inv.created_at,
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center text-center pt-1">
        <DooduoDuoBlobs className="h-14 w-auto" />
        <h2 className="mt-3 font-display text-2xl font-extrabold text-[var(--dooduo-ink)]">
          Invite your partner
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
          Generate a private one-time pairing code and link. Each Dooduo space accepts strictly two
          members and expires automatically if unused.
        </p>
      </div>

      {error && <StatusMessage tone="error" text={error} />}
      {info && <StatusMessage tone="success" text={info} />}

      <div className="dooduo-card space-y-2 rounded-[22px] p-4">
        <label htmlFor="invite-expiry" className="block text-xs font-bold text-[var(--dooduo-ink)]">
          Invitation expiration
        </label>
        <select
          id="invite-expiry"
          value={expiryHours}
          onChange={(e) => setExpiryHours(Number(e.target.value))}
          className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-sm font-medium text-[var(--dooduo-ink)]"
        >
          <option value={24}>Expires in 24 hours</option>
          <option value={48}>Expires in 48 hours (Recommended)</option>
          <option value={72}>Expires in 72 hours</option>
        </select>
      </div>

      <button
        type="button"
        disabled={busy}
        onClick={handleGenerate}
        className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold disabled:opacity-60 cursor-pointer"
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <UserPlus className="h-4 w-4" aria-hidden="true" />
        )}
        <span>
          {busy
            ? 'Generating secure code...'
            : pendingInvitation
            ? 'View active invitation'
            : 'Generate pairing invitation'}
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigate('join-invite')}
        className="dooduo-btn-outline inline-flex min-h-[44px] w-full items-center justify-center px-4 text-xs font-bold cursor-pointer"
      >
        Already have a code or link from your partner? Join instead
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 7. Join Invitation Screen (Board 2 — Accept invitation)
// ---------------------------------------------------------------------------
export function JoinInvitationScreen({
  initialCodeOrLink,
  onPaired,
  onNavigate,
}: {
  initialCodeOrLink: string;
  onPaired: (connection: ConnectionRow, partner: PartnerSummary) => void;
  onNavigate: (screen: Phase2ScreenId) => void;
}) {
  const [input, setInput] = useState(initialCodeOrLink);
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPreview(null);

    const parsed = parsePairingInput(input);
    if (!parsed.valid) {
      setError(parsed.error ?? 'Enter a valid pairing code or invite link.');
      return;
    }

    setBusy(true);
    const res = await previewPairingInvitation(input);
    setBusy(false);

    if (!res.ok || !res.data) {
      setError(res.error ?? 'Invitation lookup failed.');
      return;
    }
    setPreview(res.data);
  };

  const handleAccept = async () => {
    setError(null);
    setBusy(true);
    const res = await acceptPairingInvitation(input);
    setBusy(false);

    if (!res.ok || !res.data) {
      setError(res.error ?? 'Could not accept invitation.');
      return;
    }
    onPaired(res.data.connection, res.data.partner);
  };

  const handleReject = async () => {
    setError(null);
    setBusy(true);
    const res = await rejectPairingInvitation(input);
    setBusy(false);

    if (!res.ok) {
      setError(res.error ?? 'Could not decline invitation.');
      return;
    }
    setPreview(null);
    setInput('');
    setNotice('Invitation declined cleanly.');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center text-center pt-1">
        <DooduoDuoBlobs className="h-14 w-auto" />
        <h2 className="mt-3 font-display text-2xl font-extrabold text-[var(--dooduo-ink)]">
          Join a Dooduo space
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
          Paste your partner’s 8-character pairing code or invitation link to verify before joining.
        </p>
      </div>

      {error && <StatusMessage tone="error" text={error} />}
      {notice && <StatusMessage tone="success" text={notice} />}

      <form onSubmit={handleLookup} className="space-y-3" noValidate>
        <div className="dooduo-card rounded-[22px] p-4">
          <label htmlFor="join-code-input" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
            Pairing code or link
          </label>
          <input
            id="join-code-input"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="ABCD-EF23 or https://.../?invite=..."
            className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 font-mono text-sm font-bold tracking-wider text-[var(--dooduo-ink)] placeholder:font-sans placeholder:font-normal placeholder:tracking-normal placeholder:text-[var(--dooduo-ink-muted)]/60"
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold disabled:opacity-60 cursor-pointer"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          <span>{busy ? 'Checking invitation...' : 'Verify invitation'}</span>
        </button>
      </form>

      {preview && (
        <div className="dooduo-card space-y-3.5 rounded-[26px] p-5 text-center">
          <div className="flex justify-center">
            <DooduoDuoBlobs className="h-12 w-auto" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-bold text-[var(--dooduo-lavender-ink)]">
              Verified pending invitation
            </p>
            <p className="font-display text-lg font-extrabold text-[var(--dooduo-ink)]">
              {preview.inviter_display_name} invited you to Dooduo
            </p>
            <p className="text-xs text-[var(--dooduo-ink-muted)]">
              Expires {new Date(preview.expires_at).toLocaleString()}
            </p>
          </div>
          <div className="space-y-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleAccept}
              className="dooduo-btn-primary inline-flex min-h-[44px] w-full items-center justify-center px-4 text-xs font-bold cursor-pointer"
            >
              Accept &amp; pair
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleReject}
              className="dooduo-btn-outline inline-flex min-h-[42px] w-full items-center justify-center px-4 text-xs font-bold cursor-pointer"
            >
              Decline
            </button>
          </div>
        </div>
      )}

      <div className="pt-1 text-center">
        <button
          type="button"
          onClick={() => onNavigate('create-invite')}
          className="inline-flex min-h-[38px] items-center justify-center text-xs font-bold text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-accent)] cursor-pointer"
        >
          Want to invite instead? Create a pairing code
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 8. Waiting for Partner Screen (Board 2 — Invite your person)
// ---------------------------------------------------------------------------
export function WaitingForPartnerScreen({
  pendingInvitation,
  onRefreshState,
  onRevoked,
  onNavigate,
}: {
  pendingInvitation: PendingInvitationSummary | null;
  onRefreshState: () => Promise<void>;
  onRevoked: () => void;
  onNavigate: (screen: Phase2ScreenId) => void;
}) {
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!pendingInvitation) {
    return (
      <div className="space-y-4">
        <div className="dooduo-card flex flex-col items-center rounded-[26px] p-6 text-center">
          <DooduoBlob tone="butter" wink className="h-14 w-14" />
          <h2 className="mt-3 font-display text-xl font-extrabold text-[var(--dooduo-ink)]">
            No pending invitation
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
            Generate a one-time pairing code from a connected Supabase session to wait for your
            partner here.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('create-invite')}
          className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center px-5 text-sm font-bold cursor-pointer"
        >
          Create invitation
        </button>
      </div>
    );
  }

  const share = buildShareableInviteLinks(pendingInvitation);

  const handleCopy = async (kind: 'code' | 'link', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied((prev) => (prev === kind ? null : prev)), 1800);
    } catch {
      setError('Clipboard access unavailable in this browser context.');
    }
  };

  const handleShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Join me on Dooduo',
          text: share.shareMessage,
          url: share.webLink,
        });
        return;
      } catch {
        // User canceled or share sheet unavailable; fall back to copying link
      }
    }
    await handleCopy('link', share.shareMessage);
  };

  const handleRevoke = async () => {
    setError(null);
    setBusy(true);
    const res = await revokePairingInvitation(pendingInvitation.id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not cancel invitation.');
      return;
    }
    onRevoked();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center text-center">
        <DooduoBlob tone="butter" wink className="h-14 w-14" />
        <h2 className="mt-2.5 font-display text-2xl font-extrabold text-[var(--dooduo-ink)]">
          Share your invitation
        </h2>
        <p className="mt-1 text-xs text-[var(--dooduo-ink-muted)]">
          Waiting for partner · Expires {new Date(pendingInvitation.expires_at).toLocaleString()}
        </p>
      </div>

      {error && <StatusMessage tone="error" text={error} />}

      {/* Dashed lavender code box matching Board 2 Invite your person */}
      <div className="rounded-[24px] border-2 border-dashed border-[#c7b8f5] bg-[var(--dooduo-surface)] p-5 text-center shadow-xs">
        <p className="text-[11px] font-bold text-[var(--dooduo-lavender-ink)]">
          One-time pairing code
        </p>
        <p className="mt-1.5 font-mono text-2xl font-extrabold tracking-widest tabular-nums text-[var(--dooduo-ink)]">
          {formatPairingCode(pendingInvitation.pairing_code)}
        </p>
        <p className="mt-2 truncate font-mono text-[11px] text-[var(--dooduo-ink-muted)]">
          {share.webLink}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => handleCopy('code', share.formattedCode)}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full bg-[var(--dooduo-lavender-soft)] px-3 text-xs font-bold text-[var(--dooduo-lavender-ink)] hover:opacity-90 cursor-pointer"
        >
          {copied === 'code' ? (
            <Check className="h-3.5 w-3.5 text-[var(--dooduo-mint-ink)]" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          <span>{copied === 'code' ? 'Copied' : 'Code'}</span>
        </button>

        <button
          type="button"
          onClick={() => handleCopy('link', share.webLink)}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full bg-[var(--dooduo-lavender-soft)] px-3 text-xs font-bold text-[var(--dooduo-lavender-ink)] hover:opacity-90 cursor-pointer"
        >
          {copied === 'link' ? (
            <Check className="h-3.5 w-3.5 text-[var(--dooduo-mint-ink)]" />
          ) : (
            <Link2 className="h-3.5 w-3.5" />
          )}
          <span>{copied === 'link' ? 'Copied' : 'Link'}</span>
        </button>
      </div>

      <button
        type="button"
        onClick={handleShare}
        className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 text-sm font-bold cursor-pointer"
      >
        <Share2 className="h-4 w-4" aria-hidden="true" />
        <span>Share</span>
      </button>

      <div className="flex gap-2.5 pt-1">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onRefreshState();
            setBusy(false);
          }}
          className="dooduo-btn-outline inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 px-3 text-xs font-bold cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Check status</span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={handleRevoke}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-bold text-[var(--dooduo-blush-ink)] hover:bg-[var(--dooduo-blush-soft)] cursor-pointer"
        >
          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Cancel</span>
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 9. Successful Pairing Screen (Board 2 — Connected)
// ---------------------------------------------------------------------------
export function SuccessfulPairingScreen({
  profile,
  partner,
  connection,
  onNavigate,
}: {
  profile: ProfileRow | null;
  partner: PartnerSummary | null;
  connection: ConnectionRow | null;
  onNavigate: (screen: Phase2ScreenId) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center rounded-[28px] bg-gradient-to-b from-[var(--dooduo-blush-soft)] to-[var(--dooduo-surface)] p-6 text-center shadow-xs">
        <DooduoDuoBlobs className="h-16 w-auto" />
        <p className="mt-3 text-xs font-bold text-[var(--dooduo-accent)]">
          Two-person connection active
        </p>
        <h2 className="mt-1 font-display text-2xl font-extrabold text-[var(--dooduo-ink)]">
          {partner
            ? `${profile?.display_name ?? 'You'} & ${partner.display_name}`
            : 'Paired space ready'}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
          {connection?.paired_at
            ? `Connected on ${new Date(connection.paired_at).toLocaleDateString()} · Timezone: ${connection.connection_timezone}`
            : 'Once two Supabase accounts complete pairing, both members land in their private shared space here.'}
        </p>
      </div>

      <button
        type="button"
        onClick={() => onNavigate('connection-settings')}
        className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold cursor-pointer"
      >
        <HeartHandshake className="h-4 w-4" aria-hidden="true" />
        <span>Open connection settings</span>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 10. Connection Settings & Safe Disconnect Screen (Board 9 — Settings & Disconnect)
// ---------------------------------------------------------------------------
export function ConnectionSettingsScreen({
  connection,
  partner,
  isAuthenticated,
  onSettingsUpdated,
  onDisconnected,
  onSignedOut,
  onNavigate,
}: {
  connection: ConnectionRow | null;
  partner: PartnerSummary | null;
  isAuthenticated: boolean;
  onSettingsUpdated: (updated: ConnectionRow) => void;
  onDisconnected: () => void;
  onSignedOut: () => void;
  onNavigate: (screen: Phase2ScreenId) => void;
}) {
  const [timezone, setTimezone] = useState(connection?.connection_timezone ?? 'UTC');
  const [anniversary, setAnniversary] = useState(connection?.anniversary_date ?? '');
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const tzOptions = TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES];

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setBusy(true);
    const res = await updateConnectionSettings({
      connectionTimezone: timezone,
      anniversaryDate: anniversary.trim() || null,
    });
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? 'Could not update connection settings.');
      return;
    }
    setSuccess('Shared connection settings updated.');
    onSettingsUpdated(res.data);
  };

  const handleDisconnect = async () => {
    setError(null);
    setBusy(true);
    const res = await disconnectActiveConnection();
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not disconnect.');
      return;
    }
    setConfirmDisconnect(false);
    onDisconnected();
  };

  const handleLogout = async () => {
    setError(null);
    setBusy(true);
    const res = await signOut();
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not sign out.');
      return;
    }
    onSignedOut();
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-xs font-semibold text-[var(--dooduo-ink-muted)]">
          {partner ? `Paired with ${partner.display_name}` : 'No active partner connection'}
        </p>
        <h2 className="font-display text-2xl font-extrabold text-[var(--dooduo-ink)]">
          Connection settings
        </h2>
      </div>

      {error && <StatusMessage tone="error" text={error} />}
      {success && <StatusMessage tone="success" text={success} />}

      <form onSubmit={handleSaveSettings} className="dooduo-card space-y-3 rounded-[24px] p-4" noValidate>
        <div>
          <label htmlFor="conn-tz" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
            Shared streak timezone
          </label>
          <select
            id="conn-tz"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-sm text-[var(--dooduo-ink)]"
          >
            {tzOptions.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="conn-anniversary" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
            Meaningful date (optional)
          </label>
          <input
            id="conn-anniversary"
            type="date"
            value={anniversary}
            onChange={(e) => setAnniversary(e.target.value)}
            className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-sm text-[var(--dooduo-ink)]"
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center px-5 text-sm font-bold disabled:opacity-60 cursor-pointer"
        >
          Save connection settings
        </button>
      </form>

      <div className="space-y-2.5 pt-1">
        {!confirmDisconnect ? (
          <button
            type="button"
            onClick={() => setConfirmDisconnect(true)}
            className="dooduo-btn-outline inline-flex min-h-[44px] w-full items-center justify-center gap-2 px-4 text-xs font-bold cursor-pointer"
          >
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            <span>Disconnect from partner</span>
          </button>
        ) : (
          <div className="dooduo-card flex flex-col items-center space-y-3 rounded-[26px] p-5 text-center">
            <DooduoBlob tone="neutral" className="h-14 w-14" />
            <div className="space-y-1">
              <p className="font-display text-base font-extrabold text-[var(--dooduo-ink)]">
                Disconnect from partner?
              </p>
              <p className="text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
                Disconnecting immediately revokes shared access for both members via RLS. Your profile
                and private sketches remain untouched.
              </p>
            </div>
            <div className="w-full space-y-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleDisconnect}
                className="dooduo-btn-primary inline-flex min-h-[44px] w-full items-center justify-center px-4 text-xs font-bold cursor-pointer"
              >
                Confirm disconnect
              </button>
              <button
                type="button"
                onClick={() => setConfirmDisconnect(false)}
                className="dooduo-btn-outline inline-flex min-h-[42px] w-full items-center justify-center px-4 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onNavigate('profile-setup')}
            className="inline-flex min-h-[42px] flex-1 items-center justify-center rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] px-3 text-xs font-bold text-[var(--dooduo-ink)] hover:bg-[var(--dooduo-surface-muted)] cursor-pointer"
          >
            Edit profile
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleLogout}
            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] px-3 text-xs font-bold text-[var(--dooduo-ink)] hover:bg-[var(--dooduo-surface-muted)] cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isAuthenticated ? 'Log out' : 'Log out (session)'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
