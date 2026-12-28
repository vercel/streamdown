import { describe, expect, it } from "vitest";
import remend from "../src";

describe("incomplete HTML tag stripping", () => {
  it("should strip incomplete opening tags at end", () => {
    expect(remend("Hello <div")).toBe("Hello");
    expect(remend("Hello <custom")).toBe("Hello");
    expect(remend("Hello <casecard")).toBe("Hello");
    expect(remend("Text <MyComponent")).toBe("Text");
  });

  it("should strip incomplete closing tags at end", () => {
    expect(remend("Hello </div")).toBe("Hello");
    expect(remend("Hello </custom")).toBe("Hello");
    expect(remend("<div>content</di")).toBe("<div>content");
  });

  it("should strip incomplete tags with partial attributes", () => {
    expect(remend('Hello <div class="foo')).toBe("Hello");
    expect(remend("Hello <div class=")).toBe("Hello");
    expect(remend('Hello <a href="https://example.com')).toBe("Hello");
    expect(remend("<custom data-id")).toBe("");
  });

  it("should keep complete tags unchanged", () => {
    expect(remend("Hello <div>")).toBe("Hello <div>");
    expect(remend("<div>content</div>")).toBe("<div>content</div>");
    expect(remend("<br/>")).toBe("<br/>");
    expect(remend("<img src='test'>")).toBe("<img src='test'>");
  });

  it("should not strip < followed by space or number", () => {
    expect(remend("3 < 5")).toBe("3 < 5");
    expect(remend("x < y")).toBe("x < y");
    expect(remend("if a <")).toBe("if a <");
    expect(remend("value <1")).toBe("value <1");
  });

  it("should not strip inside code blocks", () => {
    expect(remend("```\n<div\n```")).toBe("```\n<div\n```");
    expect(remend("```html\n<custom")).toBe("```html\n<custom");
  });

  it("should not strip inside inline code", () => {
    expect(remend("`<div`")).toBe("`<div`");
  });

  it("should handle tag at start of text", () => {
    expect(remend("<div")).toBe("");
    expect(remend("<custom")).toBe("");
    expect(remend("</div")).toBe("");
  });

  it("should strip only the incomplete tag, preserving prior content", () => {
    expect(remend("Some text here\n\n<casecard")).toBe("Some text here");
    expect(remend("# Heading\n\nParagraph <custom")).toBe(
      "# Heading\n\nParagraph"
    );
  });

  it("should handle complete tag followed by incomplete tag", () => {
    expect(remend("<div>Hello</div> <span")).toBe("<div>Hello</div>");
  });

  it("should not add trailing underscore for HTML attributes with underscores", () => {
    expect(remend('<a target="_blank" href="https://link.com">word</a>')).toBe(
      '<a target="_blank" href="https://link.com">word</a>'
    );
    expect(remend('<a target="_blank">link</a>')).toBe(
      '<a target="_blank">link</a>'
    );
    expect(remend('<iframe src="x" sandbox="allow_scripts">')).toBe(
      '<iframe src="x" sandbox="allow_scripts">'
    );
  });

  it("should not strip < inside block math", () => {
    const text = "Intro\n\n$$\nI = \\sum_{j<k} p_j\n$$\n\nTAIL";
    expect(remend(text)).toBe(text);
  });

  it("should not strip < inside inline dollar math", () => {
    const text = "inline $A_{j<k}$ more";
    expect(remend(text)).toBe(text);
  });

  it("should not strip < inside LaTeX delimiters", () => {
    const inline = "value \\(a<b\\) end";
    expect(remend(inline)).toBe(inline);

    const block = "value \\[a<b\\] end";
    expect(remend(block)).toBe(block);
  });

  it("should still strip incomplete tags outside math blocks", () => {
    expect(remend("$x<y$ then <div")).toBe("$x<y$ then");
    expect(remend("$$a<b$$ done <span")).toBe("$$a<b$$ done");
  });

  it("should not strip text after a < in an earlier block", () => {
    for (const text of [
      "Check that a<b holds.\n\nThen continue.",
      "- loop while i<n\n- then stop",
      "# When x<y\nBody text",
      "| a<b | c |\n| d | e |",
      "Name | Rule\n--- | ---\nA | a<b\nB | keep",
      "Hello <div\n\nNext paragraph",
    ]) {
      expect(remend(text)).toBe(text);
    }
  });

  it("should still strip an incomplete tag in the last block", () => {
    expect(remend("When a<b holds.\n\nText <span")).toBe(
      "When a<b holds.\n\nText"
    );
    expect(remend('Done.\n\nHello <div\n  class="foo')).toBe("Done.\n\nHello");
  });

  it("should strip a tag whose attribute value has lines that look like blocks", () => {
    expect(remend('See <chart\n  items="\n    - one\n    - two')).toBe("See");
    expect(remend(`See <chart x="a<b" y='c<d' items="\n- one\n- two`)).toBe(
      "See"
    );
    expect(remend('When a<b holds.\n\nSee <chart note="Total\n| net')).toBe(
      "When a<b holds.\n\nSee"
    );
  });

  it("should be disabled when htmlTags option is false", () => {
    expect(remend("Hello <div", { htmlTags: false })).toBe("Hello <div");
  });
});
