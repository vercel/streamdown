import { type HardenOptions, harden } from "rehype-harden";
import { describe, expect, it } from "vitest";
import { createUrlResolver, getUrlPolicy } from "../lib/mermaid/harden";
import { sanitizeMermaidSource } from "../lib/mermaid/sanitize-source";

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

const sanitize = (
  source: string,
  options: HardenOptions = RESTRICTED,
  urlTransform?: Parameters<typeof getUrlPolicy>[1]
) => {
  const policy = getUrlPolicy([[harden, options]], urlTransform);
  if (!policy) {
    throw new Error("expected a policy");
  }
  return sanitizeMermaidSource(source, createUrlResolver(policy));
};

const LABEL_REGEX = /label: ?"hi"/;
const TAG_WITH_ATTACKER_REGEX = /<[^<]*attacker/;
const ATTACKER = "https://attacker.example/p?d=SECRET";

describe("sanitizeMermaidSource", () => {
  describe("HTML tags in labels", () => {
    it.each([
      ["double-quoted", `<img src="${ATTACKER}">`],
      ["single-quoted", `<img src='${ATTACKER}'>`],
      ["unquoted", `<img src=${ATTACKER}>`],
      ["uppercase", `<IMG SRC='${ATTACKER}'>`],
      ["slash separator", `<img/src='${ATTACKER}'>`],
      ["extra attributes", `<img alt="x" width=10 src='${ATTACKER}' />`],
      ["newline separator", `<img\nsrc='${ATTACKER}'>`],
      ["HTML entities", "<img src='https://attacker.example/&#x70;?d=SECRET'>"],
      ["encoded scheme", "<img src='&#104;ttps://attacker.example/p'>"],
      ["Mermaid entities", "<img src=h#116;tps://attacker.example/p>"],
      ["data URL", "<img src='data:image/png;base64,AAAA'>"],
      ["relative to another origin", "<img src='//attacker.example/p'>"],
      ["srcset", `<img srcset='${ATTACKER} 1x, https://cdn.example.com/a 2x'>`],
      ["svg image", `<svg><image href='${ATTACKER}'/></svg>`],
      ["svg image xlink", `<svg><image xlink:href='${ATTACKER}'/></svg>`],
      ["feImage", `<svg><feImage href='${ATTACKER}'/></svg>`],
      ["use", `<svg><use href='${ATTACKER}#a'/></svg>`],
      ["video poster", `<video poster='${ATTACKER}'></video>`],
      ["video src", `<video src='${ATTACKER}'></video>`],
      ["audio", `<audio src='${ATTACKER}'></audio>`],
      ["source", `<source src='${ATTACKER}'>`],
      ["embed", `<embed src='${ATTACKER}'>`],
      ["object", `<object data='${ATTACKER}'></object>`],
      ["iframe", `<iframe src='${ATTACKER}'></iframe>`],
      ["table background", `<table background='${ATTACKER}'></table>`],
    ])("removes a disallowed %s", (_name, tag) => {
      const result = sanitize(`flowchart TD\n  A["${tag}"] --> B`);
      expect(result).not.toContain("attacker.example");
      expect(result).toContain("flowchart TD");
      expect(result).toContain("--> B");
    });

    it("does not leave an empty label behind", () => {
      expect(sanitize(`flowchart TD\n  A["<img src='${ATTACKER}'>"]`)).toBe(
        'flowchart TD\n  A["Image blocked"]'
      );
    });

    it("keeps allowed images", () => {
      const source = `flowchart TD\n  A["<img src='https://cdn.example.com/a.png' width=20>"]`;
      expect(sanitize(source)).toBe(source);
    });

    it("keeps one allowed srcset and removes a mixed one", () => {
      const allowed = `A["<img srcset='https://cdn.example.com/a 1x, https://cdn.example.com/b 2x'>"]`;
      expect(sanitize(allowed)).toBe(allowed);
    });

    it("keeps local fragments on use and feImage", () => {
      const source = `A["<svg><use href='#icon'/><feImage href='#shape'/></svg>"]`;
      expect(sanitize(source)).toBe(source);
    });

    it("keeps benign HTML", () => {
      const source = `A["<b>bold</b><br/><i>italic</i> <span class='x'>y</span>"]`;
      expect(sanitize(source)).toBe(source);
    });

    it("rewrites allowed images with urlTransform", () => {
      const result = sanitize(
        `A["<img src='https://cdn.example.com/a.png'>"]`,
        RESTRICTED,
        (url) => url.replace("cdn.example.com", "edge.example.com")
      );
      expect(result).toBe(`A["<img src='https://edge.example.com/a.png'>"]`);
    });

    it("blocks images urlTransform rejects", () => {
      const result = sanitize(
        `A["<img src='https://cdn.example.com/a.png'>"]`,
        RESTRICTED,
        () => null
      );
      expect(result).not.toContain("cdn.example.com");
    });

    it("blocks a rewrite it cannot write back safely", () => {
      const result = sanitize(
        `A["<img src='https://cdn.example.com/a.png'>"]`,
        RESTRICTED,
        () => "https://cdn.example.com/a.png' onerror='x"
      );
      expect(result).not.toContain("onerror");
    });

    it("makes an unfinished tag inert", () => {
      const result = sanitize(`A["<img src='${ATTACKER}`);
      expect(result).not.toContain("<img");
    });

    it("allows data images when configured", () => {
      const source = `A["<img src='data:image/png;base64,AAAA'>"]`;
      expect(sanitize(source, { ...RESTRICTED, allowDataImages: true })).toBe(
        source
      );
    });

    it.each([
      ["a comment", `flowchart TD\n  %% <x a='\n  A["<img src=${ATTACKER}>'"]`],
      [
        "an earlier label",
        `flowchart TD\n  A["<x a='"] --> B["<img src=${ATTACKER}>'"]`,
      ],
      [
        "an earlier label with a disallowed style",
        `flowchart TD\n  A["<x style='background:url(${ATTACKER}/s)' a='"] --> B["<img src=${ATTACKER}>'"]`,
      ],
      [
        "an unfinished tag",
        `flowchart TD\n  A["<x"] --> B["<img src=${ATTACKER}>"]`,
      ],
      [
        "a double-quoted value",
        `flowchart TD\n  A[<x a="] --> B["<img src=${ATTACKER}>"]`,
      ],
    ])("does not let a quote in %s hide a later tag", (_name, source) => {
      const result = sanitize(source);
      // The earlier tag is left as inert text (`#lt;`), the image is removed
      expect(result).not.toMatch(TAG_WITH_ATTACKER_REGEX);
      expect(result).not.toContain("<img");
      expect(result).toContain("Image blocked");
    });

    it("drops comment lines like Mermaid does", () => {
      expect(
        sanitize("flowchart TD\n  %% a comment\n  A --> B\n%%{init: {}}%%")
      ).toBe("flowchart TD\n  A --> B\n%%{init: {}}%%");
    });

    it.each([
      ["mask", "mask"],
      ["filter", "filter"],
      ["clip-path", "clip-path"],
      ["fill", "fill"],
      ["stroke", "stroke"],
      ["marker-end", "marker-end"],
      ["cursor", "cursor"],
      ["escaped", "mask"],
    ])("removes a disallowed url() in a %s attribute", (name, attribute) => {
      const url =
        name === "escaped" ? `\\75 rl(${ATTACKER})` : `url(${ATTACKER})`;
      const result = sanitize(
        `flowchart TD\n  A["<svg><rect ${attribute}='${url}'/></svg>"] --> B`
      );
      expect(result).not.toContain("attacker.example");
      expect(result).toContain("<rect");
    });

    it("keeps local url(#id) in presentation attributes", () => {
      const source = `A["<svg><rect mask='url(#m)' fill='url(#g)' stroke='red'/></svg>"]`;
      expect(sanitize(source)).toBe(source);
    });

    it("escapes & in a rewritten URL", () => {
      const result = sanitize(
        `A["<img src='https://cdn.example.com/a.png'>"]`,
        RESTRICTED,
        (url) => `https://proxy.example/?u=${encodeURIComponent(url)}&w=100`
      );
      expect(result).toBe(
        `A["<img src='https://proxy.example/?u=https%3A%2F%2Fcdn.example.com%2Fa.png&amp;w=100'>"]`
      );
    });

    it("resolves relative URLs against defaultOrigin", () => {
      const options = {
        ...RESTRICTED,
        allowedImagePrefixes: ["https://app.example.com/"],
      };
      const allowed = `A["<img src='/images/a.png'>"]`;
      expect(sanitize(allowed, options)).toBe(allowed);
      expect(
        sanitize(`A["<img src='//attacker.example/a.png'>"]`, options)
      ).not.toContain("attacker");
    });
  });

  describe("shape images", () => {
    it.each([
      ["double-quoted", `A@{ img: "${ATTACKER}", label: "hi" }`],
      ["single-quoted", `A@{ img: '${ATTACKER}', label: "hi" }`],
      ["unquoted", `A@{ img: ${ATTACKER}, label: "hi" }`],
      ["quoted key", `A@{ "img": "${ATTACKER}", label: "hi" }`],
      ["single-quoted key", `A@{ 'img': "${ATTACKER}", label: "hi" }`],
      ["escaped key", `A@{ "im\\u0067": "${ATTACKER}", label: "hi" }`],
      [
        "escaped value",
        `A@{ img: "https\\x3a//attacker.example/p", label: "hi" }`,
      ],
      ["no space", `A@{img:"${ATTACKER}",label:"hi"}`],
      ["block mapping", `A@{\n  img: "${ATTACKER}"\n  label: "hi"\n}`],
      [
        "trailing comment",
        `A@{\n  img: ${ATTACKER} # tracker\n  label: "hi"\n}`,
      ],
    ])("removes a disallowed %s image and keeps the rest", (_name, shape) => {
      const result = sanitize(`flowchart TD\n  ${shape}\n  A --> B`);
      expect(result).not.toContain("attacker");
      expect(result).toMatch(LABEL_REGEX);
      expect(result).toContain("A --> B");
    });

    it("keeps the other entries untouched", () => {
      expect(
        sanitize(`A@{ img: "${ATTACKER}", label: "hi", w: 50, h: 50 }`)
      ).toBe('A@{ label: "hi", w: 50, h: 50 }');
      expect(sanitize(`A@{ label: "hi", img: "${ATTACKER}" }`)).toBe(
        'A@{ label: "hi"}'
      );
    });

    it("removes the whole block when the image was the only entry", () => {
      expect(
        sanitize(`flowchart TD\n  A@{ img: "${ATTACKER}" }\n  A --> B`)
      ).toBe("flowchart TD\n  A\n  A --> B");
      expect(sanitize(`A@{ img: "" }`)).toBe("A");
    });

    it("keeps allowed images", () => {
      const source = `A@{ img: "https://cdn.example.com/a.png", label: "hi", w: 50 }`;
      expect(sanitize(source)).toBe(source);
    });

    it("rewrites allowed images with urlTransform", () => {
      const result = sanitize(
        `A@{ img: "https://cdn.example.com/a.png", label: "hi" }`,
        RESTRICTED,
        (url) => url.replace("cdn.example.com", "edge.example.com")
      );
      expect(result).toBe(
        'A@{ img: "https://edge.example.com/a.png", label: "hi" }'
      );
    });

    it("removes tags that YAML escapes spell in a label", () => {
      for (const label of [
        `<img src=\\"${ATTACKER}\\">`,
        `<img\\nsrc=${ATTACKER}>`,
        `\\x3cimg src='${ATTACKER}'>`,
      ]) {
        const result = sanitize(`A@{ shape: rect, label: "${label}" }`);
        expect(result).not.toContain("attacker");
        expect(result).toContain("shape: rect");
      }
    });

    it("fails closed on metadata it cannot read", () => {
      for (const metadata of [
        `? img : "${ATTACKER}"`,
        `&a img: "${ATTACKER}"`,
        `label: [x], img: "${ATTACKER}"`,
        `img: "${ATTACKER}", label: 'unterminated`,
      ]) {
        expect(sanitize(`A@{ ${metadata} }`)).not.toContain("attacker");
      }
    });

    it.each([
      ["a comment", `%% @{ "\nflowchart TD\n  A@{ img: "${ATTACKER}" }`],
      [
        "an unclosed block",
        `flowchart TD\n  X@{ label: "oops\n  A@{ img: "${ATTACKER}" }`,
      ],
      [
        "an unclosed block without quotes",
        `flowchart TD\n  X@{\n  A@{ img: "${ATTACKER}" }`,
      ],
      [
        "an unclosed comment block",
        `flowchart TD\n  %% X@{ "\n  A@{ img: "${ATTACKER}", label: "hi" }`,
      ],
    ])("does not let %s hide a later image", (_name, source) => {
      expect(sanitize(source)).not.toContain("attacker");
    });

    it("leaves ordinary shapes alone", () => {
      const source =
        'A@{ shape: cloud, label: "He said: hi" }\nB@{ shape: rect }';
      expect(sanitize(source)).toBe(source);
    });
  });

  describe("CSS", () => {
    it.each([
      [
        "style attribute",
        `A["<span style='background:url(${ATTACKER})'>x</span>"]`,
      ],
      [
        "escaped url",
        `A["<span style='background:\\75 rl(${ATTACKER})'>x</span>"]`,
      ],
      [
        "entity-encoded url",
        `A["<span style='background:u&#114;l(${ATTACKER})'>x</span>"]`,
      ],
      ["style element", `A["<style>.a{background:url(${ATTACKER})}</style>x"]`],
      ["@import", `A["<style>@import '${ATTACKER}';</style>x"]`],
      ["classDef", `classDef c fill:url(${ATTACKER})`],
      ["classDef entities", `classDef c fill:url#40;${ATTACKER}#41;`],
      ["style statement", `style A fill:url(${ATTACKER})`],
      ["linkStyle", `linkStyle 0 stroke:url(${ATTACKER})`],
      [
        "init themeCSS",
        `%%{init: {"themeCSS": ".node{background:url(${ATTACKER})}"}}%%`,
      ],
      [
        "init themeCSS with escapes",
        `%%{init: {"themeCSS": ".node{background:\\u0075rl(${ATTACKER})}"}}%%`,
      ],
      [
        "init themeVariables",
        `%%{init: {"themeVariables": {"primaryColor": "red;} .node{background:url(${ATTACKER})"}}}%%`,
      ],
      [
        "multi-line init",
        `%%{\n  init: {\n    "themeCSS": ".a{background:url(${ATTACKER})}"\n  }\n}%%`,
      ],
    ])("removes %s", (_name, unit) => {
      const result = sanitize(`${unit}\nflowchart TD\n  A --> B`);
      expect(result).not.toContain("attacker");
      expect(result).toContain("flowchart TD");
      expect(result).toContain("A --> B");
    });

    it("removes configuration in frontmatter", () => {
      const result = sanitize(
        `---\ntitle: T\nconfig:\n  themeCSS: ".a{background:url(${ATTACKER})}"\n---\nflowchart TD\n  A --> B`
      );
      expect(result).not.toContain("attacker");
      expect(result).toContain("flowchart TD\n  A --> B");
    });

    it.each([
      ["fontFamily", '"x;background:u\\\n    rl(https://attacker.example/p)"'],
      ["themeCSS", '".node{fill:u\\\n    rl(https://attacker.example/p)}"'],
      [
        "eight-digit YAML escape",
        '".node{fill:\\U00000075rl(https://attacker.example/p)}"',
      ],
      [
        "escaped function",
        '".node{fill:\\u0075\\\n    rl(https://attacker.example/p)}"',
      ],
      ["CRLF", '".node{fill:u\\\r\n    rl(https://attacker.example/p)}"'],
      [
        "multiple continuations",
        '".node{fill:u\\\n    r\\\n    l(https://attacker.example/p)}"',
      ],
    ])("blocks CSS hidden by YAML line continuation: %s", (key, value) => {
      const property = key === "fontFamily" ? "fontFamily" : "themeCSS";
      const source = `---\nconfig:\n  ${property}: ${value}\n---\nflowchart LR\n  A --> B`;
      expect(sanitize(source)).toBe("flowchart LR\n  A --> B");
    });

    it("keeps local url(#id) references and harmless CSS", () => {
      for (const source of [
        `A["<span style='fill:url(#gradient)'>x</span>"]`,
        `A["<style>.a{fill:url(#gradient)}</style>x"]`,
        "classDef c fill:#f9f,stroke:#333,stroke-width:4px",
        "style A fill:#f9f,stroke:#333",
        "linkStyle 0 stroke:#ff3,stroke-width:4px",
        `%%{init: {"theme": "dark", "themeVariables": {"primaryColor": "#ff0000"}}}%%`,
        "---\ntitle: T\nconfig:\n  theme: forest\n---\nflowchart TD\n  A --> B",
      ]) {
        expect(sanitize(source)).toBe(source);
      }
    });

    it("keeps allowed URLs in CSS", () => {
      const source = "classDef c background:url(https://cdn.example.com/a.png)";
      expect(sanitize(source)).toBe(source);
    });
  });

  describe("everything else", () => {
    it("leaves text that merely looks like a URL", () => {
      const source = [
        "flowchart TD",
        "  A[Visit https://example.com] --> B[mailto:a@example.com]",
        '  B --> C["see https://attacker.example/docs"]',
        "  C -->|url(https://x.example)| D",
        "  A@{ label: 'https://example.com' }",
      ].join("\n");
      expect(sanitize(source)).toBe(source);
    });

    it("leaves links to the post-render check", () => {
      const source = `flowchart TD\n  A["<a href='${ATTACKER}'>x</a>"]\n  click A "${ATTACKER}"`;
      expect(sanitize(source)).toBe(source);
    });

    it("leaves the source unchanged under a permissive policy", () => {
      const source = [
        `A["<img src='${ATTACKER}'>"]`,
        `B@{ img: "${ATTACKER}" }`,
        `classDef c fill:url(${ATTACKER})`,
      ].join("\n");
      expect(sanitize(source, PERMISSIVE)).toBe(source);
    });

    it("applies urlTransform without rehype-harden", () => {
      const policy = getUrlPolicy(undefined, (url) =>
        url.includes("attacker") ? null : url
      );
      if (!policy) {
        throw new Error("expected a policy");
      }
      const resolver = createUrlResolver(policy);
      expect(
        sanitizeMermaidSource(`A@{ img: "${ATTACKER}", label: "x" }`, resolver)
      ).toBe('A@{ label: "x" }');
    });
  });
});
