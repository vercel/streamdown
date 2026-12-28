import { describe, expect, it } from "vitest";
import remend from "../src";

describe("link handling", () => {
  it("should preserve incomplete links with special marker", () => {
    expect(remend("Text with [incomplete link")).toBe(
      "Text with [incomplete link](streamdown:incomplete-link)"
    );
    expect(remend("Text [partial")).toBe(
      "Text [partial](streamdown:incomplete-link)"
    );
  });

  it("should keep complete links unchanged", () => {
    const text = "Text with [complete link](url)";
    expect(remend(text)).toBe(text);
  });

  it.each([
    '[Shortcuts](/help "Press [ to go back")',
    "![Keyboard](/keys.png 'Press [ to go back')",
    "[Search](/search?q=[)",
    "[bad](not valid [Help](a\\([)",
    "[bad](not valid [Help](<a([>)",
    '[bad](not valid [Help](u "Press ( [")',
    '[Help](/help "Press \\[ to go back")',
    '[Help](/help "Press [\nto go back")',
    '[![Keyboard](/keys.png "Press [")](/help)',
  ])("leaves brackets in a complete destination or title alone: %s", (text) => {
    expect(remend(text)).toBe(text);
    expect(remend(text, { linkMode: "text-only" })).toBe(text);
  });

  it("heals a later link without changing the image title", () => {
    const prefix = '![Keyboard](/keys.png "Press [") and ';
    expect(remend(`${prefix}[more`)).toBe(
      `${prefix}[more](streamdown:incomplete-link)`
    );
    expect(remend(`${prefix}[more`, { linkMode: "text-only" })).toBe(
      `${prefix}more`
    );
  });

  it("keeps looking for open brackets after an invalid destination", () => {
    expect(remend("[a](bad input [next (x)")).toBe(
      "[a](bad input [next (x)](streamdown:incomplete-link)"
    );
  });

  it("matches an unfinished outer link across a bracket in an image title", () => {
    const image = '![Keyboard](/keys.png "Press ]")';
    expect(remend(`[${image}](/hel`)).toBe(
      `[${image}](streamdown:incomplete-link)`
    );
    expect(remend(`[${image}](/hel`, { linkMode: "text-only" })).toBe(image);
  });

  it("should handle multiple complete links", () => {
    const text = "[link1](url1) and [link2](url2)";
    expect(remend(text)).toBe(text);
  });

  it("should handle nested brackets in incomplete links", () => {
    // Test case for nested brackets - this would have caught the bracketDepth bug
    expect(remend("[outer [nested] text](incomplete")).toBe(
      "[outer [nested] text](streamdown:incomplete-link)"
    );

    expect(remend("[link with [inner] content](http://incomplete")).toBe(
      "[link with [inner] content](streamdown:incomplete-link)"
    );

    expect(remend("Text [foo [bar] baz](")).toBe(
      "Text [foo [bar] baz](streamdown:incomplete-link)"
    );
  });

  it("should handle nested brackets in complete links", () => {
    const text = "[link with [brackets] inside](https://example.com)";
    expect(remend(text)).toBe(text);
  });

  it("should handle partial link at chunk boundary - #165", () => {
    expect(remend("Check out [this lin")).toBe(
      "Check out [this lin](streamdown:incomplete-link)"
    );
    // Links with partial URLs should now be completed with placeholder
    expect(remend("Visit [our site](https://exa")).toBe(
      "Visit [our site](streamdown:incomplete-link)"
    );
  });

  it("should handle nested brackets without matching closing bracket", () => {
    // Case where there's an opening bracket with nested structure but no proper closing
    expect(remend("Text [outer [inner")).toBe(
      "Text [outer [inner](streamdown:incomplete-link)"
    );
    expect(remend("[foo [bar [baz")).toBe(
      "[foo [bar [baz](streamdown:incomplete-link)"
    );

    // Test lines 82-83: link (not image) where findMatchingClosingBracket returns -1
    // This happens when there's a [ with ] in text but improper nesting
    expect(remend("Text [outer [inner]")).toBe(
      "Text [outer [inner]](streamdown:incomplete-link)"
    );
    expect(remend("[link [nested] text")).toBe(
      "[link [nested] text](streamdown:incomplete-link)"
    );
  });

  // Links can't contain links, so a bracket before a complete link is literal
  it.each<{ name: string; input: string; expected: string }>([
    {
      name: "outer bracket around a healed link",
      input: "[a[a",
      expected: "[a[a](streamdown:incomplete-link)",
    },
    {
      name: "outer bracket around a complete link",
      input: "[a [b](u) c",
      expected: "[a [b](u) c",
    },
    {
      name: "image around a complete link",
      input: "![a [b](u) c",
      expected: "![a [b](u) c](streamdown:incomplete-image)",
    },
    {
      name: "open bracket after a link inside a literal bracket",
      input: "[outer [inner](u) and [more",
      expected: "[outer [inner](u) and [more](streamdown:incomplete-link)",
    },
    {
      name: "bracket after an unclosed backtick",
      input: "[`[",
      expected: "[`[](streamdown:incomplete-link)",
    },
    {
      name: "code span that swallows a complete link",
      input: "[`[](u)",
      expected: "[`[](u)`](streamdown:incomplete-link)",
    },
    {
      name: "brackets inside a complete code span",
      input: "a[~~`[[`a",
      expected: "a[~~`[[`a](streamdown:incomplete-link)",
    },
    {
      name: "label closed after a code span holding a bracket",
      input: "[`[`]",
      expected: "[`[`]",
    },
    {
      name: "code span holding an open bracket before a link",
      input: "Split on `[` and see [the",
      expected: "Split on `[` and see [the](streamdown:incomplete-link)",
    },
  ])("heals once around nested links: $name", ({ input, expected }) => {
    expect(remend(input)).toBe(expected);
    expect(remend(expected)).toBe(expected);
  });
});

