import { describe, expect, it } from "vitest";
import {
  applyTextEdit,
  formatRuns,
  hasFormatting,
  plainText,
  toggleFormat,
  visibleChars,
  type FormatKind,
  type TextRun,
} from "@/lib/formatted-text";

/** The runs in a compact form: "b:" bold, "i:" italic, "u:" underline, combined ("bi:"), or the bare text. */
function shape(text: string): string[] {
  return formatRuns(text).map((run) => `${flags(run)}${run.text}`);
}

function flags(run: TextRun): string {
  const f = `${run.bold ? "b" : ""}${run.italic ? "i" : ""}${run.underline ? "u" : ""}`;
  return f ? `${f}:` : "";
}

describe("formatRuns: the syntax", () => {
  it("reads one, two and three stars as italic, bold and both, and two underscores as underline", () => {
    expect(shape("a *b* c")).toEqual(["a ", "i:b", " c"]);
    expect(shape("a **b** c")).toEqual(["a ", "b:b", " c"]);
    expect(shape("a ***b*** c")).toEqual(["a ", "bi:b", " c"]);
    expect(shape("a __b__ c")).toEqual(["a ", "u:b", " c"]);
    expect(shape("**Doors at 7pm.** Bring ID")).toEqual(["b:Doors at 7pm.", " Bring ID"]);
  });

  it("nests different markers", () => {
    expect(shape("**bold *both* bold**")).toEqual(["b:bold ", "bi:both", "b: bold"]);
    expect(shape("__**x**__")).toEqual(["bu:x"]);
    expect(shape("**__x__**")).toEqual(["bu:x"]);
    expect(shape("***__x__***")).toEqual(["biu:x"]);
    expect(shape("__a **b** c__")).toEqual(["u:a ", "bu:b", "u: c"]);
  });

  it("leaves four or more stars, and one or three or more underscores, as typed", () => {
    expect(shape("****x****")).toEqual(["****x****"]);
    expect(shape("****")).toEqual(["****"]);
    expect(shape("_x_ and ___y___")).toEqual(["_x_ and ___y___"]);
    expect(shape("~~x~~")).toEqual(["~~x~~"]);
  });

  it("never formats inside a word", () => {
    for (const text of ["M*A*S*H", "f*ck", "2*3*4", "a**b**c", "snake__case", "my__var__name", "**bold**text", "x__y__"]) {
      expect(formatRuns(text).some((run) => run.bold || run.italic || run.underline), text).toBe(false);
      expect(plainText(text)).toBe(text);
    }
  });

  it("leaves stray stars as typed: prices, ratings and bullets", () => {
    expect(shape("$20*")).toEqual(["$20*"]);
    expect(shape("* bullet")).toEqual(["* bullet"]);
    expect(shape("* one\n* two")).toEqual(["* one\n* two"]);
    expect(shape("A 5* hotel, *Time Out* says")).toEqual(["A 5* hotel, ", "i:Time Out", " says"]);
    expect(shape("2 * 3 * 4")).toEqual(["2 * 3 * 4"]);
  });

  it("needs something visible inside: blank pairs stay as typed", () => {
    expect(shape("** **")).toEqual(["** **"]);
    expect(shape("__ __")).toEqual(["__ __"]);
    expect(shape("* *")).toEqual(["* *"]);
    expect(shape("** x**")).toEqual(["** x**"]);
    expect(shape("**x **")).toEqual(["**x **"]);
  });

  it("pairs a closer with the nearest open marker of its kind; markers opened inside it and unpaired ones are literal", () => {
    expect(shape("**a *b** c*")).toEqual(["b:a *b", " c*"]);
    expect(shape("*a **b* c**")).toEqual(["i:a **b", " c**"]);
    expect(shape("**a **b**")).toEqual(["**a ", "b:b"]);
    expect(shape("**unclosed")).toEqual(["**unclosed"]);
    expect(shape("***x** y*")).toEqual(["***x** y*"]);
  });

  it("never carries a span across a line break (CRLF and a lone CR too)", () => {
    expect(shape("**a\nb**")).toEqual(["**a\nb**"]);
    expect(shape("**first\rsecond**")).toEqual(["**first\rsecond**"]);
    expect(plainText("**first\rsecond**")).toBe("**first\rsecond**");
    expect(shape("**a\r\nb**")).toEqual(["**a\r\nb**"]);
    expect(shape("**a**\r*b*\r\n__c__")).toEqual(["b:a", "\r", "i:b", "\r\n", "u:c"]);
    expect(shape("**a**\r\n*b*")).toEqual(["b:a", "\r\n", "i:b"]);
    expect(shape("*a*\n\n__b__")).toEqual(["i:a", "\n\n", "u:b"]);
  });

  it("formats next to punctuation and emoji", () => {
    expect(shape("(*a*)")).toEqual(["(", "i:a", ")"]);
    expect(shape("“**quoted**”.")).toEqual(["“", "b:quoted", "”."]);
    expect(shape("🎉**party**🎉")).toEqual(["🎉", "b:party", "🎉"]);
    expect(shape("**🎉**")).toEqual(["b:🎉"]);
    expect(shape("Ça *déjà* vu")).toEqual(["Ça ", "i:déjà", " vu"]);
    // A combining accent is part of the word before it.
    expect(shape("é*x*")).toEqual(["é*x*"]);
  });

  it("reads a letter outside the BMP (a surrogate pair) as a letter: no formatting inside such a word", () => {
    expect(shape("𐐀*yes*𐐁")).toEqual(["𐐀*yes*𐐁"]);
    expect(shape("𐐀**yes**")).toEqual(["𐐀**yes**"]);
    expect(shape("a *𐐀𐐁* b")).toEqual(["a ", "i:𐐀𐐁", " b"]);
    expect(shape("(**𝒳**)")).toEqual(["(", "b:𝒳", ")"]);
    // A lone surrogate isn't a letter.
    expect(shape("\ud801*x*")).toEqual(["\ud801", "i:x"]);
  });

  it("keeps a space between formatted words formatted with its span (a whitespace-only run is fine)", () => {
    expect(shape("**a *b* __c__ d**")).toEqual(["b:a ", "bi:b", "b: ", "bu:c", "b: d"]);
  });

  it("keeps markup-looking text as text: nothing is HTML", () => {
    for (const text of [
      "<script>alert(1)</script>",
      "**<img src=x onerror=alert(1)>**",
      "*javascript:alert(1)*",
      "&lt;b&gt; &amp; &#60;",
    ]) {
      expect(plainText(text)).toBe(text.replace(/^\*\*(.*)\*\*$/, "$1").replace(/^\*(.*)\*$/, "$1"));
    }
    expect(shape("**<img src=x onerror=alert(1)>**")).toEqual(["b:<img src=x onerror=alert(1)>"]);
  });

  it("returns plain text as one run, and nothing for an empty string", () => {
    expect(formatRuns("")).toEqual([]);
    expect(formatRuns("Plain words.")).toEqual([{ text: "Plain words.", bold: false, italic: false, underline: false }]);
  });
});

