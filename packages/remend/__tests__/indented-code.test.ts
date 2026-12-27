import { describe, expect, it } from "vitest";
import remend, { isWithinCodeBlock } from "../src";

describe("indented code blocks", () => {
  it.each([
    ["bold marker", "    int main(int argc, char **argv)"],
    ["italic marker", "    int *p;"],
    ["strikethrough marker", "    a ~~b"],
    ["backtick", "    echo `date"],
    ["bracket", "    rows[0"],
    ["image marker", "    ![alt"],
    ["comparison", "    if a<b then"],
    ["single tilde", "    cp foo~1 bar"],
    ["double dollar", "    kill $$"],
    ["trailing backslash", "    make \\"],
    ["tab indent", "\tint *p;"],
    ["spaces before a tab", "  \tint *p;"],
  ])("should not heal a %s", (_, code) => {
    expect(remend(code)).toBe(code);
    expect(remend(`Run this:\n\n${code}`)).toBe(`Run this:\n\n${code}`);
  });

  it.each([
    ["a heading", "# Usage\n    f(**kwargs"],
    ["a thematic break", "---\n    f(**kwargs"],
    ["a spaced break of stars", "* * *\n\n    f(**kwargs"],
    ["a spaced break of dashes", "- - -\n\n    f(**kwargs"],
    ["a quoted break", "> * * *\n    f(**kwargs"],
    ["a quoted heading", "> # Usage\n    f(**kwargs"],
    ["a list that a spaced break has ended", "- a\n\n* * *\n\n    f(**kwargs"],
    ["a fence", "```\ncode\n```\n    f(**kwargs"],
    ["a list that prose has ended", "- item\n\nprose\n\n    f(**kwargs"],
    ["a list that a fence has ended", "- a\n\n```\nb\n```\n\n    f(**kwargs"],
    ["a quote", "> quote\n\n    f(**kwargs"],
  ])("should recognize code after %s", (_, text) => {
    expect(remend(text)).toBe(text);
  });

  it("should continue a block over blank lines", () => {
    const text = "    def f(**kwargs):\n\n        rows[0";
    expect(remend(text)).toBe(text);
  });

  it("should not add a zero-width space under a code line", () => {
    expect(remend("    total\n    --")).toBe("    total\n    --");
  });

  it("should keep healing the prose after the block", () => {
    expect(remend("    f(**kwargs\n\nSome **bold")).toBe(
      "    f(**kwargs\n\nSome **bold**"
    );
  });

  it("should ignore markers in the block when pairing later ones", () => {
    expect(remend("    kill $$\n\n$$\nx^2")).toBe("    kill $$\n\n$$\nx^2\n$$");
  });

  it("should not close an earlier $ inside the block", () => {
    const text = "It costs $5:\n\n    echo $HOME";
    expect(remend(text, { inlineKatex: true })).toBe(text);
    expect(remend(`${text}\n    ls`, { inlineKatex: true })).toBe(
      `${text}\n    ls`
    );
  });

  it("should report the lines as code", () => {
    const text = "Run this:\n\n    ls\n\nDone";
    expect(isWithinCodeBlock(text, text.indexOf("ls"))).toBe(true);
    expect(isWithinCodeBlock(text, text.indexOf("Done"))).toBe(false);
  });
});

describe("indented text that is not code", () => {
  it.each([
    ["a bullet item", "- item\n\n    **bold"],
    ["an ordered item", "1. item\n\n    **bold"],
    ["an empty item", "-\n\n    **bold"],
    ["a nested item", "- item\n    - **bold"],
    ["an indented marker", "    - **bold"],
    ["an item after a lazy line", "- item\nlazy\n\n    **bold"],
    ["an item with a spaced break", "- a\n  * * *\n\n    **bold"],
    ["an item that starts with a break", "- * * *\n\n    **bold"],
    ["an item with a fence", "- ```\n  code\n  ```\n\n    **bold"],
    ["a quoted item", "> - item\n>\n>     **bold"],
    ["a footnote", "[^1]: note\n\n    **bold"],
    ["a paragraph", "text\n    **bold"],
    ["an HTML block", "<div>\n    **bold"],
    ["an HTML block with a heading", "<div>\n# title\n    **bold"],
    ["an indented tag", "<div>\n\n    <p>**bold"],
  ])("should heal emphasis in %s", (_, text) => {
    expect(remend(text)).toBe(`${text}**`);
  });

  it("should close display math around an indented line", () => {
    expect(remend("$$\na\n\n    b")).toBe("$$\na\n\n    b\n$$");
    expect(remend("$$\na\n\n    b$$")).toBe("$$\na\n\n    b$$");
  });
});
