import React, { createContext, useContext, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { ConnectionStateSnapshot } from '../../../src/shared/types/database';
import { mobileSupabase } from '../lib/supabase';
import { clearNativeWidgets, syncLatestWidgetFromBackend } from '../lib/widgetSync';
import { clearMemoriesLocalCaches } from '../lib/memoriesService';

interface MobileAuthContextValue {
  session: Session | null;
  connectionState: ConnectionStateSnapshot | null;
  loading: boolean;
  error: string | null;
  refreshConnectionState: () => Promise<void>;
}

const MobileAuthContext = createContext<MobileAuthContextValue>({
  session: null,
  connectionState: null,
  loading: true,
  error: null,
  refreshConnectionState: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionStateSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshConnectionState = async (overrideUserId?: string) => {
    if (!mobileSupabase) {
      setError('Supabase environment variables are not configured in mobile/.env.');
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error: rpcError } = await (mobileSupabase.rpc as any)('get_my_connection_state');
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setError(null);
    const snapshot = data as ConnectionStateSnapshot;
    setConnectionState(snapshot);

    const activeUserId = overrideUserId ?? snapshot?.profile?.id;
    if (!snapshot?.connection || snapshot.connection.status !== 'active') {
      await Promise.all([clearNativeWidgets('disconnected'), clearMemoriesLocalCaches()]);
    } else if (activeUserId) {
      void syncLatestWidgetFromBackend(activeUserId);
    }
  };

  useEffect(() => {
    if (!mobileSupabase) {
      setLoading(false);
      setError('Supabase environment variables are not configured in mobile/.env.');
      return;
    }

    let mounted = true;
    mobileSupabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      if (data.session) {
        await refreshConnectionState(data.session.user.id);
      } else {
        await Promise.all([clearNativeWidgets('signed_out'), clearMemoriesLocalCaches()]);
      }
      setLoading(false);
    });

    const {
      data: { subscription },
    } = mobileSupabase.auth.onAuthStateChange(async (_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (nextSession) {
        await refreshConnectionState(nextSession.user.id);
      } else {
        setConnectionState(null);
        await Promise.all([clearNativeWidgets('signed_out'), clearMemoriesLocalCaches()]);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  return (
    <MobileAuthContext.Provider
      value={{ session, connectionState, loading, error, refreshConnectionState }}
    >
      {children}
    </MobileAuthContext.Provider>
  );
}

export function useMobileAuth() {
  return useContext(MobileAuthContext);
}
