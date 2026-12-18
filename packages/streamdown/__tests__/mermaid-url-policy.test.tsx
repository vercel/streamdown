import { render } from "@testing-library/react";
import { type HardenOptions, harden } from "rehype-harden";
import { describe, expect, it } from "vitest";
import { defaultRehypePlugins, Streamdown } from "../index";
import {
  createUrlResolver,
  getUrlPolicy,
  getUrlPolicyKey,
  type UrlPolicy,
} from "../lib/mermaid/harden";
import { rehypeHarden } from "../lib/rehype/harden";

const RESTRICTED: HardenOptions = {
  allowedImagePrefixes: ["https://cdn.example.com/"],
  allowedLinkPrefixes: ["https://docs.example.com/"],
  allowedProtocols: ["mailto"],
  allowDataImages: false,
  defaultOrigin: "https://app.example.com",
};

const resolverFor = (
  options: HardenOptions | undefined,
  urlTransform?: Parameters<typeof getUrlPolicy>[1]
) => {
  const policy = getUrlPolicy(
    options ? [[harden, options]] : [harden],
    urlTransform
  );
  if (!policy) {
    throw new Error("expected a policy");
  }
  return createUrlResolver(policy);
};

describe("getUrlPolicy", () => {
  it("returns undefined when nothing restricts URLs", () => {
    expect(getUrlPolicy(undefined, undefined)).toBeUndefined();
    expect(getUrlPolicy([], undefined)).toBeUndefined();
    expect(getUrlPolicy([defaultRehypePlugins.sanitize], undefined)).toBe(
      undefined
    );
  });

  it("reads options from rehype-harden tuples", () => {
    expect(getUrlPolicy([[harden, RESTRICTED]], undefined)).toEqual({
      hardenOptions: [RESTRICTED],
      urlTransform: undefined,
    });
  });

  it("reads a bare plugin as having no options", () => {
    expect(getUrlPolicy([harden], undefined)?.hardenOptions).toEqual([
      undefined,
    ]);
    expect(
      getUrlPolicy([[harden, undefined]], undefined)?.hardenOptions
    ).toEqual([undefined]);
    expect(getUrlPolicy([[harden, true]], undefined)?.hardenOptions).toEqual([
      undefined,
    ]);
  });

  it("recognizes Streamdown's own rehypeHarden and the default entry", () => {
    expect(
      getUrlPolicy([[rehypeHarden, RESTRICTED]], undefined)?.hardenOptions
    ).toEqual([RESTRICTED]);
    expect(
      getUrlPolicy([defaultRehypePlugins.harden], undefined)?.hardenOptions
    ).toHaveLength(1);
  });

  it("skips a disabled entry", () => {
    expect(getUrlPolicy([[harden, false]], undefined)).toBeUndefined();
  });

  it("finds plugins inside presets", () => {
    const preset = { plugins: [[harden, RESTRICTED]] as never };
    expect(getUrlPolicy([preset], undefined)?.hardenOptions).toEqual([
      RESTRICTED,
    ]);
  });

  it("keeps separate entries for rehypeHarden and harden", () => {
    const policy = getUrlPolicy(
      [
        [harden, RESTRICTED],
        [rehypeHarden, { allowedImagePrefixes: ["*"] }],
      ],
      undefined
    );
    expect(policy?.hardenOptions).toHaveLength(2);
  });

  it("merges repeated entries of one plugin the way unified does", () => {
    const policy = getUrlPolicy(
      [
        [harden, { allowedLinkPrefixes: ["*"] }],
        [harden, { allowDataImages: true }],
      ],
      undefined
    );
    expect(policy?.hardenOptions).toEqual([
      { allowedLinkPrefixes: ["*"], allowDataImages: true },
    ]);
  });

  it("creates a policy from urlTransform alone", () => {
    const urlTransform = (url: string) => url;
    expect(getUrlPolicy(undefined, urlTransform)).toEqual({
      hardenOptions: [],
      urlTransform,
    });
  });

  it("gives equal keys to equal options and different keys otherwise", () => {
    const key = (options: HardenOptions) =>
      getUrlPolicyKey(getUrlPolicy([[harden, options]], undefined));
    expect(key({ ...RESTRICTED })).toBe(key({ ...RESTRICTED }));
    expect(key(RESTRICTED)).not.toBe(
      key({ ...RESTRICTED, allowDataImages: true })
    );
    expect(getUrlPolicyKey(undefined)).toBe("");
  });
});

