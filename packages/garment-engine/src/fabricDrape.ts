/**
 * Maps a fabric's physical properties to how the garment hangs and moves.
 *
 * Rules of thumb (normalised so mid-weight cotton jersey ≈ the hand-tuned defaults):
 * - fluid fabrics (high drape, low stiffness) fold more and swing further when the garment turns;
 * - stiff fabrics hold their shape: shallow folds, strong return, little sway;
 * - heavier fabrics (GSM) respond less to air: slower, smaller wind flutter and less air damping,
 *   so they carry momentum and settle with a heavier, slower swing.
 */

export interface FabricDrape {
  /** Static fold depth multiplier for the garment build. */
  foldAmount: number;
  /** Simulator options (goal-shape mode). */
  sim: { goal: { near: number; far: number }; bendStiffness: number; damping: number };
  /** Multiplier on wind acceleration (air force per unit mass). */
  windScale: number;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const REF_GSM = 190;

export function fabricDrape(p: { gsm: number; stiffness: number; drape: number }): FabricDrape {
  const gsm = clamp(p.gsm, 40, 600);
  const stiff = clamp(p.stiffness, 0, 1);
  const fluid = clamp(p.drape, 0, 1);
  const massRatio = gsm / REF_GSM;
  // Return spring (1/s² = k/m): bending stiffness resists the swing, mass slows it down.
  const far = clamp((18 + 340 * Math.pow(stiff, 1.1) * (1.2 - fluid)) / Math.pow(massRatio, 0.25), 12, 280);
  const near = clamp(240 + 320 * stiff, 240, 560);
  return {
    foldAmount: clamp(0.65 + 0.6 * fluid - 0.2 * stiff, 0.75, 1.3),
    sim: {
      goal: { near, far },
      bendStiffness: clamp(0.05 + 0.9 * stiff, 0.05, 0.95),
      // Internal friction (stiff fabrics stop quickly) plus air drag per unit mass (light fabrics).
      damping: clamp(0.5 + 0.4 * stiff + 18 / gsm, 0.5, 0.95),
    },
    windScale: clamp(1 / massRatio, 0.3, 2.5),
  };
}
