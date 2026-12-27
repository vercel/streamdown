import type { Link, Paragraph, PhrasingContent, Root, Text } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { describe, expect, it } from "vitest";
import { cjk, createCjkPlugin } from "../index";

const CJK_COMMA_OR_FULL_STOP = /[、。]/;

describe("cjk", () => {
  describe("plugin properties", () => {
    it("should have correct name and type", () => {
      expect(cjk.name).toBe("cjk");
      expect(cjk.type).toBe("cjk");
    });

    it("should have remarkPluginsBefore array", () => {
      expect(cjk.remarkPluginsBefore).toBeDefined();
      expect(Array.isArray(cjk.remarkPluginsBefore)).toBe(true);
      expect(cjk.remarkPluginsBefore.length).toBe(1);
    });

    it("should have remarkPluginsAfter array", () => {
      expect(cjk.remarkPluginsAfter).toBeDefined();
      expect(Array.isArray(cjk.remarkPluginsAfter)).toBe(true);
      expect(cjk.remarkPluginsAfter.length).toBe(2);
    });

    it("should have remarkPlugins array for backwards compatibility", () => {
      expect(cjk.remarkPlugins).toBeDefined();
      expect(Array.isArray(cjk.remarkPlugins)).toBe(true);
      expect(cjk.remarkPlugins.length).toBe(3);
    });
  });
});

describe("createCjkPlugin", () => {
  it("should create plugin with correct properties", () => {
    const plugin = createCjkPlugin();
    expect(plugin.name).toBe("cjk");
    expect(plugin.type).toBe("cjk");
    expect(plugin.remarkPluginsBefore).toBeDefined();
    expect(plugin.remarkPluginsAfter).toBeDefined();
    expect(plugin.remarkPlugins).toBeDefined();
  });

  it("should create independent plugin instances", () => {
    const plugin1 = createCjkPlugin();
    const plugin2 = createCjkPlugin();

    expect(plugin1).not.toBe(plugin2);
    expect(plugin1.remarkPluginsBefore).not.toBe(plugin2.remarkPluginsBefore);
    expect(plugin1.remarkPluginsAfter).not.toBe(plugin2.remarkPluginsAfter);
  });

  it("preserves single tildes as text when singleTilde is false", async () => {
    const plugin = createCjkPlugin({ singleTilde: false });
    const processor = unified()
      .use(remarkParse)
      .use(plugin.remarkPluginsBefore)
      .use(remarkGfm, { singleTilde: false })
      .use(plugin.remarkPluginsAfter);
    const tree = await processor.run(processor.parse("~単語~ and ~~二重~~"));

    expect(tree).toMatchObject({
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            { type: "text", value: "~単語~ and " },
            { type: "delete", children: [{ type: "text", value: "二重" }] },
          ],
        },
      ],
    });
  });
});

