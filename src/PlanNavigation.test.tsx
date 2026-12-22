import { readingChapters } from "./lib/reading-parts";
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Dashboard, ReadingPlanTitle } from "./SimpleApp";
import Onboarding from "./Onboarding";
import { applyChapterProgress } from "./lib/chapter-progress";
import type { Group } from "./types";

vi.mock("./RecoveryPrompt", () => ({ default: () => null }));
vi.mock("./ReminderPrompt", () => ({ default: () => null }));
vi.mock("./NotificationSettings", () => ({ default: () => null }));
let root: Root, container: HTMLDivElement;
const today = "2026-10-30";
const credentials = { groupId: "g", memberId: "m", token: "test" };
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(`${today}T12:00:00Z`));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  localStorage.clear(); window.history.replaceState({}, "", "/");
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
function button(label: string) {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].find(button =>
    button.textContent?.trim() === label || button.getAttribute("aria-label") === label ||
    document.getElementById(button.getAttribute("aria-labelledby") ?? "")?.textContent === label)!;
}
async function click(element: HTMLElement) { await act(async () => element.click()); }
it.each([false, true])("opens original completed, overdue and future rows without writes and restores Plan position (recovery: %s)", async recovery => {
  const group: Group = { id: "g", name: "Test", createdAt: today, startDate: "2026-10-24",
    frequency: { kind: "daily", days: [0, 1, 2, 3, 4, 5, 6] },
    members: [{ id: "m", name: "Test", color: "green", isAdmin: true }],
    progress: { m: { s0: "done" } },
    planDays: Array.from({ length: 36 }, (_, index) => ({ id: `d${index}`, index, title: "",
      date: new Date(Date.parse("2026-10-24T12:00:00Z") + index * 86400000).toISOString().slice(0, 10),
      segments: [{ id: `s${index}`, label: `Rdz ${index * 3 + 1}-${index * 3 + 3}`, section: "Biblia" }],
    })),
  };
  if (recovery) localStorage.setItem("reading-recovery:g:m", today);
  localStorage.setItem("reading-recovery:g:m:chapters", JSON.stringify({ s3: 1 }));
  await act(async () => root.render(<Onboarding group={group} credentials={credentials} ready>
    <Dashboard group={group} credentials={credentials} setGroup={vi.fn()} onCredentialsChange={vi.fn()}
      theme="light" onThemeChange={vi.fn()} promptReady refreshing={false} syncMessage=""
      onRefresh={vi.fn()} onLeave={vi.fn()} planPicker={<button>Moje plany</button>} />
  </Onboarding>));
  const home = container.querySelector('.reading-focus')!.textContent;
  const storage = { ...localStorage };
  const originalProgress = structuredClone(group.progress);
  for (const index of [0, 3, 24, 24]) {
    await click(button("Plan"));
    expect(window.location.search).toBe("?tab=plan");
    const row = container.querySelector<HTMLButtonElement>(`[data-day-id="d${index}"].plan-day-row`)!;
    expect(row.tagName).toBe("BUTTON"); expect(row.type).toBe("button");
    expect(row.getAttribute("aria-label")).toContain(group.planDays[index].segments[0].label);
    vi.spyOn(window, "scrollY", "get").mockReturnValue(720);
    await click(row);
    expect(window.location.search).toBe("?tab=czytaj");
    const card = container.querySelector<HTMLElement>('.reading-focus')!;
    for (const chapter of readingChapters(group.planDays[index].segments[0])) expect(card.textContent).toContain(chapter);
    expect(document.activeElement).toBe(card);
    expect(card.querySelector('time')!.dateTime).toBe(group.planDays[index].date);
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "instant" });
    expect(group.progress).toEqual(originalProgress); expect({ ...localStorage }).toEqual(storage);
    await click(button("Plan"));
    expect(document.activeElement?.getAttribute("data-day-id")).toBe(`d${index}`);
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 720, behavior: "instant" });
  }
  await click(button("Czytaj")); await click(button("Wróć do swojego miejsca"));
  expect(container.querySelector('.reading-focus')!.textContent).toBe(home);
  expect(button("Moje plany")).toBeUndefined();
  await click(button("Ustawienia"));
  expect(container.querySelector(".settings-plan-picker button")).toBe(button("Moje plany"));
  await click(button("Czytaj"));
  expect(button("Moje plany")).toBeUndefined();
});

