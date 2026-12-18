import { type HardenOptions, harden } from "rehype-harden";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createUrlResolver, getUrlPolicy } from "../lib/mermaid/harden";
import { sanitizeMermaidSvg } from "../lib/mermaid/sanitize-svg";

const RESTRICTED: HardenOptions = {
  allowedImagePrefixes: ["https://cdn.example.com/"],
  allowedLinkPrefixes: ["https://docs.example.com/"],
  allowedProtocols: ["mailto"],
  allowDataImages: false,
  defaultOrigin: "https://app.example.com",
};
const PERMISSIVE: HardenOptions = {
  allowedImagePrefixes: ["*"],
  allowedLinkPrefixes: ["*"],
  allowedProtocols: ["*"],
  allowDataImages: true,
};
const PRESENTATION_ATTRIBUTE_REGEX =
  /(?:fill|stroke|clip-path|mask|filter|marker-\w+|cursor)=/;
const ATTACKER = "https://attacker.example/p?d=SECRET";
const XLINK = "http://www.w3.org/1999/xlink";
const SVG = "http://www.w3.org/2000/svg";
const HTML = "http://www.w3.org/1999/xhtml";

const sanitize = (
  svg: string,
  options: HardenOptions = RESTRICTED,
  urlTransform?: Parameters<typeof getUrlPolicy>[1]
): string => {
  const policy = getUrlPolicy([[harden, options]], urlTransform);
  if (!policy) {
    throw new Error("expected a policy");
  }
  return sanitizeMermaidSvg(svg, createUrlResolver(policy));
};

const parse = (html: string): HTMLElement => {
  const element = document.createElement("div");
  element.innerHTML = html;
  return element;
};

// What the same markup serializes to when nothing is changed
const roundTrip = (html: string): string =>
  new DOMParser().parseFromString(html, "text/html").body.innerHTML;

const svgOf = (content: string) =>
  `<svg xmlns="${SVG}" xmlns:xlink="${XLINK}" viewBox="0 0 10 10">${content}</svg>`;

