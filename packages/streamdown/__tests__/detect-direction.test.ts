import { describe, expect, it } from "vitest";
import {
  detectStreamingTextDirection,
  detectTextDirection,
  stripFencedCode,
} from "../lib/detect-direction";

describe("detectTextDirection", () => {
  it("returns ltr for English text", () => {
    expect(detectTextDirection("Hello world")).toBe("ltr");
  });

  it("returns rtl for Arabic text", () => {
    expect(detectTextDirection("مرحبا بالعالم")).toBe("rtl");
  });

  it("returns rtl for Hebrew text", () => {
    expect(detectTextDirection("שלום עולם")).toBe("rtl");
  });

  it("skips markdown heading syntax", () => {
    expect(detectTextDirection("## مرحبا")).toBe("rtl");
  });

  it("skips leading punctuation and digits", () => {
    expect(detectTextDirection("123. مرحبا")).toBe("rtl");
  });

  it("handles bold/italic markdown", () => {
    expect(detectTextDirection("**שלום**")).toBe("rtl");
  });

  it("returns ltr for empty string", () => {
    expect(detectTextDirection("")).toBe("ltr");
  });

  it("returns ltr for numbers only", () => {
    expect(detectTextDirection("12345")).toBe("ltr");
  });

  it("returns ltr for mixed starting with Latin", () => {
    expect(detectTextDirection("Hello مرحبا")).toBe("ltr");
  });

  it("returns rtl for mixed starting with Arabic", () => {
    expect(detectTextDirection("مرحبا Hello")).toBe("rtl");
  });

  it("uses the content majority when an RTL sentence starts with an English identifier", () => {
    expect(
      detectTextDirection("React یک کتابخانه جاوااسکریپت بسیار محبوب است.")
    ).toBe("rtl");
  });

  it("does not let fenced code skew the direction of surrounding prose", () => {
    expect(
      detectTextDirection(
        "این یک نمونه است.\n\n```js\nconst example = true;\n```"
      )
    ).toBe("rtl");
  });

  it("handles Thaana script", () => {
    expect(detectTextDirection("ދިވެހި")).toBe("rtl");
  });

  it("handles inline code", () => {
    expect(detectTextDirection("`code` مرحبا")).toBe("rtl");
  });

  it("does not count Arabic digits as letters", () => {
    expect(detectTextDirection("Call ٠٥٠١٢٣٤٥٦٧ today")).toBe("ltr");
  });

  it("does not count Persian digits as letters", () => {
    expect(detectTextDirection("Invoice ۱۴۰۳/۰۵/۲۱")).toBe("ltr");
  });

  it("does not count Hebrew vowel points as letters", () => {
    expect(detectTextDirection("Read בְּרֵאשִׁית aloud")).toBe("ltr");
  });

  it("does not count Arabic vowel marks as letters", () => {
    expect(detectTextDirection("Word كِتَابٌ")).toBe("ltr");
  });

  it("gives text the same direction with and without vowel marks", () => {
    expect(detectTextDirection("Word كِتَابٌ")).toBe(
      detectTextDirection("Word كتاب")
    );
  });

  it("does not treat a leading Arabic digit as the first strong character", () => {
    expect(detectTextDirection("٣ abc אבג")).toBe("ltr");
  });

  it("returns rtl for pointed text with no Latin letters", () => {
    expect(detectTextDirection("בְּרֵאשִׁית")).toBe("rtl");
    expect(detectTextDirection("كِتَابٌ")).toBe("rtl");
  });

  it("returns rtl for an RTL sentence with digits in it", () => {
    expect(detectTextDirection("السعر ٢٥ ريال")).toBe("rtl");
  });

  it("returns rtl for Arabic digits with no letters", () => {
    expect(detectTextDirection("٢٠٢٤")).toBe("rtl");
    expect(detectTextDirection("۲۵٪")).toBe("rtl");
  });

  it("ignores HTML tags and their attributes", () => {
    expect(
      detectTextDirection('<span class="very-long-class-name">مرحبا</span>')
    ).toBe("rtl");
  });

  it("ignores nested HTML around Markdown syntax", () => {
    expect(detectTextDirection('<span class="x">**مرحبا**</span>')).toBe("rtl");
    expect(detectTextDirection("> <b>مرحبا</b>")).toBe("rtl");
    expect(detectTextDirection("<div>\n- مرحبا\n</div>")).toBe("rtl");
  });
});

