import type { Credentials } from "../types";

export type ProfilePlan = {
  credentials: Credentials;
  name: string;
  memberName: string;
};

export type ProfileConflict = {
  groupId: string;
  planName: string;
  shared: { memberId: string; memberName: string };
  local: { memberId: string; memberName: string };
};

export type ProfileChoice = {
  groupId: string;
  sharedMemberId: string;
  localMemberId: string;
  use: "shared" | "local";
};

export type ProfileSnapshot = { plans: ProfilePlan[]; conflicts: ProfileConflict[] };

export type PairingPreview = {
  sharedCount: number;
  localCount: number;
  conflicts: ProfileConflict[];
};

export const PROFILE_CODE_PATTERN = /^[2-9A-HJ-NP-Z]{16}$/;

export function normalizeProfileCode(code: string) {
  return code.trim().toUpperCase().replace(/[-\s]/g, "");
}

export function mergeProfilePlans(shared: ProfilePlan[], local: ProfilePlan[], choices: ProfileChoice[]) {
  const plans = new Map(shared.map(plan => [plan.credentials.groupId, plan]));
  const conflicts: ProfileConflict[] = [];
  for (const plan of local) {
    const groupId = plan.credentials.groupId;
    const existing = plans.get(groupId);
    if (!existing) {
      plans.set(groupId, plan);
      continue;
    }
    const sharedMemberId = existing.credentials.memberId;
    const localMemberId = plan.credentials.memberId;
    if (sharedMemberId === localMemberId) {
      if (plan.credentials.inviteToken && existing.credentials.inviteToken !== plan.credentials.inviteToken) {
        plans.set(groupId, plan);
      }
      continue;
    }
    const choice = choices.find(item =>
      item.groupId === groupId && item.sharedMemberId === sharedMemberId && item.localMemberId === localMemberId);
    if (choice?.use === "local") plans.set(groupId, plan);
    if (!choice) {
      conflicts.push({
        groupId,
        planName: existing.name,
        shared: { memberId: sharedMemberId, memberName: existing.memberName },
        local: { memberId: localMemberId, memberName: plan.memberName },
      });
    }
  }
  return { plans: [...plans.values()], conflicts };
}
