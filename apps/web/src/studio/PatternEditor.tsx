/**
 * 2D pattern editor: every garment piece laid flat (for the T-shirt also the neck ribs) with its artwork.
 *
 * Artwork layers live in panel-local cm (x from the piece centre line, y down from the top), the same
 * coordinates the 3D view uses, so editing here and in 3D are two views of one document: drop, move,
 * resize and rotate artwork on any piece and the garment updates immediately, and vice versa.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ClipboardPaste, Copy, CopyPlus, ImagePlus, Maximize, Minus, Plus, Redo2, Scissors, Trash2, Type, Undo2 } from 'lucide-react';
import { pointInPolygon, type Vec2 } from '@loomcad/geometry-engine';
import { garmentFamily, patternFor, type PatternPiece } from '@loomcad/pattern-engine';
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { defaultSizeFor, handleGeometry, hitTest, resizeFromCorner, rotateKnobLocal, rotateTowards, zoneAt, type HandleKind } from '@loomcad/design-engine';
import type { DesignLayer, LayerTransform, MeasurementValues, PanelPoint } from '@loomcad/shared-types';
import { Button } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useStudio } from './store';
import { bridge } from './bridge';
import { textRaster } from './rasters';
import { INSIDE_DEFAULT } from './clothThickness';
import type { GarmentCanvas } from '@/designer/garment';
import { ACCEPT_ATTR, addTextLayer, importArtworkFiles, placeAsset } from './actions';

const GAP = 7;

interface PlacedPiece {
  piece: PatternPiece;
  /** Sheet position of the piece's local origin (centre line, top). */
  ox: number;
  oy: number;
  label: string;
}

interface RibStrip {
  id: 'rib-front' | 'rib-back';
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function polylineLength(pts: Vec2[]) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return s;
}

/**
 * Any other template: pieces on shelves in pattern order (wearer's right before left, as when laid out
 * face-up), two of the widest pieces per row.
 */
function layoutGeneric(pieces: PatternPiece[]) {
  const order = [...pieces];
  for (let i = 0; i + 1 < order.length; i++)
    if (order[i]!.id.endsWith('-left') && order[i + 1]!.id === order[i]!.id.replace(/-left$/, '-right')) [order[i], order[i + 1]] = [order[i + 1]!, order[i]!];
  const wOf = (p: PatternPiece) => p.bounds.maxX - p.bounds.minX;
  const width = 2 * Math.max(...order.map(wOf)) + GAP;
  const placed: PlacedPiece[] = [];
  let x = 0, y = 0, row = 0;
  for (const p of order) {
    const w = wOf(p), h = p.bounds.maxY - p.bounds.minY;
    if (x > 0 && x + w > width + 0.01) {
      x = 0;
      y += row + GAP;
      row = 0;
    }
    placed.push({ piece: p, ox: x - p.bounds.minX, oy: y - p.bounds.minY, label: p.name });
    x += w + GAP;
    row = Math.max(row, h);
  }
  return { placed, ribs: [] as RibStrip[], width, height: y + row + 6 };
}

function layoutSheet(pieces: PatternPiece[], collarH: number, templateId = 'tshirt-classic') {
  if (garmentFamily(templateId) !== 'tshirt-classic') return layoutGeneric(pieces);
  const byId = (id: string) => pieces.find((p) => p.id === id)!;
  const front = byId('front'), back = byId('back'), sl = byId('sleeve-left'), sr = byId('sleeve-right');
  const bodyW = front.bounds.maxX - front.bounds.minX;
  const colW = Math.max(bodyW, sl.bounds.maxX - sl.bounds.minX);
  const c1 = colW / 2;
  const c2 = colW + GAP + colW / 2;
  const ribH = collarH * 2;
  const rib = (p: PatternPiece) => polylineLength(p.edges.find((e) => e.id === 'neck')!.points);
  const ribs: RibStrip[] = [
    { id: 'rib-front', label: 'Neck rib · front', x: c1 - rib(front) / 2, y: 0, w: rib(front), h: ribH },
    { id: 'rib-back', label: 'Neck rib · back', x: c2 - rib(back) / 2, y: 0, w: rib(back), h: ribH },
  ];
  const sleeveTop = ribH + GAP;
  const sleeveH = Math.max(sl.bounds.maxY, sr.bounds.maxY);
  const bodyTop = sleeveTop + sleeveH + GAP + 2;
  // As seen when the garment is laid out face-up: wearer's right sleeve on the viewer's left.
  const placed: PlacedPiece[] = [
    { piece: sr, ox: c1, oy: sleeveTop - sr.bounds.minY, label: 'Right sleeve' },
    { piece: sl, ox: c2, oy: sleeveTop - sl.bounds.minY, label: 'Left sleeve' },
    { piece: front, ox: c1, oy: bodyTop - front.bounds.minY, label: 'Front' },
    { piece: back, ox: c2, oy: bodyTop - back.bounds.minY, label: 'Back' },
  ];
  const width = 2 * colW + GAP;
  const height = bodyTop + Math.max(front.bounds.maxY, back.bounds.maxY) + 6;
  return { placed, ribs, width, height };
}

