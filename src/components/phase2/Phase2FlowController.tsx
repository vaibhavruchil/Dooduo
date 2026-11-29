import React, { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type {
  ConnectionRow,
  ConnectionStateSnapshot,
  PartnerSummary,
  PendingInvitationSummary,
  ProfileRow,
} from '../../shared/types/database';
import {
  getCurrentSession,
  getSignedAvatarUrl,
  subscribeToAuthChanges,
} from '../../shared/lib/authService';
import { fetchConnectionState } from '../../shared/lib/pairingService';
import { getSupabaseBundle } from '../../shared/lib/supabase';
import {
  EmailVerificationScreen,
  LoginScreen,
  ProfileSetupScreen,
  SignUpScreen,
  WelcomeScreen,
} from './AuthScreens';
import {
  ConnectionSettingsScreen,
  CreateInvitationScreen,
  JoinInvitationScreen,
  SuccessfulPairingScreen,
  WaitingForPartnerScreen,
} from './PairingScreens';

export type Phase2ScreenId =
  | 'welcome'
  | 'signup'
  | 'login'
  | 'verify-email'
  | 'profile-setup'
  | 'create-invite'
  | 'join-invite'
  | 'waiting'
  | 'paired-success'
  | 'connection-settings';

export const PHASE2_SCREEN_LIST: ReadonlyArray<{ id: Phase2ScreenId; label: string }> = [
  { id: 'welcome', label: '1. Welcome' },
  { id: 'signup', label: '2. Sign Up' },
  { id: 'login', label: '3. Login' },
  { id: 'verify-email', label: '4. Verify Email' },
  { id: 'profile-setup', label: '5. Profile' },
  { id: 'create-invite', label: '6. Create Invite' },
  { id: 'join-invite', label: '7. Join Invite' },
  { id: 'waiting', label: '8. Waiting' },
  { id: 'paired-success', label: '9. Paired' },
  { id: 'connection-settings', label: '10. Settings' },
];

function readIncomingInviteFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  return params.get('invite') ?? params.get('code');
}

