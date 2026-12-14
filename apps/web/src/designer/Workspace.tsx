/**
 * The editing canvas: zoom/pan, hit testing, selection and transform handles, drawing tools, raster
 * strokes, smart guides, rulers, guides, grid and on-canvas text editing.
 */
import { GarmentOverlay, GarmentUnderlay } from './GarmentOverlay';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  HANDLES,
  ancestorsMatrix,
  apply,
  boundsOf,
  createPath,
  createShape,
  createText,
  findNode,
  freehandToAnchors,
  handleUnit,
  invert,
  isEffectivelyLocked,
  isEffectivelyVisible,
  locate,
  moveBy,
  mul,
  nodeCorners,
  pointInPolygon,
  rectsIntersect,
  resizeBox,
  resizeNode,
  rotateInParent,
  rotateNodes,
  rotationAngle,
  scaleSelection,
  selectionBounds,
  snapAngle,
  snapBox,
  snapTargets,
  snapValue,
  solid,
  topLevelSelection,
  updateNode,
  normalizeAncestors,
  duplicateNodes,
  worldBounds,
  worldCorners,
  worldMatrix,
  localMatrix,
  type DesignNode,
  type Handle,
  type Mat,
  type Page,
  type Rect,
  type ShapeKind,
  type Vec,
} from '@loomcad/canvas-engine';
import { cn } from '@/lib/utils';
import { PageSvg } from './render/PageSvg';
import { editorContext, importImages, placeImage } from './io';
import { currentPage, useDesigner, type DesignerState, type ToolId } from './store';
import { useTransient } from './transient';
import {
  PIXEL_TOOLS,
  StrokeSession,
  bucketFill,
  createPaintLayer,
  gradientFill,
  hasCloneSource,
  rasterTarget,
  sampleColor,
  selectPixels,
  setCloneSource,
  type RasterTarget,
} from './raster';
import { fontString, layoutText } from './text';
import { ContextToolbar } from './panels/ContextToolbar';

const RULER = 20;
const HANDLE_R = 5;
const SHAPE_TOOLS: Partial<Record<ToolId, ShapeKind>> = { rect: 'rect', ellipse: 'ellipse', triangle: 'triangle', polygon: 'polygon', star: 'star', line: 'line', arrow: 'arrow' };

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; px: number; py: number }
  | { kind: 'move'; start: Vec; nodes: DesignNode[]; ids: string[]; box: Rect; targets: ReturnType<typeof snapTargets>; moved: boolean; dup: boolean }
  | { kind: 'resize'; handle: Handle; nodes: DesignNode[]; ids: string[]; box: Rect; single: { node: DesignNode; parent: Mat } | null; targets: ReturnType<typeof snapTargets> }
  | { kind: 'rotate'; centre: Vec; start: Vec; nodes: DesignNode[]; ids: string[]; single: { node: DesignNode; parent: Mat } | null }
  | { kind: 'marquee'; start: Vec; cur: Vec; additive: boolean; pixel: RasterTarget | null; mode: 'replace' | 'add' | 'subtract' }
  | { kind: 'lasso'; pts: Vec[]; additive: boolean; pixel: RasterTarget | null; mode: 'replace' | 'add' | 'subtract' }
  | { kind: 'shape'; shape: ShapeKind; start: Vec; cur: Vec }
  | { kind: 'pencil'; pts: Vec[] }
  | { kind: 'pen-drag'; index: number }
  | { kind: 'stroke'; session: StrokeSession | null; pending: Vec[]; label: string; ended: boolean }
  | { kind: 'gradient'; start: Vec; cur: Vec }
  | { kind: 'guide'; axis: 'v' | 'h'; index: number | null; pos: number }
  | { kind: 'persp'; corner: number };

