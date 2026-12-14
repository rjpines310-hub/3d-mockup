import { useEffect, useState } from 'react';
import type { Unit } from '@loomcad/shared-types';
import { fromUnit, toUnit } from '@loomcad/measurement-engine';
import { cn } from '@/lib/utils';

/**
 * Numeric field that commits on every valid keystroke (live 3D sync) and on scrub.
 * Displays `unit` but always reports centimetres when `length` is set.
 */
export function NumberField({
  label,
  value,
  onChange,
  step = 0.1,
  min,
  max,
  suffix,
  length,
  unit = 'cm',
  digits,
  className,
  disabled,
}: {
  label?: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  length?: boolean;
  unit?: Unit;
  digits?: number;
  className?: string;
  disabled?: boolean;
}) {
  const shown = length ? toUnit(value, unit) : value;
  const d = digits ?? (length && unit === 'in' ? 2 : 1);
  const fmt = (v: number) => String(Number(v.toFixed(d)));
  const [text, setText] = useState(fmt(shown));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(fmt(shown));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, focused, d]);

  const commit = (raw: string) => {
    const v = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(v)) return;
    let cm = length ? fromUnit(v, unit) : v;
    if (min !== undefined) cm = Math.max(min, cm);
    if (max !== undefined) cm = Math.min(max, cm);
    onChange(cm);
  };

  const scrub = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (disabled) return;
    e.preventDefault();
    const startX = e.clientX;
    const startV = shown;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dv = Math.round((ev.clientX - startX) / 2) * step * (ev.shiftKey ? 10 : 1);
      commit(String(startV + dv));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  return (
    <label className={cn('flex h-8 items-center rounded-md border border-border bg-bg focus-within:border-accent/60', disabled && 'opacity-50', className)}>
      {label && (
        <span onPointerDown={scrub} className="flex h-full w-7 shrink-0 cursor-ew-resize select-none items-center justify-center border-r border-border text-[10.5px] font-semibold text-faint hover:text-fg" title="Drag to scrub (Shift = ×10)">
          {label}
        </span>
      )}
      <input
        type="number"
        disabled={disabled}
        className="h-full w-full min-w-0 bg-transparent px-2 text-[12.5px] tabular-nums text-fg focus:outline-none"
        value={text}
        step={length ? (unit === 'in' ? step / 2.54 : step) : step}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setText(fmt(shown));
        }}
        onChange={(e) => {
          setText(e.target.value);
          commit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          e.stopPropagation();
        }}
      />
      <span className="pr-2 text-[11px] text-faint">{suffix ?? (length ? unit : '')}</span>
    </label>
  );
}

function hexToHsv(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max ? d / max : 0, max];
}

function hsvToHex(h: number, s: number, v: number) {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return '#' + [f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Colour picker: saturation/brightness square, hue strip and a hex field. */
export function ColorField({ value, onChange, label }: { value: string; onChange: (hex: string) => void; label?: string }) {
  const [text, setText] = useState(value);
  const [hsv, setHsv] = useState(() => hexToHsv(value));
  useEffect(() => {
    setText(value);
    // Keep the hue when the colour is grey/black (hue is undefined there).
    setHsv((cur) => (hsvToHex(...cur) === value.toLowerCase() ? cur : hexToHsv(value)));
  }, [value]);
  const set = (h: number, s: number, v: number) => {
    setHsv([h, s, v]);
    onChange(hsvToHex(h, s, v));
  };
  const drag = (e: React.PointerEvent<HTMLDivElement>, apply: (fx: number, fy: number) => void) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      apply(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)));
    };
    move(e);
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  const [h, sat, val] = hsv;
  return (
    <div className="space-y-2" aria-label={label ?? 'Colour'} data-testid="color-picker">
      <div
        className="relative h-28 w-full cursor-crosshair touch-none rounded-md"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${h} 100% 50%))` }}
        onPointerDown={(e) => drag(e, (fx, fy) => set(h, fx, 1 - fy))}
      >
        <span
          className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
          style={{ left: `${sat * 100}%`, top: `${(1 - val) * 100}%`, background: value }}
        />
      </div>
      <div
        className="relative h-3 w-full cursor-pointer touch-none rounded-full"
        style={{ background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }}
        onPointerDown={(e) => drag(e, (fx) => set(fx * 359.9, sat, val))}
      >
        <span
          className="pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
          style={{ left: `${(h / 360) * 100}%`, background: `hsl(${h} 100% 50%)` }}
        />
      </div>
      <div className="flex items-center gap-2">
        <span className="size-8 shrink-0 rounded-md border border-border-strong" style={{ background: value }} />
        <input
          className="h-8 w-full rounded-md border border-border bg-bg px-2 font-mono text-[12px] uppercase text-fg focus:border-accent/60 focus:outline-none"
          value={text}
          spellCheck={false}
          aria-label="Hex colour"
          onChange={(e) => {
            let t = e.target.value.trim();
            if (t && !t.startsWith('#')) t = '#' + t;
            setText(t);
            if (/^#[0-9a-fA-F]{6}$/.test(t)) onChange(t.toLowerCase());
            else if (/^#[0-9a-fA-F]{3}$/.test(t)) onChange(('#' + [...t.slice(1)].map((c) => c + c).join('')).toLowerCase());
          }}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </div>
    </div>
  );
}

export const GARMENT_SWATCHES = ['#f2f2f0', '#111214', '#2b2f36', '#8a8f98', '#1f3a5f', '#2f5d50', '#7a1f2b', '#c8553d', '#e8b04a', '#d7c4a3', '#6b4f9e', '#ec8fb0'];
