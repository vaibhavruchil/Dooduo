import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';
import { readBrowserPublicEnv, type PublicEnvConfig } from './env';

export interface SupabaseClientBundle {
  client: SupabaseClient<Database> | null;
  env: PublicEnvConfig;
  statusMessage: string;
}

let cachedBundle: SupabaseClientBundle | null = null;

export function getSupabaseBundle(): SupabaseClientBundle {
  if (cachedBundle) {
    return cachedBundle;
  }

  const env = readBrowserPublicEnv();

  if (!env.isConfigured || !env.supabaseUrl || !env.supabaseAnonKey) {
    cachedBundle = {
      client: null,
      env,
      statusMessage:
        env.validationIssues.length > 0
          ? env.validationIssues[0]!
          : `Pending configuration: set ${env.missingKeys.join(', ')} in .env.local to connect a live Supabase project.`,
    };
    return cachedBundle;
  }

  const client = createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });

  cachedBundle = {
    client,
    env,
    statusMessage: 'Supabase client initialized for configured project.',
  };
  return cachedBundle;
}