describe("plainText and hasFormatting", () => {
  it("strips only the markers that format", () => {
    expect(plainText("**Doors 7pm.** Bring *ID*. 5* hotel, snake__case, __done__")).toBe(
      "Doors 7pm. Bring ID. 5* hotel, snake__case, done",
    );
    expect(plainText("no markers here")).toBe("no markers here");
  });

  it("says whether anything is formatted", () => {
    expect(hasFormatting("**x**")).toBe(true);
    expect(hasFormatting("__x__")).toBe(true);
    expect(hasFormatting("5* hotel")).toBe(false);
    expect(hasFormatting("plain")).toBe(false);
    expect(hasFormatting("")).toBe(false);
  });
});

/** A small seeded generator (mulberry32), so a failure can be reproduced. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = ["*", "**", "***", "_", "__", "a", "b", "é", " ", "\n", "\r\n", "\r", ".", "(", ")", "🎉", "𐐀", "5", "'", "<", ">", "&", "\t"];

describe("formatRuns: properties", () => {
  it("never throws; the runs read as plainText; text that isn't blank stays not blank; markers never cross a line", () => {
    const next = random(20261201);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const length = Math.floor(next() * 40);
      for (let i = 0; i < length; i++) text += PIECES[Math.floor(next() * PIECES.length)];
      const runs = formatRuns(text);
      expect(runs.map((run) => run.text).join("")).toBe(plainText(text));
      if (text.trim()) expect(plainText(text).trim(), JSON.stringify(text)).not.toBe("");
      // Every line break survives, unformatted.
      expect(plainText(text).split("\n").length).toBe(text.split("\n").length);
      for (const run of runs) if (/[\r\n]/.test(run.text)) expect(run.bold || run.italic || run.underline).toBe(false);
    }
  });

  it("stays fast on a 4,000 character description and a 100,000 character adversarial input", () => {
    const adversarial = [
      "**a ".repeat(25_000),
      "*a **a __a ".repeat(9_000) + " a*".repeat(3_000),
      "*".repeat(100_000),
      "_a_ ".repeat(25_000),
      "**x** ".repeat(16_000),
    ];
    const description = "Doors at **7pm**. *Bring ID* and __cash__. ".repeat(100).slice(0, 4000);
    const started = performance.now();
    for (let i = 0; i < 50; i++) formatRuns(description);
    for (const text of adversarial) formatRuns(text);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

/** "text with [selection]" (or "|" for a caret) as the value and its selection. */
function parse(marked: string): { value: string; start: number; end: number } {
  const caret = marked.indexOf("|");
  const value = marked.replace(/[[\]|]/g, "");
  if (caret >= 0) return { value, start: caret, end: caret };
  return { value, start: marked.indexOf("["), end: marked.indexOf("]") - 1 };
}