/** Page pixels per cm of the designer's pattern-sheet canvas. */
export const PATTERN_CANVAS_PX_PER_CM = 30;

/** The pattern sheet as a designer canvas: every printable piece laid out on one page (pixels). */
export function patternCanvasSpec(measurements: MeasurementValues, colors?: { base: string; panels?: Record<string, string> }, templateId = 'tshirt-classic'): GarmentCanvas {
  const k = PATTERN_CANVAS_PX_PER_CM;
  const sheet = layoutSheet(patternFor(templateId, measurements).pieces, measurements.collarHeight ?? 2, templateId);
  const name = GARMENT_TEMPLATES.find((t) => t.id === templateId)?.name ?? 'Garment';
  return {
    key: templateId,
    name: `${name} print`,
    width: Math.round(sheet.width * k),
    height: Math.round(sheet.height * k),
    pieces: sheet.placed.map((pl) => {
      const b = pl.piece.bounds;
      return {
        id: pl.piece.id,
        label: pl.label,
        color: colors ? colors.panels?.[pl.piece.id] ?? colors.base : undefined,
        path: pathD(pl.piece.outline.map(([x, y]) => [(x + pl.ox) * k, (y + pl.oy) * k] as Vec2)),
        x: (b.minX + pl.ox) * k,
        y: (b.minY + pl.oy) * k,
        w: (b.maxX - b.minX) * k,
        h: (b.maxY - b.minY) * k,
        panel: { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, width: b.maxX - b.minX, height: b.maxY - b.minY },
      };
    }),
  };
}

const pathD = (pts: Vec2[]) => `M${pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join('L')}Z`;

/** Image source for a layer (asset URL, or the rasterised text canvas). */
function useLayerHref(layer: DesignLayer) {
  const assets = useStudio((s) => s.doc.assets);
  const rev = useStudio((s) => s.textRevision);
  return useMemo(() => {
    if (layer.kind === 'image') return assets.find((a) => a.id === layer.assetId)?.url ?? null;
    return textRaster(layer).canvas.toDataURL('image/png');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer.kind === 'image' ? layer.assetId : JSON.stringify([layer.text, layer.fontFamily, layer.fontWeight, layer.italic, layer.color]), assets, rev]);
}

function LayerArt({ layer }: { layer: DesignLayer }) {
  const href = useLayerHref(layer);
  if (!href || !layer.visible) return null;
  const t = layer.transform;
  return (
    <g transform={`translate(${t.x} ${t.y}) rotate(${t.rotation})`} opacity={layer.opacity}>
      <image href={href} x={-t.width / 2} y={-t.height / 2} width={t.width} height={t.height} preserveAspectRatio="none" />
    </g>
  );
}

function PreviewArt({ assetId, at }: { assetId: string; at: PanelPoint }) {
  const asset = useStudio((s) => s.doc.assets.find((a) => a.id === assetId));
  const zones = useStudio((s) => s.build.zones);
  if (!asset) return null;
  const size = defaultSizeFor(asset.width / Math.max(1, asset.height), zoneAt(zones, at));
  return (
    <g transform={`translate(${at.x} ${at.y})`} opacity={0.85}>
      <image href={asset.url} x={-size.width / 2} y={-size.height / 2} width={size.width} height={size.height} preserveAspectRatio="none" />
      <rect x={-size.width / 2} y={-size.height / 2} width={size.width} height={size.height} fill="none" stroke="#4fd1a5" strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
    </g>
  );
}

