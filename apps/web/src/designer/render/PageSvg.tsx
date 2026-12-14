/**
 * Renders a page as SVG. Used live in the editor (with object-URL assets) and, via renderToStaticMarkup,
 * for SVG/PNG/JPG/PDF export (with inlined data-URL assets and embedded fonts).
 */
import { createContext, memo, useContext, type CSSProperties, type ReactElement } from 'react';
import {
  anchorsPath,
  maskPath,
  rectPath,
  shapePath,
  svgTransform,
  type DesignNode,
  type GroupNode,
  type ImageNode,
  type Page,
  type Paint,
  type PathNode,
  type ShapeNode,
  type TextNode,
} from '@loomcad/canvas-engine';
import { NodeFilter, needsFilter } from './filters';
import { fontString, layoutText } from '../text';

export interface RenderContext {
  resolve(assetId: string): string | undefined;
  assetSize(assetId: string): { width: number; height: number } | undefined;
  /** Nodes not drawn (being painted live on an overlay canvas). */
  hidden?: Set<string>;
  /** Text node being edited on-canvas (drawn by the editor overlay instead). */
  editingText?: string | null;
  /** Prefix for element ids, so several renders on one page don't collide. */
  idPrefix: string;
}

const Ctx = createContext<RenderContext>({ resolve: () => undefined, assetSize: () => undefined, idPrefix: 'd' });

const f4 = (v: number) => +v.toFixed(4);

function PaintDef({ id, paint }: { id: string; paint: Paint }) {
  if (paint.type === 'linear') {
    const r = (paint.angle * Math.PI) / 180;
    const c = Math.cos(r) / 2, s = Math.sin(r) / 2;
    return (
      <linearGradient id={id} x1={f4(0.5 - c)} y1={f4(0.5 - s)} x2={f4(0.5 + c)} y2={f4(0.5 + s)}>
        {paint.stops.map((st, i) => (
          <stop key={i} offset={st.offset} stopColor={st.color} stopOpacity={st.opacity ?? 1} />
        ))}
      </linearGradient>
    );
  }
  if (paint.type === 'radial') {
    return (
      <radialGradient id={id} cx="0.5" cy="0.5" r="0.5">
        {paint.stops.map((st, i) => (
          <stop key={i} offset={st.offset} stopColor={st.color} stopOpacity={st.opacity ?? 1} />
        ))}
      </radialGradient>
    );
  }
  return null;
}

const paintValue = (paint: Paint, id: string) => (paint.type === 'none' ? 'none' : paint.type === 'solid' ? paint.color : `url(#${id})`);

const dashArray = (dash: 'solid' | 'dashed' | 'dotted', w: number) => (dash === 'dashed' ? `${f4(w * 3)} ${f4(w * 2)}` : dash === 'dotted' ? `0 ${f4(w * 2)}` : undefined);

// ───────────────────────────── node content ─────────────────────────────

function ShapeContent({ n, pid }: { n: ShapeNode | PathNode; pid: string }) {
  const d = n.type === 'shape' ? shapePath(n, n.width, n.height) : anchorsPath(n.anchors, n.closed, n.width, n.height);
  const fillId = `${pid}-fill`;
  const lineLike = n.type === 'shape' ? n.shape === 'line' || n.shape === 'arrow' : !n.closed;
  return (
    <>
      <defs>
        <PaintDef id={fillId} paint={n.fill} />
      </defs>
      {/* Wide transparent hit target for thin lines is handled by the editor's box hit-test. */}
      <path
        d={d}
        fill={lineLike ? 'none' : paintValue(n.fill, fillId)}
        stroke={n.stroke ? n.stroke.color : 'none'}
        strokeWidth={n.stroke?.width ?? 0}
        strokeDasharray={n.stroke ? dashArray(n.stroke.dash, n.stroke.width) : undefined}
        strokeLinecap={n.stroke?.cap ?? (n.stroke?.dash === 'dotted' ? 'round' : 'butt')}
        strokeLinejoin={n.stroke?.join ?? 'miter'}
      />
    </>
  );
}

function ImageContent({ n, pid }: { n: ImageNode; pid: string }) {
  const ctx = useContext(Ctx);
  const href = ctx.resolve(n.assetId);
  const size = ctx.assetSize(n.assetId) ?? { width: n.width, height: n.height };
  const crop = n.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const clipId = `${pid}-clip`;
  const clipD = n.shapeMask ? maskPath(n.shapeMask, n.width, n.height) : n.cornerRadius ? rectPath(n.width, n.height, n.cornerRadius) : null;
  if (!href) return <rect width={n.width} height={n.height} fill="#888" fillOpacity={0.15} />;
  return (
    <>
      {clipD && (
        <defs>
          <clipPath id={clipId}>
            <path d={clipD} />
          </clipPath>
        </defs>
      )}
      <g clipPath={clipD ? `url(#${clipId})` : undefined}>
        <svg x={0} y={0} width={n.width} height={n.height} viewBox={`${f4(crop.x * size.width)} ${f4(crop.y * size.height)} ${f4(crop.w * size.width)} ${f4(crop.h * size.height)}`} preserveAspectRatio="none" overflow="hidden">
          <image href={href} width={size.width} height={size.height} preserveAspectRatio="none" />
        </svg>
      </g>
    </>
  );
}