describe("detectStreamingTextDirection", () => {
  it("returns ltr for English text", () => {
    expect(detectStreamingTextDirection("Hello world")).toBe("ltr");
  });

  it("returns rtl for Arabic text", () => {
    expect(detectStreamingTextDirection("مرحبا بالعالم")).toBe("rtl");
  });

  it("uses the first strong character over the majority of the text", () => {
    expect(
      detectStreamingTextDirection("ما از React و TypeScript استفاده می‌کنیم")
    ).toBe("rtl");
    expect(
      detectStreamingTextDirection("React و Vue دو کتابخانه محبوب هستند")
    ).toBe("ltr");
  });

  it("skips leading markup before the first strong character", () => {
    expect(detectStreamingTextDirection("<b>مرحبا</b>")).toBe("rtl");
    expect(
      detectStreamingTextDirection('<span class="highlight">مرحبا</span>')
    ).toBe("rtl");
    expect(detectStreamingTextDirection("<br/>مرحبا")).toBe("rtl");
    expect(
      detectStreamingTextDirection('<mention user_id="123">مرحبا</mention>')
    ).toBe("rtl");
  });

  it("skips HTML comments and placeholders", () => {
    expect(detectStreamingTextDirection("<!-- note -->مرحبا")).toBe("rtl");
    expect(detectStreamingTextDirection("<!---->مرحبا")).toBe("rtl");
    expect(detectStreamingTextDirection("<!-- a --><!-- b -->مرحبا")).toBe(
      "rtl"
    );
  });

  it("keeps the text of an unclosed comment", () => {
    expect(detectStreamingTextDirection("<!-- a -->مرحبا <!-- b")).toBe("rtl");
    expect(detectStreamingTextDirection("<!-- note مرحبا")).toBe("ltr");
  });

  it("handles long runs of unclosed comments quickly", () => {
    const start = performance.now();
    detectStreamingTextDirection("<!--".repeat(100_000));
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("skips markup nested in Markdown syntax", () => {
    expect(detectStreamingTextDirection("> <b>مرحبا</b>")).toBe("rtl");
    expect(
      detectStreamingTextDirection('<span class="x">**مرحبا**</span>')
    ).toBe("rtl");
    expect(detectStreamingTextDirection("<div>\n- مرحبا\n</div>")).toBe("rtl");
  });

  it("keeps non-tag angle brackets", () => {
    expect(detectStreamingTextDirection("a < b > c")).toBe("ltr");
    expect(detectStreamingTextDirection("x < 5")).toBe("ltr");
    expect(detectStreamingTextDirection("if a < b > c then مرحبا")).toBe("ltr");
  });

  it("ignores code when picking the first strong character", () => {
    expect(detectStreamingTextDirection("`const x = 1;` مرحبا")).toBe("rtl");
    expect(
      detectStreamingTextDirection("```html\n<b>hello</b>\n```\n\nمرحبا")
    ).toBe("rtl");
  });

  it("returns ltr for empty string", () => {
    expect(detectStreamingTextDirection("")).toBe("ltr");
  });
});

describe.each([
  detectTextDirection,
  detectStreamingTextDirection,
])("%s inline code", (detect) => {
  it("ignores code delimited by matching backtick runs", () => {
    expect(detect("``identifier`` مرحبا")).toBe("rtl");
    expect(detect("``identifier`x`` مرحبا")).toBe("rtl");
    expect(detect("``معرفطويلجدا`` hello")).toBe("ltr");
    expect(detect("``identifier\nmore`` مرحبا")).toBe("rtl");
    expect(detect("````identifier```more```` مرحبا")).toBe("rtl");
  });

  it("ignores a fence example inside inline code before trailing whitespace", () => {
    const line = "(```` ```javascript ````) مرحبا";
    for (const ending of ["", "\n", "\r\n", "\n \n"]) {
      expect(detect(line + ending)).toBe("rtl");
    }
  });

  it("ignores a fence example when prose continues on another line", () => {
    const line = "(```` ```javascript ````) مرحبا";
    expect(detect(`${line}\nمرحبا`)).toBe("rtl");
    expect(detect(`${line}\r\n!`)).toBe("rtl");
  });

  it("still ignores closed, indented and quoted fenced blocks", () => {
    expect(detect("  ~~~js\nidentifier\n  ~~~\nمرحبا")).toBe("rtl");
    expect(detect("> ```js\n> identifier\n> ```\nمرحبا")).toBe("rtl");
  });

  it("ignores fenced code in nested lists and blockquotes", () => {
    expect(detect("- > ~~~js\n  > identifier\n  > ~~~\n\nمرحبا")).toBe("rtl");
    expect(detect("> 1. > ~~~js\n>    > identifier\n>    > ~~~\n\nمرحبا")).toBe(
      "rtl"
    );
  });

  it("only closes a block with a sufficiently long matching run", () => {
    expect(detect("````js\n```\nidentifier\n`````\nمرحبا")).toBe("rtl");
    expect(detect("- ~~~js\n  ```\n  identifier\n  ~~~\nمرحبا")).toBe("rtl");
  });

  it("keeps inline examples intact beside a separate fenced block", () => {
    const prose = "(```` ```javascript ````) مرحبا";
    const block = "```js\nidentifier\n```";
    expect(detect(`${prose}\n\n${block}`)).toBe("rtl");
    expect(detect(`${block}\n\n${prose}`)).toBe("rtl");
    expect(detect(`${prose}\n\n~~~js\nidentifier\n~~~`)).toBe("rtl");
  });

  it("keeps text after unmatched runs and skips later complete spans", () => {
    expect(detect("``identifier` مرحبا")).toBe("ltr");
    expect(detect("`identifier`` مرحبا")).toBe("ltr");
    expect(detect("`` `identifier` مرحبا")).toBe("rtl");
    expect(detect("\\`identifier` مرحبا")).toBe("ltr");
  });
});

describe("stripFencedCode", () => {
  // The regex this replaced (CodeQL js/polynomial-redos). Kept as the
  // reference behavior.
  const legacyStrip = (text: string) =>
    text.replace(/(```|~~~)[\s\S]*?\1/g, "");

  it("removes closed fences of either marker", () => {
    expect(stripFencedCode("a```x```b~~~y~~~c")).toBe("abc");
  });

  it("keeps an unclosed fence and everything after it", () => {
    expect(stripFencedCode("a```js\nconst x = 1;")).toBe(
      "a```js\nconst x = 1;"
    );
  });

  it("only closes a fence with the same marker", () => {
    expect(stripFencedCode("a```x~~~y```b")).toBe("ab");
    expect(stripFencedCode("a~~~x```y~~~b")).toBe("ab");
  });

  it("still strips a later fence after an unclosed one of the other kind", () => {
    expect(stripFencedCode("```open ~~~x~~~ tail")).toBe("```open  tail");
  });

  it("matches the previous regex on random inputs", () => {
    const alphabet = ["`", "~", "a", "\n", "``", "~~"];
    let seed = 1;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let run = 0; run < 5000; run += 1) {
      let text = "";
      const length = Math.floor(random() * 40);
      for (let i = 0; i < length; i += 1) {
        text += alphabet[Math.floor(random() * alphabet.length)];
      }
      expect(stripFencedCode(text)).toBe(legacyStrip(text));
    }
  });

  it("handles long runs of fence markers quickly", () => {
    const inputs = [
      "```".repeat(100_000),
      `\`\`\`${"~~~".repeat(100_000)}`,
      `\`\`\`${"a``".repeat(100_000)}`,
      `~~~${"``~".repeat(100_000)}`,
    ];
    const start = performance.now();
    for (const input of inputs) {
      stripFencedCode(input);
      detectTextDirection(input);
    }
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
