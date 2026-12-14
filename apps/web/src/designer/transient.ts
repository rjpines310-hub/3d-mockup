/** Short-lived editor UI state that is not part of the document or its history. */
import { create } from 'zustand';
import type { Vec } from '@loomcad/canvas-engine';

export interface ContextMenuState {
  x: number;
  y: number;
}

interface TransientState {
  menu: ContextMenuState | null;
  perspective: { nodeId: string; quad: Vec[] } | null;
  penAnchors: { x: number; y: number; inX: number; inY: number; outX: number; outY: number }[];
  shortcutsOpen: boolean;
  exportOpen: boolean;
  versionsOpen: boolean;
  newOpen: boolean;
  set(p: Partial<Omit<TransientState, 'set'>>): void;
}

export const useTransient = create<TransientState>()((set) => ({
  menu: null,
  perspective: null,
  penAnchors: [],
  shortcutsOpen: false,
  exportOpen: false,
  versionsOpen: false,
  newOpen: false,
  set: (p) => set(p),
}));