export function Workspace() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const page = useDesigner((s) => currentPage(s));
  const doc = useDesigner((s) => s.doc);
  const view = useDesigner((s) => s.view);
  const tool = useDesigner((s) => s.tool);
  const revision = useDesigner((s) => s.revision);
  const fitNonce = useDesigner((s) => s.fitNonce);
  const settings = useDesigner((s) => s.settings);
  const editingTextId = useDesigner((s) => s.editingTextId);
  const gesture = useRef<Gesture | null>(null);
  const [, force] = useState(0);
  const rerender = () => force((x) => x + 1);
  const [hover, setHover] = useState<string | null>(null);
  const [cursorLabel, setCursorLabel] = useState<{ x: number; y: number; text: string } | null>(null);
  const [live, setLive] = useState<{ nodeId: string; canvas: HTMLCanvasElement; kind: 'pixels' | 'mask' } | null>(null);
  const space = useRef(false);
  const [spaceDown, setSpaceDown] = useState(false);

  // ── size + fit ──
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const fit = useCallback(() => {
    const p = currentPage(useDesigner.getState());
    const pad = 64 + RULER;
    const zoom = Math.max(0.02, Math.min(4, (size.w - pad * 2) / p.width, (size.h - pad * 2) / p.height));
    useDesigner.getState().setView({ zoom, panX: (size.w - p.width * zoom) / 2 + RULER / 2, panY: (size.h - p.height * zoom) / 2 + RULER / 2 });
  }, [size.w, size.h]);
  useEffect(() => {
    if (size.w > 50 && size.h > 50) fit();
  }, [fitNonce, fit, size.w > 50 && size.h > 50]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── space-to-pan ──
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target as HTMLElement).closest('input, textarea, [contenteditable=true]')) {
        if (!space.current) {
          space.current = true;
          setSpaceDown(true);
        }
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        space.current = false;
        setSpaceDown(false);
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const toPage = useCallback(
    (clientX: number, clientY: number): Vec => {
      const r = ref.current!.getBoundingClientRect();
      const v = useDesigner.getState().view;
      return { x: (clientX - r.left - v.panX) / v.zoom, y: (clientY - r.top - v.panY) / v.zoom };
    },
    [],
  );
  const toScreen = (p: Vec): Vec => ({ x: p.x * view.zoom + view.panX, y: p.y * view.zoom + view.panY });

  // ── wheel: zoom at cursor (Ctrl/⌘ or pinch), otherwise pan ──
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = useDesigner.getState();
      const v = s.view;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const mx = e.clientX - r.left, my = e.clientY - r.top;
        const zoom = Math.max(0.02, Math.min(32, v.zoom * Math.exp(-e.deltaY * 0.0022)));
        s.setView({ zoom, panX: mx - ((mx - v.panX) / v.zoom) * zoom, panY: my - ((my - v.panY) / v.zoom) * zoom });
      } else {
        s.setView({ panX: v.panX - (e.shiftKey ? e.deltaY : e.deltaX), panY: v.panY - (e.shiftKey ? 0 : e.deltaY) });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ── hit testing ──
  const scopeNodes = (s: DesignerState): DesignNode[] => {
    const nodes = currentPage(s).nodes;
    if (s.enteredGroupId) {
      const g = findNode(nodes, s.enteredGroupId);
      if (g?.type === 'group') return g.children;
    }
    return nodes;
  };
  const hitTest = (p: Vec, deep: boolean): string | null => {
    const s = useDesigner.getState();
    const nodes = currentPage(s).nodes;
    const tol = 4 / s.view.zoom;
    const hitsNode = (n: DesignNode, parent: Mat) => {
      const c = nodeCorners(n, parent);
      if (pointInPolygon(p, c)) return true;
      // Thin boxes (lines): accept within a few screen px.
      const b = boundsOf(c);
      return (b.width < tol * 3 || b.height < tol * 3) && p.x >= b.x - tol && p.x <= b.x + b.width + tol && p.y >= b.y - tol && p.y <= b.y + b.height + tol;
    };
    const search = (list: DesignNode[], parent: Mat): string | null => {
      for (let i = list.length - 1; i >= 0; i--) {
        const n = list[i]!;
        if (!n.visible) continue;
        if (n.type === 'group' && (deep || n.id === s.enteredGroupId) && !n.smart) {
          const inner = search(n.children, mul(parent, localMatrix(n)));
          if (inner) return inner;
          continue;
        }
        if (hitsNode(n, parent)) return n.locked ? null : n.id;
      }
      return null;
    };
    if (s.enteredGroupId) {
      const loc = locate(nodes, s.enteredGroupId);
      if (loc && loc.node.type === 'group') {
        const r = search(loc.node.children, mul(ancestorsMatrix(loc.ancestors), localMatrix(loc.node)));
        if (r) return r;
      }
    }
    const r = search(nodes, [1, 0, 0, 1, 0, 0]);
    if (r && !deep && s.enteredGroupId) {
      // Clicking outside the entered group exits it.
      const loc = locate(nodes, r);
      if (!loc?.ancestors.some((a) => a.id === s.enteredGroupId)) s.enterGroup(null);
    }
    if (r && isEffectivelyLocked(nodes, r)) return null;
    return r;
  };

  // ── selection geometry (screen space) ──
  const sel = useDesigner((s) => s.selection);
  const nodes = page.nodes;
  const selIds = useMemo(() => topLevelSelection(nodes, sel).filter((id) => isEffectivelyVisible(nodes, id)), [nodes, sel]);
  const single = selIds.length === 1 ? findNode(nodes, selIds[0]!) : null;
  const frame = useMemo(() => {
    if (!selIds.length) return null;
    if (selIds.length === 1) {
      const c = worldCorners(nodes, selIds[0]!);
      return { corners: c, rotated: true };
    }
    const b = selectionBounds(nodes, selIds)!;
    return { corners: [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }], rotated: false };
  }, [nodes, selIds]);
  const locked = single ? isEffectivelyLocked(nodes, single.id) : false;

  const handlePoints = (corners: Vec[]) => {
    const [tl, tr, br, bl] = corners as [Vec, Vec, Vec, Vec];
    const lerp = (a: Vec, b: Vec, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const map: Record<Handle, Vec> = { nw: tl, n: lerp(tl, tr, 0.5), ne: tr, e: lerp(tr, br, 0.5), se: br, s: lerp(bl, br, 0.5), sw: bl, w: lerp(tl, bl, 0.5) };
    const topMid = map.n;
    const up = { x: tl.x - bl.x, y: tl.y - bl.y };
    const len = Math.hypot(up.x, up.y) || 1;
    const k = 26 / view.zoom;
    const rot = { x: topMid.x + (up.x / len) * k, y: topMid.y + (up.y / len) * k };
    return { map, rot };
  };

  const handleAt = (client: Vec): Handle | 'rotate' | null => {
    if (!frame || locked) return null;
    const r = ref.current!.getBoundingClientRect();
    const sp = { x: client.x - r.left, y: client.y - r.top };
    const { map, rot } = handlePoints(frame.corners);
    const rs = toScreen(rot);
    if (Math.hypot(rs.x - sp.x, rs.y - sp.y) <= HANDLE_R + 4) return 'rotate';
    const allowEdges = !(single && (single.type === 'group' || (single.type === 'image' && false)));
    for (const h of HANDLES) {
      if (!allowEdges && h.length === 1) continue;
      const q = toScreen(map[h]);
      if (Math.hypot(q.x - sp.x, q.y - sp.y) <= HANDLE_R + 3) return h;
    }
    return null;
  };

  const targetsFor = (s: DesignerState, exclude: string[]) => {
    const p = currentPage(s);
    const ex = new Set(exclude);
    const others = s.settings.snapObjects ? scopeNodes(s).filter((n) => !ex.has(n.id) && n.visible).map((n) => worldBounds(p.nodes, n.id)) : [];
    return snapTargets(p, others, s.settings.guides ? p.guides : { v: [], h: [] }, s.settings.snapGrid ? s.settings.gridSize : null);
  };

  // ── pointer handlers ──
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-ui]')) return;
    const s = useDesigner.getState();
    const t = useTransient.getState();
    if (t.menu) t.set({ menu: null });
    if (s.editingTextId && !(e.target as HTMLElement).closest('textarea')) s.setEditingText(null);
    if (e.button === 2) return;
    ref.current!.setPointerCapture(e.pointerId);
    const p = toPage(e.clientX, e.clientY);
    const v = s.view;

    if (e.button === 1 || space.current || s.tool === 'hand') {
      gesture.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, px: v.panX, py: v.panY };
      return;
    }

    // Perspective corners.
    if (t.perspective) {
      const i = t.perspective.quad.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) * v.zoom < 10);
      if (i >= 0) gesture.current = { kind: 'persp', corner: i };
      return;
    }

    // Rulers → new guide.
    const r = ref.current!.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (s.settings.rulers && (sx < RULER || sy < RULER)) {
      if (sx < RULER && sy < RULER) return;
      const axis = sy < RULER ? 'h' : 'v';
      s.setSettings({ guides: true });
      gesture.current = { kind: 'guide', axis, index: null, pos: axis === 'h' ? p.y : p.x };
      return;
    }

    const tool = s.tool;
    const mode: 'replace' | 'add' | 'subtract' = e.altKey ? 'subtract' : e.shiftKey ? 'add' : 'replace';

    if (tool === 'select') {
      // Existing guide?
      if (s.settings.guides) {
        const pg = currentPage(s);
        const tol = 4 / v.zoom;
        const vi = pg.guides.v.findIndex((g) => Math.abs(g - p.x) < tol);
        const hi = pg.guides.h.findIndex((g) => Math.abs(g - p.y) < tol);
        const onPage = p.x >= 0 && p.y >= 0 && p.x <= pg.width && p.y <= pg.height;
        if ((vi >= 0 || hi >= 0) && !hitTest(p, false) && !handleAt({ x: e.clientX, y: e.clientY })) {
          gesture.current = vi >= 0 ? { kind: 'guide', axis: 'v', index: vi, pos: p.x } : { kind: 'guide', axis: 'h', index: hi, pos: p.y };
          void onPage;
          return;
        }
      }
      const h = handleAt({ x: e.clientX, y: e.clientY });
      const pg = currentPage(s);
      const ids = topLevelSelection(pg.nodes, s.selection);
      if (h && ids.length) {
        const singleNode = ids.length === 1 ? findNode(pg.nodes, ids[0]!)! : null;
        const parent = singleNode ? ancestorsMatrix(locate(pg.nodes, singleNode.id)!.ancestors) : null;
        s.beginTx(h === 'rotate' ? 'Rotate' : 'Resize');
        if (h === 'rotate') {
          const b = selectionBounds(pg.nodes, ids)!;
          const centre = singleNode ? apply(worldMatrix(pg.nodes, singleNode.id), { x: singleNode.width / 2, y: singleNode.height / 2 }) : { x: b.x + b.width / 2, y: b.y + b.height / 2 };
          gesture.current = { kind: 'rotate', centre, start: p, nodes: pg.nodes, ids, single: singleNode ? { node: singleNode, parent: parent! } : null };
        } else {
          gesture.current = { kind: 'resize', handle: h, nodes: pg.nodes, ids, box: selectionBounds(pg.nodes, ids)!, single: singleNode ? { node: singleNode, parent: parent! } : null, targets: targetsFor(s, ids) };
        }
        return;
      }
      const hit = hitTest(p, e.ctrlKey || e.metaKey);
      if (hit) {
        if (e.shiftKey) s.select([hit], 'toggle');
        else if (!s.selection.includes(hit)) s.select([hit]);
        const cur = useDesigner.getState();
        const moveIds = topLevelSelection(currentPage(cur).nodes, cur.selection).filter((id) => !isEffectivelyLocked(currentPage(cur).nodes, id));
        if (moveIds.length) {
          s.beginTx(e.altKey ? 'Duplicate' : 'Move');
          let base = currentPage(cur).nodes;
          let ids = moveIds;
          if (e.altKey) {
            const d = duplicateNodes(base, moveIds, 0, 0);
            base = d.nodes;
            ids = d.ids;
            s.updateNodesTx(() => base);
            useDesigner.setState({ selection: ids });
          }
          gesture.current = { kind: 'move', start: p, nodes: base, ids, box: selectionBounds(base, ids)!, targets: targetsFor(useDesigner.getState(), ids), moved: false, dup: e.altKey };
        }
        return;
      }
      if (!e.shiftKey) s.deselect();
      gesture.current = { kind: 'marquee', start: p, cur: p, additive: e.shiftKey, pixel: null, mode: 'replace' };
      return;
    }

    if (tool === 'marquee' || tool === 'lasso') {
      const tgt = rasterTarget();
      const pixel = tgt && pointInPolygon(p, worldCorners(currentPage(s).nodes, tgt.node.id)) ? tgt : tgt && s.pixelSelection ? tgt : null;
      gesture.current = tool === 'marquee' ? { kind: 'marquee', start: p, cur: p, additive: e.shiftKey, pixel, mode } : { kind: 'lasso', pts: [p], additive: e.shiftKey, pixel, mode };
      return;
    }

    if (tool === 'wand') {
      const tgt = rasterTarget() ?? selectImageAt(p);
      if (!tgt) return s.notify('Click an image or paint layer', 'error');
      void selectPixels(tgt, 'wand', p, mode);
      return;
    }

    const shape = SHAPE_TOOLS[tool];
    if (shape) {
      gesture.current = { kind: 'shape', shape, start: p, cur: p };
      rerender();
      return;
    }

    if (tool === 'text') {
      const n = createText('Your text', p.x - 200, p.y - 40, { width: 400, fontSize: 64, fill: solid(s.fg) });
      s.addNodes([n], 'Add text');
      s.setTool('select');
      s.setEditingText(n.id);
      return;
    }

    if (tool === 'pencil') {
      gesture.current = { kind: 'pencil', pts: [p] };
      return;
    }

    if (tool === 'pen') {
      const anchors = t.penAnchors;
      if (anchors.length > 2 && Math.hypot(anchors[0]!.x - p.x, anchors[0]!.y - p.y) * v.zoom < 10) {
        finishPen(true);
        return;
      }
      t.set({ penAnchors: [...anchors, { x: p.x, y: p.y, inX: p.x, inY: p.y, outX: p.x, outY: p.y }] });
      gesture.current = { kind: 'pen-drag', index: anchors.length };
      return;
    }

    if (tool === 'eyedropper') {
      void sampleColor(p).then((c) => c && s.setColors(e.altKey ? { bg: c } : { fg: c }));
      return;
    }

    if (tool === 'bucket') {
      const tgt = rasterTarget();
      if (tgt && pointInPolygon(p, worldCorners(currentPage(s).nodes, tgt.node.id))) {
        void bucketFill(tgt, p);
        return;
      }
      const hit = hitTest(p, true);
      const n = hit ? findNode(currentPage(s).nodes, hit) : null;
      if (n && (n.type === 'shape' || n.type === 'path' || n.type === 'text')) {
        s.setProps([n.id], { fill: solid(s.fg) } as Partial<DesignNode>, 'Fill');
      } else if (n?.type === 'image') {
        s.select([n.id]);
        const t2 = rasterTarget();
        if (t2) void bucketFill(t2, p);
      } else s.updatePage(s.pageId, { background: { ...currentPage(s).background, color: s.fg, paint: null } }, 'Background colour');
      return;
    }

    if (tool === 'gradient') {
      gesture.current = { kind: 'gradient', start: p, cur: p };
      return;
    }

    if (PIXEL_TOOLS.includes(tool)) {
      let tgt = rasterTarget();
      if ((tool === 'clone' || tool === 'heal') && e.altKey) {
        const t2 = tgt ?? selectImageAt(p);
        if (t2) {
          setCloneSource(p, t2.node.id);
          s.notify('Source set: now paint where you want to copy it');
        }
        return;
      }
      if ((tool === 'clone' || tool === 'heal') && !hasCloneSource()) return s.notify('Alt-click to set the source first', 'error');
      if (!tgt && tool !== 'brush') tgt = selectImageAt(p);
      const g: Extract<Gesture, { kind: 'stroke' }> = { kind: 'stroke', session: null, pending: [p], label: toolLabel(tool), ended: false };
      gesture.current = g;
      const begin = async (target: RasterTarget) => {
        const session = await StrokeSession.start(target, tool);
        g.session = session;
        for (const q of g.pending) session.add(q);
        g.pending = [];
        setLive({ nodeId: target.node.id, canvas: session.canvas, kind: target.kind });
        if (g.ended) await finishStroke(g);
      };
      if (tgt) void begin(tgt).catch((err) => s.notify((err as Error).message, 'error'));
      else if (tool === 'brush')
        void createPaintLayer()
          .then(() => {
            const t3 = rasterTarget();
            if (t3) return begin(t3);
          })
          .catch((err) => s.notify((err as Error).message, 'error'));
      else {
        gesture.current = null;
        s.notify('Select an image or paint layer first', 'error');
      }
    }
  };

  const selectImageAt = (p: Vec): RasterTarget | null => {
    const hit = hitTest(p, true);
    const s = useDesigner.getState();
    const n = hit ? findNode(currentPage(s).nodes, hit) : null;
    if (n?.type !== 'image') return null;
    s.select([n.id]);
    return rasterTarget();
  };

  const finishStroke = async (g: Extract<Gesture, { kind: 'stroke' }>) => {
    if (!g.session) {
      g.ended = true;
      return;
    }
    try {
      await g.session.end(g.label);
    } catch (err) {
      useDesigner.getState().notify((err as Error).message, 'error');
    } finally {
      setLive(null);
    }
  };

  const finishPen = (closed: boolean) => {
    const t = useTransient.getState();
    const a = t.penAnchors;
    t.set({ penAnchors: [] });
    if (a.length < 2) return;
    const pts = a.flatMap((q) => [{ x: q.x, y: q.y }, { x: q.inX, y: q.inY }, { x: q.outX, y: q.outY }]);
    const b = boundsOf(pts);
    const w = Math.max(1, b.width), h = Math.max(1, b.height);
    const N = (x: number, y: number) => ({ x: (x - b.x) / w, y: (y - b.y) / h });
    const anchors = a.map((q) => {
      const p = N(q.x, q.y), i = N(q.inX, q.inY), o = N(q.outX, q.outY);
      return { x: p.x, y: p.y, inX: i.x, inY: i.y, outX: o.x, outY: o.y };
    });
    const s = useDesigner.getState();
    const node = createPath(anchors, closed, b.x, b.y, w, h, { name: 'Pen path', stroke: { color: s.fg, width: 4, dash: 'solid', cap: 'round', join: 'round' }, fill: closed ? solid(s.bg) : { type: 'none' } });
    s.addNodes([node], 'Pen path');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useDesigner.getState().tool !== 'pen' || !useTransient.getState().penAnchors.length) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finishPen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    const s = useDesigner.getState();
    const p = toPage(e.clientX, e.clientY);
    if (!g) {
      if (s.tool === 'select' && !e.buttons) {
        const h = hitTest(p, e.ctrlKey || e.metaKey);
        if (h !== hover) setHover(h);
      }
      return;
    }
    const v = s.view;
    const threshold = 6 / v.zoom;
    switch (g.kind) {
      case 'pan':
        s.setView({ panX: g.px + e.clientX - g.sx, panY: g.py + e.clientY - g.sy });
        break;
      case 'move': {
        let dx = p.x - g.start.x, dy = p.y - g.start.y;
        if (!g.moved && Math.hypot(dx, dy) * v.zoom < 3) return;
        g.moved = true;
        if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
        const box = { ...g.box, x: g.box.x + dx, y: g.box.y + dy };
        const snap = s.settings.snapObjects || s.settings.snapGrid || s.settings.guides ? snapBox(box, g.targets, threshold) : { dx: 0, dy: 0, guides: [] };
        dx += snap.dx;
        dy += snap.dy;
        s.updateNodesTx(() => moveBy(g.nodes, g.ids, dx, dy));
        s.setSnapGuides(snap.guides);
        setCursorLabel({ x: e.clientX, y: e.clientY, text: `X ${Math.round(g.box.x + dx)}  Y ${Math.round(g.box.y + dy)}` });
        break;
      }
      case 'resize': {
        let q = p;
        const snapOn = s.settings.snapObjects || s.settings.snapGrid || s.settings.guides;
        const guides = [];
        if (snapOn && (!g.single || Math.abs(g.single.node.rotation % 90) < 0.01)) {
          if (g.handle.includes('e') || g.handle.includes('w')) {
            const r = snapValue(q.x, g.targets.xs, threshold, g.targets.grid);
            q = { ...q, x: r.value };
            if (r.at !== null) guides.push({ axis: 'x' as const, pos: r.at, from: 0, to: currentPage(s).height });
          }
          if (g.handle.includes('n') || g.handle.includes('s')) {
            const r = snapValue(q.y, g.targets.ys, threshold, g.targets.grid);
            q = { ...q, y: r.value };
            if (r.at !== null) guides.push({ axis: 'y' as const, pos: r.at, from: 0, to: currentPage(s).width });
          }
        }
        s.setSnapGuides(guides);
        let w = 0, h = 0;
        if (g.single) {
          const n = g.single.node;
          const keep = (n.lockAspect ?? false) !== e.shiftKey && g.handle.length === 2;
          const next = resizeNode(n, g.single.parent, g.handle, q, { keepAspect: keep || n.type === 'group', fromCenter: e.altKey });
          s.updateNodesTx(() => normalizeAncestors(updateNode(g.nodes, n.id, () => next), n.id));
          w = next.width;
          h = next.height;
        } else {
          const to = resizeBox(g.box, g.handle, q, { keepAspect: !e.shiftKey, fromCenter: e.altKey });
          s.updateNodesTx(() => scaleSelection(g.nodes, g.ids, g.box, to));
          w = to.width;
          h = to.height;
        }
        setCursorLabel({ x: e.clientX, y: e.clientY, text: `${Math.round(w)} × ${Math.round(h)}` });
        break;
      }
      case 'rotate': {
        let d = rotationAngle(g.centre, g.start, p);
        if (g.single) {
          let next = rotateInParent(g.single.node, g.single.parent, d);
          if (e.shiftKey) next = { ...next, rotation: snapAngle(next.rotation) };
          s.updateNodesTx(() => normalizeAncestors(updateNode(g.nodes, next.id, () => next), next.id));
          setCursorLabel({ x: e.clientX, y: e.clientY, text: `${Math.round(next.rotation)}°` });
        } else {
          if (e.shiftKey) d = snapAngle(d);
          s.updateNodesTx(() => rotateNodes(g.nodes, g.ids, d, g.centre));
          setCursorLabel({ x: e.clientX, y: e.clientY, text: `${Math.round(d)}°` });
        }
        break;
      }
      case 'marquee':
        g.cur = p;
        rerender();
        break;
      case 'lasso':
        g.pts.push(p);
        rerender();
        break;
      case 'shape':
        g.cur = p;
        rerender();
        break;
      case 'pencil':
        g.pts.push(p);
        rerender();
        break;
      case 'pen-drag': {
        const t = useTransient.getState();
        const a = t.penAnchors.slice();
        const q = a[g.index];
        if (!q) break;
        a[g.index] = { ...q, outX: p.x, outY: p.y, inX: 2 * q.x - p.x, inY: 2 * q.y - p.y };
        t.set({ penAnchors: a });
        break;
      }
      case 'stroke':
        if (g.session) g.session.add(p);
        else g.pending.push(p);
        rerender();
        break;
      case 'gradient':
        g.cur = p;
        rerender();
        break;
      case 'guide':
        g.pos = g.axis === 'h' ? p.y : p.x;
        rerender();
        break;
      case 'persp': {
        const t = useTransient.getState();
        if (!t.perspective) break;
        const quad = t.perspective.quad.slice();
        quad[g.corner] = p;
        t.set({ perspective: { ...t.perspective, quad } });
        break;
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    setCursorLabel(null);
    const s = useDesigner.getState();
    if (!g) return;
    const p = toPage(e.clientX, e.clientY);
    switch (g.kind) {
      case 'move':
        if (!g.moved && !g.dup) s.cancelTx();
        else s.endTx();
        break;
      case 'resize':
      case 'rotate':
        s.endTx();
        break;
      case 'marquee': {
        const r = { x: Math.min(g.start.x, g.cur.x), y: Math.min(g.start.y, g.cur.y), width: Math.abs(g.cur.x - g.start.x), height: Math.abs(g.cur.y - g.start.y) };
        if (g.pixel) {
          if (r.width * s.view.zoom < 3 && r.height * s.view.zoom < 3) s.setPixelSelection(null);
          else void selectPixels(g.pixel, 'polygon', [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }], g.mode);
        } else if (r.width * s.view.zoom > 3 || r.height * s.view.zoom > 3) {
          const pg = currentPage(s);
          const ids = scopeNodes(s)
            .filter((n) => n.visible && !n.locked && rectsIntersect(r, worldBounds(pg.nodes, n.id)))
            .map((n) => n.id);
          s.select(ids, g.additive ? 'add' : 'replace');
        }
        break;
      }
      case 'lasso': {
        if (g.pts.length < 3) break;
        if (g.pixel) void selectPixels(g.pixel, 'polygon', g.pts, g.mode);
        else {
          const pg = currentPage(s);
          const ids = scopeNodes(s)
            .filter((n) => {
              if (!n.visible || n.locked) return false;
              const b = worldBounds(pg.nodes, n.id);
              return pointInPolygon({ x: b.x + b.width / 2, y: b.y + b.height / 2 }, g.pts);
            })
            .map((n) => n.id);
          s.select(ids, g.additive ? 'add' : 'replace');
        }
        break;
      }
      case 'shape': {
        let w = Math.abs(g.cur.x - g.start.x), h = Math.abs(g.cur.y - g.start.y);
        let x = Math.min(g.start.x, g.cur.x), y = Math.min(g.start.y, g.cur.y);
        const lineLike = g.shape === 'line' || g.shape === 'arrow';
        if (w * s.view.zoom < 4 && h * s.view.zoom < 4) {
          w = lineLike ? 300 : 240;
          h = lineLike ? 24 : 240;
          x = g.start.x - w / 2;
          y = g.start.y - h / 2;
        } else if (lineLike) {
          // Lines: length along the drag, rotated to its angle.
          const len = Math.hypot(g.cur.x - g.start.x, g.cur.y - g.start.y);
          const ang = (Math.atan2(g.cur.y - g.start.y, g.cur.x - g.start.x) * 180) / Math.PI;
          const cx = (g.start.x + g.cur.x) / 2, cy = (g.start.y + g.cur.y) / 2;
          const n = { ...createShape(g.shape, cx - len / 2, cy - 12, len, 24), rotation: e.shiftKey ? snapAngle(ang, 45) : ang };
          n.stroke = { ...n.stroke!, color: s.fg };
          s.addNodes([n], `Add ${g.shape}`);
          s.setTool('select');
          break;
        } else if (e.shiftKey) {
          const m = Math.max(w, h);
          x = g.cur.x < g.start.x ? g.start.x - m : g.start.x;
          y = g.cur.y < g.start.y ? g.start.y - m : g.start.y;
          w = h = m;
        }
        const n = createShape(g.shape, x, y, w, h, { sides: g.shape === 'star' ? 5 : s.toolOptions.sides });
        if (lineLike) n.stroke = { ...n.stroke!, color: s.fg };
        else n.fill = solid(s.fg === '#111318' ? '#a3c2b0' : s.fg);
        s.addNodes([n], `Add ${g.shape}`);
        s.setTool('select');
        break;
      }
      case 'pencil': {
        if (g.pts.length < 2) break;
        const f = freehandToAnchors(g.pts, 1 / s.view.zoom);
        const n = createPath(f.anchors, false, f.x, f.y, f.width, f.height, { name: 'Drawing', stroke: { color: s.fg, width: s.toolOptions.pencilWidth, dash: 'solid', cap: 'round', join: 'round' }, fill: { type: 'none' } });
        s.addNodes([n], 'Draw');
        break;
      }
      case 'stroke':
        void finishStroke(g);
        break;
      case 'gradient': {
        const dx = g.cur.x - g.start.x, dy = g.cur.y - g.start.y;
        if (Math.hypot(dx, dy) * s.view.zoom < 4) break;
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        const paint = { type: 'linear' as const, angle, stops: [{ offset: 0, color: s.fg }, { offset: 1, color: s.bg }] };
        const tgt = rasterTarget();
        if (tgt) void gradientFill(tgt, g.start, g.cur);
        else {
          const ids = topLevelSelection(currentPage(s).nodes, s.selection).filter((id) => {
            const n = findNode(currentPage(s).nodes, id);
            return n && (n.type === 'shape' || n.type === 'path' || n.type === 'text');
          });
          if (ids.length) s.setProps(ids, { fill: paint } as Partial<DesignNode>, 'Gradient fill');
          else s.updatePage(s.pageId, { background: { ...currentPage(s).background, paint } }, 'Background gradient');
        }
        break;
      }
      case 'guide': {
        const r = ref.current!.getBoundingClientRect();
        const off = g.axis === 'h' ? e.clientY - r.top < RULER : e.clientX - r.left < RULER;
        const pg = currentPage(s);
        const list = pg.guides[g.axis].slice();
        if (g.index !== null) list.splice(g.index, 1);
        if (!off) list.push(Math.round(g.pos));
        s.updatePage(pg.id, { guides: { ...pg.guides, [g.axis]: list } }, off ? 'Remove guide' : 'Guide');
        break;
      }
      default:
        break;
    }
    void p;
    rerender();
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const s = useDesigner.getState();
    const p = toPage(e.clientX, e.clientY);
    if (s.tool === 'pen') {
      finishPen(false);
      return;
    }
    if (s.tool !== 'select') return;
    const hit = hitTest(p, false);
    const pg = currentPage(s);
    const n = hit ? findNode(pg.nodes, hit) : null;
    if (!n) {
      if (s.enteredGroupId) s.enterGroup(null);
      return;
    }
    if (n.type === 'group' && !n.smart) {
      s.enterGroup(n.id);
      const inner = hitTest(p, false);
      if (inner) s.select([inner]);
      return;
    }
    if (n.type === 'text') {
      s.select([n.id]);
      s.setEditingText(n.id);
    }
    if (n.type === 'image') s.setCrop(n.id);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const s = useDesigner.getState();
    const p = toPage(e.clientX, e.clientY);
    const hit = hitTest(p, false);
    if (hit && !s.selection.includes(hit)) s.select([hit]);
    if (!hit && !s.selection.length) s.deselect();
    useTransient.getState().set({ menu: { x: e.clientX, y: e.clientY } });
  };

  // ── render ──
  const ctx = useMemo(() => editorContext(doc, revision, { hidden: live && live.kind === 'pixels' ? new Set([live.nodeId]) : undefined, editingText: editingTextId }), [doc, revision, live, editingTextId]);
  const g = gesture.current;
  const pageW = page.width * view.zoom, pageH = page.height * view.zoom;
  const cursor = spaceDown || tool === 'hand' ? (g?.kind === 'pan' ? 'grabbing' : 'grab') : tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair';
  const transparentBg = !page.background.color && !page.background.paint && !page.background.assetId;
  const pen = useTransient((t) => t.penAnchors);
  const persp = useTransient((t) => t.perspective);
  const pixelSel = useDesigner((s) => s.pixelSelection);
  const snapGuides = useDesigner((s) => s.snapGuides);
  const toolOptions = useDesigner((s) => s.toolOptions);
  const [brushCursor, setBrushCursor] = useState<Vec | null>(null);
  const brushTool = PIXEL_TOOLS.includes(tool);

  return (
    <div
      ref={ref}
      className={cn('relative min-h-0 min-w-0 flex-1 touch-none select-none overflow-hidden', settings.theme === 'light' ? 'bg-[#e9eaee]' : 'bg-[#0e1014]')}
      style={{ cursor: brushTool ? 'none' : cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => {
        onPointerMove(e);
        if (brushTool) {
          const r = ref.current!.getBoundingClientRect();
          setBrushCursor({ x: e.clientX - r.left, y: e.clientY - r.top });
        }
      }}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        setHover(null);
        setBrushCursor(null);
      }}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('text/x-asset')) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        const at = toPage(e.clientX, e.clientY);
        const assetId = e.dataTransfer.getData('text/x-asset');
        const a = assetId ? useDesigner.getState().doc.assets[assetId] : undefined;
        if (a) return placeImage(a, 0, at);
        const files = [...e.dataTransfer.files];
        if (files.length)
          void importImages(files, { place: false }).then((r) => {
            r.added.forEach((m, i) => placeImage(m, i * 24, at));
            r.errors.forEach((er) => useDesigner.getState().notify(er, 'error'));
          });
      }}
      data-testid="workspace"
    >
      <div
        className={cn('absolute shadow-[0_8px_40px_rgba(0,0,0,0.45)]', transparentBg && 'checker')}
        style={{ left: view.panX, top: view.panY, width: pageW, height: pageH }}
        data-testid="page"
      >
        <GarmentUnderlay page={page} />
        <PageSvg page={page} ctx={ctx} width={pageW} height={pageH} className="relative block" />
        {live && <LiveRaster nodeId={live.nodeId} canvas={live.canvas} kind={live.kind} page={page} zoom={view.zoom} />}
        {pixelSel && <PixelSelectionOverlay page={page} zoom={view.zoom} />}
        <GarmentOverlay page={page} zoom={view.zoom} />
      </div>

      <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        {settings.grid && <Grid page={page} view={view} size={settings.gridSize} />}
        {settings.guides &&
          page.guides.v.map((x, i) => <line key={`v${i}`} x1={toScreen({ x, y: 0 }).x} x2={toScreen({ x, y: 0 }).x} y1={0} y2={size.h} stroke="#22d3ee" strokeWidth={1} />)}
        {settings.guides &&
          page.guides.h.map((y, i) => <line key={`h${i}`} y1={toScreen({ x: 0, y }).y} y2={toScreen({ x: 0, y }).y} x1={0} x2={size.w} stroke="#22d3ee" strokeWidth={1} />)}
        {g?.kind === 'guide' &&
          (g.axis === 'v' ? <line x1={toScreen({ x: g.pos, y: 0 }).x} x2={toScreen({ x: g.pos, y: 0 }).x} y1={0} y2={size.h} stroke="#22d3ee" strokeDasharray="4 3" /> : <line y1={toScreen({ x: 0, y: g.pos }).y} y2={toScreen({ x: 0, y: g.pos }).y} x1={0} x2={size.w} stroke="#22d3ee" strokeDasharray="4 3" />)}
        {hover && !sel.includes(hover) && !g && <Outline corners={worldCorners(nodes, hover).map(toScreen)} color="#a3c2b0" dashed />}
        {sel
          .filter((id) => !selIds.includes(id) || selIds.length > 1)
          .map((id) => locate(nodes, id) && <Outline key={id} corners={worldCorners(nodes, id).map(toScreen)} color="#a3c2b0" />)}
        {frame && !persp && !editingTextId && (
          <SelectionFrame corners={frame.corners.map(toScreen)} handles={handlePoints(frame.corners)} toScreen={toScreen} locked={locked} edges={!(single?.type === 'group')} />
        )}
        {snapGuides.map((sg, i) =>
          sg.axis === 'x' ? (
            <line key={i} x1={toScreen({ x: sg.pos, y: 0 }).x} x2={toScreen({ x: sg.pos, y: 0 }).x} y1={toScreen({ x: 0, y: sg.from }).y - 8} y2={toScreen({ x: 0, y: sg.to }).y + 8} stroke="#ff4fa3" strokeWidth={1} />
          ) : (
            <line key={i} y1={toScreen({ x: 0, y: sg.pos }).y} y2={toScreen({ x: 0, y: sg.pos }).y} x1={toScreen({ x: sg.from, y: 0 }).x - 8} x2={toScreen({ x: sg.to, y: 0 }).x + 8} stroke="#ff4fa3" strokeWidth={1} />
          ),
        )}
        {g?.kind === 'marquee' && <MarqueeRect a={toScreen(g.start)} b={toScreen(g.cur)} />}
        {g?.kind === 'lasso' && <polyline points={g.pts.map(toScreen).map((q) => `${q.x},${q.y}`).join(' ')} fill="rgba(163,194,176,0.1)" stroke="#a3c2b0" strokeDasharray="4 3" />}
        {g?.kind === 'shape' && <MarqueeRect a={toScreen(g.start)} b={toScreen(g.cur)} solid />}
        {g?.kind === 'pencil' && <polyline points={g.pts.map(toScreen).map((q) => `${q.x},${q.y}`).join(' ')} fill="none" stroke={useDesigner.getState().fg} strokeWidth={Math.max(1, toolOptions.pencilWidth * view.zoom)} strokeLinecap="round" strokeLinejoin="round" />}
        {g?.kind === 'gradient' && <line x1={toScreen(g.start).x} y1={toScreen(g.start).y} x2={toScreen(g.cur).x} y2={toScreen(g.cur).y} stroke="#fff" strokeWidth={2} strokeDasharray="5 3" />}
        {pen.length > 0 && <PenPreview anchors={pen} toScreen={toScreen} />}
        {persp && <PerspectiveFrame quad={persp.quad.map(toScreen)} />}
        {brushTool && brushCursor && <circle cx={brushCursor.x} cy={brushCursor.y} r={Math.max(2, (toolOptions.brushSize / 2) * view.zoom)} fill="none" stroke="#fff" strokeWidth={1} style={{ mixBlendMode: 'difference' }} />}
      </svg>

      {settings.rulers && <Rulers view={view} w={size.w} h={size.h} light={settings.theme === 'light'} />}
      {editingTextId && <TextEditor id={editingTextId} />}
      {!g && !editingTextId && frame && <ContextToolbar anchor={boundsOf(frame.corners.map(toScreen))} />}
      {cursorLabel && <div className="pointer-events-none fixed z-50 rounded bg-accent px-1.5 py-0.5 text-[11px] font-medium text-on-accent" style={{ left: cursorLabel.x + 14, top: cursorLabel.y + 14 }}>{cursorLabel.text}</div>}
    </div>
  );
}

