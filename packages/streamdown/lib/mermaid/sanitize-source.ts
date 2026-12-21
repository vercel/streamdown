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
// escapes all need a backslash; HTML references need `&#`).
// ---------------------------------------------------------------------------

const UNSAFE_CSS_REGEX = /url\s*\(|image-set|@import|\\|&#/i;
// Mermaid's `encodeEntities` also rewrites `#\w+;` (such as `#40;` or `#117;`)
// in diagram statements into HTML entities (`&#40;`), which can spell `url(`.
const UNSAFE_STYLE_CSS_REGEX = /url\s*\(|image-set|@import|\\|&#|#\w+;/i;
const FRONTMATTER_REGEX =
  /^\s*-{3}[^\S\r\n]*[\n\r][\s\S]*?[\n\r]-{3}\s*(?:[\n\r]|$)/;
const DIRECTIVE_REGEX = /%%\{[\s\S]*?(?:\}%%|$)/g;
const STYLE_STATEMENT_REGEX =
  /(^|;)([^\S\r\n]*(?:style|classDef|linkStyle)\b[^\r\n]*)/gim;

const removeUnsafeCss = (source: string): string => {
  const dropIfUnsafe = (unit: string) =>
    UNSAFE_CSS_REGEX.test(unit) ? "" : unit;
  return source
    .replace(FRONTMATTER_REGEX, dropIfUnsafe)
    .replace(DIRECTIVE_REGEX, dropIfUnsafe)
    .replace(
      STYLE_STATEMENT_REGEX,
      (match, prefix: string, statement: string) =>
        UNSAFE_STYLE_CSS_REGEX.test(statement) ? prefix : match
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
const COMMENT_LINE_REGEX = /^\s*%%(?!\{)[^\n]*\n?/gm;
const DIRECTIVE_OPEN = "%%{";
const DIRECTIVE_CLOSE = "}%%";

const isStandaloneDirective = (
  source: string,
  start: number,
  end: number
): boolean => {
  const lineStart = source.lastIndexOf("\n", start - 1) + 1;
  for (let i = lineStart; i < start; i += 1) {
    if (!HORIZONTAL_SPACE_REGEX.test(source[i])) {
      return false;
    }
  }
  const lineEnd = source.indexOf("\n", end);
  const limit = lineEnd === -1 ? source.length : lineEnd;
  for (let i = end; i < limit; i += 1) {
    if (!HORIZONTAL_SPACE_REGEX.test(source[i])) {
      return false;
    }
  }
  return true;
};

const stripInlineDirectives = (source: string): string => {
  let current = source;
  for (;;) {
    let next = "";
    let cursor = 0;
    let changed = false;
    let start = current.indexOf(DIRECTIVE_OPEN);
    while (start !== -1) {
      const close = current.indexOf(
        DIRECTIVE_CLOSE,
        start + DIRECTIVE_OPEN.length
      );
      const end =
        close === -1 ? current.length : close + DIRECTIVE_CLOSE.length;
      if (!isStandaloneDirective(current, start, end)) {
        next += current.slice(cursor, start);
        cursor = end;
        changed = true;
      }
      start = current.indexOf(DIRECTIVE_OPEN, end);
    }
    if (!changed) {
      return current;
    }
    current = next + current.slice(cursor);
  }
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
