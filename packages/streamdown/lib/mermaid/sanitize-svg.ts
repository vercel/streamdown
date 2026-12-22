import type { UrlResolver } from "./harden";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

// CSS that could request a resource: a `url()` that is not a local `#id`
// reference, `image-set()`, `@import`, or escapes that can spell any of those
const UNSAFE_CSS_REGEX = /url\(\s*(?!["']?#)|image-set|@import|\\/i;
const CSS_ATTRIBUTES = [
  "style",
  "fill",
  "stroke",
  "clip-path",
  "mask",
  "filter",
  "marker-start",
  "marker-mid",
  "marker-end",
  "cursor",
];
// Mermaid never emits these; each can request a URL on its own
const REQUEST_ATTRIBUTES = [
  "srcset",
  "imagesrcset",
  "srcdoc",
  "ping",
  "poster",
  "background",
  "lowsrc",
  "dynsrc",
  "action",
  "formaction",
  "data",
];
const URL_ATTRIBUTES = ["href", "xlink:href", "src"];

/** Replace a blocked link with an inert element that keeps its children. */
const unwrapLink = (element: Element): void => {
  const replacement =
    element.namespaceURI === SVG_NAMESPACE
      ? element.ownerDocument.createElementNS(SVG_NAMESPACE, "g")
      : element.ownerDocument.createElement("span");
  for (const name of ["class", "id", "style", "transform"]) {
    const value = element.getAttribute(name);
    if (value !== null) {
      replacement.setAttribute(name, value);
    }
  }
  replacement.append(...Array.from(element.childNodes));
  element.replaceWith(replacement);
};

/** Check every URL attribute; returns `false` when one was blocked. */
const sanitizeUrls = (
  element: Element,
  resolve: (url: string) => string | null
): boolean => {
  for (const name of URL_ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (value === null || value.trim().startsWith("#")) {
      continue;
    }
    const resolved = resolve(value.trim());
    if (resolved === null) {
      return false;
    }
    if (resolved !== value) {
      element.setAttribute(name, resolved);
    }
  }
  return true;
};

const sanitizeElement = (element: Element, resolver: UrlResolver): void => {
  for (const name of REQUEST_ATTRIBUTES) {
    element.removeAttribute(name);
  }
  for (const name of CSS_ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (value !== null && UNSAFE_CSS_REGEX.test(value)) {
      element.removeAttribute(name);
    }
  }

  const tagName = element.localName.toLowerCase();
  if (tagName === "style") {
    if (UNSAFE_CSS_REGEX.test(element.textContent ?? "")) {
      element.textContent = "";
    }
  } else if (tagName === "a" || tagName === "area") {
    if (!sanitizeUrls(element, resolver.link)) {
      unwrapLink(element);
    }
  } else if (!sanitizeUrls(element, resolver.image)) {
    // `img`, `image`, `use`, `feImage`, ... only exist to load the resource
    element.remove();
  }
};

/**
 * Remove or rewrite every URL in a rendered diagram that the policy
 * disallows: `img[src]`, `image[href|xlink:href]`, `a[href]` and CSS. The SVG
 * is parsed into an inert document, so nothing is requested while it is
 * checked. Throws without DOMParser rather than returning an unchecked SVG.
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
    // Skip elements already detached with a removed ancestor
    if (document.body.contains(element)) {
      sanitizeElement(element, resolver);
    }
  }
  return document.body.innerHTML;
};
