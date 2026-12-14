import { Camera, Footprints, Hand, Orbit, PersonStanding, RefreshCw, RotateCcw, Shirt, Sun, Wind } from 'lucide-react';
import { garmentFamily } from '@loomcad/garment-engine';
import { Button } from '@/components/ui';
import { useStudio, type ViewName } from '../store';

const BACKDROPS = ['#a9b8a3', '#d9d4cb', '#c9b8a0', '#8e98a6', '#3b3d40'];

const VIEWS: Array<[ViewName, string, string]> = [
  ['front', 'Front', 'F'],
  ['back', 'Back', 'B'],
  ['left', 'Left', 'L'],
  ['right', 'Right', 'R'],
  ['top', 'Top', 'T'],
  ['bottom', 'Bottom', ''],
];

export function ViewToolbar({ onScreenshot }: { onScreenshot: () => void }) {
  const vp = useStudio((s) => s.viewport);
  const setViewport = useStudio((s) => s.setViewport);
  const requestView = useStudio((s) => s.requestView);
  const resetDrape = useStudio((s) => s.resetDrape);
  const worn = vp.presentation === 'ghost';
  // Walking is a T-shirt feature (every cut of it).
  const canWalk = useStudio((s) => garmentFamily(s.doc.garmentTemplateId) === 'tshirt-classic') && worn;
  return (
    <>
      <div className="pointer-events-auto absolute bottom-3 left-3 flex items-center gap-0.5 rounded-lg border border-border bg-panel/90 p-1 shadow-lg backdrop-blur">
        {VIEWS.map(([v, label, key]) => (
          <Button key={v} size="xs" variant="ghost" onClick={() => requestView(v)} title={key ? `${label} view (${key})` : `${label} view`}>
            {label}
          </Button>
        ))}
        <div className="mx-1 h-4 w-px bg-border" />
        <Button size="xs" variant="ghost" title="Reset view (Home)" onClick={() => requestView('reset')} data-testid="reset-view">
          <RotateCcw /> Reset view
        </Button>
      </div>
      <div className="pointer-events-auto absolute left-3 right-3 top-3 ml-auto flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap items-center justify-end gap-0.5 rounded-lg border border-border bg-panel/90 p-1 shadow-lg backdrop-blur">
        <Button size="icon-xs" variant="toggle" active={vp.shadows} title="Shadows" onClick={() => setViewport({ shadows: !vp.shadows })}>
          <Sun />
        </Button>
        <Button size="icon-xs" variant="toggle" active={vp.autoRotate} title="Turntable" onClick={() => setViewport({ autoRotate: !vp.autoRotate })}>
          <Orbit />
        </Button>
        <Button size="icon-xs" variant="toggle" active={vp.cloth} title="Cloth motion (follows the fabric)" onClick={() => setViewport({ cloth: !vp.cloth })}>
          <Shirt />
        </Button>
        <Button size="icon-xs" variant="toggle" active={vp.wind > 0} disabled={!vp.cloth} title="Wind" onClick={() => setViewport({ wind: vp.wind > 0 ? 0 : 0.6 })}>
          <Wind />
        </Button>
        <Button size="icon-xs" variant="toggle" active={vp.cloth && vp.grabCloth} disabled={!vp.cloth} title="Grab cloth: drag the garment to fix the drape" onClick={() => setViewport({ grabCloth: !vp.grabCloth })} data-testid="grab-cloth">
          <Hand />
        </Button>
        <Button size="icon-xs" variant="toggle" active={vp.cloth && canWalk && vp.walk} disabled={!vp.cloth || !canWalk} title={canWalk ? 'Walk: the model walks and the cloth moves with it' : 'Walk (T-shirt, worn view)'} onClick={() => setViewport({ walk: !vp.walk })} data-testid="walk">
          <Footprints />
        </Button>
        <Button size="icon-xs" variant="toggle" active={vp.showBody} disabled={!vp.cloth || vp.presentation !== 'ghost'} title="Show body: the 3D body the garment is worn on" onClick={() => setViewport({ showBody: !vp.showBody })} data-testid="body-model">
          <PersonStanding />
        </Button>
        <Button size="icon-xs" variant="ghost" disabled={!vp.cloth} title="Reset drape: put the garment on again (clears crumples)" onClick={resetDrape} data-testid="reset-drape">
          <RefreshCw />
        </Button>
        <select
          className="h-6 rounded bg-transparent px-1 text-[11px] text-muted hover:text-fg focus:outline-none"
          value={vp.scene === 'studio' ? 'studio' : `photo-${vp.gobo}`}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'studio') setViewport({ scene: 'studio' });
            else setViewport({ scene: 'photo', gobo: v.slice(6) as typeof vp.gobo });
          }}
          title="Scene"
          aria-label="Scene"
        >
          <option value="photo-leaves">Photo · leaf shadows</option>
          <option value="photo-blinds">Photo · window blinds</option>
          <option value="photo-none">Photo · soft light</option>
          <option value="studio">Studio (dark)</option>
        </select>
        <select
          className="h-6 rounded bg-transparent px-1 text-[11px] text-muted hover:text-fg focus:outline-none"
          value={vp.presentation}
          onChange={(e) => setViewport({ presentation: e.target.value as typeof vp.presentation })}
          title="Presentation"
          aria-label="Presentation"
        >
          <option value="ghost">Worn</option>
          <option value="hanger">On hanger</option>
        </select>
        {vp.scene === 'photo' ? (
          <>
            {BACKDROPS.map((c) => (
              <button
                key={c}
                className={`size-4 rounded-full border ${vp.backdrop === c ? 'border-fg' : 'border-border-strong'}`}
                style={{ background: c }}
                title={`Backdrop ${c}`}
                onClick={() => setViewport({ backdrop: c })}
              />
            ))}
            <input type="color" value={vp.backdrop} onChange={(e) => setViewport({ backdrop: e.target.value })} className="size-6" title="Backdrop colour" />
          </>
        ) : (
          <>
            <select
              className="h-6 rounded bg-transparent px-1 text-[11px] text-muted hover:text-fg focus:outline-none"
              value={vp.environment}
              onChange={(e) => setViewport({ environment: e.target.value as typeof vp.environment })}
              title="Lighting"
            >
              <option value="studio">Studio</option>
              <option value="soft">Soft</option>
              <option value="contrast">Contrast</option>
            </select>
            <input type="color" value={vp.background} onChange={(e) => setViewport({ background: e.target.value })} className="size-6" title="Background" />
          </>
        )}
        <div className="mx-1 h-4 w-px bg-border" />
        <Button size="xs" variant="default" onClick={onScreenshot} title="Export screenshot">
          <Camera /> Export PNG
        </Button>
      </div>
    </>
  );
}
