export interface PublicEnvConfig {
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  appEnv: 'development' | 'staging' | 'production';
  isConfigured: boolean;
  missingKeys: string[];
  validationIssues: string[];
}

function isPlaceholderValue(value: string | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return (
    trimmed.includes('YOUR_PROJECT_REF') ||
    trimmed.includes('YOUR_SUPABASE_ANON_KEY') ||
    trimmed.startsWith('MY_')
  );
}

export function validatePublicEnv(raw: {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  appEnv?: string;
}): PublicEnvConfig {
  const missingKeys: string[] = [];
  const validationIssues: string[] = [];

  const cleanUrl = isPlaceholderValue(raw.supabaseUrl) ? null : raw.supabaseUrl!.trim();
  const cleanKey = isPlaceholderValue(raw.supabaseAnonKey) ? null : raw.supabaseAnonKey!.trim();

  if (!cleanUrl) {
    missingKeys.push('VITE_SUPABASE_URL');
  } else {
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
        validationIssues.push('Supabase URL must use HTTPS outside localhost.');
      }
    } catch {
      validationIssues.push('Supabase URL is not a valid URL.');
    }
  }

  if (!cleanKey) {
    missingKeys.push('VITE_SUPABASE_ANON_KEY');
  } else if (cleanKey.includes('service_role')) {
    validationIssues.push('Service-role keys must never be placed in public client variables.');
  }

  const normalizedEnv =
    raw.appEnv === 'production' || raw.appEnv === 'staging' ? raw.appEnv : 'development';

  return {
    supabaseUrl: cleanUrl,
    supabaseAnonKey: cleanKey,
    appEnv: normalizedEnv,
    isConfigured: Boolean(cleanUrl && cleanKey && validationIssues.length === 0),
    missingKeys,
    validationIssues,
  };
}

export function readBrowserPublicEnv(): PublicEnvConfig {
  const metaEnv: Record<string, unknown> =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as Record<string, unknown>)
      : {};
  return validatePublicEnv({
    supabaseUrl: typeof metaEnv.VITE_SUPABASE_URL === 'string' ? metaEnv.VITE_SUPABASE_URL : undefined,
    supabaseAnonKey:
      typeof metaEnv.VITE_SUPABASE_ANON_KEY === 'string' ? metaEnv.VITE_SUPABASE_ANON_KEY : undefined,
    appEnv: typeof metaEnv.VITE_APP_ENV === 'string' ? metaEnv.VITE_APP_ENV : 'development',
  });
}
