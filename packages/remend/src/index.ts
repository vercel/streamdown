import { handleComparisonOperators } from "./comparison-operator-handler";
import {
  type EmphasisFlags,
  handleIncompleteEmphasis,
} from "./emphasis-handlers";
import { handleIncompleteHtmlTag } from "./html-tag-handler";
import { handleIncompleteInlineCode } from "./inline-code-handler";
import {
  handleIncompleteBlockKatex,
  handleIncompleteInlineKatex,
} from "./katex-handler";
import {
  handleIncompleteLinksAndImages,
  INCOMPLETE_IMAGE_PLACEHOLDER,
  type LinkMode,
} from "./link-image-handler";
import { holdPendingInlineMarkers } from "./pending-inline-markers";
import { holdPendingTable } from "./pending-table";
import { clearScanCache, getScan, inMathAt, isEscaped, REGION } from "./scan";
import { handleIncompleteSetextHeading } from "./setext-heading-handler";
import { handleSingleTildeEscape } from "./single-tilde-handler";
import { findMatchingOpeningBracket } from "./utils";

// biome-ignore lint/performance/noBarrelFile: "Re-exports utility functions for public API convenience"
export {
  INCOMPLETE_IMAGE_PLACEHOLDER,
  type LinkMode,
} from "./link-image-handler";
export {
  isWithinCodeBlock,
  isWithinLinkOrImageUrl,
  isWithinMathBlock,
  isWordChar,
} from "./utils";

/**
 * Handler function that transforms text during streaming.
 */
export interface RemendHandler {
  /** Handler function: takes text, returns modified text */
  handle: (text: string) => string;
  /** Unique identifier for this handler */
  name: string;
  /** Priority (lower runs first). Built-in priorities: 0-100. Default: 100 */
  priority?: number | undefined;
}

/**
 * Configuration options for the remend function.
 * Options default to `true` unless noted otherwise.
 * Set an option to `false` to disable that specific completion.
 */
export interface RemendOptions {
  /** Complete bold formatting (e.g., `**text` → `**text**`) */
  bold?: boolean | undefined;
  /** Complete bold-italic formatting (e.g., `***text` → `***text***`) */
  boldItalic?: boolean | undefined;
  /**
   * End bare URLs at CJK punctuation when matching emphasis around them
   * (e.g., the `**` in `**https://example.com/**、` closes the bold), matching
   * `@streamdown/cjk`. Defaults to `false` — plain GFM links past it.
   */
  cjkAutolinkBoundary?: boolean | undefined;
  /** Escape > as comparison operators in list items (e.g., `- > 25` → `- \> 25`) */
  comparisonOperators?: boolean | undefined;
  /** Custom handlers to extend remend */
  handlers?: RemendHandler[] | undefined;
  /** Strip incomplete HTML tags at end of streaming text (e.g., `text <custom` → `text`) */
  htmlTags?: boolean | undefined;
  /** Complete images (e.g., `![alt](url` → `![alt](streamdown:incomplete-image)`) */
  images?: boolean | undefined;
  /** Complete inline code formatting (e.g., `` `code `` → `` `code` ``) */
  inlineCode?: boolean | undefined;
  /**
   * Complete inline KaTeX math (e.g., `$equation` → `$equation$`).
   * Defaults to `false` — single `$` is ambiguous with currency symbols.
   */
  inlineKatex?: boolean | undefined;
  /** Complete italic formatting (e.g., `*text` → `*text*` or `_text` → `_text_`) */
  italic?: boolean | undefined;
  /** Complete block KaTeX math (e.g., `$$equation` → `$$equation$$`) */
  katex?: boolean | undefined;
  /**
   * How to handle incomplete links:
   * - `'protocol'`: Use `streamdown:incomplete-link` placeholder URL (default)
   * - `'text-only'`: Display only the link text without any link markup
   */
  linkMode?: "protocol" | "text-only" | undefined;
  /** Complete links and images (e.g., `[text](url` → `[text](streamdown:incomplete-link)`) */
  links?: boolean | undefined;
  /**
   * Hold trailing, whitespace-delimited emphasis markers until content arrives.
   * Opt-in because a trailing marker can also be literal text. Disable after
   * streaming ends to reveal any remaining literal markers. Defaults to false.
   */
  pendingInlineMarkers?: boolean | undefined;
  /**
   * Hold a table at the end of the text until its delimiter row has a cell for
   * every column. Opt-in because a line that starts with a pipe can also be
   * text. Disable after streaming ends to reveal it. Defaults to false.
   */
  pendingTables?: boolean | undefined;
  /** Handle incomplete setext headings to prevent misinterpretation */
  setextHeadings?: boolean | undefined;
  /** Escape single ~ between word characters to prevent false strikethrough (e.g., `20~25` → `20\~25`) */
  singleTilde?: boolean | undefined;
  /** Complete strikethrough formatting (e.g., `~~text` → `~~text~~`) */
  strikethrough?: boolean | undefined;
}

