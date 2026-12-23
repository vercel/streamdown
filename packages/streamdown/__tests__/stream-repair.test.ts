import remend, { type RemendOptions } from "remend";
import { describe, expect, it } from "vitest";
import {
  hasFootnoteDefinition,
  hasFootnoteReference,
  hasLinkDefinition,
  parseMarkdownIntoBlocks,
  scanFootnotes,
} from "../lib/parse-blocks";
import {
  advanceStableLength,
  repairStream,
  type StreamRepairState,
} from "../lib/stream-repair";

// The full-document patterns that the incremental checks replace.
const footnoteReferencePattern = /\[\^[\w-]{1,200}\](?!:)/;
const footnoteDefinitionPattern = /\[\^[\w-]{1,200}\]:/;
const linkDefinitionPattern = /^ {0,3}\[[^\]]+\]:/m;

// Streamed as Streamdown does: repair, split into blocks, advance. Every
// repaired prefix must equal remend over the whole prefix.
const documents = [
  "# Title\n\nFirst paragraph with **bold** and *italic*.\n\nSecond with a [link](https://example.com) and `code`.\n\nThird **unfinished",
  "Intro\n\n- one **a**\n- two [b](/b)\n\n  continued\n\n1. first\n2. second *em*\n\nAfter the list `x`\n",
  "| a | b |\n| --- | --- |\n| **x** | [y](/y) |\n| 3 | 4 |\n\nText after the table with ~~strike~~.\n",
  "Before\n\n```ts\nconst a = '**';\n\nconst b = `x`;\n```\n\nAfter the fence with **bold\n\nand more",
  "Math $x$ and\n\n$$\na = b\n\n= c\n$$\n\nThen `inline` and **strong**.\n",
  "> quote with *em*\n> more\n\nSetext\n===\n\npara\n---\n\nend [unfinished link",
  "Call foo(**kwargs) to forward.\n\nGlob src/**/test.js.\n\nThe next paragraph *streams* on.\n",
  "See [ref] here.\n\n[ref]: https://example.com\n\nFootnote[^1] text.\n\n[^1]: note\n",
  // A closer appended at the end must not make an earlier open block final.
  "Before\n\n$$\nx = 1\n\ny **2\n\nstill math\n$$\n\nafter *em*\n",
  "Text [a\n\nb](https://exa\n\nc **d\n\ne",
  // Remend counts math delimiters across the whole message.
  "$$\nx\n$$\n\nA\n\nB\n\nThen $$y$$ inline.\n",
  "a `$$` b\n\nc $$ d\n\nE\n\nF\n\ng $$ h $$ i\n",
  "A costs $5.\n\nB\n\nC costs $6.\n\nD goes on.\n",
  "Inline \\(a\n\nB\n\nC\n\nD **e\n",
  "```sh\n$ npm i\n```\n\nA\n\nB\n\nC $x$ and $$y\n",
];

const chunked = (text: string, seed: number): string[] => {
  const chunks: string[] = [];
  let state = seed;
  for (let index = 0; index < text.length; ) {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    const size = 1 + (state % 4);
    chunks.push(text.slice(index, index + size));
    index += size;
  }
  return chunks;
};

const prefixes = (document: string, seed: number): string[] => {
  let text = "";
  return chunked(document, seed).map((chunk) => {
    text += chunk;
    return text;
  });
};

// Returns each input whose tail repair differs from a full repair.
const stream = (inputs: string[], options?: RemendOptions) => {
  let state: StreamRepairState | null = null;
  const mismatches: string[] = [];
  for (const input of inputs) {
    state = repairStream(state, input, options);
    if (state.repaired !== remend(input, options)) {
      mismatches.push(input);
    }
    advanceStableLength(state, parseMarkdownIntoBlocks(state.repaired));
  }
  return { state, mismatches };
};

