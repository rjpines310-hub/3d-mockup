import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import { CheckCircle2, AlertTriangle, Wand2 } from 'lucide-react';
import { SIZE_CODES, type FitProfile, type SizeCode } from '@loomcad/shared-types';
import { GARMENT_TEMPLATES, getTemplate } from '@loomcad/garment-engine';
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { patternFor, validateSewing, type PatternPiece } from '@loomcad/pattern-engine';
import { Badge, Button, Card, Select } from '@/components/ui';
import { PageHeader } from '@/components/AppShell';
import { useSession } from '@/lib/session';
import { useProjects } from './Projects';
import { QueueExportButtons } from './Production';

/** Sewn edges must match within this many cm (same rule as the studio's pattern panel; set-in sleeve caps carry ease and are checked there). */
const TOLERANCE = 0.3;

const path = (pts: [number, number][]) => 'M' + pts.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L') + 'Z';

/** Lay pieces out on a sheet in rows (cm units). */
function layout(pieces: PatternPiece[], width = 160, gap = 6) {
  let x = gap, y = gap, row = 0;
  const placed = pieces.map((p) => {
    const w = p.bounds.maxX - p.bounds.minX, h = p.bounds.maxY - p.bounds.minY;
    if (x + w > width && x > gap) {
      x = gap;
      y += row + gap;
      row = 0;
    }
    const at = { p, dx: x - p.bounds.minX, dy: y - p.bounds.minY, w, h };
    x += w + gap;
    row = Math.max(row, h);
    return at;
  });
  return { placed, width, height: y + row + gap };
}

