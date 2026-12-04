import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import { createMathPlugin, type MathPluginOptions, math } from "../index";

describe("math", () => {
  describe("plugin properties", () => {
    it("should have correct name and type", () => {
      expect(math.name).toBe("katex");
      expect(math.type).toBe("math");
    });

    it("should have remarkPlugin", () => {
      expect(math.remarkPlugin).toBeDefined();
      expect(Array.isArray(math.remarkPlugin)).toBe(true);
    });

    it("should have rehypePlugin", () => {
      expect(math.rehypePlugin).toBeDefined();
      expect(Array.isArray(math.rehypePlugin)).toBe(true);
    });

    it("should have getStyles method", () => {
      expect(typeof math.getStyles).toBe("function");
      expect(math.getStyles?.()).toBe("katex/dist/katex.min.css");
    });
  });
});

describe("createMathPlugin", () => {
  it("should create plugin with default options", () => {
    const plugin = createMathPlugin();
    expect(plugin.name).toBe("katex");
    expect(plugin.type).toBe("math");
    expect(plugin.remarkPlugin).toBeDefined();
    expect(plugin.rehypePlugin).toBeDefined();
  });

  it("should create plugin with singleDollarTextMath option", () => {
    const plugin = createMathPlugin({ singleDollarTextMath: true });
    expect(plugin.remarkPlugin).toBeDefined();
    expect(Array.isArray(plugin.remarkPlugin)).toBe(true);
    const [, options] = plugin.remarkPlugin as [
      unknown,
      { singleDollarTextMath: boolean },
    ];
    expect(options.singleDollarTextMath).toBe(true);
  });

  it("should create plugin with singleDollarTextMath false by default", () => {
    const plugin = createMathPlugin();
    const [, options] = plugin.remarkPlugin as [
      unknown,
      { singleDollarTextMath: boolean },
    ];
    expect(options.singleDollarTextMath).toBe(false);
  });

  it("should create plugin with custom errorColor", () => {
    const plugin = createMathPlugin({ errorColor: "#ff0000" });
    expect(plugin.rehypePlugin).toBeDefined();
    expect(Array.isArray(plugin.rehypePlugin)).toBe(true);
    const [, options] = plugin.rehypePlugin as [
      unknown,
      { errorColor: string },
    ];
    expect(options.errorColor).toBe("#ff0000");
  });

  it("should use default errorColor when not specified", () => {
    const plugin = createMathPlugin();
    const [, options] = plugin.rehypePlugin as [
      unknown,
      { errorColor: string },
    ];
    expect(options.errorColor).toBe("var(--color-muted-foreground)");
  });

  it("should create independent plugin instances", () => {
    const plugin1 = createMathPlugin({ singleDollarTextMath: true });
    const plugin2 = createMathPlugin({ singleDollarTextMath: false });

    const [, options1] = plugin1.remarkPlugin as [
      unknown,
      { singleDollarTextMath: boolean },
    ];
    const [, options2] = plugin2.remarkPlugin as [
      unknown,
      { singleDollarTextMath: boolean },
    ];

    expect(options1.singleDollarTextMath).toBe(true);
    expect(options2.singleDollarTextMath).toBe(false);
  });
});

function process(markdown: string, options: MathPluginOptions = {}) {
  const plugin = createMathPlugin(options);
  const file = unified()
    .use(remarkParse)
    .use([plugin.remarkPlugin])
    .use(remarkRehype)
    .use([plugin.rehypePlugin])
    .use(rehypeStringify)
    .processSync(markdown);

  return { file, html: String(file) };
}

describe("math pipeline", () => {
  it("renders inline math with double dollars", () => {
    const { html } = process("a $$x$$ b");
    expect(html).toContain('class="katex"');
  });

  it("renders block math", () => {
    const { html } = process("$$\nx^2\n$$");
    expect(html).toContain("katex-display");
  });

  it("renders single dollar text math when enabled", () => {
    const { html } = process("a $x$ b", { singleDollarTextMath: true });
    expect(html).toContain('class="katex"');
  });

  it("does not treat single dollars as math by default", () => {
    const { html } = process("a $x$ b");
    expect(html).not.toContain('class="katex"');
    expect(html).toContain("$x$");
  });

  it("renders invalid LaTeX with errorColor without throwing", () => {
    const { file, html } = process("$$\\notarealcommand$$", {
      errorColor: "#ff0000",
    });
    expect(html).toContain("#ff0000");
    expect(html).toContain("\\notarealcommand");
    expect(file.messages.length).toBeGreaterThan(0);
  });

  it("does not treat dollars inside inline code as math", () => {
    const { html } = process("`$$x$$`");
    expect(html).not.toContain('class="katex"');
    expect(html).toContain("$$x$$");
  });

  it("handles an unclosed math block without throwing", () => {
    expect(() => process("$$\nx^2")).not.toThrow();

    const { html } = process("$$\nx^2");
    expect(html).toContain("katex");
  });

  it("renders inline math inside a list item", () => {
    const { html } = process("- a $$x$$ b");
    expect(html).toContain("<li>");
    expect(html).toContain('class="katex"');
  });

  it("renders block math inside a blockquote", () => {
    const { html } = process("> $$\n> x^2\n> $$");
    expect(html).toContain("<blockquote>");
    expect(html).toContain("katex-display");
  });
});
