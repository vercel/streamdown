export interface TableData {
  headers: string[];
  rows: string[][];
}

// Alt text is inline Markdown, so it uses the same escapes as a table cell.
// Newlines become spaces because <br> would not be plain alt text.
const escapeImageAlt = (alt: string): string =>
  escapeMarkdownTableCell(alt.replace(/\r\n|[\r\n]/g, " "));

// encodeURIComponent leaves ( and ) alone, but they would end the link early.
// & is backslash-escaped instead of encoded so the query keeps its meaning
// while sequences like &amp; are not decoded as character references.
const imageSrcEscapes: Record<string, string> = {
  "(": "%28",
  ")": "%29",
  "&": "\\&",
};

const encodeImageSrc = (src: string): string =>
  src.replace(
    /[\s()|\\<>&]/g,
    (char) => imageSrcEscapes[char] ?? encodeURIComponent(char)
  );

// Serialises an <img> as Markdown from its attributes, so the result never
// depends on whether the image actually loaded.
const imageToMarkdown = (img: Element): string =>
  `![${escapeImageAlt(img.getAttribute("alt") ?? "")}](${encodeImageSrc(img.getAttribute("src") ?? "")})`;

const lineEndingPattern = /\r\n|[\r\n]/g;
const asciiLetterPattern = /^[a-zA-Z]$/;
const dollarRunPattern = /\$+/g;

// GFM ends a table cell at an unescaped |, and an escaped \| stays escaped
// inside math, so pipes are written as the equivalent \vert and \Vert. A
// following letter is kept apart so it does not extend the command name.
// A single pass: the backslashes before each pipe are counted back only as
// far as the previous pipe, so every character is visited a bounded number
// of times however long a backslash run is.
const escapeTexPipes = (tex: string): string => {
  let result = "";
  let position = 0;
  let index = tex.indexOf("|");
  while (index !== -1) {
    let slashes = 0;
    while (index - slashes > position && tex[index - slashes - 1] === "\\") {
      slashes += 1;
    }
    // With an odd run, the last backslash and the pipe form \|
    const escaped = slashes % 2 === 1;
    result +=
      tex.slice(position, escaped ? index - 1 : index) +
      (escaped ? "\\Vert" : "\\vert");
    position = index + 1;
    const next = tex.charAt(position);
    if (asciiLetterPattern.test(next)) {
      result += ` ${next}`;
      position += 1;
    }
    index = tex.indexOf("|", position);
  }
  return result + tex.slice(position);
};

// Serialises TeX as inline math. Math closes on a $ sequence exactly as long
// as the one that opened it, so the fence is the shortest (at least $$, which
// works with or without singleDollarTextMath) that does not occur in the TeX.
// One space on each side is stripped again when both are present, so the TeX
// is padded when it would otherwise touch the fence with a $ or a space.
const mathToMarkdown = (tex: string): string => {
  // Line breaks would end the table row
  const body = escapeTexPipes(tex.replace(lineEndingPattern, " "));
  const runs = new Set(body.match(dollarRunPattern)?.map((run) => run.length));
  let size = 2;
  while (runs.has(size)) {
    size += 1;
  }
  const fence = "$".repeat(size);
  const padding =
    body.startsWith("$") ||
    body.endsWith("$") ||
    (body.startsWith(" ") && body.endsWith(" "))
      ? " "
      : "";
  return `${fence}${padding}${body}${padding}${fence}`;
};

// Where a real <img>, <a href> or rendered KaTeX expression was serialised
// within a cell's text. The text holds `source`, and a Markdown export writes
// `markdown` in its place: the same string for images and links. A formula
// has no `markdown`: its text is plain TeX, and only a Markdown export turns
// it into delimited math, after the export budget has been checked.
interface CellToken {
  markdown?: string;
  source: string;
  start: number;
}

// Remembers which strings in a TableData came from real <img>, <a href> and
// KaTeX elements (as opposed to literal text), so tableDataToMarkdown can write
// them as Markdown without changing the shape of TableData.
interface TableTokens {
  headers: CellToken[][];
  rows: CellToken[][][];
}
const tableTokens = new WeakMap<TableData, TableTokens>();

interface CellText {
  text: string;
  tokens: CellToken[];
}

