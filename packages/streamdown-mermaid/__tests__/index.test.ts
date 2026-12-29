import mermaidLib from "mermaid";
import { describe, expect, it, vi } from "vitest";
import { createMermaidPlugin, mermaid } from "../index";

describe("mermaid", () => {
  describe("plugin properties", () => {
    it("should have correct name and type", () => {
      expect(mermaid.name).toBe("mermaid");
      expect(mermaid.type).toBe("diagram");
    });

    it("should have correct language identifier", () => {
      expect(mermaid.language).toBe("mermaid");
    });

    it("should have getMermaid method", () => {
      expect(typeof mermaid.getMermaid).toBe("function");
    });
  });

  describe("getMermaid", () => {
    it("should return mermaid instance", () => {
      const instance = mermaid.getMermaid();
      expect(instance).toBeDefined();
      expect(typeof instance.initialize).toBe("function");
      expect(typeof instance.render).toBe("function");
    });

    it("should accept config on getMermaid call", () => {
      const instance = mermaid.getMermaid({ theme: "dark" });
      expect(instance).toBeDefined();
    });
  });
});

describe("createMermaidPlugin", () => {
  it("should create plugin with default options", () => {
    const plugin = createMermaidPlugin();
    expect(plugin.name).toBe("mermaid");
    expect(plugin.type).toBe("diagram");
    expect(plugin.language).toBe("mermaid");
  });

  it("should create plugin with custom config", () => {
    const plugin = createMermaidPlugin({
      config: {
        theme: "forest",
        fontFamily: "Arial",
      },
    });
    expect(plugin.name).toBe("mermaid");
    expect(plugin.type).toBe("diagram");
  });

  it("should create independent plugin instances", () => {
    const plugin1 = createMermaidPlugin();
    const plugin2 = createMermaidPlugin();

    expect(plugin1).not.toBe(plugin2);
    expect(plugin1.getMermaid).not.toBe(plugin2.getMermaid);
  });

  it("should retain all plugin methods", () => {
    const plugin = createMermaidPlugin();
    expect(typeof plugin.getMermaid).toBe("function");
    expect(plugin.name).toBe("mermaid");
    expect(plugin.type).toBe("diagram");
    expect(plugin.language).toBe("mermaid");
  });
});

describe("MermaidInstance", () => {
  it("should initialize with config", () => {
    const plugin = createMermaidPlugin();
    const instance = plugin.getMermaid();

    expect(() => {
      instance.initialize({ theme: "dark" });
    }).not.toThrow();
  });

  it("should auto-initialize when render is called without explicit initialization", async () => {
    // Create a fresh plugin that has never been initialized
    const plugin = createMermaidPlugin();
    const instance = plugin.getMermaid();

    // Call render directly without calling initialize first
    const diagram = `graph TD
      A[Test] --> B[Auto Init]`;

    const result = await instance.render("auto-init-test", diagram);
    expect(result).toHaveProperty("svg");
    expect(typeof result.svg).toBe("string");
    expect(result.svg).toContain("svg");
  });

  it("should render with explicitly initialized configuration", async () => {
    // Create a fresh plugin and explicitly initialize
    const plugin = createMermaidPlugin();
    const instance = plugin.getMermaid();

    // Explicitly initialize first
    instance.initialize({ theme: "default" });

    // Now render with the explicitly selected configuration
    const diagram = `graph TD
      A[Already] --> B[Initialized]`;

    const result = await instance.render("pre-init-test", diagram);
    expect(result).toHaveProperty("svg");
    expect(typeof result.svg).toBe("string");
    expect(result.svg).toContain("svg");
  });

  it("should render diagram", async () => {
    const plugin = createMermaidPlugin();
    const instance = plugin.getMermaid();

    const diagram = `graph TD
      A[Start] --> B[End]`;

    const result = await instance.render("test-diagram", diagram);
    expect(result).toHaveProperty("svg");
    expect(typeof result.svg).toBe("string");
    expect(result.svg).toContain("svg");
  });

  it("should handle invalid diagram gracefully", async () => {
    const plugin = createMermaidPlugin();
    const instance = plugin.getMermaid();

    const consoleSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    try {
      await instance.render("invalid-test", "not a valid diagram %%%");
    } catch {
      // Expected to throw for invalid diagram
    }

    consoleSpy.mockRestore();
  });
});

