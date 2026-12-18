import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "../styles.css"), "utf8");
const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";

describe("styles.css reduced motion", () => {
  it("falls back to the opacity-only fade under prefers-reduced-motion", () => {
    const start = css.indexOf(REDUCED_MOTION);
    expect(start).toBeGreaterThan(-1);

    const block = css.slice(start, css.indexOf("}\n}", start));
    expect(block).toContain("[data-sd-animate]");
    expect(block).toContain("animation-name: sd-fadeIn;");
  });

  it("declares the reduced-motion rule after the base animation rule", () => {
    const base = css.indexOf("[data-sd-animate] {");
    expect(base).toBeGreaterThan(-1);
    expect(css.indexOf(REDUCED_MOTION)).toBeGreaterThan(base);
  });
});