export function PatternStudioPage() {
  const { currentOrg } = useSession();
  const projects = useProjects({ status: 'ACTIVE' });
  const buildable = GARMENT_TEMPLATES.filter((t) => t.status === 'available');
  const [templateId, setTemplateId] = useState('tshirt-classic');
  const [size, setSize] = useState<SizeCode>('M');
  const [fit, setFit] = useState<FitProfile>('unisex');
  const [hover, setHover] = useState<string | null>(null);
  const [projectId, setProjectId] = useState('');
  const project = projects.data?.find((p) => p.id === projectId);
  const tpl = getTemplate(templateId);
  const schemaId = tpl?.measurementSchemaId ?? templateId;
  const data = useMemo(() => {
    const m = gradeMeasurements(schemaId, fit, size);
    const { pieces, sewing } = patternFor(templateId, m);
    return { pieces, sewing, checks: validateSewing(pieces, sewing).filter((r) => !r.id.startsWith('set-sleeve')), sheet: layout(pieces) };
  }, [templateId, schemaId, fit, size]);
  const area = data.pieces.reduce((a, p) => a + p.areaCm2 * p.cutCount, 0);
  return (
    <div>
      <PageHeader
        title="Pattern Studio"
        description="Parametric pattern pieces for every garment, graded from the size chart. Edit artwork on the flats in the Design Studio."
        actions={
          <Link to={project ? `/app/studio/${project.id}` : '/app/studio'}>
            <Button>
              <Wand2 /> Open in Design Studio
            </Button>
          </Link>
        }
      />
      <div className="flex flex-wrap items-center gap-2 px-8 py-4">
        <Select className="w-52" value={projectId} onChange={(e) => {
          const p = projects.data?.find((x) => x.id === e.target.value);
          setProjectId(e.target.value);
          if (p) setTemplateId(p.garmentTemplateId);
        }} aria-label="Project">
          <option value="">Any garment (no project)</option>
          {projects.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <Select className="w-44" value={templateId} disabled={!!project} onChange={(e) => setTemplateId(e.target.value)} aria-label="Garment">
          {buildable.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
        <Select className="w-28" value={fit} onChange={(e) => setFit(e.target.value as FitProfile)} aria-label="Fit">
          <option value="unisex">Unisex</option>
          <option value="mens">Men’s</option>
          <option value="womens">Women’s</option>
        </Select>
        <div className="flex gap-0.5 rounded-lg border border-border p-0.5">
          {SIZE_CODES.map((s) => (
            <button key={s} onClick={() => setSize(s)} className={`relative h-7 rounded-md px-2 text-[11.5px] font-semibold ${s === size ? 'text-on-accent' : 'text-muted hover:text-fg'}`}>
              {s === size && <motion.span layoutId="pattern-size" className="absolute inset-0 rounded-md bg-accent" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
              <span className="relative">{s}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-6 px-8 pb-10 xl:grid-cols-[1fr_340px]">
        <Card className="overflow-hidden bg-[#f4f1ea]">
          <svg viewBox={`0 0 ${data.sheet.width} ${data.sheet.height}`} className="w-full" role="img" aria-label={`${tpl?.name} pattern, size ${size}`}>
            <defs>
              <pattern id="ps-grid" width="5" height="5" patternUnits="userSpaceOnUse">
                <path d="M5 0H0V5" fill="none" stroke="#12301f" strokeOpacity=".08" strokeWidth=".2" />
              </pattern>
            </defs>
            <rect width={data.sheet.width} height={data.sheet.height} fill="url(#ps-grid)" />
            {data.sheet.placed.map(({ p, dx, dy, w, h }, i) => {
              const seam = path(p.outline.map(([x, y]) => [x + dx, y + dy]));
              const cut = path(p.cutLine.map(([x, y]) => [x + dx, y + dy]));
              const on = hover === p.id;
              return (
                <g key={p.id} onPointerEnter={() => setHover(p.id)} onPointerLeave={() => setHover(null)} className="cursor-pointer">
                  <motion.path d={cut} initial={{ d: cut, opacity: 0 }} animate={{ d: cut, opacity: 1 }} transition={{ d: { duration: 0.6 }, opacity: { delay: i * 0.08 } }} fill={on ? '#1f4d3a' : '#1f4d3a'} fillOpacity={on ? 0.16 : 0.07} stroke="#12301f" strokeWidth=".35" />
                  <motion.path d={seam} initial={{ d: seam, pathLength: 0 }} animate={{ d: seam, pathLength: 1 }} transition={{ d: { duration: 0.6 }, pathLength: { duration: 1, delay: i * 0.1 } }} fill="none" stroke="#12301f" strokeOpacity=".7" strokeWidth=".25" strokeDasharray="1.2 .7" />
                  <line x1={p.grainline[0][0] + dx} y1={p.grainline[0][1] + dy} x2={p.grainline[1][0] + dx} y2={p.grainline[1][1] + dy} stroke="#12301f" strokeOpacity=".5" strokeWidth=".25" markerEnd="" />
                  <text x={dx + p.bounds.minX + w / 2} y={dy + p.bounds.minY + h / 2} textAnchor="middle" fontSize="2.6" fill="#12301f" fontFamily="Inter, sans-serif" fontWeight={600}>
                    {p.name}
                  </text>
                  <text x={dx + p.bounds.minX + w / 2} y={dy + p.bounds.minY + h / 2 + 3.6} textAnchor="middle" fontSize="2.1" fill="#12301f" fillOpacity=".6" fontFamily="Inter, sans-serif">
                    {Math.round(w)} × {Math.round(h)} cm · cut {p.cutCount}
                  </text>
                </g>
              );
            })}
          </svg>
        </Card>
        <div className="space-y-4">
          <Card className="p-4">
            <div className="text-[11px] uppercase tracking-wide text-faint">Summary</div>
            <div className="mt-2 grid grid-cols-2 gap-3 text-[12.5px]">
              <div>
                <div className="text-faint">Pieces</div>
                <div className="font-medium">{data.pieces.length}</div>
              </div>
              <div>
                <div className="text-faint">Fabric area</div>
                <div className="font-medium tabular-nums">{(area / 10000).toFixed(2)} m²</div>
              </div>
            </div>
          </Card>
          <Card>
            <div className="border-b border-border px-4 py-2.5 text-[12.5px] font-semibold">Seam checks</div>
            <div className="max-h-[360px] divide-y divide-border overflow-y-auto">
              {data.checks.map((c) => {
                const ok = Math.abs(c.deltaCm) <= TOLERANCE;
                return (
                  <div key={c.id} className="flex items-center gap-2 px-4 py-2 text-[12px]">
                    {ok ? <CheckCircle2 className="size-3.5 text-success" /> : <AlertTriangle className="size-3.5 text-warning" />}
                    <span className="flex-1 truncate">{c.id.replace(/-/g, ' ')}</span>
                    <span className="tabular-nums text-muted">
                      {c.lengthA.toFixed(1)} / {c.lengthB.toFixed(1)}
                    </span>
                    <Badge tone={ok ? 'success' : 'warning'}>{(c.deltaCm >= 0 ? '+' : '') + c.deltaCm.toFixed(1)}</Badge>
                  </div>
                );
              })}
            </div>
          </Card>
          <Card className="p-4">
            <div className="text-[12.5px] font-semibold">Export pattern files</div>
            {project && currentOrg ? (
              <>
                <p className="mb-3 mt-1 text-[11.5px] text-muted">Uses {project.name}’s saved measurements, not the preview above.</p>
                <QueueExportButtons projectId={project.id} formats={['pattern-svg', 'pattern-dxf', 'measurements-csv']} />
              </>
            ) : (
              <p className="mt-1 text-[11.5px] text-muted">Choose a project to export SVG or DXF cut files.</p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