describe("Mermaid native defaults", () => {
  it("should preserve existing defaults by default", async () => {
    const initializeSpy = vi.spyOn(mermaidLib, "initialize");

    try {
      const plugin = createMermaidPlugin();
      const instance = plugin.getMermaid();
      instance.initialize({});
      await instance.render("native-defaults", "graph TD; A-->B");

      expect(initializeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          theme: "default",
          fontFamily: "monospace",
          startOnLoad: false,
          securityLevel: "strict",
          suppressErrorRendering: true,
        })
      );
    } finally {
      initializeSpy.mockRestore();
    }
  });

  it("should omit theme and font when native defaults are enabled", async () => {
    const initializeSpy = vi.spyOn(mermaidLib, "initialize");

    try {
      const plugin = createMermaidPlugin({
        useMermaidDefaults: true,
      });

      const instance = plugin.getMermaid();
      instance.initialize({});
      await instance.render("native-defaults", "graph TD; A-->B");

      const config = initializeSpy.mock.calls.at(-1)?.[0];

      expect(config).not.toHaveProperty("theme");
      expect(config).not.toHaveProperty("fontFamily");
      expect(config).toMatchObject({
        startOnLoad: false,
        securityLevel: "strict",
        suppressErrorRendering: true,
      });
    } finally {
      initializeSpy.mockRestore();
    }
  });

  it("should allow explicit theme and font overrides in native mode", async () => {
    const initializeSpy = vi.spyOn(mermaidLib, "initialize");

    try {
      const plugin = createMermaidPlugin({
        useMermaidDefaults: true,
        config: {
          theme: "dark",
          fontFamily: "Inter",
        },
      });

      const instance = plugin.getMermaid();
      instance.initialize({});
      await instance.render("native-defaults", "graph TD; A-->B");

      expect(initializeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          theme: "dark",
          fontFamily: "Inter",
        })
      );
    } finally {
      initializeSpy.mockRestore();
    }
  });

  it("should allow getMermaid config to override native defaults", async () => {
    const initializeSpy = vi.spyOn(mermaidLib, "initialize");

    try {
      const plugin = createMermaidPlugin({
        useMermaidDefaults: true,
      });

      const instance = plugin.getMermaid({
        theme: "dark",
        fontFamily: "Inter",
      });
      await instance.render("native-overrides", "graph TD; A-->B");

      expect(initializeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          theme: "dark",
          fontFamily: "Inter",
          startOnLoad: false,
          securityLevel: "strict",
          suppressErrorRendering: true,
        })
      );
    } finally {
      initializeSpy.mockRestore();
    }
  });
});

describe("Mermaid SVG security", () => {
  it("does not inherit unsafe links from a trusted view's config-only update", async () => {
    const plugin = createMermaidPlugin();
    const defaultView = plugin.getMermaid();
    const trustedView = plugin.getMermaid({ securityLevel: "strict" });
    const chart = 'graph TD; A[Link]; click A "javascript:alert(1)"';

    await trustedView.render("trusted-strict", chart);
    trustedView.initialize({ securityLevel: "loose" });
    const trusted = await trustedView.render("trusted-loose", chart);
    expect(trusted.svg).toContain("javascript:alert(1)");

    const untrusted = await defaultView.render("untrusted-default", chart);
    expect(untrusted.svg).not.toContain("javascript:");
    const freshDefault = await plugin
      .getMermaid()
      .render("fresh-default", chart);
    expect(freshDefault.svg).not.toContain("javascript:");
  });
});
