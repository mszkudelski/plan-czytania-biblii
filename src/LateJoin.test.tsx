// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SimpleApp, { Dashboard } from "./SimpleApp";
import Onboarding from "./Onboarding";
import { loadCredentials, rememberPlan, saveCredentials } from "./lib/api";
import { saveCachedGroup } from "./lib/plan-cache";
import type { Group } from "./types";
import { createReadingStart } from "./lib/personal-schedule";
const include = vi.hoisted(() => vi.fn());
const getInvitedGroup = vi.hoisted(() => vi.fn());
vi.mock("./lib/api", async importOriginal => ({ ...await importOriginal<typeof import("./lib/api")>(), includeSkippedReadings: include, getGroup: getInvitedGroup }));
vi.mock("./NotificationSettings", () => ({ default: () => null }));
vi.mock("./RecoveryPrompt", () => ({ default: () => null }));
vi.mock("./ReminderPrompt", () => ({ default: () => null }));
let root: Root, container: HTMLDivElement;
const today = "2026-10-30", credentials = { groupId: "g", memberId: "m", token: "test" };
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(`${today}T12:00:00Z`));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  localStorage.clear(); window.history.replaceState({}, "", "/"); include.mockReset();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function button(label: string) {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].find(b =>
    b.textContent?.trim() === label || b.getAttribute("aria-label") === label ||
    document.getElementById(b.getAttribute("aria-labelledby") ?? "")?.textContent === label)!;
}
async function click(element: HTMLElement) { expect(element).toBeTruthy(); await act(async () => element.click()); }
async function render(choice: "beginning" | "group") {
  const group: Group = { id: "g", name: "Test", createdAt: today, startDate: "2026-10-24",
    frequency: { kind: "daily", days: [0, 1, 2, 3, 4, 5, 6] }, members: [{ id: "m", name: "Test", color: "green", isAdmin: true }], progress: { m: {} },
    planDays: Array.from({ length: 15 }, (_, index) => ({ id: `d${index}`, index, title: "",
      date: new Date(Date.parse("2026-10-24T12:00:00Z") + index * 86400000).toISOString().slice(0, 10),
      segments: [{ id: `s${index}`, label: `Rdz ${index + 1}`, section: "Biblia" }],
    })),
  };
  group.members[0].readingStart = createReadingStart(group, choice, today);
  function Harness() {
    const [current, setCurrent] = useState(group);
    return <Onboarding group={current} credentials={credentials} ready><Dashboard group={current} credentials={credentials} setGroup={setCurrent}
      onCredentialsChange={vi.fn()} theme="light" onThemeChange={vi.fn()} promptReady refreshing={false} syncMessage="" onRefresh={vi.fn()} onLeave={vi.fn()} /></Onboarding>;
  }
  await act(async () => root.render(<Harness />)); return group;
}
it("late beginning starts catch-up immediately and turning it off survives remount", async () => {
  await render("beginning"); expect(button("Wyłącz nadrabianie")).toBeTruthy();
  expect(container.querySelector('.reading-extra')).toBeTruthy();
  expect(container.querySelector('.reading-focus')?.textContent).toContain("Rdz 1");
  await click(button("Wyłącz nadrabianie")); expect(button("Wyłącz nadrabianie")).toBeUndefined();
  await act(async () => root.unmount()); root = createRoot(container);
  await render("beginning"); expect(button("Wyłącz nadrabianie")).toBeUndefined();
});
it("group start has no catch-up or fictional progress and allows safe retry when including skipped readings", async () => {
  const group = await render("group");
  expect(button("Wyłącz nadrabianie")).toBeUndefined(); expect(container.querySelector('.reading-extra')).toBeNull();
  expect(container.querySelector('.reading-focus')?.textContent).toContain("Rdz 7");
  expect(container.querySelector('[aria-label="Postęp całego planu"]')?.getAttribute('aria-valuenow')).toBe("0");
  await click(button("Plan")); expect(container.querySelector('.plan-day-row[data-day-id="d0"]')?.textContent).toContain("Pominięte");
  await click(container.querySelector('.plan-day-row[data-day-id="d0"]')!);
  expect(container.querySelector('.reading-focus')?.textContent).toContain("Rdz 1");
  await click(button("Wróć do swojego miejsca")); expect(container.querySelector('.reading-focus')?.textContent).toContain("Rdz 7");
  expect(group.progress.m).toEqual({});
  await click(button("Plan")); await click(button("Włącz pominięte czytania")); await click(button("Anuluj")); expect(include).not.toHaveBeenCalled();
  await click(button("Włącz pominięte czytania")); include.mockRejectedValueOnce(new Error("offline"));
  await click(button("Potwierdź powrót do początku")); expect(container.querySelector('[role="alert"]')?.textContent).toContain("Nie udało się");
  expect(container.querySelector('.plan-day-row[data-day-id="d0"]')?.textContent).toContain("Pominięte");
  const returned = structuredClone(group); returned.members[0].readingStart = { skippedSegmentIds: [] }; include.mockResolvedValueOnce(returned);
  await click(button("Potwierdź powrót do początku"));
  expect(container.querySelectorAll('[data-day-id="d0"]').length).toBeGreaterThan(1);
  expect(container.querySelectorAll('.plan-day-row[data-day-id="d0"]')).toHaveLength(1);
  expect(container.querySelector('.plan-day-row[data-day-id="d0"]')?.textContent).not.toContain("Pominięte");
  await click(button("Czytaj")); expect(container.querySelector('.reading-focus')?.textContent).toContain("Rdz 1");
  expect(group.progress.m).toEqual({});
});

