import { describe, expect, it } from "vitest";
import remend from "../src";
import { getScan, inAutolinkAt } from "../src/scan";

const bestTime = (input: string) => {
  remend(input);
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    remend(input);
    best = Math.min(best, performance.now() - start);
  }
  return best;
};

// GFM links a bare http://, https:// or www. URL as it is, so a marker inside
// one is part of the link and a closer added for it renders as text
describe("markers inside bare URLs", () => {
  it("should not close an underscore inside a URL path", () => {
    expect(
      remend(
        "Static files are served from https://example.com/_next/static in production."
      )
    ).toBe(
      "Static files are served from https://example.com/_next/static in production."
    );
    expect(remend("Visit www.example.com/_next/static")).toBe(
      "Visit www.example.com/_next/static"
    );
  });

  it("should not close a double underscore while the URL streams", () => {
    expect(
      remend("See https://github.com/python/cpython/blob/main/Lib/__init")
    ).toBe("See https://github.com/python/cpython/blob/main/Lib/__init");
    expect(
      remend(
        "Read https://docs.python.org/3/reference/datamodel.html#object.__in"
      )
    ).toBe(
      "Read https://docs.python.org/3/reference/datamodel.html#object.__in"
    );
  });

  it("should not close asterisks or tildes inside a URL", () => {
    expect(
      remend("The route https://example.com/*/items matches everything")
    ).toBe("The route https://example.com/*/items matches everything");
    expect(remend("See https://example.com/~~a")).toBe(
      "See https://example.com/~~a"
    );
  });

  it("should find URLs in block quotes and list items", () => {
    expect(remend("> www.example.com/_next")).toBe("> www.example.com/_next");
    expect(remend(">www.example.com/_next")).toBe(">www.example.com/_next");
    expect(remend("- https://example.com/_next")).toBe(
      "- https://example.com/_next"
    );
  });

  it("should not change the URL of a link definition", () => {
    expect(remend("[docs]: https://example.com/_a")).toBe(
      "[docs]: https://example.com/_a"
    );
  });

  it("should treat a URL right after CJK text as a URL", () => {
    expect(remend("官网：https://example.com/_next")).toBe(
      "官网：https://example.com/_next"
    );
  });

  it("should still close emphasis around a URL", () => {
    expect(remend("**see https://example.com/_next")).toBe(
      "**see https://example.com/_next**"
    );
    expect(remend("_see https://example.com/_next")).toBe(
      "_see https://example.com/_next_"
    );
    expect(remend("See (https://example.com/_a) **more")).toBe(
      "See (https://example.com/_a) **more**"
    );
  });

  it("should keep trailing punctuation out of the URL", () => {
    expect(remend("**https://example.com**")).toBe("**https://example.com**");
    expect(remend("_see https://example.com/foo_ bar")).toBe(
      "_see https://example.com/foo_ bar"
    );
  });

  it("should keep URLs going past CJK punctuation like GFM by default", () => {
    expect(remend("https://example.com/a、_next")).toBe(
      "https://example.com/a、_next"
    );
    expect(remend("https://example.com/foo（bar）/_next")).toBe(
      "https://example.com/foo（bar）/_next"
    );
    expect(remend("見て https://example.com/a。*b")).toBe(
      "見て https://example.com/a。*b"
    );
  });

  it("should end the URL at CJK punctuation with cjkAutolinkBoundary", () => {
    const options = { cjkAutolinkBoundary: true };
    expect(remend("日本語版は **https://example.com/**、英語版", options)).toBe(
      "日本語版は **https://example.com/**、英語版"
    );
    expect(remend("見て __https://example.com/__。次", options)).toBe(
      "見て __https://example.com/__。次"
    );
    // Markers after the punctuation are prose again and still get closed
    expect(remend("https://example.com/a、_next", options)).toBe(
      "https://example.com/a、_next_"
    );
  });

  it("should heal markers in text GFM doesn't link", () => {
    // http:// right after a letter isn't a link
    expect(remend("abchttps://example.com/_a")).toBe(
      "abchttps://example.com/_a_"
    );
    // nor is a domain with an underscore in its last two segments
    expect(remend("www.example_site.com/_a")).toBe("www.example_site.com/_a_");
  });

  it("stays linear for www. prefixes inside a rejected domain", () => {
    const make = (n: number) => `${"www.a_".repeat(n)} **x`;
    const small = make(2000);
    const large = make(8000);

    expect(remend(large)).toBe(`${large}**`);
    // Quadrupling the input costs ~4x for a linear scan, ~16x if every
    // www. rescans the rest of the domain.
    expect(bestTime(large) / bestTime(small)).toBeLessThan(10);
  });

  it.each([
    "http",
    "https",
  ])("stays linear for slash-separated rejected %s candidates", (protocol) => {
    const make = (n: number) => `${`${protocol}://a_b.com/`.repeat(n)} **x`;
    const small = make(8000);
    const large = make(32_000);

    expect(remend(large)).toBe(`${large}**`);
    expect(bestTime(large) / bestTime(small)).toBeLessThan(10);
  }, 30_000);

  it.each([
    " ",
    "<",
    "](",
    "][",
  ])("finds valid URLs after rejected candidates and the %j boundary", (boundary) => {
    const input =
      `https://a_b.com/https://good.com/_path${boundary}` +
      " https://next.com/_next";
    const scan = getScan(input);
    expect(inAutolinkAt(scan, input.indexOf("_b"))).toBe(false);
    expect(inAutolinkAt(scan, input.indexOf("_path"))).toBe(true);
    expect(
      inAutolinkAt(scan, input.indexOf(boundary, input.indexOf("_path")))
    ).toBe(false);
    expect(inAutolinkAt(scan, input.indexOf("_next"))).toBe(true);
  });

  it("preserves trailing punctuation when a rejected domain contains www.", () => {
    expect(remend("**https://a_www.example.com**")).toBe(
      "**https://a_www.example.com**"
    );
    expect(remend("https://a_b.com/https://good.com/_path&amp; **open")).toBe(
      "https://a_b.com/https://good.com/_path&amp; **open**"
    );
  });
});
