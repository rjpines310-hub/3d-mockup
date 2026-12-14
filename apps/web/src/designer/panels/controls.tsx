import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Paint } from '@loomcad/canvas-engine';
import { Slider } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useDesigner } from '../store';

/** Numeric input with a drag-to-scrub label. Commits on change; Enter/blur for typed values. */
export function NumberField({
  label,
  value,
  onChange,
  step = 1,
  min,
  max,
  suffix,
  className,
  title,
  onScrubStart,
  onScrubEnd,
}: {
  label?: ReactNode;
  value: number;
  onChange(v: number): void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  className?: string;
  title?: string;
  onScrubStart?(): void;
  onScrubEnd?(): void;
}) {
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value]);
  const clamp = (v: number) => Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v));
  const commit = () => {
    const v = parseFloat(text);
    if (Number.isFinite(v)) onChange(clamp(v));
    else setText(fmt(value));
  };
  const scrub = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX, start = value;
    onScrubStart?.();
    const move = (ev: PointerEvent) => onChange(clamp(Math.round((start + ((ev.clientX - startX) * step) / (ev.shiftKey ? 0.1 : 1)) / step) * step));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onScrubEnd?.();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <label className={cn('flex h-7 min-w-0 items-center rounded-md border border-border bg-bg pl-1.5 focus-within:border-accent/60', className)} title={title}>
      {label !== undefined && (
        <span onPointerDown={scrub} className="w-4 shrink-0 cursor-ew-resize select-none text-center text-[10.5px] font-medium text-faint">
          {label}
        </span>
      )}
      <input
        className="h-full w-full min-w-0 bg-transparent px-1 text-[12px] tabular-nums text-fg outline-none"
        value={text}
        inputMode="decimal"
        onFocus={(e) => {
          focused.current = true;
          e.target.select();
        }}
        onBlur={() => {
          focused.current = false;
          commit();
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const v = clamp(value + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
            onChange(v);
            setText(fmt(v));
          }
        }}
      />
      {suffix && <span className="pr-1.5 text-[10.5px] text-faint">{suffix}</span>}
    </label>
  );
}

const fmt = (v: number) => String(Math.round(v * 100) / 100);

export function SliderRow({ label, value, min, max, step = 1, onChange, suffix, title }: { label: string; value: number; min: number; max: number; step?: number; onChange(v: number): void; suffix?: string; title?: string }) {
  return (
    <div className="grid grid-cols-[78px_1fr_44px] items-center gap-2" title={title}>
      <span className="truncate text-[11.5px] text-muted">{label}</span>
      <Slider value={[value]} min={min} max={max} step={step} onValueChange={([v]) => onChange(v!)} onDoubleClick={() => onChange(min < 0 ? 0 : min)} />
      <span className="text-right text-[11px] tabular-nums text-faint">
        {Math.round(value * 10) / 10}
        {suffix}
      </span>
    </div>
  );
}

export function ColorSwatch({ value, onChange, title, className }: { value: string; onChange(v: string): void; title?: string; className?: string }) {
  return (
    <label className={cn('relative block size-7 shrink-0 cursor-pointer overflow-hidden rounded-md border border-border-strong', className)} title={title} style={{ background: value }}>
      <input type="color" value={toHex6(value)} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
    </label>
  );
}

export function ColorField({ value, onChange, label }: { value: string; onChange(v: string): void; label?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div className="flex items-center gap-1.5">
      <ColorSwatch value={value} onChange={onChange} title={label} />
      <input
        className="h-7 w-full min-w-0 rounded-md border border-border bg-bg px-2 font-mono text-[11.5px] uppercase text-fg outline-none focus:border-accent/60"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => (/^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(text) ? onChange(text.startsWith('#') ? text : `#${text}`) : setText(value))}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    </div>
  );
}

export function toHex6(c: string) {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
  return '#000000';
}

