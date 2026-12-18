import { decodeNamedCharacterReference } from "decode-named-character-reference";

// Text reaches the DOM through several decoders (Mermaid `#name;` entities,
// HTML entities, JSON/YAML string escapes and CSS escapes). The helpers here
// undo them so a URL is checked in the form a browser would finally request,
// however it was spelled in the diagram source.

const MAX_DECODE_PASSES = 5;
const REPLACEMENT_CHARACTER = "\uFFFD";
const MAX_CODE_POINT = 0x10_ff_ff;

// `&#106;`, `&#x6a;`, `&amp;` and Mermaid's `#106;` / `#amp;`. Only the
// semicolon-less forms browsers accept (numeric and the four legacy names)
// are matched without a semicolon.
const ENTITY_REGEX =
  /&#(\d+);?|&#x([0-9a-f]+);?|&(amp|lt|gt|quot)(?![a-z0-9=])|&([a-z][a-z0-9]*);|#(\d+);|#([a-z][a-z0-9]*);/gi;
const HEX_ESCAPE_REGEX =
  /\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})|\\U([0-9a-fA-F]{8})|\\x([0-9a-fA-F]{2})/g;
const CSS_ESCAPE_REGEX = /\\(?:([0-9a-f]{1,6})[ \t\r\n\f]?|(\r\n|[^\n\r\f]))/gi;
const CSS_LINE_CONTINUATION_REGEX = /\\(?:\r\n|[\n\r\f])/g;
// YAML double-quoted scalars consume indentation and blank lines after an
// escaped line break. CSS continuation only removes the line break itself.
// Check the YAML spelling before CSS unescaping loses that distinction.
const YAML_LINE_CONTINUATION_REGEX = /\\(?:\r\n|[\n\r])[ \t\r\n]*/g;
const CSS_COMMENT_REGEX = /\/\*[\s\S]*?(?:\*\/|$)/g;

const fromCodePoint = (value: string, radix: number): string => {
  const codePoint = Number.parseInt(value, radix);
  if (
    !Number.isFinite(codePoint) ||
    codePoint <= 0 ||
    codePoint > MAX_CODE_POINT ||
    (codePoint >= 0xd8_00 && codePoint <= 0xdf_ff)
  ) {
    return REPLACEMENT_CHARACTER;
  }
  return String.fromCodePoint(codePoint);
};

/** Decode HTML entities and Mermaid `#name;` entities once. */
export const decodeEntities = (text: string): string =>
  text.replace(
    ENTITY_REGEX,
    (match, decimal, hex, legacy, named, mermaidDecimal, mermaidNamed) => {
      if (decimal !== undefined) {
        return fromCodePoint(decimal, 10);
      }
      if (hex !== undefined) {
        return fromCodePoint(hex, 16);
      }
      if (mermaidDecimal !== undefined) {
        return fromCodePoint(mermaidDecimal, 10);
      }
      const name: string | undefined = legacy ?? named ?? mermaidNamed;
      return (name && decodeNamedCharacterReference(name)) || match;
    }
  );

const unescapeHex = (text: string): string =>
  text.replace(HEX_ESCAPE_REGEX, (_match, braced, short, long, byte) =>
    fromCodePoint(braced ?? short ?? long ?? byte, 16)
  );

const unescapeCss = (text: string): string =>
  text
    .replace(CSS_LINE_CONTINUATION_REGEX, "")
    .replace(CSS_ESCAPE_REGEX, (_match, hex, character) =>
      hex ? fromCodePoint(hex, 16) : character
    );

/**
 * Decode entities, JSON/YAML/CSS escapes and CSS comments until the text stops
 * changing. The result is only ever inspected, never put back into a diagram.
 */
export const decodeFully = (text: string): string => {
  let current = text;
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
    const unfolded = current.replace(YAML_LINE_CONTINUATION_REGEX, "");
    const next = decodeEntities(unescapeCss(unescapeHex(unfolded))).replace(
      CSS_COMMENT_REGEX,
      ""
    );
    if (next === current) {
      break;
    }
    current = next;
  }
  return current;
};

const YAML_ESCAPES: Record<string, string> = {
  "0": "\0",
  a: "\u0007",
  b: "\b",
  t: "\t",
  "\t": "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: "\u001b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  "\n": "",
  N: "\u0085",
  _: "\u00a0",
  L: "\u2028",
  P: "\u2029",
};
const YAML_ESCAPE_REGEX =
  /\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|(\r\n|[\n\r])[ \t\r\n]*|([\s\S]))/g;

/** Decode the contents of a YAML double-quoted scalar. */
export const unescapeYamlString = (text: string): string =>
  text.replace(
    YAML_ESCAPE_REGEX,
    (match, byte, short, long, continuation, character: string) => {
      if (continuation !== undefined) {
        return "";
      }
      const hex: string | undefined = byte ?? short ?? long;
      if (hex !== undefined) {
        return fromCodePoint(hex, 16);
      }
      return Object.hasOwn(YAML_ESCAPES, character)
        ? YAML_ESCAPES[character]
        : match;
    }
  );
