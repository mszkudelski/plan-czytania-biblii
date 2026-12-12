// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TodayView } from "./SimpleApp";
import { allFlags, UxContext } from "./UxSwitches";
import { createOptimisticProgressQueue } from "./lib/optimistic-progress";
import { applyChapterProgress } from "./lib/chapter-progress";
import { projectRecoveryPortions } from "./lib/recovery";
import { nextTempo, projectPersonalTempo } from "./lib/personal-tempo";
import type { Group } from "./types";

vi.mock("./RecoveryPrompt", () => ({ default: ({ onEnable }: { onEnable: () => void }) =>
  <button data-test="enable" onClick={onEnable}>Włącz testowo</button> }));

const TODAY = "2026-10-15";
const KEY = "reading-recovery:g:m";
let root: Root;
let container: HTMLDivElement;
const date = (offset: number) => new Date(Date.parse(`${TODAY}T12:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
function plan(count = 12): Group {
  return { id: "g", name: "Test", createdAt: TODAY, startDate: date(-4),
    frequency: { kind: "daily", days: [0, 1, 2, 3, 4, 5, 6] },
    members: [{ id: "m", name: "Test", isAdmin: true, color: "green" }],
    planDays: Array.from({ length: count }, (_, i) => ({
      id: `d${i}`, index: i, date: date(i - 4), title: "",
      segments: [{ id: `s${i}`, label: `Rdz ${i + 1}`, section: "Biblia" }],
    })), progress: { m: {} } };
}
type Pending = { id: string; completed: boolean; resolve: () => void; reject: () => void };
function mount(initial: Group, enabled = true, ready = true, requestedReading?: { dayId: string }, portionCheckbox = false) {
  if (enabled) localStorage.setItem(KEY, TODAY);
  let group = initial;
  let verified = ready;
  const writes: Pending[] = [];
  const errors: string[] = [];
  let server = structuredClone(initial);
  const queue = createOptimisticProgressQueue({ group, memberId: "m",
    save: (id, completed, indices) => new Promise<Group>((resolve, reject) => {
      writes.push({ id, completed, resolve: () => {
        server = structuredClone(server);
        server = applyChapterProgress(server, "m", id, completed, indices, `${TODAY}T12:00:00Z`);
        resolve(server);
      }, reject: () => reject(new Error("offline")) });
    }),
    onChange: value => { group = value; render(); }, onSave: () => undefined,
    onError: () => errors.push("save failed"),
  });
  function render() {
    root.render(<UxContext.Provider value={{ ...allFlags(false), portionCheckbox }}><TodayView group={group} credentials={{ groupId: "g", memberId: "m", token: "test" }}
      requestedReading={requestedReading} member={group.members[0]} active promptReady={verified} savingProgress={queue.hasPending}
      onToggle={(id, completed, optimistic, indices, migrate) => queue.toggle(id, completed, optimistic, indices, migrate)}
      onWaitForSegments={queue.waitForSegments} onError={message => { if (message) errors.push(message); }} /></UxContext.Provider>);
  }
  return { writes, errors, render,
    refresh(value: Group, ready = true) { verified = ready; queue.replaceGroup(value); },
    get group() { return group; },
  };
}
function button(label: string) {
  const element = [...container.querySelectorAll<HTMLButtonElement>("button")].find(node =>
    node.querySelector("strong")?.textContent === label || node.getAttribute("aria-label") === label || node.textContent === label);
  if (!element) throw new Error(`Missing button ${label}: ${container.textContent}`);
  return element;
}
async function click(label: string) { await act(async () => button(label).click()); }
async function flush() { await act(async () => { await Promise.resolve(); }); }

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear(); window.history.replaceState({}, "", "/");
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("confirms the final chapter only after a successful save and permits retry after rejection", async () => {
  const g = plan(1);
  Object.assign(g.planDays[0].segments[0], { label: "Rdz 1–3", referenceVersion: 1 });
  const f = mount(g, false); await act(async () => f.render());
  await click("Rdz 1"); await act(async () => f.writes[0].resolve());
  await click("Rdz 2"); await act(async () => f.writes[1].resolve());
  await click("Rdz 3");
  expect(f.group.progress.m.s0).toBeUndefined();
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("false");
  expect(button("Rdz 3").disabled).toBe(true);
  await act(async () => f.writes[2].reject());
  expect(f.group.progress.m.s0).toBeUndefined();
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("false");
  expect(button("Rdz 3").disabled).toBe(false);
  await click("Rdz 3"); await act(async () => f.writes[3].resolve());
  expect(f.group.progress.m.s0).toBe(`${TODAY}T12:00:00Z`);
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("true");
});

it("checks each chapter of a new mixed reading independently and completes only after its verse portion", async () => {
  const g = plan();
  Object.assign(g.planDays[0].segments[0], { label: "Rdz 1–3; J 3,16–18", referenceVersion: 1 });
  const f = mount(g, false); await act(async () => f.render());
  const labels = () => [...container.querySelectorAll('.simple-readings strong')].map(node => node.textContent);
  expect(container.querySelector('select[aria-label="Widok czytania"]')).toBeNull();
  expect(f.writes).toHaveLength(0);
  expect(labels()).toEqual(["Rdz 1", "Rdz 2", "Rdz 3", "J 3,16–18"]);
  expect(container.querySelector('[aria-label="Postęp wybranego czytania"]')?.textContent).toBe("0/4");
  await click("Rdz 2"); await act(async () => f.writes[0].resolve());
  expect(f.group.chapterProgress?.m.s0).toEqual([1]);
  expect(container.querySelector('[aria-label="Postęp wybranego czytania"]')?.textContent).toBe("1/4");
  expect(f.group.progress.m.s0).toBeUndefined();
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  expect(f.writes).toHaveLength(1);
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  await click("Rdz 3"); await act(async () => f.writes[1].reject());
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("false");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  for (const [index, label] of ["Rdz 1", "Rdz 3", "J 3,16–18"].entries()) {
    await click(label); await act(async () => f.writes[index + 2].resolve());
  }
  expect(f.group.chapterProgress?.m.s0).toEqual([0, 1, 2, 3]);
  expect(f.group.progress.m.s0).toBeDefined();
  expect(labels()).toEqual(["Rdz 1", "Rdz 2", "Rdz 3", "J 3,16–18"]);
  await click("Rdz 2"); await act(async () => f.writes[5].resolve());
  expect(f.group.chapterProgress?.m.s0).toEqual([0, 2, 3]);
  expect(f.group.progress.m.s0).toBeUndefined();
});

it("always splits normal reading across remounts and ignores the old whole-fragment preference", async () => {
  const g = plan(); g.planDays[0].segments[0].label = "Rdz 1-3";
  localStorage.setItem("reading-view:g:m", "fragments");
  const f = mount(g, false); await act(async () => f.render());
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  expect(container.querySelector('select[aria-label="Widok czytania"]')).toBeNull();
  expect(f.writes).toHaveLength(0);
  await click("Rdz 2"); await act(async () => f.writes[0].resolve());
  expect(f.group.chapterProgress?.m.s0).toEqual([1]);
  await act(async () => root.unmount()); root = createRoot(container);
  const reloaded = mount(f.group, false); await act(async () => reloaded.render());
  expect(reloaded.group.chapterProgress?.m.s0).toEqual([1]);
  expect([...container.querySelectorAll('.simple-readings strong')].map(node => node.textContent)).toEqual(["Rdz 1", "Rdz 2", "Rdz 3"]);
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  await click("Rdz 1"); await act(async () => reloaded.writes[0].resolve());
  expect(reloaded.group.chapterProgress?.m.s0).toEqual([0, 1]);
  expect(reloaded.group.progress.m.s0).toBeUndefined();
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("false");
});

it("keeps single chapters when recovery is disabled despite an old preference", async () => {
  const g = plan(); g.planDays[0].segments[0].label = "Rdz 1-3";
  localStorage.setItem("reading-view:g:m", "fragments");
  const f = mount(g); await act(async () => f.render());
  expect([...container.querySelectorAll('.simple-readings button:not(.reading-extra) strong')].map(node => node.textContent))
    .toEqual(["Rdz 1", "Rdz 2", "Rdz 3"]);
  expect(container.querySelector('select[aria-label="Widok czytania"]')).toBeNull();
  expect(localStorage.getItem("reading-view:g:m")).toBe("fragments");
  await click("Wyłącz nadrabianie");
  expect(button("Rdz 1")).toBeDefined();
  expect(button("Rdz 3")).toBeDefined();
  expect(f.writes).toHaveLength(0);
});

it("keeps view preferences scoped to the current plan and profile", async () => {
  const g = plan(); g.planDays[0].segments[0].label = "Rdz 1-3";
  localStorage.setItem("reading-view:g:m", "chapters");
  const f = mount(g, false); await act(async () => f.render());
  expect(button("Rdz 1")).toBeDefined();
  const other = structuredClone(g); other.id = "other";
  await act(async () => f.refresh(other));
  expect(button("Rdz 1")).toBeDefined();
  expect(button("Rdz 3")).toBeDefined();
  expect(localStorage.getItem("reading-view:g:m")).toBe("chapters");
  const samePlanOtherProfile = structuredClone(g);
  samePlanOtherProfile.members[0].id = "other-member";
  samePlanOtherProfile.progress = { "other-member": {} };
  await act(async () => f.refresh(samePlanOtherProfile));
  expect(button("Rdz 1")).toBeDefined();
  expect(button("Rdz 3")).toBeDefined();
});

it("sends one request for a recovery check, without a second autosync request", async () => {
  const f = mount(plan()); await act(async () => f.render());
  await click("Rdz 1");
  expect(f.writes).toHaveLength(1);
  await act(async () => f.writes[0].resolve());
  expect(f.writes).toHaveLength(1);
});

it("rolls back a failed full chapter without retrying it from the local chapter cache", async () => {
  const f = mount(plan()); await act(async () => f.render());
  await click("Rdz 1");
  await act(async () => f.writes[0].reject()); await flush();
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  expect(f.writes).toHaveLength(1);
});

it("honors a normal uncheck after recovery instead of re-checking cached chapters", async () => {
  const g = plan(); g.progress.m.s0 = "done";
  localStorage.setItem(`${KEY}:chapters`, JSON.stringify({ s0: 1 }));
  localStorage.setItem(`reading-home:g:m:${TODAY}`, "d0");
  const f = mount(g, false); await act(async () => f.render());
  await click("Poprzednie");
  await click("Rdz 1");
  await act(async () => f.writes[0].resolve()); await flush();
  expect(f.group.progress.m.s0).toBeUndefined();
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  expect(f.writes).toHaveLength(1);
});

it("keeps recovery enabled while the final overdue check is pending and after a rejection", async () => {
  const g = plan(); g.planDays.forEach((day, i) => { day.date = date(i - 1); });
  const f = mount(g); await act(async () => f.render());
  await click("Rdz 1");
  expect(localStorage.getItem(KEY)).toBe(TODAY);
  await act(async () => f.writes[0].reject()); await flush();
  expect(localStorage.getItem(KEY)).toBe(TODAY);
  expect(container.textContent).toContain("Wyłącz nadrabianie");
});

it("waits for the entire daily portion before ending recovery and preserves the card after confirmation", async () => {
  const g = plan(); g.planDays.forEach((day, i) => { day.date = date(i - 1); });
  const f = mount(g); await act(async () => f.render());
  const readingDate = () => container.querySelector('.reading-card-head time')?.getAttribute('datetime');
  const before = readingDate();
  const entries = [...container.querySelectorAll('.reading-date')].map(node => node.getAttribute('data-day-id'));
  await click("Rdz 1");
  await act(async () => f.writes[0].resolve()); await flush();
  expect(localStorage.getItem(KEY)).not.toBeNull();
  expect(container.textContent).toContain("Dokończ dzisiejszą porcję");
  await click("Rdz 2");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  expect(button("Rdz 2").getAttribute("aria-busy")).toBe("true");
  expect(localStorage.getItem(KEY)).not.toBeNull();
  await act(async () => f.writes[1].resolve());
  expect(localStorage.getItem(KEY)).toBeNull();
  expect(container.textContent).not.toContain("Wyłącz nadrabianie");
  expect(f.writes).toHaveLength(2);
  expect(readingDate()).toBe(before);
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("true");
  expect([...container.querySelectorAll('.reading-date')].map(node => node.getAttribute('data-day-id'))).toEqual(entries);
  await act(async () => root.unmount()); root = createRoot(container);
  const reloaded = mount(f.group, false); await act(async () => reloaded.render());
  expect(container.querySelector(".simple-readings strong")?.textContent).toBe("Rdz 3");
});

it("can undo catching up and save it again without changing the selected card", async () => {
  const g = plan(); g.planDays.forEach((day, i) => { day.date = date(i - 1); });
  const f = mount(g); await act(async () => f.render());
  const card = () => container.querySelector('.reading-card-head time')?.getAttribute('datetime');
  const before = card();
  await click("Rdz 1"); await act(async () => f.writes[0].resolve());
  await click("Rdz 1"); await act(async () => f.writes[1].resolve());
  expect(card()).toBe(before);
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  expect(localStorage.getItem(KEY)).not.toBeNull();
  await click("Rdz 1"); await act(async () => f.writes[2].resolve());
  expect(card()).toBe(before);
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("true");
  await click("Rdz 2"); await act(async () => f.writes[3].resolve());
  expect(localStorage.getItem(KEY)).toBeNull();
  await click("Następne");
  expect(button("Rdz 3")).toBeDefined();
  expect(container.querySelector('.reading-extra')).toBeNull();
});

it("keeps the last recovery extra on its card when it clears the backlog and when it is undone", async () => {
  const g = plan(); g.planDays.forEach((day, i) => { day.date = date(i - 2); });
  const f = mount(g); await act(async () => f.render());
  await click("Rdz 1"); await act(async () => f.writes[0].resolve());
  const labels = () => [...container.querySelectorAll('.simple-readings strong')].map(node => node.textContent);
  const before = labels();
  await click("Rdz 2"); await act(async () => f.writes[1].resolve());
  expect(labels()).toEqual(before);
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  expect(localStorage.getItem(KEY)).toBeNull();
  await click("Rdz 2"); await act(async () => f.writes[2].resolve());
  expect(labels()).toEqual(before);
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  expect(localStorage.getItem(KEY)).not.toBeNull();
});

it("clears an already stale recovery flag on entry without retaining an old recovery card", async () => {
  const g = plan(); g.progress.m = { s0: "done", s1: "done", s2: "done", s3: "done" };
  const f = mount(g); await act(async () => f.render());
  expect(localStorage.getItem(KEY)).toBeNull();
  expect(container.querySelector('.simple-readings strong')?.textContent).toBe("Rdz 5");
  expect(container.querySelector('.reading-extra')).toBeNull();
});

it("holds the last check, progress and navigation while showing a spinner, then allows retry after failure", async () => {
  const g = plan(); g.planDays.forEach((day, i) => { day.date = date(i - 2); });
  const f = mount(g); await act(async () => f.render());
  await click("Rdz 1"); await act(async () => f.writes[0].resolve());
  const percent = () => container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow');
  const before = percent();
  const cache = localStorage.getItem(`${KEY}:chapters`);
  await click("Rdz 2");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  expect(button("Rdz 2").getAttribute("aria-busy")).toBe("true");
  expect(container.querySelector('[role="status"][aria-label="Zapisywanie dnia"]')).not.toBeNull();
  expect(button("Następne").disabled).toBe(true);
  expect(button("Rdz 1").disabled).toBe(true);
  expect(percent()).toBe(before);
  expect(localStorage.getItem(`${KEY}:chapters`)).toBe(cache);
  await click("Rdz 2"); expect(f.writes).toHaveLength(2);
  await act(async () => f.writes[1].reject());
  expect(button("Rdz 2").getAttribute("aria-busy")).toBeNull();
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  expect(button("Następne").disabled).toBe(false);
  expect(localStorage.getItem(KEY)).not.toBeNull();
  await click("Rdz 2"); await act(async () => f.writes[2].resolve());
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  expect(localStorage.getItem(KEY)).toBeNull();
});

it("cancels the final extra if its preceding optimistic base write fails", async () => {
  const f = mount(plan()); await act(async () => f.render());
  await click("Rdz 1");
  await click("Rdz 2");
  expect(f.writes).toHaveLength(1);
  expect(button("Rdz 2").getAttribute("aria-busy")).toBe("true");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  await act(async () => f.writes[0].reject());
  expect(f.writes).toHaveLength(1);
  expect(button("Rdz 2").getAttribute("aria-busy")).toBeNull();
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  expect(button("Rdz 2").disabled).toBe(true);
});

it("resumes an unfinished daily portion after reload even when its past debt is already cleared", async () => {
  const g = plan(); g.planDays.forEach((day, i) => { day.date = date(i - 1); });
  const f = mount(g); await act(async () => f.render());
  await click("Rdz 1"); await act(async () => f.writes[0].resolve());
  await act(async () => root.unmount()); root = createRoot(container);
  const reloaded = mount(f.group); await act(async () => reloaded.render());
  expect(localStorage.getItem(KEY)).not.toBeNull();
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("true");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  await click("Rdz 2"); await act(async () => reloaded.writes[0].resolve());
  expect(localStorage.getItem(KEY)).toBeNull();
});

it("does not freeze a stale cached portion before fresh progress is loaded", async () => {
  const f = mount(plan(), true, false); await act(async () => f.render());
  expect(localStorage.getItem(`${KEY}:ordered:${TODAY}:portion-v3`)).toBeNull();
  const fresh = plan(); fresh.progress.m = { s0: "done", s1: "done" };
  await act(async () => f.refresh(fresh));
  expect(container.querySelector(".simple-readings strong")?.textContent).toBe("Rdz 3");
});

it("only attempts startup reconciliation once when its request fails", async () => {
  localStorage.setItem(`${KEY}:chapters`, JSON.stringify({ s0: 1 }));
  const f = mount(plan()); await act(async () => f.render());
  expect(f.writes).toHaveLength(1);
  await act(async () => f.writes[0].reject()); await flush();
  expect(f.writes).toHaveLength(1);
});

it("preserves a completed frozen portion after reload without duplicating its history", async () => {
  const g = plan();
  const portion = projectRecoveryPortions(g, "m", TODAY, {}, "")[0];
  g.progress.m.s0 = "done";
  localStorage.setItem(`${KEY}:ordered:${TODAY}:portion-v3`, JSON.stringify(portion));
  const f = mount(g); await act(async () => f.render());
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector('.reading-date[data-day-id="d0"]')).toBeNull();
  await click("Następne"); expect(button("Rdz 3")).toBeDefined();
  await click("Poprzednie"); expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("true");
});

it("keeps a forecast's assignments stable while its rows are checked and unchecked", async () => {
  const f = mount(plan()); await act(async () => f.render());
  await click("Następne");
  const labels = () => [...container.querySelectorAll(".simple-readings strong")].map(node => node.textContent);
  const before = labels();
  await click("Rdz 3");
  expect(labels()).toEqual(before);
  await act(async () => f.writes[0].resolve());
  expect(labels()).toEqual(before);
  await click("Rdz 3");
  await act(async () => f.writes[1].resolve());
  expect(labels()).toEqual(before);
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("false");
});

it("does not persist a failed extra as complete and allows a successful retry", async () => {
  const f = mount(plan()); await act(async () => f.render());
  await click("Rdz 1"); await act(async () => f.writes[0].resolve());
  await click("Rdz 2"); await act(async () => f.writes[1].reject());
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  await click("Rdz 2"); await act(async () => f.writes[2].resolve());
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  expect(f.group.progress.m.s1).toBeDefined();
});

it("disabling and re-enabling starts from the new unread position without reusing a finished extra", async () => {
  const g = plan(); g.planDays.forEach((day, i) => { day.date = date(i - 6); });
  const f = mount(g); await act(async () => f.render());
  await click("Rdz 1"); await act(async () => f.writes[0].resolve());
  await click("Rdz 2"); await act(async () => f.writes[1].resolve());
  await click("Wyłącz nadrabianie");
  await click("Włącz testowo");
  expect([...container.querySelectorAll(".simple-readings strong")].map(node => node.textContent)).toEqual(["Rdz 3", "Rdz 4"]);
  expect(localStorage.getItem(`${KEY}:ordered:${TODAY}`)).toBeNull();
});

it.each([0, 1, 2, 3, 4])("only offers and enables recovery above three overdue days: %i", async overdue => {
  const g = plan(); g.planDays.forEach((day, i) => { day.date = date(i - overdue); });
  const f = mount(g, false); await act(async () => f.render());
  expect(container.querySelector(".reading-recovery-link")?.textContent ?? null).toBe(overdue >= 4 ? "Nadrabianie" : null);
  await click("Włącz testowo");
  expect(localStorage.getItem(KEY)).toBe(overdue >= 4 ? TODAY : null);
});

it("keeps checked forecast assignments on the same date after reload", async () => {
  const f = mount(plan()); await act(async () => f.render());
  await click("Następne"); await click("Rdz 3"); await act(async () => f.writes[0].resolve());
  await act(async () => root.unmount()); root = createRoot(container);
  const reloaded = mount(f.group); await act(async () => reloaded.render());
  await click("Następne");
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("true");
  expect(button("Rdz 4").getAttribute("aria-pressed")).toBe("false");
});

it("normal reading retains checked recovery chapters alongside the unfinished range", async () => {
  const g = plan(); g.planDays[1].segments[0].label = "Rdz 2-4";
  const f = mount(g); await act(async () => f.render());
  await click("Rdz 1"); await act(async () => f.writes[0].resolve());
  await click("Rdz 2"); // Partial chapters now save independently.
  expect(f.writes).toHaveLength(2);
  await act(async () => f.writes[1].resolve());
  expect(f.group.progress.m.s1).toBeUndefined();
  await click("Wyłącz nadrabianie"); await click("Następne");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("false");
  expect(button("Rdz 4").getAttribute("aria-pressed")).toBe("false");
  await click("Rdz 3");
  expect(f.writes[2]).toMatchObject({ id: "s1", completed: true });
  await act(async () => f.writes[2].resolve());
  expect(f.group.progress.m.s1).toBeUndefined();
  await click("Rdz 4"); await act(async () => f.writes[3].resolve());
  expect(f.group.progress.m.s1).toBeDefined();
});

it("keeps an unchecked historical day and every navigation entry in place during and after saving", async () => {
  const g = plan(); g.progress.m = { s0: "done", s1: "done" };
  const f = mount(g); await act(async () => f.render());
  await click("Poprzednie");
  const dates = () => [...container.querySelectorAll('.reading-date')].map(node => node.getAttribute('data-day-id'));
  const before = dates();
  const selected = () => container.querySelector('.reading-date[aria-pressed="true"]')?.getAttribute('data-day-id');
  expect(selected()).toBe("d1");
  await click("Rdz 2");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  expect(selected()).toBe("d1");
  expect(dates()).toEqual(before);
  await act(async () => f.writes[0].resolve());
  expect(container.querySelector(".simple-readings strong")?.textContent).toBe("Rdz 2");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  expect(selected()).toBe("d1");
  expect(dates()).toEqual(before);
  await click("Rdz 2"); await act(async () => f.writes[1].resolve());
  expect(selected()).toBe("d1");
  expect(dates()).toEqual(before);
  await click("Rdz 2"); await act(async () => f.writes[2].reject());
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  expect(selected()).toBe("d1");
  expect(dates()).toEqual(before);
});

it("keeps the labels and chapter selection stable while toggling a normal partial range", async () => {
  const g = plan(); g.planDays[0].segments[0].label = "Rdz 1-3";
  g.chapterProgress = { m: { s0: [0] } };
  const f = mount(g, false); await act(async () => f.render());
  await click("Rdz 2");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("false");
  await act(async () => f.writes[0].resolve());
  await click("Rdz 2");
  await act(async () => f.writes[1].resolve());
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  expect(f.group.chapterProgress?.m.s0).toEqual([0]);
  await click("Rdz 2"); await act(async () => f.writes[2].reject());
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
});

it("shows a previously completed chapter after reopening a partially read range", async () => {
  const g = plan(2);
  g.planDays[0].segments = [
    { id: "genesis", label: "Rdz 47–48", section: "ST" },
    { id: "mark", label: "Mk 16", section: "NT" },
  ];
  g.chapterProgress = { m: { genesis: [0] } };
  g.progress.m.mark = `${TODAY}T12:00:00Z`;
  const f = mount(g, false); await act(async () => f.render());
  expect(button("Rdz 47").getAttribute("aria-pressed")).toBe("true");
  expect(button("Rdz 48").getAttribute("aria-pressed")).toBe("false");
  expect(button("Mk 16").getAttribute("aria-pressed")).toBe("true");
  expect(f.group.chapterProgress?.m.genesis).toEqual([0]);
  expect(f.writes).toHaveLength(0);
});

it("keeps a notification's selected day when a stale recovery flag is cleared", async () => {
  const g = plan(); g.progress.m = Object.fromEntries(g.planDays.slice(0, 4).map(day => [day.segments[0].id, "done"]));
  window.history.replaceState({}, "", "/?reading=g&day=d1");
  const f = mount(g); await act(async () => f.render());
  expect(container.querySelector(".reading-card-head time")?.getAttribute("datetime")).toBe(date(-3));
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
});

it("rapid check and uncheck preserve the final intent when the first request fails", async () => {
  const f = mount(plan()); await act(async () => f.render());
  await click("Rdz 1"); await click("Rdz 1");
  await act(async () => f.writes[0].reject());
  expect(f.writes[1]).toMatchObject({ id: "s0", completed: false });
  await act(async () => f.writes[1].resolve());
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  expect(f.group.chapterProgress?.m.s0).toEqual([]);
});

it("does not mistake a stale daily completion flag for a read extra chapter", async () => {
  const g = plan();
  const portion = projectRecoveryPortions(g, "m", TODAY, {}, "")[0];
  g.progress.m.s0 = "done";
  localStorage.setItem(`${KEY}:ordered:${TODAY}:portion-v3`, JSON.stringify(portion));
  localStorage.setItem(`${KEY}:ordered:${TODAY}`, JSON.stringify({ reading: portion.extra, completed: true }));
  const f = mount(g); await act(async () => f.render());
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
});

it("keeps reading usable if the larger forecast cache cannot fit in storage", async () => {
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key.endsWith(":schedule-v1")) throw new DOMException("full", "QuotaExceededError");
    setItem.call(this, key, value);
  });
  const f = mount(plan()); await act(async () => f.render());
  expect(button("Rdz 1")).toBeDefined();
  await click("Następne"); expect(button("Rdz 3")).toBeDefined();
});

it("keeps the normal daily chapter quota after a partial range without assuming an earlier forecast chapter read", async () => {
  const g = plan(5);
  g.planDays[0].segments.push({ id: "nt", label: "Mt 1", section: "NT" });
  g.planDays[1].segments[0].label = "Rdz 2-3";
  g.planDays.slice(2).forEach((day, i) => { day.segments[0].label = `Rdz ${i + 4}`; });
  const f = mount(g); await act(async () => f.render());
  await click("Następne");
  expect([...container.querySelectorAll(".simple-readings strong")].map(node => node.textContent)).toEqual(["Rdz 3", "Rdz 4", "Rdz 5"]);
  await click("Rdz 3"); expect(f.writes).toHaveLength(1);
  await act(async () => f.writes[0].resolve());
  expect(f.group.chapterProgress?.m.s1).toEqual([1]);
  expect(button("Rdz 5").disabled).toBe(true);
  await click("Rdz 4"); await act(async () => f.writes[1].resolve());
  expect(button("Rdz 5").disabled).toBe(false);
  await click("Rdz 5"); await act(async () => f.writes[2].resolve());
  expect(f.group.progress.m.s1).toBeUndefined();
  expect(f.group.progress.m.s2).toBeDefined();
  expect(f.group.progress.m.s3).toBeDefined();
});

it("does not resurrect a confirmed segment that was unchecked on another device", async () => {
  localStorage.setItem(`${KEY}:chapters`, JSON.stringify({ s0: 1 }));
  localStorage.setItem(`${KEY}:confirmed-segments`, JSON.stringify({ s0: 1 }));
  const f = mount(plan(), false, false); await act(async () => f.render());
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  await act(async () => f.refresh(plan()));
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  expect(f.writes).toHaveLength(0);
});

it("imports legacy prefix and sparse marks only after verification and updates the visible remaining range", async () => {
  const g = plan(); g.planDays[0].segments[0].label = "Rdz 1-4";
  localStorage.setItem(`${KEY}:chapters`, JSON.stringify({ s0: 1 }));
  localStorage.setItem(`${KEY}:chapter-marks`, JSON.stringify({ s0: [2] }));
  const f = mount(g, false, false); await act(async () => f.render());
  expect(f.writes).toHaveLength(0);
  await act(async () => f.refresh(structuredClone(g)));
  expect(f.writes).toHaveLength(1);
  expect(localStorage.getItem(`${KEY}:chapters-synced-v1`)).toBeNull();
  await act(async () => f.writes[0].resolve());
  expect(f.group.chapterProgress?.m.s0).toEqual([0, 2]);
  expect(f.group.progress.m.s0).toBeUndefined();
  expect(button("Rdz 2")).toBeDefined();
  expect(button("Rdz 4")).toBeDefined();
  expect(button("Rdz 2")).toBeDefined();
  expect(button("Rdz 4")).toBeDefined();
  expect(localStorage.getItem(`${KEY}:chapters-synced-v1`)).toBe("1");
});

it("retains legacy partial marks and reports a failed import without recording migration success", async () => {
  const g = plan(); g.planDays[0].segments[0].label = "Rdz 1-3";
  localStorage.setItem(`${KEY}:chapters`, JSON.stringify({ s0: 1 }));
  const f = mount(g, false); await act(async () => f.render());
  await act(async () => f.writes[0].reject());
  expect(localStorage.getItem(`${KEY}:chapters-synced-v1`)).toBeNull();
  expect(localStorage.getItem(`${KEY}:chapters`)).toBe(JSON.stringify({ s0: 1 }));
  expect(f.errors.some(error => error.includes("zsynchronizować"))).toBe(true);
  expect(f.group.progress.m.s0).toBeUndefined();
});


it("imports legacy completion before deciding whether a startup recovery flag is still needed", async () => {
  const g = plan(); g.planDays.forEach((day, index) => { day.date = date(index - 1); });
  localStorage.setItem(`${KEY}:chapters`, JSON.stringify({ s0: 1 }));
  const f = mount(g); await act(async () => f.render());
  expect(f.writes).toHaveLength(1);
  expect(localStorage.getItem(`${KEY}:ordered:${TODAY}:portion-v3`)).toBeNull();
  await act(async () => f.writes[0].resolve());
  expect(f.group.progress.m.s0).toBeDefined();
  expect(localStorage.getItem(KEY)).toBeNull();
  expect(container.querySelector('.reading-extra')).toBeNull();
});


it("opens the first unread day despite a legacy completed daily anchor and keeps manual return working", async () => {
  const g = plan(4); g.progress.m.s0 = "done";
  localStorage.setItem(`reading-home:g:m:${TODAY}`, "d0");
  const before = JSON.stringify(g);
  const f = mount(g, false); await act(async () => f.render());
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  expect(container.querySelector('.reading-card-head time')?.getAttribute('datetime')).toBe(date(-3));
  expect(JSON.stringify(f.group)).toBe(before); expect(f.writes).toHaveLength(0);
  await click("Poprzednie"); expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("true");
  await click("Wróć do swojego miejsca"); expect(button("Rdz 2")).toBeDefined();
});

it("keeps partial chapter marks on entry and the finished card in-session, then reopens at the next day", async () => {
  let g = plan(3); g.planDays[0].segments[0].label = "Rdz 1–3";
  g.planDays[1].segments[0].label = "Rdz 4"; g.planDays[2].segments[0].label = "Rdz 5";
  g = applyChapterProgress(g, "m", "s0", true, [0], `${TODAY}T12:00:00Z`);
  const f = mount(g, false); await act(async () => f.render());
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("true");
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("false");
  expect(f.writes).toHaveLength(0);
  await click("Rdz 2"); await act(async () => f.writes[0].resolve());
  await click("Rdz 3"); await act(async () => f.writes[1].resolve());
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector('.reading-card-head time')?.getAttribute('datetime')).toBe(date(-4));
  await act(async () => root.unmount()); root = createRoot(container);
  const reopened = mount(f.group, false); await act(async () => reopened.render());
  expect(button("Rdz 4").getAttribute("aria-pressed")).toBe("false");
  expect(container.querySelector('.reading-card-head time')?.getAttribute('datetime')).toBe(date(-3));
  expect(reopened.writes).toHaveLength(0);
});

it("settles once from verified progress instead of stale startup data, without following later background updates", async () => {
  const f = mount(plan(6), false, false); await act(async () => f.render());
  expect(button("Rdz 1")).toBeDefined(); expect(f.writes).toHaveLength(0);
  const fresh = plan(6); fresh.progress.m = { s0: "done", s1: "done" };
  await act(async () => f.refresh(fresh));
  expect(button("Rdz 3")).toBeDefined();
  const later = structuredClone(fresh); later.progress.m.s2 = "done";
  await act(async () => f.refresh(later));
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("true");
  expect(f.writes).toHaveLength(0);
  await act(async () => root.unmount()); root = createRoot(container);
  const reopened = mount(later, false); await act(async () => reopened.render());
  expect(button("Rdz 4")).toBeDefined();
});

it("does not override navigation performed while initial synchronization is still loading", async () => {
  const f = mount(plan(6), false, false); await act(async () => f.render());
  await click("Następne"); expect(button("Rdz 2")).toBeDefined();
  const fresh = plan(6); fresh.progress.m = { s0: "done", s1: "done" };
  await act(async () => f.refresh(fresh));
  expect(button("Rdz 2").getAttribute("aria-pressed")).toBe("true");
  await click("Wróć do swojego miejsca"); expect(button("Rdz 3")).toBeDefined();
  expect(f.writes).toHaveLength(0);
});

it("resolves an explicit notification day after fresh data loads rather than choosing the first unread day", async () => {
  window.history.replaceState({}, "", "/?reading=g&day=d4");
  const f = mount(plan(2), false, false); await act(async () => f.render());
  const fresh = plan(6); fresh.progress.m.s0 = "done";
  await act(async () => f.refresh(fresh));
  expect(button("Rdz 5")).toBeDefined(); expect(f.writes).toHaveLength(0);
});

it("preserves an explicitly requested Plan row and manual navigation after verification", async () => {
  const f = mount(plan(6), false, false, { dayId: "d4" }); await act(async () => f.render());
  expect(button("Rdz 5")).toBeDefined();
  const fresh = plan(6); fresh.progress.m.s0 = "done";
  await act(async () => f.refresh(fresh));
  expect(button("Rdz 5")).toBeDefined();
  await click("Następne"); expect(button("Rdz 6")).toBeDefined();
  await click("Wróć do swojego miejsca"); expect(button("Rdz 2")).toBeDefined();
  expect(f.writes).toHaveLength(0);
});

it("opens the first incomplete personal portion on a rest day without changing the source plan", async () => {
  let original = plan(1); original.startDate = "2026-10-12"; original.planDays[0].date = original.startDate;
  original.planDays[0].segments[0].label = "Rdz 1–12";
  original.members[0].personalTempo = nextTempo(original, "m", [1,3,5], "2026-10-11", 0, "");
  original = applyChapterProgress(original, "m", "s0", true, [0,1,2,3], `${TODAY}T12:00:00Z`);
  const g = projectPersonalTempo(original, "m"); const before = JSON.stringify(g);
  const f = mount(g, false); await act(async () => f.render());
  expect(container.querySelector('.reading-card-head time')?.getAttribute('datetime')).toBe("2026-10-14");
  expect(button("Rdz 5").getAttribute("aria-pressed")).toBe("false");
  expect(JSON.stringify(f.group)).toBe(before); expect(f.writes).toHaveLength(0);
});

it("opens the first incomplete frozen recovery portion after another device completes the previous one", async () => {
  const g = plan(8); const schedule = projectRecoveryPortions(g, "m", TODAY, {}, "");
  g.progress.m = { s0: "done", s1: "done" };
  localStorage.setItem(`${KEY}:ordered:${TODAY}:portion-v3`, JSON.stringify(schedule[0]));
  localStorage.setItem(`${KEY}:schedule-v1`, JSON.stringify(schedule));
  const f = mount(g); await act(async () => f.render());
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("false");
  expect(f.writes).toHaveLength(0);
  await click("Poprzednie"); expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("true");
  await click("Wróć do swojego miejsca"); expect(button("Rdz 3")).toBeDefined();
});

it.each([false, true])("keeps the existing new/finished-plan state on startup (finished: %s)", async complete => {
  const g = plan(3);
  if (complete) g.progress.m = { s0: "done", s1: "done", s2: "done" };
  const before = JSON.stringify(g); const f = mount(g, false); await act(async () => f.render());
  if (complete) { expect(container.textContent).toContain("Plan ukończony"); expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("true"); }
  else expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  expect(JSON.stringify(f.group)).toBe(before); expect(f.writes).toHaveLength(0);
});

it("returns from an explicit notification to the first incomplete recovery portion", async () => {
  const g = plan(8); const schedule = projectRecoveryPortions(g, "m", TODAY, {}, "");
  g.progress.m = { s0: "done", s1: "done" };
  localStorage.setItem(`${KEY}:ordered:${TODAY}:portion-v3`, JSON.stringify(schedule[0]));
  localStorage.setItem(`${KEY}:schedule-v1`, JSON.stringify(schedule));
  window.history.replaceState({}, "", "/?reading=g&day=d6");
  const f = mount(g); await act(async () => f.render());
  expect(button("Rdz 7")).toBeDefined();
  await click("Wróć do swojego miejsca");
  expect(button("Rdz 3").getAttribute("aria-pressed")).toBe("false");
  expect(f.writes).toHaveLength(0);
});

it("marks only the unread chapters with the portion checkbox and supports unchecking", async () => {
  const g = plan(2);
  Object.assign(g.planDays[0].segments[0], { label: "Rdz 1–3", referenceVersion: 1 });
  g.chapterProgress = { m: { s0: [0] } };
  const f = mount(g, false, true, undefined, true);
  await act(async () => f.render());
  const box = () => container.querySelector<HTMLInputElement>('input[aria-label="Cała porcja"]')!;
  expect(box().indeterminate).toBe(true);
  await act(async () => box().click());
  expect(box().disabled).toBe(true);
  expect(f.writes.map(write => [write.id, write.completed])).toEqual([["s0", true]]);
  await act(async () => f.writes[0].reject());
  expect(box().indeterminate).toBe(true);
  expect(f.group.chapterProgress?.m.s0).toEqual([0]);
  await act(async () => box().click());
  await act(async () => f.writes[1].resolve());
  expect(box().checked).toBe(true);
  expect(f.group.chapterProgress?.m.s0).toEqual([0, 1, 2]);
  expect(f.group.progress.m.s1).toBeUndefined();
  await act(async () => box().click());
  await act(async () => f.writes[2].resolve());
  expect(box().checked).toBe(false);
  expect(f.group.chapterProgress?.m.s0).toEqual([]);
});

it("saves the recovery extra only after the base chapters pass", async () => {
  const f = mount(plan(), true, true, undefined, true);
  await act(async () => f.render());
  const box = () => container.querySelector<HTMLInputElement>('input[aria-label="Cała porcja"]')!;
  expect(container.querySelector(".reading-extra strong")?.textContent).toBe("Rdz 2");
  await act(async () => box().click());
  expect(f.writes.map(write => write.id)).toEqual(["s0"]);
  await act(async () => f.writes[0].reject());
  expect(f.writes).toHaveLength(1);
  await act(async () => box().click());
  await act(async () => f.writes[1].resolve());
  expect(f.writes.map(write => write.id)).toEqual(["s0", "s0", "s1"]);
  await act(async () => f.writes[2].resolve());
  expect(box().checked).toBe(true);
  expect(f.group.progress.m.s2).toBeUndefined();
});
