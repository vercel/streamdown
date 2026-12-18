import { describe, expect, it } from "vitest";
import { decodeFully, unescapeYamlString } from "../lib/mermaid/decode";

const CONTINUATIONS = ["\\\n    ", "\\\r\n\t", "\\\r  ", "\\\n\n    "];

describe("Mermaid YAML line continuations", () => {
  it.each(CONTINUATIONS)("inspects CSS across %j", (continuation) => {
    expect(decodeFully(`u${continuation}rl(https://example.com/)`)).toBe(
      "url(https://example.com/)"
    );
  });

  it.each(CONTINUATIONS)("decodes a YAML scalar across %j", (continuation) => {
    expect(unescapeYamlString(`before${continuation}after`)).toBe(
      "beforeafter"
    );
  });

  it("does not treat an escaped backslash as a YAML continuation", () => {
    expect(unescapeYamlString("before\\\\\n    after")).toBe(
      "before\\\n    after"
    );
  });

  it("keeps ordinary YAML escapes working", () => {
    expect(unescapeYamlString('a\\n\\t\\x62\\u0063\\U00000064\\"')).toBe(
      'a\n\tbcd"'
    );
  });
});