function TextContent({ n, pid }: { n: TextNode; pid: string }) {
  const ctx = useContext(Ctx);
  const l = layoutText(n);
  const fillId = `${pid}-fill`;
  const fill = paintValue(n.fill, fillId);
  const deco = [n.underline && 'underline', n.strike && 'line-through'].filter(Boolean).join(' ') || undefined;
  const style: CSSProperties = { font: fontString(n), letterSpacing: n.letterSpacing ? `${f4(n.letterSpacing)}px` : undefined, whiteSpace: 'pre' };
  const common = {
    fill,
    stroke: n.stroke ? n.stroke.color : undefined,
    strokeWidth: n.stroke?.width,
    strokeLinejoin: 'round' as const,
    paintOrder: n.stroke ? 'stroke fill' : undefined,
    textDecoration: deco,
    style,
  };
  const bg = n.background;
  const hideForEdit = ctx.editingText === n.id;
  let body: ReactElement;
  if (l.arc) {
    const { radius: R, sweep } = l.arc;
    const up = n.curve > 0;
    const cx = n.width / 2;
    // Baseline circle: arch (centre below) or smile (centre above); text runs along the top/bottom arc.
    const baseR = R;
    const cy = up ? l.lineHeight * 0.8 + R : n.height - l.lineHeight * 0.2 - R;
    const a0 = up ? -Math.PI / 2 - sweep / 2 : Math.PI / 2 + sweep / 2;
    const a1 = up ? -Math.PI / 2 + sweep / 2 : Math.PI / 2 - sweep / 2;
    const p0 = { x: cx + baseR * Math.cos(a0), y: cy + baseR * Math.sin(a0) };
    const p1 = { x: cx + baseR * Math.cos(a1), y: cy + baseR * Math.sin(a1) };
    const large = sweep > Math.PI ? 1 : 0;
    const d = `M${f4(p0.x)},${f4(p0.y)}A${f4(baseR)},${f4(baseR)} 0 ${large} ${up ? 1 : 0} ${f4(p1.x)},${f4(p1.y)}`;
    body = (
      <>
        <defs>
          <path id={`${pid}-arc`} d={d} />
        </defs>
        <text {...common} textAnchor="middle">
          <textPath href={`#${pid}-arc`} startOffset="50%">
            {l.arc.text}
          </textPath>
        </text>
      </>
    );
  } else if (n.vertical) {
    const colW = l.lineHeight;
    body = (
      <text {...common} textAnchor="middle">
        {l.lines.flatMap((line, ci) =>
          [...line.text].map((ch, i) => (
            <tspan key={`${ci}-${i}`} x={f4(colW * ci + colW / 2)} y={f4(n.fontSize * 0.9 + i * (n.fontSize + n.letterSpacing))}>
              {ch}
            </tspan>
          )),
        )}
      </text>
    );
  } else {
    const anchor = n.align === 'center' ? 'middle' : n.align === 'right' ? 'end' : 'start';
    const x = n.align === 'center' ? n.width / 2 : n.align === 'right' ? n.width : 0;
    body = (
      <text {...common} textAnchor={anchor}>
        {l.lines.map((line, i) => {
          const justify = n.align === 'justify' && i < l.lines.length - 1 && line.text.includes(' ') && !/\n/.test(line.text);
          return (
            <tspan key={i} x={f4(x)} y={f4(l.ascent + i * l.lineHeight)} textLength={justify ? f4(n.width) : undefined} lengthAdjust={justify ? 'spacing' : undefined}>
              {line.text || ' '}
            </tspan>
          );
        })}
      </text>
    );
  }
  return (
    <>
      <defs>
        <PaintDef id={fillId} paint={n.fill} />
      </defs>
      {bg && <path d={rectPath(n.width + bg.padding * 2, n.height + bg.padding * 2, bg.radius)} transform={`translate(${-bg.padding} ${-bg.padding})`} fill={bg.color} fillOpacity={bg.opacity} />}
      <g opacity={hideForEdit ? 0 : 1}>{body}</g>
    </>
  );
}

// ───────────────────────────── node wrapper ─────────────────────────────