describe("sanitizeMermaidSvg", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("images", () => {
    it("replaces a blocked <img> with a note that has no URL", () => {
      const output = sanitize(
        svgOf(
          `<foreignObject><div xmlns="${HTML}"><img src="${ATTACKER}" alt="chart"></div></foreignObject>`
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).not.toContain("<img");
      expect(output).toContain("[Image blocked: chart]");
      expect(
        sanitize(
          svgOf(`<foreignObject><img src="${ATTACKER}"></foreignObject>`)
        )
      ).toContain("[Image blocked]");
    });

    it("keeps an allowed <img>", () => {
      const svg = svgOf(
        `<foreignObject><img src="https://cdn.example.com/a.png"></foreignObject>`
      );
      expect(sanitize(svg)).toBe(svg);
    });

    it("checks every srcset candidate", () => {
      const output = sanitize(
        svgOf(
          `<foreignObject><img src="https://cdn.example.com/a.png" srcset="${ATTACKER} 1x, https://cdn.example.com/b.png 2x"></foreignObject>`
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).toContain('srcset="https://cdn.example.com/b.png 2x"');
    });

    it("drops an <img> whose srcset is blocked and that has no valid src", () => {
      for (const attributes of [
        `srcset="${ATTACKER} 1x"`,
        `src="${ATTACKER}" srcset="https://cdn.example.com/b.png 2x"`,
      ]) {
        const output = sanitize(
          svgOf(`<foreignObject><img ${attributes}></foreignObject>`)
        );
        expect(output).not.toContain("attacker");
        expect(output).not.toContain("<img");
      }
    });

    it("keeps an <img> with a valid src and a blocked srcset, minus the srcset", () => {
      const output = sanitize(
        svgOf(
          `<foreignObject><img src="https://cdn.example.com/a.png" srcset="${ATTACKER} 1x"></foreignObject>`
        )
      );
      expect(output).toContain('src="https://cdn.example.com/a.png"');
      expect(output).not.toContain("srcset");
    });

    it.each([
      ["href", "href"],
      ["xlink:href", "xlink:href"],
    ])("removes an SVG <image> with a blocked %s", (_name, attribute) => {
      const output = sanitize(
        svgOf(
          `<g><image ${attribute}="${ATTACKER}" width="10"/><text>t</text></g>`
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).not.toContain("<image");
      expect(output).toContain("<text>t</text>");
    });

    it("checks both href attributes on one element", () => {
      const output = sanitize(
        svgOf(
          `<image href="https://cdn.example.com/a.png" xlink:href="${ATTACKER}"/>`
        )
      );
      expect(output).not.toContain("attacker");
    });

    it("finds xlink:href through its namespace", () => {
      const output = sanitize(svgOf(`<image xlink:href="${ATTACKER}"/>`));
      const image = parse(output).querySelector("image");
      expect(image).toBeNull();
    });

    it("keeps allowed SVG images and rewrites them", () => {
      const svg = svgOf(`<image href="https://cdn.example.com/a.png"/>`);
      expect(sanitize(svg)).toBe(roundTrip(svg));
      expect(
        sanitize(svg, RESTRICTED, (url) =>
          url.replace("cdn.example.com", "edge.example.com")
        )
      ).toContain('href="https://edge.example.com/a.png"');
    });

    it("removes <feImage> but keeps a local fragment", () => {
      expect(
        sanitize(svgOf(`<filter><feImage href="${ATTACKER}"/></filter>`))
      ).not.toContain("attacker");
      const local = svgOf(`<filter><feImage href="#shape"/></filter>`);
      expect(sanitize(local)).toBe(roundTrip(local));
    });

    it("keeps <use> to a local fragment and removes an external one", () => {
      const local = svgOf(`<use href="#icon"/><use xlink:href="#icon"/>`);
      expect(sanitize(local)).toBe(roundTrip(local));
      const output = sanitize(
        svgOf(`<use href="${ATTACKER}#a"/><use xlink:href="${ATTACKER}#a"/>`)
      );
      expect(output).not.toContain("attacker");
      expect(output).not.toContain("<use");
    });

    it.each([
      `<source src="${ATTACKER}">`,
      `<video src="${ATTACKER}"></video>`,
      `<video poster="${ATTACKER}"></video>`,
      `<audio src="${ATTACKER}"></audio>`,
      `<embed src="${ATTACKER}">`,
      `<object data="${ATTACKER}"></object>`,
      `<iframe src="${ATTACKER}"></iframe>`,
      `<track src="${ATTACKER}">`,
      `<link rel="stylesheet" href="${ATTACKER}">`,
      `<input type="image" src="${ATTACKER}">`,
    ])("removes %s", (element) => {
      const output = sanitize(
        svgOf(`<foreignObject>${element}<p>kept</p></foreignObject>`)
      );
      expect(output).not.toContain("attacker");
      expect(output).toContain("<p>kept</p>");
    });

    it("removes srcdoc", () => {
      const output = sanitize(
        svgOf(
          `<foreignObject><div srcdoc="<img src='${ATTACKER}'>">x</div></foreignObject>`
        )
      );
      expect(output).not.toContain("srcdoc");
    });

    it("removes a background attribute that is blocked", () => {
      const output = sanitize(
        svgOf(
          `<foreignObject><table background="${ATTACKER}"><tr><td>x</td></tr></table></foreignObject>`
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).toContain("<td>x</td>");
    });

    it("honors allowDataImages", () => {
      const svg = svgOf(
        `<foreignObject><img src="data:image/png;base64,AAAA"></foreignObject>`
      );
      expect(sanitize(svg)).not.toContain("data:");
      expect(sanitize(svg, { ...RESTRICTED, allowDataImages: true })).toContain(
        "data:image/png"
      );
    });
  });

  describe("links", () => {
    it("replaces a blocked HTML link with a span that keeps its children", () => {
      const output = sanitize(
        svgOf(
          `<foreignObject><div xmlns="${HTML}"><a href="${ATTACKER}" target="_blank" rel="x" class="c">click <b>me</b></a></div></foreignObject>`
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).not.toContain("<a");
      const span = parse(output).querySelector("span.c");
      expect(span?.namespaceURI).toBe(HTML);
      expect(span?.textContent).toBe("click me");
      expect(span?.querySelector("b")).not.toBeNull();
      expect(span?.hasAttribute("target")).toBe(false);
    });

    it.each([
      ["href", "href"],
      ["xlink:href", "xlink:href"],
    ])("replaces a blocked SVG link (%s) with a group", (_name, attribute) => {
      const output = sanitize(
        svgOf(
          `<a ${attribute}="${ATTACKER}" class="node" transform="translate(1,2)" id="n" target="_blank"><rect width="5" height="5"/><text>label</text></a>`
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).not.toContain("<a");
      const group = parse(output).querySelector("g");
      expect(group?.namespaceURI).toBe(SVG);
      expect(group?.getAttribute("class")).toBe("node");
      expect(group?.getAttribute("transform")).toBe("translate(1,2)");
      expect(group?.getAttribute("id")).toBe("n");
      expect(group?.hasAttribute("target")).toBe(false);
      expect(group?.querySelector("rect")).not.toBeNull();
      expect(group?.querySelector("text")?.textContent).toBe("label");
    });

    it("keeps allowed links and rewrites them", () => {
      const svg = svgOf(
        `<a href="https://docs.example.com/page"><text>t</text></a>`
      );
      expect(sanitize(svg)).toBe(roundTrip(svg));
      expect(sanitize(svg, RESTRICTED, (url) => `${url}?ref=chat`)).toContain(
        'href="https://docs.example.com/page?ref=chat"'
      );
    });

    it("blocks links that urlTransform rejects", () => {
      const output = sanitize(
        svgOf(`<a href="https://docs.example.com/page"><text>t</text></a>`),
        RESTRICTED,
        () => ""
      );
      expect(output).not.toContain("docs.example.com");
      expect(output).toContain("<text>t</text>");
    });

    it("blocks dangerous protocols", () => {
      const output = sanitize(
        svgOf(`<a href="javascript:alert(1)"><text>t</text></a>`),
        PERMISSIVE
      );
      expect(output).not.toContain("javascript");
    });

    it("removes a blocked <area> href and <form> action", () => {
      const output = sanitize(
        svgOf(
          `<foreignObject><map><area href="${ATTACKER}"></map><form action="${ATTACKER}"><button formaction="${ATTACKER}">go</button></form></foreignObject>`
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).toContain("<form>");
    });

    it("removes ping", () => {
      const output = sanitize(
        svgOf(
          `<foreignObject><a href="https://docs.example.com/" ping="${ATTACKER}">x</a></foreignObject>`
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).toContain('href="https://docs.example.com/"');
    });
  });

  describe("CSS", () => {
    it("neutralizes a disallowed url() in a style attribute", () => {
      const output = sanitize(
        svgOf(
          `<foreignObject><span style="color:red;background:url(${ATTACKER})">x</span></foreignObject>`
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).toContain("color:red");
    });

    it("neutralizes CSS escapes", () => {
      for (const css of [
        `background:\\75 rl(${ATTACKER})`,
        `background:u\\72 l(${ATTACKER})`,
        `background:\\000075rl("${ATTACKER}")`,
        `background:url( "${ATTACKER}" )`,
        `background:image-set("${ATTACKER}" 1x)`,
      ]) {
        const output = sanitize(
          svgOf(`<foreignObject><span style='${css}'>x</span></foreignObject>`)
        );
        expect(output).not.toContain("attacker");
      }
    });

    it("keeps local url(#id) references in styles", () => {
      const svg = svgOf(`<g style="fill:url(#gradient)"></g>`);
      expect(sanitize(svg)).toBe(svg);
    });

    it("keeps an allowed url() in a style", () => {
      const output = sanitize(
        svgOf(
          `<foreignObject><span style="background:url(https://cdn.example.com/a.png)">x</span></foreignObject>`
        )
      );
      expect(output).toContain("https://cdn.example.com/a.png");
    });

    it("sanitizes <style> elements and keeps local references", () => {
      const output = sanitize(
        svgOf(
          `<style>@import url(${ATTACKER});.a{background:url(${ATTACKER});fill:url(#grad)}.b{color:red}</style>`
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).not.toContain("@import");
      expect(output).toContain("fill:url(#grad)");
      expect(output).toContain(".b{color:red}");
    });

    it("leaves ordinary <style> elements byte for byte", () => {
      const svg = svgOf(
        "<style>#a .node rect{fill:#ECECFF;stroke:#9370DB}@keyframes dash{to{stroke-dashoffset:0}}</style>"
      );
      expect(sanitize(svg)).toBe(svg);
    });

    it("removes presentation attributes with a disallowed url()", () => {
      const output = sanitize(
        svgOf(
          [
            "fill",
            "stroke",
            "clip-path",
            "mask",
            "filter",
            "marker-start",
            "marker-mid",
            "marker-end",
            "cursor",
          ]
            .map((name) => `<path ${name}="url(${ATTACKER})"/>`)
            .join("")
        )
      );
      expect(output).not.toContain("attacker");
      expect(output).not.toMatch(PRESENTATION_ATTRIBUTE_REGEX);
    });

    it("keeps local url(#id) and plain values in presentation attributes", () => {
      const svg = svgOf(
        `<path fill="url(#grad)" stroke="red" marker-end="url(#arrow)" filter="url(#blur)" cursor="pointer"/>`
      );
      expect(sanitize(svg)).toBe(roundTrip(svg));
    });
  });

  describe("urlTransform", () => {
    const proxy = (url: string) =>
      url.includes("attacker")
        ? null
        : `https://proxy.example/?u=${encodeURIComponent(url)}`;

    it.each([
      ["without rehype-harden", undefined],
      ["with a permissive rehype-harden", PERMISSIVE],
    ])("sanitizes every form of URL in CSS %s", (_name, options) => {
      const policy = getUrlPolicy(
        options ? [[harden, options]] : undefined,
        proxy
      );
      if (!policy) {
        throw new Error("expected a policy");
      }
      const resolver = createUrlResolver(policy);
      const css = [
        `@import "${ATTACKER}";`,
        `.a{background:\\75 rl(${ATTACKER})}`,
        `.b{background:image-set("${ATTACKER}" 1x)}`,
        `.c{background:url(/*x*/${ATTACKER})}`,
        ".d{fill:url(#grad)}",
      ].join("");
      const output = sanitizeMermaidSvg(
        svgOf(
          `<style>${css}</style><foreignObject><span style='background:image-set("${ATTACKER}" 1x)'>x</span></foreignObject><path mask="\\75 rl(${ATTACKER})"/>`
        ),
        resolver
      );
      expect(output).not.toContain("attacker");
      expect(output).not.toContain("@import");
      expect(output).toContain(".d{fill:url(#grad)}");
    });
  });

  describe("policy", () => {
    it("changes nothing under a permissive policy", () => {
      const svg = svgOf(
        `<g><image href="${ATTACKER}"/><a href="${ATTACKER}"><text>t</text></a><foreignObject><img src="${ATTACKER}"></foreignObject></g>`
      );
      expect(sanitize(svg, PERMISSIVE)).toBe(roundTrip(svg));
    });

    it("fails closed when DOMParser is unavailable", () => {
      vi.stubGlobal("DOMParser", undefined);
      expect(() => sanitize(svgOf("<g/>"))).toThrow("DOMParser");
    });
  });
});
