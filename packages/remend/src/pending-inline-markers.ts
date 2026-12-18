import { isInsideCodeBlock } from "./code-block-utils";
import type { EmphasisMarker } from "./emphasis-delimiters";
import { type EmphasisFlags, flagFor } from "./emphasis-handlers";
import { getScan, inMathAt } from "./scan";
import { isHorizontalRule, isWithinHtmlTag } from "./utils";

type PendingMarkerOptions = Partial<
  Record<keyof EmphasisFlags | "inlineKatex", boolean | undefined>
>;

const pendingMarker = /(?:^|\s)(\*{1,2}|_{1,2}|~~)$/;

const indentedCode = /^(?: {4}|\t)/;
const isInUnfinishedDestination = (text: string, position: number): boolean => {
  let depth = 0;
  for (let i = text.lastIndexOf("\n", position - 1) + 1; i < position; i += 1) {
    const char = text[i];
    if (char === "\\") {
      i += 1;
    } else if (depth) {
      if (char === "(") {
        depth += 1;
      }
      if (char === ")") {
        depth -= 1;
      }
    } else if (char === "]" && text[i + 1] === "(") {
      depth = 1;
      i += 1;
    }
  }
  return depth > 0;
};

export const holdPendingInlineMarkers = (
  text: string,
  options?: PendingMarkerOptions
): string => {
  const match = pendingMarker.exec(text);
  if (!match || match.index + match[0].length !== text.length) {
    return text;
  }
  const marker = match[1][0] as EmphasisMarker;
  // Map markers to options the same way the emphasis handler does, so a
  // disabled completion leaves its markers literal here too
  if (options?.[flagFor({ marker, count: match[1].length })] === false) {
    return text;
  }
  const start = text.length - match[1].length;
  const line = text.slice(text.lastIndexOf("\n", start - 1) + 1);
  if (
    indentedCode.test(line) ||
    isHorizontalRule(text, start, marker) ||
    isInsideCodeBlock(text, start) ||
    // A lone `$` only opens math when inline KaTeX is enabled
    inMathAt(getScan(text), start, options?.inlineKatex === true) ||
    isWithinHtmlTag(text, start) ||
    isInUnfinishedDestination(text, start)
  ) {
    return text;
  }
  return text.slice(0, start);
};