const emptyListMarker = /^(?:[ \t]*>)*[ \t]*(?:[-+*]|\d+[.)])[ \t]+$/;

// Remove a single trailing space, but keep the one after an empty list marker
// and, when holding pending markers, the one that keeps a trailing marker
// literal (stripping it would expose a marker the next heal would hold)
const trimTrailingSpace = (text: string, options?: RemendOptions): string => {
  if (!text.endsWith(" ") || text.endsWith("  ")) {
    return text;
  }
  const lastLine = text.slice(text.lastIndexOf("\n") + 1);
  if (emptyListMarker.test(lastLine)) {
    return text;
  }
  const trimmed = text.slice(0, -1);
  if (
    options?.pendingInlineMarkers &&
    holdPendingInlineMarkers(trimmed, options) !== trimmed
  ) {
    return text;
  }
  return trimmed;
};

// Helper to check if an option is enabled (defaults to true)
const isEnabled = (option: boolean | undefined): boolean => option !== false;

// Helper to check if an opt-in option is enabled (defaults to false)
const isOptedIn = (option: boolean | undefined): boolean => option === true;

// Built-in handler priorities (0-100)
const PRIORITY = {
  SINGLE_TILDE: 0,
  COMPARISON_OPERATORS: 5,
  HTML_TAGS: 10,
  SETEXT_HEADINGS: 15,
  LINKS: 20,
  EMPHASIS: 30,
  INLINE_CODE: 50,
  KATEX: 70,
  INLINE_KATEX: 75,
  DEFAULT: 100,
} as const;

// Built-in handlers with their option keys and priorities
const builtInHandlers: Array<{
  handler: RemendHandler;
  optionKey: keyof Omit<
    RemendOptions,
    | "cjkAutolinkBoundary"
    | "handlers"
    | "linkMode"
    | "pendingInlineMarkers"
    | "pendingTables"
  >;
  earlyReturn?: (result: string) => boolean;
}> = [
  {
    handler: {
      name: "singleTilde",
      handle: handleSingleTildeEscape,
      priority: PRIORITY.SINGLE_TILDE,
    },
    optionKey: "singleTilde",
  },
  {
    handler: {
      name: "comparisonOperators",
      handle: handleComparisonOperators,
      priority: PRIORITY.COMPARISON_OPERATORS,
    },
    optionKey: "comparisonOperators",
  },
  {
    handler: {
      name: "htmlTags",
      handle: handleIncompleteHtmlTag,
      priority: PRIORITY.HTML_TAGS,
    },
    optionKey: "htmlTags",
  },
  {
    handler: {
      name: "setextHeadings",
      handle: handleIncompleteSetextHeading,
      priority: PRIORITY.SETEXT_HEADINGS,
    },
    optionKey: "setextHeadings",
  },
  {
    handler: {
      name: "links",
      handle: handleIncompleteLinksAndImages,
      priority: PRIORITY.LINKS,
    },
    optionKey: "links",
    earlyReturn: (result) =>
      result.endsWith("](streamdown:incomplete-link)") ||
      result.endsWith(`](${INCOMPLETE_IMAGE_PLACEHOLDER})`),
  },
  {
    handler: {
      name: "emphasis",
      handle: (text: string) => text,
      priority: PRIORITY.EMPHASIS,
    },
    optionKey: "italic",
  },
  {
    handler: {
      name: "inlineCode",
      handle: handleIncompleteInlineCode,
      priority: PRIORITY.INLINE_CODE,
    },
    optionKey: "inlineCode",
  },
  {
    handler: {
      name: "katex",
      handle: handleIncompleteBlockKatex,
      priority: PRIORITY.KATEX,
    },
    optionKey: "katex",
  },
  {
    handler: {
      name: "inlineKatex",
      handle: handleIncompleteInlineKatex,
      priority: PRIORITY.INLINE_KATEX,
    },
    optionKey: "inlineKatex",
  },
];

