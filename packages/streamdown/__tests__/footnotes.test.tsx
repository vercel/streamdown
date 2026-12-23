import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseMarkdownIntoBlocks, Streamdown } from "../index";

describe("Footnotes", () => {
  it("should render footnote references and definitions correctly", () => {
    const markdown = `Here is a simple footnote[^1].

A footnote can also have multiple lines[^2].

[^1]: This is the first footnote.
[^2]: This is a multi-line footnote.
    It can have multiple paragraphs.`;

    const { container } = render(<Streamdown>{markdown}</Streamdown>);

    // Check that footnote reference superscripts exist
    const footnoteRefs = container.querySelectorAll(
      'sup[data-streamdown="superscript"]'
    );
    expect(footnoteRefs.length).toBeGreaterThanOrEqual(2);

    // Check that the footnote definition section exists
    const footnoteDef = container.querySelector("section[data-footnotes]");
    expect(footnoteDef).toBeTruthy();

    // Check that footnote list items exist
    const footnoteListItems = footnoteDef?.querySelectorAll("li");
    expect(footnoteListItems && footnoteListItems.length >= 2).toBe(true);

    // Check that footnote text is present
    expect(container.innerHTML).toContain("This is the first footnote");
    expect(container.innerHTML).toContain("This is a multi-line footnote");
  });

  it("should handle multiple footnote references", () => {
    const markdown = `First reference[^1], second reference[^2], and third[^3].

[^1]: First note.
[^2]: Second note.
[^3]: Third note.`;

    const { container } = render(<Streamdown>{markdown}</Streamdown>);

    // Check that all three footnote references exist
    const footnoteRefs = container.querySelectorAll(
      'sup[data-streamdown="superscript"]'
    );
    expect(footnoteRefs.length).toBeGreaterThanOrEqual(3);

    // Check that the footnote section exists
    const footnoteDef = container.querySelector("section[data-footnotes]");
    expect(footnoteDef).toBeTruthy();

    // Check that all three footnote definitions exist
    const footnoteListItems = footnoteDef?.querySelectorAll("li");
    expect(footnoteListItems && footnoteListItems.length >= 3).toBe(true);
  });

  it("should handle footnotes with alphanumeric labels", () => {
    const markdown = `Reference with label[^note1].

[^note1]: This is a labeled footnote.`;

    const { container } = render(<Streamdown>{markdown}</Streamdown>);

    // Check that the footnote reference exists
    const footnoteRef = container.querySelector(
      'sup[data-streamdown="superscript"]'
    );
    expect(footnoteRef).toBeTruthy();

    // Check that the footnote definition section exists
    const footnoteDef = container.querySelector("section[data-footnotes]");
    expect(footnoteDef).toBeTruthy();

    // Check that the footnote definition exists
    const footnoteListItems = footnoteDef?.querySelectorAll("li");
    expect(footnoteListItems && footnoteListItems.length >= 1).toBe(true);
    expect(container.innerHTML).toContain("This is a labeled footnote");
  });

  it("should render complex markdown with tables and footnotes", () => {
    const markdown = `# GitHub Flavored Markdown Features

GFM extends standard Markdown with powerful features[^1]. Here's a comprehensive demo:

## Tables

| Feature | Standard MD | GFM |
|---------|------------|-----|
| Tables | ❌ | ✅ |
| Task Lists | ❌ | ✅ |
| Strikethrough | ❌ | ✅ |

## Task Lists

- [x] Implement authentication
- [x] Add database models
- [ ] Write unit tests
- [ ] Deploy to production

## Strikethrough

~~Old approach~~ → New approach with AI models[^2]

[^1]: GitHub Flavored Markdown is a strict superset of CommonMark, maintained by GitHub.
[^2]: Modern AI models provide more intelligent and context-aware solutions.
`;

    const { container } = render(<Streamdown>{markdown}</Streamdown>);

    // Find the footnotes section
    const footnotesSection = container.querySelector("section[data-footnotes]");
    expect(footnotesSection).toBeTruthy();

    // Get all footnote list items
    const footnoteItems = container.querySelectorAll(
      'section[data-footnotes] li[data-streamdown="list-item"]'
    );

    // Check that both footnotes exist
    expect(footnoteItems.length).toBe(2);

    // Check that footnote text is present in the HTML
    const html = container.innerHTML;
    expect(html).toContain("GitHub Flavored Markdown is a strict superset");
    expect(html).toContain("Modern AI models provide more intelligent");
  });

  it("should filter out empty footnotes during streaming", () => {
    // Simulate streaming where footnote definition has no content yet
    const markdown = `Text with footnote[^1].

[^1]:`;

    const { container } = render(
      <Streamdown isAnimating={true}>{markdown}</Streamdown>
    );

    const footnotesSection = container.querySelector("section[data-footnotes]");

    if (footnotesSection) {
      // If section exists, it should have no visible footnotes
      const footnoteItems = footnotesSection.querySelectorAll(
        'li[data-streamdown="list-item"]'
      );
      expect(footnoteItems.length).toBe(0);
    }
  });

  it("should not double-prefix footnote ids with user-content-", () => {
    const markdown = `First[^1] and second[^note2].

[^1]: First footnote content.
[^note2]: Second footnote content.`;

    const { container } = render(<Streamdown>{markdown}</Streamdown>);

    // Footnote list item ids should be prefixed with `user-content-` exactly once
    // (not `user-content-user-content-fn-1`).
    expect(container.querySelector("#user-content-fn-1")).toBeTruthy();
    expect(container.querySelector("#user-content-fn-note2")).toBeTruthy();
    expect(
      container.querySelector("#user-content-user-content-fn-1")
    ).toBeNull();
    expect(
      container.querySelector("#user-content-user-content-fn-note2")
    ).toBeNull();

    // Footnote label heading id should also not be doubled.
    const labelIds = Array.from(container.querySelectorAll("[id]"))
      .map((el) => el.id)
      .filter((id) => id.includes("footnote-label"));
    expect(labelIds.length).toBeGreaterThan(0);
    for (const id of labelIds) {
      expect(id.startsWith("user-content-user-content-")).toBe(false);
    }
  });

  it("prefixes raw HTML ids so they cannot clobber window", () => {
    const markdown = '<div id="clobbered">raw</div>';
    const { container } = render(<Streamdown>{markdown}</Streamdown>);

    expect(container.querySelector("#user-content-clobbered")).toBeTruthy();
    expect(container.querySelector("#clobbered")).toBeNull();
    expect((globalThis as { clobbered?: unknown }).clobbered).toBeUndefined();
  });

  it("should show footnotes once content arrives", () => {
    // Simulate streaming where definition has partial content
    const markdown = `Text with footnote[^1].

[^1]: This is the content`;

    const { container } = render(
      <Streamdown isAnimating={true}>{markdown}</Streamdown>
    );

    const footnotesSection = container.querySelector("section[data-footnotes]");
    expect(footnotesSection).toBeTruthy();

    const footnoteItems = footnotesSection?.querySelectorAll(
      'li[data-streamdown="list-item"]'
    );
    expect(footnoteItems?.length).toBe(1);
    expect(container.innerHTML).toContain("This is the content");
  });
});

