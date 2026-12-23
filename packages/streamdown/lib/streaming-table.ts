import type { Element, Nodes, Root } from "hast";

// A table has no blank line to split on, so a streamed table is one block that
// is parsed again on every update. Its finished rows cannot change, though:
// keep them and parse only the header and the rows that follow.
interface FinishedRows {
  count: number;
  nodes: Element["children"];
  /** The header, the delimiter row and every finished row. */
  source: string;
}

// One table streams per processor at a time; anything else is a full parse.
const finishedRows = new WeakMap<object, FinishedRows>();

const HEAD_LINES = 2;

// Raw HTML can span rows, and a line without a leading pipe can end the table.
const splitTableLines = (content: string): string[] | null => {
  if (!content.startsWith("|") || content.includes("<")) {
    return null;
  }
  const lines = content.split("\n");
  if (lines.at(-1) === "") {
    lines.pop();
  }
  return lines.length > HEAD_LINES && lines.every((line) => line[0] === "|")
    ? lines
    : null;
};

const isElement = (node: Nodes): node is Element => node.type === "element";

// Null unless the tree is one table with this many body rows. Nodes that carry
// source positions cannot move to another line, so they are not reused.
const getBody = (tree: Root, rowCount: number): Element | null => {
  const [table, ...rest] = tree.children.filter(isElement);
  const body = table?.children.filter(isElement).at(-1);
  return rest.length === 0 &&
    table?.tagName === "table" &&
    !table.position &&
    body?.tagName === "tbody" &&
    body.children.filter(isElement).length === rowCount
    ? body
    : null;
};

const joinRows = (tree: Root, body: Element, finished: FinishedRows): void => {
  // rehype-raw moves the line breaks inside a table in front of it: one per
  // row and one around each of its cells.
  const [lead] = tree.children;
  const row = body.children.find(isElement);
  if (lead?.type === "text" && row) {
    lead.value += "\n".repeat(finished.count * (row.children.length + 2));
  }
  body.children = [
    ...finished.nodes,
    ...body.children.slice(body.children.findIndex(isElement)),
  ];
};

export const parseStreamingTable = (
  content: string,
  processor: object,
  parse: (markdown: string) => Root
): Root => {
  const lines = splitTableLines(content);
  if (!lines) {
    return parse(content);
  }

  const rowCount = lines.length - HEAD_LINES;
  const finished = finishedRows.get(processor);
  let tree: Root | undefined;
  let body: Element | null = null;

  if (
    finished &&
    content.length > finished.source.length &&
    content.startsWith(finished.source)
  ) {
    const rest = content.slice(finished.source.length);
    tree = parse(`${lines[0]}\n${lines[1]}\n${rest}`);
    body = getBody(tree, rowCount - finished.count);
    if (body) {
      joinRows(tree, body, finished);
    }
  }
  if (!(tree && body)) {
    tree = parse(content);
    body = getBody(tree, rowCount);
  }

  if (body && rowCount > 1) {
    const { children } = body;
    finishedRows.set(processor, {
      count: rowCount - 1,
      nodes: children.slice(0, children.findLastIndex(isElement)),
      source: `${lines.slice(0, -1).join("\n")}\n`,
    });
  }
  return tree;
};
