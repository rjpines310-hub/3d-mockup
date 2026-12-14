import type { AtlasIsland, PanelPoint, UvAtlas } from '@loomcad/shared-types';

export function islandForPanel(atlas: UvAtlas, panelId: string): AtlasIsland | undefined {
  return atlas.islands.find((i) => i.panelId === panelId);
}

/** Convert a mesh UV (from a raycast hit) into a panel-local point. Returns null for non-printable islands. */
export function uvToPanelPoint(atlas: UvAtlas, u: number, v: number): PanelPoint | null {
  const ax = u * atlas.sizeCm;
  const ay = (1 - v) * atlas.sizeCm;
  for (const isl of atlas.islands) {
    if (isl.panelId === 'trim') continue;
    if (ax >= isl.left - 0.01 && ax <= isl.left + isl.width + 0.01 && ay >= isl.top - 0.01 && ay <= isl.top + isl.height + 0.01) {
      return { panelId: isl.panelId, x: ax - isl.left - isl.originX, y: ay - isl.top };
    }
  }
  return null;
}

export function panelPointToUv(atlas: UvAtlas, p: PanelPoint): [number, number] | null {
  const isl = islandForPanel(atlas, p.panelId);
  if (!isl) return null;
  return [(isl.left + isl.originX + p.x) / atlas.sizeCm, 1 - (isl.top + p.y) / atlas.sizeCm];
}
