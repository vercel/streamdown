/**
 * Unicode ranges for RTL scripts. These also hold vowel marks, digits and
 * punctuation, so a match only counts as a strong character on a letter.
 * Covers: Hebrew, Arabic, Syriac, Thaana, NKo, Samaritan, Mandaic,
 * Arabic Supplement/Extended, and RTL presentation forms.
 */
const RTL_PATTERN = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

const LETTER_PATTERN = /\p{L}/u;

const FENCE_LINE =
  /^[ \t>]*(?:[-+*][ \t]+|\d{1,9}[.)][ \t]+)?(`{3,}|~{3,})(.*)$/gm;

// Match whole fence lines before looking for inline spans. A separate
// fenced block must not turn a backtick run inside prose into a fence.
const stripCodeBlocks = (text: string): string => {
  if (!(text.includes("```") || text.includes("~~~"))) {
    return text;
  }
  let start = 0;
  let marker = "";
  let cursor = 0;
  let result = "";
  for (const line of text.matchAll(FENCE_LINE)) {
    const run = line[1];
    const info = line[2];
    if (!marker) {
      if (run[0] !== "`" || !info.includes("`")) {
        marker = run;
        start = line.index;
      }
    } else if (run.startsWith(marker) && !info.trim()) {
      result += text.slice(cursor, start);
      cursor = line.index + line[0].length;
      marker = "";
    }
  }
  return result + text.slice(cursor);
};

const FENCE_MARKERS = ["```", "~~~"] as const;
const FENCE_LENGTH = 3;

/**
 * Remove fenced code (```...``` or ~~~...~~~, closed by the same marker).
 * Same result as `text.replace(/(```|~~~)[\s\S]*?\1/g, "")`, but written as
 * a single forward scan so the time is linear in the input length: each
 * marker's next position is cached and only searched again after the cursor
 * has moved past it.
 */
export const stripFencedCode = (text: string): string => {
  let result = "";
  let cursor = 0;
  // Next position of each marker at or after `cursor`, or -1 when it does not
  // open a closable fence anywhere later in the text.
  const next: number[] = FENCE_MARKERS.map((marker) => text.indexOf(marker));

  for (;;) {
    let pick = -1;
    for (let k = 0; k < FENCE_MARKERS.length; k += 1) {
      if (next[k] !== -1 && next[k] < cursor) {
        next[k] = text.indexOf(FENCE_MARKERS[k], cursor);
      }
      if (next[k] !== -1 && (pick === -1 || next[k] < next[pick])) {
        pick = k;
      }
    }
    if (pick === -1) {
      break;
    }

    const start = next[pick];
    const end = text.indexOf(FENCE_MARKERS[pick], start + FENCE_LENGTH);
    if (end === -1) {
      // Unclosed: no later occurrence of this marker can be closed either.
      next[pick] = -1;
      continue;
    }

    result += text.slice(cursor, start);
    cursor = end + FENCE_LENGTH;
  }

  return result + text.slice(cursor);
};

const BACKTICK_RUN = /`+/g;

// An escaped opening backtick is literal. Inside a span backslashes are
// ordinary code, so a closing run always counts at its full width.
const isEscaped = (text: string, index: number) => {
  let start = index;
  while (text[start - 1] === "\\") {
    start -= 1;
  }
  return (index - start) % 2 === 1;
};

// Remember the last run of each width so an unmatched opener can be skipped
// without searching the remaining text again. Both passes are linear.
const stripInlineCode = (text: string): string => {
  if (!text.includes("`")) {
    return text;
  }
  const last = new Map<number, number>();
  for (const run of text.matchAll(BACKTICK_RUN)) {
    last.set(run[0].length, run.index);
  }

  let result = "";
  let cursor = 0;
  let width = 0;
  for (const run of text.matchAll(BACKTICK_RUN)) {
    const size = run[0].length;
    if (width > 0) {
      if (size === width) {
        cursor = run.index + size;
        width = 0;
      }
      continue;
    }
    const escaped = Number(isEscaped(text, run.index));
    const opening = size - escaped;
    if ((last.get(opening) ?? -1) > run.index) {
      result += text.slice(cursor, run.index + escaped);
      width = opening;
    }
  }
  return result + text.slice(cursor);
};

