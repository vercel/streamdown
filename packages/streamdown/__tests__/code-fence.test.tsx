import { cjk } from "@streamdown/cjk";
import { math } from "@streamdown/math";
import { render } from "@testing-library/react";
import type { Root } from "mdast";
import type { ComponentProps } from "react";
import remarkParse from "remark-parse";
import { type Pluggable, type Processor, unified } from "unified";
import { describe, expect, it, vi } from "vitest";
import type { BlockProps, CustomRendererProps, ExtraProps } from "../index";
import { Block, defaultRemarkPlugins, Streamdown } from "../index";
import { parseStreamingCode, remarkCodeFence } from "../lib/remark/code-fence";

const processor = unified()
  .use(remarkParse)
  .use(Object.values(defaultRemarkPlugins));
const parse = (markdown: string) => processor.parse(markdown);

interface ParserData {
  fromMarkdownExtensions?: unknown[];
  micromarkExtensions?: unknown[];
}

const addExtension = (key: keyof ParserData, extension: unknown) =>
  function plugin(this: Processor) {
    const data = this.data() as ParserData;
    data[key] ??= [];
    data[key].push(extension);
  };

// Writes the number of lines that a parser plugin saw into the language.
const setLang = (tree: Root) => {
  for (const node of tree.children) {
    if (node.type === "code") {
      node.lang = `lines${node.value.split("\n").length}`;
    }
  }
};
const countLines = addExtension("fromMarkdownExtensions", {
  transforms: [setLang],
});
const wrapParser = function plugin(this: Processor) {
  const { parser } = this;
  this.parser = (document, file) => {
    const tree = parser?.(document, file) as Root;
    setLang(tree);
    return tree;
  };
};

const longCode = Array.from({ length: 200 }, (_, i) => `const a${i} = ${i};`);

const fences: Record<string, string> = {
  "an info string and meta": '```js title="a.js" startLine=10\na\nb\n```\n',
  "escapes in the info string": "```a\\*b &amp; c\none\ntwo\n```\n",
  "no info string": "```\none\ntwo\nthree\n```",
  tildes: "~~~ts `x` ~~~\none\n```\ntwo\n~~~\n",
  "a long fence": "````md\n```js\none\n```\n\n~~~\n````\n",
  "a longer closing fence": "```\none\ntwo\n`````  \n",
  "an indented closing fence": "```\none\ntwo\n   ```\n",
  "a closing fence that is indented too far": "```\none\n    ```\n\t```\ntwo\n",
  "a line that starts like a closing fence": "```\none\n```js\ntwo\n```\n",
  "text after the fence": "```\none\ntwo\n```\ntext\n\n```\nthree\n",
  "a no-break space after the fence": "```\none\ntwo\n```\n\u00a0",
  "blank lines": "```\n\n\none\n \n\ntwo\n\n\n```\n\n\n",
  "an empty body": "```js\n```\n",
  "a blank body": "```js\n\n\n```\n",
  "tabs and trailing spaces": "```\n\tone\t\n  \ttwo  \n```\t\n",
  "an indented fence": "  ```\n  one\n    two\n three\n  ```\n",
  "inline code on several lines": "```js` one\ntwo\nthree ```\nfour\n",
  "carriage returns": "```\r\none\r\ntwo\r\rthree\n```\r\n",
  "null characters": "```\none\0\ntwo\0\nthree\n```\n",
  "other line separators":
    "```\none\u2028```\u2028two\u0085\fthree\n\ufeff\n```\n",
  "markup and references": '```html\n<a id="x">&amp;</a>\n[a]: b\n<!--\n```\n',
};

const prefixes = (text: string) =>
  Array.from({ length: text.length + 1 }, (_, end) => text.slice(0, end));

