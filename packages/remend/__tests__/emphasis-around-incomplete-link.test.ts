import fc from "fast-check";
import { fromMarkdown } from "mdast-util-from-markdown";
import { describe, expect, it } from "vitest";
import remend from "../src";

interface Node {
  children?: Node[];
  type: string;
}

const ENDS_WITH_LINK_PLACEHOLDER = /\]\(streamdown:incomplete-link\)$/;
const ENDS_WITH_PLACEHOLDER =
  /\]\(streamdown:incomplete-(?:link|image)\)[*_~]*$/;

const types = (node: Node): string[] => [
  node.type,
  ...(node.children ?? []).flatMap(types),
];

// Emphasis opened before an incomplete link wraps the link, so it has to be
// closed after the placeholder, or its markers render as literal text until
// the link's URL finishes streaming
describe("emphasis around an incomplete link", () => {
  it.each([
    ["**[link", "**[link](streamdown:incomplete-link)**"],
    ["**see [docs", "**see [docs](streamdown:incomplete-link)**"],
    [
      "**see [docs](https://example.com/pa",
      "**see [docs](streamdown:incomplete-link)**",
    ],
    ["*[link](https://exa", "*[link](streamdown:incomplete-link)*"],
    ["__[link](https://exa", "__[link](streamdown:incomplete-link)__"],
    ["~~[link](https://exa", "~~[link](streamdown:incomplete-link)~~"],
    ["***[link](https://exa", "***[link](streamdown:incomplete-link)***"],
    ["**![alt](https://exa", "**![alt](streamdown:incomplete-image)**"],
  ])("closes the emphasis around %j", (input, expected) => {
    expect(remend(input)).toBe(expected);
  });

  it("renders the link inside the emphasis", () => {
    const tree = fromMarkdown(remend("**see [docs](https://example.com/pa"));
    expect(types(tree)).toEqual([
      "root",
      "paragraph",
      "strong",
      "text",
      "link",
      "text",
    ]);
  });

  it.each([
    "[**bold link",
    "**done** and [link",
    "see [docs](https://exa",
    "**a** [b](https://exa",
  ])("leaves %j without extra closers", (input) => {
    expect(remend(input)).toMatch(ENDS_WITH_LINK_PLACEHOLDER);
  });

  it.each([
    ["**see [docs](https://exa", { bold: false }],
    ["__see [docs](https://exa", { italic: false }],
    ["*see [docs](https://exa", { italic: false }],
    ["***see [docs](https://exa", { boldItalic: false }],
    ["~~see [docs](https://exa", { strikethrough: false }],
  ])("leaves %j open when its option is off", (input, options) => {
    expect(remend(input, options as never)).toMatch(ENDS_WITH_LINK_PLACEHOLDER);
  });

  it.each([
    ["**see [docs](https://exa", "**see docs**"],
    ["**see [docs", "**see docs**"],
  ])("drops the markup around %j in text-only mode", (input, expected) => {
    expect(remend(input, { linkMode: "text-only" })).toBe(expected);
  });
});

// A closed formula is no obstacle to closing the emphasis around the link
describe("emphasis around a link whose text holds math", () => {
  it.each([
    [
      "**see [a $$b$$ c](https://exa",
      undefined,
      "**see [a $$b$$ c](streamdown:incomplete-link)**",
    ],
    [
      "**see [a $$ b $$ c](https://exa",
      undefined,
      "**see [a $$ b $$ c](streamdown:incomplete-link)**",
    ],
    [
      "**see [a $b$ c](https://exa",
      { inlineKatex: true },
      "**see [a $b$ c](streamdown:incomplete-link)**",
    ],
    // A lone dollar is currency unless inlineKatex asks for it
    [
      "**see [Save $50](https://exa",
      undefined,
      "**see [Save $50](streamdown:incomplete-link)**",
    ],
  ])("closes the emphasis around %j", (input, options, expected) => {
    expect(remend(input, options as never)).toBe(expected);
  });
});

// Appending closers after the placeholder means the healed text no longer ends
// with it, so the next heal runs the handlers after links as well. Closing
// emphasis the link text still hides makes one of them append its own closers
// after these, and every heal after that adds more. The heal leaves the
// emphasis open instead, until the construct the link text holds is complete.
describe("emphasis around an incomplete link heals to a fixed point", () => {
  it.each([
    // Math the link text leaves open, in both its default and inline forms
    ["**see [a $$ b](https://exa", undefined],
    ["**see [a $$ b", undefined],
    ["**see [\\( $$ \\)](https://exa", undefined],
    ["**see [Save $50](https://exa", { inlineKatex: true }],
    ["**see [a $ b](https://exa", { inlineKatex: true }],
    ["**see [a $ b $$ c $$ d](https://exa", { inlineKatex: true }],
    ["**see [a $ b](https://exa", { inlineKatex: true, katex: false }],
    // A code span left open, and escaped or nested brackets in the link text
    ["**see [`code](https://exa", undefined],
    ["**see [a `b](https://exa", undefined],
    ["**see [*docs\\](https://exa", undefined],
    ["**see \\[*docs](https://exa", undefined],
    ["**see [a \\[ *b](https://exa", undefined],
    ["**see [*[\\]](https://exa", undefined],
    // Options that leave the emphasis run either off or out of the text
    ["**see [docs](https://exa", { bold: false }],
    ["**see [docs](https://exa", { linkMode: "text-only" }],
    ["**see [a $ b](https://exa", { inlineKatex: true, linkMode: "text-only" }],
  ])("heals %j with %j to itself", (input, options) => {
    const healed = remend(input, options as never);
    expect(remend(healed, options as never)).toBe(healed);
  });

  it.each([
    // Open math swallows a closer, and the katex handlers append their own
    [
      "**see [a $$ b](https://exa",
      undefined,
      "**see [a $$ b](streamdown:incomplete-link)",
    ],
    ["**see [a $$ b", undefined, "**see [a $$ b](streamdown:incomplete-link)"],
    [
      "**see [\\( $$ \\)](https://exa",
      undefined,
      "**see [\\( $$ \\)](streamdown:incomplete-link)",
    ],
    [
      "**see [Save $50](https://exa",
      { inlineKatex: true },
      "**see [Save $50](streamdown:incomplete-link)",
    ],
    // The emphasis handler reads an escaped or nested bracket as prose
    [
      "**see [*docs\\](https://exa",
      undefined,
      "**see [*docs\\](streamdown:incomplete-link)",
    ],
    [
      "**see \\[*docs](https://exa",
      undefined,
      "**see \\[*docs](streamdown:incomplete-link)",
    ],
    [
      "**see [a \\[ *b](https://exa",
      undefined,
      "**see [a \\[ *b](streamdown:incomplete-link)",
    ],
    [
      "**see [*[\\]](https://exa",
      undefined,
      "**see [*[\\]](streamdown:incomplete-link)",
    ],
  ])("leaves %j open with %j", (input, options, expected) => {
    expect(remend(input, options as never)).toBe(expected);
  });

  it("settles every incomplete link's emphasis", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom(
            "a",
            " ",
            "*",
            "**",
            "_",
            "~~",
            "`",
            "$",
            "$$",
            "\\",
            "\\[",
            "[",
            "]",
            "(u)"
          ),
          { minLength: 1, maxLength: 8 }
        ),
        (parts) => {
          const healed = remend(`**see [${parts.join("")}`);
          // Only healed text that keeps the placeholder says anything about
          // emphasis around a link
          fc.pre(ENDS_WITH_PLACEHOLDER.test(healed));
          expect(remend(healed)).toBe(healed);
        }
      ),
      { numRuns: 300 }
    );
  });
});
