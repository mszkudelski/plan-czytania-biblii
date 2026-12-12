// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import Onboarding from "./Onboarding";
import Account, { ACCOUNT_KEY, readOAuthReturn, useAccount } from "./Account";
import { rememberPlan } from "./lib/api";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});

it("removes callback parameters before analytics and restores only a same-origin invitation", () => {
  sessionStorage.setItem("reading-account-return", location.origin + "/#join=abc");
  history.replaceState(null, "", "/account/google?state=s&code=c");
  expect(readOAuthReturn()).toEqual({ provider: "google", state: "s", code: "c" });
  expect(location.hash).toBe("#join=abc");
  expect(location.search).toBe("");
  sessionStorage.setItem("reading-account-return", "https://other.example/");
  history.replaceState(null, "", "/account/apple?error=denied");
  expect(readOAuthReturn()?.code).toBeNull();
  expect(location.pathname).toBe("/");
});

function Entry() {
  const account = useAccount();
  return <button id="open" onClick={account.open}>{account.method || "Gość"}</button>;
}

it("allows skipping the form and explicitly registering with existing plans without persisting the password", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const credentials = { groupId: "plan", memberId: "reader", token: "access" };
  rememberPlan(credentials, "Czytamy");
  const fetch = vi.fn(async (path: string, _init: RequestInit) =>
    Response.json(path.endsWith("providers") ? { providers: ["google"] } : { plans: [], conflicts: [] }));
  vi.stubGlobal("fetch", fetch);
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const root = createRoot(parent);
  const login = vi.fn();
  const original = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  try {
    await act(async () => root.render(<Onboarding credentials={null} group={null} ready={false}>
      <Account invite={null} linked={false} onLogin={login} onLogout={vi.fn()} syncError=""><Entry /></Account>
    </Onboarding>));
    const button = (label: string) => [...parent.querySelectorAll("button")].find(b => b.textContent === label)!;
    await act(async () => button("Gość").click());
    expect(button("Kontynuuj z Google").disabled).toBe(false);
    await act(async () => button("Kontynuuj bez konta").click());
    expect(login).not.toHaveBeenCalled();
    await act(async () => button("Gość").click());
    await act(async () => button("Załóż konto").click());
    const password = crypto.randomUUID();
    parent.querySelector<HTMLInputElement>('[name="email"]')!.value = "reader@example.org";
    parent.querySelector<HTMLInputElement>('[name="password"]')!.value = password;
    await act(async () => button("Utwórz konto").click());
    expect(login).toHaveBeenCalledOnce();
    expect(fetch.mock.calls.at(-1)?.[0]).toBe("/api/profile-sync/register");
    expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1].body)).plans).toEqual([credentials]);
    expect(localStorage.getItem(ACCOUNT_KEY)).toBe("E-mail");
    expect(JSON.stringify(localStorage)).not.toContain(password);
  } finally {
    await act(async () => root.unmount());
    parent.remove();
    HTMLDialogElement.prototype.showModal = original;
  }
});
