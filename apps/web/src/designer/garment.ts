/**
 * Garment canvas: when the designer is opened from the garment studio, its page is the garment's
 * pattern sheet (every piece laid out on one canvas). The piece outlines are drawn over the page as
 * a non-printing guide; "Place on garment" cuts the page into the pieces.
 */
import { create } from 'zustand';

export interface GarmentCanvasPiece {
  /** Garment panel id (front, back, sleeve-left, …). */
  id: string;
  label: string;
  /** Outline as an SVG path in page pixels. */
  path: string;
  /** Bounding box of the outline in page pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Fabric colour of the piece (drawn under the design, not printed). */
  color?: string;
  /** Where the piece's box lands on the garment panel: centre and size in panel cm. */
  panel: { x: number; y: number; width: number; height: number };
}

export interface GarmentCanvas {
  /** Stable key (e.g. the garment template) so the same design reopens. */
  key: string;
  name: string;
  width: number;
  height: number;
  pieces: GarmentCanvasPiece[];
}

/** The active garment canvas and the design document it belongs to. */
export const useGarmentCanvas = create<{
  canvas: GarmentCanvas | null;
  docId: string | null;
  /** The embedded designer has keyboard focus (last click was inside it): it owns the shortcuts. */
  active: boolean;
  /** The full-screen designer is open (it shares the editor store with the embedded one). */
  overlayOpen: boolean;
}>(() => ({ canvas: null, docId: null, active: false, overlayOpen: false }));