function extractCellText(node: Node, cell: CellText): void {
  if (node.nodeType === Node.TEXT_NODE) {
    cell.text += node.textContent ?? "";
    return;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return;
  }

  const element = node as HTMLElement;

  if (element.tagName === "BR") {
    cell.text += "\n";
    return;
  }

  // UI-only fallback ("Image not available"), never part of the content
  if (element.getAttribute("data-streamdown") === "image-fallback") {
    return;
  }

  // KaTeX renders the same expression in MathML and HTML. Read its TeX once.
  if (element.classList.contains("katex")) {
    const tex = element
      .querySelector(
        ':scope > .katex-mathml annotation[encoding="application/x-tex"]'
      )
      ?.textContent?.trim();
    if (tex) {
      cell.tokens.push({ start: cell.text.length, source: tex });
      cell.text += tex;
      return;
    }
  }

  if (element.tagName === "IMG") {
    if (!element.getAttribute("src")) {
      return;
    }
    const markdown = imageToMarkdown(element);
    cell.tokens.push({ start: cell.text.length, source: markdown, markdown });
    cell.text += markdown;
    return;
  }

  if (
    element.tagName === "A" ||
    element.getAttribute("data-streamdown") === "link"
  ) {
    const markdown = linkToMarkdown(element);
    if (markdown !== undefined) {
      cell.tokens.push({ start: cell.text.length, source: markdown, markdown });
      cell.text += markdown;
      return;
    }
  }

  for (const child of element.childNodes) {
    extractCellText(child, cell);
  }
}

// Compares addresses the way a reader would, so an encoded href still matches
// the text it was linkified from.
const normalizeUrl = (url: string): string | undefined => {
  try {
    return decodeURI(new URL(url).href);
  } catch {
    return;
  }
};

// A GFM autolink literal shows its own address (`www.` gains `http://`, an
// email gains `mailto:`), so its text already keeps it. A label that merely
// equals the href (for example `/docs` or a bare domain) is not an autolink.
const whitespacePattern = /\s/;
const wwwAutolinkPattern = /^www\./i;
const schemeAutolinkPattern = /^(https?:\/\/)/i;
const emailAutolinkPattern = /^[^\s@]+@[^\s@]+$/;

const isWwwAutolink = (text: string): boolean => wwwAutolinkPattern.test(text);
const isSchemeAutolink = (text: string): boolean =>
  schemeAutolinkPattern.test(text);
const isEmailAutolink = (text: string): boolean =>
  emailAutolinkPattern.test(text);

const isAutolink = (text: string, href: string): boolean => {
  if (
    whitespacePattern.test(text) ||
    !(isWwwAutolink(text) || isSchemeAutolink(text) || isEmailAutolink(text))
  ) {
    return false;
  }

  let decoded = href;
  try {
    decoded = decodeURI(href);
  } catch {
    // A malformed escape is compared as written
  }
  const target = normalizeUrl(href);
  const candidates = [text];
  if (isWwwAutolink(text)) {
    candidates.push(`http://${text}`);
  }
  if (isEmailAutolink(text)) {
    candidates.push(`mailto:${text}`);
  }
  return candidates.some(
    (candidate) =>
      candidate === href ||
      candidate === decoded ||
      (target !== undefined && normalizeUrl(candidate) === target)
  );
};

const getLinkHref = (link: Element): string | undefined => {
  const href =
    link.tagName === "A"
      ? link.getAttribute("href")
      : link.getAttribute("data-href");
  return href && href !== "streamdown:incomplete-link" ? href : undefined;
};

export const tableToHTML = (table: HTMLTableElement): string => {
  const copy = table.cloneNode(true) as HTMLTableElement;

  for (const button of copy.querySelectorAll(
    'button[data-streamdown="link"]'
  )) {
    const href = getLinkHref(button);
    if (href) {
      const anchor = document.createElement("a");
      anchor.className = button.className;
      anchor.setAttribute("href", href);
      if (anchor.protocol === "javascript:") {
        continue;
      }
      anchor.append(...button.childNodes);
      button.replaceWith(anchor);
    }
  }

  return copy.outerHTML;
};

// Serialises a link as `[text](href)`, so an export keeps the address and not
// only the text. With link safety on, a link renders as a button that carries
// its address in data-href. The text is escaped like any cell text, except for
// images and formulas inside it, which stay Markdown. A link whose text is its
// own address (an autolink) already keeps it, and a link that is still
// streaming in has no real address yet, so both are left as plain text.
function linkToMarkdown(link: Element): string | undefined {
  const href = getLinkHref(link);
  if (!href) {
    return;
  }
  const inner: CellText = { text: "", tokens: [] };
  for (const child of link.childNodes) {
    extractCellText(child, inner);
  }
  if (inner.tokens.length === 0 && isAutolink(inner.text, href)) {
    return;
  }
  return `[${escapeCellKeepingTokens(inner.text, inner.tokens, escapeLinkText)}](${encodeImageSrc(href)})`;
}