describe("tail-bounded stream repair", () => {
  it("matches a full repair at every prefix", () => {
    for (const options of [undefined, { inlineKatex: true }]) {
      for (const document of documents) {
        for (const seed of [1, 2, 3]) {
          expect(stream(prefixes(document, seed), options).mismatches).toEqual(
            []
          );
        }
      }
    }
  });

  it("matches a full repair on random math, code and emphasis", () => {
    const pieces = [
      "$",
      "$$",
      "\\(",
      "\\)",
      "\\[",
      "`",
      "```\n",
      "````\n",
      "~~~\n",
      "# ",
      "1. ",
      "> ",
      "**",
      "_",
      "[",
      "](",
      "word ",
      "word ",
      "word ",
      "word.\n\n",
      "word.\n\n",
      "\n",
    ];
    let state = 4242;
    for (const options of [undefined, { inlineKatex: true }]) {
      for (let run = 0; run < 200; run += 1) {
        let text = "";
        const inputs: string[] = [];
        for (let step = 0; step < 80; step += 1) {
          state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
          text += pieces[state % pieces.length];
          inputs.push(text);
        }
        expect(stream(inputs, options).mismatches).toEqual([]);
      }
    }
  });

  it.each<{ first: string; name: string; settles: boolean }>([
    { name: "math", first: "One $x$.", settles: false },
    { name: "math in fenced code", first: "```sh\n$ ls\n```", settles: true },
    { name: "an unpaired backtick", first: "Press ` to open.", settles: false },
    { name: "a backtick run mid-line", first: "# ````", settles: false },
    { name: "paired code spans", first: "Run `ls` or ``a``.", settles: true },
    {
      name: "a backtick in fenced code",
      first: "```sh\necho `\n```",
      settles: true,
    },
    {
      name: "math in a fence with a shorter closer",
      first: "````sh\n$ ls\n```",
      settles: false,
    },
    {
      name: "math in a fence with a longer closer",
      first: "```sh\n$ ls\n````",
      settles: true,
    },
  ])("settles a first block with $name: $settles", ({ first, settles }) => {
    const { state } = stream([
      `${first}\n\nTwo.\n\nThree.\n\nFour`,
      `${first}\n\nTwo.\n\nThree.\n\nFour and`,
    ]);
    expect((state?.stableLength ?? 0) > 0).toBe(settles);
  });

  it("repairs the whole message with custom handlers", () => {
    // Appends "!" when the message has an even number of blocks.
    const options: RemendOptions = {
      handlers: [
        {
          name: "parity",
          handle: (text) => (text.split("\n\n").length % 2 ? text : `${text}!`),
        },
      ],
    };
    const inputs = prefixes("One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.\n", 1);
    const { state, mismatches } = stream(inputs, options);
    expect(mismatches).toEqual([]);
    expect(state?.stableLength).toBe(0);
  });

  it("classifies a long inline code span without backtracking", () => {
    const ticks = "`".repeat(30_000);
    const input = `${ticks}code ${ticks}\n\nOne.\n\nTwo.\n\nThree.`;
    const start = performance.now();
    const { state, mismatches } = stream([input]);
    expect(performance.now() - start).toBeLessThan(100);
    expect(mismatches).toEqual([]);
    // Paired runs don't cross blocks, so the span doesn't hold the boundary.
    expect(state?.stableLength).toBeGreaterThan(0);
  });

  it("skips the settled prefix once later blocks exist", () => {
    const { state } = stream([
      "One.\n\nTwo.\n\nThree.\n\nFour",
      "One.\n\nTwo.\n\nThree.\n\nFour and",
    ]);
    expect(state?.stableLength).toBeGreaterThan(0);
  });

  it("repairs the whole input after a rewrite, CR input, or new options", () => {
    let { state } = stream(["One.\n\nTwo.\n\nThree.\n\nFour **x"]);
    state = repairStream(state, "Different **text", undefined);
    expect(state.stableLength).toBe(0);
    expect(state.repaired).toBe(remend("Different **text"));

    state = repairStream(state, "Different **text\r\nmore", undefined);
    expect(state.stableLength).toBe(0);

    const options = { links: false };
    state = repairStream(state, "Different **text\r\nmore [x", options);
    expect(state.repaired).toBe(remend("Different **text\r\nmore [x", options));
  });
});