describe("link handling with linkMode: text-only", () => {
  const textOnlyOptions = { linkMode: "text-only" as const };

  it("should show plain text for incomplete links", () => {
    expect(remend("Text with [incomplete link", textOnlyOptions)).toBe(
      "Text with incomplete link"
    );
    expect(remend("Text [partial", textOnlyOptions)).toBe("Text partial");
  });

  it("should keep complete links unchanged", () => {
    const text = "Text with [complete link](url)";
    expect(remend(text, textOnlyOptions)).toBe(text);
  });

  it("should handle multiple complete links", () => {
    const text = "[link1](url1) and [link2](url2)";
    expect(remend(text, textOnlyOptions)).toBe(text);
  });

  it("should handle nested brackets in incomplete links", () => {
    expect(remend("[outer [nested] text](incomplete", textOnlyOptions)).toBe(
      "outer [nested] text"
    );

    expect(
      remend("[link with [inner] content](http://incomplete", textOnlyOptions)
    ).toBe("link with [inner] content");

    expect(remend("Text [foo [bar] baz](", textOnlyOptions)).toBe(
      "Text foo [bar] baz"
    );
  });

  it("should handle partial link at chunk boundary", () => {
    expect(remend("Check out [this lin", textOnlyOptions)).toBe(
      "Check out this lin"
    );
    expect(remend("Visit [our site](https://exa", textOnlyOptions)).toBe(
      "Visit our site"
    );
  });

  it("should handle nested brackets without matching closing bracket", () => {
    // Fixed-point healing resolves every unmatched bracket in one call
    expect(remend("Text [outer [inner", textOnlyOptions)).toBe(
      "Text outer inner"
    );
    expect(remend("[foo [bar [baz", textOnlyOptions)).toBe("foo bar baz");
    expect(remend("Text [outer [inner]", textOnlyOptions)).toBe(
      "Text outer [inner]"
    );
    expect(remend("[link [nested] text", textOnlyOptions)).toBe(
      "link [nested] text"
    );
  });

  it("should still use placeholder for incomplete images regardless of linkMode", () => {
    // Images use placeholder even in text-only mode (images can't show text-only)
    expect(remend("Text ![incomplete image", textOnlyOptions)).toBe(
      "Text ![incomplete image](streamdown:incomplete-image)"
    );
    expect(remend("Text ![alt](http://partial", textOnlyOptions)).toBe(
      "Text ![alt](streamdown:incomplete-image)"
    );
  });
});
