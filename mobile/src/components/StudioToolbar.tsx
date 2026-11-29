import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  Eraser,
  Highlighter,
  Palette,
  PenTool,
  Pencil,
  Redo2,
  Save,
  Send,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Grid2x2,
} from 'lucide-react-native';
import { DOODUO_THEMES } from '../../../src/shared/theme/tokens';
import {
  CANVAS_BACKGROUNDS,
  DOODUO_INK_SWATCHES,
  DRAWING_TOOL_PRESETS,
  type CanvasBackgroundId,
  type DrawingTool,
} from '../../../src/shared/drawing/types';

interface StudioToolbarProps {
  activeTool: DrawingTool;
  activeColor: string;
  activeThickness: number;
  activeBackground: CanvasBackgroundId;
  canUndo: boolean;
  canRedo: boolean;
  canSend: boolean;
  sendDisabledReason?: string;
  isBusy: boolean;
  onSelectTool: (tool: DrawingTool) => void;
  onSelectColor: (hex: string) => void;
  onChangeThickness: (thickness: number) => void;
  onSelectBackground: (bg: CanvasBackgroundId) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onSaveDraft: () => void;
  onSend: () => void;
}

type DrawerPanel = 'none' | 'colors' | 'size' | 'background';

const TOOL_ITEMS: Array<{
  id: DrawingTool;
  label: string;
  Icon: React.ComponentType<{ color: string; size: number }>;
}> = [
  { id: 'pen', label: 'Pen', Icon: PenTool },
  { id: 'pencil', label: 'Pencil', Icon: Pencil },
  { id: 'marker', label: 'Marker', Icon: Highlighter },
  { id: 'eraser', label: 'Eraser', Icon: Eraser },
];

const BRUSH_SIZE_STEPS = [2, 4, 8, 14, 22, 32];

