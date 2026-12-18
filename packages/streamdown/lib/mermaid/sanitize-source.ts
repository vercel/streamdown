import { decodeEntities, decodeFully, unescapeYamlString } from "./decode";
import { PRESENTATION_ATTRIBUTES, type UrlResolver } from "./harden";

// Mermaid measures a diagram in a temporary element inside `document.body`, so
// an image, stylesheet or other subresource in the finished SVG is requested
// while `mermaid.render()` is still running. Disallowed URLs must therefore be
// removed from the diagram source before it is handed to Mermaid.

// ---------------------------------------------------------------------------
// CSS (`style` attributes, <style>, style/classDef lines, init directives)
// ---------------------------------------------------------------------------

const CSS_FUNCTION_REGEX =
  /(?:^|[^\w-])(?:-(?:webkit|moz|o|ms)-)?(url|src|image-set|image|cross-fade)\s*\(/gi;
const CSS_AT_RULE_REGEX = /@(?:import|namespace)\b/i;
const WHITESPACE_REGEX = /\s/;

const readCssArgument = (css: string, start: number): string => {
  let index = start;
  while (index < css.length && WHITESPACE_REGEX.test(css[index])) {
    index += 1;
  }
  const quote = css[index];
  if (quote === '"' || quote === "'") {
    const end = css.indexOf(quote, index + 1);
    return css.slice(index + 1, end === -1 ? css.length : end).trim();
  }
  const end = css.indexOf(")", index);
  return css.slice(index, end === -1 ? css.length : end).trim();
};

const isAllowedCssUrl = (url: string, resolver: UrlResolver): boolean => {
  if (url.startsWith("#")) {
    return true;
  }
  const resolved = resolver.image(url);
  // A rewritten URL cannot be written back into CSS here, so the original
  // would be requested instead of the rewrite.
  return resolved !== null && (!resolver.transforms || resolved === url);
};

const hasDisallowedCssUrl = (css: string, resolver: UrlResolver): boolean => {
  if (CSS_AT_RULE_REGEX.test(css)) {
    return true;
  }
  for (const match of css.matchAll(CSS_FUNCTION_REGEX)) {
    if (match[1].toLowerCase() !== "url") {
      // image(), image-set(), src() and cross-fade() carry URLs in forms
      // that are not worth parsing; they are not used by diagrams.
      return true;
    }
    const url = readCssArgument(css, match.index + match[0].length);
    if (!isAllowedCssUrl(url, resolver)) {
      return true;
    }
  }
  return false;
};

/** Whether CSS text, however it is escaped, requests a disallowed URL. */
const isUnsafeCss = (css: string, resolver: UrlResolver): boolean =>
  hasDisallowedCssUrl(css, resolver) ||
  hasDisallowedCssUrl(decodeFully(css), resolver);

const FRONTMATTER_REGEX =
  /^\s*-{3}[^\S\r\n]*[\n\r][\s\S]*?[\n\r]-{3}\s*(?:[\n\r]|$)/;
const DIRECTIVE_REGEX = /%%\{[\s\S]*?(?:\}%%|$)/g;
const STYLE_STATEMENT_REGEX =
  /(^|;)([^\S\r\n]*(?:style|classDef|linkStyle)\b[^\r\n]*)/gim;

// Configuration (frontmatter, `%%{init}%%`) can inject CSS through `themeCSS`,
// `fontFamily` or theme variables; style statements carry CSS as well. These
// are dropped whole when they request a disallowed URL.
const removeUnsafeCssUnits = (
  source: string,
  resolver: UrlResolver
): string => {
  const dropIfUnsafe = (unit: string) =>
    isUnsafeCss(unit, resolver) ? "" : unit;
  return source
    .replace(FRONTMATTER_REGEX, dropIfUnsafe)
    .replace(DIRECTIVE_REGEX, dropIfUnsafe)
    .replace(
      STYLE_STATEMENT_REGEX,
      (match, prefix: string, statement: string) =>
        isUnsafeCss(statement, resolver) ? prefix : match
    );
};

// ---------------------------------------------------------------------------
// Shape metadata: `A@{ img: "https://...", label: "..." }`
// ---------------------------------------------------------------------------

const SHAPE_METADATA_START = "@{";
const PLAIN_KEY_REGEX = /^[A-Za-z_][\w-]*$/;
const NON_SCALAR_START_REGEX = /^[[{&*!|>%@`]/;
const COMMENT_REGEX = /\s#.*$/;
const LEADING_WHITESPACE_REGEX = /^\s*/;
const UNSAFE_REWRITE_REGEX = /["}\\\r\n]/;

interface ShapeEntry {
  key: string;
  text: string;
  value: string | null;
}

/** Index of the `}` that closes shape metadata, mirroring Mermaid's lexer. */
const findShapeMetadataEnd = (source: string, from: number): number => {
  let inString = false;
  for (let index = from; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') {
      inString = !inString;
    } else if (character === "}" && !inString) {
      return index;
    }
  }
  return -1;
};

/**
 * Split metadata into entries at top-level commas (single line, a YAML flow
 * mapping) or newlines (a YAML block mapping). Returns `null` for anything
 * that is not a flat list of entries, so callers can fail closed.
 */
const splitShapeEntries = (metadata: string): string[] | null => {
  const isFlow = !metadata.includes("\n");
  const separator = isFlow ? "," : "\n";
  const entries: string[] = [];
  let quote: string | null = null;
  let start = 0;
  for (let index = 0; index < metadata.length; index += 1) {
    const character = metadata[index];
    if (quote) {
      if (character === quote) {
        // YAML escapes a single quote inside single quotes by doubling it
        if (quote === "'" && metadata[index + 1] === "'") {
          index += 1;
        } else {
          quote = null;
        }
      }
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (isFlow && (character === "{" || character === "[")) {
      return null;
    } else if (character === separator) {
      entries.push(metadata.slice(start, index));
      start = index + 1;
    }
  }
  if (quote) {
    return null;
  }
  entries.push(metadata.slice(start));
  return entries;
};

const readQuoted = (text: string): { rest: string; value: string } | null => {
  const quote = text[0];
  let index = 1;
  while (index < text.length) {
    if (text[index] === quote) {
      if (quote === "'" && text[index + 1] === "'") {
        index += 2;
        continue;
      }
      const inner = text.slice(1, index);
      return {
        value:
          quote === '"'
            ? unescapeYamlString(inner)
            : inner.replaceAll("''", "'"),
        rest: text.slice(index + 1),
      };
    }
    index += quote === '"' && text[index] === "\\" ? 2 : 1;
  }
  return null;
};

const parseScalar = (text: string): string | null => {
  if (text.startsWith('"') || text.startsWith("'")) {
    const quoted = readQuoted(text);
    return quoted && quoted.rest.replace(COMMENT_REGEX, "").trim() === ""
      ? quoted.value
      : null;
  }
  const plain = text.replace(COMMENT_REGEX, "").trim();
  return plain === "" || NON_SCALAR_START_REGEX.test(plain) ? null : plain;
};

const parseShapeEntry = (text: string): ShapeEntry | "skip" | null => {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed.startsWith("#")) {
    return "skip";
  }
  let key: string;
  let rest: string;
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const quoted = readQuoted(trimmed);
    if (!quoted) {
      return null;
    }
    key = quoted.value;
    rest = quoted.rest.trimStart();
  } else {
    const colon = trimmed.indexOf(":");
    if (colon === -1) {
      return null;
    }
    key = trimmed.slice(0, colon).trim();
    rest = trimmed.slice(colon);
    if (!PLAIN_KEY_REGEX.test(key)) {
      return null;
    }
  }
  if (!rest.startsWith(":")) {
    return null;
  }
  return { key, text, value: parseScalar(rest.slice(1).trim()) };
};

const toQuotedScalar = (value: string): string | null =>
  UNSAFE_REWRITE_REGEX.test(value) ? null : JSON.stringify(value);

/**
 * Check one entry. Returns its (possibly rewritten) text, or `null` when it
 * has to be removed.
 */
const sanitizeShapeEntry = (
  entry: ShapeEntry,
  resolver: UrlResolver,
  sanitizeLabel: (text: string) => string
): string | null => {
  const indent = LEADING_WHITESPACE_REGEX.exec(entry.text)?.[0] ?? "";
  if (entry.key === "img") {
    if (entry.value === null) {
      return null;
    }
    const resolved = resolver.image(entry.value);
    if (resolved === null) {
      return null;
    }
    if (resolved === entry.value) {
      return entry.text;
    }
    const quoted = toQuotedScalar(resolved);
    return quoted === null ? null : `${indent}img: ${quoted}`;
  }
  // YAML escapes (`\n`, `\x3c`, `\"`) can spell tags that the raw text hides
  if (
    entry.value === null ||
    !(entry.value.includes("<") || entry.text.includes("\\"))
  ) {
    return entry.text;
  }
  const label = sanitizeLabel(entry.value);
  if (label === entry.value) {
    return entry.text;
  }
  const quoted = toQuotedScalar(label);
  return quoted === null ? null : `${indent}${entry.key}: ${quoted}`;
};

const sanitizeShapeMetadata = (
  metadata: string,
  resolver: UrlResolver,
  sanitizeLabel: (text: string) => string
): string | null => {
  const segments = splitShapeEntries(metadata);
  if (!segments) {
    return null;
  }
  const kept: string[] = [];
  let changed = false;
  for (const segment of segments) {
    const entry = parseShapeEntry(segment);
    if (entry === null) {
      return null;
    }
    if (entry === "skip") {
      kept.push(segment);
      continue;
    }
    const text = sanitizeShapeEntry(entry, resolver, sanitizeLabel);
    changed ||= text !== segment;
    if (text !== null) {
      kept.push(text);
    }
  }
  if (!changed) {
    return metadata;
  }
  const hasEntries = kept.some((text) => text.trim() !== "");
  return hasEntries ? kept.join(metadata.includes("\n") ? "\n" : ",") : "";
};

const sanitizeShapeData = (
  source: string,
  resolver: UrlResolver,
  sanitizeLabel: (text: string) => string
): string => {
  let result = "";
  let cursor = 0;
  let start = source.indexOf(SHAPE_METADATA_START);
  while (start !== -1) {
    const bodyStart = start + SHAPE_METADATA_START.length;
    const end = findShapeMetadataEnd(source, bodyStart);
    if (end === -1) {
      // An unfinished block must not hide a later one: keep looking
      start = source.indexOf(SHAPE_METADATA_START, bodyStart);
      continue;
    }
    const metadata = source.slice(bodyStart, end);
    const sanitized = sanitizeShapeMetadata(metadata, resolver, sanitizeLabel);
    if (sanitized !== metadata) {
      result += source.slice(cursor, start);
      // Without entries the shape is plain: drop the whole block
      result +=
        sanitized === null || sanitized.trim() === ""
          ? ""
          : `${SHAPE_METADATA_START}${sanitized}}`;
      cursor = end + 1;
    }
    start = source.indexOf(SHAPE_METADATA_START, end + 1);
  }
  return result + source.slice(cursor);
};

// ---------------------------------------------------------------------------
// HTML tags in labels
// ---------------------------------------------------------------------------

const TAG_START_REGEX = /[a-z]/i;
const TAG_NAME_END_REGEX = /[\s/>]/;
const ATTRIBUTE_NAME_END_REGEX = /[\s/>=]/;
const UNQUOTED_VALUE_END_REGEX = /[\s>]/;
const SAFE_REWRITE_REGEX = /^[^\s"'<>`]+$/;
const AMPERSAND_REGEX = /&/g;
const MERMAID_ENTITY_REGEX = /#\w+;/;
const SRCSET_URL_REGEX = /\S+/;

const FRAGMENT_URL_ATTRIBUTES = new Set(["href", "xlink:href"]);
const URL_ATTRIBUTES = new Set([
  "src",
  "poster",
  "background",
  "lowsrc",
  "dynsrc",
]);
const SRCSET_ATTRIBUTES = new Set(["srcset", "imagesrcset"]);
const LINK_TAGS = new Set(["a", "area"]);
const IMAGE_TAGS = new Set(["img", "image", "feimage", "picture", "source"]);
const CSS_ATTRIBUTES = new Set<string>(["style", ...PRESENTATION_ATTRIBUTES]);

interface Attribute {
  end: number;
  name: string;
  start: number;
  value: string;
  valueEnd: number;
  valueStart: number;
}

interface StartTag {
  attributes: Attribute[];
  end: number;
  name: string;
  start: number;
  terminated: boolean;
}

const skipWhile = (
  source: string,
  from: number,
  test: (character: string) => boolean
): number => {
  let index = from;
  while (index < source.length && test(source[index])) {
    index += 1;
  }
  return index;
};

const skipUntil = (source: string, from: number, end: RegExp): number =>
  skipWhile(source, from, (character) => !end.test(character));

const parseAttributeValue = (
  source: string,
  from: number
): {
  end: number;
  terminated: boolean;
  valueEnd: number;
  valueStart: number;
} => {
  const quote = source[from];
  if (quote === '"' || quote === "'") {
    const close = source.indexOf(quote, from + 1);
    return close === -1
      ? {
          end: source.length,
          terminated: false,
          valueStart: from + 1,
          valueEnd: source.length,
        }
      : {
          end: close + 1,
          terminated: true,
          valueStart: from + 1,
          valueEnd: close,
        };
  }
  const end = skipUntil(source, from, UNQUOTED_VALUE_END_REGEX);
  return { end, terminated: true, valueStart: from, valueEnd: end };
};

/** Tokenize a start tag the way an HTML parser does. */
const parseStartTag = (source: string, start: number): StartTag => {
  const nameEnd = skipUntil(source, start + 1, TAG_NAME_END_REGEX);
  const tag: StartTag = {
    attributes: [],
    end: source.length,
    name: source.slice(start + 1, nameEnd).toLowerCase(),
    start,
    terminated: false,
  };
  let index = nameEnd;
  while (index < source.length) {
    index = skipWhile(
      source,
      index,
      (character) => character === "/" || WHITESPACE_REGEX.test(character)
    );
    if (source[index] === ">") {
      tag.end = index + 1;
      tag.terminated = true;
      return tag;
    }
    const attributeStart = index;
    const attributeNameEnd = skipUntil(
      source,
      index + 1,
      ATTRIBUTE_NAME_END_REGEX
    );
    index = skipWhile(source, attributeNameEnd, (c) =>
      WHITESPACE_REGEX.test(c)
    );
    const attribute: Attribute = {
      name: source.slice(attributeStart, attributeNameEnd).toLowerCase(),
      start: attributeStart,
      end: attributeNameEnd,
      value: "",
      valueStart: attributeNameEnd,
      valueEnd: attributeNameEnd,
    };
    if (source[index] === "=") {
      index = skipWhile(source, index + 1, (c) => WHITESPACE_REGEX.test(c));
      const value = parseAttributeValue(source, index);
      attribute.value = source.slice(value.valueStart, value.valueEnd);
      attribute.valueStart = value.valueStart;
      attribute.valueEnd = value.valueEnd;
      attribute.end = value.end;
      index = value.end;
      if (!value.terminated) {
        tag.attributes.push(attribute);
        return tag;
      }
    }
    tag.attributes.push(attribute);
  }
  return tag;
};

type UrlCheck =
  | { type: "keep" }
  | { type: "block" }
  | { type: "rewrite"; value: string };

const BLOCK: UrlCheck = { type: "block" };
const KEEP: UrlCheck = { type: "keep" };

const resolveTagUrl = (
  url: string,
  resolver: UrlResolver,
  allowFragment: boolean
): string | null => {
  const trimmed = url.trim();
  if (trimmed === "" || (allowFragment && trimmed.startsWith("#"))) {
    return url;
  }
  return resolver.image(url);
};

const checkUrlAttribute = (
  value: string,
  resolver: UrlResolver,
  allowFragment: boolean
): UrlCheck => {
  const spellings = [
    ...new Set([value, decodeEntities(value), decodeFully(value)]),
  ];
  const resolved = spellings.map((url) =>
    resolveTagUrl(url, resolver, allowFragment)
  );
  if (resolved.some((url) => url === null)) {
    return BLOCK;
  }
  if (spellings.length > 1) {
    // Encoded spellings cannot be rewritten reliably
    return resolver.transforms &&
      resolved.some((url, index) => url !== spellings[index])
      ? BLOCK
      : KEEP;
  }
  const [url] = resolved;
  if (url === value) {
    return KEEP;
  }
  return url !== null &&
    SAFE_REWRITE_REGEX.test(url) &&
    !MERMAID_ENTITY_REGEX.test(url)
    ? { type: "rewrite", value: url.replace(AMPERSAND_REGEX, "&amp;") }
    : BLOCK;
};

const checkSrcset = (value: string, resolver: UrlResolver): UrlCheck => {
  for (const spelling of new Set([value, decodeFully(value)])) {
    for (const candidate of spelling.split(",")) {
      const url = SRCSET_URL_REGEX.exec(candidate)?.[0];
      if (url === undefined) {
        continue;
      }
      const resolved = resolveTagUrl(url, resolver, false);
      if (resolved === null || (resolver.transforms && resolved !== url)) {
        return BLOCK;
      }
    }
  }
  return KEEP;
};

const checkAttribute = (
  tag: StartTag,
  attribute: Attribute,
  resolver: UrlResolver
): UrlCheck => {
  const { name, value } = attribute;
  if (name === "srcdoc") {
    return BLOCK;
  }
  if (SRCSET_ATTRIBUTES.has(name)) {
    return checkSrcset(value, resolver);
  }
  if (name === "data" && tag.name === "object") {
    return checkUrlAttribute(value, resolver, false);
  }
  if (FRAGMENT_URL_ATTRIBUTES.has(name) && !LINK_TAGS.has(tag.name)) {
    return checkUrlAttribute(value, resolver, true);
  }
  if (URL_ATTRIBUTES.has(name)) {
    return checkUrlAttribute(value, resolver, false);
  }
  return KEEP;
};

// A label must not end up empty (`A[""]` does not parse), so a removed tag
// leaves a short note in its place, like `rehype-harden` does for images.
const blockedText = (tagName: string): string =>
  IMAGE_TAGS.has(tagName) ? "Image blocked" : "Blocked";

/** Returns replacement text for a start tag, or `null` to keep it as is. */
const sanitizeStartTag = (
  source: string,
  tag: StartTag,
  resolver: UrlResolver
): string | null => {
  const edits: { end: number; start: number; text: string }[] = [];
  for (const attribute of tag.attributes) {
    // `style` and SVG presentation attributes (`mask`, `fill`, ...) take CSS
    if (CSS_ATTRIBUTES.has(attribute.name)) {
      if (isUnsafeCss(attribute.value, resolver)) {
        edits.push({ start: attribute.start, end: attribute.end, text: "" });
      }
      continue;
    }
    const check = checkAttribute(tag, attribute, resolver);
    if (check.type === "block") {
      // Unfinished tags are made inert instead: their end is not known
      return tag.terminated
        ? blockedText(tag.name)
        : `#lt;${source.slice(tag.start + 1, tag.end)}`;
    }
    if (check.type === "rewrite") {
      edits.push({
        start: attribute.valueStart,
        end: attribute.valueEnd,
        text: check.value,
      });
    }
  }
  if (edits.length === 0) {
    return null;
  }
  if (!tag.terminated) {
    return `#lt;${source.slice(tag.start + 1, tag.end)}`;
  }
  let text = "";
  let cursor = tag.start;
  for (const edit of edits) {
    text += source.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return text + source.slice(cursor, tag.end);
};

/**
 * End of a `<style>` element whose content requests a disallowed URL, so the
 * whole element can be removed, or `null` when it is safe.
 */
const findUnsafeStyleEnd = (
  source: string,
  tag: StartTag,
  resolver: UrlResolver
): number | null => {
  if (tag.name !== "style" || !tag.terminated) {
    return null;
  }
  const close = source.toLowerCase().indexOf("</style", tag.end);
  const contentEnd = close === -1 ? source.length : close;
  if (!isUnsafeCss(source.slice(tag.end, contentEnd), resolver)) {
    return null;
  }
  const closeEnd = source.indexOf(">", contentEnd);
  return closeEnd === -1 ? source.length : closeEnd + 1;
};

const sanitizeTags = (source: string, resolver: UrlResolver): string => {
  let result = "";
  let cursor = 0;
  let index = source.indexOf("<");
  while (index !== -1) {
    if (!TAG_START_REGEX.test(source[index + 1] ?? "")) {
      index = source.indexOf("<", index + 1);
      continue;
    }
    const tag = parseStartTag(source, index);
    // A quoted value or an unfinished tag can run on into later labels, which
    // a browser parses separately, so a `<` inside it may start a real tag
    // there. Make this tag inert and check that `<` on its own.
    const inner = source.indexOf("<", index + 1);
    if (inner !== -1 && inner < tag.end) {
      result += `${source.slice(cursor, index)}#lt;`;
      cursor = index + 1;
      index = inner;
      continue;
    }
    const styleEnd = findUnsafeStyleEnd(source, tag, resolver);
    const end = styleEnd ?? tag.end;
    const replacement =
      styleEnd === null ? sanitizeStartTag(source, tag, resolver) : "";
    if (replacement !== null) {
      result += source.slice(cursor, index) + replacement;
      cursor = end;
    }
    index = source.indexOf("<", end);
  }
  return result + source.slice(cursor);
};

// Mermaid drops comment lines before it parses a diagram. They are dropped
// here first too, so a quote or brace in a comment cannot change how the
// lines after it are read.
const LINE_ENDING_REGEX = /\r\n?/g;
const COMMENT_LINE_REGEX = /^\s*%%(?!\{)[^\n]+\n?/gm;

const removeComments = (source: string): string =>
  source.replace(LINE_ENDING_REGEX, "\n").replace(COMMENT_LINE_REGEX, "");

/**
 * Remove or rewrite every URL in diagram source that the policy disallows, so
 * none reaches Mermaid's layout (and the network). Text that is not an image,
 * a resource or CSS, such as `A[Visit https://example.com]`, is left alone.
 */
export const sanitizeMermaidSource = (
  source: string,
  resolver: UrlResolver
): string => {
  const sanitizeLabel = (text: string) => sanitizeTags(text, resolver);
  return sanitizeTags(
    sanitizeShapeData(
      removeUnsafeCssUnits(removeComments(source), resolver),
      resolver,
      sanitizeLabel
    ),
    resolver
  );
};