describe("CJK autolink boundary splitting", () => {
  const processMarkdown = async (markdown: string) => {
    // Autolink boundary plugin is in the "after" array (runs after remarkGfm)
    const [autolinkBoundaryPlugin] = cjk.remarkPluginsAfter;

    const processor = unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use([autolinkBoundaryPlugin])
      .use(remarkStringify);

    const result = await processor.run(processor.parse(markdown));
    return result as Root;
  };

  const getLinks = (tree: Root): Link[] => {
    const links: Link[] = [];
    visit(tree, "link", (node: Link) => {
      links.push(node);
    });
    return links;
  };

  const getTexts = (tree: Root): Text[] => {
    const texts: Text[] = [];
    visit(tree, "text", (node: Text) => {
      texts.push(node);
    });
    return texts;
  };

  it.each([
    ["***", ""],
    ["___", ""],
    ["~~~", ""],
    ["*_", "*"],
    ["_*", "_"],
    ["*~", "*"],
    ["~*", "~"],
  ])("should trim only the final same-marker run (case %#)", async (delimiters, retained) => {
    const tree = await processMarkdown(
      `https://example.com/a${delimiters}、続き`
    );

    expect(getLinks(tree).map((link) => link.url)).toEqual([
      `https://example.com/a${retained}`,
    ]);
    expect(
      getTexts(tree)
        .map((text) => text.value)
        .join("")
    ).toBe(`https://example.com/a${delimiters}、続き`);
  });

  it("should split autolink at CJK full stop", async () => {
    const tree = await processMarkdown("请访问 https://example.com。谢谢");
    const links = getLinks(tree);
    const texts = getTexts(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("https://example.com");

    const allText = texts.map((t) => t.value).join("");
    expect(allText).toContain("。谢谢");
  });

  it("should split autolink at ideographic comma", async () => {
    const tree = await processMarkdown("链接 https://example.com，更多文字");
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("https://example.com");
  });

  it("should split autolink at CJK question mark", async () => {
    const tree = await processMarkdown("是否访问 https://example.com？");
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("https://example.com");
  });

  it("should split autolink at CJK exclamation mark", async () => {
    const tree = await processMarkdown("访问 https://example.com！");
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("https://example.com");
  });

  it("should split autolink at CJK colon", async () => {
    const tree = await processMarkdown("链接：https://example.com：后面的文字");
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("https://example.com");
  });

  it("should split autolink at CJK parentheses", async () => {
    const tree = await processMarkdown("（https://example.com）");
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("https://example.com");
  });

  it("should split autolink at various CJK brackets", async () => {
    const brackets = [
      ["【", "】"],
      ["「", "」"],
      ["『", "』"],
      ["〈", "〉"],
      ["《", "》"],
    ];

    for (const [open, close] of brackets) {
      const tree = await processMarkdown(`${open}https://example.com${close}`);
      const links = getLinks(tree);

      expect(links.length).toBe(1);
      expect(links[0].url).toBe("https://example.com");
    }
  });

  it("should not split non-autolinks", async () => {
    const tree = await processMarkdown("[链接](https://example.com。谢谢)");
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    // Non-autolinks keep the full URL
    expect(links[0].url).toBe("https://example.com。谢谢");
  });

  it("should not split autolinks without CJK punctuation", async () => {
    const tree = await processMarkdown(
      "Visit https://example.com/path for more"
    );
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("https://example.com/path");
  });

  it("should handle multiple autolinks with CJK punctuation", async () => {
    const tree = await processMarkdown(
      "访问 https://example.com。还有 https://test.com！"
    );
    const links = getLinks(tree);

    expect(links.length).toBe(2);
    expect(links[0].url).toBe("https://example.com");
    expect(links[1].url).toBe("https://test.com");
  });

  it("should re-linkify URLs after fullwidth semicolon splits", async () => {
    // GFM treats the whole sequence as one autolink; after splitting at ；
    // subsequent bare URLs must become links too (issue #623).
    const tree = await processMarkdown(
      "参考资料：https://example.com/a；https://example.com/b；https://example.com/c"
    );
    const links = getLinks(tree);
    const texts = getTexts(tree);

    expect(links.length).toBe(3);
    expect(links[0].url).toBe("https://example.com/a");
    expect(links[1].url).toBe("https://example.com/b");
    expect(links[2].url).toBe("https://example.com/c");

    // Semicolons remain as standalone text between the three links
    const standalone = texts
      .filter((t) => t.value === "；" || t.value.startsWith("参考"))
      .map((t) => t.value);
    expect(standalone.join("")).toContain("；");
    expect(standalone.filter((v) => v === "；").length).toBe(2);
  });

  it("should re-linkify URLs after ideographic full stop when another URL follows", async () => {
    const tree = await processMarkdown("https://example.com。https://test.com");
    const links = getLinks(tree);

    expect(links.length).toBe(2);
    expect(links[0].url).toBe("https://example.com");
    expect(links[1].url).toBe("https://test.com");
  });

  it("should normalize subsequent www destinations without changing their labels", async () => {
    const markdown = "https://example.com；www.test.com";
    const tree = await processMarkdown(markdown);
    const links = getLinks(tree);

    expect(links.map((link) => link.url)).toEqual([
      "https://example.com",
      "http://www.test.com",
    ]);
    expect(links[1].children).toEqual([
      { type: "text", value: "www.test.com" },
    ]);
    expect(
      getTexts(tree)
        .map((text) => text.value)
        .join("")
    ).toBe(markdown);
  });

  it.each([
    "https://",
    "http://",
    "www.",
    "mailto:",
  ])("should leave an incomplete subsequent %s prefix as text", async (prefix) => {
    const markdown = `https://example.com；${prefix}；结束`;
    const tree = await processMarkdown(markdown);

    expect(getLinks(tree).map((link) => link.url)).toEqual([
      "https://example.com",
    ]);
    expect(
      getTexts(tree)
        .map((text) => text.value)
        .join("")
    ).toBe(markdown);
  });

  it("should preserve prose and punctuation while recognizing subsequent URLs", async () => {
    const markdown =
      "https://example.com；参考：https://test.com/a；更多：www.other.com。结束";
    const tree = await processMarkdown(markdown);

    expect(getLinks(tree).map((link) => link.url)).toEqual([
      "https://example.com",
      "https://test.com/a",
      "http://www.other.com",
    ]);
    expect(
      getTexts(tree)
        .map((text) => text.value)
        .join("")
    ).toBe(markdown);
  });

  it.each([
    ["https://test.com/a).；结束", ["https://test.com/a"]],
    ["abchttps://test.com；结束", []],
    ["www.invalid_；结束", []],
    ["**www.**；结束", []],
    ["**www.invalid_**；结束", []],
    ["https://test.com/path/**；结束", ["https://test.com/path/**"]],
    [
      "https://test.com/**https://other.com/**。",
      ["https://test.com/**https://other.com/**"],
    ],
    ["test@example.com；结束", ["mailto:test@example.com"]],
    ["**说明**；https://test.com；结束", ["https://test.com"]],
    ["😀说明；；https://test.com；结束", ["https://test.com"]],
  ])("should apply GFM text autolinking to %s", async (trailing, urls) => {
    const markdown = `https://example.com；${trailing}`;
    const tree = await processMarkdown(markdown);

    expect(getLinks(tree).map((link) => link.url)).toEqual([
      "https://example.com",
      ...urls,
    ]);
    expect(
      getTexts(tree)
        .map((text) => text.value)
        .join("")
    ).toBe(markdown);
    const paragraph = tree.children[0];
    expect(paragraph.type).toBe("paragraph");
    if (paragraph.type === "paragraph") {
      expect(
        paragraph.children.every(
          (child) => child.type === "link" || child.type === "text"
        )
      ).toBe(true);
    }
  });

  it("should handle mailto links", async () => {
    const tree = await processMarkdown("邮件：mailto:test@example.com。谢谢");
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("mailto:test@example.com");
  });

  it("should handle www links", async () => {
    const tree = await processMarkdown("访问 www.example.com 谢谢");
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    // GFM autolink converts www to http(s)
    expect(new URL(links[0].url).hostname).toBe("www.example.com");
  });

  it("should split www links at CJK punctuation", async () => {
    const markdown = "访问 www.example.com。谢谢";
    const tree = await processMarkdown(markdown);
    const links = getLinks(tree);

    expect(links.map((link) => link.url)).toEqual(["http://www.example.com"]);
    expect(links[0].children).toEqual([
      { type: "text", value: "www.example.com" },
    ]);
    expect(
      getTexts(tree)
        .map((text) => text.value)
        .join("")
    ).toBe(markdown);
  });

  it("should split www links with a path at CJK punctuation", async () => {
    const markdown = "参考：www.example.com/docs，然后 https://test.com";
    const tree = await processMarkdown(markdown);

    expect(getLinks(tree).map((link) => link.url)).toEqual([
      "http://www.example.com/docs",
      "https://test.com",
    ]);
    expect(
      getTexts(tree)
        .map((text) => text.value)
        .join("")
    ).toBe(markdown);
  });

  it("should not split links whose text is the URL without its protocol", async () => {
    const tree = await processMarkdown(
      "[example.com/a。b](http://example.com/a。b)"
    );
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("http://example.com/a。b");
  });

  it("should not split explicit links whose text matches the URL", async () => {
    const tree = await processMarkdown(
      "[www.example.com/a。b](http://www.example.com/a。b) 和 [https://example.com/a。b](https://example.com/a。b)"
    );

    expect(getLinks(tree).map((link) => link.url)).toEqual([
      "http://www.example.com/a。b",
      "https://example.com/a。b",
    ]);
  });

  it("should not split angle bracket autolinks", async () => {
    const tree = await processMarkdown("<https://example.com/a。b>");
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("https://example.com/a。b");
  });

  it("should not split if CJK punctuation is at start of URL", async () => {
    // This shouldn't match the autolink pattern anyway
    const tree = await processMarkdown("。https://example.com");
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    // URL starts after the punctuation
    expect(links[0].url).toBe("https://example.com");
  });
});

describe("CJK autolink edge cases", () => {
  const processMarkdown = async (markdown: string) => {
    const [autolinkBoundaryPlugin] = cjk.remarkPluginsAfter;

    const processor = unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use([autolinkBoundaryPlugin])
      .use(remarkStringify);

    const result = await processor.run(processor.parse(markdown));
    return result as Root;
  };

  const getLinks = (tree: Root): Link[] => {
    const links: Link[] = [];
    visit(tree, "link", (node: Link) => links.push(node));
    return links;
  };

  it("should not split links with multiple children (non-autolinks)", async () => {
    // Markdown links like [text **bold**](url) have multiple children
    const tree = await processMarkdown(
      "[Visit **here**](https://example.com。test)"
    );
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    // Link with multiple children should not be treated as autolink
    expect(links[0].url).toBe("https://example.com。test");
  });

  it("should not split links where text differs from URL", async () => {
    // [custom text](url) is not an autolink literal
    const tree = await processMarkdown(
      "[Click me](https://example.com。something)"
    );
    const links = getLinks(tree);

    expect(links.length).toBe(1);
    expect(links[0].url).toBe("https://example.com。something");
  });

  it("should not split non-http/mailto/www URLs", async () => {
    // ftp:// and other protocols should not be split
    const tree = await processMarkdown("ftp://example.com。test");
    // This won't be an autolink (GFM only autolinks http/https/mailto/www)
    const links = getLinks(tree);
    expect(links.length).toBe(0);
  });
});

describe("CJK autolink boundary plugin direct AST tests", () => {
  const getPluginTransform = () => {
    const plugin = cjk.remarkPluginsAfter[0] as () => (tree: Root) => void;
    return plugin();
  };

  it.each([
    "*",
    "_",
    "~",
  ])("should split long non-trailing %s runs without backtracking", (marker) => {
    const transform = getPluginTransform();
    // Exercise just the boundary transform so parser performance cannot mask
    // a regression in delimiter extraction. No opening emphasis is needed.
    for (const length of [25_000, 50_000, 100_000]) {
      const head = `https://example.com/${marker.repeat(length)}a`;
      const label = `${head}、続き`;
      const tree: Root = {
        type: "root",
        children: [
          {
            type: "paragraph",
            children: [
              {
                type: "link",
                url: label,
                children: [{ type: "text", value: label }],
              },
            ],
          },
        ],
      };

      const start = performance.now();
      transform(tree);
      const elapsed = performance.now() - start;

      expect((tree.children[0] as Paragraph).children).toEqual([
        {
          type: "link",
          url: head,
          children: [{ type: "text", value: head }],
        },
        { type: "text", value: "、" },
        { type: "text", value: "続き" },
      ]);
      // A generous ceiling (normally milliseconds), not a noisy timing ratio:
      // the former quadratic regex takes seconds at these input sizes.
      expect(elapsed).toBeLessThan(1000);
    }
  });

  it.each([
    "*",
    "_",
    "~",
  ])("should extract a long trailing %s run", (marker) => {
    const transform = getPluginTransform();
    const closing = marker.repeat(100_000);
    const head = "https://example.com/a";
    const label = `${head}${closing}、続き`;
    const tree: Root = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            {
              type: "link",
              url: label,
              children: [{ type: "text", value: label }],
            },
          ],
        },
      ],
    };

    transform(tree);

    expect((tree.children[0] as Paragraph).children).toEqual([
      {
        type: "link",
        url: head,
        children: [{ type: "text", value: head }],
      },
      { type: "text", value: closing },
      { type: "text", value: "、" },
      { type: "text", value: "続き" },
    ]);
  });

  it("should skip link nodes without parent (defensive guard)", () => {
    const transform = getPluginTransform();

    // When root itself is a link, visit calls back with parent=undefined
    const tree = {
      type: "link",
      url: "https://example.com。test",
      children: [{ type: "text", value: "https://example.com。test" }],
    } as unknown as Root;

    transform(tree);

    // Should be unchanged — the guard returns early
    expect((tree as unknown as Link).url).toBe("https://example.com。test");
  });

  it("should skip autolink literals without recognized URL prefix", () => {
    const transform = getPluginTransform();

    const tree: Root = {
      type: "root",
      children: [
        {
          type: "link",
          url: "ftp://example.com。test",
          children: [{ type: "text", value: "ftp://example.com。test" }],
        } as Link,
      ],
    };

    transform(tree);

    // Should be unchanged — non-http/mailto/www URLs are skipped
    expect((tree.children[0] as Link).url).toBe("ftp://example.com。test");
  });
});

