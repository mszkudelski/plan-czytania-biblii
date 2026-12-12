// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { BatchProgress } from "./ReadingTools";
import type { Unit } from "./lib/reading-tools";

it("previews new marks, stops at a failed write and undoes only confirmed changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const units: Unit[] = [
    { id: "s1", index: 0, key: "a", label: "Rdz 1", day: "d", date: "2026-12-01", read: true, stamp: "" },
    { id: "s1", index: 1, key: "b", label: "Rdz 2", day: "d", date: "2026-12-01", read: false, stamp: "" },
    { id: "s2", index: 0, key: "c", label: "Mt 1", day: "d", date: "2026-12-01", read: false, stamp: "" },
  ];
  const write = vi.fn(async (id: string, _complete: boolean, _indices: number[]) => {
    if (id === "s2") throw new Error("offline");
  });
  const track = vi.fn();
  function App() {
    const [state, setState] = useState(units);
    return <BatchProgress units={state} current="d" disabled={false} track={track}
      save={async (id, complete, indices) => {
        await write(id, complete, indices);
        setState(previous => previous.map(unit => unit.id === id && indices.includes(unit.index) ? { ...unit, read: complete } : unit));
      }} />;
  }
  async function click(text: string) {
    const button = [...container.querySelectorAll("button")].find(node => node.textContent === text);
    expect(button).toBeDefined();
    await act(async () => button!.click());
  }
  try {
    await act(async () => root.render(<App />));
    await click("Zaznacz całą porcję");
    expect(write).not.toHaveBeenCalled();
    expect(container.querySelector(".reading-tool-preview")?.textContent).not.toContain("Rdz 1");
    await click("Zapisz zaznaczenia");
    expect(write.mock.calls).toEqual([["s1", true, [1]], ["s2", true, [0]]]);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("przerwaniem: 1");
    await click("Cofnij ostatnią operację");
    expect(write).toHaveBeenLastCalledWith("s1", false, [1]);
    expect(track.mock.calls).toEqual([["batch_saved"], ["batch_undone"]]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
