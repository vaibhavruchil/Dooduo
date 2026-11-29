import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MailCheck,
  RefreshCw,
  Smile,
  User,
} from 'lucide-react';
import {
  getCurrentSession,
  requestPasswordReset,
  resendVerificationEmail,
  signInWithEmail,
  signUpWithEmail,
  uploadProfileAvatar,
  upsertMyProfile,
} from '../../shared/lib/authService';
import {
  validateAvatarFile,
  validateBio,
  validateDisplayName,
  validateEmail,
  validatePassword,
} from '../../shared/lib/validation';
import type { ProfileRow } from '../../shared/types/database';
import { DooduoBlob, DooduoDuoBlobs } from '../DoodleMotifs';
import type { Phase2ScreenId } from './Phase2FlowController';

const COMMON_TIMEZONES = [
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

function FeedbackBanner({
  tone,
  message,
}: {
  tone: 'error' | 'success';
  message: string;
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-2xl px-3.5 py-2.5 text-center text-xs font-medium leading-relaxed ${
        tone === 'error'
          ? 'bg-[var(--dooduo-blush-soft)] text-[var(--dooduo-blush-ink)]'
          : 'bg-[var(--dooduo-mint-soft)] text-[var(--dooduo-mint-ink)]'
      }`}
    >
      {message}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1. Welcome Screen
// ---------------------------------------------------------------------------
export function WelcomeScreen({
  incomingInviteParam,
  onNavigate,
}: {
  incomingInviteParam: string | null;
  onNavigate: (screen: Phase2ScreenId) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center justify-center rounded-[28px] bg-gradient-to-b from-[var(--dooduo-blush-soft)] via-[var(--dooduo-lavender-soft)] to-[var(--dooduo-mint-soft)] px-6 py-8 text-center">
        <DooduoDuoBlobs className="h-16 w-auto" />
        <p className="mt-3 font-display text-2xl font-extrabold tracking-tight text-[var(--dooduo-ink)]">
          dooduo
        </p>
        <p className="mt-1 text-xs font-medium text-[var(--dooduo-ink-muted)]">
          Two people. One little world.
        </p>
      </div>

      <div className="space-y-1.5 text-center">
        <h2 className="font-display text-xl font-extrabold leading-snug text-[var(--dooduo-ink)]">
          A little space for two.
        </h2>
        <p className="text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
          Create your account, invite your one person with a single-use code, and start exchanging
          doodles and shared memories.
        </p>
      </div>

      {incomingInviteParam && (
        <div className="rounded-2xl bg-[var(--dooduo-lavender-soft)] px-3.5 py-2.5 text-center text-xs font-medium text-[var(--dooduo-lavender-ink)]">
          Invitation link detected. Sign up or log in to accept your partner’s invite.
        </div>
      )}

      <div className="space-y-2.5 pt-1">
        <button
          type="button"
          onClick={() => onNavigate('signup')}
          className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center px-5 py-2.5 text-sm font-bold cursor-pointer"
        >
          Create account
        </button>
        <button
          type="button"
          onClick={() => onNavigate('login')}
          className="dooduo-btn-outline inline-flex min-h-[46px] w-full items-center justify-center px-5 py-2.5 text-sm font-bold cursor-pointer"
        >
          Log in
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. Sign-Up Screen
// ---------------------------------------------------------------------------
export function SignUpScreen({
  onNavigate,
  onSignedUp,
}: {
  onNavigate: (screen: Phase2ScreenId) => void;
  onSignedUp: (email: string, needsVerification: boolean) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      setError(emailCheck.error ?? 'Invalid email.');
      return;
    }
    const passCheck = validatePassword(password);
    if (!passCheck.valid) {
      setError(passCheck.error ?? 'Invalid password.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    const res = await signUpWithEmail({ email, password });
    setSubmitting(false);

    if (!res.ok || !res.data) {
      setError(res.error ?? 'Sign up failed.');
      return;
    }

    onSignedUp(email.trim().toLowerCase(), res.data.needsEmailVerification);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => onNavigate('welcome')}
          aria-label="Back to welcome"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] text-[var(--dooduo-ink)] shadow-xs transition-colors hover:bg-[var(--dooduo-surface-muted)] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <div>
          <h2 className="font-display text-2xl font-extrabold text-[var(--dooduo-ink)]">
            Create your account
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
            Secured by Supabase Auth. Email verification is required before pairing.
          </p>
        </div>
      </div>

      {error && <FeedbackBanner tone="error" message={error} />}

      <div className="space-y-3">
        <div>
          <label htmlFor="signup-email" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
            Email address
          </label>
          <div className="relative">
            <Mail
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dooduo-ink-muted)]"
              aria-hidden="true"
            />
            <input
              id="signup-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] pl-10 pr-3.5 text-sm text-[var(--dooduo-ink)] placeholder:text-[var(--dooduo-ink-muted)]/60"
            />
          </div>
        </div>

        <div>
          <label htmlFor="signup-password" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
            Password
          </label>
          <div className="relative">
            <Lock
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dooduo-ink-muted)]"
              aria-hidden="true"
            />
            <input
              id="signup-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 10 characters with a number"
              className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] pl-10 pr-3.5 text-sm text-[var(--dooduo-ink)] placeholder:text-[var(--dooduo-ink-muted)]/60"
            />
          </div>
        </div>

        <div>
          <label htmlFor="signup-confirm" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
            Confirm password
          </label>
          <div className="relative">
            <Lock
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dooduo-ink-muted)]"
              aria-hidden="true"
            />
            <input
              id="signup-confirm"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] pl-10 pr-3.5 text-sm text-[var(--dooduo-ink)] placeholder:text-[var(--dooduo-ink-muted)]/60"
            />
          </div>
        </div>
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold disabled:opacity-60 cursor-pointer"
      >
        {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        <span>{submitting ? 'Creating account...' : 'Continue'}</span>
      </button>

      <p className="text-center text-xs text-[var(--dooduo-ink-muted)]">
        Already have an account?{' '}
        <button
          type="button"
          onClick={() => onNavigate('login')}
          className="font-bold text-[var(--dooduo-accent)] hover:underline cursor-pointer"
        >
          Log in
        </button>
      </p>
    </form>
  );
}

// ---------------------------------------------------------------------------
// 3. Login & Password Reset Screen
// ---------------------------------------------------------------------------
export function LoginScreen({
  onNavigate,
  onLoggedIn,
}: {
  onNavigate: (screen: Phase2ScreenId) => void;
  onLoggedIn: () => Promise<void>;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetMode, setResetMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      setError(emailCheck.error ?? 'Invalid email.');
      return;
    }

    if (resetMode) {
      setSubmitting(true);
      const res = await requestPasswordReset(email);
      setSubmitting(false);
      if (!res.ok) {
        setError(res.error ?? 'Could not send reset email.');
        return;
      }
      setSuccess('If an account exists for that email, a password reset link has been sent.');
      return;
    }

    if (!password) {
      setError('Enter your password.');
      return;
    }

    setSubmitting(true);
    const res = await signInWithEmail({ email, password });
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error ?? 'Login failed.');
      return;
    }

    await onLoggedIn();
  };

  return (
    <form onSubmit={handleLogin} className="space-y-4" noValidate>
      <div>
        <button
          type="button"
          onClick={() => onNavigate('welcome')}
          aria-label="Back to welcome"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] text-[var(--dooduo-ink)] shadow-xs transition-colors hover:bg-[var(--dooduo-surface-muted)] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="mt-2 flex flex-col items-center text-center">
          {resetMode ? (
            <DooduoBlob tone="mint" className="h-14 w-14" />
          ) : (
            <DooduoDuoBlobs className="h-12 w-auto" />
          )}
          <h2 className="mt-3 font-display text-2xl font-extrabold text-[var(--dooduo-ink)]">
            {resetMode ? 'Reset your password' : 'Welcome back'}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
            {resetMode
              ? 'We will send a secure Supabase password recovery link to your email.'
              : 'Sign in to resume your private two-person space.'}
          </p>
        </div>
      </div>

      {error && <FeedbackBanner tone="error" message={error} />}
      {success && <FeedbackBanner tone="success" message={success} />}

      <div className="space-y-3">
        <div>
          <label htmlFor="login-email" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
            Email address
          </label>
          <div className="relative">
            <Mail
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dooduo-ink-muted)]"
              aria-hidden="true"
            />
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] pl-10 pr-3.5 text-sm text-[var(--dooduo-ink)] placeholder:text-[var(--dooduo-ink-muted)]/60"
            />
          </div>
        </div>

        {!resetMode && (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="login-password" className="text-xs font-bold text-[var(--dooduo-ink)]">
                Password
              </label>
              <button
                type="button"
                onClick={() => {
                  setResetMode(true);
                  setError(null);
                  setSuccess(null);
                }}
                className="text-xs font-bold text-[var(--dooduo-accent)] hover:underline cursor-pointer"
              >
                Forgot password?
              </button>
            </div>
            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dooduo-ink-muted)]"
                aria-hidden="true"
              />
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] pl-10 pr-3.5 text-sm text-[var(--dooduo-ink)] placeholder:text-[var(--dooduo-ink-muted)]/60"
              />
            </div>
          </div>
        )}
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold disabled:opacity-60 cursor-pointer"
      >
        {submitting ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : resetMode ? (
          <KeyRound className="h-4 w-4" aria-hidden="true" />
        ) : null}
        <span>
          {submitting
            ? resetMode
              ? 'Sending link...'
              : 'Signing in...'
            : resetMode
            ? 'Send reset link'
            : 'Log in'}
        </span>
      </button>

      {resetMode ? (
        <button
          type="button"
          onClick={() => {
            setResetMode(false);
            setError(null);
            setSuccess(null);
          }}
          className="inline-flex min-h-[40px] w-full items-center justify-center text-xs font-bold text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)] cursor-pointer"
        >
          Return to login
        </button>
      ) : (
        <p className="text-center text-xs text-[var(--dooduo-ink-muted)]">
          New to Dooduo?{' '}
          <button
            type="button"
            onClick={() => onNavigate('signup')}
            className="font-bold text-[var(--dooduo-accent)] hover:underline cursor-pointer"
          >
            Create an account
          </button>
        </p>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// 4. Email Verification Screen
// ---------------------------------------------------------------------------
export function EmailVerificationScreen({
  pendingEmail,
  onNavigate,
  onVerifiedSession,
}: {
  pendingEmail: string;
  onNavigate: (screen: Phase2ScreenId) => void;
  onVerifiedSession: () => Promise<void>;
}) {
  const [emailInput, setEmailInput] = useState(pendingEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleResend = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    const res = await resendVerificationEmail(emailInput);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not resend verification email.');
      return;
    }
    setNotice('Verification email sent. Check your inbox and spam folder.');
  };

  const handleCheckStatus = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    const res = await getCurrentSession();
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? 'Unable to check verification status.');
      return;
    }
    if (!res.data) {
      setError('Email is not verified yet. Open the confirmation link in your inbox, then log in.');
      return;
    }
    await onVerifiedSession();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center rounded-[26px] bg-[var(--dooduo-lavender-soft)] p-5 text-center">
        <div className="relative mb-2">
          <DooduoBlob tone="lavender" wink className="h-14 w-14" />
          <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--dooduo-surface)] text-[var(--dooduo-accent)] shadow-xs">
            <MailCheck className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </div>
        <h2 className="font-display text-xl font-extrabold text-[var(--dooduo-ink)]">
          Verify your email
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
          Open the confirmation link sent by Supabase Auth to activate your account before setting up
          your profile and pairing.
        </p>
      </div>

      {error && <FeedbackBanner tone="error" message={error} />}
      {notice && <FeedbackBanner tone="success" message={notice} />}

      <div>
        <label htmlFor="verify-email-input" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
          Account email
        </label>
        <div className="relative">
          <Mail
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dooduo-ink-muted)]"
            aria-hidden="true"
          />
          <input
            id="verify-email-input"
            type="email"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            placeholder="you@example.com"
            className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] pl-10 pr-3.5 text-sm text-[var(--dooduo-ink)]"
          />
        </div>
      </div>

      <div className="space-y-2.5">
        <button
          type="button"
          disabled={busy}
          onClick={handleCheckStatus}
          className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Check verification status</span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={handleResend}
          className="dooduo-btn-outline inline-flex min-h-[44px] w-full items-center justify-center px-5 py-2.5 text-sm font-bold disabled:opacity-60 cursor-pointer"
        >
          Resend verification email
        </button>
      </div>

      <button
        type="button"
        onClick={() => onNavigate('login')}
        className="inline-flex min-h-[36px] w-full items-center justify-center text-xs font-bold text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)] cursor-pointer"
      >
        Back to login
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. Profile Setup & Edit Screen (with private avatar upload)
// ---------------------------------------------------------------------------
export function ProfileSetupScreen({
  existingProfile,
  avatarSignedUrl,
  onProfileSaved,
  onNavigate,
}: {
  existingProfile: ProfileRow | null;
  avatarSignedUrl: string | null;
  onProfileSaved: (profile: ProfileRow, signedAvatarUrl: string | null) => void;
  onNavigate: (screen: Phase2ScreenId) => void;
}) {
  const detectedTz =
    typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';
  const [displayName, setDisplayName] = useState(existingProfile?.display_name ?? '');
  const [bio, setBio] = useState(existingProfile?.bio ?? '');
  const [timezone, setTimezone] = useState(existingProfile?.timezone ?? detectedTz ?? 'UTC');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(avatarSignedUrl);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const check = validateAvatarFile({ type: file.type, size: file.size });
    if (!check.valid) {
      setError(check.error ?? 'Unsupported image file.');
      return;
    }
    setSelectedFile(file);
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const nameCheck = validateDisplayName(displayName);
    if (!nameCheck.valid) {
      setError(nameCheck.error ?? 'Invalid display name.');
      return;
    }
    const bioCheck = validateBio(bio);
    if (!bioCheck.valid) {
      setError(bioCheck.error ?? 'Bio too long.');
      return;
    }

    setSaving(true);
    let avatarPath: string | null | undefined = existingProfile?.avatar_storage_path;
    let nextSignedUrl = avatarSignedUrl;

    if (selectedFile) {
      const uploadRes = await uploadProfileAvatar(selectedFile);
      if (!uploadRes.ok || !uploadRes.data) {
        setSaving(false);
        setError(uploadRes.error ?? 'Avatar upload failed.');
        return;
      }
      avatarPath = uploadRes.data.storagePath;
      nextSignedUrl = uploadRes.data.signedUrl;
    }

    const res = await upsertMyProfile({
      displayName,
      bio,
      timezone,
      avatarStoragePath: avatarPath,
    });
    setSaving(false);

    if (!res.ok || !res.data) {
      setError(res.error ?? 'Could not save profile.');
      return;
    }

    setSuccess('Profile saved securely.');
    onProfileSaved(res.data, nextSignedUrl);
  };

  const tzOptions = COMMON_TIMEZONES.includes(timezone)
    ? COMMON_TIMEZONES
    : [timezone, ...COMMON_TIMEZONES];

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div className="space-y-1 text-center">
        <p className="text-[11px] font-semibold text-[var(--dooduo-ink-muted)]">
          Step 1 of 2 · Private profile
        </p>
        <h2 className="font-display text-2xl font-extrabold text-[var(--dooduo-ink)]">
          {existingProfile ? 'Edit your profile' : 'Set up profile'}
        </h2>
      </div>

      {error && <FeedbackBanner tone="error" message={error} />}
      {success && <FeedbackBanner tone="success" message={success} />}

      {/* Centered Avatar Uploader matching Board 1 Profile setup */}
      <div className="flex flex-col items-center gap-2.5">
        <div className="relative">
          <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border-2 border-[var(--dooduo-ink)] bg-[var(--dooduo-blush-soft)] shadow-xs">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Profile avatar preview"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            ) : (
              <DooduoBlob tone="blush" className="h-16 w-16" />
            )}
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label={previewUrl ? 'Change photo' : 'Upload photo'}
            className="absolute -bottom-0.5 -right-0.5 inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] text-[var(--dooduo-ink)] shadow-sm hover:bg-[var(--dooduo-surface-muted)] cursor-pointer"
          >
            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <input
          ref={fileInputRef}
          id="profile-avatar-upload"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={handleFileChange}
          className="sr-only"
        />

        <div className="flex items-center gap-2">
          <DooduoBlob tone="blush" className="h-7 w-7" />
          <DooduoBlob tone="lavender" wink className="h-7 w-7" />
          <DooduoBlob tone="mint" className="h-7 w-7" />
          <DooduoBlob tone="butter" className="h-7 w-7" />
          <DooduoBlob tone="sky" className="h-7 w-7" />
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="text-xs font-bold text-[var(--dooduo-accent)] hover:underline cursor-pointer"
        >
          {previewUrl ? 'Change photo' : 'Upload a photo'}
        </button>
        <p className="text-[11px] text-[var(--dooduo-ink-muted)]">
          PNG, JPEG, or WebP · max 5 MB · stored in private bucket
        </p>
      </div>

      <div className="space-y-3">
        <div>
          <label htmlFor="profile-name" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
            Display name
          </label>
          <div className="relative">
            <User
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dooduo-ink-muted)]"
              aria-hidden="true"
            />
            <input
              id="profile-name"
              type="text"
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="How your partner sees you"
              className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] pl-10 pr-3.5 text-sm text-[var(--dooduo-ink)]"
            />
          </div>
        </div>

        <div>
          <label htmlFor="profile-bio" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
            Short note (optional)
          </label>
          <div className="relative">
            <Smile
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dooduo-ink-muted)]"
              aria-hidden="true"
            />
            <input
              id="profile-bio"
              type="text"
              maxLength={160}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="A little greeting or status"
              className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] pl-10 pr-3.5 text-sm text-[var(--dooduo-ink)]"
            />
          </div>
        </div>

        <div>
          <label htmlFor="profile-tz" className="mb-1.5 block text-xs font-bold text-[var(--dooduo-ink)]">
            Timezone
          </label>
          <select
            id="profile-tz"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="min-h-[44px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] px-3.5 text-sm text-[var(--dooduo-ink)]"
          >
            {tzOptions.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex gap-2.5 pt-1">
        <button
          type="submit"
          disabled={saving}
          className="dooduo-btn-primary inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold disabled:opacity-60 cursor-pointer"
        >
          {saving ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{saving ? 'Saving...' : 'Save profile'}</span>
        </button>
        {existingProfile && (
          <button
            type="button"
            onClick={() => onNavigate('create-invite')}
            className="dooduo-btn-outline inline-flex min-h-[46px] items-center justify-center px-4 text-sm font-bold cursor-pointer"
          >
            Pairing
          </button>
        )}
      </div>
    </form>
  );
}
