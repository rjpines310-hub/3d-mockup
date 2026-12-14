import { create } from 'zustand';
import { ApiError } from './api';
import type { PlanLimitDetails } from './types';

/**
 * Upgrade prompt state. Any API call that fails with 402 `plan_limit` opens the modal (wired globally
 * in the query client); features that know a limit up front can call `openUpgrade` directly.
 */
interface UpgradeState {
  details: PlanLimitDetails | null;
  open: (d: PlanLimitDetails) => void;
  close: () => void;
}

export const useUpgrade = create<UpgradeState>((set) => ({
  details: null,
  open: (details) => set({ details }),
  close: () => set({ details: null }),
}));

export const isPlanLimit = (e: unknown): e is ApiError & { details: PlanLimitDetails } => e instanceof ApiError && e.status === 402 && e.code === 'plan_limit';

/** Open the upgrade modal if `e` is a plan-limit error. Returns true when handled. */
export function handlePlanLimit(e: unknown): boolean {
  if (!isPlanLimit(e)) return false;
  useUpgrade.getState().open(e.details);
  return true;
}

export const openUpgrade = (d: Omit<PlanLimitDetails, 'planId'> & { planId?: PlanLimitDetails['planId'] }) => useUpgrade.getState().open({ planId: 'free', ...d });
