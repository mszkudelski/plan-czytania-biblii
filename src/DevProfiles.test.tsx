// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import DevProfiles from "./DevProfiles";
import { loadCredentials, loadSavedPlans, rememberPlan, saveCredentials } from "./lib/api";
import { scenarios } from "./lib/dev-profiles";
import type { Credentials } from "./types";

vi.mock("./lib/dev-mode", () => ({ devProfilesOpen: true }));
vi.mock("./SimpleApp", () => ({
  Dashboard: ({ credentials }: { credentials: Credentials }) => <output>{credentials.memberId}</output>,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it("switches all six profiles, restores this tab and leaves the regular session and plans alone", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  const regular = { groupId: "regular", memberId: "owner", token: crypto.randomUUID() };
  saveCredentials(regular);
  const plans = rememberPlan(regular, "Zwykły plan");
  const profiles = scenarios.map((_, i) => ({ groupId: "demo", memberId: String(i), token: crypto.randomUUID() }));
  const fetch = vi.fn(async (path: string, init: RequestInit) => {
    if (path === "/api/dev/profiles") return Response.json({ profiles, today: "2026-12-12" });
    if (path === "/api/groups/demo/view") {
      const member = JSON.parse(String(init.body));
      return Response.json({ id: "demo", analyticsDisabled: true, members: [{ id: member.memberId }], progress: {}, planDays: [] });
    }
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", fetch);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<DevProfiles />));
    expect(fetch).not.toHaveBeenCalled();
    const buttons = () => container.querySelectorAll<HTMLButtonElement>(".demo-choices button");
    expect(buttons()).toHaveLength(6);
    for (let i = 0; i < profiles.length; i++) {
      await act(async () => buttons()[i].click());
      expect(container.querySelector("output")?.textContent).toBe(String(i));
      expect(buttons()[i].getAttribute("aria-pressed")).toBe("true");
    }
    await act(async () => root.render(<DevProfiles key="reload" />));
    expect(container.querySelector("output")?.textContent).toBe("5");
    expect(fetch.mock.calls.filter(([path]) => path === "/api/dev/profiles")).toHaveLength(1);
    expect(fetch.mock.calls.every(([, options]) => options.credentials === "omit")).toBe(true);
    expect(loadCredentials()).toEqual(regular);
    expect(loadSavedPlans()).toEqual(plans);
  } finally { await act(async () => root.unmount()); }
});