// Extracts a cell's trimmed text and the offsets of its tokens in that text.
const extractCell = (element: Element): CellText => {
  const cell: CellText = { text: "", tokens: [] };
  extractCellText(element, cell);
  const text = cell.text.trim();
  // Tokens never start or end with whitespace, so trimming only shifts them
  const offset = cell.text.length - cell.text.trimStart().length;
  return {
    text,
    tokens: cell.tokens.map((token) => ({
      ...token,
      start: token.start - offset,
    })),
  };
};

export const extractTableDataFromElement = (
  tableElement: HTMLElement
): TableData => {
  const headers: string[] = [];
  const rows: string[][] = [];
  const tokenMap: TableTokens = { headers: [], rows: [] };

  // Only the current table defines the exported rows and columns. Nested
  // table content is already collected by extractCell.
  const headerCells = tableElement.querySelectorAll(":scope > thead > tr > th");
  for (const cell of headerCells) {
    const { text, tokens } = extractCell(cell);
    headers.push(text);
    tokenMap.headers.push(tokens);
  }

  // Extract rows
  const bodyRows = tableElement.querySelectorAll(":scope > tbody > tr");
  for (const row of bodyRows) {
    const rowData: string[] = [];
    const rowTokens: CellToken[][] = [];
    // Row headers (<th scope="row">) are content too, so keep them in order
    const cells = row.querySelectorAll(":scope > th, :scope > td");
    for (const cell of cells) {
      const { text, tokens } = extractCell(cell);
      rowData.push(text);
      rowTokens.push(tokens);
    }
    rows.push(rowData);
    tokenMap.rows.push(rowTokens);
  }

  const data: TableData = { headers, rows };
  tableTokens.set(data, tokenMap);
  return data;
};

export type CSVSeparator = "," | ";" | "\t" | "auto";

export const getTableCsvSeparator = (
  config: boolean | { table?: boolean | { csvSeparator?: CSVSeparator } }
): CSVSeparator => {
  if (typeof config !== "object") {
    return ",";
  }

  const tableConfig = config.table;
  if (typeof tableConfig !== "object") {
    return ",";
  }

  return tableConfig.csvSeparator ?? ",";
};

// CSV quoting does not stop spreadsheets from evaluating cell formulas.
// Include whitespace/control-prefixed formulas and leading tab/line breaks.
const spreadsheetFormulaPrefix = /^[\s\p{Cc}]*[=+@-]|^[\t\r\n]/u;

const neutralizeSpreadsheetFormula = (value: string): string =>
  spreadsheetFormulaPrefix.test(value) ? `'${value}` : value;

export const tableDataToCSV = (
  data: TableData,
  separator: CSVSeparator = ","
): string => {
  let resolvedSeparator: string;

  if (separator === "auto") {
    const formatter = Intl.NumberFormat().format(1.1);

    if (formatter.includes(",")) {
      resolvedSeparator = ";";
    } else {
      resolvedSeparator = ",";
    }
  } else {
    resolvedSeparator = separator;
  }
  const { headers, rows } = data;

  const escapeCSV = (cell: string): string => {
    const value = neutralizeSpreadsheetFormula(cell);
    let needsEscaping = false;

    for (const char of value) {
      if (
        char === resolvedSeparator ||
        char === '"' ||
        char === "\n" ||
        char === "\r"
      ) {
        needsEscaping = true;
        break;
      }
    }

    if (!needsEscaping) {
      return value;
    }
    // Escape internal quotes by doubling them
    return `"${value.replace(/"/g, '""')}"`;
  };

  // Pre-allocate array with known size
  const totalRows = headers.length > 0 ? rows.length + 1 : rows.length;
  const csvRows: string[] = new Array(totalRows);
  let rowIndex = 0;

  // Add headers
  if (headers.length > 0) {
    csvRows[rowIndex] = headers.map(escapeCSV).join(resolvedSeparator);
    rowIndex += 1;
  }

  // Add data rows
  for (const row of rows) {
    csvRows[rowIndex] = row.map(escapeCSV).join(resolvedSeparator);
    rowIndex += 1;
  }

  return csvRows.join("\n");
};

