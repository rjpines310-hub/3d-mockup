/**
 * @loomcad/shared-types
 * Framework-agnostic contracts shared by engines, API and web app.
 * All lengths are centimetres unless a field explicitly says otherwise.
 */

// ───────────────────────────── Units & sizing ─────────────────────────────

export type Unit = 'cm' | 'in';
export const SIZE_CODES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'] as const;
export type SizeCode = (typeof SIZE_CODES)[number];
export type FitProfile = 'mens' | 'womens' | 'unisex';
/** Silhouette: regular set-in fit or boxy (wide body, dropped shoulders, wide sleeves). */
export type GarmentCut = 'regular' | 'boxy' | 'oversized';

/** 3D shape controls (act on the built geometry; null/undefined = automatic). */
export interface GarmentShape {
  /** Sleeve angle below horizontal, degrees. */
  sleeveAngle?: number | null;
  /** Shoulder corner bend over the arm, cm. */
  shoulderDrop?: number | null;
  /** Fold depth multiplier (1 = as the fabric dictates). */
  drapeIntensity?: number;
}

// ───────────────────────────── Garments ─────────────────────────────

export type GarmentCategory =
  | 'tops'
  | 'outerwear'
  | 'bottoms'
  | 'full-body'
  | 'sportswear'
  | 'uniforms'
  | 'accessories';

/** Pattern panel identifiers are garment-specific strings, e.g. "front", "sleeve-left". */
export type PanelId = string;

/**
 * Panel-local coordinate system used for artwork placement:
 *   x = 0 on the panel centre line, +x to the viewer's right when looking at the panel from outside
 *   y = 0 at the top reference line of the panel (HPS for bodies, cap top for sleeves), +y downward
 */
export interface PanelPoint {
  panelId: PanelId;
  x: number;
  y: number;
}

/** Axis-aligned rectangle in panel-local cm. */
export interface PanelRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DesignZone {
  id: string;
  name: string;
  panelId: PanelId;
  /** Printable bounds in panel-local cm. */
  bounds: PanelRect;
  /** Recommended default artwork width (cm) for this zone. */
  defaultWidth: number;
  /** Recommended default centre for drop-in placement. */
  anchor: { x: number; y: number };
}

/** Rectangle of the UV atlas occupied by one panel, in atlas cm (y downward from atlas top). */
export interface AtlasIsland {
  panelId: PanelId;
  left: number;
  top: number;
  width: number;
  height: number;
  /** Offset of the panel centre line (x = 0) from `left`. */
  originX: number;
}

export interface UvAtlas {
  /** Edge length of the square atlas in cm. UV (0..1) spans this many cm on both axes. */
  sizeCm: number;
  islands: AtlasIsland[];
}

// ───────────────────────────── Measurements ─────────────────────────────

export interface MeasurementDefinition {
  key: string;
  label: string;
  description: string;
  /** Which kind of measurement this is. */
  kind: 'finished' | 'body' | 'construction';
  min: number;
  max: number;
  /** Increment applied per size step when grading from the base size. */
  gradeStep: number;
  /** Group for UI organisation. */
  group: string;
}

export type MeasurementValues = Record<string, number>;

export interface MeasurementIssue {
  key: string;
  severity: 'error' | 'warning';
  message: string;
}

// ───────────────────────────── Materials ─────────────────────────────

export type FabricTextureKind = 'jersey' | 'terry' | 'fleece' | 'plain-weave' | 'twill' | 'mesh' | 'rib' | 'satin' | 'canvas' | 'smooth';

/** Properties that only influence rendering. */
export interface FabricVisualProperties {
  roughness: number; // 0..1
  sheen: number; // 0..1
  sheenRoughness: number; // 0..1
  normalStrength: number; // 0..2
  textureKind: FabricTextureKind;
  /** Physical size of one texture tile, cm. */
  textureScaleCm: number;
  /** 0 = opaque. Used for mesh/sheer fabrics. */
  transparency: number;
  specular: number; // 0..1
}

/** Properties consumed by the (future) cloth solver and tech packs. */
export interface FabricPhysicalProperties {
  gsm: number; // g/m²
  thicknessMm: number;
  stretchPercent: number; // max elongation weft
  elasticity: number; // 0..1 recovery
  stiffness: number; // 0..1 bending stiffness
  drape: number; // 0..1 (1 = very fluid)
  friction: number; // 0..1
}

export interface Fabric {
  id: string;
  name: string;
  composition: string;
  description: string;
  defaultColor: string;
  visual: FabricVisualProperties;
  physical: FabricPhysicalProperties;
  /** Garment categories this fabric is commonly used for. */
  compatibleCategories: GarmentCategory[];
}

// ───────────────────────────── Design layers ─────────────────────────────

