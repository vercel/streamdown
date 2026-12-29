/**
 * Regex matching a code fence at the start of a line per CommonMark spec.
 * Allows up to 3 spaces of indentation, then 3+ backticks or 3+ tildes.
 * Captures the fence character (` or ~) and the full fence run.
 */
const CODE_FENCE_PATTERN = /^[ \t]{0,3}(`{3,}|~{3,})/;

const LINE_ENDING_PATTERN = /\r\n|\r|\n/;

const SPACES_OR_TABS_PATTERN = /^[ \t]*$/;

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
 * spaces of indentation). This avoids false positives from inline backticks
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
  let openFenceChar: string | null = null;
  let openFenceLength = 0;

  for (const line of markdown.split(LINE_ENDING_PATTERN)) {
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
