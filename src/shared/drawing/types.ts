import type { CanvasVisibility } from '../types/database';

export type DrawingTool = 'pen' | 'pencil' | 'marker' | 'eraser';

export type CanvasBackgroundId = 'white' | 'cream' | 'blush' | 'lavender' | 'mint' | 'grid';

export type DraftSyncStatus = 'local_only' | 'queued_offline' | 'synced' | 'sync_error';

export interface StrokePoint {
  /** Normalized X coordinate in [0, 1] relative to canvas width */
  x: number;
  /** Normalized Y coordinate in [0, 1] relative to canvas height */
  y: number;
  /** Optional stylus/touch force in [0, 1] */
  pressure?: number;
}

export interface DrawingStroke {
  id: string;
  clientOperationId: string;
  userId: string;
  authorName?: string;
  doodleId: string;
  tool: DrawingTool;
  color: string;
  thickness: number;
  opacity: number;
  points: StrokePoint[];
  createdAt: string;
  order: number;
  isUndone?: boolean;
}

export interface DrawingDocumentV1 {
  schemaVersion: 1;
  id: string;
  title: string;
  visibility: CanvasVisibility;
  connectionId: string | null;
  ownerId: string;
  background: CanvasBackgroundId;
  aspectRatio: number;
  strokes: DrawingStroke[];
  revision: number;
  syncStatus: DraftSyncStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CanvasBackgroundPreset {
  id: CanvasBackgroundId;
  label: string;
  fillHex: string;
  gridHex?: string;
}

export const CANVAS_BACKGROUNDS: readonly CanvasBackgroundPreset[] = [
  { id: 'white', label: 'White', fillHex: '#FFFFFF' },
  { id: 'cream', label: 'Cream', fillHex: '#FBF7F2' },
  { id: 'blush', label: 'Blush', fillHex: '#FDF1F5' },
  { id: 'lavender', label: 'Lavender', fillHex: '#F5F2FC' },
  { id: 'mint', label: 'Mint', fillHex: '#EFF8F3' },
  { id: 'grid', label: 'Grid', fillHex: '#FBF9F7', gridHex: '#E6DFEA' },
] as const;

export interface ToolPreset {
  id: DrawingTool;
  label: string;
  defaultThickness: number;
  defaultOpacity: number;
  minThickness: number;
  maxThickness: number;
}

export const DRAWING_TOOL_PRESETS: Record<DrawingTool, ToolPreset> = {
  pen: {
    id: 'pen',
    label: 'Pen',
    defaultThickness: 4,
    defaultOpacity: 1,
    minThickness: 1.5,
    maxThickness: 16,
  },
  pencil: {
    id: 'pencil',
    label: 'Pencil',
    defaultThickness: 3,
    defaultOpacity: 0.64,
    minThickness: 1,
    maxThickness: 12,
  },
  marker: {
    id: 'marker',
    label: 'Marker',
    defaultThickness: 14,
    defaultOpacity: 0.38,
    minThickness: 6,
    maxThickness: 32,
  },
  eraser: {
    id: 'eraser',
    label: 'Eraser',
    defaultThickness: 16,
    defaultOpacity: 1,
    minThickness: 6,
    maxThickness: 40,
  },
};

export const DOODUO_INK_SWATCHES: readonly { hex: string; name: string }[] = [
  { hex: '#25212E', name: 'Charcoal Ink' },
  { hex: '#A83C5B', name: 'Dusty Rose' },
  { hex: '#DF7B97', name: 'Blush Pink' },
  { hex: '#6A5ACD', name: 'Soft Lavender' },
  { hex: '#2E7D60', name: 'Sage Mint' },
  { hex: '#D67F54', name: 'Warm Peach' },
  { hex: '#D49A2A', name: 'Honey Ochre' },
  { hex: '#3B6EA5', name: 'Periwinkle Blue' },
] as const;