export const tableDataToTSV = (data: TableData): string => {
  const { headers, rows } = data;

  const escapeTSV = (cell: string): string => {
    const value = neutralizeSpreadsheetFormula(cell);
    // OPTIMIZATION: Check characters directly instead of multiple includes() calls
    let needsEscaping = false;
    for (const char of value) {
      if (char === "\t" || char === "\n" || char === "\r") {
        needsEscaping = true;
        break;
      }
    }

    if (!needsEscaping) {
      return value;
    }

    // OPTIMIZATION: Use array building instead of string concatenation for better performance
    const parts: string[] = [];
    for (const char of value) {
      if (char === "\t") {
        parts.push("\\t");
      } else if (char === "\n") {
        parts.push("\\n");
      } else if (char === "\r") {
        parts.push("\\r");
      } else {
        parts.push(char);
      }
    }
    return parts.join("");
  };

  // Pre-allocate array with known size
  const totalRows = headers.length > 0 ? rows.length + 1 : rows.length;
  const tsvRows: string[] = new Array(totalRows);
  let rowIndex = 0;

  // Add headers
  if (headers.length > 0) {
    tsvRows[rowIndex] = headers.map(escapeTSV).join("\t");
    rowIndex += 1;
  }

  // Add data rows
  for (const row of rows) {
    tsvRows[rowIndex] = row.map(escapeTSV).join("\t");
    rowIndex += 1;
  }

  return tsvRows.join("\n");
};

const markdownTableEscapes = new Set([
  "\\",
  "|",
  "`",
  "*",
  "_",
  "~",
  "[",
  "]",
  "$",
  "@",
]);

// Breaking autolink prefixes lets Markdown escapes decode before GFM linkification.
const isAutolinkPrefix = (cell: string, index: number): boolean =>
  (cell[index] === ":" && cell[index + 1] === "/" && cell[index + 2] === "/") ||
  (cell[index] === "." &&
    cell.slice(Math.max(0, index - 3), index).toLowerCase() === "www");

// Helper function to properly escape markdown table cells
// Must escape backslashes first, then pipes to avoid incomplete escaping
export const escapeMarkdownTableCell = (cell: string): string => {
  // OPTIMIZATION: Fast path for cells that don't need escaping - check chars directly
  let needsEscaping = false;
  for (const char of cell) {
    if (
      markdownTableEscapes.has(char) ||
      char === "\n" ||
      char === "&" ||
      char === "<" ||
      char === ">"
    ) {
      needsEscaping = true;
      break;
    }
  }

  if (!needsEscaping) {
    return cell;
  }

  const parts: string[] = [];
  for (let index = 0; index < cell.length; index += 1) {
    const char = cell[index];
    if (markdownTableEscapes.has(char) || isAutolinkPrefix(cell, index)) {
      parts.push(`\\${char}`);
    } else if (char === "\n") {
      parts.push("<br>");
    } else if (char === "&") {
      parts.push("&amp;");
    } else if (char === "<") {
      parts.push("&lt;");
    } else if (char === ">") {
      parts.push("&gt;");
    } else {
      parts.push(char);
    }
  }
  return parts.join("");
};

// Newlines in link text become spaces, as a <br> would break the link apart.
const escapeLinkText = (text: string): string =>
  escapeMarkdownTableCell(text.replace(lineEndingPattern, " "));

// Escapes a cell while writing the given real images, links and formulas (by
// position) as Markdown. Text around them is escaped piece by piece, so no
// placeholder is needed. A literal ! immediately before [text](href) is
// escaped so the export is not parsed as an image; a genuine ![alt](src) is
// left intact.
const escapeCellKeepingTokens = (
  cell: string,
  tokens: CellToken[] = [],
  escapeText: (text: string) => string = escapeMarkdownTableCell
) => {
  if (tokens.length === 0) {
    return escapeText(cell);
  }

  let result = "";
  let position = 0;
  for (const token of tokens) {
    const { start, source } = token;
    // Skip tokens whose position no longer matches (e.g. the cell was edited)
    if (
      start < position ||
      cell.slice(start, start + source.length) !== source
    ) {
      continue;
    }
    let markdown = token.markdown ?? mathToMarkdown(source);
    let prefix = cell.slice(position, start);
    // Links start with "[", images with "![", so this only protects links.
    const escapeBang = markdown.startsWith("[") && prefix.endsWith("!");
    if (escapeBang) {
      prefix = prefix.slice(0, -1);
    }
    // Markdown emphasis separates adjacent math fences without requiring raw HTML.
    if (token.markdown === undefined && prefix === "" && result.endsWith("$")) {
      markdown = `**${markdown}**`;
    }
    result += escapeText(prefix) + (escapeBang ? "\\!" : "") + markdown;
    position = start + source.length;
  }
  return result + escapeText(cell.slice(position));
};

