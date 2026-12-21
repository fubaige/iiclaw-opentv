import type { AccountStatus } from './types.ts';

export interface OpenDesignBillingOverview {
  balanceUsd: number;
  subscriptionCreditsUsd?: number;
  rechargeCreditsUsd?: number;
  /** Sub-site point balance (1 CNY = 100 points). */
  points?: number;
  balancePoints?: number;
  bonusPoints?: number;
  ossPoints?: number;
  currency?: 'points' | 'usd';
  unitLabel?: string;
  planTier?: string;
  planStatus?: string;
  planPeriodEnd?: string;
  billingInterval?: string;
  billingMode?: string;
  expiresAt?: string;
  totalConsumedUsd?: number;
  todayConsumedUsd?: number;
  totalRechargedUsd?: number;
  rechargeCount?: number;
  usageCount?: number;
  source: 'workspace_snapshot' | 'personal_summary' | 'profile';
  updatedAt?: string;
}

export function canUsePersonalSummary({
  workspaceId, activeWorkspace, workspaces, billingWorkspaceUnresolved,
}: Pick<AccountStatus, 'workspaceId' | 'activeWorkspace' | 'workspaces' | 'billingWorkspaceUnresolved'>): boolean {
  if (billingWorkspaceUnresolved) return false;
  if (!workspaceId) return !activeWorkspace && !workspaces?.length;
  return activeWorkspace?.workspaceId === workspaceId &&
    activeWorkspace.workspaceType === 'personal' &&
    activeWorkspace.isDefault === true &&
    (!activeWorkspace.role || activeWorkspace.role.toLowerCase() === 'owner') &&
    !workspaces?.some(space => space.isDefault && space.workspaceId !== workspaceId);
}