it.each([false, true])("groups settings by purpose and only exposes group management to administrators (%s)", async isAdmin => {
  const group: Group = { id: "g", name: "Czytamy razem", createdAt: today, startDate: today,
    frequency: { kind: "custom", days: [1, 3, 5] },
    members: [{ id: "m", name: "Tester", color: "green", isAdmin },
      { id: "guest", name: "Anna", color: "blue", isAdmin: false }], progress: { m: {}, guest: {} },
    planDays: [{ id: "d", index: 0, date: today, title: "", segments: [{ id: "s", label: "Rdz 1", section: "Biblia" }] }],
  };
  const onProfileSync = vi.fn();
  const onThemeChange = vi.fn();
  window.history.replaceState(null, "", "/?tab=ustawienia&source=test");
  await act(async () => root.render(<Onboarding group={group} credentials={credentials} ready>
    <Dashboard group={group} credentials={credentials} setGroup={vi.fn()} onCredentialsChange={vi.fn()}
      theme="light" onThemeChange={onThemeChange} promptReady refreshing={false} syncMessage=""
      onRefresh={vi.fn()} onLeave={vi.fn()} onProfileSync={onProfileSync} />
  </Onboarding>));
  expect(button("Ustawienia").getAttribute("aria-current")).toBe("page");
  const settings = container.querySelector(".settings-layout")!;
  expect(settings.querySelector(".settings-current-plan")?.textContent).toContain("Czytamy razem");
  expect(button("Moje dni czytania").textContent).toContain("Poniedziałek, środa i piątek");
  expect(button("Pobierz plan CSV")).toBeUndefined();
  expect(button("Zresetuj plan")).toBeUndefined();
  await click(button("Informacje o planie"));
  expect(button("Pobierz plan CSV")).toBeDefined();
  await click(button("Wróć do ustawień"));
  expect(document.activeElement).toBe(button("Informacje o planie"));
  await click(button("Dostęp i urządzenia"));
  expect(button("Otwórz ten plan na innym urządzeniu")).toBeDefined();
  await click(button("Synchronizuj wszystkie moje plany"));
  expect(onProfileSync).toHaveBeenCalledOnce();
  await click(button("Jak odzyskać dostęp?"));
  expect(settings.querySelector(".group-access-card")).not.toBeNull();
  await click(button("Wróć do dostępu i urządzeń"));
  expect(document.activeElement).toBe(button("Jak odzyskać dostęp?"));
  await click(button("Wróć do ustawień"));
  await click(button("Aplikacja"));
  await click(button("Ciemny"));
  expect(onThemeChange).toHaveBeenCalledWith("dark");
  await click(button("Wróć do ustawień"));
  expect(Boolean(button("Plan grupy"))).toBe(isAdmin);
  expect(Boolean(button("Osoby i uprawnienia"))).toBe(isAdmin);
  if (isAdmin) {
    await click(button("Plan grupy"));
    await click(button("Zresetuj plan"));
    expect(settings.querySelector(".replacement-warning")?.textContent).toContain("postęp wszystkich uczestników");
    await click(button("Wróć do ustawień"));
    await click(button("Osoby i uprawnienia"));
    expect(settings.querySelector(".settings-detail-title")?.textContent).toBe("Osoby i uprawnienia");
    expect(button("Zarządzaj profilem Anna")).toBeDefined();
    expect(button("Usuń Anna")).toBeDefined();
    expect(settings.querySelector(".group-access-help")).not.toBeNull();
    expect(button("Zaproś")).toBeUndefined();
  }
  await click(button("Grupa"));
  expect(window.location.search).toBe("?tab=grupa&source=test");
  expect(container.querySelectorAll(".member-row")).toHaveLength(2);
  expect(container.querySelector('[aria-label="Postęp grupy"]')?.textContent).toContain("% planu");
  expect(Boolean(button("Zaproś"))).toBe(isAdmin);
  expect(container.querySelector(".member-actions b")?.textContent).toBe("Na bieżąco");
  await act(async () => { vi.advanceTimersByTime(24 * 3600000); });
  expect(container.querySelector(".member-actions b")?.textContent).toBe("1 dzień zaległości");
  expect(container.querySelector(".reading-rest-hint")?.textContent).toContain("Minął ostatni termin");
  expect(button("Zarządzaj profilem Anna")).toBeUndefined();
  expect(button("Usuń Anna")).toBeUndefined();
  expect(container.querySelector(".group-access-help")).toBeNull();
  await act(async () => {
    window.history.replaceState(null, "", "/?tab=ustawienia&source=test");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(button("Ustawienia").getAttribute("aria-current")).toBe("page");
  expect(button("Informacje o planie")).toBeDefined();
});


it("waits for the dashboard queue to receive verified progress before freezing recovery", async () => {
  const cached: Group = { id: "g", name: "Test", createdAt: today, startDate: "2026-10-24",
    frequency: { kind: "daily", days: [0, 1, 2, 3, 4, 5, 6] },
    members: [{ id: "m", name: "Test", color: "green", isAdmin: true }], progress: { m: {} },
    planDays: Array.from({ length: 12 }, (_, index) => ({ id: `d${index}`, index, title: "",
      date: new Date(Date.parse("2026-10-24T12:00:00Z") + index * 86400000).toISOString().slice(0, 10),
      segments: [{ id: `s${index}`, label: `Rdz ${index + 1}`, section: "Biblia" }],
    })),
  };
  localStorage.setItem("reading-recovery:g:m", today);
  const render = (group: Group, ready: boolean) => root.render(<Onboarding group={group} credentials={credentials} ready={ready}>
    <Dashboard group={group} credentials={credentials} setGroup={vi.fn()} onCredentialsChange={vi.fn()}
      theme="light" onThemeChange={vi.fn()} promptReady={ready} refreshing={false} syncMessage=""
      onRefresh={vi.fn()} onLeave={vi.fn()} />
  </Onboarding>);
  await act(async () => render(cached, false));
  expect(localStorage.getItem(`reading-recovery:g:m:ordered:${today}:portion-v3`)).toBeNull();
  let fresh = cached;
  for (const id of ["s0", "s1", "s2"]) fresh = applyChapterProgress(fresh, "m", id, true);
  await act(async () => render(fresh, true));
  expect(container.querySelector(".simple-readings strong")?.textContent).toBe("Rdz 4");
  expect(container.querySelector(".reading-extra strong")?.textContent).toBe("Rdz 5");
});

it("offers the title dropdown only when another plan is available", async () => {
  const other = { name: "Drugi plan", credentials: { ...credentials, groupId: "other" } };
  const onSelect = vi.fn();
  const onOpen = vi.fn();
  await act(async () => root.render(<ReadingPlanTitle name="Pierwszy plan" plans={[]} onSelect={onSelect} onOpen={onOpen} />));
  expect(container.querySelector("h1")?.textContent).toBe("Pierwszy plan");
  expect(container.querySelector("button")).toBeNull();

  await act(async () => root.render(<ReadingPlanTitle name="Pierwszy plan" plans={[other]} onSelect={onSelect} onOpen={onOpen} />));
  const trigger = button("Pierwszy plan");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await click(trigger);
  expect(onOpen).toHaveBeenCalledOnce();
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  const option = button("Drugi plan");
  await act(async () => option.focus());
  await act(async () => option.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(button("Drugi plan")).toBeUndefined();

  await click(trigger);
  await click(button("Drugi plan"));
  expect(onSelect).toHaveBeenCalledWith(other);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});

function comparisonGroup(admin = true): Group {
  return { id: "g", name: "E2E UX", analyticsDisabled: true, createdAt: today, startDate: today,
    frequency: { kind: "daily", days: [0,1,2,3,4,5,6] },
    members: [{ id: "m", name: "Adam", isAdmin: admin, color: "blue" }], progress: { m: {} },
    planDays: [today, "2026-10-31"].map((date, index) => ({ id: "d"+index, index, date, title: "",
      segments: [{ id: "s"+index, label: "Rdz "+(index+1), section: "ST" }] })) };
}

async function renderComparison(group: Group, entry = vi.fn()) {
  await act(async () => root.render(<Onboarding credentials={credentials} group={group} ready>
    <Dashboard credentials={credentials} group={group} setGroup={vi.fn()} onCredentialsChange={vi.fn()}
      theme="light" onThemeChange={vi.fn()} promptReady refreshing={false} syncMessage=""
      onRefresh={vi.fn()} onLeave={vi.fn()} onPlanEntry={entry} onProfileSync={vi.fn()} />
  </Onboarding>));
}

it("limits switches to development or explicitly selected synthetic plans", async () => {
  window.history.replaceState({}, "", "/?ux=test");
  await renderComparison({ ...comparisonGroup(), analyticsDisabled: false });
  expect(container.querySelector(".ux-switch")).toBeNull();
  expect(container.querySelector(".ux-focus")).toBeNull();
});

it("switches each experience locally without changing the displayed reading, progress or admin role", async () => {
  window.history.replaceState({}, "", "/?ux=test");
  const group = comparisonGroup();
  localStorage.setItem("reading-dev-ux-v1", "broken");
  await renderComparison(group);
  const controls = container.querySelectorAll<HTMLInputElement>('.ux-panel [role="switch"]');
  expect(controls).toHaveLength(15);
  expect([...controls].every(c => c.checked)).toBe(true);
  expect(container.querySelector(".ux-note")?.textContent).toContain("Zaczynamy");
  await click(container.querySelector('[aria-label="Jedna sugestia na ekranie"]')!);
  await click(container.querySelector(".ux-security input")!);
  expect(container.querySelector(".ux-security summary")?.textContent).toContain("Potwierdzono");
  await click(button("Następne"));
  await click(controls[0]);
  expect(container.querySelector(".ux-focus")).toBeNull();
  expect(container.querySelector(".reading-focus time")?.getAttribute("datetime")).toBe("2026-10-31");
  expect(JSON.parse(localStorage.getItem("reading-dev-ux-v1")!).focus).toBe(false);
  await click(button("Grupa"));
  expect(container.querySelector(".ux-admin")).toBeTruthy();
  expect(container.querySelector(".rank-number")).toBeNull();
  await click(controls[2]);
  expect(container.querySelector(".rank-number")).toBeTruthy();
  expect(container.querySelector(".ux-admin")).toBeTruthy();
  await click(controls[3]);
  expect(container.querySelector(".ux-admin")).toBeNull();
  await click(button("Przed · wyłącz wszystkie"));
  expect([...controls].every(c => !c.checked)).toBe(true);
  await click(button("Po · włącz wszystkie"));
  expect([...controls].every(c => c.checked)).toBe(true);
  expect(group.progress.m).toEqual({});
  expect(group.members[0].isAdmin).toBe(true);
});

it("shows a daily finish until explicit navigation, then a summary with history and a new plan", async () => {
  window.history.replaceState({}, "", "/?ux=test");
  const group = comparisonGroup(false), entry = vi.fn();
  await renderComparison(group, entry);
  await renderComparison({ ...group, progress: { m: { s0: today } } }, entry);
  expect(container.querySelector(".ux-done")?.textContent).toContain("Na dziś gotowe");
  expect(container.querySelector(".reading-focus time")?.getAttribute("datetime")).toBe(today);
  await click(button("Czytaj dalej"));
  expect(container.querySelector(".reading-focus time")?.getAttribute("datetime")).toBe("2026-10-31");
  await renderComparison({ ...group, progress: { m: { s0: today, s1: today } } }, entry);
  expect(container.querySelector(".ux-finish")?.textContent).toContain("2 z 2");
  await click(button("Utwórz nowy plan")); expect(entry).toHaveBeenCalledWith("create");
  await click(button("Dołącz do planu")); expect(entry).toHaveBeenCalledWith("join");
  await click(button("Historia czytań"));
  expect(container.querySelector(".plan-days")).toBeTruthy();
  await click(button("Grupa"));
  expect(container.querySelector(".ux-community")).toBeTruthy();
  expect(container.querySelector(".ux-admin, .ux-security")).toBeNull();
});

it("lets a returning participant cancel skipping and resume at the earliest gap", async () => {
  window.history.replaceState({}, "", "/?ux=test");
  const group = comparisonGroup(false);
  group.planDays[0].date = group.startDate = "2026-09-30";
  await renderComparison(group);
  const section = () => container.querySelector(".ux-comeback")!;
  expect(container.querySelector(".ux-note")).toBeNull();
  expect(section().textContent).toContain("Dobrze, że wracasz");
  await click(section().querySelectorAll("button")[2]);
  expect(button("Potwierdź pominięcie")).toBeTruthy();
  await click(button("Anuluj"));
  await click(section().querySelectorAll("button")[0]);
  expect(section()).toBeNull();
  expect(container.querySelector(".reading-focus time")?.getAttribute("datetime")).toBe(group.startDate);
  expect(group.members[0].readingStart).toBeUndefined();
  expect(group.progress.m).toEqual({});
});

it.each([
  ["2026-11-06","2026-11-07","przypomnieć"],
  [today,"2026-11-01","Zaczynamy"],
  ["2026-10-28",today,"Ostatni dzień"],
  ["2026-10-28","2026-11-02","Kolejne czytanie"],
])("shows a date-specific hint on the schedule %s to %s", async (start, end, hint) => {
  window.history.replaceState({}, "", "/?ux=test");
  const group = comparisonGroup(false);
  group.planDays[0].date = group.startDate = start;
  group.planDays[1].date = end;
  await renderComparison(group);
  await click(container.querySelector('[aria-label="Jedna sugestia na ekranie"]')!);
  expect(container.querySelector(".ux-note")?.textContent).toContain(hint);
  await click(container.querySelector('[aria-label="Etapy planu"]')!);
  expect(container.querySelector(".ux-note")).toBeNull();
});

it("exposes the reading tools independently and keeps reflections with their fragment", async () => {
  window.history.replaceState({}, "", "/?ux=test");
  sessionStorage.clear();
  await renderComparison(comparisonGroup(false));
  expect(container.querySelector('.reading-home .reading-tool')).toBeNull();
  expect(container.querySelector('.ux-panel summary')?.textContent).toBe("Liczniki zdarzeń DEV");
  const passage = () => container.querySelector<HTMLAnchorElement>('.reading-passage a')!;
  expect(passage().href).toBe("https://www.bible.com/pl/bible/138/GEN.1");
  expect(passage().target).toBe("_blank");
  expect(container.querySelectorAll(".bible-hint")).toHaveLength(1);
  expect(container.querySelector(".bible-hint")?.textContent).toContain("Rdz 1");
  passage().addEventListener("click", event => event.preventDefault(), { once: true });
  await click(passage());
  expect(container.querySelector(".bible-hint")).toBeNull();
  expect(button("Zaznacz postęp · Rdz 1").getAttribute("aria-pressed")).toBe("false");
  await click(button("Ustawienia"));
  await click(button("Aplikacja"));
  expect(container.querySelector(".bible-toggle")).toBeNull();
  await click(button("Wróć do ustawień"));
  expect(container.querySelector(".settings-bible")).toBeNull();
  await click(button("Linki do Biblii"));
  expect(container.querySelector(".settings-detail-title")?.textContent).toBe("Linki do Biblii");
  const edition = container.querySelector<HTMLSelectElement>(".settings-bible select")!;
  expect(edition.value).toBe("138");
  await act(async () => { edition.value = "2095"; edition.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(localStorage.getItem("reading-bible-edition")).toBe("2095");
  const links = () => container.querySelector<HTMLInputElement>(".bible-toggle input")!;
  expect(links().checked).toBe(true);
  await click(links());
  expect(container.querySelector(".settings-bible")).toBeNull();
  expect(localStorage.getItem("reading-bible-links")).toBe("off");
  await click(button("Czytaj"));
  expect(passage()).toBeNull();
  expect(button("Rdz 1").getAttribute("aria-pressed")).toBe("false");
  await click(button("Ustawienia"));
  await click(button("Linki do Biblii"));
  await click(links());
  expect(container.querySelector<HTMLSelectElement>(".settings-bible select")?.value).toBe("2095");
  await click(button("Czytaj"));
  expect(passage().href).toBe("https://www.bible.com/pl/bible/2095/GEN.1");
  expect(container.querySelector(".bible-hint")).toBeNull();
  await click(button("Plan"));
  expect(container.querySelector(".plan-reading-tools")?.textContent).toContain("Szybkie uzupełnianie postępu");
  expect(container.querySelector(".plan-reading-tools")?.textContent).toContain("Moja historia czytania");
  const reflection = [...container.querySelectorAll("details")].find(node => node.textContent?.includes("Prywatna refleksja"))!;
  const select = reflection.querySelector("select")!;
  await act(async () => { select.selectedIndex = 1; select.dispatchEvent(new Event("change", { bubbles: true })); });
  const input = reflection.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Moja notatka");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(button("Zapisz refleksję"));
  expect(reflection.textContent).toContain("Zapisano refleksję");
  await click(container.querySelector('[aria-label="Prywatne refleksje"]')!);
  expect(container.textContent).not.toContain("Prywatna refleksja");
  await click(container.querySelector('[aria-label="Prywatne refleksje"]')!);
  const reopened = [...container.querySelectorAll("details")].find(node => node.textContent?.includes("Prywatna refleksja"))!;
  const chooser = reopened.querySelector("select")!;
  await act(async () => { chooser.selectedIndex = 1; chooser.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(reopened.querySelector("textarea")?.value).toBe("Moja notatka");
  expect(sessionStorage.getItem("reading-dev-count:note_saved")).toBe("1");
});

it.each([true, false])("limits shared pause controls to admins (admin: %s)", async isAdmin => {
  const group: Group = { id: "g", name: "Test", createdAt: today, startDate: today,
    frequency: { kind: "daily", days: [] },
    members: [{ id: "m", name: "Test", color: "green", isAdmin }],
    progress: { m: {} }, planPause: { version: 1, pauses: [{ start: today, until: null, keepToday: false }] },
    planDays: [{ id: "d", index: 0, date: today, title: "", segments: [{ id: "s", label: "Rdz 1", section: "Biblia" }] }] };
  await act(async () => root.render(<Onboarding group={group} credentials={credentials} ready>
    <Dashboard group={group} credentials={credentials} setGroup={vi.fn()} onCredentialsChange={vi.fn()}
      theme="light" onThemeChange={vi.fn()} promptReady refreshing={false} syncMessage="" onRefresh={vi.fn()} onLeave={vi.fn()} />
  </Onboarding>));
  expect(container.textContent).toContain("Plan grupy wstrzymany");
  expect(Boolean(button("Wznów plan grupy"))).toBe(isAdmin);
  expect(container.querySelector(".pause-notice")?.textContent).toContain("Możesz dalej czytać");
  expect(container.querySelector(".reading-rest-hint")).toBeNull();
  expect(container.querySelector<HTMLButtonElement>(".simple-readings button")?.disabled).toBe(false);
  expect(container.querySelector(".reading-head-date")?.textContent).toContain("Czytanie 1");
  await click(button("Plan"));
  expect(container.querySelector(".pause-notice")).toBeTruthy();
  expect(container.querySelector(".reading-week")).toBeNull();
  await click(container.querySelector<HTMLButtonElement>(".plan-day-row")!);
  expect(container.querySelector(".pause-notice")).toBeTruthy();
  expect(container.querySelector<HTMLButtonElement>(".simple-readings button")?.disabled).toBe(false);
  await click(button("Ustawienia"));
  expect(Boolean(container.querySelector('.settings-admin [data-settings-target="pause"]'))).toBe(isAdmin);
  expect(container.querySelectorAll('[data-settings-target="pause"]')).toHaveLength(isAdmin ? 1 : 0);
});