describe("streaming code fences", () => {
  it.each(Object.entries(fences))("parses %s like a full parse", (_, text) => {
    for (const prefix of prefixes(text)) {
      expect(parseStreamingCode(prefix, parse)).toStrictEqual(parse(prefix));
    }
  });

  it("does not parse the finished lines", () => {
    const text = `\`\`\`js\n${longCode.join("\n")}\n\`\`\`\n`;
    const spy = vi.fn(parse);
    expect(parseStreamingCode(text, spy)).toStrictEqual(parse(text));
    expect(spy.mock.calls).toEqual([["```js\nx\n```\n"]]);
  });

  it("does not try the short parse on inline code", () => {
    const text = "```js``` works with\n<b>bold\ntext</b>";
    const spy = vi.fn(parse);
    parseStreamingCode(text, spy);
    expect(spy.mock.calls).toEqual([[text]]);
  });

  it.each(["`", "~"])("parses a very long fence of %s", (marker) => {
    const fence = marker.repeat(40_000);
    const text = `${fence}\none\ntwo\n${fence}\n`;
    expect(parseStreamingCode(text, parse)).toStrictEqual(parse(text));
  });

  it.each([
    "    ",
    "\t",
  ])("closes at any indentation without indented code", (indent) => {
    const plugin = addExtension("micromarkExtensions", {
      disable: { null: ["codeIndented"] },
    });
    const base = unified().use(remarkParse).use(plugin);
    const fast = unified().use(remarkParse).use(remarkCodeFence).use(plugin);
    for (const prefix of prefixes(
      `\`\`\`js\none\n${indent}\`\`\`\ntwo\nthree`
    )) {
      expect(fast.parse(prefix)).toStrictEqual(base.parse(prefix));
    }
  });

  it("parses in full when the fence closes before the last line", () => {
    const text = "```\none\n```\n\ntext";
    const spy = vi.fn(parse);
    parseStreamingCode(text, spy);
    expect(spy.mock.calls).toEqual([[text]]);
  });

  const construct = { tokenize: () => undefined };
  const handler = () => undefined;
  const syntaxes: [string, Pluggable[], boolean][] = [
    ["no plugins", [], true],
    ["the default plugins", Object.values(defaultRemarkPlugins), true],
    [
      "math and CJK",
      [
        ...cjk.remarkPluginsBefore,
        ...Object.values(defaultRemarkPlugins),
        ...cjk.remarkPluginsAfter,
        math.remarkPlugin,
      ],
      true,
    ],
    ["a transform on the finished tree", [() => () => undefined], true],
    ["a transform while parsing", [countLines], false],
    ["a preset", [{ plugins: [countLines] }], false],
    [
      "nested extensions",
      [addExtension("fromMarkdownExtensions", [[{ transforms: [handler] }]])],
      false,
    ],
    ...["codeFlowValue", "codeFenced", "lineEnding", "whitespace"].map(
      (name): [string, Pluggable[], boolean] => [
        `a handler for ${name}`,
        [addExtension("fromMarkdownExtensions", { exit: { [name]: handler } })],
        false,
      ]
    ),
    ...["document", "flow", "flowInitial"].map(
      (name): [string, Pluggable[], boolean] => [
        `${name} syntax on a tilde`,
        [addExtension("micromarkExtensions", { [name]: { 126: construct } })],
        false,
      ]
    ),
  ];

  it.each(syntaxes)("checks the syntax of %s", (_, plugins, isShort) => {
    // The first parse is enough to see which one was chosen.
    const parser = vi.fn((): Root => ({ type: "root", children: [] }));
    const custom = unified()
      .use(function plugin(this: Processor) {
        this.parser = parser;
      })
      .use(remarkCodeFence)
      .use(plugins);
    const text = "~~~\none\ntwo\n~~~";
    custom.parse(text);
    expect(parser.mock.calls[0]).toEqual([
      isShort ? "~~~\nx\n~~~" : text,
      expect.anything(),
    ]);
  });

  const Wrapper = (props: BlockProps) => (
    <Block
      {...props}
      remarkPlugins={[...(props.remarkPlugins ?? []), countLines]}
    />
  );
  it.each<[string, Partial<ComponentProps<typeof Streamdown>>]>([
    ["remarkPlugins", { remarkPlugins: [countLines] }],
    ["a wrapped parser", { remarkPlugins: [wrapParser] }],
    ["a custom BlockComponent", { BlockComponent: Wrapper }],
    [
      "the math slot",
      { plugins: { math: { ...math, remarkPlugin: countLines } } },
    ],
    [
      "the CJK slot",
      { plugins: { cjk: { ...cjk, remarkPluginsAfter: [countLines] } } },
    ],
  ])("shows every line to a parser plugin from %s", (_, props) => {
    const code = ({ className }: ComponentProps<"code"> & ExtraProps) => (
      <code className={className} />
    );
    const { container } = render(
      <Streamdown {...props} components={{ code }}>
        {"```js\na\nb\nc\n"}
      </Streamdown>
    );
    expect(container.querySelector("code")?.className).toBe("language-lines3");
  });

  // A parser plugin that does nothing still takes the full parse.
  const remarkPlugins = [
    ...Object.values(defaultRemarkPlugins),
    addExtension("fromMarkdownExtensions", { transforms: [handler] }),
  ];
  const CustomCode = ({
    node,
    children,
  }: ComponentProps<"code"> & ExtraProps) => (
    <code data-node={JSON.stringify(node)}>{children}</code>
  );
  const Chart = ({ code, isIncomplete, meta }: CustomRendererProps) => (
    <figure data-incomplete={isIncomplete} title={meta}>
      {code}
    </figure>
  );
  const setups: Record<string, Partial<ComponentProps<typeof Streamdown>>> = {
    "the default setup": {},
    "a custom code component": { components: { code: CustomCode } },
    "custom rehype plugins": {
      components: { code: CustomCode },
      rehypePlugins: [],
    },
    "a custom renderer": {
      plugins: { renderers: [{ component: Chart, language: "js" }] },
    },
    "the math and CJK plugins": { plugins: { cjk, math } },
    "filtered elements": {
      disallowedElements: ["code"],
      unwrapDisallowed: true,
    },
    animation: { animated: true },
  };

  it.each(Object.entries(setups))("renders the same with %s", (_, props) => {
    const text =
      'Some words\n\n```js noLineNumbers\n<a id="x">\n\n\\frac{1}{2}\n```\n\n```math\na\nb\n```\n';
    const view = (children: string, extra = {}) => (
      <Streamdown isAnimating {...props} {...extra}>
        {children}
      </Streamdown>
    );
    // Animation delays depend on the time of an update, so both share a clock.
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const fast = render(view(""));
    const full = render(view("", { remarkPlugins }));
    for (const prefix of prefixes(text)) {
      now += 16;
      fast.rerender(view(prefix));
      full.rerender(view(prefix, { remarkPlugins }));
      expect(fast.container.innerHTML).toBe(full.container.innerHTML);
    }
    clock.mockRestore();
  });
});
