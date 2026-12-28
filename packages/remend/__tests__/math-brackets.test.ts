import { describe, expect, it } from "vitest";
import remend from "../src";

const MARKER = "streamdown:incomplete-link";
const textOnly = { linkMode: "text-only" } as const;

describe("brackets inside math are not links", () => {
  it("keeps a half-open interval in block math", () => {
    const text = "The value lies in\n\n$$\nx \\in [0, 1)\n$$";
    expect(remend(text)).toBe(text);
    expect(remend(text, textOnly)).toBe(text);
  });

  it("keeps a half-open interval in inline block math", () => {
    const text = "The value lies in $$x \\in [0, 1)$$";
    expect(remend(text)).toBe(text);
    expect(remend(text, textOnly)).toBe(text);
  });

  it("keeps a half-open interval in LaTeX paren math", () => {
    const text = "The value lies in \\(x \\in [0, 1)\\)";
    expect(remend(text)).toBe(text);
  });

  it("keeps a half-open interval in single-dollar math when inlineKatex is on", () => {
    for (const text of [String.raw`Range: $x \in [0,1)$`, "Range: $[0,1)$"]) {
      expect(remend(text, { inlineKatex: true })).toBe(text);
      expect(remend(text, { inlineKatex: true, ...textOnly })).toBe(text);
    }
    expect(remend("Range: $[0,1", { inlineKatex: true })).toBe("Range: $[0,1$");
  });

  it("still completes a link after a dollar amount when inlineKatex is off", () => {
    expect(remend("Costs $5 see [docs")).toBe(`Costs $5 see [docs](${MARKER})`);
  });

  it("never shows a link marker while a formula streams in", () => {
    const text =
      "Range:\n\n$$\nx \\in [0, 1) \\text{ and } \\mathbb{E}[X^2] = 1\n$$\n\nDone.";
    for (let i = 1; i <= text.length; i++) {
      expect(remend(text.slice(0, i))).not.toContain(MARKER);
    }
  });
});

describe("links around math heal as before", () => {
  it("leaves a complete link whose text holds a math bracket alone", () => {
    for (const text of [
      "Read [the range $$[0, 1)$$](https://example.com) now",
      "[$$x \\in [0,1)$$](http://a.com)",
    ]) {
      expect(remend(text)).toBe(text);
      expect(remend(text, textOnly)).toBe(text);
    }
  });

  it("completes a link whose text holds a math bracket", () => {
    expect(remend("[range $$[0,1)$$](http://exa")).toBe(
      `[range $$[0,1)$$](${MARKER})`
    );
    expect(remend("[range $$[0,1)$$ and more")).toBe(
      `[range $$[0,1)$$ and more](${MARKER})`
    );
  });

  it("completes a link that follows a formula", () => {
    expect(remend("$$x \\in [0, 1)$$ see [the docs")).toBe(
      `$$x \\in [0, 1)$$ see [the docs](${MARKER})`
    );
  });

  it("keeps the formula's bracket when text-only mode drops a later link's", () => {
    expect(remend("$$x \\in [0, 1)$$ see [the docs", textOnly)).toBe(
      "$$x \\in [0, 1)$$ see the docs"
    );
    expect(
      remend("Area $[0,1)$[the docs", { inlineKatex: true, ...textOnly })
    ).toBe("Area $[0,1)$the docs");
  });

  it("completes a link right after single-dollar math when inlineKatex is on", () => {
    const text = "Area $x$[the docs";
    expect(remend(text, { inlineKatex: true })).toBe(`${text}](${MARKER})`);
    expect(remend(text, { inlineKatex: true, ...textOnly })).toBe(
      "Area $x$the docs"
    );
  });

  it("completes links and images after a lone $$ or \\( in an earlier paragraph", () => {
    expect(
      remend("Type $$ to start a formula.\n\nSee [the docs](http://exa")
    ).toBe(`Type $$ to start a formula.\n\nSee [the docs](${MARKER})`);
    expect(remend("Type $$ to start a formula.\n\nSee [the docs")).toBe(
      `Type $$ to start a formula.\n\nSee [the docs](${MARKER})`
    );
    expect(remend("It costs $$ a lot.\n\n![logo")).toBe(
      "It costs $$ a lot.\n\n![logo](streamdown:incomplete-image)"
    );
    expect(remend("Sad face :\\( ok.\n\nSee [the docs")).toBe(
      `Sad face :\\( ok.\n\nSee [the docs](${MARKER})`
    );
  });

  it("completes a link whose text starts before a formula", () => {
    expect(remend("[area $$\\pi r^2$$](https://exa")).toBe(
      `[area $$\\pi r^2$$](${MARKER})`
    );
  });
});
