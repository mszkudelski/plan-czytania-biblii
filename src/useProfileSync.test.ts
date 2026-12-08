// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { loadSavedPlans, savePlanList } from "./lib/api";
import { applySyncedPlans, setPlanHidden } from "./useProfileSync";
import type { ProfilePlan } from "./lib/profile-sync";

const shared: ProfilePlan = {
  credentials: { groupId: "plan", memberId: "shared-member", token: "shared-token" },
  name: "List do Filipian",
  memberName: "Anna",
};
const snapshot = { plans: [shared], conflicts: [] };

beforeEach(() => localStorage.clear());

it("keeps a plan hidden during routine sync and restores it after explicitly pairing the device again", () => {
  setPlanHidden("plan", true);
  expect(applySyncedPlans(snapshot).plans).toEqual([]);
  expect(applySyncedPlans(snapshot, ["plan"]).plans).toEqual([
    { name: shared.name, credentials: shared.credentials },
  ]);
  savePlanList([]);
  expect(applySyncedPlans(snapshot).plans).toEqual(loadSavedPlans());
  expect(loadSavedPlans()).toHaveLength(1);
});

it("keeps a different saved profile until a choice is confirmed", () => {
  const local = { name: shared.name, credentials: { ...shared.credentials, memberId: "local", token: "local-token" } };
  savePlanList([local]);
  const pending = applySyncedPlans(snapshot);
  expect(pending.plans).toEqual([local]);
  expect(pending.conflicts[0]).toMatchObject({
    shared: { memberId: "shared-member" }, local: { memberId: "local" },
  });
  const result = applySyncedPlans(snapshot, ["plan"]);
  expect(result.conflicts).toEqual([]);
  expect(result.plans[0].credentials).toEqual(shared.credentials);
});

it("copies a refreshed invitation without replacing this device's membership token", () => {
  savePlanList([{ name: shared.name, credentials: { ...shared.credentials, token: "local-token", inviteToken: "old" } }]);
  const result = applySyncedPlans({ conflicts: [], plans: [
    { ...shared, credentials: { ...shared.credentials, inviteToken: "refreshed" } },
  ] });
  expect(result.plans[0].credentials).toEqual({ ...shared.credentials, token: "local-token", inviteToken: "refreshed" });
});
