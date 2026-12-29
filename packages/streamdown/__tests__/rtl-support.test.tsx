import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Block, Streamdown } from "../index";
import { components } from "../lib/components";

describe("RTL (Right-to-Left) Support", () => {
  it("renders basic RTL text correctly", () => {
    const rtlContent = "مرحبا بك في Streamdown";
    const { container } = render(<Streamdown>{rtlContent}</Streamdown>);

    expect(container.textContent).toContain("مرحبا بك في Streamdown");
  });

  it("renders mixed RTL/LTR content in paragraphs", () => {
    const mixedContent = `
This is English text.

هذا نص عربي مع **تنسيق غامق** و *مائل*.

Mixed paragraph: Hello مرحبا World عالم.
    `;

    const { container } = render(<Streamdown>{mixedContent}</Streamdown>);
    expect(container.textContent).toContain("هذا نص عربي");
    expect(container.textContent).toContain("Hello مرحبا World عالم");
  });

  it("renders RTL content in lists", () => {
    const rtlList = `
- عنصر القائمة الأول
- עברית פריט רשימה
- Third item in English
- רابع عنصر بالعربية
    `;

    const { container } = render(<Streamdown>{rtlList}</Streamdown>);
    const listItems = container.querySelectorAll(
      '[data-streamdown="list-item"]'
    );
    expect(listItems.length).toBe(4);
    expect(container.textContent).toContain("עברית פריט רשימה");
  });

  it("renders RTL content in headings", () => {
    const rtlHeadings = `
# عنوان رئيسي بالعربية

## כותרת משנה בעברית

### Mixed Heading مختلط
    `;

    const { container } = render(<Streamdown>{rtlHeadings}</Streamdown>);
    const h1 = container.querySelector('[data-streamdown="heading-1"]');
    const h2 = container.querySelector('[data-streamdown="heading-2"]');
    const h3 = container.querySelector('[data-streamdown="heading-3"]');

    expect(h1?.textContent).toBe("عنوان رئيسي بالعربية");
    expect(h2?.textContent).toBe("כותרת משנה בעברית");
    expect(h3?.textContent).toBe("Mixed Heading مختلط");
  });

  it("renders RTL content in tables", () => {
    const rtlTable = `
| English | عربي | עברית |
|---------|------|-------|
| Hello | مرحبا | שלום |
| World | عالم | עולם |
    `;

    const { container } = render(<Streamdown>{rtlTable}</Streamdown>);
    const cells = container.querySelectorAll('[data-streamdown="table-cell"]');

    expect(cells[0]?.textContent).toBe("Hello");
    expect(cells[1]?.textContent).toBe("مرحبا");
    expect(cells[2]?.textContent).toBe("שלום");
  });

  it("renders RTL content in blockquotes", () => {
    const rtlQuote = `
> هذا اقتباس بالعربية مع **تنسيق**.
> 
> זה ציטוט בעברית.
    `;

    const { container } = render(<Streamdown>{rtlQuote}</Streamdown>);
    const blockquote = container.querySelector(
      '[data-streamdown="blockquote"]'
    );

    expect(blockquote?.textContent).toContain("هذا اقتباس بالعربية");
    expect(blockquote?.textContent).toContain("זה ציטוט בעברית");
  });

  it("renders inline code with RTL text", () => {
    const inlineRtl = "Use `مرحبا` for greeting in Arabic";

    const { container } = render(<Streamdown>{inlineRtl}</Streamdown>);
    const inlineCode = container.querySelector(
      '[data-streamdown="inline-code"]'
    );

    expect(inlineCode?.textContent).toBe("مرحبا");
  });

  it("renders links with RTL text", () => {
    const rtlLink = "[نص الرابط العربي](https://example.com)";

    const { container } = render(
      <Streamdown linkSafety={{ enabled: false }}>{rtlLink}</Streamdown>
    );
    const link = container.querySelector('[data-streamdown="link"]');

    expect(link?.textContent).toBe("نص الرابط العربي");
    expect(link?.getAttribute("href")).toBe("https://example.com/");
  });

  it('works with dir="rtl" CSS style', () => {
    const rtlContent = "هذا نص عربي كامل";

    const { container } = render(
      <div dir="rtl">
        <Streamdown>{rtlContent}</Streamdown>
      </div>
    );

    const wrapper = container.firstChild as HTMLElement;
    expect(wrapper.getAttribute("dir")).toBe("rtl");
    expect(container.textContent).toContain("هذا نص عربي كامل");
  });

  it("preserves bidirectional text ordering", () => {
    const bidiContent = "The price is 50 ريال for the العربية edition";

    const { container } = render(<Streamdown>{bidiContent}</Streamdown>);
    expect(container.textContent).toBe(
      "The price is 50 ريال for the العربية edition"
    );
  });

  describe("dir prop", () => {
    it('applies dir="rtl" to wrapper in static mode', () => {
      const { container } = render(
        <Streamdown dir="rtl" mode="static">
          Hello world
        </Streamdown>
      );
      const wrapper = container.querySelector("[dir]");
      expect(wrapper?.getAttribute("dir")).toBe("rtl");
    });

    it('applies dir="ltr" to wrapper in static mode', () => {
      const { container } = render(
        <Streamdown dir="ltr" mode="static">
          {"مرحبا بالعالم"}
        </Streamdown>
      );
      const wrapper = container.querySelector("[dir]");
      expect(wrapper?.getAttribute("dir")).toBe("ltr");
    });

    it("auto-detects RTL in static mode", () => {
      const { container } = render(
        <Streamdown dir="auto" mode="static">
          {"مرحبا بالعالم"}
        </Streamdown>
      );
      const wrapper = container.querySelector("[dir]");
      expect(wrapper?.getAttribute("dir")).toBe("rtl");
    });

    it("auto-detects LTR in static mode", () => {
      const { container } = render(
        <Streamdown dir="auto" mode="static">
          Hello world
        </Streamdown>
      );
      const wrapper = container.querySelector("[dir]");
      expect(wrapper?.getAttribute("dir")).toBe("ltr");
    });

    it("applies auto direction per semantic block in static mode", () => {
      const content =
        "# שלום עולם\n\nEnglish paragraph.\n\nReact یک کتابخانه جاوااسکریپت بسیار محبوب است.\n\n```js\nconsole.log('hello');\n```";
      const { container } = render(
        <Streamdown dir="auto" mode="static">
          {content}
        </Streamdown>
      );

      const heading = container.querySelector("h1");
      const paragraphs = container.querySelectorAll("p");
      const code = container.querySelector('[data-streamdown="code-block"]');

      expect(container.firstElementChild?.hasAttribute("dir")).toBe(false);
      expect(heading?.getAttribute("dir")).toBe("rtl");
      expect(paragraphs[0]?.getAttribute("dir")).toBe("ltr");
      expect(paragraphs[1]?.getAttribute("dir")).toBe("rtl");
      expect(code?.getAttribute("dir")).toBe("ltr");
    });

    it('applies per-block dir in streaming mode with dir="auto"', () => {
      const content = "مرحبا بالعالم\n\nHello world";
      const { container } = render(
        <Streamdown dir="auto" mode="streaming">
          {content}
        </Streamdown>
      );
      const dirElements = container.querySelectorAll("[dir]");
      expect(dirElements.length).toBeGreaterThanOrEqual(1);
    });

    it("ignores Arabic digits and vowel marks per block in static mode", () => {
      const { container } = render(
        <Streamdown dir="auto" mode="static">
          {"Call ٠٥٠١٢٣٤٥٦٧ today\n\nWord كِتَابٌ"}
        </Streamdown>
      );

      const paragraphs = container.querySelectorAll("p");

      expect(paragraphs[0]?.getAttribute("dir")).toBe("ltr");
      expect(paragraphs[1]?.getAttribute("dir")).toBe("ltr");
    });

    it("ignores Arabic digits and vowel marks in streaming mode", () => {
      const { container } = render(
        <Streamdown dir="auto" mode="streaming">
          {"Call ٠٥٠١٢٣٤٥٦٧ today\n\nWord كِتَابٌ"}
        </Streamdown>
      );

      const blocks = container.querySelectorAll("[dir]");

      expect(blocks).toHaveLength(2);
      expect(blocks[0]?.getAttribute("dir")).toBe("ltr");
      expect(blocks[1]?.getAttribute("dir")).toBe("ltr");
    });

    it("keeps table cells with only Arabic digits RTL in static mode", () => {
      const content = "| المنتج | السعر |\n| --- | --- |\n| كتاب | ٢٥ |";
      const { container } = render(
        <Streamdown dir="auto" mode="static">
          {content}
        </Streamdown>
      );

      const cells = container.querySelectorAll("td");

      expect(cells[1]?.textContent).toBe("٢٥");
      expect(cells[1]?.getAttribute("dir")).toBe("rtl");
    });

    it("puts dir on the root container without a wrapper in streaming mode", () => {
      const { container } = render(
        <Streamdown dir="rtl">
          {"مرحبا\n\nبالعالم\n\n- واحد\n- اثنان"}
        </Streamdown>
      );
      const root = container.firstElementChild as HTMLElement;
      const children = Array.from(root.children) as HTMLElement[];

      expect(root.getAttribute("dir")).toBe("rtl");
      expect(children.map((el) => el.tagName)).toEqual(["P", "P", "UL"]);
      for (const el of children) {
        expect(el.style.display).not.toBe("contents");
      }
    });

    it('keeps standalone images and tables as direct children of the root with dir="rtl" in streaming mode', () => {
      const content =
        "![صورة](https://example.com/pic.png)\n\n| English | عربي |\n| --- | --- |\n| Hello | مرحبا |";
      const { container } = render(
        <Streamdown dir="rtl">{content}</Streamdown>
      );
      const root = container.firstElementChild as HTMLElement;
      const imageWrapper = container.querySelector(
        '[data-streamdown="image-wrapper"]'
      );
      const tableWrapper = container.querySelector(
        '[data-streamdown="table-wrapper"]'
      );

      expect(root.getAttribute("dir")).toBe("rtl");
      expect(Array.from(root.children)).toEqual([imageWrapper, tableWrapper]);
    });

    it('applies dir to the table wrapper with dir="auto" in streaming mode', () => {
      const { container } = render(
        <Streamdown dir="auto">
          {"| المنتج | السعر |\n| --- | --- |\n| كتاب | ٢٥ |"}
        </Streamdown>
      );
      const wrapper = container.querySelector(
        '[data-streamdown="table-wrapper"]'
      );

      expect(wrapper?.getAttribute("dir")).toBe("rtl");
    });

    it('applies ltr to the table wrapper with dir="auto" in streaming mode', () => {
      const { container } = render(
        <Streamdown dir="auto">
          {"| Product | Price |\n| --- | --- |\n| Book | 25 |"}
        </Streamdown>
      );
      const wrapper = container.querySelector(
        '[data-streamdown="table-wrapper"]'
      );

      expect(wrapper?.getAttribute("dir")).toBe("ltr");
    });

    it('applies dir to standalone images with dir="auto" in streaming mode', () => {
      const { container } = render(
        <Streamdown dir="auto">
          {"![صورة](https://example.com/pic.png)"}
        </Streamdown>
      );
      const wrapper = container.querySelector(
        '[data-streamdown="image-wrapper"]'
      );

      expect(wrapper?.getAttribute("dir")).toBe("rtl");
    });

    it('applies ltr to standalone images with dir="auto" in streaming mode', () => {
      const { container } = render(
        <Streamdown dir="auto">
          {"![A photo](https://example.com/pic.png)"}
        </Streamdown>
      );
      const wrapper = container.querySelector(
        '[data-streamdown="image-wrapper"]'
      );

      expect(wrapper?.getAttribute("dir")).toBe("ltr");
    });

    it("applies dir to a standalone image when Block is used directly", () => {
      const { container } = render(
        <Block
          components={components}
          content={"![صورة](https://example.com/pic.png)"}
          dir="rtl"
          index={0}
          isIncomplete={false}
          shouldNormalizeHtmlIndentation={false}
          shouldParseIncompleteMarkdown={false}
        />
      );
      const wrapper = container.querySelector(
        '[data-streamdown="image-wrapper"]'
      );

      expect(wrapper?.getAttribute("dir")).toBe("rtl");
    });

    it('keeps mermaid blocks LTR inside a dir="rtl" streamdown', async () => {
      const mermaidPlugin = {
        name: "mermaid" as const,
        type: "diagram" as const,
        language: "mermaid",
        getMermaid: () => ({
          initialize: vi.fn(),
          render: vi.fn().mockResolvedValue({ svg: "<svg>Test</svg>" }),
        }),
      };

      const { container } = render(
        <Streamdown dir="rtl" plugins={{ mermaid: mermaidPlugin }}>
          {"```mermaid\ngraph TD\n    A[Start] --> B[End]\n```"}
        </Streamdown>
      );

      // Wait for the lazy mermaid component to resolve its Suspense boundary
      await waitFor(() => {
        expect(
          container.querySelector('[data-streamdown="mermaid-block"]')
        ).toBeTruthy();
      });

      const mermaidBlock = container.querySelector(
        '[data-streamdown="mermaid-block"]'
      );

      expect(mermaidBlock?.getAttribute("dir")).toBe("ltr");
    });

    it('keeps blocks as direct children of the root with dir="auto" in streaming mode', () => {
      const { container } = render(
        <Streamdown dir="auto">{"Hello\n\nمرحبا"}</Streamdown>
      );
      const root = container.firstElementChild as HTMLElement;
      const children = Array.from(root.children);

      expect(children.map((el) => el.tagName)).toEqual(["P", "P"]);
      expect(children.map((el) => el.getAttribute("dir"))).toEqual([
        "ltr",
        "rtl",
      ]);
    });

    it('keeps one direction while a mixed sentence streams with dir="auto"', () => {
      const tokens = [
        "ما",
        " از",
        " React",
        " و",
        " Type",
        "Script",
        " استفاده",
        " می‌کنیم",
      ];
      const view = (text: string) => (
        <Streamdown dir="auto" isAnimating>
          {text}
        </Streamdown>
      );
      const { container, rerender } = render(view(""));
      let text = "";

      const directions = tokens.map((token) => {
        text += token;
        rerender(view(text));
        return container.querySelector("[dir]")?.getAttribute("dir");
      });

      expect(directions).toEqual(tokens.map(() => "rtl"));
    });

    it('keeps dir="rtl" while an RTL sentence starting with inline HTML streams', () => {
      const tokens = [
        "<b>",
        "ما",
        " از",
        " React",
        " استفاده",
        " می‌کنیم",
        "</b>",
      ];
      const view = (text: string) => (
        <Streamdown dir="auto" isAnimating>
          {text}
        </Streamdown>
      );
      const { container, rerender } = render(view(""));
      let text = "";

      const directions = tokens.map((token) => {
        text += token;
        rerender(view(text));
        return container.querySelector("[dir]")?.getAttribute("dir");
      });

      // The opening tag alone has no letters; once the first RTL word arrives
      // the block locks to rtl and keeps it for the rest of the stream.
      expect(directions.slice(1)).toEqual(tokens.slice(1).map(() => "rtl"));
    });

    it.each([
      '<span title="before > many Latin attribute letters">مرحبا</span>',
      "<span title='a < b > many Latin attribute letters'>مرحبا</span>",
    ])("ignores quoted angle brackets in %s", (text) => {
      const view = (isAnimating: boolean) => (
        <Streamdown dir="auto" isAnimating={isAnimating}>
          {text}
        </Streamdown>
      );
      const { container, rerender } = render(view(true));
      const paragraph = () => container.querySelector("p");

      expect(paragraph()?.textContent).toBe("مرحبا");
      expect(paragraph()?.getAttribute("dir")).toBe("rtl");

      rerender(view(false));

      expect(paragraph()?.getAttribute("dir")).toBe("rtl");
    });

    it('counts letters once a block is finished with dir="auto"', () => {
      const sentence = "React و Vue دو کتابخانه‌ی محبوب هستند";
      const view = (isAnimating: boolean) => (
        <Streamdown dir="auto" isAnimating={isAnimating}>
          {`${sentence}\n\n${sentence}`}
        </Streamdown>
      );
      const { container, rerender } = render(view(true));
      const directions = () =>
        Array.from(container.querySelectorAll("p")).map((p) =>
          p.getAttribute("dir")
        );

      expect(directions()).toEqual(["rtl", "ltr"]);

      rerender(view(false));

      expect(directions()).toEqual(["rtl", "rtl"]);
    });

    it("does not add dir wrapper when dir is undefined", () => {
      const { container } = render(<Streamdown>Hello world</Streamdown>);
      const dirElements = container.querySelectorAll("[dir]");
      expect(dirElements.length).toBe(0);
    });
  });
});
