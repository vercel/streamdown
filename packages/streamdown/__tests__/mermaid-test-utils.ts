// Helpers for rendering real Mermaid diagrams in jsdom.

const REQUEST_ATTRIBUTES = new Set([
  "src",
  "srcset",
  "href",
  "xlink:href",
  "poster",
  "data",
  "style",
  // SVG presentation attributes that can take url(...)
  "fill",
  "stroke",
  "clip-path",
  "mask",
  "filter",
  "marker-start",
  "marker-mid",
  "marker-end",
  "cursor",
]);

/**
 * jsdom has no layout, so Mermaid needs measurements, and images never
 * finish loading, so Mermaid would wait for them forever.
 */
export const installMermaidDomPolyfills = (): void => {
  const svgElement = SVGElement.prototype as unknown as Record<string, unknown>;
  svgElement.getBBox = () => ({ x: 0, y: 0, width: 50, height: 20 });
  svgElement.getComputedTextLength = () => 50;
  const imageElement = HTMLImageElement.prototype as unknown as Record<
    string,
    unknown
  >;
  imageElement.decode = () => Promise.resolve();
  Object.defineProperty(HTMLImageElement.prototype, "complete", {
    configurable: true,
    get: () => true,
  });
};

/**
 * Record every URL-bearing attribute (and stylesheet) that is inserted into
 * the document, including elements Mermaid removes again right away. A browser
 * starts the request when the element is inserted, so this is what it would
 * have requested.
 */
export const trackInsertedUrls = () => {
  const urls: string[] = [];
  const record = (element: Element) => {
    for (const attribute of Array.from(element.attributes)) {
      if (REQUEST_ATTRIBUTES.has(attribute.name)) {
        urls.push(attribute.value);
      }
    }
    if (element.localName === "style") {
      urls.push(element.textContent ?? "");
    }
  };
  const recordTree = (node: Node) => {
    if (node instanceof Element) {
      record(node);
      for (const descendant of Array.from(node.querySelectorAll("*"))) {
        record(descendant);
      }
    }
  };
  const recordMutations = (records: MutationRecord[]) => {
    for (const { addedNodes } of records) {
      for (const node of Array.from(addedNodes)) {
        recordTree(node);
      }
    }
  };
  const observer = new MutationObserver(recordMutations);
  observer.observe(document, { childList: true, subtree: true });
  return {
    /** Flush pending mutation records and return everything seen so far. */
    read: () => {
      recordMutations(observer.takeRecords());
      return urls.join("\n");
    },
    stop: () => observer.disconnect(),
  };
};