function toolLabel(t: ToolId) {
  return ({ brush: 'Brush', eraser: 'Erase', clone: 'Clone stamp', heal: 'Healing brush', dodge: 'Dodge', burn: 'Burn', smudge: 'Smudge', liquify: 'Liquify' } as Record<string, string>)[t] ?? 'Paint';
}

// ───────────────────────────── overlay pieces ─────────────────────────────

const pts = (c: Vec[]) => c.map((p) => `${p.x},${p.y}`).join(' ');

function Outline({ corners, color, dashed }: { corners: Vec[]; color: string; dashed?: boolean }) {
  return <polygon points={pts(corners)} fill="none" stroke={color} strokeWidth={1} strokeDasharray={dashed ? '4 3' : undefined} />;
}

function SelectionFrame({ corners, handles, toScreen, locked, edges }: { corners: Vec[]; handles: { map: Record<Handle, Vec>; rot: Vec }; toScreen: (p: Vec) => Vec; locked: boolean; edges: boolean }) {
  const rot = toScreen(handles.rot);
  const top = toScreen(handles.map.n);
  return (
    <g>
      <polygon points={pts(corners)} fill="none" stroke={locked ? '#f2b45a' : '#a3c2b0'} strokeWidth={1.5} />
      {!locked && (
        <>
          <line x1={top.x} y1={top.y} x2={rot.x} y2={rot.y} stroke="#a3c2b0" strokeWidth={1} />
          <circle cx={rot.x} cy={rot.y} r={HANDLE_R + 1} fill="#fff" stroke="#a3c2b0" strokeWidth={1.5} />
          {HANDLES.filter((h) => edges || h.length === 2).map((h) => {
            const q = toScreen(handles.map[h]);
            return h.length === 2 ? (
              <rect key={h} x={q.x - HANDLE_R} y={q.y - HANDLE_R} width={HANDLE_R * 2} height={HANDLE_R * 2} rx={2} fill="#fff" stroke="#a3c2b0" strokeWidth={1.5} />
            ) : (
              <circle key={h} cx={q.x} cy={q.y} r={HANDLE_R - 1} fill="#fff" stroke="#a3c2b0" strokeWidth={1.5} />
            );
          })}
        </>
      )}
    </g>
  );
}

