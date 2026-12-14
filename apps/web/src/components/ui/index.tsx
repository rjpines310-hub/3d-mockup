/**
 * shadcn/ui-style primitives (Radix + CVA + tailwind-merge), adapted to the DropMesh theme.
 */
import * as React from 'react';
import * as SliderPrimitive from '@radix-ui/react-slider';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cva, type VariantProps } from 'class-variance-authority';
import { ChevronRight, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-accent text-on-accent hover:bg-accent/90',
        secondary: 'bg-elevated text-fg border border-border-strong hover:bg-border',
        ghost: 'text-muted hover:text-fg hover:bg-elevated',
        outline: 'border border-border-strong text-fg hover:bg-elevated',
        danger: 'bg-danger/15 text-danger border border-danger/30 hover:bg-danger/25',
        toggle: 'text-muted hover:text-fg hover:bg-elevated data-[active=true]:bg-accent/15 data-[active=true]:text-accent',
      },
      size: {
        default: 'h-8 px-3',
        sm: 'h-7 px-2.5 text-[12px]',
        xs: 'h-6 px-2 text-[11px]',
        lg: 'h-10 px-5 text-[13.5px]',
        icon: 'size-8',
        'icon-sm': 'size-7',
        'icon-xs': 'size-6',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  active?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, active, ...props }, ref) => (
  <button ref={ref} data-active={active ? 'true' : undefined} className={cn(buttonVariants({ variant, size }), className)} {...props} />
));
Button.displayName = 'Button';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'h-8 w-full rounded-md border border-border bg-bg px-2.5 text-[12.5px] text-fg placeholder:text-faint focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Label = ({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) => (
  <label className={cn('text-[11px] font-medium uppercase tracking-wide text-muted', className)} {...props} />
);

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    className={cn('h-8 w-full rounded-md border border-border bg-bg px-2 text-[12.5px] text-fg focus:border-accent/60 focus:outline-none', className)}
    {...props}
  />
));
Select.displayName = 'Select';

export const Slider = React.forwardRef<React.ElementRef<typeof SliderPrimitive.Root>, React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>>(
  ({ className, ...props }, ref) => (
    <SliderPrimitive.Root ref={ref} className={cn('relative flex h-4 w-full touch-none select-none items-center', className)} {...props}>
      <SliderPrimitive.Track className="relative h-1 w-full grow overflow-hidden rounded-full bg-border-strong">
        <SliderPrimitive.Range className="absolute h-full bg-accent" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb className="block size-3 rounded-full border border-accent bg-fg shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40" />
    </SliderPrimitive.Root>
  ),
);
Slider.displayName = 'Slider';

export const Tabs = TabsPrimitive.Root;
export const TabsList = ({ className, ...props }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>) => (
  <TabsPrimitive.List className={cn('flex items-center gap-0.5 border-b border-border px-2', className)} {...props} />
);
export const TabsTrigger = ({ className, ...props }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>) => (
  <TabsPrimitive.Trigger
    className={cn(
      'relative flex h-9 items-center gap-1.5 px-2.5 text-[12px] font-medium text-muted transition-colors hover:text-fg data-[state=active]:text-fg data-[state=active]:after:absolute data-[state=active]:after:inset-x-2 data-[state=active]:after:-bottom-px data-[state=active]:after:h-[2px] data-[state=active]:after:rounded-full data-[state=active]:after:bg-accent [&_svg]:size-3.5',
      className,
    )}
    {...props}
  />
);
export const TabsContent = ({ className, ...props }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>) => (
  <TabsPrimitive.Content className={cn('min-h-0 flex-1 overflow-y-auto focus-visible:outline-none', className)} {...props} />
);

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
export function DialogContent({ className, children, title, description }: { className?: string; children: React.ReactNode; title: string; description?: string }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
      <DialogPrimitive.Content
        className={cn('fixed left-1/2 top-1/2 z-50 w-[440px] max-w-[92vw] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border-strong bg-panel p-5 shadow-2xl focus:outline-none', className)}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <DialogPrimitive.Title className="text-[15px] font-semibold">{title}</DialogPrimitive.Title>
            {description && <DialogPrimitive.Description className="mt-1 text-[12.5px] text-muted">{description}</DialogPrimitive.Description>}
          </div>
          <DialogPrimitive.Close className="rounded p-1 text-muted hover:bg-elevated hover:text-fg">
            <X className="size-4" />
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export const Card = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('rounded-xl border border-border bg-panel', className)} {...props} />
);

export const Badge = ({ className, tone = 'default', ...props }: React.HTMLAttributes<HTMLSpanElement> & { tone?: 'default' | 'accent' | 'success' | 'warning' | 'danger' }) => (
  <span
    className={cn(
      'inline-flex h-5 items-center rounded px-1.5 text-[10.5px] font-semibold uppercase tracking-wide',
      tone === 'default' && 'bg-elevated text-muted',
      tone === 'accent' && 'bg-accent/15 text-accent',
      tone === 'success' && 'bg-success/15 text-success',
      tone === 'warning' && 'bg-warning/15 text-warning',
      tone === 'danger' && 'bg-danger/15 text-danger',
      className,
    )}
    {...props}
  />
);

export const Separator = ({ className }: { className?: string }) => <div className={cn('h-px w-full bg-border', className)} />;

/** Remembered open/closed state of collapsible sections (per title, kept across reloads). */
const sectionOpen = (title: string, fallback: boolean) => {
  try {
    const v = localStorage.getItem(`loomcad.section.${title}`);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
};

/** Panel section; click the header to collapse or expand it. */
export function Section({
  title,
  children,
  actions,
  className,
  defaultOpen = true,
}: {
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(() => sectionOpen(title, defaultOpen));
  const toggle = () =>
    setOpen((o) => {
      try {
        localStorage.setItem(`loomcad.section.${title}`, o ? '0' : '1');
      } catch {
        /* storage unavailable */
      }
      return !o;
    });
  return (
    <section className={cn('border-b border-border px-3 py-3', className)} data-open={open}>
      <div className={cn('flex items-center justify-between', open && 'mb-2.5')}>
        <button type="button" onClick={toggle} aria-expanded={open} className="group flex min-w-0 flex-1 items-center gap-1 text-left">
          <ChevronRight className={cn('size-3 shrink-0 text-faint transition-transform group-hover:text-muted', open && 'rotate-90')} />
          <h3 className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-muted group-hover:text-fg">{title}</h3>
        </button>
        {open && actions}
      </div>
      {open && children}
    </section>
  );
}

export function EmptyState({ icon, title, children }: { icon?: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon && <div className="text-faint [&_svg]:size-7">{icon}</div>}
      <div className="text-[13px] font-medium">{title}</div>
      {children && <div className="max-w-sm text-[12px] text-muted">{children}</div>}
    </div>
  );
}
