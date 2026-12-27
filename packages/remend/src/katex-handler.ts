import { countDoublePairs, getScan, isCodeBlockAt, REGION } from "./scan";

const countDollarPairs = (text: string): number => countDoublePairs(text, "$");

// Excludes $$ pairs and any $ inside code regions.
const countSingleDollars = (text: string): number => {
  const scan = getScan(text);
  let count = 0;

  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\") {
      i += 1;
      continue;
    }

    if (scan.regions[i] !== REGION.PROSE) {
      continue;
    }

    if (text[i] === "$") {
      if (i + 1 < text.length && text[i + 1] === "$") {
        i += 1;
      } else {
        count += 1;
      }
    }
  }

  return count;
};

// Helper function to add closing $$ with appropriate formatting
const addClosingKatex = (text: string): string => {
  // If the text already ends with a partial closing $ (but not $$),
  // just append one more $ to complete the $$ marker.
  if (text.endsWith("$") && !text.endsWith("$$")) {
    return `${text}$`;
  }

  const firstDollarIndex = text.indexOf("$$");
  const hasNewlineAfterStart =
    firstDollarIndex !== -1 && text.indexOf("\n", firstDollarIndex) !== -1;

  if (hasNewlineAfterStart && !text.endsWith("\n")) {
    return `${text}\n$$`;
  }

  return `${text}$$`;
};

// Completes incomplete block KaTeX formatting ($$)
export const handleIncompleteBlockKatex = (text: string): string => {
  const dollarPairs = countDollarPairs(text);

  if (dollarPairs % 2 === 0) {
    return text;
  }

  return addClosingKatex(text);
};

// Completes incomplete inline KaTeX formatting ($...$)
export const handleIncompleteInlineKatex = (text: string): string => {
  // A $ before a code block can't be closed from inside it
  if (isCodeBlockAt(getScan(text), text.length - 1)) {
    return text;
  }

  const count = countSingleDollars(text);

  if (count % 2 === 1) {
    return `${text}$`;
  }

  return text;
};