function MarqueeRect({ a, b, solid: s }: { a: Vec; b: Vec; solid?: boolean }) {
  return <rect x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} fill={s ? 'rgba(163,194,176,0.15)' : 'rgba(163,194,176,0.08)'} stroke="#a3c2b0" strokeDasharray={s ? undefined : '4 3'} />;
}

function PenPreview({ anchors, toScreen }: { anchors: { x: number; y: number; inX: number; inY: number; outX: number; outY: number }[]; toScreen: (p: Vec) => Vec }) {
  let d = '';
  anchors.forEach((a, i) => {
    const p = toScreen(a);
    if (!i) d += `M${p.x},${p.y}`;
    else {
      const prev = anchors[i - 1]!;
      const o = toScreen({ x: prev.outX, y: prev.outY }), n = toScreen({ x: a.inX, y: a.inY });
      d += `C${o.x},${o.y} ${n.x},${n.y} ${p.x},${p.y}`;
    }
  });
  return (
    <g>
      <path d={d} fill="none" stroke="#a3c2b0" strokeWidth={1.5} />
      {anchors.map((a, i) => {
        const p = toScreen(a), o = toScreen({ x: a.outX, y: a.outY }), n = toScreen({ x: a.inX, y: a.inY });
        return (
          <g key={i}>
            {(a.outX !== a.x || a.outY !== a.y) && (
              <>
                <line x1={n.x} y1={n.y} x2={o.x} y2={o.y} stroke="#a3c2b0" strokeWidth={1} />
                <circle cx={o.x} cy={o.y} r={3} fill="#a3c2b0" />
                <circle cx={n.x} cy={n.y} r={3} fill="#a3c2b0" />
              </>
            )}
            <rect x={p.x - 4} y={p.y - 4} width={8} height={8} fill={i === 0 ? '#a3c2b0' : '#fff'} stroke="#a3c2b0" />
          </g>
        );
      })}
    </g>
  );
}

