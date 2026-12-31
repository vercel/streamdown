import type { Root } from "mdast";
import remarkGfm from "remark-gfm";
import { type Processor, unified } from "unified";

// Every update of a streamed code fence would tokenize its whole body again,
// although no finished line can change. Parse the opening line and the last
// line, with one short line in place of everything between them, and put the
// finished lines back into the value of the code node. The transforms then run
// on the same tree as after a full parse.
const PLACEHOLDER = "x";

// No indentation: an indented fence also strips indentation from its body. A
// line with another backtick, such as "```js``` is text", is inline code.
const openingLinePattern = /^(`{3,}(?![^`\n]*`)|~{3,})[^\n]*/;

// The engine limits the length of a pattern. A shorter fence also matches every
// line that closes the longer one.
const MAX_FENCE_IN_PATTERN = 100;

// The parser normalizes both of these inside code.
const normalizedPattern = /[\r\0]/;

const countLineEndings = (text: string): number => {
  let count = 0;
  let index = text.indexOf("\n");
  while (index !== -1) {
    count += 1;
    index = text.indexOf("\n", index + 1);
  }
  return count;
};

export const parseStreamingCode = (
  content: string,
  parse: (markdown: string) => Root
): Root => {
  const opening = openingLinePattern.exec(content);
  if (!opening || normalizedPattern.test(content)) {
    return parse(content);
  }

  // The last line is still being written, or closes the fence.
  const [{ length: start }, fence] = opening;
  const end = content.trimEnd().lastIndexOf("\n");
  if (end <= start) {
    return parse(content);
  }

  // Everything after a closing fence is a block of its own. A plugin that turns
  // off indented code allows any indentation in front of the closing fence.
  const finished = content.slice(start, end);
  const closingFence = new RegExp(
    `\n[\t ]*${fence.slice(0, MAX_FENCE_IN_PATTERN)}`
  );
  if (closingFence.test(finished)) {
    return parse(content);
  }

  const tree = parse(
    `${content.slice(0, start)}\n${PLACEHOLDER}${content.slice(end)}`
  );
  const [code] = tree.children;
  // A no-break space after the closing fence, which trimEnd removed, is a
  // paragraph. A plugin can also turn off code fences.
  if (tree.children.length !== 1 || code?.type !== "code") {
    return parse(content);
  }

  // The root and the code node end on a later line than the placeholder, so the
  // line and the offset of their end change, but not the column.
  const lines = countLineEndings(finished) - 1;
  const characters = finished.length - 1 - PLACEHOLDER.length;
  for (const { position } of [tree, code]) {
    if (position?.end.offset !== undefined) {
      position.end.line += lines;
      position.end.offset += characters;
    }
  }
  code.value = finished.slice(1) + code.value.slice(PLACEHOLDER.length);
  return tree;
};

interface SyntaxExtension {
  document?: object;
  flow?: object;
  flowInitial?: object;
}

interface TreeExtension {
  enter?: object;
  exit?: object;
  transforms?: unknown[] | null;
}

// biome-ignore lint/suspicious/noExplicitAny: Processor type varies with plugins
type AnyProcessor = Processor<any, any, any, any, any>;

const flatten = (value: unknown): unknown[] =>
  Array.isArray(value) ? value.flatMap(flatten) : [value];

const getExtensions = <T>(processor: AnyProcessor, key: string): T[] =>
  flatten(processor.data(key as never)).filter(Boolean) as T[];

const getTransforms = (processor: AnyProcessor): unknown[] =>
  getExtensions<TreeExtension>(processor, "fromMarkdownExtensions").flatMap(
    ({ transforms }) => transforms ?? []
  );

// GFM looks for links in text while it builds the tree, never in code.
let gfmTransforms: Set<unknown> | undefined;

// The character codes of "`" and "~".
const fenceKeys = ["96", "126"];
const fenceOrAnyKeys = [...fenceKeys, "null"];

// The tokens of the code and of the closing line. The position of the closing
// line is still wrong while a handler runs.
const fenceTokenPattern = /^(?:codeF|line|whitespace$)/;

// Transforms run later and see the full tree. Only a plugin that takes part in
// parsing could see the placeholder, so look at what the plugins registered
// and not at where they came from.
const hasPlainCode = (processor: AnyProcessor): boolean => {
  gfmTransforms ??= new Set(getTransforms(unified().use(remarkGfm).freeze()));
  const has = (map: object | undefined, keys: string[]) =>
    keys.some((key) => map && key in map);

  return (
    getTransforms(processor).every((item) => gfmTransforms?.has(item)) &&
    getExtensions<TreeExtension>(processor, "fromMarkdownExtensions").every(
      ({ enter, exit }) =>
        !Object.keys({ ...enter, ...exit }).some((name) =>
          fenceTokenPattern.test(name)
        )
    ) &&
    getExtensions<SyntaxExtension>(processor, "micromarkExtensions").every(
      ({ document, flow, flowInitial }) =>
        !(
          has(document, fenceOrAnyKeys) ||
          has(flowInitial, fenceOrAnyKeys) ||
          // Any-character constructs come after the fence, so they cannot win.
          has(flow, fenceKeys)
        )
    )
  );
};

/**
 * Speeds up `remarkParse` and belongs right after it, so that a plugin that
 * replaces or wraps the parser still gets the full tree.
 */
export function remarkCodeFence(this: AnyProcessor): void {
  const { parser } = this;
  if (!parser) {
    return;
  }
  // Every plugin has registered its syntax by the time of the first parse.
  let isPlain: boolean | undefined;
  this.parser = (document, file) => {
    const parse = (markdown: string) => parser(markdown, file) as Root;
    if (!openingLinePattern.test(document)) {
      return parse(document);
    }
    isPlain ??= hasPlainCode(this);
    return isPlain ? parseStreamingCode(document, parse) : parse(document);
  };
}