// Bound synchronous serialization before allocating escaped cells or output rows.
// Count padded body cells and synthetic header/separator cells too. The estimate allows five
// code units per input code unit (the largest escape is & -> &amp;), plus
// whatever a formula's Markdown adds beyond that for its TeX: at most one
// more per code unit (| -> \vert plus a space), eight for the fences and
// padding, and four for the ** ** that separates adjacent formulas, estimated
// without serialising the formula.
const maxMarkdownCells = 100_000;
const maxMarkdownOutputSize = 5_000_000;

const getTokenOverhead = (tokens: CellToken[] = []): number => {
  let overhead = 0;
  for (const { source, markdown } of tokens) {
    overhead +=
      markdown === undefined
        ? source.length + 12
        : Math.max(0, markdown.length - source.length * 5);
  }
  return overhead;
};

const getMarkdownColumnCount = (
  { headers, rows }: TableData,
  tokens?: TableTokens
): number => {
  let cellCount = 0;
  // Four code units per row conservatively covers its edges and newline,
  // including empty rows, which would otherwise bypass a cell-only budget.
  let outputSize = (rows.length + 2) * 4;
  const checkBudget = () => {
    if (
      rows.length > maxMarkdownCells ||
      cellCount > maxMarkdownCells ||
      outputSize > maxMarkdownOutputSize
    ) {
      throw new RangeError("Table is too large to export as Markdown");
    }
  };
  const countRow = (row: string[], rowTokens?: CellToken[][]) => {
    cellCount += row.length;
    outputSize += row.length * 3;
    checkBudget();
    for (const [i, cell] of row.entries()) {
      outputSize += cell.length * 5 + getTokenOverhead(rowTokens?.[i]);
      checkBudget();
    }
  };

  countRow(headers, tokens?.headers);
  let columnCount = headers.length;
  for (const [r, row] of rows.entries()) {
    countRow(row, tokens?.rows[r]);
    if (headers.length === 0) {
      columnCount = Math.max(columnCount, row.length);
    }
  }

  cellCount += columnCount * (headers.length === 0 ? 2 : 1);
  outputSize += columnCount * (headers.length === 0 ? 9 : 6);
  checkBudget();
  // Budget the rectangular output, not just the sparse input. Do this before
  // allocating any padded rows, including when a late row sets the width.
  for (const row of rows) {
    const padding = Math.max(0, columnCount - row.length);
    cellCount += padding;
    outputSize += padding * 3;
    checkBudget();
  }
  return columnCount;
};

export const tableDataToMarkdown = (data: TableData) => {
  const { headers, rows } = data;
  const tokens = tableTokens.get(data);

  // A GFM table needs a header row. When the source has none (e.g. a raw HTML
  // table with only a <tbody>), emit an empty one so no cell is lost.
  const columnCount = getMarkdownColumnCount(data, tokens);

  if (columnCount === 0) {
    return "";
  }

  // Pre-allocate array with known size (headers + separator + rows)
  const markdownRows: string[] = new Array(rows.length + 2);
  let rowIndex = 0;

  // Add headers (an empty header row when there are none)
  const escapedHeaders = new Array(columnCount);
  for (let i = 0; i < columnCount; i += 1) {
    escapedHeaders[i] =
      i < headers.length
        ? escapeCellKeepingTokens(headers[i], tokens?.headers[i])
        : "";
  }
  markdownRows[rowIndex] = `| ${escapedHeaders.join(" | ")} |`;
  rowIndex += 1;

  // Add separator row
  // OPTIMIZATION: Build separator more efficiently
  const separatorParts = new Array(columnCount);
  for (let i = 0; i < columnCount; i += 1) {
    separatorParts[i] = "---";
  }
  markdownRows[rowIndex] = `| ${separatorParts.join(" | ")} |`;
  rowIndex += 1;

  // Add data rows
  for (const [r, row] of rows.entries()) {
    // The preflight budget includes padding, so preserve explicit empty cells
    // without allowing sparse input to trigger unbounded expansion.
    const escapedRow = Array.from(
      { length: Math.max(columnCount, row.length) },
      (_, i) =>
        i < row.length
          ? escapeCellKeepingTokens(row[i], tokens?.rows[r]?.[i])
          : ""
    );
    markdownRows[rowIndex] = `| ${escapedRow.join(" | ")} |`;
    rowIndex += 1;
  }

  return markdownRows.join("\n");
};