function PerspectiveFrame({ quad }: { quad: Vec[] }) {
  return (
    <g>
      <polygon points={pts(quad)} fill="rgba(163,194,176,0.08)" stroke="#a3c2b0" strokeWidth={1.5} />
      {quad.map((q, i) => (
        <circle key={i} cx={q.x} cy={q.y} r={7} fill="#fff" stroke="#a3c2b0" strokeWidth={2} />
      ))}
    </g>
  );
}

function Grid({ page, view, size }: { page: Page; view: { zoom: number; panX: number; panY: number }; size: number }) {
  let step = size;
  while (step * view.zoom < 6) step *= 2;
  const lines = [];
  for (let x = 0; x <= page.width; x += step) lines.push(<line key={`x${x}`} x1={x * view.zoom + view.panX} x2={x * view.zoom + view.panX} y1={view.panY} y2={page.height * view.zoom + view.panY} />);
  for (let y = 0; y <= page.height; y += step) lines.push(<line key={`y${y}`} y1={y * view.zoom + view.panY} y2={y * view.zoom + view.panY} x1={view.panX} x2={page.width * view.zoom + view.panX} />);
  return (
    <g stroke="#a3c2b0" strokeOpacity={0.22} strokeWidth={1}>
      {lines}
    </g>
  );
}

