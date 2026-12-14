import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, Sparkles } from 'lucide-react';
import { Button, Dialog, DialogContent } from '@/components/ui';
import { api } from '@/lib/api';
import { useUpgrade } from '@/lib/upgrade';
import { useSession } from '@/lib/session';
import { featureText } from '@/lib/utils';

/** Shown whenever the API refuses an action with 402 plan_limit. */
export function UpgradeModal() {
  const { details, close } = useUpgrade();
  const nav = useNavigate();
  const { session } = useSession();
  const plans = useQuery({ queryKey: ['plans'], queryFn: api.plans, staleTime: 5 * 60_000, enabled: !!details });
  const premium = plans.data?.find((p) => p.id === 'premium');
  const highlights = premium?.features.slice(0, 5) ?? [];
  return (
    <Dialog open={!!details} onOpenChange={(o) => !o && close()}>
      {details && (
        <DialogContent title={details.title} description={details.message} className="w-[460px]">
          <div className="rounded-lg border border-accent/30 bg-accent/5 p-4">
            <div className="flex items-baseline justify-between">
              <span className="flex items-center gap-1.5 text-[13px] font-semibold text-accent">
                <Sparkles className="size-4" /> Premium
              </span>
              <span>
                <span className="text-[22px] font-semibold tabular-nums">{premium?.price ?? '$4.99'}</span>
                <span className="text-[12px] text-muted"> / month</span>
              </span>
            </div>
            <ul className="mt-3 space-y-1.5 text-[12.5px]">
              <li className="flex items-start gap-2 font-medium">
                <Check className="mt-0.5 size-3.5 shrink-0 text-accent" /> {details.unlock}
              </li>
              {highlights
                .filter((f) => f.value !== 'false' && !details.unlock.toLowerCase().includes(f.label.toLowerCase()))
                .slice(0, 4)
                .map((f) => (
                  <li key={f.key} className="flex items-start gap-2 text-muted">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-accent/70" /> {featureText(f)}
                  </li>
                ))}
            </ul>
          </div>
          <p className="mt-3 text-[11.5px] text-faint">Nothing you have made is deleted. Cancel any time.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={close}>
              Not now
            </Button>
            <Button
              onClick={() => {
                close();
                nav(session ? '/app/billing?upgrade=1' : '/register?plan=premium');
              }}
            >
              <Sparkles /> Upgrade to Premium
            </Button>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