describe("Footnote detection (parseMarkdownIntoBlocks)", () => {
  it("should not treat regex negated character classes as footnotes", () => {
    // This markdown contains [^\s...] which looks like [^...] but is actually
    // a regex negated character class inside a code block
    const markdown = `# Regex Examples

Here are some useful regex patterns.

\`\`\`perl
# Match URLs
https?://[^\\s<>"{}|\\\\^\`\\[\\]]+

# Match IP addresses
\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}
\`\`\`

More text after the code block.
`;

    const blocks = parseMarkdownIntoBlocks(markdown);

    // Should NOT return 1 block (the whole document treated as having footnotes)
    // Should return multiple blocks since there are no actual footnotes
    expect(blocks.length).toBeGreaterThan(1);
  });

  it("should not match [^>] or similar short patterns as footnotes", () => {
    const markdown = `# Parser Code

Some explanation.

\`\`\`js
const regex = /[^>]+/;
const other = /[^)]/;
const brackets = /[^{]/;
\`\`\`

End of document.
`;

    const blocks = parseMarkdownIntoBlocks(markdown);
    expect(blocks.length).toBeGreaterThan(1);
  });

  it("should still detect real footnotes with numeric identifiers", () => {
    const markdown = `Here is a footnote[^1].

[^1]: This is the footnote content.
`;

    const blocks = parseMarkdownIntoBlocks(markdown);
    // Real footnotes should trigger single-block behavior
    expect(blocks.length).toBe(1);
  });

  it("should still detect real footnotes with alphanumeric identifiers", () => {
    const markdown = `Here is a footnote[^note1].

[^note1]: This is the footnote content.
`;

    const blocks = parseMarkdownIntoBlocks(markdown);
    expect(blocks.length).toBe(1);
  });

  it("should still detect real footnotes with hyphenated identifiers", () => {
    const markdown = `Here is a footnote[^my-note].

[^my-note]: This is the footnote content.
`;

    const blocks = parseMarkdownIntoBlocks(markdown);
    expect(blocks.length).toBe(1);
  });

  it("should still detect real footnotes with underscored identifiers", () => {
    const markdown = `Here is a footnote[^my_note].

[^my_note]: This is the footnote content.
`;

    const blocks = parseMarkdownIntoBlocks(markdown);
    expect(blocks.length).toBe(1);
  });

  it("should handle markdown with tables containing inline code with special chars", () => {
    // Tables with inline code containing regex-like patterns
    const markdown = `# Reference

| Pattern | Description |
|---------|-------------|
| \`[^\\s]\` | Non-whitespace |
| \`[^>]\` | Not greater than |

Some text after.
`;

    const blocks = parseMarkdownIntoBlocks(markdown);
    // No real footnotes, should parse into multiple blocks
    expect(blocks.length).toBeGreaterThan(1);
  });

  it("should not treat footnote syntax inside inline code spans as footnotes", () => {
    const cases = [
      "# Guide\n\nUse `[^1]` and `[^note]` for references.\n\nMore text.\n",
      "# Guide\n\nDefine with `[^1]: note text` in GFM.\n\nMore text.\n",
      "# Regex\n\nMatch non-letters with `/[^a-z]/` or `` `[^0-9]` ``.\n\nMore text.\n",
      "# Multi-tick\n\nInline ```[^1]``` and `` `[^foo]: bar` ``.\n\nMore text.\n",
      "# Multiline\n\nSpan `first line\n[^1]\nthird line` ends here.\n\nMore text.\n",
      "# Escapes\n\nDouble backslash \\\\`[^1]` and escaped first \\``[^note]`.\n\nMore text.\n",
      "# Unmatched\n\nUnmatched `` before `[^1]` stays code.\n\nMore text.\n",
      "# Table\n\n| Syntax | Meaning |\n| --- | --- |\n| `[^a-z]` | Regex |\n| `[^1]: x` | Def |\n\nAfter table.\n",
    ];

    for (const markdown of cases) {
      expect(parseMarkdownIntoBlocks(markdown).length).toBeGreaterThan(1);
    }
  });

  it("should not treat footnote syntax inside fenced or indented code blocks as footnotes", () => {
    const cases = [
      "# Backtick fence\n\n```js\nconst re = /[^a-z0-9_-]/g;\n// [^1]: example\n```\n\nAfter.\n",
      "# Tilde fence\n\n~~~markdown\nText[^1].\n\n[^1]: Footnote inside tilde fence.\n~~~\n\nAfter.\n",
      "# Nested fence\n\n````md\n```\n[^1]\n```\n````\n\nAfter.\n",
      '# Unclosed fence\n\nIntro.\n\n```js\nconst re = /[^a-z]/;\nconst ref = "[^1]";',
      "# Blockquote fence\n\n> ```\n> [^1]\n> [^1]: note\n> ```\n\nAfter.\n",
      "# List fence\n\n- item\n\n  ```\n  [^1]\n  ```\n\nAfter.\n",
      "# List inline fence\n\n- ```\n  [^1]\n  ```\n\nAfter.\n",
      "# Indented code\n\nIntro.\n\n    const re = /[^a-z]/;\n    [^1]: indented\n\nAfter.\n",
      "# Tab indented code\n\nIntro.\n\n\t[^1]\n\t[^1]: tabbed\n\nAfter.\n",
      "# Indented code in list\n\n- item\n\n      [^1]\n\nAfter.\n",
      "# Indented code after setext\n\nHeading\n===\n    [^1]\n\nAfter.\n",
    ];

    for (const markdown of cases) {
      expect(parseMarkdownIntoBlocks(markdown).length).toBeGreaterThan(1);
    }
  });

  it("should still detect real footnotes outside inline code and code blocks", () => {
    const cases = [
      "# Escaped ticks\n\nEscaped \\`[^1]\\` is prose.\n\n[^1]: Note.\n",
      "# Backslash in code\n\nSpan `foo\\`[^1] is outside.\n\n[^1]: Note.\n",
      "# Unmatched tick\n\nUse ` for code. See[^1].\n\n[^1]: Note.\n",
      "# Blank line breaks span\n\nOpen `span\n\n[^1]` is prose.\n\n[^1]: Note.\n",
      "# Adjacent code colon\n\nSee [^1]`:` here.\n\n[^1]: Note.\n",
      "# Lazy paragraph continuation\n\nParagraph\n    [^1]\n\n[^1]: Note.\n",
      "# List continuation paragraph\n\n- item\n\n    Second para[^1].\n\n[^1]: Note.\n",
      "# After blockquote fence\n\n> ```\n> [^a]\n\nReal[^1].\n\n[^1]: Note.\n",
      "# After list fence\n\n- ```\n  [^a]\nReal[^1].\n\n[^1]: Note.\n",
      "# Real footnote after code block\n\n```js\nconst re = /[^a-z]/;\n```\n\nReal[^1].\n\n[^1]: Note.\n",
      "# Quoted fence inside top-level code sample\n\n```markdown\n> ```\n```\n\nReal[^1].\n\n[^1]: Note.\n",
      "# Double-quoted fence inside single-quoted code sample\n\n> ```markdown\n> > ```\n> ```\n\nReal[^1].\n\n[^1]: Note.\n",
      "# Triple backticks inside HTML comment\n\n<!--\n```\n-->\n\nReal[^1].\n\n[^1]: Note.\n",
      "# Triple backticks inside pre HTML block\n\n<pre>\n```\n</pre>\n\nReal[^1].\n\n[^1]: Note.\n",
      "# Triple backticks inside div HTML block\n\n<div>\n```\n</div>\n\nReal[^1].\n\n[^1]: Note.\n",
      "# Triple backticks inside standalone span HTML block\n\n<span>\n```\n</span>\n\nReal[^1].\n\n[^1]: Note.\n",
      '# Triple backticks inside standalone custom HTML block\n\n<ai-thinking data-x=">">\n```\n</ai-thinking>\n\nReal[^1].\n\n[^1]: Note.\n',
      "# Inline span with footnote\n\n<span>Real[^1].</span>\n\n[^1]: Note.\n",
      "# HTML block in list item ended by dedent\n\n- <pre>\n  inside list\nReal[^1].\n\n[^1]: Note.\n",
      "# HTML comment in list item ended by dedent\n\n- <!--\n  comment in list\nReal[^1].\n\n[^1]: Note.\n",
    ];

    for (const markdown of cases) {
      expect(parseMarkdownIntoBlocks(markdown)).toEqual([markdown]);
    }
  });

  it("should render code containing [^...] without creating a footnotes section", () => {
    const markdown = [
      "# Regex Guide",
      "Use `[^a-z]` or `[^1]` in inline code.",
      "```js\nconst re = /[^a-z0-9_]/g;\n// [^1]: not a footnote\n```",
      "Final paragraph.",
    ].join("\n\n");

    const { container } = render(<Streamdown>{markdown}</Streamdown>);

    expect(container.querySelector("section[data-footnotes]")).toBeNull();
    expect(
      container.querySelector('sup[data-streamdown="superscript"]')
    ).toBeNull();
    expect(container.textContent).toContain("[^a-z]");
    expect(container.textContent).toContain("[^1]");
  });
});
