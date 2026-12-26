import type { Element, Root } from "hast";
import { getCachedProcessor, type Options, post } from "./markdown";

export interface StreamingList {
  list: Element;
  prefix: string;
}

const item = /^([-+*]|\d{1,9}[.)]) (?=\S)/;
const marker = (line: string) => item.exec(line)?.[1].at(-1);
const sharedSyntax = /[<[\r]/;

// A blank line can make the entire list loose. HTML, definitions, footnotes
// and task checkboxes can also change earlier items or the list itself.
export const renderStreamingList = (
  options: Readonly<Options>,
  previous?: StreamingList
) => {
  const source = options.children ?? "";
  const delimiter = marker(source);
  if (!delimiter || sharedSyntax.test(source)) {
    return;
  }
  // Keep the last item open. Even its existing text can change when
  // remend replaces a temporary closing delimiter.
  const reuse = previous && source.startsWith(previous.prefix);
  const tail = reuse ? source.slice(previous.prefix.length) : source;
  const lines = tail.trimEnd().split("\n");
  if (
    (!reuse && lines.length < 2) ||
    lines.some((line) => marker(line) !== delimiter)
  ) {
    return;
  }

  const processor = getCachedProcessor(options);
  const tree: Root = processor.runSync(processor.parse(tail), tail);
  const list = tree.children[0];
  if (
    tree.children.length !== 1 ||
    list?.type !== "element" ||
    (list.tagName !== "ol" && list.tagName !== "ul") ||
    // A processor retaining source positions needs document-wide offsets.
    list.position ||
    // The list has one newline before, between and after its items.
    list.children.length !== lines.length * 2 + 1
  ) {
    return reuse ? undefined : { root: post(tree, options) };
  }

  if (reuse) {
    // Preserve the starting number of an ordered list and replace the
    // final newline, item and newline without mutating committed nodes.
    list.properties = previous.list.properties;
    list.children = previous.list.children.slice(0, -3).concat(list.children);
  }
  const prefix = source.slice(0, source.trimEnd().lastIndexOf("\n") + 1);
  return { root: post(tree, options), cache: { list, prefix } };
};
