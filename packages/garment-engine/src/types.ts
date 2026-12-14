import type { TubeSweep } from '@loomcad/geometry-engine';
import type { DesignZone, GarmentCategory, PanelId, UvAtlas } from '@loomcad/shared-types';
import type { Vec3 } from '@loomcad/geometry-engine';

export interface GarmentMeshPart {
  /** Grid layout (columns × rows, row-major) for tube-shaped panels such as sleeves. */
  grid?: { cols: number; rows: number };
  /** Trims swept along a garment edge: rebuilt around the moved edge when the cloth deforms. */
  sweep?: TubeSweep;
  id: string;
  /** 'panel' parts are printable and carry the pattern atlas UVs; 'trim' parts are rib/hem details. */
  kind: 'panel' | 'trim';
  panelId: PanelId | null;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  /**
   * Sewn onto another panel's surface (not edge to edge), e.g. a patch pocket: these vertices are held
   * at their built distance from the nearest point of panel `to` during simulation.
   */
  tack?: { vertices: Uint32Array; to: string };
}

export interface PanelInfo {
  id: PanelId;
  name: string;
  width: number;
  height: number;
  minX: number;
  maxX: number;
}

/** Result of building a garment from measurements. Units: cm, Y up, +Z = garment front. */
export interface GarmentBuild {
  templateId: string;
  parts: GarmentMeshPart[];
  atlas: UvAtlas;
  panels: PanelInfo[];
  zones: DesignZone[];
  bounds: { min: Vec3; max: Vec3 };
  /** Construction landmarks in build space (cm): high point shoulder, shoulder tip (wearer's left), neck centres. */
  /** `hangerTip`: end of a standard (~42 cm) hanger on the shoulder line; inside `shoulderTip` on dropped shoulders. */
  anchors?: { hps: Vec3; shoulderTip: Vec3; hangerTip?: Vec3; neckFront: Vec3; neckBack: Vec3 };
  /** Bottoms: waistband top / seam heights, hip half-width (built section) and leg centre offset at the crotch. */
  waist?: { topY: number; seamY: number; hipHalf: number; legX: number; crotchY: number };
  debug?: Record<string, unknown>;
  /** Resolved automatic shape values (sleeve angle in degrees, shoulder drop in cm). */
  shape?: { sleeveAngle: number; shoulderDrop: number };
}

export type TemplateStatus = 'available' | 'planned';

export interface GarmentTemplate {
  id: string;
  name: string;
  category: GarmentCategory;
  status: TemplateStatus;
  description: string;
  /** Milestone in which a planned template's dedicated geometry builder is scheduled. */
  plannedMilestone?: number;
  measurementSchemaId: string | null;
  panels: string[];
  /** Human-readable component list (panels plus trims/hardware) shown in the catalogue. */
  components?: string[];
  /** Recommended fabric (material-engine id): new designs start on it. */
  defaultFabricId: string;
  /** Starting colour when it differs from the fabric's natural colour (e.g. a white chef coat). */
  defaultColorHex?: string;
  constructionNotes: string[];
}
