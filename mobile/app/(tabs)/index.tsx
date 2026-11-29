import React, { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import { useRouter } from 'expo-router';
import { BellOff, Mail, PenTool, RefreshCw, Sparkles } from 'lucide-react-native';
import { DOODUO_THEMES } from '../../../src/shared/theme/tokens';
import type { ReceivedDoodleItem } from '../../../src/shared/delivery/types';
import { reconcileInboxItems } from '../../../src/shared/delivery/deliveryEngine';
import { useMobileAuth } from '../../src/providers/AuthProvider';
import { mobileSupabase } from '../../src/lib/supabase';
import {
  registerNativePushToken,
  subscribeToNotificationTaps,
  subscribeToWidgetRefreshPushSignals,
} from '../../src/lib/notifications';
import { syncLatestWidgetFromBackend } from '../../src/lib/widgetSync';
import { DoodleRevealModal } from '../../src/components/DoodleRevealModal';

export default function NativeHomeScreen() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const theme = DOODUO_THEMES[scheme];
  const router = useRouter();
  const { session, connectionState } = useMobileAuth();

  const [inboxItems, setInboxItems] = useState<ReceivedDoodleItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pushBanner, setPushBanner] = useState<string | null>(null);
  const [selectedDoodle, setSelectedDoodle] = useState<ReceivedDoodleItem | null>(null);

  const loadInboxFromDatabase = useCallback(async () => {
    if (!mobileSupabase || !session) return;
    setRefreshing(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (mobileSupabase.rpc as any)('get_recipient_inbox', {
        p_limit: 40,
        p_before: null,
      });
      if (error || !data) {
        setErrorMsg(error?.message ?? 'Could not refresh received doodles.');
        return;
      }
      const raw = data as { unread_count: number; items: Array<Record<string, unknown>> };
      const mapped: ReceivedDoodleItem[] = (raw.items ?? []).map((row) => ({
        deliveryId: String(row.delivery_id),
        doodleId: String(row.doodle_id),
        connectionId: String(row.connection_id),
        senderId: String(row.sender_id),
        senderName: String(row.sender_name ?? 'Your partner'),
        senderAvatarPath: typeof row.sender_avatar_path === 'string' ? row.sender_avatar_path : null,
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
      }));

      setInboxItems((prev) => {
        const reconciled = reconcileInboxItems(prev, mapped);
        setUnreadCount(reconciled.unreadCount);
        return reconciled.items;
      });
      setErrorMsg(null);
      // Keep Android/iOS home-screen widgets synchronized with backend widget_state
      void syncLatestWidgetFromBackend(session.user.id);
    } finally {
      setRefreshing(false);
    }
  }, [session]);

  // Register native FCM/APNs push token & wire notification tap + widget refresh signals
  useEffect(() => {
    if (!session) return;
    registerNativePushToken().then((result) => {
      if (result.state === 'denied') {
        setPushBanner(result.message);
      }
    });

    const unsubscribeTaps = subscribeToNotificationTaps(({ deliveryId, doodleId }) => {
      if (doodleId) {
        router.push(`/doodle/${doodleId}`);
        return;
      }
      void loadInboxFromDatabase().then(() => {
        setInboxItems((current) => {
          const match = current.find((i) => deliveryId && i.deliveryId === deliveryId);
          if (match) setSelectedDoodle(match);
          return current;
        });
      });
    });

    const unsubscribeWidgetSignals = subscribeToWidgetRefreshPushSignals(() => {
      void loadInboxFromDatabase();
    });

    // Fetch latest authorized widget & inbox data whenever the app returns to foreground
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void loadInboxFromDatabase();
      }
    });

    return () => {
      unsubscribeTaps();
      unsubscribeWidgetSignals();
      appStateSub.remove();
    };
  }, [session, loadInboxFromDatabase, router]);

  // Supabase Realtime subscription on doodle_deliveries + widget_state + DB catch-up
  useEffect(() => {
    if (!mobileSupabase || !session?.user.id) return;

    void loadInboxFromDatabase();

    const channel = mobileSupabase
      .channel(`native-inbox-${session.user.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'doodle_deliveries',
          filter: `recipient_id=eq.${session.user.id}`,
        },
        () => {
          void loadInboxFromDatabase();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'widget_state',
          filter: `recipient_id=eq.${session.user.id}`,
        },
        () => {
          void syncLatestWidgetFromBackend(session.user.id);
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void loadInboxFromDatabase();
        }
      });

    return () => {
      void mobileSupabase.removeChannel(channel);
    };
  }, [session?.user.id, loadInboxFromDatabase]);

  const handleMarkViewed = async (deliveryId: string) => {
    if (!mobileSupabase) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (mobileSupabase.rpc as any)('mark_doodle_viewed', {
      p_delivery_id: deliveryId,
    });
    if (!error && data) {
      const viewedAt =
        (data as { delivery?: { viewed_at?: string } }).delivery?.viewed_at ??
        new Date().toISOString();
      setInboxItems((prev) => {
        const next = prev.map((entry) =>
          entry.deliveryId === deliveryId
            ? { ...entry, status: 'viewed' as const, viewedAt: entry.viewedAt ?? viewedAt }
            : entry
        );
        setUnreadCount(next.filter((i) => i.status === 'delivered' && !i.viewedAt).length);
        return next;
      });
      if (session?.user.id) {
        void syncLatestWidgetFromBackend(session.user.id);
      }
    }
  };

  const handleQuickReply = (item: ReceivedDoodleItem) => {
    setSelectedDoodle(null);
    router.push({
      pathname: '/(tabs)/canvas',
      params: { replyToDoodleId: item.doodleId, replyToSender: item.senderName },
    });
  };

  const latestDoodle = inboxItems[0] ?? null;
  const olderDoodles = inboxItems.slice(1);
  const partnerName = connectionState?.partner?.display_name ?? null;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void loadInboxFromDatabase()} />
        }
      >
        <View style={styles.header}>
          <View>
            <Text style={[styles.title, { color: theme.ink }]}>dooduo</Text>
            <Text style={[styles.subtitle, { color: theme.inkMuted }]}>
              {partnerName ? `Connected with ${partnerName}` : 'A little space for two'}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh received doodles"
            onPress={() => void loadInboxFromDatabase()}
            style={[styles.refreshBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <RefreshCw size={16} color={theme.ink} />
          </Pressable>
        </View>

        {pushBanner && (
          <View style={[styles.noticeCard, { backgroundColor: theme.peachSoft }]}>
            <BellOff size={16} color={theme.peachInk} />
            <Text style={[styles.noticeText, { color: theme.peachInk }]}>{pushBanner}</Text>
          </View>
        )}

        {errorMsg && (
          <View style={[styles.noticeCard, { backgroundColor: theme.blushSoft }]}>
            <Text style={[styles.noticeText, { color: theme.blushInk }]}>{errorMsg}</Text>
          </View>
        )}

        {/* Latest Received Doodle Card */}
        <View
          style={[
            styles.latestCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View style={styles.latestHeader}>
            <View style={styles.rowGap}>
              <Sparkles size={16} color={theme.accent} />
              <Text style={[styles.sectionLabel, { color: theme.ink }]}>
                Latest received doodle
              </Text>
            </View>
            {unreadCount > 0 && (
              <View style={[styles.unreadDot, { backgroundColor: theme.accent }]}>
                <Text style={styles.unreadText}>{unreadCount} new</Text>
              </View>
            )}
          </View>

          {!latestDoodle ? (
            <View style={styles.emptyBox}>
              <Mail size={22} color={theme.inkMuted} />
              <Text style={[styles.emptyTitle, { color: theme.ink }]}>No doodles received yet</Text>
              <Text style={[styles.emptySub, { color: theme.inkMuted }]}>
                When your partner sends a shared doodle, it appears here for your reveal while keeping full history.
              </Text>
            </View>
          ) : (
            <View style={styles.latestBody}>
              <Text style={[styles.senderName, { color: theme.ink }]}>
                From {latestDoodle.senderName}
              </Text>
              <Text style={[styles.metaTime, { color: theme.inkMuted }]}>
                {new Date(latestDoodle.deliveredAt ?? latestDoodle.createdAt).toLocaleString()} ·{' '}
                {latestDoodle.status === 'viewed' ? 'Viewed' : 'Unopened surprise'}
              </Text>

              <View style={styles.ctaRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open latest doodle"
                  onPress={() => setSelectedDoodle(latestDoodle)}
                  style={[styles.primaryCta, { backgroundColor: theme.accent }]}
                >
                  <Mail size={16} color="#FFFFFF" />
                  <Text style={styles.primaryCtaText}>
                    {latestDoodle.status === 'viewed' ? 'View doodle' : 'Open surprise'}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Quick reply with doodle"
                  onPress={() => handleQuickReply(latestDoodle)}
                  style={[
                    styles.secondaryCta,
                    { backgroundColor: theme.surface, borderColor: theme.accent },
                  ]}
                >
                  <PenTool size={16} color={theme.accent} />
                  <Text style={[styles.secondaryCtaText, { color: theme.accent }]}>
                    Quick reply
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>

        {/* Full Received History */}
        <View style={styles.historySection}>
          <Text style={[styles.historyHeading, { color: theme.ink }]}>
            Received history ({inboxItems.length})
          </Text>

          {olderDoodles.length === 0 ? (
            <Text style={[styles.historyEmpty, { color: theme.inkMuted }]}>
              Older doodles stay preserved here whenever a new doodle arrives.
            </Text>
          ) : (
            olderDoodles.map((entry) => (
              <Pressable
                key={entry.deliveryId}
                onPress={() => setSelectedDoodle(entry)}
                style={[
                  styles.historyCard,
                  { backgroundColor: theme.surface, borderColor: theme.border },
                ]}
              >
                <View style={styles.historyTextCol}>
                  <Text style={[styles.historySender, { color: theme.ink }]}>
                    {entry.senderName}
                  </Text>
                  <Text style={[styles.historyMeta, { color: theme.inkMuted }]}>
                    {new Date(entry.deliveredAt ?? entry.createdAt).toLocaleDateString()} ·{' '}
                    {entry.status === 'viewed' ? 'Viewed' : 'Unread'}
                  </Text>
                </View>
                <Text style={[styles.openLink, { color: theme.accent }]}>Open</Text>
              </Pressable>
            ))
          )}
        </View>
      </ScrollView>

      <DoodleRevealModal
        visible={Boolean(selectedDoodle)}
        item={selectedDoodle}
        reducedMotionPreference={connectionState?.profile?.reduced_motion ?? false}
        onClose={() => setSelectedDoodle(null)}
        onMarkedViewed={(id) => void handleMarkViewed(id)}
        onReplyWithDoodle={handleQuickReply}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scrollContent: { padding: 16, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.4 },
  subtitle: { fontSize: 13, marginTop: 2 },
  refreshBtn: {
    width: 44,
    height: 44,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noticeCard: {
    borderRadius: 18,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  noticeText: { flex: 1, fontSize: 12, lineHeight: 18 },
  latestCard: { borderRadius: 28, borderWidth: 1, padding: 20, gap: 12 },
  latestHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionLabel: { fontSize: 15, fontWeight: '700' },
  unreadDot: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  unreadText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  emptyBox: { alignItems: 'center', paddingVertical: 20, gap: 6 },
  emptyTitle: { fontSize: 15, fontWeight: '700' },
  emptySub: { fontSize: 13, textAlign: 'center', lineHeight: 19 },
  latestBody: { gap: 8 },
  senderName: { fontSize: 18, fontWeight: '700' },
  metaTime: { fontSize: 12 },
  ctaRow: { flexDirection: 'row', gap: 10, marginTop: 8 },
  primaryCta: {
    flex: 1,
    minHeight: 46,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryCtaText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  secondaryCta: {
    minHeight: 46,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryCtaText: { fontSize: 13, fontWeight: '700' },
  historySection: { gap: 10 },
  historyHeading: { fontSize: 16, fontWeight: '700' },
  historyEmpty: { fontSize: 13, lineHeight: 19 },
  historyCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  historyTextCol: { gap: 2 },
  historySender: { fontSize: 14, fontWeight: '700' },
  historyMeta: { fontSize: 12 },
  openLink: { fontSize: 13, fontWeight: '700' },
});
