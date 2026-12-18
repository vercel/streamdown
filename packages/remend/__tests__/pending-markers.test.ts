import { describe, expect, it } from "vitest";
import remend from "../src";
import { holdPendingInlineMarkers } from "../src/pending-inline-markers";

describe("pending inline markers", () => {
  it.each([
    "~~~\ncode\n~~~\n\nmy name is **",
    "~~~~\n~~~\n~~~~\n\nmy name is **",
    "~~~\n`literal\n~~~\n\nmy name is **",
    "> ~~~\n> code\n> ~~~\n\nmy name is **",
    "- ~~~\n  code\n  ~~~\n\nmy name is **",
    "literal ~~~ text\n\nmy name is **",
    "> ~~~\n> code\n\nmy name is **",
    "- ~~~\n  code\n\nmy name is **",
  ])("holds markers in prose after fences in %j", (text) => {
    expect(holdPendingInlineMarkers(text)).toBe(text.slice(0, -2));
  });

  it.each([
    "~~~\n**",
    "~~~~\n~~~\n**",
    "~~~\n~~~ not a closing fence\n**",
    "> ~~~\n> **",
    "```\n~~~\n**",
  ])("preserves markers inside the active fence in %j", (text) => {
    expect(holdPendingInlineMarkers(text)).toBe(text);
  });

  it.each([
    "[link](https://example.com/ **",
    "![image](https://example.com/ **",
    "[link](https://example.com/a(b) **",
    "[link](https://example.com/a\\) **",
  ])("preserves unfinished destinations without link repair in %j", (text) => {
    expect(holdPendingInlineMarkers(text)).toBe(text);
    expect(
      remend(text, { pendingInlineMarkers: true, links: false, images: false })
    ).toBe(remend(text, { links: false, images: false }));
  });

  it.each([
    "[link](https://example.com/a(b)) text **",
    "[literal\\](text **",
    "[link](https://example.com/\n\ntext **",
  ])("holds prose outside unfinished destinations in %j", (text) => {
    expect(holdPendingInlineMarkers(text)).toBe(text.slice(0, -2));
  });

  it.each([
    "*",
    "**",
    "_",
    "__",
    "~~",
  ])("holds %s only when opted in", (marker) => {
    const text = `my name is ${marker}`;
    expect(remend(text)).toBe(text);
    expect(remend(text, { pendingInlineMarkers: true })).toBe("my name is");
    expect(remend(text, { pendingInlineMarkers: false })).toBe(text);
  });

  it("completes bold when the first content token arrives", () => {
    expect(remend("my name is **A", { pendingInlineMarkers: true })).toBe(
      "my name is **A**"
    );
    expect(remend("my name is **Ada**", { pendingInlineMarkers: true })).toBe(
      "my name is **Ada**"
    );
  });

  it.each([
    "**Ada**",
    "text **\n",
    "snake_",
    "2*",
    "***",
    "\\**",
    "`literal **",
    "```\n**",
    "~~~\n**",
    "    **",
    "$$ x **",
    "[link](https://example.com/ **",
  ])("preserves non-pending syntax in %j", (text) => {
    expect(remend(text, { pendingInlineMarkers: true })).toBe(remend(text));
  });

  it.each([
    "- ",
    "- item\n - ",
    "- item\n- ",
    "+ ",
    "* ",
    "1. ",
    "2) ",
  ])("retains whitespace that makes %j a list marker", (text) => {
    expect(remend(text)).toBe(text);
    expect(remend(remend(text))).toBe(remend(text));
  });

  it.each([
    ["here is a list\n- ", "here is a list\n- \u200B"],
    ["- item\n  - ", "- item\n  - \u200B"],
    ["Paragraph\n\n- ", "Paragraph\n\n- "],
    ["> quote\n- ", "> quote\n- "],
  ])("breaks a setext underline only when %j would form one", (text, out) => {
    expect(remend(text)).toBe(out);
    expect(remend(remend(text))).toBe(out);
  });

  it.each([
    "It costs $5 and **",
    "It costs $5 and $6 **",
  ])("holds markers after a lone currency $ in %j", (text) => {
    expect(remend(text, { pendingInlineMarkers: true })).toBe(
      text.slice(0, -3)
    );
    expect(
      remend(text, { pendingInlineMarkers: true, inlineKatex: false })
    ).toBe(text.slice(0, -3));
  });

  it("preserves markers inside inline math only when inlineKatex is on", () => {
    const opts = { pendingInlineMarkers: true, inlineKatex: true };
    expect(remend("$x **", opts)).toBe(remend("$x **", { inlineKatex: true }));
    expect(remend("$x **", { pendingInlineMarkers: true })).toBe("$x");
    expect(remend("$$ x **", { pendingInlineMarkers: true })).toBe(
      remend("$$ x **")
    );
  });

  it.each([
    "* * *",
    "_ _ _",
    "text\n\n* * *",
    "text\n\n_ _ _",
  ])("keeps spaced horizontal rule %j intact", (text) => {
    expect(holdPendingInlineMarkers(text)).toBe(text);
    expect(remend(text, { pendingInlineMarkers: true })).toBe(remend(text));
  });

  it.each([
    ["**", { bold: false }],
    ["*", { italic: false }],
    ["_", { italic: false }],
    ["__", { italic: false }],
    ["~~", { strikethrough: false }],
  ])("leaves %s literal when its completion is disabled", (marker, flags) => {
    const text = `my name is ${marker}`;
    expect(remend(text, { pendingInlineMarkers: true, ...flags })).toBe(
      remend(text, flags)
    );
  });

  it("still holds other markers when one completion is disabled", () => {
    expect(
      remend("my name is *", { pendingInlineMarkers: true, bold: false })
    ).toBe("my name is");
    expect(
      remend("my name is **", { pendingInlineMarkers: true, italic: false })
    ).toBe("my name is");
  });

  it.each([
    "text ** ",
    "text * ",
    "text ~~ ",
    "a ** **",
    "a ** ** ",
  ])("heals %j idempotently", (text) => {
    const opts = { pendingInlineMarkers: true };
    const once = remend(text, opts);
    expect(remend(once, opts)).toBe(once);
  });

  it("keeps a marker followed by a space literal", () => {
    expect(remend("text ** ", { pendingInlineMarkers: true })).toBe("text ** ");
  });
});
