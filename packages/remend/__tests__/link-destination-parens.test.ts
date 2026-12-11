import { fromMarkdown } from "mdast-util-from-markdown";
import { describe, expect, it } from "vitest";
import remend, {
  INCOMPLETE_IMAGE_PLACEHOLDER,
  isWithinLinkOrImageUrl,
} from "../src";

// CommonMark lets a link destination contain parentheses when they are
// balanced, backslash-escaped, or inside a <...> destination, and lets a
// title sit between the destination and the closing ")". A ")" after "](" is
// therefore not always the end of the link.

const WIKI = "https://en.wikipedia.org/wiki/Pi_(constant)";

describe("link destinations with parentheses", () => {
  it("keeps a link open while its destination's own parentheses are closed", () => {
    expect(remend(`See [Pi](${WIKI}`)).toBe(
      "See [Pi](streamdown:incomplete-link)"
    );
    expect(remend("[a](http://x.com/a_(b_(c))")).toBe(
      "[a](streamdown:incomplete-link)"
    );
  });

  it("leaves complete links with balanced parentheses unchanged", () => {
    const text = `See [Pi](${WIKI}) for the value.`;
    expect(remend(text)).toBe(text);
    const nested = "[a](http://x.com/a_(b_(c))) ok";
    expect(remend(nested)).toBe(nested);
  });

  it("does not treat an escaped parenthesis as the end of the link", () => {
    expect(remend("[a](http://x.com/a\\)")).toBe(
      "[a](streamdown:incomplete-link)"
    );
    const text = "[a](http://x.com/a\\)) ok";
    expect(remend(text)).toBe(text);
  });

  it("does not end a <...> destination at a parenthesis inside it", () => {
    expect(remend("[a](<http://x.com/a)b")).toBe(
      "[a](streamdown:incomplete-link)"
    );
    const text = "[a](<http://x.com/a)b>) ok";
    expect(remend(text)).toBe(text);
  });

  it("waits for the closing parenthesis after a title", () => {
    expect(remend('[a](http://x.com "the (old) one"')).toBe(
      "[a](streamdown:incomplete-link)"
    );
    expect(remend("[a](http://x.com (see also)")).toBe(
      "[a](streamdown:incomplete-link)"
    );
    const text = '[a](http://x.com "the (old) one") ok';
    expect(remend(text)).toBe(text);
  });

  it("drops just the link syntax in text-only mode", () => {
    expect(remend(`See [Pi](${WIKI}`, { linkMode: "text-only" })).toBe(
      "See Pi"
    );
  });

  // The 2048-character cap is a bound on adversarial work, not a correctness
  // claim: past it the scan falls back to the pre-CommonMark "any ) closes the
  // link" rule, so a destination longer than that can still flash raw syntax
  // while it streams. Pinned so the tradeoff stays deliberate.
  it("gives up on destinations past the scan cap", () => {
    const long = `[a](https://example.com/${"x".repeat(2100)}_(c)`;
    expect(remend(long)).toBe(long);
    // With no ")" yet the prefix still reads as an open link, so it heals
    const unfinished = `[a](https://example.com/${"x".repeat(2100)}`;
    expect(remend(unfinished)).toBe("[a](streamdown:incomplete-link)");
  });
});

// What a reader sees while the link streams in: no prefix may leave raw link
// syntax ("](") visible as text.
const visibleText = (markdown: string): string => {
  const out: string[] = [];
  const walk = (node: {
    type: string;
    value?: string;
    children?: unknown[];
  }) => {
    if (node.type === "text" && node.value) {
      out.push(node.value);
    }
    for (const child of (node.children ?? []) as (typeof node)[]) {
      walk(child);
    }
  };
  walk(fromMarkdown(markdown) as never);
  return out.join("");
};

