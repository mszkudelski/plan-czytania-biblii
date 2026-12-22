const books = new Map(`Rdz:GEN Wj:EXO Kpł:LEV Lb:NUM Pwt:DEU Joz:JOS Sdz:JDG Rt:RUT 1Sm:1SA 2Sm:2SA
1Krl:1KI 2Krl:2KI 1Krn:1CH 2Krn:2CH Ezd:EZR Ne:NEH Est:EST Hi:JOB Ps:PSA Prz:PRO Koh:ECC Pnp:SNG
Iz:ISA Jr:JER Lm:LAM Ez:EZK Dn:DAN Oz:HOS Jl:JOL Am:AMO Ab:OBA Jon:JON Mi:MIC Na:NAM Ha:HAB So:ZEP Ag:HAG Za:ZEC Ml:MAL
Mt:MAT Mk:MRK Łk:LUK J:JHN Dz:ACT Rz:ROM 1Kor:1CO 2Kor:2CO Ga:GAL Ef:EPH Flp:PHP Kol:COL 1Tes:1TH 2Tes:2TH
1Tm:1TI 2Tm:2TI Tt:TIT Flm:PHM Hbr:HEB Jk:JAS 1P:1PE 2P:2PE 1J:1JN 2J:2JN 3J:3JN Jud:JUD Ap:REV`
  .split(/\s+/).map(pair => pair.split(":") as [string, string]));

export const editions = {
  BT: "DEON · Biblia Tysiąclecia", "2095": "YouVersion · SNP",
  "138": "YouVersion · UBG", "3490": "YouVersion · Biblia Warszawska",
};

export const defaultBibleEdition = "138";
export const bibleEditionKey = "reading-bible-edition";

export function readBibleEdition() {
  try {
    const saved = localStorage.getItem(bibleEditionKey);
    if (saved && Object.hasOwn(editions, saved)) return saved;
  } catch { /* The default remains available without local storage. */ }
  return defaultBibleEdition;
}

function reference(label: string) {
  const match = label.trim().match(/^([1-3]?\s*\p{L}+)\s+(\d{1,3})(?:[,:]\s*\d+[a-c]?(?:[-–]\d+[a-c]?)?)?$/u);
  if (!match || !Number(match[2]) || +match[2] > 150) return;
  const book = match[1].replace(/\s/g, "");
  const code = books.get(book);
  if (code) return { book, code, chapter: match[2] };
}

// Never forward arbitrary labels from a custom CSV to a third party.
export function bibleLink(label: string, version: string) {
  const ref = reference(label);
  if (!ref || !Object.hasOwn(editions, version)) return;
  if (version === "BT") {
    // DEON expects spaces after ordinals and ISO-8859-2 in the query.
    const book = ref.book.replace(/^(\d)/, "$1%20").replace("Ł", "%A3").replace("ł", "%B3");
    return "https://biblia.deon.pl/otworz.php?skrot=" + book + "%20" + ref.chapter;
  }
  return "https://www.bible.com/pl/bible/" + version + "/" + ref.code + "." + ref.chapter;
}