function Rulers({ view, w, h, light }: { view: { zoom: number; panX: number; panY: number }; w: number; h: number; light: boolean }) {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
  const major = steps.find((s) => s * view.zoom >= 60) ?? 5000;
  const minor = major / 5;
  const ticks = (len: number, pan: number) => {
    const out: { pos: number; v: number; big: boolean }[] = [];
    const start = Math.floor(-pan / view.zoom / minor) * minor;
    for (let v = start; v * view.zoom + pan < len; v += minor) out.push({ pos: v * view.zoom + pan, v: Math.round(v), big: Math.abs(v / major - Math.round(v / major)) < 1e-6 });
    return out;
  };
  const bg = light ? '#f6f2ea' : '#101814';
  const fg = light ? '#8b919c' : '#5d636d';
  return (
    <>
      <svg className="absolute left-0 top-0 cursor-row-resize" width={w} height={RULER} style={{ background: bg }} data-ruler="h">
        {ticks(w, view.panX).map((t, i) => (
          <g key={i}>
            <line x1={t.pos} x2={t.pos} y1={t.big ? 4 : 13} y2={RULER} stroke={fg} />
            {t.big && <text x={t.pos + 3} y={10} fontSize={9} fill={fg}>{t.v}</text>}
          </g>
        ))}
        <line x1={0} x2={w} y1={RULER - 0.5} y2={RULER - 0.5} stroke={light ? '#e2dacb' : '#213029'} />
      </svg>
      <svg className="absolute left-0 top-0 cursor-col-resize" width={RULER} height={h} style={{ background: bg }} data-ruler="v">
        {ticks(h, view.panY).map((t, i) => (
          <g key={i}>
            <line y1={t.pos} y2={t.pos} x1={t.big ? 4 : 13} x2={RULER} stroke={fg} />
            {t.big && <text x={10} y={t.pos + 3} fontSize={9} fill={fg} transform={`rotate(-90 10 ${t.pos + 3})`}>{t.v}</text>}
          </g>
        ))}
        <line y1={0} y2={h} x1={RULER - 0.5} x2={RULER - 0.5} stroke={light ? '#e2dacb' : '#213029'} />
      </svg>
      <div className="absolute left-0 top-0" style={{ width: RULER, height: RULER, background: bg }} />
    </>
  );
}