export function Phase2FlowController({
  forcedScreen,
  onSelectScreen,
}: {
  forcedScreen: Phase2ScreenId;
  onSelectScreen: (screen: Phase2ScreenId) => void;
}) {
  const supabaseBundle = getSupabaseBundle();
  const [session, setSession] = useState<Session | null>(null);
  const [stateSnapshot, setStateSnapshot] = useState<ConnectionStateSnapshot | null>(null);
  const [avatarSignedUrl, setAvatarSignedUrl] = useState<string | null>(null);
  const [pendingEmail, setPendingEmail] = useState<string>('');
  const [incomingInvite] = useState<string | null>(readIncomingInviteFromUrl);

  const hydrateFromBackend = useCallback(async () => {
    const res = await fetchConnectionState();
    if (!res.ok || !res.data) return;
    setStateSnapshot(res.data);

    if (res.data.profile?.avatar_storage_path) {
      const url = await getSignedAvatarUrl(res.data.profile.avatar_storage_path);
      setAvatarSignedUrl(url);
    }

    if (!res.data.profile) {
      onSelectScreen('profile-setup');
    } else if (res.data.connection?.status === 'active') {
      onSelectScreen('connection-settings');
    } else if (res.data.pending_invitation) {
      onSelectScreen('waiting');
    } else if (incomingInvite) {
      onSelectScreen('join-invite');
    } else {
      onSelectScreen('create-invite');
    }
  }, [incomingInvite, onSelectScreen]);

  useEffect(() => {
    if (!supabaseBundle.env.isConfigured) return;

    let mounted = true;
    getCurrentSession().then(async (res) => {
      if (!mounted) return;
      if (res.ok && res.data) {
        setSession(res.data);
        await hydrateFromBackend();
      }
    });

    const unsub = subscribeToAuthChanges(async (_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (nextSession) {
        await hydrateFromBackend();
      } else {
        setStateSnapshot(null);
        setAvatarSignedUrl(null);
      }
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, [hydrateFromBackend, supabaseBundle.env.isConfigured]);

  const handleProfileSaved = (profile: ProfileRow, nextAvatarUrl: string | null) => {
    setAvatarSignedUrl(nextAvatarUrl);
    setStateSnapshot((prev) => ({
      profile,
      connection: prev?.connection ?? null,
      partner: prev?.partner ?? null,
      pending_invitation: prev?.pending_invitation ?? null,
    }));
    if (incomingInvite) {
      onSelectScreen('join-invite');
    } else {
      onSelectScreen('create-invite');
    }
  };

  const handleInviteCreated = (invite: PendingInvitationSummary) => {
    setStateSnapshot((prev) => ({
      profile: prev?.profile ?? null,
      connection: prev?.connection ?? null,
      partner: prev?.partner ?? null,
      pending_invitation: invite,
    }));
    onSelectScreen('waiting');
  };

  const handlePaired = (connection: ConnectionRow, partner: PartnerSummary) => {
    setStateSnapshot((prev) => ({
      profile: prev?.profile ?? null,
      connection,
      partner,
      pending_invitation: null,
    }));
    onSelectScreen('paired-success');
  };

  return (
    <div className="space-y-4">
      {/* Compact Screen Selector for inspecting all 10 Phase 2 screens */}
      <div className="dooduo-card space-y-1.5 rounded-[20px] p-3">
        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--dooduo-ink-muted)]">
          <label htmlFor="phase2-screen-select" className="font-semibold text-[var(--dooduo-ink)]">
            Phase 2 Auth &amp; Pairing Screen
          </label>
          <span className="rounded-full bg-[var(--dooduo-surface-muted)] px-2.5 py-0.5 text-[10px] font-semibold">
            {supabaseBundle.env.isConfigured
              ? session
                ? 'Live Supabase session'
                : 'Live Supabase ready'
              : 'Supabase env pending'}
          </span>
        </div>
        <select
          id="phase2-screen-select"
          value={forcedScreen}
          onChange={(e) => onSelectScreen(e.target.value as Phase2ScreenId)}
          className="min-h-[40px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3 text-xs font-bold text-[var(--dooduo-ink)] cursor-pointer"
        >
          {PHASE2_SCREEN_LIST.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      {/* Render the selected Phase 2 screen */}
      {forcedScreen === 'welcome' && (
        <WelcomeScreen incomingInviteParam={incomingInvite} onNavigate={onSelectScreen} />
      )}
      {forcedScreen === 'signup' && (
        <SignUpScreen
          onNavigate={onSelectScreen}
          onSignedUp={(email, needsVerification) => {
            setPendingEmail(email);
            onSelectScreen(needsVerification ? 'verify-email' : 'profile-setup');
          }}
        />
      )}
      {forcedScreen === 'login' && (
        <LoginScreen onNavigate={onSelectScreen} onLoggedIn={hydrateFromBackend} />
      )}
      {forcedScreen === 'verify-email' && (
        <EmailVerificationScreen
          pendingEmail={pendingEmail}
          onNavigate={onSelectScreen}
          onVerifiedSession={hydrateFromBackend}
        />
      )}
      {forcedScreen === 'profile-setup' && (
        <ProfileSetupScreen
          existingProfile={stateSnapshot?.profile ?? null}
          avatarSignedUrl={avatarSignedUrl}
          onProfileSaved={handleProfileSaved}
          onNavigate={onSelectScreen}
        />
      )}
      {forcedScreen === 'create-invite' && (
        <CreateInvitationScreen
          pendingInvitation={stateSnapshot?.pending_invitation ?? null}
          onCreated={handleInviteCreated}
          onNavigate={onSelectScreen}
        />
      )}
      {forcedScreen === 'join-invite' && (
        <JoinInvitationScreen
          initialCodeOrLink={incomingInvite ?? ''}
          onPaired={handlePaired}
          onNavigate={onSelectScreen}
        />
      )}
      {forcedScreen === 'waiting' && (
        <WaitingForPartnerScreen
          pendingInvitation={stateSnapshot?.pending_invitation ?? null}
          onRefreshState={hydrateFromBackend}
          onRevoked={() => {
            setStateSnapshot((prev) =>
              prev ? { ...prev, pending_invitation: null, connection: null } : null
            );
            onSelectScreen('create-invite');
          }}
          onNavigate={onSelectScreen}
        />
      )}
      {forcedScreen === 'paired-success' && (
        <SuccessfulPairingScreen
          profile={stateSnapshot?.profile ?? null}
          partner={stateSnapshot?.partner ?? null}
          connection={stateSnapshot?.connection ?? null}
          onNavigate={onSelectScreen}
        />
      )}
      {forcedScreen === 'connection-settings' && (
        <ConnectionSettingsScreen
          connection={stateSnapshot?.connection ?? null}
          partner={stateSnapshot?.partner ?? null}
          isAuthenticated={Boolean(session)}
          onSettingsUpdated={(updated) =>
            setStateSnapshot((prev) => (prev ? { ...prev, connection: updated } : null))
          }
          onDisconnected={() => {
            setStateSnapshot((prev) =>
              prev ? { ...prev, connection: null, partner: null, pending_invitation: null } : null
            );
            onSelectScreen('create-invite');
          }}
          onSignedOut={() => {
            setSession(null);
            setStateSnapshot(null);
            setAvatarSignedUrl(null);
            onSelectScreen('welcome');
          }}
          onNavigate={onSelectScreen}
        />
      )}
    </div>
  );
}
