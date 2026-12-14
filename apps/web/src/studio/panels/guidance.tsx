/**
 * Beginner-friendly guidance UI: a fabric chooser in plain language and a print-method advisor.
 * Logic lives in @loomcad/material-engine (guide.ts); this file only presents it.
 */
import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, CircleAlert, CircleX, Info } from 'lucide-react';
import { FABRICS, PRINT_METHODS, WEIGHT_CLASSES, advisePrintMethods, fiberContent, printableMethods, resolveFabric, weightClass, type ArtworkTraits, type MethodAdvice, type WeightClass } from '@loomcad/material-engine';
import type { DesignLayer, Fabric } from '@loomcad/shared-types';
import { getTemplate } from '@loomcad/garment-engine';
import { Section } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useStudio } from '../store';
import { layerRaster } from '../rasters';

// ───────────────────────────── artwork analysis ─────────────────────────────

const traitsCache = new WeakMap<HTMLCanvasElement, { photographic: boolean; colorCount: number }>();

/** Estimate whether artwork is photographic and how many ink colours a flat design uses. */
function analyzeCanvas(canvas: HTMLCanvasElement) {
  const hit = traitsCache.get(canvas);
  if (hit) return hit;
  const S = 96;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(canvas, 0, 0, S, S);
  const px = g.getImageData(0, 0, S, S).data;
  const buckets = new Map<number, number>();
  let opaque = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3]! < 128) continue;
    opaque++;
    // 4 bits per channel
    const key = ((px[i]! >> 4) << 8) | ((px[i + 1]! >> 4) << 4) | (px[i + 2]! >> 4);
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  const significant = [...buckets.values()].filter((n) => n >= Math.max(3, opaque * 0.012)).length;
  const coveredBySignificant = [...buckets.values()].filter((n) => n >= Math.max(3, opaque * 0.012)).reduce((a, b) => a + b, 0);
  // Photos: colour spread across many buckets, no small set of inks covers the image.
  const photographic = buckets.size > 80 && coveredBySignificant / Math.max(1, opaque) < 0.8;
  const res = { photographic, colorCount: Math.max(1, Math.min(photographic ? 99 : 12, significant)) };
  traitsCache.set(canvas, res);
  return res;
}

export function useArtworkTraits(layer: DesignLayer | null): ArtworkTraits | null {
  const assets = useStudio((s) => s.doc.assets);
  const rev = useStudio((s) => s.textRevision);
  const [tick, setTick] = useState(0);
  const raster = layer ? layerRaster(layer, assets) : null;
  // Image rasters load asynchronously; poll briefly until ready.
  useEffect(() => {
    if (raster || !layer) return;
    const t = setTimeout(() => setTick((n) => n + 1), 300);
    return () => clearTimeout(t);
  }, [raster, layer, tick]);
  return useMemo(() => {
    if (!layer || !raster) return null;
    if (layer.kind === 'text') return { photographic: false, colorCount: 1, widthCm: layer.transform.width };
    return { ...analyzeCanvas(raster.canvas), widthCm: layer.transform.width };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer?.id, layer?.transform.width, raster, rev]);
}

// ───────────────────────────── print method advisor ─────────────────────────────

const VERDICT_UI = {
  recommended: { label: 'Recommended', cls: 'text-success', icon: CheckCircle2 },
  ok: { label: 'Works', cls: 'text-warning', icon: CircleAlert },
  avoid: { label: 'Avoid', cls: 'text-danger', icon: CircleX },
} as const;

const dots = (n: number, of = 3) => '●'.repeat(n) + '○'.repeat(of - n);