export const NodeView = memo(function NodeView({ n, below }: { n: DesignNode; below?: DesignNode }) {
  const ctx = useContext(Ctx);
  if (!n.visible || ctx.hidden?.has(n.id)) return null;
  const pid = `${ctx.idPrefix}-${n.id}`;
  const fid = `${pid}-fx`;
  const mid = `${pid}-mask`;
  const cid = `${pid}-clipbelow`;
  const maskHref = n.layerMask?.enabled ? ctx.resolve(n.layerMask.assetId) : undefined;
  const filter = needsFilter(n);
  let content: ReactElement;
  switch (n.type) {
    case 'group':
      content = <GroupChildren nodes={(n as GroupNode).children} />;
      break;
    case 'image':
      content = <ImageContent n={n} pid={pid} />;
      break;
    case 'text':
      content = <TextContent n={n} pid={pid} />;
      break;
    default:
      content = <ShapeContent n={n} pid={pid} />;
  }
  const clip = n.clipToBelow && below && below.visible;
  const inner = (
    <g transform={svgTransform(n)} opacity={n.opacity < 1 ? f4(n.opacity) : undefined}>
      {(filter || maskHref) && (
        <defs>
          {filter && <NodeFilter id={fid} node={n} />}
          {maskHref && (
            <mask id={mid} maskUnits="userSpaceOnUse" x={0} y={0} width={n.width} height={n.height}>
              {n.layerMask?.inverted && (
                <filter id={`${mid}-inv`}>
                  <feColorMatrix type="matrix" values="-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0" />
                </filter>
              )}
              <image href={maskHref} width={n.width} height={n.height} preserveAspectRatio="none" filter={n.layerMask?.inverted ? `url(#${mid}-inv)` : undefined} />
            </mask>
          )}
        </defs>
      )}
      <g mask={maskHref ? `url(#${mid})` : undefined}>
        <g filter={filter ? `url(#${fid})` : undefined}>{content}</g>
      </g>
    </g>
  );
  return (
    <g id={pid} data-node-id={n.id} style={n.blendMode !== 'normal' ? { mixBlendMode: n.blendMode } : undefined}>
      {clip ? (
        <>
          <defs>
            <mask id={cid} maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000" style={{ maskType: 'alpha' }}>
              <use href={`#${ctx.idPrefix}-${below!.id}`} />
            </mask>
          </defs>
          <g mask={`url(#${cid})`}>{inner}</g>
        </>
      ) : (
        inner
      )}
    </g>
  );
});

function GroupChildren({ nodes }: { nodes: DesignNode[] }) {
  return (
    <>
      {nodes.map((c, i) => (
        <NodeView key={c.id} n={c} below={clipBase(nodes, i)} />
      ))}
    </>
  );
}

/** For a clipping-mask node, the base is the nearest node below that is not itself clipped. */
function clipBase(nodes: DesignNode[], i: number): DesignNode | undefined {
  if (!nodes[i]!.clipToBelow) return undefined;
  for (let j = i - 1; j >= 0; j--) if (!nodes[j]!.clipToBelow) return nodes[j];
  return undefined;
}

export function PageBackground({ page }: { page: Page }) {
  const ctx = useContext(Ctx);
  const bg = page.background;
  const href = bg.assetId ? ctx.resolve(bg.assetId) : undefined;
  const pid = `${ctx.idPrefix}-bg-${page.id}`;
  return (
    <>
      {bg.paint && bg.paint.type !== 'solid' && bg.paint.type !== 'none' ? (
        <>
          <defs>
            <PaintDef id={pid} paint={bg.paint} />
          </defs>
          <rect width={page.width} height={page.height} fill={`url(#${pid})`} />
        </>
      ) : bg.color ? (
        <rect width={page.width} height={page.height} fill={bg.color} />
      ) : null}
      {href && <image href={href} width={page.width} height={page.height} preserveAspectRatio={bg.fit === 'contain' ? 'xMidYMid meet' : bg.fit === 'stretch' ? 'none' : 'xMidYMid slice'} />}
    </>
  );
}

export interface PageSvgProps {
  page: Page;
  ctx: RenderContext;
  width?: number | string;
  height?: number | string;
  /** Extra markup inside <svg> (export: embedded font CSS). */
  styleCss?: string;
  background?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function PageSvg({ page, ctx, width, height, styleCss, background = true, className, style }: PageSvgProps) {
  return (
    <Ctx.Provider value={ctx}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        xmlnsXlink="http://www.w3.org/1999/xlink"
        viewBox={`0 0 ${page.width} ${page.height}`}
        width={width ?? page.width}
        height={height ?? page.height}
        className={className}
        style={{ isolation: 'isolate', ...style }}
      >
        {styleCss && <style>{styleCss}</style>}
        {background && <PageBackground page={page} />}
        <GroupChildren nodes={page.nodes} />
      </svg>
    </Ctx.Provider>
  );
}
