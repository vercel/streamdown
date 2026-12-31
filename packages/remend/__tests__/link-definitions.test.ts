import { fromMarkdown } from "mdast-util-from-markdown";
import { describe, expect, it } from "vitest";
import remend from "../src";

describe("single-line link reference definitions", () => {
  it("preserves the target of a reference in an earlier block", () => {
    const input = "Read [the guide][docs].\n\n[docs]: /api/_source";
    const output = remend(input);
    expect(fromMarkdown(output).children[1]).toMatchObject({
      identifier: "docs",
      type: "definition",
      url: "/api/_source",
    });
    expect(output).toBe(input);
  });

  it.each([
    '[1]: https://example.com/docs "Passing *args"',
    "[1]: <docs/part one> 'Press [ to return'",
    "[1]: /item_(v2) (See _notes)",
    '[1]: /examples "Use `print"',
    "   [1]: /_docs  ",
    "[1]: /docs\n[2]: /_more\n",
    "> [1]: /_docs",
    "- [1]: /_docs",
  ])("leaves the complete definition %j alone", (definition) => {
    const input = `[Source][1]\n\n${definition}`;
    expect(remend(input)).toBe(input);
  });

  it("starts a definition in a new block quote", () => {
    const input = "Read [docs]\n> [docs]: /api/_source";
    expect(remend(input)).toBe(input);
  });

  it("still repairs the following paragraph without a blank line", () => {
    const input = '[1]: /docs "Press [ to return"\n*next';
    expect(remend(input)).toBe(`${input}*`);
  });

  it.each([
    "[^1]: *note",
    "| A |\n| - |\n[docs]: *more",
    "| prose\n[docs]: *more",
    "Paragraph\n[docs]: *more",
    "[docs]: /url *more",
    "[docs]: /part(*more",
    "[ ]: *more",
    "Paragraph\n2. [docs]: *more",
    "[docs]: /url\\ *more",
  ])("still repairs prose in %j", (input) => {
    expect(remend(input)).toBe(`${input}*`);
  });
});