/** Solid / linear / radial / none paint editor. */
export function PaintField({ value, onChange, allowNone = true }: { value: Paint; onChange(p: Paint, merge?: boolean): void; allowNone?: boolean }) {
  const fg = useDesigner((s) => s.fg);
  const kinds: Paint['type'][] = allowNone ? ['none', 'solid', 'linear', 'radial'] : ['solid', 'linear', 'radial'];
  const first = value.type === 'solid' ? value.color : value.type === 'none' ? fg : value.stops[0]?.color ?? fg;
  const last = value.type === 'linear' || value.type === 'radial' ? value.stops[value.stops.length - 1]?.color ?? '#ffffff' : '#ffffff';
  const set = (t: Paint['type']) => {
    if (t === 'none') onChange({ type: 'none' });
    else if (t === 'solid') onChange({ type: 'solid', color: first });
    else if (t === 'linear') onChange({ type: 'linear', angle: value.type === 'linear' ? value.angle : 90, stops: [{ offset: 0, color: first }, { offset: 1, color: last }] });
    else onChange({ type: 'radial', stops: [{ offset: 0, color: first }, { offset: 1, color: last }] });
  };
  return (
    <div className="space-y-2">
      <div className="flex rounded-md border border-border bg-bg p-0.5">
        {kinds.map((k) => (
          <button key={k} onClick={() => set(k)} className={cn('h-6 flex-1 rounded text-[11px] capitalize text-muted hover:text-fg', value.type === k && 'bg-elevated text-fg')}>
            {k}
          </button>
        ))}
      </div>
      {value.type === 'solid' && <ColorField value={value.color} onChange={(c) => onChange({ type: 'solid', color: c }, true)} />}
      {(value.type === 'linear' || value.type === 'radial') && (
        <>
          <div className="h-3 rounded border border-border" style={{ background: `linear-gradient(90deg, ${value.stops.map((s) => `${s.color} ${s.offset * 100}%`).join(',')})` }} />
          <div className="grid grid-cols-2 gap-2">
            <ColorField value={value.stops[0]!.color} onChange={(c) => onChange({ ...value, stops: [{ ...value.stops[0]!, color: c }, ...value.stops.slice(1)] }, true)} />
            <ColorField value={value.stops[value.stops.length - 1]!.color} onChange={(c) => onChange({ ...value, stops: [...value.stops.slice(0, -1), { ...value.stops[value.stops.length - 1]!, color: c }] }, true)} />
          </div>
          {value.type === 'linear' && <SliderRow label="Angle" value={value.angle} min={0} max={360} onChange={(a) => onChange({ ...value, angle: a }, true)} suffix="°" />}
        </>
      )}
    </div>
  );
}

export function PanelSection({ title, children, actions, defaultOpen = true }: { title: string; children: ReactNode; actions?: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-border px-3 py-2.5">
      <div className="flex items-center justify-between">
        <button className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted hover:text-fg" onClick={() => setOpen(!open)}>
          <span className={cn('inline-block transition-transform', open ? 'rotate-90' : '')}>›</span> {title}
        </button>
        {actions}
      </div>
      {open && <div className="mt-2.5 space-y-2">{children}</div>}
    </section>
  );
}

export function IconBtn({ title, onClick, children, active, disabled, className, testId }: { title: string; onClick?(): void; children: ReactNode; active?: boolean; disabled?: boolean; className?: string; testId?: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-elevated hover:text-fg disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-[15px]',
        active && 'bg-accent/15 text-accent hover:bg-accent/20 hover:text-accent',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange(v: T): void }) {
  return (
    <div className="flex rounded-md border border-border bg-bg p-0.5">
      {options.map((o) => (
        <button key={o.value} title={o.title} onClick={() => onChange(o.value)} className={cn('flex h-6 flex-1 items-center justify-center rounded text-[11px] text-muted hover:text-fg [&_svg]:size-3.5', value === o.value && 'bg-elevated text-fg')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