// Emphasis opened before an incomplete link wraps the link, so it still needs
// closers after the placeholder. Delimiters inside the link text can't pair
// with ones outside it, so the emphasis handler sees the link with its text
// replaced by "x".
const closeEmphasisAroundTrailingLink = (
  output: string,
  emphasisFlags: EmphasisFlags,
  options?: RemendOptions
): string => {
  // A code span or math left open in the link text would swallow the closers
  // and the placeholder on the next heal
  const scan = getScan(output);
  if (
    scan.openSpan ||
    inMathAt(scan, output.length - 1, emphasisFlags.inlineMath)
  ) {
    return output;
  }
  // The katex handlers run after the emphasis one and append their closers at
  // the end of the text. These closers would then come before them, and every
  // heal after that would add another set, so leave the math to them.
  if (
    (isEnabled(options?.katex) &&
      handleIncompleteBlockKatex(output) !== output) ||
    (isOptedIn(options?.inlineKatex) &&
      handleIncompleteInlineKatex(output) !== output)
  ) {
    return output;
  }
  const placeholder = output.endsWith(`](${INCOMPLETE_IMAGE_PLACEHOLDER})`)
    ? INCOMPLETE_IMAGE_PLACEHOLDER
    : "streamdown:incomplete-link";
  const closeIndex = output.length - placeholder.length - 3;
  const openIndex = findMatchingOpeningBracket(output, closeIndex);
  if (openIndex === -1) {
    return output;
  }
  const masked = `${output.slice(0, openIndex + 1)}x${output.slice(closeIndex)}`;
  const closed = handleIncompleteEmphasis(masked, emphasisFlags);
  const closers = closed.startsWith(masked) ? closed.slice(masked.length) : "";
  if (closers === "") {
    return output;
  }
  // An escaped or nested bracket in the link text makes the emphasis handler
  // read it differently than the mask does, so keep the closers only when it
  // agrees that nothing else in there is still open
  const healed = output + closers;
  return handleIncompleteEmphasis(healed, emphasisFlags) === healed
    ? healed
    : output;
};

