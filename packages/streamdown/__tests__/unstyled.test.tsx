import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Streamdown } from "../index";
import type { CodeHighlighterPlugin, DiagramPlugin } from "../lib/plugin-types";
import { createCn } from "../lib/utils";

// Markdown whose rendered elements carry no class of their own: no code
// fences (language-*), task lists or footnotes.
const markdown = `# Title

Some **bold**, *italic* and \`inline code\` with a [link](https://example.com).

> A quote

- one
- two

1. first

---

| a | b |
| - | - |
| 1 | 2 |

![alt](https://example.com/image.png)
`;

// Shiki-shaped dual-theme output: the light color is a direct property and
// the dark color a custom property.
const codePlugin: CodeHighlighterPlugin = {
  name: "shiki",
  type: "code-highlighter",
  getSupportedLanguages: () => ["ts"],
  getThemes: () => ["github-light", "github-dark"],
  supportsLanguage: () => true,
  highlight: ({ code }) => ({
    bg: "#ffffff",
    fg: "#24292e",
    rootStyle: "--shiki-dark:#e1e4e8;--shiki-dark-bg:#24292e",
    tokens: code.split("\n").map((line) => [
      {
        content: line,
        offset: 0,
        htmlStyle: {
          color: "#d73a49",
          "--shiki-dark": "#f97583",
          "background-color": "#ffeef0",
        },
      },
    ]),
  }),
};

const mermaidPlugin: DiagramPlugin = {
  name: "mermaid",
  type: "diagram",
  language: "mermaid",
  getMermaid: () => ({
    initialize: vi.fn(),
    render: vi.fn().mockResolvedValue({
      svg: '<svg width="10" height="10"><text>Chart</text></svg>',
    }),
  }),
};

describe("createCn with unstyled", () => {
  it("drops Streamdown's classes and keeps the className argument", () => {
    const cn = createCn(undefined, true);
    expect(cn("flex items-center", "custom")).toBe("custom");
    expect(cn(["flex", "p-4"], ["a", false])).toBe("a");
  });

  it("returns undefined when only Streamdown's classes are given", () => {
    const cn = createCn(undefined, true);
    expect(cn("flex items-center")).toBeUndefined();
    expect(cn("flex", "")).toBeUndefined();
  });

  it("does not merge the className argument", () => {
    const cn = createCn(undefined, true);
    expect(cn("p-4", "p-2 p-8")).toBe("p-2 p-8");
  });

  it("still applies the prefix to the className argument", () => {
    const cn = createCn("tw", true);
    expect(cn("flex", "custom")).toBe("tw:custom");
  });
});