/**
 * Remove closed HTML comments, including `<!---->` placeholders. Written as a
 * forward scan because a regex rescans the rest of the text at every unclosed
 * `<!--`, taking quadratic time.
 */
const stripHtmlComments = (text: string): string => {
  let result = "";
  let cursor = 0;

  for (;;) {
    const start = text.indexOf("<!--", cursor);
    const end = start === -1 ? -1 : text.indexOf("-->", start + 4);
    if (end === -1) {
      return result + text.slice(cursor);
    }
    result += text.slice(cursor, start);
    cursor = end + 3;
  }
};

/**
 * Detect text direction by counting strong characters in the text.
 * Ties use the first strong character, preserving intuitive behavior for
 * short mixed labels while allowing RTL-majority prose that starts with an
 * English identifier to remain RTL.
 *
 * Markdown and HTML stripping is best-effort. Code is excluded because it is
 * always rendered LTR, and markup is excluded so that attribute values and tag
 * names (e.g. `<span class="highlight">`) cannot supply Latin letters. Code is
 * stripped first because it may contain markup verbatim, and markup is
 * stripped before the remaining Markdown syntax so nested constructs like
 * `> <b>مرحبا</b>` resolve to the text they wrap.
 *
 * @returns "rtl" if RTL strong characters are the majority, "ltr" otherwise
 */
const detectDirection = (text: string, byMajority: boolean): "ltr" | "rtl" => {
  const withoutCode = stripInlineCode(stripCodeBlocks(text));
  const stripped = stripHtmlComments(withoutCode)
    .replace(/<\/?[A-Za-z][\w:-]*(?:\/|\s(?:"[^"]*"|'[^']*'|[^"'<>])*)?>/g, "") // HTML / custom tags
    .replace(/^#{1,6}\s+/gm, "") // headings
    .replace(/(\*{1,3}|_{1,3})/g, "") // bold/italic
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links (keep text)
    .replace(/^[\s>*\-+\d.]+/gm, ""); // list markers, blockquotes

  let firstStrong: "ltr" | "rtl" | undefined;
  let ltrCount = 0;
  let rtlCount = 0;

  for (const char of stripped) {
    if (!LETTER_PATTERN.test(char)) {
      continue;
    }
    const isRtl = RTL_PATTERN.test(char);
    // Without a majority vote only the first strong character matters, so the
    // rest of the text never has to be scanned.
    if (!byMajority) {
      return isRtl ? "rtl" : "ltr";
    }
    if (isRtl) {
      firstStrong ??= "rtl";
      rtlCount += 1;
      continue;
    }
    // Latin, CJK, Cyrillic, etc. — any letter that's not RTL is LTR.
    firstStrong ??= "ltr";
    ltrCount += 1;
  }

  if (rtlCount > ltrCount) {
    return "rtl";
  }
  if (ltrCount > rtlCount) {
    return "ltr";
  }
  // Text with no letters stays RTL if it has anything from the RTL ranges, so
  // a table cell holding only Arabic digits lines up with the RTL text around it.
  return firstStrong ?? (RTL_PATTERN.test(stripped) ? "rtl" : "ltr");
};

/** Detect text direction from the majority of strong characters, as above. */
export function detectTextDirection(text: string): "ltr" | "rtl" {
  return detectDirection(text, true);
}

/**
 * Detect the direction of a block that is still streaming from its first
 * strong character. The majority in a partial sentence can change with every
 * token, which would flip the text already on screen from side to side.
 */
export const detectStreamingTextDirection = (text: string): "ltr" | "rtl" =>
  detectDirection(text, false);
