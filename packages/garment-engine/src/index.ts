/**
 * @loomcad/garment-engine
 * Garment template registry and pattern-driven 3D garment builders.
 */
import type { DesignDocument, MeasurementValues } from '@loomcad/shared-types';
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { buildTshirt, type TshirtBuildOptions } from './tshirt';
import { buildPants } from './pants';
import { GARMENT_FAMILY, topStyle, type GarmentFamily, type TopStyle } from '@loomcad/pattern-engine';
import { getTemplate, templateStartColor } from './templates';
import type { GarmentBuild } from './types';

export * from './types';
export * from './templates';
export { buildTshirt, type GarmentForm, type TshirtBuildOptions, type GarmentShapeOptions, type GarmentShapeResolved } from './tshirt';
export { buildPants } from './pants';
export { uvToPanelPoint, panelPointToUv, islandForPanel } from './atlas';
export { garmentFamily, isBottomsTemplate, isRibbedTop, GARMENT_FAMILY, type GarmentFamily } from '@loomcad/pattern-engine';

/** A fresh design document for a template (base size M, unisex, in the template's recommended fabric). */
export function defaultDesignDocument(templateId: string): DesignDocument {
  const t = getTemplate(templateId);
  const schemaId = t?.measurementSchemaId ?? 'tshirt-classic';
  return {
    schemaVersion: 1,
    garmentTemplateId: templateId,
    fit: 'unisex',
    size: 'M',
    measurements: gradeMeasurements(schemaId, 'unisex', 'M'),
    unit: 'cm',
    fabricId: t?.defaultFabricId ?? 'cotton-jersey',
    fabricOverrides: {},
    colorHex: t ? templateStartColor(t) : '#f2f2f0',
    layers: [],
    assets: [],
  };
}

export type BuildOptions = Pick<TshirtBuildOptions, 'form' | 'resolution' | 'foldAmount' | 'shape'> & { style?: TopStyle };

/** One builder per family; variants (see GARMENT_FAMILY) reuse their family's with their own measurements. */
const FAMILY_BUILDERS: Record<GarmentFamily, (m: MeasurementValues, o: BuildOptions) => GarmentBuild> = {
  'tshirt-classic': (m, o) => buildTshirt(m, o),
  'hoodie-pullover': (m, o) => buildTshirt(m, { ...o, kind: 'hoodie' }),
  sweatshirt: (m, o) => buildTshirt(m, { ...o, kind: 'sweatshirt' }),
  shorts: (m, o) => buildPants(m, 'shorts', o),
  sweatpants: (m, o) => buildPants(m, 'sweatpants', o),
  joggers: (m, o) => buildPants(m, 'joggers', o),
};

export function hasBuilder(templateId: string): boolean {
  return templateId in GARMENT_FAMILY;
}

export function buildGarment(templateId: string, measurements: MeasurementValues, opts: BuildOptions = {}): GarmentBuild {
  const family = GARMENT_FAMILY[templateId];
  if (!family) throw new Error(`Garment template "${templateId}" has no geometry builder yet`);
  return { ...FAMILY_BUILDERS[family](measurements, { ...opts, style: topStyle(templateId) }), templateId };
}
export { DrapeSimulator, type DrapeOptions, type WindState } from './drape';
export { HumanBody, type HumanPose } from './human';
export { bakeBody, bodyFrame, bodyOffset, bodyScale, seatOnWearer, readGlbMesh, sampleBody, type BakedBody, type BodyMesh, type BodyLandmarks } from './bodyMesh';
export { fabricDrape, type FabricDrape } from './fabricDrape';