export function StudioToolbar({
  activeTool,
  activeColor,
  activeThickness,
  activeBackground,
  canUndo,
  canRedo,
  canSend,
  sendDisabledReason,
  isBusy,
  onSelectTool,
  onSelectColor,
  onChangeThickness,
  onSelectBackground,
  onUndo,
  onRedo,
  onClear,
  onSaveDraft,
  onSend,
}: StudioToolbarProps) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const theme = DOODUO_THEMES[scheme];
  const [openPanel, setOpenPanel] = useState<DrawerPanel>('none');

  const preset = DRAWING_TOOL_PRESETS[activeTool];

  const togglePanel = (panel: DrawerPanel) => {
    void Haptics.selectionAsync();
    setOpenPanel((prev) => (prev === panel ? 'none' : panel));
  };

  return (
    <View style={[styles.wrapper, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      {/* Contextual pop-up tray so the canvas keeps maximum vertical space */}
      {openPanel === 'colors' && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.trayRow}
          style={[styles.tray, { borderBottomColor: theme.border }]}
        >
          {DOODUO_INK_SWATCHES.map((swatch) => {
            const selected = swatch.hex.toLowerCase() === activeColor.toLowerCase();
            return (
              <Pressable
                key={swatch.hex}
                accessibilityRole="button"
                accessibilityLabel={`Select ${swatch.name}`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelectColor(swatch.hex);
                }}
                style={[
                  styles.colorDot,
                  {
                    backgroundColor: swatch.hex,
                    borderColor: selected ? theme.accent : 'transparent',
                    borderWidth: selected ? 3 : 1,
                  },
                ]}
              />
            );
          })}
        </ScrollView>
      )}

      {openPanel === 'size' && (
        <View style={[styles.tray, styles.trayRow, { borderBottomColor: theme.border }]}>
          <Text style={[styles.trayLabel, { color: theme.inkMuted }]}>
            {preset.label} · {Math.round(activeThickness)}px
          </Text>
          {BRUSH_SIZE_STEPS.filter(
            (sz) => sz >= preset.minThickness && sz <= preset.maxThickness + 4
          ).map((sz) => {
            const clamped = Math.max(preset.minThickness, Math.min(preset.maxThickness, sz));
            const selected = Math.abs(activeThickness - clamped) < 1.5;
            return (
              <Pressable
                key={sz}
                accessibilityRole="button"
                accessibilityLabel={`Brush size ${clamped} pixels`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onChangeThickness(clamped);
                }}
                style={[
                  styles.sizeChip,
                  {
                    backgroundColor: selected ? theme.ink : theme.surfaceMuted,
                  },
                ]}
              >
                <View
                  style={{
                    width: Math.min(20, Math.max(4, clamped * 0.7)),
                    height: Math.min(20, Math.max(4, clamped * 0.7)),
                    borderRadius: 99,
                    backgroundColor: selected ? theme.surface : theme.ink,
                  }}
                />
              </Pressable>
            );
          })}
        </View>
      )}

      {openPanel === 'background' && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.trayRow}
          style={[styles.tray, { borderBottomColor: theme.border }]}
        >
          {CANVAS_BACKGROUNDS.map((bg) => {
            const selected = bg.id === activeBackground;
            return (
              <Pressable
                key={bg.id}
                accessibilityRole="button"
                accessibilityLabel={`${bg.label} background`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelectBackground(bg.id);
                }}
                style={[
                  styles.bgChip,
                  {
                    backgroundColor: bg.fillHex,
                    borderColor: selected ? theme.accent : theme.border,
                    borderWidth: selected ? 2 : 1,
                  },
                ]}
              >
                <Text style={styles.bgChipText}>{bg.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Primary compact tool row */}
      <View style={styles.row}>
        <View style={styles.toolGroup}>
          {TOOL_ITEMS.map(({ id, label, Icon }) => {
            const selected = activeTool === id;
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelectTool(id);
                }}
                style={[
                  styles.iconButton,
                  {
                    backgroundColor: selected ? theme.ink : theme.surfaceMuted,
                  },
                ]}
              >
                <Icon color={selected ? theme.surface : theme.ink} size={18} />
              </Pressable>
            );
          })}
        </View>

        <View style={styles.toolGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Color picker"
            onPress={() => togglePanel('colors')}
            style={[styles.iconButton, { backgroundColor: theme.surfaceMuted }]}
          >
            <Palette color={activeColor} size={18} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Brush size"
            onPress={() => togglePanel('size')}
            style={[styles.iconButton, { backgroundColor: theme.surfaceMuted }]}
          >
            <SlidersHorizontal color={theme.ink} size={18} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Canvas background"
            onPress={() => togglePanel('background')}
            style={[styles.iconButton, { backgroundColor: theme.surfaceMuted }]}
          >
            <Grid2x2 color={theme.ink} size={18} />
          </Pressable>
        </View>
      </View>

      {/* Secondary action row: Undo, Redo, Clear, Save, Send */}
      <View style={styles.actionRow}>
        <View style={styles.toolGroup}>
          <Pressable
            disabled={!canUndo || isBusy}
            accessibilityRole="button"
            accessibilityLabel="Undo stroke"
            onPress={() => {
              void Haptics.selectionAsync();
              onUndo();
            }}
            style={[
              styles.iconButton,
              {
                backgroundColor: theme.surfaceMuted,
                opacity: canUndo ? 1 : 0.4,
              },
            ]}
          >
            <Undo2 color={theme.ink} size={18} />
          </Pressable>
          <Pressable
            disabled={!canRedo || isBusy}
            accessibilityRole="button"
            accessibilityLabel="Redo stroke"
            onPress={() => {
              void Haptics.selectionAsync();
              onRedo();
            }}
            style={[
              styles.iconButton,
              {
                backgroundColor: theme.surfaceMuted,
                opacity: canRedo ? 1 : 0.4,
              },
            ]}
          >
            <Redo2 color={theme.ink} size={18} />
          </Pressable>
          <Pressable
            disabled={isBusy}
            accessibilityRole="button"
            accessibilityLabel="Clear canvas"
            onPress={() => {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
              onClear();
            }}
            style={[styles.iconButton, { backgroundColor: theme.surfaceMuted }]}
          >
            <Trash2 color={theme.inkMuted} size={18} />
          </Pressable>
        </View>

        <View style={styles.ctaGroup}>
          <Pressable
            disabled={isBusy}
            accessibilityRole="button"
            accessibilityLabel="Save draft"
            onPress={onSaveDraft}
            style={[
              styles.secondaryCta,
              { backgroundColor: theme.surface, borderColor: theme.accent },
            ]}
          >
            <Save color={theme.accent} size={16} />
            <Text style={[styles.secondaryCtaText, { color: theme.accent }]}>Save</Text>
          </Pressable>

          <Pressable
            disabled={!canSend || isBusy}
            accessibilityRole="button"
            accessibilityLabel={canSend ? 'Send doodle to partner' : sendDisabledReason ?? 'Send disabled'}
            onPress={onSend}
            style={[
              styles.primaryCta,
              {
                backgroundColor: canSend ? theme.accent : theme.surfaceMuted,
                opacity: canSend ? 1 : 0.55,
              },
            ]}
          >
            <Send color={canSend ? '#FFFFFF' : theme.inkMuted} size={16} />
            <Text
              style={[
                styles.primaryCtaText,
                { color: canSend ? '#FFFFFF' : theme.inkMuted },
              ]}
            >
              Send
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    borderRadius: 26,
    borderWidth: 1,
    overflow: 'hidden',
  },
  tray: {
    borderBottomWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  trayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  trayLabel: {
    fontSize: 12,
    fontWeight: '700',
    marginRight: 4,
  },
  colorDot: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  sizeChip: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bgChip: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bgChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2B2336',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 6,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingTop: 4,
    paddingBottom: 10,
  },
  toolGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ctaGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryCta: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  secondaryCtaText: {
    fontSize: 13,
    fontWeight: '700',
  },
  primaryCta: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  primaryCtaText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
