import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Canvas, Group, Line, Path, Rect, Skia, vec } from '@shopify/react-native-skia';
import * as Haptics from 'expo-haptics';
import { Heart, MailOpen, PenTool, X } from 'lucide-react-native';
import { DOODUO_THEMES } from '../../../src/shared/theme/tokens';
import type { ReceivedDoodleItem } from '../../../src/shared/delivery/types';
import {
  CANVAS_BACKGROUNDS,
  type CanvasBackgroundId,
  type DrawingDocumentV1,
} from '../../../src/shared/drawing/types';
import {
  buildSmoothSvgPath,
  deserializeDrawingDocument,
} from '../../../src/shared/drawing/drawingEngine';
import { mobileSupabase } from '../lib/supabase';

interface DoodleRevealModalProps {
  visible: boolean;
  item: ReceivedDoodleItem | null;
  reducedMotionPreference?: boolean;
  onClose: () => void;
  onMarkedViewed: (deliveryId: string) => void;
  onReplyWithDoodle: (item: ReceivedDoodleItem) => void;
}

const PREVIEW_SIZE = 288;

export function DoodleRevealModal({
  visible,
  item,
  reducedMotionPreference = false,
  onClose,
  onMarkedViewed,
  onReplyWithDoodle,
}: DoodleRevealModalProps) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const theme = DOODUO_THEMES[scheme];
  const systemReducedMotion = useReducedMotion();
  const reduceMotion = reducedMotionPreference || systemReducedMotion;

  const [revealed, setRevealed] = useState(false);
  const [signedPreviewUrl, setSignedPreviewUrl] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  // Reanimated shared values for warm envelope float + flap lift + card rise
  const floatY = useSharedValue(0);
  const flapRotate = useSharedValue(0);
  const cardTranslateY = useSharedValue(48);
  const cardOpacity = useSharedValue(0);
  const cardScale = useSharedValue(0.94);

  useEffect(() => {
    if (!visible || !item) {
      setRevealed(false);
      setSignedPreviewUrl(null);
      setImageFailed(false);
      return;
    }

    const alreadyOpened = item.status === 'viewed';
    setRevealed(alreadyOpened);

    if (alreadyOpened) {
      flapRotate.value = 1;
      cardTranslateY.value = 0;
      cardOpacity.value = 1;
      cardScale.value = 1;
    } else {
      flapRotate.value = 0;
      cardTranslateY.value = 48;
      cardOpacity.value = 0;
      cardScale.value = 0.94;

      if (!reduceMotion) {
        floatY.value = withRepeat(
          withSequence(
            withTiming(-6, { duration: 1400, easing: Easing.inOut(Easing.sin) }),
            withTiming(0, { duration: 1400, easing: Easing.inOut(Easing.sin) })
          ),
          -1,
          true
        );
      } else {
        floatY.value = 0;
      }
    }

    // Load authorized short-lived signed URL if a preview image exists in private Storage
    if (item.previewStoragePath && mobileSupabase) {
      mobileSupabase.storage
        .from('doodles')
        .createSignedUrl(item.previewStoragePath, 300)
        .then(({ data }) => {
          if (data?.signedUrl) setSignedPreviewUrl(data.signedUrl);
        })
        .catch(() => {
          setSignedPreviewUrl(null);
        });
    }
  }, [visible, item, reduceMotion, floatY, flapRotate, cardTranslateY, cardOpacity, cardScale]);

  const parsedDoc = useMemo<DrawingDocumentV1 | null>(() => {
    if (!item?.vectorPayload || Object.keys(item.vectorPayload).length === 0) return null;
    try {
      return deserializeDrawingDocument(JSON.stringify(item.vectorPayload));
    } catch {
      return null;
    }
  }, [item]);

  const skiaStrokes = useMemo(() => {
    if (!parsedDoc) return [];
    return parsedDoc.strokes
      .filter((st) => !st.isUndone)
      .map((st) => {
        const svg = buildSmoothSvgPath(st.points, PREVIEW_SIZE, PREVIEW_SIZE);
        const path = Skia.Path.MakeFromSVGString(svg);
        return path ? { stroke: st, path } : null;
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [parsedDoc]);

  const bgPreset = useMemo(() => {
    const id: CanvasBackgroundId = parsedDoc?.background ?? 'cream';
    return CANVAS_BACKGROUNDS.find((b) => b.id === id) ?? CANVAS_BACKGROUNDS[1]!;
  }, [parsedDoc]);

  const handleOpenEnvelope = () => {
    if (!item || revealed) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setRevealed(true);
    onMarkedViewed(item.deliveryId);

    if (reduceMotion) {
      flapRotate.value = 1;
      cardTranslateY.value = 0;
      cardOpacity.value = 1;
      cardScale.value = 1;
      return;
    }

    floatY.value = withTiming(0, { duration: 180 });
    flapRotate.value = withTiming(1, { duration: 380, easing: Easing.out(Easing.cubic) });
    cardTranslateY.value = withSpring(0, { damping: 16, stiffness: 135 });
    cardOpacity.value = withTiming(1, { duration: 420, easing: Easing.out(Easing.quad) });
    cardScale.value = withSpring(1, { damping: 15, stiffness: 150 });
  };

  const envelopeStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: floatY.value }],
  }));

  const flapStyle = useAnimatedStyle(() => ({
    opacity: 1 - flapRotate.value * 0.85,
    transform: [{ scaleY: 1 - flapRotate.value * 0.6 }],
  }));

  const doodleCardStyle = useAnimatedStyle(() => ({
    opacity: cardOpacity.value,
    transform: [{ translateY: cardTranslateY.value }, { scale: cardScale.value }],
  }));

  if (!item) return null;

  const formattedTime = new Date(item.deliveredAt ?? item.createdAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  return (
    <Modal visible={visible} animationType="fade" presentationStyle="fullScreen">
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]}>
        <View style={styles.topBar}>
          <View>
            <Text style={[styles.eyebrow, { color: theme.accent }]}>
              From {item.senderName}
            </Text>
            <Text style={[styles.timestamp, { color: theme.inkMuted }]}>{formattedTime}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close doodle view"
            onPress={onClose}
            style={[
              styles.closeBtn,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <X size={18} color={theme.ink} />
          </Pressable>
        </View>

        <View style={styles.stage}>
          {!revealed ? (
            <Animated.View style={[styles.envelopeWrapper, envelopeStyle]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open doodle from ${item.senderName}`}
                onPress={handleOpenEnvelope}
                style={[
                  styles.envelopeCard,
                  { backgroundColor: theme.surfaceCream, borderColor: theme.border },
                ]}
              >
                <Animated.View
                  style={[
                    styles.envelopeFlap,
                    { backgroundColor: theme.blushSoft, borderBottomColor: theme.border },
                    flapStyle,
                  ]}
                >
                  <View style={[styles.waxSeal, { backgroundColor: theme.accent }]}>
                    <Heart size={18} color="#FFFFFF" />
                  </View>
                </Animated.View>

                <View style={styles.envelopeBody}>
                  <MailOpen size={24} color={theme.accent} />
                  <Text style={[styles.envelopeTitle, { color: theme.ink }]}>
                    A little note from {item.senderName}
                  </Text>
                  <Text style={[styles.envelopeHint, { color: theme.inkMuted }]}>
                    Tap to unseal and reveal your doodle
                  </Text>
                  <View style={[styles.openPill, { backgroundColor: theme.accent }]}>
                    <Text style={styles.openPillText}>Open surprise</Text>
                  </View>
                </View>
              </Pressable>
            </Animated.View>
          ) : (
            <Animated.View style={[styles.revealedWrapper, doodleCardStyle]}>
              <View
                style={[
                  styles.artFrame,
                  { backgroundColor: bgPreset.fillHex, borderColor: theme.border },
                ]}
              >
                {signedPreviewUrl && !imageFailed ? (
                  <Image
                    source={{ uri: signedPreviewUrl }}
                    onError={() => setImageFailed(true)}
                    style={styles.previewImage}
                    resizeMode="contain"
                  />
                ) : (
                  <Canvas style={styles.skiaPreview}>
                    <Rect x={0} y={0} width={PREVIEW_SIZE} height={PREVIEW_SIZE} color={bgPreset.fillHex} />
                    {bgPreset.id === 'grid' &&
                      bgPreset.gridHex &&
                      Array.from({ length: 10 }, (_, idx) => {
                        const pos = (idx + 1) * 26;
                        return (
                          <React.Fragment key={idx}>
                            <Line p1={vec(pos, 0)} p2={vec(pos, PREVIEW_SIZE)} color={bgPreset.gridHex!} strokeWidth={1} />
                            <Line p1={vec(0, pos)} p2={vec(PREVIEW_SIZE, pos)} color={bgPreset.gridHex!} strokeWidth={1} />
                          </React.Fragment>
                        );
                      })}
                    <Group layer>
                      {skiaStrokes.map(({ stroke, path }) => (
                        <Path
                          key={stroke.id}
                          path={path}
                          style="stroke"
                          strokeWidth={stroke.thickness}
                          strokeCap={stroke.tool === 'marker' ? 'square' : 'round'}
                          strokeJoin="round"
                          color={stroke.color}
                          opacity={stroke.tool === 'eraser' ? 1 : stroke.opacity}
                          blendMode={stroke.tool === 'eraser' ? 'clear' : 'srcOver'}
                        />
                      ))}
                    </Group>
                  </Canvas>
                )}
              </View>

              {item.caption ? (
                <Text style={[styles.caption, { color: theme.ink }]}>{item.caption}</Text>
              ) : null}

              <View style={styles.footerActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Reply with another doodle"
                  onPress={() => onReplyWithDoodle(item)}
                  style={[styles.replyBtn, { backgroundColor: theme.accent }]}
                >
                  <PenTool size={16} color="#FFFFFF" />
                  <Text style={styles.replyBtnText}>Reply with a doodle</Text>
                </Pressable>
              </View>
            </Animated.View>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  eyebrow: {
    fontSize: 13,
    fontWeight: '700',
  },
  timestamp: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  envelopeWrapper: {
    width: '100%',
    maxWidth: 340,
  },
  envelopeCard: {
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
  },
  envelopeFlap: {
    height: 92,
    borderBottomWidth: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 12,
  },
  waxSeal: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  envelopeBody: {
    padding: 24,
    alignItems: 'center',
    gap: 10,
  },
  envelopeTitle: {
    fontSize: 19,
    fontWeight: '700',
    textAlign: 'center',
  },
  envelopeHint: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  openPill: {
    marginTop: 8,
    minHeight: 46,
    paddingHorizontal: 26,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  openPillText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  revealedWrapper: {
    width: '100%',
    alignItems: 'center',
    gap: 16,
  },
  artFrame: {
    width: PREVIEW_SIZE,
    height: PREVIEW_SIZE,
    borderRadius: 26,
    borderWidth: 1,
    overflow: 'hidden',
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  skiaPreview: {
    width: PREVIEW_SIZE,
    height: PREVIEW_SIZE,
  },
  caption: {
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    paddingHorizontal: 12,
  },
  footerActions: {
    width: '100%',
    maxWidth: 320,
    marginTop: 6,
  },
  replyBtn: {
    minHeight: 48,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  replyBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