describe("CJK punctuation boundary characters", () => {
  const CJK_PUNCTUATION = [
    "。", // Ideographic full stop
    "．", // Fullwidth full stop
    "，", // Fullwidth comma
    "、", // Ideographic comma
    "？", // Fullwidth question mark
    "！", // Fullwidth exclamation mark
    "：", // Fullwidth colon
    "；", // Fullwidth semicolon
    "（", // Fullwidth left parenthesis
    "）", // Fullwidth right parenthesis
    "【", // Left black lenticular bracket
    "】", // Right black lenticular bracket
    "「", // Left corner bracket
    "」", // Right corner bracket
    "『", // Left white corner bracket
    "』", // Right white corner bracket
    "〈", // Left angle bracket
    "〉", // Right angle bracket
    "《", // Left double angle bracket
    "》", // Right double angle bracket
  ];

  it("should recognize all CJK punctuation characters", async () => {
    // Autolink boundary plugin is in the "after" array (runs after remarkGfm)
    const [autolinkBoundaryPlugin] = cjk.remarkPluginsAfter;

    for (const punct of CJK_PUNCTUATION) {
      const markdown = `https://example.com${punct}后`;

      const processor = unified()
        .use(remarkParse)
        .use(remarkGfm)
        .use([autolinkBoundaryPlugin])
        .use(remarkStringify);

      const tree = (await processor.run(processor.parse(markdown))) as Root;
      const links: Link[] = [];
      visit(tree, "link", (node: Link) => links.push(node));

      expect(links.length).toBe(1);
      expect(links[0].url).toBe("https://example.com");
    }
  });
});

