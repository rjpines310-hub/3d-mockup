import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock, Plus, Shirt, Wand2 } from 'lucide-react';
import { SIZE_CODES, type FitProfile, type GarmentCategory } from '@loomcad/shared-types';
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { FABRICS, PROPERTY_RANGES } from '@loomcad/material-engine';
import { CHEST_EASE, MEASUREMENT_SCHEMAS, buildSizeChart, evaluateFit, tshirtFromBody, type BodyMeasurements, type EaseProfile } from '@loomcad/measurement-engine';
import { Badge, Button, Card, Select } from '@/components/ui';
import { PageHeader } from '@/components/AppShell';
import { cn } from '@/lib/utils';
import { NumberField } from '@/studio/panels/fields';
import { NewProjectDialog } from './Projects';

const CATEGORY_LABEL: Record<GarmentCategory, string> = {
  tops: 'Tops',
  outerwear: 'Outerwear',
  bottoms: 'Bottoms',
  'full-body': 'Full-body',
  sportswear: 'Sportswear',
  uniforms: 'Uniforms',
  accessories: 'Accessories',
};

export function GarmentLibraryPage() {
  const [cat, setCat] = useState<GarmentCategory | 'all'>('all');
  const list = GARMENT_TEMPLATES.filter((t) => cat === 'all' || t.category === cat);
  return (
    <div>
      <PageHeader
        title="Garment Library"
        description="Every template owns its panels, measurement schema, design zones and geometry builder. Templates marked Planned are catalogued with their panel lists but do not have a geometry builder yet; they will not fall back to the T-shirt mesh."
      />
      <div className="flex flex-wrap gap-1 px-8 py-4">
        <Button size="sm" variant="toggle" active={cat === 'all'} onClick={() => setCat('all')}>
          All ({GARMENT_TEMPLATES.length})
        </Button>
        {(Object.keys(CATEGORY_LABEL) as GarmentCategory[]).map((c) => (
          <Button key={c} size="sm" variant="toggle" active={cat === c} onClick={() => setCat(c)}>
            {CATEGORY_LABEL[c]}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-4 px-8 pb-10">
        {list.map((t) => (
          <Card key={t.id} className={cn('flex flex-col p-4', t.status === 'available' && 'border-accent/40')}>
            <div className="flex items-start justify-between gap-2">
              <div className={cn('flex size-9 items-center justify-center rounded-lg', t.status === 'available' ? 'bg-accent/15 text-accent' : 'bg-elevated text-faint')}>
                <Shirt className="size-4" />
              </div>
              {t.status === 'available' ? (
                <Badge tone="success">
                  <CheckCircle2 className="mr-1 size-3" /> Available
                </Badge>
              ) : (
                <Badge>
                  <Clock className="mr-1 size-3" /> Milestone {t.plannedMilestone}
                </Badge>
              )}
            </div>
            <div className="mt-3 text-[13.5px] font-medium">{t.name}</div>
            <div className="text-[11px] uppercase tracking-wide text-faint">{CATEGORY_LABEL[t.category]}</div>
            <p className="mt-2 flex-1 text-[12px] text-muted">{t.description}</p>
            <div className="mt-3 flex flex-wrap gap-1">
              {(t.components ?? t.panels).map((p) => (
                <span key={p} className="rounded bg-elevated px-1.5 py-0.5 text-[10.5px] text-muted">
                  {p}
                </span>
              ))}
            </div>
            <div className="mt-2 text-[11px] text-faint">Recommended fabric: {FABRICS.find((f) => f.id === t.defaultFabricId)?.name}</div>
            {t.measurementSchemaId && (
              <div className="text-[11px] text-faint">Measurement schema: {MEASUREMENT_SCHEMAS[t.measurementSchemaId]?.definitions.length ?? 0} measurements</div>
            )}
            {t.status === 'available' && (
              <div className="mt-3 flex gap-2">
                <NewProjectDialog
                  defaultTemplate={t.id}
                  className="flex flex-1 [&>button]:w-full"
                  trigger={
                    <Button size="sm" className="flex-1">
                      <Plus /> New project
                    </Button>
                  }
                />
                <Link to="/app/studio" title="Try it in the studio without saving">
                  <Button size="sm" variant="secondary">
                    <Wand2 /> Try
                  </Button>
                </Link>
              </div>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}

export function FabricLibraryPage() {
  return (
    <div>
      <PageHeader title="Fabric Library" description="Visual properties drive the real-time renderer; physical properties are stored for simulation, costing and tech packs." />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4 px-8 py-6">
        {FABRICS.map((f) => (
          <Card key={f.id} className="p-4">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-lg border border-border-strong" style={{ background: f.defaultColor }} />
              <div>
                <div className="text-[13.5px] font-medium">{f.name}</div>
                <div className="text-[11.5px] text-faint">{f.composition}</div>
              </div>
            </div>
            <p className="mt-3 text-[12px] text-muted">{f.description}</p>
            <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[11.5px]">
              {(['gsm', 'thicknessMm', 'stretchPercent', 'stiffness', 'drape', 'friction'] as const).map((k) => (
                <div key={k} className="flex justify-between">
                  <span className="text-faint">{PROPERTY_RANGES[k].label}</span>
                  <span className="tabular-nums">{f.physical[k]}</span>
                </div>
              ))}
              <div className="flex justify-between">
                <span className="text-faint">Surface</span>
                <span>{f.visual.textureKind}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-faint">Roughness</span>
                <span className="tabular-nums">{f.visual.roughness}</span>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

const DEFAULT_BODY: BodyMeasurements = { chest: 100, waist: 86, hip: 98, shoulderWidth: 45, armLength: 62, neckCircumference: 39, backLength: 45, height: 178, inseam: 81, thigh: 58 };

export function MeasurementStudioPage() {
  const [schemaId, setSchemaId] = useState('tshirt-classic');
  const [fit, setFit] = useState<FitProfile>('unisex');
  const [unit, setUnit] = useState<'cm' | 'in'>('cm');
  const [body, setBody] = useState<BodyMeasurements>(DEFAULT_BODY);
  const [ease, setEase] = useState<EaseProfile>('regular');
  const schema = MEASUREMENT_SCHEMAS[schemaId]!;
  const chart = useMemo(() => buildSizeChart(schemaId, fit), [schemaId, fit]);
  const derived = useMemo(() => tshirtFromBody(body, ease, fit), [body, ease, fit]);
  const fitEval = useMemo(() => evaluateFit(derived, body), [derived, body]);
  const conv = (v: number) => Number((unit === 'in' ? v / 2.54 : v).toFixed(unit === 'in' ? 2 : 1));
  return (
    <div>
      <PageHeader title="Measurement Studio" description="Garment-specific measurement schemas, graded size charts (XS–5XL) with plus-size grade breaks, and body-to-finished conversion with wearing ease." />
      <div className="flex gap-2 px-8 py-4">
        <Select className="w-56" value={schemaId} onChange={(e) => setSchemaId(e.target.value)}>
          <option value="tshirt-classic">T-shirt</option>
          <option value="hoodie-pullover">Hoodie</option>
          <option value="pants-trouser">Pants</option>
        </Select>
        <Select className="w-32" value={fit} onChange={(e) => setFit(e.target.value as FitProfile)}>
          <option value="unisex">Unisex</option>
          <option value="mens">Men's</option>
          <option value="womens">Women's</option>
        </Select>
        <Select className="w-24" value={unit} onChange={(e) => setUnit(e.target.value as 'cm' | 'in')}>
          <option value="cm">cm</option>
          <option value="in">in</option>
        </Select>
      </div>
      <div className="px-8">
        <Card className="overflow-x-auto">
          <table className="w-full text-[12px] tabular-nums">
            <thead>
              <tr className="border-b border-border text-left text-muted">
                <th className="px-3 py-2 font-medium">Measurement</th>
                <th className="px-3 py-2 font-medium">Grade / size</th>
                {SIZE_CODES.map((s) => (
                  <th key={s} className="px-3 py-2 text-right font-medium">
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {schema.definitions.map((d) => (
                <tr key={d.key} className="border-b border-border/50" title={d.description}>
                  <td className="px-3 py-1.5">
                    {d.label} <span className="text-[10.5px] text-faint">({d.group})</span>
                  </td>
                  <td className="px-3 py-1.5 text-faint">±{conv(d.gradeStep)}</td>
                  {SIZE_CODES.map((s) => (
                    <td key={s} className={cn('px-3 py-1.5 text-right', s === 'M' && 'text-accent')}>
                      {conv(chart[s][d.key]!)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
      {schemaId === 'tshirt-classic' && (
        <div className="grid grid-cols-[1fr_1fr] gap-6 px-8 py-8">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[13.5px] font-semibold">Body measurements</h3>
              <Select className="w-36" value={ease} onChange={(e) => setEase(e.target.value as EaseProfile)}>
                {(Object.keys(CHEST_EASE) as EaseProfile[]).map((k) => (
                  <option key={k} value={k}>
                    {k} ({CHEST_EASE[k] > 0 ? '+' : ''}
                    {CHEST_EASE[k]} cm)
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(body) as Array<keyof BodyMeasurements>).map((k) => (
                <div key={k} className="grid grid-cols-[1fr_110px] items-center gap-2">
                  <span className="text-[12px] capitalize text-muted">{k.replace(/([A-Z])/g, ' $1')}</span>
                  <NumberField value={body[k]} length unit={unit} min={10} max={250} onChange={(v) => setBody({ ...body, [k]: v })} />
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-faint">Body shape is taken only from these explicit measurements, never inferred from a clothing size.</p>
          </Card>
          <Card className="p-4">
            <h3 className="mb-3 text-[13.5px] font-semibold">Derived finished T-shirt & fit evaluation</h3>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-[12px]">
              {Object.entries(derived).map(([k, v]) => (
                <div key={k} className="flex justify-between">
                  <span className="text-muted">{schema.definitions.find((d) => d.key === k)?.label ?? k}</span>
                  <span className="tabular-nums">{conv(v)}</span>
                </div>
              ))}
            </div>
            <div className="mt-4 space-y-1.5">
              {fitEval.map((f) => (
                <div key={f.area} className="flex items-center justify-between text-[12px]">
                  <span>{f.area}</span>
                  <span className="flex items-center gap-2 tabular-nums">
                    {f.easeCm > 0 ? '+' : ''}
                    {conv(f.easeCm)} {unit}
                    <Badge tone={f.verdict === 'tight' ? 'danger' : f.verdict === 'loose' ? 'warning' : 'success'}>{f.verdict}</Badge>
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

export function PlannedPage({ title, milestone, description, items }: { title: string; milestone: number; description: string; items: string[] }) {
  return (
    <div>
      <PageHeader title={title} description={description} />
      <div className="px-8 py-8">
        <Card className="max-w-2xl p-6">
          <Badge tone="accent">Scheduled for Milestone {milestone}</Badge>
          <p className="mt-3 text-[13px] text-muted">This module is not implemented yet. The engines and database tables it builds on are already in place:</p>
          <ul className="mt-3 list-inside list-disc space-y-1 text-[12.5px] text-muted">
            {items.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
