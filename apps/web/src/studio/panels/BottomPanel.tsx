import { useMemo, useRef, useState } from 'react';
import { Activity, History, Layers, Ruler, Scissors } from 'lucide-react';
import { SIZE_CODES } from '@loomcad/shared-types';
import { buildSizeChart, formatLength, getSchema } from '@loomcad/measurement-engine';
import { patternFor, validateSewing } from '@loomcad/pattern-engine';
import { resolveFabric } from '@loomcad/material-engine';
import { fabricDrape } from '@loomcad/garment-engine';
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useStudio, type PanelTab } from '../store';
import { LayerList } from './LeftSidebar';

export function BottomPanel() {
  const tab = useStudio((s) => s.bottomTab);
  const setTab = useStudio((s) => s.setBottomTab);
  const [height, setHeight] = useState(() => {
    try {
      const v = Number(localStorage.getItem('loomcad.bottomPanelH2'));
      if (v > 120) return v;
    } catch {
      /* ignore */
    }
    return 190;
  });
  const dragRef = useRef<{ y: number; h: number } | null>(null);
  const onHandleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = { y: e.clientY, h: height };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onHandleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setHeight(Math.max(110, Math.min(window.innerHeight * 0.75, d.h - (e.clientY - d.y))));
  };
  const onHandleUp = () => {
    dragRef.current = null;
    try {
      localStorage.setItem('loomcad.bottomPanelH2', String(Math.round(height)));
    } catch {
      /* ignore */
    }
  };
  return (
    <div className="relative flex shrink-0 flex-col border-t border-border bg-panel" style={{ height }}>
      <div
        className="absolute -top-1.5 left-0 right-0 z-10 h-3 cursor-row-resize"
        onPointerDown={onHandleDown}
        onPointerMove={onHandleMove}
        onPointerUp={onHandleUp}
        title="Drag to resize"
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as PanelTab)} className="flex min-h-0 flex-1 flex-col">
        <TabsList>
          <TabsTrigger value="layers">
            <Layers /> Layers
          </TabsTrigger>
          <TabsTrigger value="patterns">
            <Scissors /> Seams & pieces
          </TabsTrigger>
          <TabsTrigger value="measurements">
            <Ruler /> Size chart
          </TabsTrigger>
          <TabsTrigger value="simulation">
            <Activity /> Simulation
          </TabsTrigger>
          <TabsTrigger value="history">
            <History /> History
          </TabsTrigger>
        </TabsList>
        <TabsContent value="layers">
          <LayerList dense />
        </TabsContent>
        <TabsContent value="patterns">
          <PatternPieces />
        </TabsContent>
        <TabsContent value="measurements">
          <SizeChart />
        </TabsContent>
        <TabsContent value="simulation">
          <SimulationStatus />
        </TabsContent>
        <TabsContent value="history">
          <HistoryList />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function PatternPieces() {
  const measurements = useStudio((s) => s.doc.measurements);
  const unit = useStudio((s) => s.doc.unit);
  const templateId = useStudio((s) => s.doc.garmentTemplateId);
  const pattern = useMemo(() => patternFor(templateId, measurements), [templateId, measurements]);
  const pieces = pattern.pieces;
  const sewing = useMemo(() => validateSewing(pieces, pattern.sewing).filter((r) => !r.id.startsWith('set-sleeve')), [pieces, pattern]);
  return (
    <div className="flex h-full gap-3 overflow-x-auto p-3">
      {pieces.map((p) => {
        const pad = 3;
        const minX = Math.min(...p.cutLine.map((q) => q[0])) - pad;
        const maxX = Math.max(...p.cutLine.map((q) => q[0])) + pad;
        const minY = Math.min(...p.cutLine.map((q) => q[1])) - pad;
        const maxY = Math.max(...p.cutLine.map((q) => q[1])) + pad;
        const d = (pts: Array<[number, number]>) => `M${pts.map((q) => `${q[0].toFixed(2)},${q[1].toFixed(2)}`).join('L')}Z`;
        return (
          <div key={p.id} className="flex w-[170px] shrink-0 flex-col rounded-lg border border-border bg-bg p-2">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium">{p.name}</span>
              <span className="text-[10.5px] text-faint">×{p.cutCount}</span>
            </div>
            <svg viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} className="my-1 h-[110px] w-full">
              <path d={d(p.cutLine)} fill="none" stroke="#5d636d" strokeWidth={0.35} strokeDasharray="1.2 0.8" />
              <path d={d(p.outline)} fill="rgba(163,194,176,0.08)" stroke="#a3c2b0" strokeWidth={0.45} />
              <line x1={p.grainline[0][0]} y1={p.grainline[0][1]} x2={p.grainline[1][0]} y2={p.grainline[1][1]} stroke="#8b919c" strokeWidth={0.35} markerEnd="" />
              {p.notches.map((n, i) => (
                <circle key={i} cx={n.at[0]} cy={n.at[1]} r={0.7} fill="#f2b45a" />
              ))}
            </svg>
            <div className="text-[10.5px] leading-snug text-muted">
              {formatLength(p.bounds.maxX - p.bounds.minX, unit)} × {formatLength(p.bounds.maxY - p.bounds.minY, unit)}
              <br />
              {p.edges.length} edges · {(p.areaCm2 / 100).toFixed(0)} dm²
            </div>
          </div>
        );
      })}
      <div className="w-[260px] shrink-0 rounded-lg border border-border bg-bg p-2.5">
        <div className="mb-1.5 text-[12px] font-medium">Seam length check</div>
        <div className="space-y-1">
          {sewing.map((r) => (
            <div key={r.id} className="flex items-center justify-between text-[11px]">
              <span className="text-muted">{r.id}</span>
              <Badge tone={Math.abs(r.deltaCm) < 0.3 ? 'success' : 'warning'}>{Math.abs(r.deltaCm) < 0.3 ? 'match' : `${r.deltaCm.toFixed(1)} cm`}</Badge>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[10.5px] text-faint">Read-only preview. Interactive pattern drafting is Milestone 6.</p>
      </div>
    </div>
  );
}

function SizeChart() {
  const doc = useStudio((s) => s.doc);
  const setSize = useStudio((s) => s.setSize);
  const schema = getSchema(doc.garmentTemplateId);
  const chart = useMemo(() => buildSizeChart(doc.garmentTemplateId, doc.fit), [doc.garmentTemplateId, doc.fit]);
  return (
    <div className="overflow-auto">
      <table className="w-full text-[11.5px] tabular-nums">
        <thead className="sticky top-0 bg-panel">
          <tr className="text-left text-muted">
            <th className="px-3 py-1.5 font-medium">{doc.fit} · {doc.unit}</th>
            {SIZE_CODES.map((sz) => (
              <th key={sz} className={cn('cursor-pointer px-2 py-1.5 text-right font-medium hover:text-fg', doc.size === sz && 'text-accent')} onClick={() => setSize(sz)}>
                {sz}
              </th>
            ))}
            {doc.size === 'custom' && <th className="px-3 py-1.5 text-right font-medium text-accent">Custom</th>}
          </tr>
        </thead>
        <tbody>
          {schema.definitions.map((d) => (
            <tr key={d.key} className="border-t border-border/60">
              <td className="px-3 py-1 text-muted">{d.label}</td>
              {SIZE_CODES.map((sz) => (
                <td key={sz} className={cn('px-2 py-1 text-right', doc.size === sz && 'bg-accent/10 text-fg')}>
                  {Number((doc.unit === 'in' ? chart[sz][d.key]! / 2.54 : chart[sz][d.key]!).toFixed(doc.unit === 'in' ? 2 : 1))}
                </td>
              ))}
              {doc.size === 'custom' && <td className="bg-accent/10 px-3 py-1 text-right">{Number((doc.unit === 'in' ? doc.measurements[d.key]! / 2.54 : doc.measurements[d.key]!).toFixed(doc.unit === 'in' ? 2 : 1))}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SimulationStatus() {
  const vp = useStudio((s) => s.viewport);
  const status = useStudio((s) => s.drapeStatus);
  const setViewport = useStudio((s) => s.setViewport);
  const fabricId = useStudio((s) => s.doc.fabricId);
  const overrides = useStudio((s) => s.doc.fabricOverrides);
  const fabric = resolveFabric(fabricId, overrides);
  const fd = fabricDrape(fabric.physical);
  const bar = (v: number) => (
    <span className="h-1.5 w-24 overflow-hidden rounded-full bg-border">
      <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%` }} />
    </span>
  );
  const rows: Array<[string, number, string]> = [
    ['Swing', 1 - Math.min(1, fd.sim.goal.far / 200), 'How far the fabric lags and flares when the shirt turns'],
    ['Stiffness', fd.sim.bendStiffness, 'Resistance to bending'],
    ['Settles', fd.sim.damping, 'How quickly motion dies out'],
    ['Wind response', Math.min(1, fd.windScale / 2.5), 'Lighter fabrics catch more air'],
  ];
  return (
    <div className="flex h-full flex-wrap items-start gap-6 p-3 text-[12px]">
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className="font-medium">Cloth motion</span>
          <Badge tone={vp.cloth && status === 'live' ? 'success' : 'default'}>{!vp.cloth ? 'Off' : status === 'live' ? 'Live' : status === 'draping' ? 'Starting' : 'Off'}</Badge>
        </div>
        <div className="flex gap-1.5">
          <button className={cn('rounded-md border px-2 py-0.5', vp.cloth ? 'border-accent/60 bg-accent/10' : 'border-border text-muted')} onClick={() => setViewport({ cloth: !vp.cloth })}>
            {vp.cloth ? 'On' : 'Off'}
          </button>
          <button disabled={!vp.cloth} className={cn('rounded-md border px-2 py-0.5 disabled:opacity-40', vp.wind > 0 ? 'border-accent/60 bg-accent/10' : 'border-border text-muted')} onClick={() => setViewport({ wind: vp.wind > 0 ? 0 : 0.6 })}>
            Wind
          </button>
        </div>
        <p className="text-[11px] text-faint">Turn the shirt to see it move.</p>
      </div>
      <div className="space-y-1.5">
        <div className="font-medium">{fabric.name}</div>
        {rows.map(([label, v, tip]) => (
          <div key={label} className="flex items-center gap-2" title={tip}>
            <span className="w-24 text-muted">{label}</span>
            {bar(v)}
          </div>
        ))}
      </div>
    </div>
  );
}

function HistoryList() {
  const past = useStudio((s) => s.past);
  const future = useStudio((s) => s.future);
  const undo = useStudio((s) => s.undo);
  const redo = useStudio((s) => s.redo);
  return (
    <ul className="py-1 text-[12px]">
      <li className="px-3 py-1 text-faint">Opened design</li>
      {past.map((h, i) => (
        <li
          key={`p${i}`}
          className="cursor-pointer px-3 py-1 hover:bg-elevated"
          onClick={() => {
            for (let k = 0; k < past.length - 1 - i; k++) undo();
          }}
        >
          {h.label}
        </li>
      ))}
      <li className="bg-accent/10 px-3 py-1 font-medium text-accent">● Current state</li>
      {future.map((h, i) => (
        <li
          key={`f${i}`}
          className="cursor-pointer px-3 py-1 text-faint hover:bg-elevated"
          onClick={() => {
            for (let k = 0; k <= i; k++) redo();
          }}
        >
          {h.label}
        </li>
      ))}
    </ul>
  );
}