export type PrintTechnique = 'screen-print' | 'dtg' | 'dtf' | 'embroidery' | 'heat-transfer' | 'sublimation';

export interface LayerTransform {
  /** Centre of the artwork in panel-local cm. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Clockwise degrees as seen from outside the garment. */
  rotation: number;
}

export interface ArtworkAsset {
  id: string;
  name: string;
  /** URL usable by the browser (object URL, data URL or API URL). */
  url: string;
  mimeType: string;
  width: number;
  height: number;
}

interface DesignLayerBase {
  id: string;
  name: string;
  /** "all-over" for pattern-print layers that cover a whole panel (a Premium feature). */
  print?: 'placement' | 'all-over';
  panelId: PanelId;
  zoneId: string | null;
  transform: LayerTransform;
  opacity: number;
  visible: boolean;
  locked: boolean;
  lockAspect: boolean;
  technique: PrintTechnique;
}

export interface ImageLayer extends DesignLayerBase {
  kind: 'image';
  assetId: string;
}

export interface TextLayer extends DesignLayerBase {
  kind: 'text';
  text: string;
  fontFamily: string;
  fontWeight: number;
  italic: boolean;
  color: string;
}

export type DesignLayer = ImageLayer | TextLayer;

/** The persisted, versionable design document for one garment in a project. */
/** An imported 3D garment model (GLB). `url` is an API file URL, or `idb:<id>` for a browser-stored file. */
export interface CustomModelRef {
  url: string;
  name: string;
  /** Measurements the model was imported at: changing the measurements reshapes it from these. */
  base?: MeasurementValues;
}

export interface DesignDocument {
  schemaVersion: 1;
  garmentTemplateId: string;
  fit: FitProfile;
  size: SizeCode | 'custom';
  cut?: GarmentCut;
  shape?: GarmentShape;
  measurements: MeasurementValues;
  unit: Unit;
  fabricId: string;
  fabricOverrides: Partial<FabricVisualProperties & FabricPhysicalProperties>;
  colorHex: string;
  /** Neck rib and cuff colour; defaults to the body colour. */
  trimColorHex?: string;
  /** Inside of the garment; independent of the outside colours. */
  insideColorHex?: string;
  /** Per-piece inside colours (piece id or 'rib'); fall back to `insideColorHex`. */
  insidePanelColors?: Record<string, string>;
  /** Per-piece colour overrides (front, back, sleeve-left, sleeve-right); others use `colorHex`. */
  panelColors?: Record<string, string>;
  /** Planned order quantity (pieces) — drives print-method advice. */
  orderQuantity?: number;
  layers: DesignLayer[];
  assets: ArtworkAsset[];
  /** Imported 3D model used instead of the parametric garment (fixed shape). */
  customModel?: CustomModelRef;
  /** Reference model (e.g. AI-generated GLB): the parametric garment is proportioned and coloured from it. */
  referenceModel?: CustomModelRef;
}

// ───────────────────────────── Auth / orgs / API DTOs ─────────────────────────────

export const ORG_ROLES = ['OWNER', 'ADMIN', 'DESIGNER', 'VIEWER'] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export type Permission =
  | 'org:manage'
  | 'org:members'
  | 'project:create'
  | 'project:write'
  | 'project:delete'
  | 'project:read';

export const ROLE_PERMISSIONS: Record<OrgRole, readonly Permission[]> = {
  OWNER: ['org:manage', 'org:members', 'project:create', 'project:write', 'project:delete', 'project:read'],
  ADMIN: ['org:members', 'project:create', 'project:write', 'project:delete', 'project:read'],
  DESIGNER: ['project:create', 'project:write', 'project:read'],
  VIEWER: ['project:read'],
};

export function roleHasPermission(role: OrgRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export type AccountType = 'INDIVIDUAL' | 'BRAND' | 'MANUFACTURER';
export type PlatformRole = 'USER' | 'SUPPORT' | 'ADMIN';

export interface UserDto {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  accountType: AccountType;
  platformRole: PlatformRole;
  onboarded: boolean;
  hasPassword: boolean;
  avatarUrl: string | null;
}

export interface MembershipDto {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: OrgRole;
}

export interface SessionDto {
  user: UserDto;
  memberships: MembershipDto[];
}

export type ProjectStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'ARCHIVED';

export interface ProjectSummaryDto {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  garmentTemplateId: string;
  category: string | null;
  thumbnailUrl: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: { id: string; name: string };
}

export interface ProjectDetailDto extends ProjectSummaryDto {
  document: DesignDocument | null;
  versionCount: number;
}

export interface ProjectVersionDto {
  id: string;
  number: number;
  label: string | null;
  createdAt: string;
  createdBy: { id: string; name: string };
}

export interface OrgMemberDto {
  userId: string;
  name: string;
  email: string;
  role: OrgRole;
  joinedAt: string;
}
