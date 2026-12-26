import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Streamdown } from "../index";
import { parseMarkdownIntoBlocks } from "../lib/parse-blocks";

describe("Nested details elements", () => {
  describe("parseMarkdownIntoBlocks", () => {
    it("should keep nested same-tag HTML blocks as a single balanced block", () => {
      const markdown = `Text before

<details>
<summary>Outer</summary>

<details>
<summary>Inner</summary>

Inner content

</details>

Outer content after inner closes

</details>

Text after`;

      const blocks = parseMarkdownIntoBlocks(markdown);
      const detailsBlock = blocks.find((b) => b.includes("<details>"));

      const openCount = (detailsBlock?.match(/<details>/g) ?? []).length;
      const closeCount = (detailsBlock?.match(/<\/details>/g) ?? []).length;
      expect(openCount).toBe(2);
      expect(closeCount).toBe(2);
      expect(detailsBlock).toContain("Outer content after inner closes");
      expect(detailsBlock).not.toContain("Text after");
    });

    it("should handle triple-nested same-tag HTML blocks", () => {
      const markdown = `<details>
<summary>L1</summary>

<details>
<summary>L2</summary>

<details>
<summary>L3</summary>

Deep content

</details>

</details>

</details>`;

      const blocks = parseMarkdownIntoBlocks(markdown);
      const detailsBlock = blocks.find((b) => b.includes("<details>"));

      const openCount = (detailsBlock?.match(/<details>/g) ?? []).length;
      const closeCount = (detailsBlock?.match(/<\/details>/g) ?? []).length;
      expect(openCount).toBe(3);
      expect(closeCount).toBe(3);
    });
  });

  describe("HTML blocks with more than one tag", () => {
    const details = (label: string) =>
      `<details>\n<summary>${label}</summary>\n\n${label} text\n\n</details>`;

    it.each([
      ["a void element above it", `<br>\n${details("Only")}`],
      ["a closed element above it", `<div></div>\n${details("Only")}`],
      [
        "two tags of the same type opened together",
        `<details>\n<summary>Outer</summary>\n${details("Inner")}\n\nOuter text\n\n</details>`,
      ],
      [
        "another element opened right after it closes",
        `${details("First")}\n<div>\n\nDiv text\n\n</div>`,
      ],
      [
        "a closing tag inside a comment",
        "<details>\n<summary>Note</summary>\n\n<!-- </details> -->\n\nMore text\n\n</details>",
      ],
      [
        "a closing tag inside a code block",
        "<details>\n<summary>Code</summary>\n\n```html\n</details>\n```\n\nMore text\n\n</details>",
      ],
      [
        "a closing tag inside a code block in a list",
        "<details>\n<summary>Code</summary>\n\n- Item\n\n  ```html\n  </details>\n  ```\n\nMore text\n\n</details>",
      ],
      [
        "a closing tag inside inline code",
        "<details>\n<summary>Code</summary>\n\nEnd it with `</details>`.\n\nMore text\n\n</details>",
      ],
      [
        "a closing tag and a backtick inside inline code",
        "<details>\n<summary>Code</summary>\n\nType `` `</details>` ``.\n\nMore text\n\n</details>",
      ],
      [
        "an escaped closing tag",
        "<details>\n<summary>Code</summary>\n\nEnd it with \\</details>.\n\nMore text\n\n</details>",
      ],
      [
        "a self-closing tag inside a quoted attribute",
        '<details title="Using <br/> in Markdown">\n<summary>More</summary>\n\nInside text\n\n</details>',
      ],
      [
        "a closing tag inside a quoted attribute",
        "<div>\n\nA <b title='x > </div>'>bold</b> word\n\nMore text\n\n</div>",
      ],
    ])("should keep an HTML block together with %s", (_name, html) => {
      expect(parseMarkdownIntoBlocks(`${html}\n\nAfter`)).toEqual([
        `${html}\n\n`,
        "After",
      ]);
    });

    it.each([
      ["a backtick that opens no code", "<div>\n\nA ` b </div>"],
      ["an escaped backtick", "<div>\n\nA \\` b </div> `"],
      ["inline code", "<div>\n\nA `b` </div>"],
      ["an apostrophe in an attribute name", "<div don't>\n\nIt's </div>"],
      ["a quote inside an unquoted value", '<div title=a"b>\n\nA "b </div>'],
      ["a quoted value without an end", '<div title="a>\n\nText </div>'],
    ])("should still end the block at a closing tag after %s", (_name, html) => {
      expect(parseMarkdownIntoBlocks(`${html}\n\nAfter`)).toEqual([
        `${html}\n\n`,
        "After",
      ]);
    });

    it("should read many backtick runs of different lengths quickly", () => {
      const runs = Array.from({ length: 1500 }, (_, i) => "`".repeat(i + 1));
      const start = performance.now();
      parseMarkdownIntoBlocks(`<div>\n\n${runs.join("a")}`);
      expect(performance.now() - start).toBeLessThan(1000);
    });

    it("should still end the block at a closing tag with unclosed tags inside", () => {
      const html = "<ul>\n<li>One\n<li>Two\n\n</ul>";

      expect(parseMarkdownIntoBlocks(`${html}\n\nAfter`)).toEqual([
        `${html}\n\n`,
        "After",
      ]);
    });

    it("should render the content inside details below a line break", () => {
      const { container } = render(
        <Streamdown>{`<br>\n${details("Hidden")}\n\nAfter`}</Streamdown>
      );

      const element = container.querySelector("details");
      expect(element?.textContent).toContain("Hidden text");
      expect(element?.textContent).not.toContain("After");
    });
  });

  describe("rendered DOM structure", () => {
    it("should nest inner details inside outer details", () => {
      const markdown = `<details>
<summary>Outer</summary>

<details>
<summary>Inner</summary>

Inner content

</details>

Outer content

</details>`;

      const { container } = render(<Streamdown>{markdown}</Streamdown>);

      const outer = container.querySelector("details");
      expect(outer).toBeTruthy();
      expect(outer?.querySelector(":scope > summary")?.textContent).toBe(
        "Outer"
      );

      const inner = outer?.querySelector("details");
      expect(inner).toBeTruthy();
      expect(inner?.querySelector(":scope > summary")?.textContent).toBe(
        "Inner"
      );

      expect(outer?.textContent).toContain("Outer content");
      expect(outer?.textContent).toContain("Inner content");
    });

    it("should keep sibling content inside outer details after inner closes", () => {
      const markdown = `<details>
<summary>Outer</summary>

<details>
<summary>Inner</summary>

Inner content

</details>

### Heading after inner

| A | B |
|---|---|
| 1 | 2 |

</details>`;

      const { container } = render(<Streamdown>{markdown}</Streamdown>);

      const outer = container.querySelector("details");
      expect(outer).toBeTruthy();

      // Heading and table should be inside the outer details, not leaked out
      const heading = outer?.querySelector("h3");
      expect(heading?.textContent).toContain("Heading after inner");

      const table = outer?.querySelector("table");
      expect(table).toBeTruthy();
    });

    it("should produce only one top-level details for a fully nested structure", () => {
      const markdown = `Before

<details>
<summary>Top</summary>

<details>
<summary>Nested</summary>

Nested content

</details>

</details>

After`;

      const { container } = render(<Streamdown>{markdown}</Streamdown>);

      const allDetails = container.querySelectorAll("details");
      const topLevel = [...allDetails].filter(
        (d) => !d.parentElement?.closest("details")
      );
      expect(topLevel.length).toBe(1);
      expect(topLevel[0].querySelector(":scope > summary")?.textContent).toBe(
        "Top"
      );
    });
  });
});