describe("Emphasis around autolinks before CJK punctuation", () => {
  const processor = unified()
    .use(remarkParse)
    .use(cjk.remarkPluginsBefore)
    .use(remarkGfm)
    .use(cjk.remarkPluginsAfter);

  // Adjacent text nodes are merged so the split pieces compare equal to a
  // single text node from the parser
  const shape = (node: Root | PhrasingContent | Paragraph): string => {
    if (node.type === "text") {
      return JSON.stringify(node.value);
    }
    const children: string[] = [];
    let text = "";
    for (const child of "children" in node ? node.children : []) {
      if (child.type === "text") {
        text += child.value;
        continue;
      }
      if (text) {
        children.push(JSON.stringify(text));
        text = "";
      }
      children.push(shape(child as PhrasingContent));
    }
    if (text) {
      children.push(JSON.stringify(text));
    }
    const url = node.type === "link" ? `<${node.url}>` : "";
    return `${node.type}${url}(${children.join(",")})`;
  };

  const render = (markdown: string) =>
    shape(processor.runSync(processor.parse(markdown), markdown) as Root);

  // GFM parses these correctly when a space separates the closing delimiter
  // from the punctuation, so that output, minus the space, is the expectation
  it.each([
    "日本語版は **https://example.com/**、英語版は別ページです。",
    "日本語版は **https://example.com/**、 英語版は別ページです。",
    "見て *https://example.com/*、次",
    "見て __https://example.com/__、次",
    "見て _https://example.com/_、次",
    "見て ***https://example.com/***、次",
    "見て ***https://example.com/**、次",
    "見て ~~https://example.com/~~、次",
    "見て ~https://example.com/~、次",
    "見て **www.example.com/**、次",
    "は**https://example.com/**、次",
    "see **https://example.com/a**。次",
    "は__https://example.com/__、次",
    "foo__https://example.com/__、次",
    "見て \\*\\*https://example.com/**、次",
    "見て \\*https://example.com/*、次",
    "見て \\\\**https://example.com/**、次",
    "見て https://example.com/**、次",
    "見て https://example.com/a_、次",
    "見て https://example.com/a~、次",
    "見て https://example.com/a.、次",
    "見て (https://example.com/a)、次",
    "見て https://example.com/a(b)、次",
    "見て **https://example.com/.**、次",
    "見て **https://example.com/**.、次",
    "日本語版は **ここ https://example.com/**、次",
    "見て **foo `code` https://example.com/**、次",
    "見て **A &amp; B https://example.com/**、次",
    "見て **A \\* B https://example.com/**、次",
    "見て &amp; **A &amp; B https://example.com/**、次",
    "見て \\* **A \\* B https://example.com/**、次",
    "見て **A \\*\\* B https://example.com/**、次",
    "見て \\*\\*A &amp; B https://example.com/**、次",
    "見て **A &#x2A; B https://example.com/**、次",
    "見て **A &#42; B https://example.com/**、次",
    "見て **A &ast; B https://example.com/**、次",
    "見て &ast;&ast;A https://example.com/**、次",
    "見て &#x2A;&#x2A;A https://example.com/**、次",
    "見て **A &fjlig; B https://example.com/**、次",
    "見て **A &#128512; B https://example.com/**、次",
    "見て **A &notanentity; &amp; B https://example.com/**、次",
    "見て &amp;amp; **A &amp;amp; B https://example.com/**、次",
    "見て \\\\**A &amp; B https://example.com/**、次",
    "見て __A &amp; B https://example.com/__、次",
    "見て _A \\_ B https://example.com/_、次",
    "見て ~~A &amp; B https://example.com/~~、次",
    "見て ~A \\~ B https://example.com/~、次",
    "見て ***A &amp; B https://example.com/***、次",
    "見て ***A \\* B https://example.com/**、次",
    "見て **A *B* &amp; C https://example.com/**、次",
    "見て &amp; **A `code` &amp; B https://example.com/**、次",
    "見て **A\n  B &amp; C https://example.com/**、次",
    "> 見て **A\n> B &amp; C https://example.com/**、次",
    "[**https://example.com/**](https://example.com/)、次",
    "日本語版は **[https://example.com/](https://example.com/)**、英語版",
  ])("should parse %s like GFM does with a space before the punctuation", (markdown) => {
    const boundary = CJK_COMMA_OR_FULL_STOP.exec(markdown)?.index ?? -1;
    const spaced = `${markdown.slice(0, boundary)} ${markdown.slice(boundary)}`;
    const expected = render(spaced).replace(
      ` ${markdown[boundary]}`,
      markdown[boundary]
    );

    expect(render(markdown)).toBe(expected);
  });

  it.each([
    "**https://example.com/a**、**https://example.com/b**。",
    "https://example.com；__https://test.com__；*www.other.com/docs*。结束",
    "https://example.com、~~https://test.com/~~、~https://other.com/~。",
    "https://example.com、foo__https://test.com/__、次",
    "https://example.com、***https://test.com/**、次",
    "https://example.com、、**https://test.com/a_(b_(c))**；；次",
    "https://example.com、**https://test.com/**.、次",
    "https://example.com、**https://test.com/.**、次",
  ])("keeps delimiters out of subsequent URL destinations in %s", (markdown) => {
    const spaced = markdown.replaceAll(/([、；。])/g, " $1");
    expect(render(markdown)).toBe(
      render(spaced).replaceAll(/ ([、；。])/g, "$1")
    );
  });

  it("keeps an escaped opener literal before a subsequent URL", () => {
    const result = render("https://example.com、\\*https://test.com/*、次");
    expect(result).toContain('link<https://test.com/>("https://test.com/")');
    expect(result).not.toContain("emphasis(");
  });

  it("strips trailing entity-like punctuation before CJK punctuation from the URL", () => {
    expect(render("見て https://example.com/a&amp;、次")).toBe(
      'root(paragraph("見て ",link<https://example.com/a>("https://example.com/a"),"&amp;、次"))'
    );
  });

  it("does not open strong emphasis on intraword underscores before a bare URL", () => {
    expect(render("foo__https://example.com/__、英語版")).toBe(
      'root(paragraph("foo__",link<https://example.com/>("https://example.com/"),"__、英語版"))'
    );
  });

  it("applies remark-cjk-friendly mod-3 rules to partially escaped openers", () => {
    // Under remark-cjk-friendly, `**` before `、` is left-flanking so `1 + 2`
    // cannot pair; when `.` intervenes after an alphanumeric, it can.
    expect(render("見て \\**https://example.com/**、次")).toBe(
      'root(paragraph("見て **",link<https://example.com/>("https://example.com/"),"**、次"))'
    );
    expect(render("見て \\**https://example.com/a**、次")).toBe(
      'root(paragraph("見て **",link<https://example.com/a>("https://example.com/a"),"**、次"))'
    );
    expect(render("見て \\**https://example.com/a**.、次")).toBe(
      'root(paragraph("見て *",emphasis(link<https://example.com/a>("https://example.com/a")),"*.、次"))'
    );
    expect(render("見て \\**A https://example.com/**、次")).toBe(
      'root(paragraph("見て **A ",link<https://example.com/>("https://example.com/"),"**、次"))'
    );
    expect(render("見て \\**A &amp; B https://example.com/a**.、次")).toBe(
      'root(paragraph("見て *",emphasis("A & B ",link<https://example.com/a>("https://example.com/a")),"*.、次"))'
    );
    expect(render("見て **A \\** B https://example.com/**、次")).toBe(
      'root(paragraph("見て *",emphasis("A *")," B ",link<https://example.com/>("https://example.com/"),"**、次"))'
    );
    expect(render("見て **A \\** B https://example.com/a**.、次")).toBe(
      'root(paragraph("見て ",emphasis(emphasis("A *")," B ",link<https://example.com/a>("https://example.com/a")),"*.、次"))'
    );
  });

  it("should strike through an autolink between single tildes by default", () => {
    expect(render("見て ~https://example.com/~、次")).toBe(
      'root(paragraph("見て ",delete(link<https://example.com/>("https://example.com/")),"、次"))'
    );
  });

  it("should leave single tildes literal when singleTilde is false", () => {
    const plugin = createCjkPlugin({ singleTilde: false });
    const noSingleTilde = unified()
      .use(remarkParse)
      .use(plugin.remarkPluginsBefore)
      .use(remarkGfm, { singleTilde: false })
      .use(plugin.remarkPluginsAfter);
    const markdown = "見て ~https://example.com/~、次";

    expect(
      shape(
        noSingleTilde.runSync(noSingleTilde.parse(markdown), markdown) as Root
      )
    ).toBe(
      'root(paragraph("見て ~",link<https://example.com/>("https://example.com/"),"~、次"))'
    );

    const list = "https://example.com、~https://test.com/~、次";
    expect(
      shape(noSingleTilde.runSync(noSingleTilde.parse(list), list) as Root)
    ).toBe(
      'root(paragraph(link<https://example.com>("https://example.com"),"、~",link<https://test.com/>("https://test.com/"),"~、次"))'
    );
  });
});
