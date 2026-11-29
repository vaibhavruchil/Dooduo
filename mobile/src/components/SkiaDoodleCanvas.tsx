import React, {
  forwardRef,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
import {
  Canvas,
  Group,
  ImageFormat,
  Line,
  Path,
  Rect,
  Skia,
  useCanvasRef,
  vec,
  type SkPath,
} from '@shopify/react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import * as FileSystem from 'expo-file-system';
import * as Crypto from 'expo-crypto';
import {
  CANVAS_BACKGROUNDS,
  type CanvasBackgroundId,
  type DrawingStroke,
  type DrawingTool,
  type StrokePoint,
} from '../../../src/shared/drawing/types';
import {
  buildSmoothSvgPath,
  roundCoord,
  simplifyStrokePoints,
} from '../../../src/shared/drawing/drawingEngine';

export interface SkiaDoodleCanvasHandle {
  /** Exports flattened canvas preview as a base64 PNG/WebP string for sharing & native widgets */
  exportPreviewBase64: (format?: 'png' | 'webp') => string | null;
  /** Exports flattened canvas preview to local app cache and returns the file URI */
  exportPreviewFile: (doodleId: string, format?: 'png' | 'webp') => Promise<string | null>;
}

interface SkiaDoodleCanvasProps {
  doodleId: string;
  userId: string;
  authorName?: string;
  strokes: readonly DrawingStroke[];
  background: CanvasBackgroundId;
  activeTool: DrawingTool;
  activeColor: string;
  activeThickness: number;
  activeOpacity: number;
  nextStrokeOrder: number;
  onCommitStroke: (stroke: DrawingStroke) => void;
}

interface CompiledStroke {
  id: string;
  path: SkPath;
  tool: DrawingTool;
  color: string;
  thickness: number;
  opacity: number;
}

const GRID_CELL_PX = 28;

export const SkiaDoodleCanvas = forwardRef<SkiaDoodleCanvasHandle, SkiaDoodleCanvasProps>(
  function SkiaDoodleCanvas(
    {
      doodleId,
      userId,
      authorName,
      strokes,
      background,
      activeTool,
      activeColor,
      activeThickness,
      activeOpacity,
      nextStrokeOrder,
      onCommitStroke,
    },
    ref
  ) {
    const canvasRef = useCanvasRef();
    const [dimensions, setDimensions] = useState({ width: 320, height: 320 });

    // UI-thread shared values prevent full React component tree rerenders on every pointer move.
    const activePathSvg = useSharedValue<string>('');
    const activeStrokeWidth = useSharedValue<number>(activeThickness);
    const activePointsRef = useRef<StrokePoint[]>([]);

    const bgPreset = useMemo(
      () => CANVAS_BACKGROUNDS.find((b) => b.id === background) ?? CANVAS_BACKGROUNDS[1]!,
      [background]
    );

    const compiledStrokes = useMemo<CompiledStroke[]>(() => {
      if (dimensions.width <= 0 || dimensions.height <= 0) return [];
      const result: CompiledStroke[] = [];
      for (const stroke of strokes) {
        if (stroke.isUndone) continue;
        const svg = buildSmoothSvgPath(stroke.points, dimensions.width, dimensions.height);
        const path = Skia.Path.MakeFromSVGString(svg);
        if (!path) continue;
        result.push({
          id: stroke.id,
          path,
          tool: stroke.tool,
          color: stroke.color,
          thickness: stroke.thickness,
          opacity: stroke.opacity,
        });
      }
      return result;
    }, [strokes, dimensions.width, dimensions.height]);

    const liveSkiaPath = useDerivedValue(() => {
      const svg = activePathSvg.value;
      if (!svg) return Skia.Path.Make();
      return Skia.Path.MakeFromSVGString(svg) ?? Skia.Path.Make();
    });

    const handleLayout = (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      if (width > 0 && height > 0) {
        setDimensions({ width: Math.round(width), height: Math.round(height) });
      }
    };

    const appendPointJS = (x: number, y: number, force?: number) => {
      if (dimensions.width <= 0 || dimensions.height <= 0) return;
      const nx = roundCoord(x / dimensions.width);
      const ny = roundCoord(y / dimensions.height);
      const pressure =
        typeof force === 'number' && Number.isFinite(force) && force > 0
          ? roundCoord(Math.min(1, force))
          : undefined;

      const list = activePointsRef.current;
      const last = list[list.length - 1];
      if (last && Math.hypot(nx - last.x, ny - last.y) < 0.0025) {
        return;
      }

      list.push(pressure !== undefined ? { x: nx, y: ny, pressure } : { x: nx, y: ny });

      // Adjust live stroke width subtly when stylus pressure is present
      const pressureScale =
        pressure !== undefined && activeTool !== 'eraser'
          ? 0.72 + pressure * 0.56
          : 1;
      activeStrokeWidth.value = +(activeThickness * pressureScale).toFixed(2);
      activePathSvg.value = buildSmoothSvgPath(list, dimensions.width, dimensions.height);
    };

    const finalizeStrokeJS = () => {
      const rawPoints = activePointsRef.current;
      activePointsRef.current = [];
      activePathSvg.value = '';

      if (rawPoints.length === 0) return;
      const simplified = simplifyStrokePoints(rawPoints);
      const id = Crypto.randomUUID();
      const clientOperationId = Crypto.randomUUID();

      const stroke: DrawingStroke = {
        id,
        clientOperationId,
        userId,
        ...(authorName ? { authorName } : {}),
        doodleId,
        tool: activeTool,
        color: activeTool === 'eraser' ? '#FFFFFF' : activeColor,
        thickness: activeThickness,
        opacity: activeOpacity,
        points: simplified,
        createdAt: new Date().toISOString(),
        order: nextStrokeOrder,
        isUndone: false,
      };

      onCommitStroke(stroke);
    };

    const panGesture = useMemo(
      () =>
        Gesture.Pan()
          .minDistance(0)
          .maxPointers(1)
          .onBegin((event) => {
            'worklet';
            const force = (event as unknown as { force?: number }).force;
            runOnJS(appendPointJS)(event.x, event.y, force);
          })
          .onUpdate((event) => {
            'worklet';
            const force = (event as unknown as { force?: number }).force;
            runOnJS(appendPointJS)(event.x, event.y, force);
          })
          .onEnd(() => {
            'worklet';
            runOnJS(finalizeStrokeJS)();
          })
          .onFinalize(() => {
            'worklet';
            runOnJS(finalizeStrokeJS)();
          }),
      [
        dimensions.width,
        dimensions.height,
        activeTool,
        activeColor,
        activeThickness,
        activeOpacity,
        doodleId,
        userId,
        authorName,
        nextStrokeOrder,
      ]
    );

    useImperativeHandle(ref, () => ({
      exportPreviewBase64(format = 'png') {
        const snapshot = canvasRef.current?.makeImageSnapshot();
        if (!snapshot) return null;
        const skFormat = format === 'webp' ? ImageFormat.WEBP : ImageFormat.PNG;
        return snapshot.encodeToBase64(skFormat, format === 'webp' ? 88 : 100);
      },
      async exportPreviewFile(targetDoodleId: string, format = 'png') {
        const snapshot = canvasRef.current?.makeImageSnapshot();
        if (!snapshot) return null;
        const skFormat = format === 'webp' ? ImageFormat.WEBP : ImageFormat.PNG;
        const base64 = snapshot.encodeToBase64(skFormat, format === 'webp' ? 88 : 100);
        const dir = `${FileSystem.cacheDirectory ?? ''}dooduo-previews/`;
        await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
        const ext = format === 'webp' ? 'webp' : 'png';
        const uri = `${dir}${targetDoodleId}_${Date.now()}.${ext}`;
        await FileSystem.writeAsStringAsync(uri, base64, {
          encoding: FileSystem.EncodingType.Base64,
        });
        return uri;
      },
    }));

    const gridLines = useMemo(() => {
      if (bgPreset.id !== 'grid' || !bgPreset.gridHex) return [];
      const lines: Array<{ key: string; x1: number; y1: number; x2: number; y2: number }> = [];
      for (let x = GRID_CELL_PX; x < dimensions.width; x += GRID_CELL_PX) {
        lines.push({ key: `vx-${x}`, x1: x, y1: 0, x2: x, y2: dimensions.height });
      }
      for (let y = GRID_CELL_PX; y < dimensions.height; y += GRID_CELL_PX) {
        lines.push({ key: `hy-${y}`, x1: 0, y1: y, x2: dimensions.width, y2: y });
      }
      return lines;
    }, [bgPreset.id, bgPreset.gridHex, dimensions.width, dimensions.height]);

    return (
      <View
        style={styles.container}
        onLayout={handleLayout}
        accessible
        accessibilityRole="image"
        accessibilityLabel="Dooduo drawing canvas"
      >
        <GestureDetector gesture={panGesture}>
          <Canvas ref={canvasRef} style={styles.canvas}>
            {/* Paper background layer */}
            <Rect x={0} y={0} width={dimensions.width} height={dimensions.height} color={bgPreset.fillHex} />
            {bgPreset.gridHex &&
              gridLines.map((line) => (
                <Line
                  key={line.key}
                  p1={vec(line.x1, line.y1)}
                  p2={vec(line.x2, line.y2)}
                  color={bgPreset.gridHex}
                  strokeWidth={1}
                />
              ))}

            {/* Isolated stroke layer: BlendMode.Clear erases strokes cleanly without erasing the paper background */}
            <Group layer>
              {compiledStrokes.map((st) => (
                <Path
                  key={st.id}
                  path={st.path}
                  style="stroke"
                  strokeWidth={st.thickness}
                  strokeCap={st.tool === 'marker' ? 'square' : 'round'}
                  strokeJoin="round"
                  color={st.color}
                  opacity={st.tool === 'eraser' ? 1 : st.opacity}
                  blendMode={st.tool === 'eraser' ? 'clear' : 'srcOver'}
                />
              ))}

              {/* Active live stroke updated via Reanimated shared values */}
              <Path
                path={liveSkiaPath}
                style="stroke"
                strokeWidth={activeStrokeWidth}
                strokeCap={activeTool === 'marker' ? 'square' : 'round'}
                strokeJoin="round"
                color={activeTool === 'eraser' ? '#FFFFFF' : activeColor}
                opacity={activeTool === 'eraser' ? 1 : activeOpacity}
                blendMode={activeTool === 'eraser' ? 'clear' : 'srcOver'}
              />
            </Group>
          </Canvas>
        </GestureDetector>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    borderRadius: 24,
    overflow: 'hidden',
  },
  canvas: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
});
