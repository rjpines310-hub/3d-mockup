/** Non-printing guide over the page: the garment's pattern pieces, with everything outside them dimmed. */
import type { Page } from '@loomcad/canvas-engine';
import { useDesigner } from './store';
import { useGarmentCanvas } from './garment';

export function GarmentOverlay({ page, zoom }: { page: Page; zoom: number }) {
  const canvas = useGarmentCanvas((s) => s.canvas);
  const docId = useGarmentCanvas((s) => s.docId);
  const isGarmentDoc = useDesigner((s) => s.doc.id === docId && s.doc.pages[0]?.id === page.id);
  if (!canvas || !isGarmentDoc) return null;
  const all = canvas.pieces.map((p) => p.path).join(' ');
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${page.width} ${page.height}`} preserveAspectRatio="none" data-testid="garment-overlay">
      {/* Off-piece areas are not printed on the garment: dim them. */}
      <path d={`M0,0H${page.width}V${page.height}H0Z ${all}`} fill="rgba(10,12,16,0.62)" fillRule="evenodd" />
      {canvas.pieces.map((p) => (
        <g key={p.id}>
          <path d={p.path} fill="none" stroke="#a3c2b0" strokeOpacity={0.9} strokeWidth={1.25 / zoom} strokeDasharray={`${6 / zoom} ${4 / zoom}`} />
          <text x={p.x + p.w / 2} y={p.y + p.h + 18 / zoom} textAnchor="middle" fontSize={12 / zoom} fill="#94a198">
            {p.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** The pieces in their fabric colours, under the design (shows what the print sits on; never printed). */
export function GarmentUnderlay({ page }: { page: Page }) {
  const canvas = useGarmentCanvas((s) => s.canvas);
  const docId = useGarmentCanvas((s) => s.docId);
  const isGarmentDoc = useDesigner((s) => s.doc.id === docId && s.doc.pages[0]?.id === page.id);
  if (!canvas || !isGarmentDoc) return null;
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${page.width} ${page.height}`} preserveAspectRatio="none">
      {canvas.pieces.map((p) => p.color && <path key={p.id} d={p.path} fill={p.color} />)}
    </svg>
  );
}