function SelectionHandles({ layer, cmPerPx, panelH }: { layer: DesignLayer; cmPerPx: number; panelH: number }) {
  const t = layer.transform;
  const g = handleGeometry(t, cmPerPx, panelH);
  const knob = rotateKnobLocal(t, g);
  const hw = t.width / 2, hh = t.height / 2;
  const stroke = { stroke: '#a3c2b0', strokeWidth: 1.5, vectorEffect: 'non-scaling-stroke' as const };
  return (
    <g transform={`translate(${t.x} ${t.y}) rotate(${t.rotation})`} pointerEvents="none">
      <rect x={-hw} y={-hh} width={t.width} height={t.height} fill="none" {...stroke} />
      {!layer.locked && (
        <>
          <line x1={0} y1={g.rotateSide * hh} x2={knob[0]} y2={knob[1]} {...stroke} />
          <circle cx={knob[0]} cy={knob[1]} r={g.handleHalf * 1.1} fill="#fff" {...stroke} />
          {[
            [-hw, -hh],
            [hw, -hh],
            [-hw, hh],
            [hw, hh],
          ].map(([cx, cy], i) => (
            <rect key={i} x={cx! - g.handleHalf} y={cy! - g.handleHalf} width={g.handleHalf * 2} height={g.handleHalf * 2} fill="#fff" {...stroke} />
          ))}
        </>
      )}
      <text x={0} y={g.rotateSide > 0 ? -hh - g.handleHalf * 1.8 : hh + g.handleHalf * 3.6} textAnchor="middle" fontSize={g.handleHalf * 2.4} fill="#a3c2b0">
        {t.width.toFixed(1)} × {t.height.toFixed(1)} cm
      </text>
    </g>
  );
}

interface Manip {
  layerId: string;
  handle: HandleKind;
  start: LayerTransform;
  panelId: string;
  startPointer: [number, number];
  offset: [number, number];
}

export function PatternEditor({ projectId = null }: { projectId?: string | null }) {
  const model = useStudio((s) => s.doc.customModel);
  if (model)
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-[12px] text-muted">
        <p className="max-w-xs">
          {model.name} uses its own UV layout. Place and edit prints on the 3D view.
        </p>
      </div>
    );
  return <PatternSheet projectId={projectId} />;
}