describe("Streamdown unstyled", () => {
  it.each([
    "static",
    "streaming",
  ] as const)("renders no class attribute in %s mode", (mode) => {
    const { container } = render(
      <Streamdown mode={mode} unstyled>
        {markdown}
      </Streamdown>
    );

    expect(
      container.querySelector('[data-streamdown="heading-1"]')
    ).toBeTruthy();
    expect(container.querySelector('[data-streamdown="table"]')).toBeTruthy();
    expect(container.querySelector('[data-streamdown="image"]')).toBeTruthy();
    expect(container.querySelectorAll("[class]")).toHaveLength(0);
  });

  it.each([
    "static",
    "streaming",
  ] as const)("applies a changed unstyled prop in %s mode", (mode) => {
    const { container, rerender } = render(
      <Streamdown mode={mode}>{"# Title"}</Streamdown>
    );
    const heading = () =>
      container.querySelector('[data-streamdown="heading-1"]');
    expect(heading()?.hasAttribute("class")).toBe(true);

    rerender(
      <Streamdown mode={mode} unstyled>
        {"# Title"}
      </Streamdown>
    );
    expect(heading()?.hasAttribute("class")).toBe(false);

    rerender(<Streamdown mode={mode}>{"# Title"}</Streamdown>);
    expect(heading()?.hasAttribute("class")).toBe(true);
  });

  it("renders Streamdown's classes without the prop", () => {
    const { container } = render(
      <Streamdown mode="static">{markdown}</Streamdown>
    );

    expect(
      container.querySelector('[data-streamdown="heading-1"]')?.className
    ).toContain("font-semibold");
  });

  it("keeps the className prop on its own", () => {
    const { container } = render(
      <Streamdown className="prose p-4" mode="static" unstyled>
        {markdown}
      </Streamdown>
    );

    expect(container.firstElementChild?.getAttribute("class")).toBe(
      "prose p-4"
    );
  });

  it("keeps classes that come from the markdown", () => {
    const { container } = render(
      <Streamdown mode="static" unstyled>
        {"```ts\nconst a = 1;\n```\n\n- [x] done"}
      </Streamdown>
    );

    const body = container.querySelector('[data-streamdown="code-block-body"]');
    expect(body?.getAttribute("class")).toBe("language-ts");
    expect(container.querySelector("pre")?.getAttribute("class")).toBe(
      "language-ts"
    );
    expect(container.querySelector("li")?.getAttribute("class")).toBe(
      "task-list-item"
    );
  });

  it("prefixes the className prop when combined with prefix", () => {
    const { container } = render(
      <Streamdown className="custom" mode="static" prefix="tw" unstyled>
        {"# Title"}
      </Streamdown>
    );

    expect(container.firstElementChild?.getAttribute("class")).toBe(
      "tw:custom"
    );
    expect(
      container
        .querySelector('[data-streamdown="heading-1"]')
        ?.hasAttribute("class")
    ).toBe(false);
  });

  it("keeps highlighted code colors as inline styles", async () => {
    const { container } = render(
      <Streamdown mode="static" plugins={{ code: codePlugin }} unstyled>
        {"```ts\nconst a = 1;\n```"}
      </Streamdown>
    );

    await waitFor(() => {
      const token = container.querySelector<HTMLElement>("code > span > span");
      expect(token?.style.color).toBe("rgb(215, 58, 73)");
    });

    const token = container.querySelector<HTMLElement>("code > span > span");
    expect(token?.style.backgroundColor).toBe("rgb(255, 238, 240)");
    expect(token?.style.getPropertyValue("--shiki-dark")).toBe("#f97583");
    expect(token?.style.getPropertyValue("--sdm-c")).toBe("");
    expect(token?.hasAttribute("class")).toBe(false);

    const pre = container.querySelector<HTMLElement>("pre");
    expect(pre?.style.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(pre?.style.color).toBe("rgb(36, 41, 46)");
    expect(pre?.style.getPropertyValue("--shiki-dark-bg")).toBe("#24292e");
  });

  it("keeps highlighted code colors in custom properties without the prop", async () => {
    const { container } = render(
      <Streamdown mode="static" plugins={{ code: codePlugin }}>
        {"```ts\nconst a = 1;\n```"}
      </Streamdown>
    );

    await waitFor(() => {
      const token = container.querySelector<HTMLElement>("code > span > span");
      expect(token?.style.getPropertyValue("--sdm-c")).toBe("#d73a49");
    });

    const token = container.querySelector<HTMLElement>("code > span > span");
    expect(token?.style.color).toBe("");
    expect(token?.className).toContain("text-[var(--sdm-c,inherit)]");
  });

  it("keeps each code line on its own row", () => {
    const { container } = render(
      <Streamdown mode="static" unstyled>
        {"```ts\nconst a = 1;\n\nconsole.log(a);\n```"}
      </Streamdown>
    );

    const lines = container.querySelectorAll<HTMLElement>("code > span");
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(getComputedStyle(line).display).toBe("block");
    }
  });

  it("marks code blocks that show line numbers", () => {
    const { container, rerender } = render(
      <Streamdown mode="static" unstyled>
        {"```ts\nconst a = 1;\n```"}
      </Streamdown>
    );

    const selector = '[data-streamdown="code-block-body"]';
    expect(
      container.querySelector(selector)?.getAttribute("data-line-numbers")
    ).toBe("true");

    rerender(
      <Streamdown lineNumbers={false} mode="static" unstyled>
        {"```ts\nconst a = 1;\n```"}
      </Streamdown>
    );

    expect(
      container.querySelector(selector)?.hasAttribute("data-line-numbers")
    ).toBe(false);
  });

  it("scrolls code blocks and tables within their max height", () => {
    const { container } = render(
      <Streamdown mode="static" unstyled>
        {"```ts\nconst a = 1;\n```\n\n| a |\n| - |\n| 1 |"}
      </Streamdown>
    );

    const body = container.querySelector<HTMLElement>(
      '[data-streamdown="code-block-body"]'
    );
    expect(body?.style.maxHeight).toBe("400px");
    expect(body?.style.overflow).toBe("auto");

    const scroller = container.querySelector<HTMLElement>(
      '[data-streamdown="table"]'
    )?.parentElement;
    expect(scroller?.style.maxHeight).toBe("300px");
    expect(scroller?.style.overflow).toBe("auto");
  });

  it("clips the Mermaid pan and zoom viewport", async () => {
    const { container } = render(
      <Streamdown mode="static" plugins={{ mermaid: mermaidPlugin }} unstyled>
        {"```mermaid\ngraph TD; A-->B\n```"}
      </Streamdown>
    );

    await waitFor(() => {
      expect(container.querySelector("svg text")).toBeTruthy();
    });

    const viewport = container.querySelector<HTMLElement>(
      '[role="application"]'
    )?.parentElement;
    expect(viewport?.style.overflow).toBe("hidden");
  });

  it("keeps an image inline with the text around it", () => {
    const { container } = render(
      <Streamdown mode="static" unstyled>
        {"Before ![badge](https://example.com/badge.png) after"}
      </Streamdown>
    );

    const wrapper = container.querySelector(
      '[data-streamdown="image-wrapper"]'
    ) as HTMLElement;
    expect(wrapper.closest("p")).toBeTruthy();
    expect(getComputedStyle(wrapper).display).toBe("inline-block");
  });

  it("hides a failed image with the hidden attribute", () => {
    const { container } = render(
      <Streamdown mode="static" unstyled>
        {"![alt](https://example.com/missing.png)"}
      </Streamdown>
    );

    const img = container.querySelector("img") as HTMLImageElement;
    expect(img.hidden).toBe(false);

    act(() => {
      fireEvent.error(img);
    });

    expect(img.hidden).toBe(true);
    expect(
      container.querySelector('[data-streamdown="image-fallback"]')
    ).toBeTruthy();
  });

  it("keeps the copy announcement visually hidden without a class", async () => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    const { container } = render(
      <Streamdown mode="static" unstyled>
        {"```ts\nconst a = 1;\n```"}
      </Streamdown>
    );

    const button = container.querySelector(
      '[data-streamdown="code-block-copy-button"]'
    ) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });

    const output = container.querySelector("output") as HTMLElement;
    expect(output.hasAttribute("class")).toBe(false);
    expect(output.style.position).toBe("absolute");
    expect(output.style.clipPath).toBe("inset(50%)");
  });

  it("sets the caret custom property without the caret classes", () => {
    const { container } = render(
      <Streamdown caret="block" isAnimating unstyled>
        {"Streaming text"}
      </Streamdown>
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.hasAttribute("class")).toBe(false);
    expect(root.style.getPropertyValue("--streamdown-caret")).toBe('" ▋"');
  });
});