// Also enable links handler when images option is enabled
const getEnabledBuiltInHandlers = (
  options?: RemendOptions
): Array<{
  handler: RemendHandler;
  earlyReturn?: (result: string) => boolean;
  finish?: (result: string) => string;
}> => {
  const linkMode: LinkMode = options?.linkMode ?? "protocol";
  const emphasisFlags: EmphasisFlags = {
    bold: isEnabled(options?.bold),
    boldItalic: isEnabled(options?.boldItalic),
    cjkAutolinkBoundary: isOptedIn(options?.cjkAutolinkBoundary),
    inlineCode: isEnabled(options?.inlineCode),
    inlineMath: isOptedIn(options?.inlineKatex),
    italic: isEnabled(options?.italic),
    strikethrough: isEnabled(options?.strikethrough),
  };

  const hasEmphasis =
    emphasisFlags.bold ||
    emphasisFlags.boldItalic ||
    emphasisFlags.italic ||
    emphasisFlags.strikethrough;

  return builtInHandlers
    .filter(({ handler, optionKey }) => {
      // Special case: links handler is enabled by either links or images option
      if (handler.name === "links") {
        return isEnabled(options?.links) || isEnabled(options?.images);
      }
      // Special case: emphasis is enabled by any of its options
      if (handler.name === "emphasis") {
        return hasEmphasis;
      }
      // Special case: inlineKatex is opt-in (defaults to false, unlike other options)
      if (handler.name === "inlineKatex") {
        return isOptedIn(options?.inlineKatex);
      }
      return isEnabled(options?.[optionKey]);
    })
    .map(({ handler, earlyReturn }) => {
      // Special case: wrap links handler to pass linkMode option
      if (handler.name === "links") {
        return {
          handler: {
            ...handler,
            handle: (text: string) =>
              handleIncompleteLinksAndImages(
                text,
                linkMode,
                emphasisFlags.inlineCode
              ),
          },
          // Only use early return for protocol mode (text-only won't end with the marker)
          earlyReturn: linkMode === "protocol" ? earlyReturn : undefined,
          finish: hasEmphasis
            ? (result: string) =>
                closeEmphasisAroundTrailingLink(result, emphasisFlags, options)
            : undefined,
        };
      }
      // Special case: wrap emphasis handler to pass its options
      if (handler.name === "emphasis") {
        return {
          handler: {
            ...handler,
            handle: (text: string) =>
              handleIncompleteEmphasis(text, emphasisFlags),
          },
          earlyReturn,
        };
      }
      return { handler, earlyReturn };
    });
};

// Whether the text ends with an unescaped backslash in prose
const isTrailingEscape = (text: string): boolean => {
  const last = text.length - 1;
  if (text[last] !== "\\" || isEscaped(text, last)) {
    return false;
  }
  const scan = getScan(text);
  return scan.regions[last] === REGION.PROSE && !inMathAt(scan, last);
};

// Parses markdown text and removes incomplete tokens to prevent partial rendering
const remend = (text: string, options?: RemendOptions): string => {
  if (!text || typeof text !== "string") {
    return text;
  }

  let input = text;
  if (options?.pendingTables) {
    input = holdPendingTable(input, options);
  }
  if (options?.pendingInlineMarkers) {
    input = holdPendingInlineMarkers(input, options);
  }
  // Remove trailing whitespace if it's not a double space
  const result = trimTrailingSpace(input, options);

  // Get enabled built-in handlers
  const enabledBuiltIns = getEnabledBuiltInHandlers(options);

  // Combine with custom handlers (default priority: 100)
  const customHandlers = (options?.handlers ?? []).map((h) => ({
    handler: { ...h, priority: h.priority ?? PRIORITY.DEFAULT },
    earlyReturn: undefined,
    finish: undefined,
  }));

  // Merge and sort by priority
  // Priority is always set: built-ins have explicit priority, customs get default at line 252
  const allHandlers = [...enabledBuiltIns, ...customHandlers].sort(
    (a, b) => (a.handler.priority ?? 0) - (b.handler.priority ?? 0)
  );

  const runHandlers = (input: string): string => {
    let output = input;
    // Execute handlers in priority order
    for (const { handler, earlyReturn, finish } of allHandlers) {
      output = handler.handle(output);

      // Check for early return condition (e.g., incomplete link marker)
      if (earlyReturn?.(output)) {
        return finish ? finish(output) : output;
      }
    }

    // A handler that removes a trailing fragment can expose a trailing space
    // (e.g. dropping an incomplete image). Strip it the same way the input
    // was stripped, so healed output re-heals to itself.
    return trimTrailingSpace(output, options);
  };

  try {
    if (!isTrailingEscape(result)) {
      return runHandlers(result);
    }

    // A trailing backslash escapes whatever follows it, so a closer appended
    // after it would render as text. Heal with the backslash escaped, which
    // keeps it literal without changing how the markers before it flank.
    const escaped = `${result}\\`;
    const healed = runHandlers(escaped);
    return healed === escaped ? result : healed;
  } finally {
    clearScanCache();
  }
};

export default remend;
