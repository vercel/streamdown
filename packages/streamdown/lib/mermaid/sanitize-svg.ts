import type { UrlResolver } from "./harden";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";

// Cheap test for CSS that may reference a resource: functions that take URLs,
// at-rules, comments and escapes (which can spell any of those).
const CSS_RISK_REGEX = /[\\@]|\/\*|url|image|src|fade/i;
const NONE_REGEX = /\bnone\b/i;
const WHITESPACE_REGEX = /\s/;
const TRAILING_COMMAS_REGEX = /,+$/;

const PRESENTATION_ATTRIBUTES = [
  "fill",
  "stroke",
  "clip-path",
  "mask",
  "mask-image",
  "filter",
  "marker",
  "marker-start",
  "marker-mid",
  "marker-end",
  "cursor",
  "shape-outside",
  "offset-path",
];
const URL_ATTRIBUTES = ["src", "poster", "background", "lowsrc", "dynsrc"];
const SRCSET_ATTRIBUTES = ["srcset", "imagesrcset"];
// Elements that only exist to load a resource; they are removed when blocked
const RESOURCE_TAGS = new Set([
  "image",
  "feimage",
  "use",
  "source",
  "video",
  "audio",
  "track",
  "embed",
  "object",
  "iframe",
  "link",
  "input",
]);
// Attributes that make a replacement for a blocked link clickable or request
// something themselves
const LINK_ATTRIBUTES = new Set([
  "href",
  "xlink:href",
  "target",
  "rel",
  "download",
  "ping",
  "referrerpolicy",
  "hreflang",
  "type",
  "media",
]);

const isHrefAttribute = (attribute: Attr): boolean => {
  const name = attribute.name.toLowerCase();
  return (
    name === "href" ||
    name === "xlink:href" ||
    (attribute.namespaceURI === XLINK_NAMESPACE &&
      attribute.localName === "href")
  );
};

const getHrefAttributes = (element: Element): Attr[] =>
  Array.from(element.attributes).filter(isHrefAttribute);

type Resolve = (url: string) => string | null;

/**
 * Check one URL-valued attribute. Blocked values remove the attribute,
 * rewritten ones are updated. Returns whether the attribute was blocked.
 */
const sanitizeUrlAttribute = (
  element: Element,
  attribute: Attr,
  resolve: Resolve,
  allowFragment: boolean
): boolean => {
  const { value } = attribute;
  if (allowFragment && value.trim().startsWith("#")) {
    return false;
  }
  const resolved = resolve(value);
  if (resolved === null) {
    element.removeAttributeNode(attribute);
    return true;
  }
  if (resolved !== value) {
    attribute.value = resolved;
  }
  return false;
};

interface SrcsetCandidate {
  descriptor: string;
  url: string;
}

const parseSrcset = (value: string): SrcsetCandidate[] => {
  const candidates: SrcsetCandidate[] = [];
  let position = 0;
  while (position < value.length) {
    while (
      position < value.length &&
      (value[position] === "," || WHITESPACE_REGEX.test(value[position]))
    ) {
      position += 1;
    }
    const urlStart = position;
    while (position < value.length && !WHITESPACE_REGEX.test(value[position])) {
      position += 1;
    }
    let url = value.slice(urlStart, position);
    let descriptor = "";
    if (url.endsWith(",")) {
      url = url.replace(TRAILING_COMMAS_REGEX, "");
    } else {
      const descriptorStart = position;
      const descriptorEnd = value.indexOf(",", position);
      position = descriptorEnd === -1 ? value.length : descriptorEnd + 1;
      descriptor = value
        .slice(
          descriptorStart,
          descriptorEnd === -1 ? value.length : descriptorEnd
        )
        .trim();
    }
    if (url) {
      candidates.push({ url, descriptor });
    }
  }
  return candidates;
};

/** Keep only allowed `srcset` candidates. Returns whether any were blocked. */
const sanitizeSrcset = (
  element: Element,
  name: string,
  resolve: Resolve
): boolean => {
  const value = element.getAttribute(name);
  if (value === null) {
    return false;
  }
  const allowed: string[] = [];
  for (const { url, descriptor } of parseSrcset(value)) {
    const resolved = resolve(url);
    if (resolved !== null) {
      allowed.push(descriptor ? `${resolved} ${descriptor}` : resolved);
    }
  }
  if (allowed.length === 0) {
    element.removeAttribute(name);
    return true;
  }
  element.setAttribute(name, allowed.join(", "));
  return false;
};

/**
 * Check the image-like URL attributes of an element. Returns whether the
 * element lost an attribute it needs, in which case it is useless.
 */
const sanitizeImageAttributes = (
  element: Element,
  tagName: string,
  resolver: UrlResolver
): boolean => {
  let blocked = false;
  for (const name of URL_ATTRIBUTES) {
    const attribute = element.getAttributeNode(name);
    if (attribute) {
      blocked =
        sanitizeUrlAttribute(element, attribute, resolver.image, false) ||
        blocked;
    }
  }
  if (tagName === "object") {
    const attribute = element.getAttributeNode("data");
    if (attribute) {
      blocked =
        sanitizeUrlAttribute(element, attribute, resolver.image, false) ||
        blocked;
    }
  }
  for (const name of SRCSET_ATTRIBUTES) {
    blocked = sanitizeSrcset(element, name, resolver.image) || blocked;
  }
  for (const attribute of getHrefAttributes(element)) {
    blocked =
      sanitizeUrlAttribute(element, attribute, resolver.image, true) || blocked;
  }
  return blocked;
};

