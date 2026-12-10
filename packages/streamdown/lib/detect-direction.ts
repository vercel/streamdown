/**
 * Unicode ranges for RTL scripts. These also hold vowel marks, digits and
 * punctuation, so a match only counts as a strong character on a letter.
 * Covers: Hebrew, Arabic, Syriac, Thaana, NKo, Samaritan, Mandaic,
 * Arabic Supplement/Extended, and RTL presentation forms.
 */
const RTL_PATTERN = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

const LETTER_PATTERN = /\p{L}/u;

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
  const stripped = text
    .replace(/(```|~~~)[\s\S]*?\1/g, "") // fenced code
    .replace(/`[^`]*`/g, "") // inline code
    .replace(/<!--[\s\S]*?-->/g, "") // HTML comments, `<!---->` placeholders
    .replace(/<\/?[A-Za-z][\w:-]*(?:\/|\s[^<>]*)?>/g, "") // HTML / custom tags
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