describe("streaming a link whose destination has parentheses", () => {
  const documents = [
    `Pi is about 3.14 ([source](${WIKI})).`,
    "Read [the guide](https://example.com/docs_(v2)/intro) first.",
    "[a](http://x.com/a_(b_(c))) and [b](<http://y.com/x)y>) done",
  ];

  for (const doc of documents) {
    it(`never shows raw link syntax: ${doc}`, () => {
      for (let end = 1; end <= doc.length; end += 1) {
        const prefix = doc.slice(0, end);
        expect(visibleText(remend(prefix)), prefix).not.toContain("](");
      }
    });
  }
});

// A data URL is the realistic multi-kilobyte destination: inline images carry
// kilobytes of base64. Past the scan cap the fallback to the first ")" is what
// keeps one rendering as an image instead of being healed to a placeholder
// forever, while the prefix still streams as that placeholder rather than as
// raw link syntax.
describe("data URL destinations", () => {
  const base64 = "iVBORw0KGgoAAAANSUhEUg+/=".repeat(160);

  it("keeps a long data URL image intact", () => {
    const text = `![chart](data:image/png;base64,${base64})`;
    // Guards the path under test: this only holds past the scan cap
    expect(text.length).toBeGreaterThan(2048);
    expect(remend(text)).toBe(text);
    expect(remend(text.slice(0, -1))).toBe(
      `![chart](${INCOMPLETE_IMAGE_PLACEHOLDER})`
    );
  });

  it("keeps a long data URL link intact", () => {
    const text = `[download](data:text/plain;base64,${base64})`;
    // Guards the path under test: this only holds past the scan cap
    expect(text.length).toBeGreaterThan(2048);
    expect(remend(text)).toBe(text);
    expect(remend(text.slice(0, -1))).toBe(
      "[download](streamdown:incomplete-link)"
    );
  });

  it("keeps a short data URL unchanged", () => {
    const text = "![pixel](data:image/gif;base64,R0lGODlhAQABAAAAACw=)";
    expect(remend(text)).toBe(text);
  });
});

// The emphasis checks ask the URL mask whether a delimiter sits inside a link
// destination. The mask has to end each destination where findLinkClose does,
// or a "_", "*" or "~~" after a nested "(" reads as prose and gets a closer.
describe("emphasis delimiters inside a destination with parentheses", () => {
  it("leaves delimiters after a nested parenthesis alone", () => {
    const cases = [
      "See [x](https://e.org/A_(b)*c) here",
      "See [x](https://e.org/A_(b)_c) here",
      "See [x](https://e.org/A_(b)_c_(d)_e) here",
      "[a](http://x.com/a_(b_(c))_d) ok",
      "See [the list](https://en.wikipedia.org/wiki/List_of_The_Office_(American_TV_series)_episodes).",
    ];
    for (const text of cases) {
      expect(remend(text), text).toBe(text);
    }
  });

  it("still closes emphasis opened outside the link", () => {
    expect(remend("**See [x](https://e.org/A_(b~~c))")).toBe(
      "**See [x](https://e.org/A_(b~~c))**"
    );
    expect(remend("_See [x](https://e.org/A_(b)_c) and *more")).toBe(
      "_See [x](https://e.org/A_(b)_c) and *more*_"
    );
  });

  it("ends the destination at its own closing parenthesis", () => {
    // The "*" after the link is prose, so it still gets closed
    expect(remend("[x](https://e.org/A_(b)) and *bold")).toBe(
      "[x](https://e.org/A_(b)) and *bold*"
    );
  });

  it("reports positions in the whole destination as inside the URL", () => {
    const text = "See [x](https://e.org/A_(b)*c) here *x*";
    expect(isWithinLinkOrImageUrl(text, text.indexOf("*"))).toBe(true);
    expect(isWithinLinkOrImageUrl(text, text.indexOf("c)"))).toBe(true);
    expect(isWithinLinkOrImageUrl(text, text.lastIndexOf("*"))).toBe(false);
  });
});