/** CSS transform placing a node's local box on the zoomed page. */
function nodeCss(page: Page, nodeId: string, zoom: number): CSSProperties {
  const m = worldMatrix(page.nodes, nodeId);
  return { position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', transform: `matrix(${m[0] * zoom},${m[1] * zoom},${m[2] * zoom},${m[3] * zoom},${m[4] * zoom},${m[5] * zoom})` };
}

function LiveRaster({ nodeId, canvas, kind, page, zoom }: { nodeId: string; canvas: HTMLCanvasElement; kind: 'pixels' | 'mask'; page: Page; zoom: number }) {
  const host = useRef<HTMLDivElement>(null);
  const n = findNode(page.nodes, nodeId);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    el.appendChild(canvas);
    return () => void (canvas.parentElement === el && el.removeChild(canvas));
  }, [canvas]);
  if (!n || n.type !== 'image') return null;
  const c = kind === 'mask' ? { x: 0, y: 0, w: 1, h: 1 } : (n.crop ?? { x: 0, y: 0, w: 1, h: 1 });
  const cw = n.width / c.w, ch = n.height / c.h;
  return (
    <div style={{ ...nodeCss(page, nodeId, zoom), width: n.width, height: n.height, overflow: 'hidden', opacity: kind === 'mask' ? 0.55 : n.opacity, pointerEvents: 'none' }}>
      <div ref={host} style={{ position: 'absolute', left: -c.x * cw, top: -c.y * ch, width: cw, height: ch }} className="[&>canvas]:h-full [&>canvas]:w-full" />
    </div>
  );
}