/** Applies the toggle and returns the text the same way, or the status when nothing changed. */
function toggle(marked: string, kind: FormatKind): string {
  const { value, start, end } = parse(marked);
  const result = toggleFormat(value, start, end, kind);
  if (result.status !== "done") return result.status;
  const { edit } = result;
  const next = applyTextEdit(value, edit);
  return `${next.slice(0, edit.selectionStart)}[${next.slice(edit.selectionStart, edit.selectionEnd)}]${next.slice(edit.selectionEnd)}`;
}


const LETTER = /^[\p{L}\p{N}\p{M}]$/u;

/**
 * The toggle's selection rule, written out separately for the random test:
 * per line (\n, \r or \r\n), the visible characters in the selection,
 * trimmed of spaces and widened to whole words (letters, digits and marks as
 * whole code points, and an apostrophe between two of them); for a caret, the
 * word it's on or touching. Indices into visibleChars(text).
 */
function expectedSelection(text: string, a: number, b: number): Set<number> {
  const chars = visibleChars(text);
  const from = Math.min(a, b);
  const to = Math.max(a, b);
  const selected = new Set<number>();
  const lineBreaks = /\r\n|\r|\n/g;
  const lines: { offset: number; length: number }[] = [];
  let start = 0;
  for (let m = lineBreaks.exec(text); m; m = lineBreaks.exec(text)) {
    lines.push({ offset: start, length: m.index - start });
    start = m.index + m[0].length;
  }
  lines.push({ offset: start, length: text.length - start });
  for (const { offset, length } of lines) {
    const own = chars.flatMap((c, i) => (c.at >= offset && c.at < offset + length ? [i] : []));
    const unit = (k: number) => (k >= 0 && k < own.length ? chars[own[k]].ch : undefined);
    const codePoint = (k: number) => {
      const c = unit(k);
      if (c === undefined) return "";
      const code = c.charCodeAt(0);
      if (code >= 0xd800 && code <= 0xdbff) return c + (unit(k + 1) ?? "");
      if (code >= 0xdc00 && code <= 0xdfff) return (unit(k - 1) ?? "") + c;
      return c;
    };
    const isLetter = (k: number) => LETTER.test(codePoint(k));
    const word = (k: number) => isLetter(k) || ((unit(k) === "'" || unit(k) === "’") && isLetter(k - 1) && isLetter(k + 1));
    let first: number;
    let last: number;
    if (from === to) {
      if (from < offset || from > offset + length) continue;
      const p = own.filter((i) => chars[i].at < from).length;
      const at = word(p) ? p : word(p - 1) ? p - 1 : -1;
      if (at < 0) continue;
      first = at;
      last = at;
      while (word(first - 1)) first--;
      while (word(last + 1)) last++;
    } else {
      const inside = own.flatMap((i, k) => (chars[i].at >= from && chars[i].at < to ? [k] : []));
      if (inside.length === 0) continue;
      first = inside[0];
      last = inside[inside.length - 1];
      while (first <= last && /\s/.test(unit(first) ?? "")) first++;
      while (last >= first && /\s/.test(unit(last) ?? "")) last--;
      if (first > last) continue;
      while (word(first) && word(first - 1)) first--;
      while (word(last) && word(last + 1)) last++;
    }
    for (let k = first; k <= last; k++) selected.add(own[k]);
  }
  return selected;
}