it("shows concise join choices and progressively discloses context for the selected option", async () => {
  localStorage.setItem("plan-czytania-biblii-theme", "light");
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  const invite = btoa(JSON.stringify({ groupId: "g", inviteToken: "synthetic" })).replaceAll("=", "");
  window.history.replaceState({}, "", `/#join=${invite}`);
  getInvitedGroup.mockResolvedValue({ id: "g", name: "Plan", startDate: "2026-10-25", members: [],
    frequency: { kind: "daily", days: [0, 1, 2, 3, 4, 5, 6] },
    planDays: ["2026-10-29", today].map((date, index) => ({ id: `d${index}`, date, segments: [{ id: `s${index}`, label: "Rdz 1" }] })),
  });
  await act(async () => root.render(<SimpleApp />));
  const help = container.querySelector<HTMLDetailsElement>(".reading-start-help")!;
  const radios = container.querySelectorAll<HTMLInputElement>('input[name="readingStart"]');
  expect(help.open).toBe(false); expect(radios[0].checked).toBe(true);
  expect(container.querySelector('.reading-start-status')?.textContent).toBe("Nadrabianie włączone.");
  await click(help.querySelector('summary')!); expect(help.open).toBe(true);
  expect(help.textContent).toContain("jeden rozdział"); expect(help.textContent).toContain("Procent pokazuje");
  await click(radios[1]); expect(radios[1].checked).toBe(true);
  expect(container.querySelector('.reading-start-status')?.textContent).toContain("Bez nadrabiania.");
  expect(help.textContent).toContain("bez zaległości"); expect(help.textContent).not.toContain("jeden rozdział");
  await click(help.querySelector('summary')!); expect(help.open).toBe(false); expect(radios[1].checked).toBe(true);
  expect(container.querySelector('input[name="name"]')).toBeTruthy();
  expect(getInvitedGroup).toHaveBeenCalledWith("g");
  expect(container.querySelector<HTMLTimeElement>(".join-plan-summary time")?.dateTime).toBe("2026-10-29");
  const input = container.querySelector<HTMLInputElement>('input[name="name"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Jan");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = button("Dołącz jako nowa osoba");
  expect(submit.disabled).toBe(false);
  await act(async () => { vi.advanceTimersByTime(24 * 3600000); });
  expect(radios[1].disabled).toBe(true);
  expect(radios[1].checked).toBe(false);
  expect(container.querySelector(".reading-start-status")?.textContent).toContain("Aby dołączyć");
  expect(submit.disabled).toBe(true);
  await click(radios[0]);
  expect(submit.disabled).toBe(false);
  expect(input.value).toBe("Jan");
});

it("finishes disabling the active plan's device reminder before removing the active session", async () => {
  const group: Group = {
    id: "g", name: "Test", createdAt: today, startDate: today,
    frequency: { kind: "daily", days: [0, 1, 2, 3, 4, 5, 6] },
    members: [{ id: "m", name: "Test", color: "green", isAdmin: true }],
    planDays: [{ id: "d0", index: 0, date: today, title: "", segments: [{ id: "s0", label: "Rdz 1", section: "Biblia" }] }],
    progress: { m: {} },
  };
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  const deviceId = "15b745ca-c9e6-4151-be86-8da5a276de3f";
  localStorage.setItem("reading-notification-device", deviceId);
  localStorage.setItem("plan-czytania-biblii-theme", "light");
  saveCredentials(credentials);
  saveCachedGroup(group);
  let finishReminder!: (response: Response) => void;
  const reminder = new Promise<Response>(resolve => { finishReminder = resolve; });
  const fetchMock = vi.fn((path: string, options?: RequestInit) => {
    if (path === "/api/groups/g/notifications") return reminder;
    if (options?.method === "DELETE") return Promise.resolve(Response.json({ ok: true }));
    return Promise.resolve(Response.json({ group, credentials }));
  });
  vi.stubGlobal("fetch", fetchMock);

  await act(async () => root.render(<SimpleApp />));
  await click(button("Ustawienia"));
  await click(button("Dostęp i urządzenia"));
  await click(button("Wyloguj z tego planu"));
  await click(button("Wyloguj z tego urządzenia"));
  expect(fetchMock).toHaveBeenCalledWith("/api/groups/g/notifications", expect.objectContaining({
    method: "POST",
    body: JSON.stringify({ ...credentials, deviceId, action: "disable" }),
  }));
  expect(loadCredentials()).toEqual(credentials);
  await act(async () => finishReminder(Response.json(null)));
  expect(loadCredentials()).toBeNull();
});

it("offers newly synchronized plans on a linked device without an active plan", async () => {
  localStorage.setItem("plan-czytania-biblii-theme", "light");
  localStorage.setItem("reading-profile-link", "previously-linked");
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.stubGlobal("fetch", vi.fn((path: string) => Promise.resolve(path === "/api/session"
    ? Response.json({ error: "No active plan" }, { status: 401 })
    : Response.json({ conflicts: [], plans: [{ name: "Shared", memberName: "Anna", credentials }] }))));

  await act(async () => root.render(<SimpleApp />));
  expect(loadCredentials()).toBeNull();
  expect(button("Moje plany")).toBeTruthy();
  expect(container.querySelector(".plan-picker-dialog")?.textContent).toContain("Shared");
  await act(async () => {
    localStorage.removeItem("reading-profile-link");
    window.dispatchEvent(new StorageEvent("storage", { key: "reading-profile-link" }));
  });
  expect(button("Moje plany")).toBeTruthy();
});

it("keeps settings open when selecting an uncached plan and uses the new profile's permissions", async () => {
  const first: Group = { id: "g", name: "Pierwszy plan", createdAt: today, startDate: today,
    frequency: { kind: "daily", days: [] }, planDays: [], progress: {},
    members: [{ id: "m", name: "Jan", color: "green", isAdmin: true }],
  };
  const otherCredentials = { groupId: "other", memberId: "guest", token: "test-other" };
  const other: Group = { ...first, id: "other", name: "Drugi plan",
    members: [{ id: "guest", name: "Anna", color: "blue", isAdmin: false }],
  };
  localStorage.setItem("plan-czytania-biblii-theme", "light");
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  saveCredentials(credentials);
  saveCachedGroup(first);
  rememberPlan(credentials, first.name);
  rememberPlan(otherCredentials, other.name);
  let finishSwitch!: (response: Response) => void;
  const loadingPlan = new Promise<Response>(resolve => { finishSwitch = resolve; });
  vi.stubGlobal("fetch", vi.fn((_path: string, options: RequestInit) =>
    JSON.parse(String(options.body)).groupId === other.id ? loadingPlan :
      Promise.resolve(Response.json({ group: first, credentials }))));

  await act(async () => root.render(<SimpleApp />));
  await click(button("Ustawienia"));
  expect(button("Osoby i uprawnienia")).toBeDefined();
  await click(container.querySelector(".settings-plan-switcher button")!);
  await click(button(other.name));
  expect(container.querySelector(".simple-loader")?.textContent).toBe("Wczytywanie…");

  await act(async () => finishSwitch(Response.json({ group: other, credentials: otherCredentials })));
  expect(loadCredentials()).toEqual(otherCredentials);
  expect(container.querySelector(".settings-current-plan-info")?.textContent).toContain("Drugi planAnna · Uczestnik");
  expect(container.querySelector(".settings-sidebar h1")?.textContent).toBe("Ustawienia");
  expect(document.activeElement).toBe(container.querySelector(".settings-sidebar h1"));
  expect(button("Osoby i uprawnienia")).toBeUndefined();
});
