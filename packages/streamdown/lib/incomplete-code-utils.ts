import { Lexer, type Token, type Tokens } from "marked";

/**
 * Regex matching a code fence at the start of a line per CommonMark spec.
 * Allows up to 3 spaces of indentation, then 3+ backticks or 3+ tildes.
 * Captures the fence character (` or ~) and the full fence run.
 */
const CODE_FENCE_PATTERN = /^[ \t]{0,3}(`{3,}|~{3,})/;

const LINE_ENDING_PATTERN = /\r\n|\r|\n/;

const LINE_ENDINGS_PATTERN = /\r\n|\r/g;

const SPACES_OR_TABS_PATTERN = /^[ \t]*$/;

const TAB_SIZE = 4;

// marked counts a tab after spaces as a full four columns, which can end a list
// item early.
const expandTabs = (markdown: string): string =>
  markdown
    .split("\t")
    .map((part, index, parts) => {
      if (index === parts.length - 1) {
        return part;
      }
      const column = part.length - part.lastIndexOf("\n") - 1;
      return part + " ".repeat(TAB_SIZE - (column % TAB_SIZE));
    })
    .join("");

const getLastToken = (tokens: Token[] = []): Token | undefined =>
  tokens.findLast((token) => token.type !== "space");

/**
 * Returns the content that is still being written: the last block inside
 * trailing lists and blockquotes, without their indentation and markers.
 * Returns the markdown unchanged when it does not end in a list or blockquote.
 */
const getTrailingContent = (markdown: string): string => {
  const lexer = new Lexer({ gfm: true });
  let content = markdown;
  let token = getLastToken(
    lexer.blockTokens(
      expandTabs(markdown.replaceAll(LINE_ENDINGS_PATTERN, "\n"))
    )
  );
  while (token?.type === "list" || token?.type === "blockquote") {
    const container: Token | undefined =
      token.type === "list" ? (token as Tokens.List).items.at(-1) : token;
    token = getLastToken((container as Tokens.Blockquote | undefined)?.tokens);
    content = token?.raw ?? "";
  }
  return content;
};

/**
 * Regex matching a GFM table delimiter row.
 * Matches rows like `| --- | --- |`, `|---|---|`, `| :---: | ---: |`, etc.
 */
const TABLE_DELIMITER_PATTERN =
  /^\|?[ \t]*:?-{1,}:?[ \t]*(\|[ \t]*:?-{1,}:?[ \t]*)*\|?$/;

/**
 * Checks if a markdown string contains an incomplete (unclosed) code fence
 * by walking line-by-line per the CommonMark spec.
 *
 * Only counts fences that start at the beginning of a line (with up to 3
 * spaces of indentation), relative to the list item or blockquote that
 * contains them. This avoids false positives from inline backticks
 * and correctly handles fences of any length (3+).
 *
 * A closing fence must use the same character as the opening fence, be at
 * least as long, and be followed only by spaces or tabs. The info string of a
 * backtick fence cannot contain backticks.
 *
 * @param markdown - The markdown string to check
 * @returns true if there's an unclosed code fence
 */
export const hasIncompleteCodeFence = (markdown: string): boolean => {
  if (!(markdown.includes("```") || markdown.includes("~~~"))) {
    return false;
  }

  let openFenceChar: string | null = null;
  let openFenceLength = 0;

  for (const line of getTrailingContent(markdown).split(LINE_ENDING_PATTERN)) {
    const match = CODE_FENCE_PATTERN.exec(line);
    if (!match) {
      continue;
    }
    const fenceRun = match[1];
    const char = fenceRun[0];
    const rest = line.slice(match[0].length);

    if (openFenceChar === null) {
      if (char === "~" || !rest.includes("`")) {
        openFenceChar = char;
        openFenceLength = fenceRun.length;
      }
    } else if (
      char === openFenceChar &&
      fenceRun.length >= openFenceLength &&
      SPACES_OR_TABS_PATTERN.test(rest)
    ) {
      openFenceChar = null;
      openFenceLength = 0;
    }
  }

  return openFenceChar !== null;
};

/**
 * Checks if a markdown block contains a GFM table by looking for a
 * delimiter row (e.g., `| --- | --- |`). A delimiter row confirms that
 * the preceding header row forms a table.
 *
 * @param markdown - The markdown string to check
 * @returns true if the block contains a table
 */
export const hasTable = (markdown: string): boolean => {
  const lines = markdown.split("\n");

  for (const line of lines) {
    const trimmed = line.trim();
    // Must contain a pipe to distinguish from horizontal rules (---)
    if (
      trimmed.length > 0 &&
      trimmed.includes("|") &&
      TABLE_DELIMITER_PATTERN.test(trimmed)
    ) {
      return true;
    }
  }

  return false;
};
