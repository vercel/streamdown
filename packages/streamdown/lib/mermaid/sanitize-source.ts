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
        UNSAFE_CSS_REGEX.test(statement) ? prefix : match
    );
};

// ---------------------------------------------------------------------------
// Shape metadata: `A@{ shape: image, img: "https://..." }`
// ---------------------------------------------------------------------------

const SHAPE_METADATA_START = "@{";
// YAML features that could hide or alias an `img` key or value
const UNSAFE_YAML_REGEX = /[\\&*!?|>{}[\]]|<</;
const ESCAPED_KEY_REGEX = /"[^"\n]*\\[^"\n]*"\s*:/;
const IMG_SUBSTRING_REGEX = /img/g;
const UNSAFE_REWRITE_REGEX = /["\n]/;
const IMG_ENTRY_REGEX =
  /(^|[\s,])(["']?)img\2\s*:\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^\s,#"'][^,\n#]*?))(?=[^\S\n]*(?:,|\n|#|$))/g;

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
    // An escaped quoted key could still spell `img`
    return ESCAPED_KEY_REGEX.test(metadata) ? null : metadata;
  }
  if (UNSAFE_YAML_REGEX.test(metadata)) {
    return null;
  }
  let entries = 0;
  let blocked = false;
  const sanitized = metadata.replace(
    IMG_ENTRY_REGEX,
    (
      _match,
      prefix: string,
      _quote: string,
      doubleQuoted?: string,
      singleQuoted?: string,
      plain?: string
    ) => {
      entries += 1;
      const url = doubleQuoted ?? singleQuoted ?? plain?.trim() ?? "";
      const resolved = url ? resolver.image(url) : null;
      if (resolved === null || UNSAFE_REWRITE_REGEX.test(resolved)) {
        blocked = true;
        return "";
      }
      return `${prefix}img: ${JSON.stringify(resolved)}`;
    }
  );
  // Every `img` must have been an entry we checked
  const occurrences = metadata.match(IMG_SUBSTRING_REGEX)?.length ?? 0;
  return blocked || entries !== occurrences ? null : sanitized;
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

// Mermaid drops comment lines before it parses a diagram, so a quote or brace
// in a comment must not change how the lines after it are read here.
const LINE_ENDING_REGEX = /\r\n?/g;
const COMMENT_LINE_REGEX = /^\s*%%(?!\{)[^\n]*\n?/gm;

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
      source.replace(LINE_ENDING_REGEX, "\n").replace(COMMENT_LINE_REGEX, "")
    ),
    resolver
  );
