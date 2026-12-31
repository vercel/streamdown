import { fromMarkdown } from "mdast-util-from-markdown";
import { describe, expect, it } from "vitest";
import remend from "../src";

describe("setext heading handling", () => {
  it("should prevent partial list items from being interpreted as setext headings", () => {
    // The exact issue reported - single dash after text
    const text = "here is a list\n-";
    const result = remend(text);
    // Should add a zero-width space to break the setext heading pattern
    expect(result).toBe("here is a list\n-\u200B");
  });

  it("should handle double dash that could be setext heading", () => {
    const text = "Some text\n--";
    const result = remend(text);
    expect(result).toBe("Some text\n--\u200B");
  });

  it("should handle single equals that could be setext heading", () => {
    const text = "Some text\n=";
    const result = remend(text);
    expect(result).toBe("Some text\n=\u200B");
  });

  it("should handle double equals that could be setext heading", () => {
    const text = "Some text\n==";
    const result = remend(text);
    expect(result).toBe("Some text\n==\u200B");
  });

  it.each([
    "--  ",
    "=  ",
    "==\t",
    "  --\t",
  ])("keeps the preceding paragraph out of a heading while streaming %j", (underline) => {
    const text = `Steps:\n${underline}`;
    const healed = remend(text);
    expect(fromMarkdown(healed).children[0].type).toBe("paragraph");
    expect(healed).toBe(`${text}\u200B`);
    expect(remend(healed)).toBe(healed);
  });

  it.each([
    "    value\n    --  ",
    "    - code\n      --  ",
    "- outer\n\n      - code\n        --  ",
    "- step\n\n      code\n      --  ",
    "- step\n\nparagraph\n    --  ",
  ])("leaves deeply indented markers outside a heading alone: %j", (text) => {
    expect(remend(text)).toBe(text);
  });

  it.each([
    "100. Step\n     continued\n     --  ",
    "- outer\n    - inner\n      --",
    "- outer\n    - inner\n      continued\n      --  ",
    "- outer\n    - inner\n\n  next paragraph\n    ==\t",
    "- step\ncontinued\n    --",
    "- step\ncontinued\n\t==\t",
    "- step\n\n    next paragraph\n    --  ",
  ])("protects an underline in a multi-line list item: %j", (text) => {
    expect(remend(text)).toBe(`${text}\u200B`);
  });

  it("keeps trailing whitespace on complete underlines and literal text", () => {
    for (const line of ["---  ", "===\t", "--\u00a0", "= =  "]) {
      const text = `Steps:\n${line}`;
      expect(remend(text)).toBe(text);
    }
  });

  it("should NOT modify valid horizontal rules with three dashes", () => {
    const text = "Some text\n---";
    const result = remend(text);
    // Three dashes is a valid horizontal rule, don't modify
    expect(result).toBe("Some text\n---");
  });

  it("should NOT modify valid setext headings with three equals", () => {
    const text = "Heading\n===";
    const result = remend(text);
    // Three equals is a valid setext heading, don't modify
    expect(result).toBe("Heading\n===");
  });

  it("should NOT modify when there's no previous content", () => {
    // No previous line means it can't be a setext heading
    const text = "-";
    const result = remend(text);
    expect(result).toBe("-");
  });

  it("should NOT modify when previous line is empty", () => {
    const text = "\n-";
    const result = remend(text);
    expect(result).toBe("\n-");
  });

  it("should handle the streaming list scenario", () => {
    // Simulate streaming where list items come in one by one
    const scenarios = [
      { input: "here is a list\n-", expected: "here is a list\n-\u200B" },
      { input: "here is a list\n- ", expected: "here is a list\n- \u200B" }, // Keep list whitespace while preventing a setext heading
      {
        input: "here is a list\n- list item 1",
        expected: "here is a list\n- list item 1",
      },
    ];

    for (const { input, expected } of scenarios) {
      expect(remend(input)).toBe(expected);
    }
  });

  it("should handle multiple lines with potential setext heading at end", () => {
    const text = "Line 1\nLine 2\nLine 3\n-";
    const result = remend(text);
    expect(result).toBe("Line 1\nLine 2\nLine 3\n-\u200B");
  });

  it("should handle text with whitespace before dash", () => {
    const text = "Some text\n  -";
    const result = remend(text);
    // Even with leading whitespace, it could be interpreted as setext heading
    expect(result).toBe("Some text\n  -\u200B");
  });

  it("should NOT modify complete list items", () => {
    const text = "Some text\n- Item 1\n- Item 2";
    const result = remend(text);
    expect(result).toBe(text);
  });

  it("should NOT modify when last line has other characters", () => {
    const text = "Some text\n-x";
    const result = remend(text);
    // Not a setext heading pattern
    expect(result).toBe(text);
  });

  it("should handle four or more dashes (horizontal rule)", () => {
    const text = "Some text\n----";
    const result = remend(text);
    // Four dashes is a horizontal rule, don't modify
    expect(result).toBe(text);
  });

  it("should handle mixed whitespace and dashes", () => {
    const text = "Some text\n- ";
    const result = remend(text);
    // Keep the marker whitespace so the parser produces a list item, not literal text.
    expect(result).toBe("Some text\n- \u200B");
  });

  it("should handle the original issue example precisely", () => {
    // Original issue: "here is a list\n-" gets interpreted as heading
    const streaming1 = remend("here is a list");
    expect(streaming1).toBe("here is a list");

    const streaming2 = remend("here is a list\n");
    expect(streaming2).toBe("here is a list\n");

    const streaming3 = remend("here is a list\n-");
    // This should add a zero-width space to prevent setext heading
    expect(streaming3).toBe("here is a list\n-\u200B");

    const streaming4 = remend("here is a list\n- list item 1");
    expect(streaming4).toBe("here is a list\n- list item 1");
  });

  it("should handle setext heading with equals signs during streaming", () => {
    const streaming1 = remend("This is a title\n=");
    expect(streaming1).toBe("This is a title\n=\u200B");

    const streaming2 = remend("This is a title\n==");
    expect(streaming2).toBe("This is a title\n==\u200B");

    const streaming3 = remend("This is a title\n===");
    // Three equals is valid setext heading (H1), don't modify
    expect(streaming3).toBe("This is a title\n===");
  });

  it("should not interfere with other markdown syntax", () => {
    // Make sure we don't break other markdown features
    const text1 = "**bold text**\n-";
    expect(remend(text1)).toBe("**bold text**\n-\u200B");

    const text2 = "*italic text*\n-";
    expect(remend(text2)).toBe("*italic text*\n-\u200B");

    const text3 = "`code`\n-";
    expect(remend(text3)).toBe("`code`\n-\u200B");
  });

  it("should handle multiple potential setext headings in sequence", () => {
    // Only the last line matters for setext heading detection
    const text = "Text 1\n-\nText 2\n-";
    const result = remend(text);
    // Only the final "-" should be modified
    expect(result).toBe("Text 1\n-\nText 2\n-\u200B");
  });

  it("should NOT modify a dash that starts a new list item", () => {
    // A setext underline can't be a lazy continuation line, so after a list
    // item the dash starts a new (empty) item instead of a heading
    expect(remend("- a\n- b\n-")).toBe("- a\n- b\n-");
    expect(remend("1. a\n2. b\n-")).toBe("1. a\n2. b\n-");
    expect(remend("- a\n2. b\n-")).toBe("- a\n2. b\n-");
    expect(remend("text\n\n2. item\n-")).toBe("text\n\n2. item\n-");
    expect(remend("2. item\n-")).toBe("2. item\n-");
  });

  it("should protect numbered text that continues a paragraph", () => {
    // Only "1." can interrupt a paragraph, so "2. item" here is paragraph text
    expect(remend("text\n2. item\n-")).toBe("text\n2. item\n-\u200B");
    expect(remend("text\n2. item\n3. item\n-")).toBe(
      "text\n2. item\n3. item\n-\u200B"
    );
    expect(remend("text\n0. item\n-")).toBe("text\n0. item\n-\u200B");
    expect(remend("text\n01. item\n-")).toBe("text\n01. item\n-\u200B");
    expect(remend("text\n001. item\n-")).toBe("text\n001. item\n-\u200B");
    expect(remend("text\n01) item\n-")).toBe("text\n01) item\n-\u200B");
    expect(remend("01. item\n-")).toBe("01. item\n-");
  });

  it("should NOT modify a dash after a block quote", () => {
    expect(remend("> quote\n-")).toBe("> quote\n-");
  });

  it("should protect a dash or equals sign inside a block quote", () => {
    // Without it, the quoted line flashes as a heading until the list item
    // after the dash arrives
    expect(remend("> Steps:\n> -")).toBe("> Steps:\n> -\u200B");
    expect(remend("> Steps:\n>-")).toBe("> Steps:\n>-\u200B");
    expect(remend("> Title\n> =")).toBe("> Title\n> =\u200B");
    expect(remend("> > Nested:\n> > --")).toBe("> > Nested:\n> > --\u200B");
    expect(remend("- item\n  > quote\n  > -")).toBe(
      "- item\n  > quote\n  > -\u200B"
    );
  });

  it("should NOT modify a quoted dash that starts a list item", () => {
    expect(remend("> - a\n> -")).toBe("> - a\n> -");
    expect(remend("> 1. a\n> 2. b\n> -")).toBe("> 1. a\n> 2. b\n> -");
    // The quote starts the list, so a run that starts at 2 is still a list
    expect(remend("Intro\n\n> 2. item\n> -")).toBe("Intro\n\n> 2. item\n> -");
  });

  it("should NOT modify a dash inside an unclosed code fence", () => {
    // The lines are code, so a zero-width space would end up in the code
    expect(remend("```\n> Steps:\n> -")).toBe("```\n> Steps:\n> -");
    expect(remend("~~~md\n> Title\n> =")).toBe("~~~md\n> Title\n> =");
    expect(remend("```sql\nSELECT 1;\n--")).toBe("```sql\nSELECT 1;\n--");
    // A closed fence doesn't change anything after it
    expect(remend("```\ncode\n```\n> Steps:\n> -")).toBe(
      "```\ncode\n```\n> Steps:\n> -\u200B"
    );
  });

  it("should NOT modify a dash in another block quote", () => {
    // A different number of markers puts the dash in another container
    expect(remend("> quote\n> > -")).toBe("> quote\n> > -");
    expect(remend("> > quote\n> -")).toBe("> > quote\n> -");
    expect(remend("> quote\n> > =")).toBe("> quote\n> > =");
    expect(remend("> > quote\n> =")).toBe("> > quote\n> =");
  });

  it("should protect an underline after a lazy continuation line", () => {
    // The unquoted line continues the quoted paragraph, so the underline in
    // the quote still turns the whole paragraph into a heading
    expect(remend("> Steps:\ncontinued\n> -")).toBe(
      "> Steps:\ncontinued\n> -\u200B"
    );
    expect(remend("> Steps:\ncontinued\n> =")).toBe(
      "> Steps:\ncontinued\n> =\u200B"
    );
    expect(remend("> > Steps:\n> continued\n> > -")).toBe(
      "> > Steps:\n> continued\n> > -\u200B"
    );
    expect(remend("> > Steps:\n> continued\n> > =")).toBe(
      "> > Steps:\n> continued\n> > =\u200B"
    );
    expect(remend("> Steps:\nfoo\nbar\n> -")).toBe(
      "> Steps:\nfoo\nbar\n> -\u200B"
    );
    // Indented code can't interrupt a paragraph, so it is lazy text too
    expect(remend("> Steps:\n    code\n> -")).toBe(
      "> Steps:\n    code\n> -\u200B"
    );
    // Indented into the list item, the dash underlines the item's paragraph
    expect(remend("> - item\ncontinuation\n>   -")).toBe(
      "> - item\ncontinuation\n>   -\u200B"
    );
  });

  it("should NOT modify an underline when the quote was closed", () => {
    // A blank line ends the quote, so the dash starts a new one
    expect(remend("> Steps:\n\ncontinued\n> -")).toBe(
      "> Steps:\n\ncontinued\n> -"
    );
    expect(remend("> Steps:\n\ncontinued\n> =")).toBe(
      "> Steps:\n\ncontinued\n> ="
    );
    // Lines that start a block of their own aren't lazy continuation lines
    for (const line of [
      "# heading",
      "- item",
      "-",
      "1. item",
      "2. item",
      "---",
      "```\ncode\n```",
      "<div>",
    ]) {
      expect(remend(`> Steps:\n${line}\n> -`)).toBe(`> Steps:\n${line}\n> -`);
    }
    // Only an open paragraph can be continued lazily
    expect(remend("> # Title\ncontinued\n> -")).toBe(
      "> # Title\ncontinued\n> -"
    );
    expect(remend("> ---\ncontinued\n> -")).toBe("> ---\ncontinued\n> -");
    // The paragraph is in the inner quote, which the dash isn't part of
    expect(remend("> > Steps:\ncontinued\n> -")).toBe(
      "> > Steps:\ncontinued\n> -"
    );
  });

  it("should NOT modify an underline after a lazy list item line", () => {
    // The lazy line continues the list item, and the unindented dash starts
    // another item instead of underlining it
    expect(remend("> - item\ncontinuation\n> -")).toBe(
      "> - item\ncontinuation\n> -"
    );
    // An unindented equals sign is lazy text of the list item
    expect(remend("> - item\ncontinuation\n> =")).toBe(
      "> - item\ncontinuation\n> ="
    );
    expect(remend("> - item\n> =")).toBe("> - item\n> =");
    expect(remend("- item\n=")).toBe("- item\n=");
    expect(remend("> quote\n=")).toBe("> quote\n=");
    expect(remend("- a\n  =")).toBe("- a\n  =\u200B");
  });

  it("should NOT modify an underline inside a quoted code fence", () => {
    expect(remend("> ```\n> Steps:\n> -")).toBe("> ```\n> Steps:\n> -");
  });

  it("should still protect a dash indented into the list item", () => {
    // Indented to the item's content, the dash would underline "a"
    expect(remend("- a\n  -")).toBe("- a\n  -\u200B");
    // Tabs expand to column 4, which is inside the item
    expect(remend("- a\n\t-")).toBe("- a\n\t-\u200B");
    expect(remend("- a\n \t-")).toBe("- a\n \t-\u200B");
  });

  it("should protect an empty dash list item only where it underlines", () => {
    expect(remend("here is a list\n- ")).toBe("here is a list\n- \u200B");
    expect(remend("Some text\n- ")).toBe("Some text\n- \u200B");
    // Indented into the item, the dash would underline "item"
    expect(remend("- item\n  - ")).toBe("- item\n  - \u200B");
    expect(remend("> quote\n> - ")).toBe("> quote\n> - \u200B");
    // Sibling list items, blank lines and other containers can't be underlined
    expect(remend("- item\n - ")).toBe("- item\n - ");
    expect(remend("- item\n- ")).toBe("- item\n- ");
    expect(remend("Paragraph\n\n- ")).toBe("Paragraph\n\n- ");
    expect(remend("> quote\n- ")).toBe("> quote\n- ");
    expect(remend("```\ntext\n- ")).toBe("```\ntext\n- ");
  });
});
