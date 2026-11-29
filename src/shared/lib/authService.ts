import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import type { ProfileRow } from '../types/database';
import { getSupabaseBundle } from './supabase';
import {
  validateAvatarFile,
  validateBio,
  validateDisplayName,
  validateEmail,
  validatePassword,
} from './validation';

export interface ServiceResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: 'SUPABASE_NOT_CONFIGURED' | 'VALIDATION_ERROR' | 'AUTH_ERROR' | 'STORAGE_ERROR';
}

function unconfiguredError<T>(): ServiceResult<T> {
  const { statusMessage } = getSupabaseBundle();
  return {
    ok: false,
    code: 'SUPABASE_NOT_CONFIGURED',
    error: `${statusMessage} Real authentication requires a connected Supabase project.`,
  };
}

function getEmailRedirectUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  return `${window.location.origin}/`;
}

export async function getCurrentSession(): Promise<ServiceResult<Session | null>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const { data, error } = await client.auth.getSession();
  if (error) {
    return { ok: false, code: 'AUTH_ERROR', error: error.message };
  }
  return { ok: true, data: data.session };
}

export function subscribeToAuthChanges(
  handler: (event: AuthChangeEvent, session: Session | null) => void
): () => void {
  const { client } = getSupabaseBundle();
  if (!client) return () => {};

  const {
    data: { subscription },
  } = client.auth.onAuthStateChange(handler);
  return () => subscription.unsubscribe();
}

export async function signUpWithEmail(params: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<ServiceResult<{ user: User | null; needsEmailVerification: boolean }>> {
  const emailCheck = validateEmail(params.email);
  if (!emailCheck.valid) {
    return { ok: false, code: 'VALIDATION_ERROR', error: emailCheck.error };
  }
  const passCheck = validatePassword(params.password);
  if (!passCheck.valid) {
    return { ok: false, code: 'VALIDATION_ERROR', error: passCheck.error };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const { data, error } = await client.auth.signUp({
    email: params.email.trim().toLowerCase(),
    password: params.password,
    options: {
      emailRedirectTo: getEmailRedirectUrl(),
      data: params.displayName?.trim()
        ? { display_name: params.displayName.trim() }
        : undefined,
    },
  });

  if (error) {
    return { ok: false, code: 'AUTH_ERROR', error: error.message };
  }

  const needsEmailVerification = !data.session;
  return {
    ok: true,
    data: {
      user: data.user,
      needsEmailVerification,
    },
  };
}

export async function signInWithEmail(params: {
  email: string;
  password: string;
}): Promise<ServiceResult<{ session: Session; user: User }>> {
  const emailCheck = validateEmail(params.email);
  if (!emailCheck.valid) {
    return { ok: false, code: 'VALIDATION_ERROR', error: emailCheck.error };
  }
  if (!params.password) {
    return { ok: false, code: 'VALIDATION_ERROR', error: 'Enter your password.' };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const { data, error } = await client.auth.signInWithPassword({
    email: params.email.trim().toLowerCase(),
    password: params.password,
  });

  if (error || !data.session || !data.user) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Unable to sign in. Check your credentials.',
    };
  }

  return { ok: true, data: { session: data.session, user: data.user } };
}

export async function signOut(): Promise<ServiceResult<null>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const { error } = await client.auth.signOut();
  if (error) {
    return { ok: false, code: 'AUTH_ERROR', error: error.message };
  }
  return { ok: true, data: null };
}

export async function requestPasswordReset(email: string): Promise<ServiceResult<null>> {
  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) {
    return { ok: false, code: 'VALIDATION_ERROR', error: emailCheck.error };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const { error } = await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
    redirectTo: getEmailRedirectUrl(),
  });

  if (error) {
    return { ok: false, code: 'AUTH_ERROR', error: error.message };
  }
  return { ok: true, data: null };
}

export async function resendVerificationEmail(email: string): Promise<ServiceResult<null>> {
  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) {
    return { ok: false, code: 'VALIDATION_ERROR', error: emailCheck.error };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const { error } = await client.auth.resend({
    type: 'signup',
    email: email.trim().toLowerCase(),
    options: {
      emailRedirectTo: getEmailRedirectUrl(),
    },
  });

  if (error) {
    return { ok: false, code: 'AUTH_ERROR', error: error.message };
  }
  return { ok: true, data: null };
}

export async function upsertMyProfile(params: {
  displayName: string;
  bio: string;
  timezone: string;
  avatarStoragePath?: string | null;
}): Promise<ServiceResult<ProfileRow>> {
  const nameCheck = validateDisplayName(params.displayName);
  if (!nameCheck.valid) {
    return { ok: false, code: 'VALIDATION_ERROR', error: nameCheck.error };
  }
  const bioCheck = validateBio(params.bio);
  if (!bioCheck.valid) {
    return { ok: false, code: 'VALIDATION_ERROR', error: bioCheck.error };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const {
    data: { user },
    error: userError,
  } = await client.auth.getUser();
  if (userError || !user) {
    return { ok: false, code: 'AUTH_ERROR', error: 'Sign in again to save your profile.' };
  }

  const payload = {
    id: user.id,
    display_name: params.displayName.trim(),
    bio: params.bio.trim() || null,
    timezone: params.timezone.trim() || 'UTC',
    ...(params.avatarStoragePath !== undefined
      ? { avatar_storage_path: params.avatarStoragePath }
      : {}),
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from('profiles') as any)
    .upsert(payload, { onConflict: 'id' })
    .select('*')
    .single();

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not save profile.',
    };
  }

  return { ok: true, data: data as ProfileRow };
}

export async function uploadProfileAvatar(file: File): Promise<ServiceResult<{ storagePath: string; signedUrl: string | null }>> {
  const fileCheck = validateAvatarFile({ type: file.type, size: file.size });
  if (!fileCheck.valid) {
    return { ok: false, code: 'VALIDATION_ERROR', error: fileCheck.error };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const {
    data: { user },
    error: userError,
  } = await client.auth.getUser();
  if (userError || !user) {
    return { ok: false, code: 'AUTH_ERROR', error: 'Sign in before uploading an avatar.' };
  }

  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const storagePath = `${user.id}/avatar.${ext}`;

  const { error: uploadError } = await client.storage
    .from('avatars')
    .upload(storagePath, file, {
      contentType: file.type,
      upsert: true,
      cacheControl: '3600',
    });

  if (uploadError) {
    return { ok: false, code: 'STORAGE_ERROR', error: uploadError.message };
  }

  const { data: signed } = await client.storage
    .from('avatars')
    .createSignedUrl(storagePath, 3600);

  return {
    ok: true,
    data: {
      storagePath,
      signedUrl: signed?.signedUrl ?? null,
    },
  };
}

export async function getSignedAvatarUrl(storagePath: string | null): Promise<string | null> {
  if (!storagePath) return null;
  const { client } = getSupabaseBundle();
  if (!client) return null;

  const { data, error } = await client.storage
    .from('avatars')
    .createSignedUrl(storagePath, 3600);

  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
