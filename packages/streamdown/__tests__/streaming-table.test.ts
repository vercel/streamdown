import { cjk } from "@streamdown/cjk";
import { math } from "@streamdown/math";
import { render } from "@testing-library/react";
import type { Root } from "hast";
import { createElement, type ReactNode } from "react";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { type Pluggable, unified } from "unified";
import { describe, expect, it } from "vitest";
import {
  defaultRehypePlugins,
  defaultUrlTransform,
  type ExtraProps,
  Streamdown,
  type UrlTransform,
} from "../index";
import { parseStreamingTable } from "../lib/streaming-table";

const { raw, ...coreRehypePlugins } = defaultRehypePlugins;

let parsed: string[] = [];
const createParse = (rehypePlugins: Record<string, Pluggable>) => {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(Object.values(rehypePlugins));
  return (markdown: string) => {
    parsed.push(markdown);
    return processor.runSync(processor.parse(markdown), markdown) as Root;
  };
};
const parse = createParse({ raw, ...coreRehypePlugins });
const parsers = {
  streamdown: parse,
  "streamdown/core": createParse(coreRehypePlugins),
  "no plugins": createParse({}),
};

const HEAD = "| Name | Notes |\n| :--- | ---: |\n";

const documents = {
  "inline Markdown": `${HEAD}| a | **bold** and \`code\` |\n| b | [link](https://a.co) https://b.co |\n| c | ~~x~~ |\n`,
  "escaped pipes and code pipes": `${HEAD}| a \\| b | \`x \\| y\` |\n| c | \\\\| d |\n| e | f |\n`,
  "missing and extra cells": `${HEAD}| a |\n| b | c | d | e |\n|\n| | |\n| f | g`,
  "delimiters left open in a row": `${HEAD}| **a | \`b |\n| c** | d\` |\n| [e | f](x) |\n| g | h |\n`,
  "indented and empty rows": `${HEAD}|a|b|\n|  |  |\n|---|---|\n| :- | -: |\n| c | d |\n`,
  "a block that ends the table": `${HEAD}| a | b |\n| c | d |\n# heading\n| e | f |\n| g | h |\n`,
  "a row without pipes": `${HEAD}| a | b |\nplain\n| c | d |\n| e | f |\n`,
  "HTML in a row": `${HEAD}| a | b |\n| <b>c | d |\n| e</b> | f |\n| g | h |\n`,
  "HTML that closes a cell": `${HEAD}| a | b |\n| c</td>d | e |\n| f | g |\n| h | i |\n`,
  "a delimiter row that does not match":
    "| a | b |\n|---|\n| c | d |\n| e | f |\n",
  "no delimiter row": "| a | b |\n| c | d |\n| e | f |\n| g | h |\n",
  "Windows line endings": `${HEAD}| a | b |\n| c | d |\n| e | f |\n`.replaceAll(
    "\n",
    "\r\n"
  ),
  unicode: `${HEAD}| 日本語 | 👩‍👩‍👧 |\n| é | ü |\n| x | y |\n`,
};

describe("parseStreamingTable", () => {
  it.each(
    Object.entries(documents)
  )("matches a full parse at every step: %s", (_name, text) => {
    for (const [entry, parseEntry] of Object.entries(parsers)) {
      const key = {};
      for (let end = 1; end <= text.length; end += 1) {
        const partial = text.slice(0, end);
        expect(parseStreamingTable(partial, key, parseEntry), entry).toEqual(
          parseEntry(partial)
        );
      }
    }
  });

  it("parses a finished row once", () => {
    const rows = Array.from({ length: 60 }, (_, i) => `| ${i} | row ${i} |\n`);
    const text = HEAD + rows.join("");
    const key = {};
    parsed = [];
    for (let end = 5; end < text.length + 5; end += 5) {
      parseStreamingTable(text.slice(0, end), key, parse);
    }
    const longest =
      HEAD.length + 2 * Math.max(...rows.map((row) => row.length));
    expect(
      Math.max(...parsed.map((markdown) => markdown.length))
    ).toBeLessThanOrEqual(longest);
  });

  it("does not reuse rows from another table", () => {
    const key = {};
    const first = `${HEAD}| a | b |\n| c | d |\n| e | f |\n`;
    parseStreamingTable(first, key, parse);
    for (const text of [
      first.replace("| a |", "| z |"),
      first.replace("Name", "Id"),
      first.slice(0, -12),
      first,
    ]) {
      expect(parseStreamingTable(text, key, parse)).toEqual(parse(text));
    }
  });

  it.each([
    ["default plugins", {}, true],
    ["math and CJK", { plugins: { math, cjk } }, true],
    ["a direction", { dir: "auto" as const }, true],
    ["a plugin from the app", { remarkPlugins: [remarkGfm] }, false],
    ["handlers from the app", { remarkRehypeOptions: { handlers: {} } }, false],
    ["animation", { animated: true, isAnimating: true }, false],
  ])("streams the same table as a full parse with %s", (_name, props, reuses) => {
    const row =
      "| $$x^2$$ | **\u201c\u65e5\u672c\u201d**\u8a9e [b](https://b.co) |\n";
    const text = HEAD + row.repeat(12);
    const cells = new Set<unknown>();
    const td = ({ node, children }: ExtraProps & { children?: ReactNode }) => {
      cells.add(node);
      return createElement("td", null, children);
    };
    const element = (children: string, urlTransform?: UrlTransform) =>
      createElement(Streamdown, {
        ...props,
        children,
        components: { td },
        urlTransform,
      });
    const streamed = render(element(""));
    let updates = 0;
    for (let end = 9; end < text.length + 8; end += 8) {
      streamed.rerender(element(text.slice(0, end)));
      updates += 1;
    }
    // Each update makes new cells for the last row and the one before it.
    expect(cells.size <= updates * 4).toBe(reuses);
    // A URL transform always parses in full.
    if (reuses) {
      const full = render(element(text, defaultUrlTransform));
      expect(streamed.container.innerHTML).toBe(full.container.innerHTML);
    }
  });
});