function PatternSheet({ projectId }: { projectId: string | null }) {
  const measurements = useStudio((s) => s.doc.measurements);
  const layers = useStudio((s) => s.doc.layers);
  const colorHex = useStudio((s) => s.doc.colorHex);
  const trimColorHex = useStudio((s) => s.doc.trimColorHex ?? s.doc.colorHex);
  const selectedId = useStudio((s) => s.selectedId);
  const drag = useStudio((s) => s.drag);
  const zones = useStudio((s) => s.build.zones);
  const collarH = measurements.collarHeight ?? 2;

  const templateId = useStudio((s) => s.doc.garmentTemplateId);
  const pieces = useMemo(() => patternFor(templateId, measurements).pieces, [templateId, measurements]);
  const sheet = useMemo(() => layoutSheet(pieces, collarH, templateId), [pieces, collarH, templateId]);
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [cmPerPx, setCmPerPx] = useState(0.1);
  // Piece selection and face are shared with the Garment colour panel.
  const colorPart = useStudio((s) => s.colorPart);
  const ribSelected = colorPart === 'rib';
  const pieceSelected = colorPart && colorPart !== 'rib' ? colorPart : null;
  const setColorPart = (part: string | null) => useStudio.getState().setColorTarget({ part });
  const panelColors = useStudio((s) => s.doc.panelColors);
  const insideBase = useStudio((s) => s.doc.insideColorHex ?? INSIDE_DEFAULT);
  const insideColors = useStudio((s) => s.doc.insidePanelColors);
  // Which face of the fabric the sheet shows and colours.
  const face = useStudio((s) => s.colorFace);
  const setFace = (f: 'outside' | 'inside') => useStudio.getState().setColorTarget({ face: f });
  const inside = face === 'inside';
  const pieceFill = (id: string) => (inside ? insideColors?.[id] ?? insideBase : panelColors?.[id] ?? colorHex);
  const ribFill = inside ? insideColors?.rib ?? insideBase : trimColorHex;
  const manip = useRef<Manip | null>(null);
  const pan = useRef<{ x: number; y: number; view: { x: number; y: number; w: number; h: number }; moved: boolean } | null>(null);

  const fit = { x: -4, y: -4, w: sheet.width + 8, h: sheet.height + 8 };
  const vb = view ?? fit;

  // Keep cm-per-pixel current (handle sizes are defined in screen pixels).
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const update = () => {
      const m = el.getScreenCTM();
      if (m && m.a > 0) setCmPerPx(1 / m.a);
    };
    update();
    // Re-measure once layout has settled (the panel may still be sizing on mount), and on any resize.
    let raf = requestAnimationFrame(() => (update(), (raf = requestAnimationFrame(update))));
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.parentElement) ro.observe(el.parentElement);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [vb.w, vb.h, vb.x, vb.y]);

  /** Client point → sheet cm. */
  const toSheet = (cx: number, cy: number): Vec2 | null => {
    const el = svgRef.current;
    const m = el?.getScreenCTM();
    if (!el || !m) return null;
    const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
    return [p.x, p.y];
  };

  /** Sheet point → the piece under it, in that piece's local cm. */
  const pick = (s: Vec2, onlyPanel?: string): (PanelPoint & { inside: boolean }) | null => {
    for (const pl of sheet.placed) {
      if (onlyPanel && pl.piece.id !== onlyPanel) continue;
      const local: Vec2 = [s[0] - pl.ox, s[1] - pl.oy];
      const inside = pointInPolygon(local, pl.piece.outline);
      if (inside || onlyPanel) return { panelId: pl.piece.id, x: local[0], y: local[1], inside };
    }
    return null;
  };

  // Let the library drag controller drop onto pieces in this editor.
  useEffect(() => {
    bridge.patternPick = (cx, cy) => {
      const el = svgRef.current;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
      const s = toSheet(cx, cy);
      const hit = s ? pick(s) : null;
      return hit && hit.inside ? { panelId: hit.panelId, x: hit.x, y: hit.y } : null;
    };
    return () => {
      bridge.patternPick = null;
    };
  });

  /** Piece under the point; off every piece, the selected layer's piece (its handles may hang past the edge). */
  const pickForHandles = (s: Vec2, selectedId: string | null) => {
    const hit = pick(s);
    if (hit?.inside) return hit;
    const sel = selectedId ? useStudio.getState().doc.layers.find((l) => l.id === selectedId) : undefined;
    return sel ? pick(s, sel.panelId) : null;
  };

  const panelH = (panelId: string) => pieces.find((p) => p.id === panelId)?.bounds.maxY ?? 70;

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    const s = toSheet(e.clientX, e.clientY);
    if (!s) return;
    const st = useStudio.getState();
    const hit = e.button === 0 ? pickForHandles(s, st.selectedId) : null;
    if (hit) {
      const res = hitTest(st.doc.layers, hit, st.selectedId, (l) => handleGeometry(l.transform, cmPerPx, panelH(l.panelId)));
      if (res) {
        const layer = st.doc.layers.find((l) => l.id === res.layerId)!;
        st.select(layer.id);
        if (layer.locked) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        st.beginTx(res.handle === 'move' ? 'Move artwork' : res.handle === 'rotate' ? 'Rotate artwork' : 'Resize artwork');
        manip.current = {
          layerId: layer.id,
          handle: res.handle,
          start: { ...layer.transform },
          panelId: layer.panelId,
          startPointer: [hit.x, hit.y],
          offset: [layer.transform.x - hit.x, layer.transform.y - hit.y],
        };
        return;
      }
    }
    // Empty area: pan (and a click without movement clears the selection).
    e.currentTarget.setPointerCapture(e.pointerId);
    pan.current = { x: e.clientX, y: e.clientY, view: vb, moved: false };
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const m = manip.current;
    if (m) {
      const st = useStudio.getState();
      const s = toSheet(e.clientX, e.clientY);
      if (!s) return;
      if (m.handle === 'move') {
        // Moving onto another piece re-homes the artwork there (like dragging across a seam in 3D).
        const over = pick(s);
        if (over && over.inside && over.panelId !== m.panelId) {
          m.panelId = over.panelId;
          st.updateTx((d) => ({
            ...d,
            layers: d.layers.map((l) =>
              l.id === m.layerId ? { ...l, panelId: over.panelId, zoneId: zoneAt(zones, over)?.id ?? null, transform: { ...l.transform, x: r2(over.x + m.offset[0]), y: r2(over.y + m.offset[1]) } } : l,
            ),
          }));
          return;
        }
        const p = pick(s, m.panelId)!;
        const x = r2(p.x + m.offset[0]);
        const y = r2(p.y + m.offset[1]);
        st.updateTx((d) => ({ ...d, layers: d.layers.map((l) => (l.id === m.layerId ? { ...l, zoneId: zoneAt(zones, { panelId: m.panelId, x, y })?.id ?? l.zoneId, transform: { ...l.transform, x, y } } : l)) }));
        return;
      }
      const p = pick(s, m.panelId)!;
      const layer = st.doc.layers.find((l) => l.id === m.layerId);
      if (!layer) return;
      const t = m.handle === 'rotate' ? rotateTowards(m.start, m.startPointer, p.x, p.y, e.shiftKey ? 15 : 0) : resizeFromCorner(m.start, m.handle, p.x, p.y, e.shiftKey ? !layer.lockAspect : layer.lockAspect);
      st.updateTx((d) => ({ ...d, layers: d.layers.map((l) => (l.id === m.layerId ? { ...l, transform: t } : l)) }));
      return;
    }
    const pn = pan.current;
    if (pn) {
      const dx = e.clientX - pn.x, dy = e.clientY - pn.y;
      if (Math.hypot(dx, dy) > 3) pn.moved = true;
      if (pn.moved) setView({ ...pn.view, x: pn.view.x - dx * cmPerPx, y: pn.view.y - dy * cmPerPx });
      return;
    }
    // hover cursor
    const s = toSheet(e.clientX, e.clientY);
    const st = useStudio.getState();
    const hit = s ? pickForHandles(s, st.selectedId) : null;
    const res = hit ? hitTest(st.doc.layers, hit, st.selectedId, (l) => handleGeometry(l.transform, cmPerPx, panelH(l.panelId))) : null;
    e.currentTarget.style.cursor = res ? CURSORS[res.handle] : 'grab';
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (manip.current) {
      useStudio.getState().endTx();
      manip.current = null;
    } else if (pan.current && !pan.current.moved) {
      useStudio.getState().select(null);
      // A click (no drag) on a piece selects the piece for colouring.
      const s = toSheet(e.clientX, e.clientY);
      const hit = s ? pick(s) : null;
      setColorPart(hit?.inside ? hit.panelId : null);
    }
    pan.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
  };

  const onWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    const s = toSheet(e.clientX, e.clientY);
    if (!s) return;
    const k = Math.exp(e.deltaY * 0.0012);
    const w = Math.min(fit.w * 3, Math.max(8, vb.w * k));
    const h = (vb.h / vb.w) * w;
    setView({ x: s[0] - ((s[0] - vb.x) * w) / vb.w, y: s[1] - ((s[1] - vb.y) * h) / vb.h, w, h });
  };
  const zoom = (k: number) => setView({ x: vb.x + (vb.w * (1 - k)) / 2, y: vb.y + (vb.h * (1 - k)) / 2, w: vb.w * k, h: vb.h * k });

  const selected = layers.find((l) => l.id === selectedId) ?? null;
  const st = useStudio.getState;
  const placeIn = (zoneId: string) => {
    const z = zones.find((x) => x.id === zoneId);
    if (!z || !selected) return;
    const aspect = selected.transform.height / Math.max(selected.transform.width, 1e-6);
    st().commit('Place artwork', (d) => ({
      ...d,
      layers: d.layers.map((l) => (l.id === selected.id ? { ...l, panelId: z.panelId, zoneId: z.id, transform: { ...l.transform, x: z.anchor.x, y: z.anchor.y, width: z.defaultWidth, height: z.defaultWidth * aspect } } : l)),
    }));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DesignTools projectId={projectId} target={pieceSelected} />
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2 text-[11px]">
        {selected ? (
          <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
            <span className="mr-1 shrink-0 text-faint">Place at</span>
            {zones.map((z) => (
              <Button key={z.id} size="xs" variant="ghost" onClick={() => placeIn(z.id)} className={cn('shrink-0', selected.zoneId === z.id && 'text-accent')}>
                {z.name}
              </Button>
            ))}
          </div>
        ) : pieceSelected ? (
          <label className="flex items-center gap-2 text-muted">
            {sheet.placed.find((p) => p.piece.id === pieceSelected)?.label ?? 'Piece'} {inside ? 'inside' : 'colour'}
            <input
              type="color"
              value={pieceFill(pieceSelected)}
              onChange={(e) => (inside ? st().setInsidePanelColor(pieceSelected, e.target.value) : st().setPanelColor(pieceSelected, e.target.value))}
              className="size-6"
            />
            <Button size="xs" variant="ghost" onClick={() => (inside ? st().setInsidePanelColor(pieceSelected, null) : st().setPanelColor(pieceSelected, null))}>
              {inside ? 'Reset' : 'Match body'}
            </Button>
          </label>
        ) : ribSelected ? (
          <label className="flex items-center gap-2 text-muted">
            Neck rib {inside ? 'inside' : 'colour'}
            <input type="color" value={ribFill} onChange={(e) => (inside ? st().setInsidePanelColor('rib', e.target.value) : st().setTrimColor(e.target.value))} className="size-6" />
            <Button size="xs" variant="ghost" onClick={() => (inside ? st().setInsidePanelColor('rib', null) : st().setTrimColor(null))}>
              {inside ? 'Reset' : 'Match body'}
            </Button>
          </label>
        ) : (
          <span className="truncate text-faint">{inside ? 'Inside · click a piece to colour its inside' : 'Drop artwork on any piece · click a piece to colour it'}</span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <div className="mr-1 flex rounded-md border border-border p-0.5" data-testid="pattern-face">
            {(['outside', 'inside'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFace(f)}
                className={cn('rounded px-1.5 py-0.5 text-[11px] capitalize', face === f ? 'bg-accent/15 text-fg' : 'text-muted hover:text-fg')}
              >
                {f}
              </button>
            ))}
          </div>
          <Button size="icon-xs" variant="ghost" title="Zoom out" onClick={() => zoom(1.25)}>
            <Minus />
          </Button>
          <Button size="icon-xs" variant="ghost" title="Zoom in" onClick={() => zoom(0.8)}>
            <Plus />
          </Button>
          <Button size="icon-xs" variant="ghost" title="Fit all pieces" onClick={() => setView(null)}>
            <Maximize />
          </Button>
        </div>
      </div>
      <svg
        ref={svgRef}
        data-testid="pattern-editor"
        className="min-h-0 flex-1 touch-none select-none bg-[#0d1511]"
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
      >
        <defs>
          {sheet.placed.map((pl) => (
            <clipPath key={pl.piece.id} id={`clip-${pl.piece.id}`}>
              <path d={pathD(pl.piece.outline)} />
            </clipPath>
          ))}
        </defs>
        {sheet.ribs.map((r) => (
          <g key={r.id} onPointerDown={(e) => { e.stopPropagation(); st().select(null); setColorPart('rib'); }} style={{ cursor: 'pointer' }}>
            <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={ribFill} stroke={ribSelected ? '#a3c2b0' : '#34463c'} strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <text x={r.x + r.w / 2} y={r.y + r.h + 13 * cmPerPx} textAnchor="middle" fontSize={11 * cmPerPx} fill="#94a198">
              {r.label}
            </text>
          </g>
        ))}
        {sheet.placed.map((pl) => {
          const pieceLayers = layers.filter((l) => l.panelId === pl.piece.id);
          const showPreview = drag?.assetId && drag.hit && drag.hit.panelId === pl.piece.id;
          const b = pl.piece.bounds;
          return (
            <g key={pl.piece.id} transform={`translate(${pl.ox} ${pl.oy})`} data-piece={pl.piece.id}>
              <path d={pathD(pl.piece.cutLine)} fill="none" stroke="#2d323b" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
              <path d={pathD(pl.piece.outline)} fill={pieceFill(pl.piece.id)} stroke={pieceSelected === pl.piece.id ? '#a3c2b0' : '#45594d'} strokeWidth={pieceSelected === pl.piece.id ? 2 : 1} vectorEffect="non-scaling-stroke" />
              <g clipPath={`url(#clip-${pl.piece.id})`} opacity={inside ? 0.12 : 1}>
                {pieceLayers.map((l) => (
                  <LayerArt key={l.id} layer={l} />
                ))}
                {showPreview && <PreviewArt assetId={drag!.assetId!} at={drag!.hit!} />}
              </g>
              <line x1={0} y1={b.minY + 1} x2={0} y2={b.maxY - 1} stroke="#000" strokeOpacity={0.12} strokeWidth={1} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />
              {selected && selected.panelId === pl.piece.id && <SelectionHandles layer={selected} cmPerPx={cmPerPx} panelH={b.maxY} />}
              <text x={0} y={b.maxY + 15 * cmPerPx} textAnchor="middle" fontSize={12 * cmPerPx} fill="#94a198" pointerEvents="none">
                {pl.label} · {(b.maxX - b.minX).toFixed(0)} × {(b.maxY - b.minY).toFixed(0)} cm
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Artwork tools: add text or images, clipboard, order, undo. New artwork goes on the chosen piece. */
function DesignTools({ projectId, target }: { projectId: string | null; target: string | null }) {
  const sel = useStudio((s) => (s.selectedId ? s.doc.layers.find((l) => l.id === s.selectedId) ?? null : null));
  const clip = useStudio((s) => !!s.clipboard);
  const canUndo = useStudio((s) => s.past.length > 0);
  const canRedo = useStudio((s) => s.future.length > 0);
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const st = useStudio.getState;
  const piece = target ?? undefined;
  const tool = (title: string, icon: React.ReactNode, onClick: () => void, disabled = false) => (
    <Button size="icon-xs" variant="ghost" title={title} aria-label={title} onClick={onClick} disabled={disabled}>
      {icon}
    </Button>
  );
  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    const r = await importArtworkFiles(Array.from(files), projectId);
    r.added.forEach((a) => placeAsset(a.id, undefined, piece));
    if (r.errors.length) setError(r.errors[0]!);
  };
  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border px-2" data-testid="design-tools">
      <Button size="xs" variant="ghost" title="Add text" onClick={() => addTextLayer('Your text', 'Inter', '#111111', piece)}>
        <Type /> Text
      </Button>
      <Button size="xs" variant="ghost" title="Add image" onClick={() => fileRef.current?.click()}>
        <ImagePlus /> Image
      </Button>
      <input ref={fileRef} type="file" accept={ACCEPT_ATTR} multiple className="hidden" onChange={(e) => (void onFiles(e.target.files), (e.target.value = ''))} />
      <div className="mx-1 h-4 w-px bg-border" />
      {tool('Copy (Ctrl+C)', <Copy />, () => sel && st().copyLayer(sel.id), !sel)}
      {tool('Cut (Ctrl+X)', <Scissors />, () => sel && st().cutLayer(sel.id), !sel)}
      {tool('Paste (Ctrl+V)', <ClipboardPaste />, () => st().pasteLayer(), !clip)}
      {tool('Duplicate (Ctrl+D)', <CopyPlus />, () => sel && st().duplicateLayer(sel.id), !sel)}
      {tool('Delete (Del)', <Trash2 />, () => sel && st().deleteLayer(sel.id), !sel)}
      <div className="mx-1 h-4 w-px bg-border" />
      {tool('Bring forward', <ArrowUp />, () => sel && st().reorder(sel.id, 'up'), !sel)}
      {tool('Send backward', <ArrowDown />, () => sel && st().reorder(sel.id, 'down'), !sel)}
      <div className="mx-1 h-4 w-px bg-border" />
      {tool('Undo (Ctrl+Z)', <Undo2 />, () => st().undo(), !canUndo)}
      {tool('Redo (Ctrl+Shift+Z)', <Redo2 />, () => st().redo(), !canRedo)}
      {error && <span className="ml-2 truncate text-[11px] text-danger">{error}</span>}
    </div>
  );
}

const CURSORS: Record<HandleKind, string> = { move: 'move', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', rotate: 'alias' };

function r2(v: number) {
  return Math.round(v * 100) / 100;
}