const replaceImage = (element: Element): void => {
  const placeholder = element.ownerDocument.createElement("span");
  const alt = element.getAttribute("alt");
  placeholder.textContent = alt ? `[Image blocked: ${alt}]` : "[Image blocked]";
  element.replaceWith(placeholder);
};

const sanitizeImg = (element: Element, resolver: UrlResolver): void => {
  const src = element.getAttributeNode("src");
  const hadSrcset = SRCSET_ATTRIBUTES.some((name) =>
    element.hasAttribute(name)
  );
  const srcBlocked = src
    ? sanitizeUrlAttribute(element, src, resolver.image, false)
    : false;
  const srcsetBlocked = SRCSET_ATTRIBUTES.map((name) =>
    sanitizeSrcset(element, name, resolver.image)
  ).includes(true);
  const hasValidSrc = src !== null && !srcBlocked;
  if (srcBlocked || (hadSrcset && srcsetBlocked && !hasValidSrc)) {
    replaceImage(element);
  }
};

/** Replace a blocked link with an inert element that keeps its children. */
const replaceLink = (element: Element): void => {
  const document = element.ownerDocument;
  const replacement =
    element.namespaceURI === SVG_NAMESPACE
      ? document.createElementNS(SVG_NAMESPACE, "g")
      : document.createElement("span");
  for (const attribute of Array.from(element.attributes)) {
    if (!LINK_ATTRIBUTES.has(attribute.name.toLowerCase())) {
      replacement.setAttributeNS(
        attribute.namespaceURI,
        attribute.name,
        attribute.value
      );
    }
  }
  replacement.append(...Array.from(element.childNodes));
  element.replaceWith(replacement);
};

const sanitizeLink = (
  element: Element,
  tagName: string,
  resolver: UrlResolver
): void => {
  element.removeAttribute("ping");
  const attributes = getHrefAttributes(element);
  if (attributes.length === 0) {
    return;
  }
  const blocked = attributes.map((attribute) =>
    sanitizeUrlAttribute(element, attribute, resolver.link, false)
  );
  // A link that lost all of its destinations is no longer a link
  if (tagName === "a" && blocked.every(Boolean)) {
    replaceLink(element);
  }
};

const sanitizeFormActions = (element: Element, resolver: UrlResolver): void => {
  for (const name of ["action", "formaction"]) {
    const attribute = element.getAttributeNode(name);
    if (attribute) {
      sanitizeUrlAttribute(element, attribute, resolver.link, false);
    }
  }
};

const sanitizeCssAttribute = (
  element: Element,
  name: string,
  resolver: UrlResolver
): void => {
  const value = element.getAttribute(name);
  if (value === null || !CSS_RISK_REGEX.test(value)) {
    return;
  }
  const sanitized = resolver.css(value);
  if (sanitized === value) {
    return;
  }
  // A disallowed URL becomes `none` (or the whole value is dropped); a
  // presentation attribute without a usable value is better removed
  const droppedUrl =
    name !== "style" && NONE_REGEX.test(sanitized) && !NONE_REGEX.test(value);
  if (sanitized.trim() === "" || droppedUrl) {
    element.removeAttribute(name);
  } else {
    element.setAttribute(name, sanitized);
  }
};

const sanitizeStyleElement = (
  element: Element,
  resolver: UrlResolver
): void => {
  const css = element.textContent ?? "";
  if (CSS_RISK_REGEX.test(css)) {
    element.textContent = resolver.css(css);
  }
};

const sanitizeElement = (element: Element, resolver: UrlResolver): void => {
  const tagName = element.localName.toLowerCase();

  element.removeAttribute("srcdoc");
  sanitizeCssAttribute(element, "style", resolver);
  for (const name of PRESENTATION_ATTRIBUTES) {
    sanitizeCssAttribute(element, name, resolver);
  }
  if (tagName === "style") {
    sanitizeStyleElement(element, resolver);
    return;
  }

  if (tagName === "a" || tagName === "area") {
    sanitizeLink(element, tagName, resolver);
    return;
  }
  if (tagName === "img") {
    sanitizeImg(element, resolver);
    return;
  }
  sanitizeFormActions(element, resolver);
  if (
    sanitizeImageAttributes(element, tagName, resolver) &&
    RESOURCE_TAGS.has(tagName)
  ) {
    element.remove();
  }
};

/**
 * Remove or rewrite every URL in a rendered diagram that the policy
 * disallows. The SVG is parsed into an inert document (no subresource loads,
 * no scripts), so nothing is requested while it is checked. Throws when the
 * environment cannot parse it, rather than returning an unchecked SVG.
 */
export const sanitizeMermaidSvg = (
  svg: string,
  resolver: UrlResolver
): string => {
  if (typeof DOMParser === "undefined") {
    throw new Error(
      "Cannot apply URL restrictions to a diagram without DOMParser"
    );
  }
  const document = new DOMParser().parseFromString(svg, "text/html");
  for (const element of Array.from(document.body.querySelectorAll("*"))) {
    sanitizeElement(element, resolver);
  }
  return document.body.innerHTML;
};
