import type { BundledLanguage } from "shiki";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCodePlugin, type HighlightResult } from "../index";

const { failingLanguages, loads } = vi.hoisted(() => ({
  failingLanguages: new Set<string>(),
  loads: [] as string[],
}));

vi.mock("shiki", async (importOriginal) => {
  const shiki = await importOriginal<typeof import("shiki")>();
  return {
    ...shiki,
    createHighlighter: async (
      ...args: Parameters<typeof shiki.createHighlighter>
    ) => {
      const language = String(args[0].langs[0]);
      loads.push(language);
      const highlighter = await shiki.createHighlighter(...args);
      if (failingLanguages.has(language)) {
        throw new Error(`failed to load ${language}`);
      }
      return highlighter;
    },
  };
});

const THEMES: ["github-light", "github-dark"] = ["github-light", "github-dark"];
const plugin = createCodePlugin({ themes: THEMES });
const errors = vi.spyOn(console, "error");

const highlight = (
  code: string,
  language: string,
  callback?: (result: HighlightResult) => void
) =>
  plugin.highlight(
    { code, language: language as BundledLanguage, themes: THEMES },
    callback
  );

const loadCount = (language: string) =>
  loads.filter((loaded) => loaded === language).length;

// The highlighter cache is module level, so each test uses its own languages
describe("highlighter cache", () => {
  beforeEach(() => {
    failingLanguages.clear();
    errors.mockReset().mockImplementation(() => undefined);
  });

  it("loads again after each failed load, until one succeeds", async () => {
    const callback = vi.fn();
    failingLanguages.add("ruby");
    for (const attempt of [1, 2]) {
      highlight("puts 1", "ruby", callback);
      await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(attempt));
      expect(loadCount("ruby")).toBe(attempt);
    }
    expect(callback).not.toHaveBeenCalled();

    failingLanguages.delete("ruby");
    highlight("puts 1", "ruby", callback);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    highlight("puts 2", "ruby", callback);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(2));
    expect(loadCount("ruby")).toBe(3);
  });

  it("shares each load between requests that fail together", async () => {
    failingLanguages.add("go");
    for (const attempt of [1, 2]) {
      for (const code of ["a := 1", "b := 2", "c := 3"]) {
        highlight(code, "go");
      }
      await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(attempt * 3));
      expect(loadCount("go")).toBe(attempt);
    }
  });

  it("keeps other highlighters when one fails to load", async () => {
    const callback = vi.fn();
    highlight("a = 1", "python", callback);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));

    failingLanguages.add("rust");
    highlight("let a = 1;", "rust");
    await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(1));

    highlight("b = 2", "python", callback);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(2));
    expect(loadCount("python")).toBe(1);
  });
});
