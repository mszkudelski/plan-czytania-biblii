import { expect, it } from "vitest";
import { bibleLink } from "./bible-links";

it("opens recognized chapters in the selected Bible edition", () => {
  expect(bibleLink("1 Kor 13, 4–7", "2095")).toBe("https://www.bible.com/pl/bible/2095/1CO.13");
  expect(bibleLink("Łk 2", "BT")).toBe("https://biblia.deon.pl/otworz.php?skrot=%A3k%202");
  expect(bibleLink("Rdz 1", "3490")).toBe("https://www.bible.com/pl/bible/3490/GEN.1");
});

it("keeps unrecognized passages and editions out of external links", () => {
  expect(bibleLink("Private imported label 3", "2095")).toBeUndefined();
  expect(bibleLink("J 3", "https://example.com")).toBeUndefined();
});