describe("toggleFormat", () => {
  it.each<[string, FormatKind, string]>([
    // Wrapping a selection, which then selects the text inside the markers.
    ["a [word] b", "bold", "a **[word]** b"],
    ["a [word] b", "italic", "a *[word]* b"],
    ["a [word] b", "underline", "a __[word]__ b"],
    // Spaces at the edges stay outside.
    ["a[ word ]b", "bold", "a **[word]** b"],
    // Part of a word is widened to the whole word.
    ["a w[or]d b", "bold", "a **[word]** b"],
    ["a w[ord fo]o b", "italic", "a *[word foo]* b"],
    ["[don]'t", "bold", "**[don't]**"],
    // Already formatted: unwrapped, whether the markers are selected or not.
    ["a **[word]** b", "bold", "a [word] b"],
    ["a [**word**] b", "bold", "a [word] b"],
    ["a **wo[rd**] b", "bold", "a [word] b"],
    ["a *[word]* b", "italic", "a [word] b"],
    ["a __[word]__ b", "underline", "a [word] b"],
    // Bold then italic is one run of three, and each comes off on its own.
    ["a **[word]** b", "italic", "a ***[word]*** b"],
    ["a *[word]* b", "bold", "a ***[word]*** b"],
    ["a ***[word]*** b", "bold", "a *[word]* b"],
    ["a ***[word]*** b", "italic", "a **[word]** b"],
    // Underline with bold.
    ["a __[word]__ b", "bold", "a **__[word]__** b"],
    ["a **[word]** b", "underline", "a **__[word]__** b"],
    ["a __**[word]**__ b", "underline", "a **[word]** b"],
    ["a __**[word]**__ b", "bold", "a __[word]__ b"],
    // A word inside a formatted phrase comes out of it (M1).
    ["**big [red] dog**", "bold", "**big** [red] **dog**"],
    ["*big [red] dog*", "italic", "*big* [red] *dog*"],
    ["__big [red] dog__", "underline", "__big__ [red] __dog__"],
    // Selections over several spans or starting on markers (review: HIGH).
    ["[**Doors** **7pm**]", "bold", "[Doors 7pm]"],
    ["[Doors **7pm**]", "bold", "**[Doors 7pm]**"],
    ["[*Doors* *7pm*]", "underline", "*__[Doors 7pm]__*"],
    ["[**Doors 7pm.** Bring ID]", "bold", "**[Doors 7pm. Bring ID]**"],
    ["[*Time Out* says it's great]", "bold", "***[Time Out*** **says it's great]**"],
    ["**a** [b]", "bold", "**a [b]**"],
    // Stars and underscores that are text stay text; where a new marker would join them, nothing changes.
    ["a [5*] b", "bold", "unsupported"],
    ["x[**a**]y", "bold", "unsupported"],
    ["**a**[b]", "bold", "unsupported"],
    ["snake[_]case", "underline", "unsupported"],
    ["a _[b]_ c", "underline", "unsupported"],
    ["A [5* hotel]", "bold", "A **[5* hotel]**"],
    ["5* [hotel]", "italic", "5* *[hotel]*"],
    // A caret on (or touching) a word formats the word; elsewhere it does nothing (L1, a11y 5).
    ["a wo|rd b", "bold", "a **[word]** b"],
    ["a word| b", "italic", "a *[word]* b"],
    ["a |word b", "underline", "a __[word]__ b"],
    ["a𐐀|b c", "bold", "**[a𐐀b]** c"],
    ["x a[𐐀]b", "italic", "x *[a𐐀b]*"],
    ["🎉|wow🎉", "bold", "🎉**[wow]**🎉"],
    ["a **word**| b", "bold", "a [word] b"],
    ["a | b", "bold", "no-word"],
    ["Doors.|", "bold", "no-word"],
    ["Doors. |", "bold", "no-word"],
    ["|", "italic", "no-word"],
    ["a **|b", "bold", "unsupported"],
    ["word|**", "italic", "unsupported"],
    // Only spaces selected: nothing.
    ["a[ ]b", "bold", "no-word"],
    // Several lines: each line that isn't blank, on its own.
    ["[one\n\ntwo]", "bold", "**[one**\n\n**two]**"],
    ["**[one**\n\n**two]**", "bold", "[one\n\ntwo]"],
    ["[**one**\ntwo]", "bold", "**[one**\n**two]**"],
    ["[one\r\ntwo]", "italic", "*[one*\r\n*two]*"],
    ["[one\rtwo]", "bold", "**[one**\r**two]**"],
  ])("%j + %s → %j", (before, kind, after) => {
    expect(toggle(before, kind)).toBe(after);
  });

  it("formats what it wraps, and toggling twice gives back the text", () => {
    for (const kind of ["bold", "italic", "underline"] as const) {
      const value = "Doors at 7pm, bring (cash) and ID.";
      const once = toggleFormat(value, 9, 12, kind);
      if (once.status !== "done") throw new Error(once.status);
      const after = applyTextEdit(value, once.edit);
      expect(hasFormatting(after), kind).toBe(true);
      expect(plainText(after)).toBe(value);
      const twice = toggleFormat(after, once.edit.selectionStart, once.edit.selectionEnd, kind);
      if (twice.status !== "done") throw new Error(twice.status);
      expect(applyTextEdit(after, twice.edit)).toBe(value);
    }
  });

  it("random text and selections: the words never change, and the kind is on (or off) exactly where expected", () => {
    const next = random(7);
    const kinds = ["bold", "italic", "underline"] as const;
    let done = 0;
    for (let n = 0; n < 4000; n++) {
      let text = "";
      const length = Math.floor(next() * 24);
      for (let i = 0; i < length; i++) text += PIECES[Math.floor(next() * PIECES.length)];
      const a = Math.floor(next() * (text.length + 1));
      // A caret a quarter of the time.
      const b = next() < 0.25 ? a : Math.floor(next() * (text.length + 1));
      const kind = kinds[n % 3];
      const was = visibleChars(text);
      // Worked out from the input alone, before toggling: which characters, and on or off.
      const expected = expectedSelection(text, a, b);
      const expectedOn = [...expected].some((i) => !/\s/.test(was[i].ch) && !was[i][kind]);

      const result = toggleFormat(text, a, b, kind);
      const context = JSON.stringify({ text, a, b, kind });
      if (expected.size === 0) {
        expect(result.status, context).toBe("no-word");
        continue;
      }
      expect(result.status, context).not.toBe("no-word");
      if (result.status !== "done") continue;
      done++;
      const { edit } = result;
      const after = applyTextEdit(text, edit);
      const where = `${context} → ${JSON.stringify(after)}`;
      expect(result.on, where).toBe(expectedOn);
      expect(plainText(after), where).toBe(plainText(text));

      // Visible characters before and after, index for index (the plain text is the same).
      const now = visibleChars(after);
      const nonSpace = (indices: Iterable<number>) => [...indices].filter((i) => !/\s/.test(now[i].ch)).sort((x, y) => x - y);
      const selectedAfter = now.flatMap((c, i) => (c.at >= edit.selectionStart && c.at < edit.selectionEnd ? [i] : []));
      expect(nonSpace(selectedAfter), where).toEqual(nonSpace(expected));
      for (let i = 0; i < now.length; i++) {
        if (/\s/.test(now[i].ch)) continue;
        expect(now[i][kind], `${where} at ${i}`).toBe(expected.has(i) ? expectedOn : was[i][kind]);
        for (const other of kinds) {
          if (other !== kind) expect(now[i][other], `${where} ${other} at ${i}`).toBe(was[i][other]);
        }
      }
    }
    // Most toggles do something.
    expect(done).toBeGreaterThan(1000);
  });
});
