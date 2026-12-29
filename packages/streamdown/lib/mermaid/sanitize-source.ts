import type { UrlResolver } from "./harden";

// Mermaid measures a diagram in a temporary element inside `document.body`,
// and the image shape (`A@{ img: "..." }`) loads its image with `new Image()`
// while `mermaid.render()` is still running. Disallowed URLs must therefore be
// removed from the source before it is handed to Mermaid; cleaning the SVG
// afterwards is too late. HTML labels are turned off while a policy is active
// (see `render.ts`), so tags in labels render as text and need no parsing here.

// ---------------------------------------------------------------------------
// CSS: frontmatter and `%%{init}%%` config (`themeCSS`, theme variables, ...)
// and style statements end up in the diagram's CSS. Any unit that could spell
// a URL request is dropped whole, including escaped forms (CSS, JSON and YAML
// escapes all need a backslash; HTML references need `&#`). Mermaid's
// `decodeEntities` turns its own `ﬂ°` markers into `&` in the final SVG, so
// literal markers (`ﬂ°°40¶ß` becomes `&#40;`) are unsafe too.
// ---------------------------------------------------------------------------

const UNSAFE_CSS_REGEX = /url\s*\(|image-set|@import|\\|&#|\uFB02\u00B0/i;
// Mermaid's `encodeEntities` rewrites `#name;` and `#123;` in diagram text
// into the HTML references `&name;` and `&#123;`, which can spell `url(`
// (`#40;`, `#117;`, `#lpar;`). Before that, it drops the last `;` of a
// `style` or `classDef` line with a `:...#` value, so `style A fill:#111;`
// stays a color. Other hex colors only name harmless entities: code points
// above ASCII (`#333;`) or non-ASCII named entities (`#acE;`).
const MERMAID_ENTITY_REGEX = /#(\w+);/g;
const NUMERIC_ENTITY_REGEX = /^\d+$/;
const HEX_COLOR_REGEX = /^(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;
const MERMAID_SEMICOLON_KEYWORDS = ["style", "classDef"];
// JavaScript's `.` stops at these, so Mermaid's line differs from ours.
const LINE_SEPARATOR_REGEX = /[\u2028\u2029]/;
const WHITESPACE_REGEX = /\s/;
const FRONTMATTER_REGEX =
  /^\s*-{3}[^\S\r\n]*[\n\r][\s\S]*?[\n\r]-{3}\s*(?:[\n\r]|$)/;
const DIRECTIVE_REGEX = /%%\{[\s\S]*?(?:\}%%|$)/g;
// Leading whitespace excludes every line terminator (`\r\n\u2028\u2029`), so
// multiline `^` cannot restart inside a whitespace run and rescan it
// quadratically.
const STYLE_STATEMENT_REGEX =
  /(^|;)([^\S\r\n\u2028\u2029]*(?:style|classDef|linkStyle)\b[^\r\n]*)/gim;

// Index of the `;` that Mermaid's `/style.*:\S*#.*;/` and
// `/classDef.*:\S*#.*;/` replacements drop from a single-line statement, found
// in one pass instead of with those backtracking patterns. Returns -1 when
// unsure, so every `#...;` is checked (fail closed).
const findMermaidDroppedSemicolon = (statement: string): number => {
  const last = statement.lastIndexOf(";");
  if (last === -1 || LINE_SEPARATOR_REGEX.test(statement)) {
    return -1;
  }
  for (const keyword of MERMAID_SEMICOLON_KEYWORDS) {
    const start = statement.indexOf(keyword);
    if (start === -1) {
      continue;
    }
    let afterColon = false;
    for (let i = start + keyword.length; i < last; i += 1) {
      const character = statement[i];
      if (character === ":") {
        afterColon = true;
      } else if (character === "#" && afterColon) {
        return last;
      } else if (WHITESPACE_REGEX.test(character)) {
        afterColon = false;
      }
    }
  }
  return -1;
};

const isUnsafeStyleStatement = (statement: string): boolean => {
  if (UNSAFE_CSS_REGEX.test(statement)) {
    return true;
  }
  const dropped = findMermaidDroppedSemicolon(statement);
  const encoded =
    dropped === -1
      ? statement
      : statement.slice(0, dropped) + statement.slice(dropped + 1);
  for (const [, name] of encoded.matchAll(MERMAID_ENTITY_REGEX)) {
    if (
      NUMERIC_ENTITY_REGEX.test(name)
        ? Number(name) < 128
        : !HEX_COLOR_REGEX.test(name)
    ) {
      return true;
    }
  }
  return false;
};

const removeUnsafeCss = (source: string): string => {
  const dropIfUnsafe = (unit: string) =>
    UNSAFE_CSS_REGEX.test(unit) ? "" : unit;
  return source
    .replace(FRONTMATTER_REGEX, dropIfUnsafe)
    .replace(DIRECTIVE_REGEX, dropIfUnsafe)
    .replace(
      STYLE_STATEMENT_REGEX,
      (match, prefix: string, statement: string) =>
        isUnsafeStyleStatement(statement) ? prefix : match
    );
};

// ---------------------------------------------------------------------------
// Shape metadata: `A@{ shape: image, img: "https://..." }`
// ---------------------------------------------------------------------------

const SHAPE_METADATA_START = "@{";
// YAML features that could hide or alias an `img` key or value
const UNSAFE_YAML_REGEX = /[\\&*!?|>{}[\]]|<</;
// YAML double-quoted escapes that can spell `i`, `m`, `g` (`\x`, `\u`, `\U`) or
// join them across a line break (`\<newline>`). Other escapes (`\n`, `\"`, ...)
// cannot spell `img`.
const IMG_ESCAPE_REGEX = /\\[xuU\n]/;
const UNSAFE_REWRITE_REGEX = /["\n]/;
const IMG_KEY_REGEX = /(^|[\s,])(["']?)img\2\s*:\s*/g;
const SCALAR_END_REGEX = /[,\n#]/;
const HORIZONTAL_SPACE_REGEX = /[^\S\n]/;

// Read each scalar once. In particular, do not pair a lazy plain-scalar match
// with a whitespace lookahead: each space would rescan the remaining suffix.
const readImageScalar = (
  metadata: string,
  start: number
): { url: string; end: number } | null => {
  const quote = metadata[start];
  let end = start;
  if (quote === '"' || quote === "'") {
    end += 1;
    while (
      end < metadata.length &&
      metadata[end] !== quote &&
      metadata[end] !== "\n"
    ) {
      end += 1;
    }
    if (metadata[end] !== quote) {
      return null;
    }
    const url = metadata.slice(start + 1, end);
    end += 1;
    let boundary = end;
    while (
      boundary < metadata.length &&
      HORIZONTAL_SPACE_REGEX.test(metadata[boundary])
    ) {
      boundary += 1;
    }
    return boundary === metadata.length ||
      SCALAR_END_REGEX.test(metadata[boundary])
      ? { url, end }
      : null;
  }
  while (end < metadata.length && !SCALAR_END_REGEX.test(metadata[end])) {
    end += 1;
  }
  const url = metadata.slice(start, end).trimEnd();
  return url ? { url, end: start + url.length } : null;
};

/**
 * Return the metadata with every `img` URL checked (and rewritten as the
 * policy would rewrite it), or `null` when the block has to be dropped.
 * Anything that cannot be read with certainty is dropped (fail closed).
 */
const sanitizeShapeMetadata = (
  metadata: string,
  resolver: UrlResolver
): string | null => {
  if (!metadata.includes("img")) {
    // An escaped or line-continued double-quoted scalar could still spell `img`
    // (as an implicit key, explicit `?` key, or `&`/`*` anchor alias).
    return IMG_ESCAPE_REGEX.test(metadata) ? null : metadata;
  }
  if (UNSAFE_YAML_REGEX.test(metadata)) {
    return null;
  }
  let sanitized = "";
  let cursor = 0;
  IMG_KEY_REGEX.lastIndex = 0;
  let key = IMG_KEY_REGEX.exec(metadata);
  while (key) {
    const before = metadata.slice(cursor, key.index);
    if (before.includes("img")) {
      return null;
    }
    const scalar = readImageScalar(metadata, IMG_KEY_REGEX.lastIndex);
    const resolved = scalar?.url ? resolver.image(scalar.url) : null;
    if (!scalar || resolved === null || UNSAFE_REWRITE_REGEX.test(resolved)) {
      return null;
    }
    sanitized += `${before}${key[1]}img: ${JSON.stringify(resolved)}`;
    cursor = scalar.end;
    IMG_KEY_REGEX.lastIndex = scalar.end;
    key = IMG_KEY_REGEX.exec(metadata);
  }
  const tail = metadata.slice(cursor);
  // Every `img` outside a checked image scalar must fail closed
  return tail.includes("img") ? null : sanitized + tail;
};

const findLastMetadataEnds = (source: string): [number, number] => {
  // Like Mermaid's lexer, only double quotes protect a closing brace.
  // A closing brace can end an opener only if both have the same absolute
  // double-quote parity. Find the last brace of each parity once so an
  // unfinished opener can be skipped without rescanning the remaining source.
  const lastEnd: [number, number] = [-1, -1];
  let parity = 0;
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '"') {
      parity = 1 - parity;
    } else if (source[index] === "}") {
      lastEnd[parity] = index;
    }
  }

  return lastEnd;
};

const sanitizeShapeData = (source: string, resolver: UrlResolver): string => {
  const lastEnd = findLastMetadataEnds(source);
  let result = "";
  let cursor = 0;
  let start = -1;
  let startParity = 0;
  let parity = 0;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') {
      parity = 1 - parity;
    }
    if (start === -1) {
      if (
        character === "@" &&
        source[index + 1] === "{" &&
        lastEnd[parity] > index
      ) {
        start = index;
        startParity = parity;
      }
      continue;
    }
    if (character !== "}" || parity !== startParity) {
      continue;
    }
    const metadata = source.slice(start + SHAPE_METADATA_START.length, index);
    const sanitized = sanitizeShapeMetadata(metadata, resolver);
    if (sanitized !== metadata) {
      // A dropped block leaves a plain node
      result += source.slice(cursor, start);
      result +=
        sanitized === null ? "" : `${SHAPE_METADATA_START}${sanitized}}`;
      cursor = index + 1;
    }
    start = -1;
  }
  return result + source.slice(cursor);
};

// Mermaid drops comment lines and strips `%%{...}%%` directives anywhere in
// the text before parsing. A quote or brace in a comment must not change how
// later lines are read, and a benign mid-line directive (`A@%%{init:{}}%%{`)
// must not split `@{`, `img:`, or `url(`. Standalone full-line directives
// (such as `%%{init: {"theme": "dark"}}%%`) are kept for `removeUnsafeCss`.
const LINE_ENDING_REGEX = /\r\n?/g;
// Leading whitespace excludes every line terminator (`\r\n\u2028\u2029`), so
// multiline `^` cannot restart inside a run of blank lines and rescan it
// quadratically.
const COMMENT_LINE_REGEX = /^[^\S\r\n\u2028\u2029]*%%(?!\{)[^\n]*\n?/gm;
const DIRECTIVE_CLOSE = "}%%";

const isHorizontalSpace = (character: string): boolean =>
  HORIZONTAL_SPACE_REGEX.test(character);

// One left-to-right pass. Kept text goes into `output`; a directive is
// recognized when the output ends with `%%{`, so one formed by dropping a
// directive between `%` and `%{` (or `%%` and `{`) is caught right away
// without rescanning the source.
const stripInlineDirectives = (source: string): string => {
  const output: string[] = [];
  // Whether the output since its last line break is only horizontal space,
  // recorded for every output length so popping `%%{` restores it.
  const blankLine: boolean[] = [true];
  const push = (character: string) => {
    output.push(character);
    blankLine.push(
      character === "\n" ||
        (blankLine.at(-1) === true && isHorizontalSpace(character))
    );
  };
  let index = 0;
  while (index < source.length) {
    push(source[index]);
    index += 1;
    const length = output.length;
    if (
      output[length - 1] !== "{" ||
      output[length - 2] !== "%" ||
      output[length - 3] !== "%"
    ) {
      continue;
    }
    const start = length - 3;
    const close = source.indexOf(DIRECTIVE_CLOSE, index);
    const end = close === -1 ? source.length : close + DIRECTIVE_CLOSE.length;
    let lineEnd = end;
    while (lineEnd < source.length && isHorizontalSpace(source[lineEnd])) {
      lineEnd += 1;
    }
    const standalone =
      blankLine[start] &&
      (lineEnd === source.length || source[lineEnd] === "\n");
    if (standalone) {
      // Kept for `removeUnsafeCss`; it ends its line, so nothing can join it
      for (; index < lineEnd; index += 1) {
        push(source[index]);
      }
    } else {
      output.length = start;
      blankLine.length = start + 1;
      index = end;
    }
  }
  return output.join("");
};

/**
 * Remove or rewrite every URL in diagram source that the policy disallows and
 * that Mermaid would request while rendering.
 */
export const sanitizeMermaidSource = (
  source: string,
  resolver: UrlResolver
): string =>
  sanitizeShapeData(
    removeUnsafeCss(
      stripInlineDirectives(
        source.replace(LINE_ENDING_REGEX, "\n").replace(COMMENT_LINE_REGEX, "")
      )
    ),
    resolver
  );