export function PrintMethodAdvisor({ layer }: { layer: DesignLayer }) {
  const fabricId = useStudio((s) => s.doc.fabricId);
  const overrides = useStudio((s) => s.doc.fabricOverrides);
  const colorHex = useStudio((s) => s.doc.colorHex);
  const quantity = useStudio((s) => s.doc.orderQuantity ?? 50);
  const traits = useArtworkTraits(layer);
  const s = useStudio.getState();
  const [open, setOpen] = useState<string | null>(null);
  const fabric = resolveFabric(fabricId, overrides);
  const advice: MethodAdvice[] = useMemo(
    () => (traits ? advisePrintMethods({ fabric, garmentHex: colorHex, artwork: traits, quantity }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [traits, fabricId, overrides, colorHex, quantity],
  );

  return (
    <div className="space-y-1.5" data-testid="print-advisor">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] text-muted" title="Ratings are rules of thumb from print-shop guidance. Order a sample first.">
          Print method
          {traits && <span className="text-faint"> · {traits.photographic ? 'photo' : `${traits.colorCount} col`}</span>}
        </span>
        <label className="flex items-center gap-1 text-[11px] text-muted" title="Pieces you plan to order">
          Qty
          <input
            type="number"
            min={1}
            value={quantity}
            onChange={(e) => s.commit('Order quantity', (d) => ({ ...d, orderQuantity: Math.max(1, Math.round(Number(e.target.value) || 1)) }), { mergeKey: 'qty' })}
            className="h-6 w-14 rounded border border-border bg-bg px-1 text-right tabular-nums text-fg"
          />
        </label>
      </div>
      {(advice.length ? advice : Object.values(PRINT_METHODS).map((m) => ({ method: m.id, verdict: 'ok' as const, score: 0, reasons: [] }))).map((a) => {
        const info = PRINT_METHODS[a.method];
        const v = VERDICT_UI[a.verdict];
        const active = layer.technique === a.method;
        return (
          <div key={a.method} className={cn('rounded-md border', active ? 'border-accent/60 bg-accent/10' : 'border-transparent hover:bg-elevated')}>
            <button
              className="flex w-full items-center gap-2 px-2 py-1 text-left"
              onClick={() => s.updateLayer(layer.id, { technique: a.method }, 'Print method')}
              data-method={a.method}
              title={[info.bestFor, ...a.reasons].join('\n')}
            >
              <v.icon className={cn('size-3.5 shrink-0', v.cls)} />
              <span className="flex-1 text-[12px]">{info.short}</span>
              <span className={cn('text-[10.5px]', v.cls)}>{v.label}</span>
              <span
                role="button"
                tabIndex={0}
                className="rounded p-0.5 text-faint hover:text-fg"
                title="Why?"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(open === a.method ? null : a.method);
                }}
              >
                <Info className="size-3" />
              </span>
            </button>
            {open === a.method && (
              <ul className="space-y-0.5 px-2 pb-1.5 pl-7.5 text-[11px] text-muted">
                {a.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────────── fabric chooser ─────────────────────────────

const CLASS_ORDER: WeightClass[] = ['light', 'mid', 'heavy', 'extra-heavy'];

function FiberBar({ fabric }: { fabric: Fabric }) {
  const f = fiberContent(fabric.composition);
  const parts = [
    { k: 'Cotton', v: f.cotton, c: '#e8e2d0' },
    { k: 'Polyester', v: f.polyester, c: '#a3c2b0' },
    { k: 'Other synthetic', v: f.otherSynthetic, c: '#c084fc' },
    { k: 'Natural fibre', v: f.otherNatural, c: '#86efac' },
  ].filter((p) => p.v > 0);
  return (
    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-border" title={fabric.composition}>
      {parts.map((p) => (
        <span key={p.k} style={{ width: `${p.v}%`, background: p.c }} />
      ))}
    </div>
  );
}

export function FabricChooser() {
  const fabricId = useStudio((s) => s.doc.fabricId);
  const colorHex = useStudio((s) => s.doc.colorHex);
  const setFabric = useStudio((s) => s.setFabric);
  const recommended = useStudio((s) => getTemplate(s.doc.garmentTemplateId)?.defaultFabricId);
  const groups = useMemo(() => {
    const g = new Map<WeightClass, Fabric[]>();
    for (const f of FABRICS) {
      const c = weightClass(f.physical.gsm);
      g.set(c, [...(g.get(c) ?? []), f]);
    }
    return CLASS_ORDER.filter((c) => g.has(c)).map((c) => ({ c, fabrics: g.get(c)!.sort((a, b) => a.physical.gsm - b.physical.gsm) }));
  }, []);

  return (
    <div className="space-y-2.5" data-testid="fabric-chooser">
      {groups.map(({ c, fabrics }) => (
        <div key={c}>
          <div className="mb-1 flex items-baseline justify-between" title={WEIGHT_CLASSES[c].feel}>
            <span className="text-[11.5px] font-semibold">{WEIGHT_CLASSES[c].label}</span>
            <span className="text-[10.5px] text-faint">{WEIGHT_CLASSES[c].range}</span>
          </div>
          <div className="space-y-1">
            {fabrics.map((f) => {
              const methods = printableMethods(f, colorHex);
              const active = fabricId === f.id;
              return (
                <button
                  key={f.id}
                  onClick={() => setFabric(f.id)}
                  data-fabric={f.id}
                  title={`${f.composition} — ${f.description}`}
                  className={cn('w-full rounded-md border px-2 py-1.5 text-left', active ? 'border-accent/60 bg-accent/10' : 'border-border hover:bg-elevated')}
                >
                  <div className="flex items-center gap-2">
                    <span className="size-4 shrink-0 rounded border border-border-strong" style={{ background: f.defaultColor }} />
                    <span className="min-w-0 flex-1 truncate text-[12px]">{f.name}</span>
                    {f.id === recommended && (
                      <span className="rounded bg-accent/15 px-1 text-[10px] text-accent" title="Recommended fabric for this garment">
                        Recommended
                      </span>
                    )}
                    <span className="text-[10.5px] tabular-nums text-faint">{f.physical.gsm} GSM</span>
                  </div>
                  <div className="mt-1">
                    <FiberBar fabric={f} />
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {methods.map((m) => (
                      <span key={m} className="rounded bg-success/10 px-1 text-[10px] text-success">
                        {PRINT_METHODS[m].short}
                      </span>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function GuidanceSection({ title, children }: { title: string; children: React.ReactNode }) {
  return <Section title={title}>{children}</Section>;
}