describe("createUrlResolver", () => {
  it("allows image URLs by prefix and blocks others", () => {
    const resolver = resolverFor(RESTRICTED);
    expect(resolver.image("https://cdn.example.com/a.png")).toBe(
      "https://cdn.example.com/a.png"
    );
    expect(resolver.image("https://attacker.example/a.png")).toBeNull();
    expect(resolver.image("https://cdn.example.com.attacker.example/")).toBe(
      null
    );
    expect(resolver.image("")).toBeNull();
  });

  it("resolves relative URLs against defaultOrigin", () => {
    const resolver = resolverFor({
      ...RESTRICTED,
      allowedImagePrefixes: ["https://app.example.com/"],
    });
    expect(resolver.image("/img/a.png")).toBe("/img/a.png");
    expect(resolver.image("//attacker.example/a.png")).toBeNull();
  });

  it("allows link URLs by prefix and protocol", () => {
    const resolver = resolverFor(RESTRICTED);
    expect(resolver.link("https://docs.example.com/a")).toBe(
      "https://docs.example.com/a"
    );
    expect(resolver.link("https://attacker.example/a")).toBeNull();
    expect(resolver.link("mailto:a@example.com")).toBe("mailto:a@example.com");
    expect(resolver.link("tel:123")).toBeNull();
    expect(resolver.link("javascript:alert(1)")).toBeNull();
    expect(resolver.link("#section")).toBe("#section");
  });

  it("honors allowDataImages", () => {
    const data =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    expect(resolverFor(RESTRICTED).image(data)).toBeNull();
    expect(
      resolverFor({ ...RESTRICTED, allowDataImages: true }).image(data)
    ).toBe(data);
  });

  it("supports the wildcard prefix", () => {
    const resolver = resolverFor({
      allowedImagePrefixes: ["*"],
      allowedLinkPrefixes: ["*"],
    });
    expect(resolver.image("https://anything.example/a.png")).toBe(
      "https://anything.example/a.png"
    );
    expect(resolver.link("https://anything.example/")).toBe(
      "https://anything.example/"
    );
  });

  it("blocks every http(s) URL for a bare rehype-harden, like the plugin", () => {
    const resolver = resolverFor(undefined);
    expect(resolver.image("https://example.com/a.png")).toBeNull();
    expect(resolver.link("https://example.com/")).toBeNull();
    expect(resolver.link("mailto:a@example.com")).toBe("mailto:a@example.com");
  });

  it("requires every harden entry to allow a URL", () => {
    const policy: UrlPolicy = {
      hardenOptions: [
        { allowedImagePrefixes: ["*"] },
        {
          allowedImagePrefixes: ["https://cdn.example.com/"],
          defaultOrigin: "https://app.example.com",
        },
      ],
    };
    const resolver = createUrlResolver(policy);
    expect(resolver.image("https://cdn.example.com/a.png")).toBe(
      "https://cdn.example.com/a.png"
    );
    expect(resolver.image("https://other.example/a.png")).toBeNull();
  });

  it("throws on invalid options like the plugin does", () => {
    expect(() =>
      resolverFor({ allowedImagePrefixes: ["https://cdn.example.com/"] })
    ).toThrow("defaultOrigin is required");
  });

  describe("urlTransform", () => {
    it("rewrites allowed URLs, with the key react-markdown uses", () => {
      const calls: [string, string][] = [];
      const resolver = resolverFor(
        { allowedImagePrefixes: ["*"], allowedLinkPrefixes: ["*"] },
        (url, key) => {
          calls.push([url, key]);
          return `https://proxy.example/?u=${encodeURIComponent(url)}`;
        }
      );
      expect(resolver.image("https://a.example/x.png")).toBe(
        "https://proxy.example/?u=https%3A%2F%2Fa.example%2Fx.png"
      );
      expect(resolver.link("https://a.example/")).toBe(
        "https://proxy.example/?u=https%3A%2F%2Fa.example%2F"
      );
      expect(calls).toEqual([
        ["https://a.example/x.png", "src"],
        ["https://a.example/", "href"],
      ]);
    });

    it("blocks URLs it returns nothing for", () => {
      for (const result of ["", null, undefined]) {
        const resolver = resolverFor(
          { allowedImagePrefixes: ["*"] },
          () => result
        );
        expect(resolver.image("https://a.example/x.png")).toBeNull();
      }
    });

    it("runs after rehype-harden, and alone", () => {
      let called = false;
      const resolver = resolverFor(RESTRICTED, (url) => {
        called = true;
        return url;
      });
      expect(resolver.image("https://attacker.example/a.png")).toBeNull();
      expect(called).toBe(false);

      const alone = createUrlResolver({
        hardenOptions: [],
        urlTransform: (url) => (url.includes("attacker") ? null : url),
      });
      expect(alone.image("https://attacker.example/a.png")).toBeNull();
      expect(alone.image("https://cdn.example.com/a.png")).toBe(
        "https://cdn.example.com/a.png"
      );
    });
  });

  describe("css", () => {
    const resolver = resolverFor({
      ...RESTRICTED,
      allowedImagePrefixes: ["https://cdn.example.com/"],
    });

    it("removes disallowed URLs and keeps local and allowed ones", () => {
      expect(resolver.css("fill:url(https://attacker.example/a)")).toBe(
        "fill:none"
      );
      expect(resolver.css("fill:url(#gradient)")).toBe("fill:url(#gradient)");
      expect(
        resolver.css("background:url(https://cdn.example.com/a.png)")
      ).toContain("cdn.example.com/a.png");
    });

    it("removes CSS escapes and @import", () => {
      expect(
        resolver.css("fill:\\75 rl(https://attacker.example/a)")
      ).not.toContain("attacker");
      expect(
        resolver.css("@import url(https://attacker.example/a.css);a{}")
      ).not.toContain("attacker");
    });

    it("applies urlTransform to the remaining URLs", () => {
      const transforming = resolverFor(
        { allowedImagePrefixes: ["*"] },
        (url) => (url.includes("blocked") ? null : url.replace("cdn", "edge"))
      );
      expect(
        transforming.css("a:url(https://cdn.example.com/a.png)")
      ).toContain("https://edge.example.com/a.png");
      expect(transforming.css("a:url(https://blocked.example.com/a.png)")).toBe(
        "a:none"
      );
      expect(transforming.css("a:url(#local)")).toBe("a:url(#local)");
    });

    const proxy = (url: string) =>
      url.includes("attacker")
        ? null
        : `https://proxy.example/?u=${encodeURIComponent(url)}`;
    const obfuscated = [
      '@import "https://attacker.example/a.css";a{color:red}',
      "@import url(https://attacker.example/a.css);a{color:red}",
      "a{background:\\75 rl(https://attacker.example/a.png)}",
      'a{background:image-set("https://attacker.example/a.png" 1x)}',
      'a{background:-webkit-image-set("https://attacker.example/a.png" 1x)}',
      'a{background:image("https://attacker.example/a.png")}',
      'a{background:src("https://attacker.example/a.png")}',
      "a{background:url(/*x*/https://attacker.example/a.png)}",
      "a{background:cross-fade(url(https://attacker.example/a.png), red 50%)}",
    ];

    it.each([
      [
        "urlTransform alone",
        createUrlResolver({ hardenOptions: [], urlTransform: proxy }),
      ],
      [
        "a permissive rehype-harden and urlTransform",
        resolverFor(
          {
            allowedImagePrefixes: ["*"],
            allowedLinkPrefixes: ["*"],
            allowedProtocols: ["*"],
          },
          proxy
        ),
      ],
    ])("applies urlTransform to every URL in CSS with %s", (_name, css) => {
      for (const text of obfuscated) {
        const result = css.css(text);
        expect(result).not.toContain("attacker");
        expect(result).not.toContain("@import");
      }
      expect(
        css.css('a{background:image-set("https://cdn.example.com/a.png" 1x)}')
      ).toContain(
        "url(https://proxy.example/?u=https%3A%2F%2Fcdn.example.com%2Fa.png)"
      );
      expect(css.css("a{fill:url(#grad)}")).toBe("a{fill:url(#grad)}");
      expect(css.css("a{fill:#f00}")).toBe("a{fill:#f00}");
    });
  });
});

// rehype-sanitize also filters URLs, so the pipeline here is rehype-harden only
describe("parity with rehype-harden in Streamdown", () => {
  const urls = [
    "https://cdn.example.com/a.png",
    "https://cdn.example.com/../a.png",
    "https://cdn.example.com%2f..%2fa.png",
    "https://cdn.example.com.attacker.example/a.png",
    "https://user:pass@cdn.example.com/a.png",
    "https://attacker.example/a.png",
    "/relative/a.png",
    "//attacker.example/a.png",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "blob:https://cdn.example.com/abc",
    "ftp://cdn.example.com/a.png",
    "HTTPS://CDN.EXAMPLE.COM/a.png",
    "https:cdn.example.com/a.png",
  ];

  it.each(urls)("treats %s as the markdown pipeline does", (url) => {
    const { container } = render(
      <Streamdown
        mode="static"
        rehypePlugins={[defaultRehypePlugins.raw, [harden, RESTRICTED]]}
      >
        {`<img src="${url}" alt="x">`}
      </Streamdown>
    );
    const rendered = container.querySelector("img")?.getAttribute("src");
    const resolved = resolverFor(RESTRICTED).image(url);
    expect(resolved).toBe(rendered ?? null);
  });
});