describe("incremental footnote and link-definition checks", () => {
  // Parsing an unrelated document first resets each check's memo, so the
  // second call is a full check of that prefix.
  const fresh = (input: string): string[] => {
    parseMarkdownIntoBlocks("unrelated reset document\n");
    return parseMarkdownIntoBlocks(input);
  };

  it("matches a full check at every prefix", () => {
    const label = "x".repeat(200);
    const inputs = [
      "Intro paragraph.\n\nSee note [^1] here.\n\nMore text.\n",
      "Intro.\n\nText [^a]: is a definition.\n\nMore.\n",
      `Intro.\n\nLong [^${label}] label.\n\nMore [^${label}x] too long.\n`,
      "Intro [x](/u).\n\nThen\n[ref]: https://example.com\n\nafter\n",
      "a ] b\n\n[multi\nline]: /u\n\nend\n",
      "> [q]: /quoted\n\npara\n",
    ];
    for (const document of inputs) {
      for (const seed of [1, 2]) {
        let text = "";
        for (const chunk of chunked(document, seed)) {
          text += chunk;
          const expected = fresh(text);
          parseMarkdownIntoBlocks(text.slice(0, -chunk.length) || " ");
          expect(parseMarkdownIntoBlocks(text)).toEqual(expected);
        }
      }
    }
  });

  it("gives each check the same answer as its full regex", () => {
    const checks = [
      [hasFootnoteReference, footnoteReferencePattern],
      [hasFootnoteDefinition, footnoteDefinitionPattern],
      [hasLinkDefinition, linkDefinitionPattern],
    ] as const;
    const pieces = [
      "[",
      "]",
      "^",
      ":",
      "-",
      "a",
      " ",
      "\n",
      "\n\n",
      "[^n]",
      "]:",
      "[x]: /u",
    ];
    let state = 7717;
    for (let run = 0; run < 300; run += 1) {
      let text = "";
      for (let step = 0; step < 80; step += 1) {
        state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
        text += pieces[state % pieces.length];
        for (const [check, pattern] of checks) {
          expect(check(text)).toBe(pattern.test(text));
        }
      }
    }
  });

  it("matches a fresh code-aware footnote scan at every streamed prefix", () => {
    const freshScan = (input: string) => {
      scanFootnotes("unrelated reset document\n");
      const res = scanFootnotes(input);
      return {
        hasDefinition: res.hasDefinition,
        hasReference: res.hasReference,
      };
    };

    const docs = [
      "Use `[^1]` and `[^2]: def` here.\n\nNext paragraph.\n",
      "```js\nconst re = /[^a-z]/;\n// [^1]: def\n```\n\nAfter.\n",
      "~~~md\n[^1]\n[^1]: def\n~~~\n\nReal[^2].\n\n[^2]: real\n",
      "Intro\r\n\r\n```ts\r\nconst r = /[^a-z]/;\r\n```\r\n\r\nAfter\r\n",
      "Intro.\n\n    [^1]\n    [^1]: indented\n\nAfter.\n",
      "Open `[^1] closes on` same paragraph.\n\nNext.\n",
      "Escaped \\`[^1]\\` and \\\\`[^2]`.\n\nNext.\n",
    ];

    for (const doc of docs) {
      const steps = prefixes(doc, 1);
      scanFootnotes("unrelated reset document\n");
      const streamed = steps.map((step) => {
        const res = scanFootnotes(step);
        return {
          hasDefinition: res.hasDefinition,
          hasReference: res.hasReference,
        };
      });
      for (let i = 0; i < steps.length; i += 1) {
        expect(streamed[i]).toEqual(freshScan(steps[i]));
      }
    }
  });

  it("resumes from checkpoints instead of rescanning the whole reply on streaming chunks", () => {
    const sections = Array.from(
      { length: 80 },
      (_, i) =>
        `## Section ${i + 1}\n\nUse \`[^a-z]\` in paragraph ${i + 1} with **bold**.\n\n\`\`\`ts\nconst r${i} = /[^0-9_]/g;\n// [^${i}]: comment\n\`\`\`\n`
    ).join("\n");

    const steps: string[] = [];
    for (let i = 40; i < sections.length; i += 40) {
      steps.push(remend(sections.slice(0, i)));
    }
    steps.push(sections);

    scanFootnotes("unrelated reset document\n");
    let maxRescanTail = 0;
    let lastResumedFrom = 0;
    for (const step of steps) {
      const res = scanFootnotes(step);
      expect(res.hasReference).toBe(false);
      expect(res.hasDefinition).toBe(false);
      if (step.length > 500) {
        expect(res.resumedFrom).toBeGreaterThanOrEqual(lastResumedFrom);
        lastResumedFrom = res.resumedFrom;
        maxRescanTail = Math.max(maxRescanTail, step.length - res.resumedFrom);
      }
    }
    expect(maxRescanTail).toBeLessThan(400);
    expect(lastResumedFrom).toBeGreaterThan(sections.length - 400);
    expect(parseMarkdownIntoBlocks(sections).length).toBeGreaterThan(100);
  });

  it("stays linear on adversarial backtick runs, deep nesting, and single-newline streams", () => {
    const manyRuns = `[^a] ${Array.from({ length: 600 }, (_, k) => `${"`".repeat(k + 1)} `).join("")}`;
    const start = performance.now();
    const res = scanFootnotes(manyRuns);
    expect(res.hasReference).toBe(true);
    expect(res.hasDefinition).toBe(false);
    expect(performance.now() - start).toBeLessThan(100);

    const deepQuotes = `${"> ".repeat(5000)}[^1]`;
    expect(scanFootnotes(deepQuotes).hasReference).toBe(true);

    const deepLists = `${Array.from({ length: 2000 }, (_, i) => `${"  ".repeat(i)}- x`).join("\n")}\n[^1]`;
    const listStart = performance.now();
    expect(scanFootnotes(deepLists).hasReference).toBe(true);
    expect(performance.now() - listStart).toBeLessThan(100);

    const singleNlLines = [
      "Use `[^1]` on line 1.",
      ...Array.from(
        { length: 400 },
        (_, i) => `Line ${i} with plain text and no blank lines.`
      ),
    ].join("\n");
    scanFootnotes("unrelated reset document\n");
    const nlStart = performance.now();
    let maxTail = 0;
    for (let i = 50; i <= singleNlLines.length; i += 50) {
      const chunkRes = scanFootnotes(singleNlLines.slice(0, i));
      if (i > 200) {
        maxTail = Math.max(maxTail, i - chunkRes.resumedFrom);
      }
    }
    expect(maxTail).toBeLessThan(150);
    expect(performance.now() - nlStart).toBeLessThan(100);

    const unmatchedTickLines = `\`open\n${"plain line without blank lines\n".repeat(4000)}[^1]\n`;
    const unmatchedStart = performance.now();
    expect(scanFootnotes(unmatchedTickLines).hasReference).toBe(true);
    expect(performance.now() - unmatchedStart).toBeLessThan(100);

    const mixedLineEndings = `${"plain line\n".repeat(10_000)}\r[^1]`;
    const mixedStart = performance.now();
    expect(scanFootnotes(mixedLineEndings).hasReference).toBe(true);
    expect(performance.now() - mixedStart).toBeLessThan(100);

    // Streamed unmatched backtick across 600 lines stays incremental (no O(n^2) rescan).
    const streamedUnmatched = `Use \`[^1]\` and \`open\n${"plain streaming line without backticks or blank lines\n".repeat(600)}`;
    scanFootnotes("unrelated reset document\n");
    let maxUnmatchedTail = 0;
    for (let i = 54; i <= streamedUnmatched.length; i += 54) {
      const chunkRes = scanFootnotes(streamedUnmatched.slice(0, i));
      if (i > 400) {
        maxUnmatchedTail = Math.max(maxUnmatchedTail, i - chunkRes.resumedFrom);
      }
    }
    expect(maxUnmatchedTail).toBeLessThan(400);

    // Streamed long single line after an early newline stays bounded in no-bracket fast path.
    const longLineNoBracket = `a\n${"x".repeat(20_000)}`;
    scanFootnotes("unrelated reset document\n");
    let maxNoBracketTail = 0;
    for (let i = 100; i <= longLineNoBracket.length; i += 100) {
      const chunkRes = scanFootnotes(longLineNoBracket.slice(0, i));
      if (i > 400) {
        maxNoBracketTail = Math.max(maxNoBracketTail, i - chunkRes.resumedFrom);
      }
    }
    expect(maxNoBracketTail).toBeLessThan(300);

    // Streamed long single line inside an unclosed <pre> block checkpoints mid-line.
    const longPreLine = `Use \`[^1]\`.\n\n<pre>\n${"X".repeat(20_000)}`;
    scanFootnotes("unrelated reset document\n");
    let maxPreTail = 0;
    for (let i = 100; i <= longPreLine.length; i += 100) {
      const chunkRes = scanFootnotes(longPreLine.slice(0, i));
      if (i > 800) {
        maxPreTail = Math.max(maxPreTail, i - chunkRes.resumedFrom);
      }
    }
    expect(maxPreTail).toBeLessThan(800);
  });
});
