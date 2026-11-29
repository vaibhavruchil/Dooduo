import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AlertCircle, ArrowLeft, Lock } from 'lucide-react-native';
import { DOODUO_THEMES } from '../../src/shared/theme/tokens';
import type { ReceivedDoodleItem } from '../../src/shared/delivery/types';
import type { AuthorizedDeepLinkReason } from '../../src/shared/widgets/types';
import {
  describeDeepLinkError,
  parseWidgetDeepLink,
} from '../../src/shared/widgets/widgetEngine';
import { useMobileAuth } from '../src/providers/AuthProvider';
import { mobileSupabase } from '../src/lib/supabase';
import { clearNativeWidgets, syncLatestWidgetFromBackend } from '../src/lib/widgetSync';
import { DoodleRevealModal } from '../src/components/DoodleRevealModal';

/**
 * Deep-link target for `dooduo://doodle/{id}` opened from Android/iOS widgets
 * or push notifications across foreground, background, and cold-start states.
 *
 * Security invariants:
 *  - Validates UUID strictly before contacting backend.
 *  - Verifies active auth session (handles expired sessions gracefully).
 *  - Uses `get_authorized_doodle_for_deep_link` RPC which strictly blocks private
 *    doodles, disconnected pairs, and unauthorized doodle IDs.
 */
export default function DoodleDeepLinkScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const theme = DOODUO_THEMES[scheme];
  const { session, connectionState, loading: authLoading } = useMobileAuth();

  const [loading, setLoading] = useState(true);
  const [item, setItem] = useState<ReceivedDoodleItem | null>(null);
  const [errorReason, setErrorReason] = useState<AuthorizedDeepLinkReason | null>(null);

  const loadAuthorizedDoodle = useCallback(async () => {
    if (authLoading) return;

    const rawId = typeof id === 'string' ? id : '';
    const parsed = parseWidgetDeepLink(`dooduo://doodle/${rawId}`);
    if (!parsed.valid || parsed.kind !== 'doodle') {
      setErrorReason('invalid_id');
      setLoading(false);
      return;
    }

    if (!session) {
      await clearNativeWidgets('signed_out');
      setErrorReason('session_expired');
      setLoading(false);
      return;
    }

    if (!mobileSupabase) {
      setErrorReason('unauthorized');
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (mobileSupabase.rpc as any)(
        'get_authorized_doodle_for_deep_link',
        { p_doodle_id: parsed.doodleId }
      );

      if (error || !data) {
        setErrorReason('not_found');
        return;
      }

      const result = data as {
        authorized: boolean;
        reason: AuthorizedDeepLinkReason;
        item: Record<string, unknown> | null;
      };

      if (!result.authorized || !result.item) {
        if (result.reason === 'disconnected_or_unauthorized') {
          await clearNativeWidgets('disconnected');
        }
        setErrorReason(result.reason);
        return;
      }

      const row = result.item;
      setItem({
        deliveryId: String(row.delivery_id),
        doodleId: String(row.doodle_id),
        connectionId: String(row.connection_id),
        senderId: String(row.sender_id),
        senderName: String(row.sender_name ?? 'Your partner'),
        senderAvatarPath:
          typeof row.sender_avatar_path === 'string' ? row.sender_avatar_path : null,
        recipientId: String(row.recipient_id),
        status: (row.status as ReceivedDoodleItem['status']) ?? 'delivered',
        caption: typeof row.caption === 'string' ? row.caption : null,
        vectorPayload: (row.vector_payload as Record<string, unknown>) ?? {},
        previewStoragePath:
          typeof row.preview_storage_path === 'string' ? row.preview_storage_path : null,
        replyToDoodleId:
          typeof row.reply_to_doodle_id === 'string' ? row.reply_to_doodle_id : null,
        deliveredAt: typeof row.delivered_at === 'string' ? row.delivered_at : null,
        viewedAt: typeof row.viewed_at === 'string' ? row.viewed_at : null,
        createdAt: String(row.created_at),
      });
      setErrorReason(null);
    } finally {
      setLoading(false);
    }
  }, [authLoading, id, session]);

  useEffect(() => {
    void loadAuthorizedDoodle();
  }, [loadAuthorizedDoodle]);

  const handleMarkViewed = async (deliveryId: string) => {
    if (!mobileSupabase || !session?.user.id) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (mobileSupabase.rpc as any)('mark_doodle_viewed', { p_delivery_id: deliveryId });
    // Refresh widget unread dot after recipient opens the doodle
    void syncLatestWidgetFromBackend(session.user.id);
  };

  const handleReplyWithDoodle = (doodle: ReceivedDoodleItem) => {
    router.replace({
      pathname: '/(tabs)/canvas',
      params: { replyToDoodleId: doodle.doodleId, replyToSender: doodle.senderName },
    });
  };

  if (loading || authLoading) {
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.accent} />
        <Text style={[styles.loadingText, { color: theme.inkMuted }]}>
          Opening your doodle...
        </Text>
      </SafeAreaView>
    );
  }

  if (errorReason || !item) {
    const isAuthIssue = errorReason === 'session_expired' || errorReason === 'private_doodle_forbidden';
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: theme.bg }]}>
        <View
          style={[
            styles.errorCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          {isAuthIssue ? (
            <Lock size={24} color={theme.accent} />
          ) : (
            <AlertCircle size={24} color={theme.accent} />
          )}
          <Text style={[styles.errorTitle, { color: theme.ink }]}>
            {errorReason === 'session_expired' ? 'Sign in required' : 'Doodle unavailable'}
          </Text>
          <Text style={[styles.errorBody, { color: theme.inkMuted }]}>
            {describeDeepLinkError(errorReason ?? 'not_found')}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Return to Dooduo Home"
            onPress={() => router.replace('/(tabs)')}
            style={[styles.backBtn, { backgroundColor: theme.accent }]}
          >
            <ArrowLeft size={16} color="#FFFFFF" />
            <Text style={styles.backBtnText}>Go to Home</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]}>
      <DoodleRevealModal
        visible
        item={item}
        reducedMotionPreference={connectionState?.profile?.reduced_motion ?? false}
        onClose={() => router.replace('/(tabs)')}
        onMarkedViewed={(deliveryId) => void handleMarkViewed(deliveryId)}
        onReplyWithDoodle={handleReplyWithDoodle}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  loadingText: { fontSize: 14 },
  errorCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 28,
    borderWidth: 1,
    padding: 26,
    alignItems: 'center',
    gap: 10,
  },
  errorTitle: { fontSize: 18, fontWeight: '800', textAlign: 'center' },
  errorBody: { fontSize: 13, lineHeight: 19, textAlign: 'center' },
  backBtn: {
    marginTop: 8,
    minHeight: 46,
    paddingHorizontal: 24,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  backBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