function PixelSelectionOverlay({ page, zoom }: { page: Page; zoom: number }) {
  const sel = useDesigner((s) => s.pixelSelection)!;
  const n = findNode(page.nodes, sel.nodeId);
  const url = useMemo(() => {
    const { width: w, height: h, mask } = sel;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const m = mask[i]! > 127;
        const edge = m && (x === 0 || y === 0 || x === w - 1 || y === h - 1 || mask[i - 1]! <= 127 || mask[i + 1]! <= 127 || mask[i - w]! <= 127 || mask[i + w]! <= 127);
        if (edge) img.data.set((x + y) % 8 < 4 ? [0, 0, 0, 255] : [255, 255, 255, 255], i * 4);
        else if (m) img.data.set([124, 156, 255, 60], i * 4);
      }
    }
    g.putImageData(img, 0, 0);
    return c.toDataURL();
  }, [sel]);
  if (!n || n.type !== 'image') return null;
  const c = n.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const cw = n.width / c.w, ch = n.height / c.h;
  return (
    <div style={{ ...nodeCss(page, n.id, zoom), width: n.width, height: n.height, overflow: 'hidden', pointerEvents: 'none' }}>
      <img src={url} alt="" style={{ position: 'absolute', left: -c.x * cw, top: -c.y * ch, width: cw, height: ch, imageRendering: 'pixelated', maxWidth: 'none' }} />
    </div>
  );
}

/** On-canvas text editing: a textarea laid exactly over the text box. */
function TextEditor({ id }: { id: string }) {
  const page = useDesigner((s) => currentPage(s));
  const view = useDesigner((s) => s.view);
  const n = findNode(page.nodes, id);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [id]);
  if (!n || n.type !== 'text') return null;
  const m = worldMatrix(page.nodes, id);
  const z = view.zoom;
  const l = layoutText(n);
  const color = n.fill.type === 'solid' ? n.fill.color : n.fill.type === 'none' ? '#000' : n.fill.stops[0]?.color ?? '#000';
  return (
    <textarea
      ref={ta}
      data-ui
      data-testid="text-editor"
      value={n.text}
      spellCheck={false}
      onChange={(e) => useDesigner.getState().setProps([id], { text: e.target.value } as Partial<DesignNode>, 'Edit text', 'text-edit')}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') useDesigner.getState().setEditingText(null);
      }}
      onBlur={() => useDesigner.getState().setEditingText(null)}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        transformOrigin: '0 0',
        transform: `matrix(${m[0] * z},${m[1] * z},${m[2] * z},${m[3] * z},${m[4] * z + view.panX},${m[5] * z + view.panY})`,
        width: n.width,
        height: Math.max(n.height, l.lineHeight),
        font: fontString(n),
        lineHeight: `${l.lineHeight}px`,
        letterSpacing: `${n.letterSpacing}px`,
        textAlign: n.align === 'justify' ? 'justify' : n.align,
        textTransform: n.textTransform,
        color,
        caretColor: '#a3c2b0',
        background: 'rgba(163,194,176,0.06)',
        outline: '1.5px solid #a3c2b0',
        border: 'none',
        padding: 0,
        margin: 0,
        resize: 'none',
        overflow: 'hidden',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      }}
    />
  );
}

export { createShape, solid, rectsIntersect };
