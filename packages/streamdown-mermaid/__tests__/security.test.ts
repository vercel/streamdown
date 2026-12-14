import type { MermaidConfig } from "mermaid";
import mermaidLib from "mermaid";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMermaidPlugin } from "../index";

vi.mock("mermaid", () => ({
  default: { initialize: vi.fn(), render: vi.fn() },
}));

afterEach(() => {
  vi.resetAllMocks();
});

describe("Mermaid configuration isolation", () => {
  it("restores strict defaults after a config-only update on a shared plugin", async () => {
    const plugin = createMermaidPlugin();
    const defaultView = plugin.getMermaid();
    const trustedView = plugin.getMermaid({ securityLevel: "strict" });
    trustedView.initialize({ securityLevel: "loose" });
    await trustedView.render("trusted", "graph TD; A-->B");

    await defaultView.render("untrusted", "graph TD; A-->B");
    expect(mermaidLib.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({ securityLevel: "strict" })
    );

    await plugin.getMermaid().render("new-default", "graph TD; A-->B");
    expect(mermaidLib.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({ securityLevel: "strict" })
    );
  });

  it("keeps each view's config and plugin defaults independent", async () => {
    const plugin = createMermaidPlugin({
      config: { theme: "forest", securityLevel: "strict" },
    });
    const trustedView = plugin.getMermaid({ securityLevel: "loose" });
    const defaultView = plugin.getMermaid();
    const otherPlugin = createMermaidPlugin({ config: { theme: "dark" } });

    await trustedView.render("trusted", "graph TD; A-->B");
    expect(mermaidLib.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({ theme: "forest", securityLevel: "loose" })
    );
    await otherPlugin.getMermaid().render("other", "graph TD; A-->B");
    await defaultView.render("default", "graph TD; A-->B");
    expect(mermaidLib.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({ theme: "forest", securityLevel: "strict" })
    );
  });

  it("serializes initialization and async rendering across plugin instances", async () => {
    let activeConfig: MermaidConfig | undefined;
    const policies: (MermaidConfig["securityLevel"] | undefined)[] = [];
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void = () => undefined;
    const rendering = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.mocked(mermaidLib.initialize).mockImplementation((config) => {
      activeConfig = config;
    });
    vi.mocked(mermaidLib.render).mockImplementation(async (id) => {
      if (id === "first") {
        started();
        await blocked;
      }
      policies.push(activeConfig?.securityLevel);
      return { svg: "<svg />", diagramType: "flowchart" };
    });

    const strictView = createMermaidPlugin().getMermaid();
    const looseView = createMermaidPlugin().getMermaid({
      securityLevel: "loose",
    });
    const first = strictView.render("first", "graph TD; A-->B");
    await rendering;
    const second = looseView.render("second", "graph TD; A-->B");
    // Neither a queued render nor a config-only update may change an active render.
    looseView.initialize({ securityLevel: "loose" });
    const callsWhileRendering = vi.mocked(mermaidLib.render).mock.calls.length;
    release();
    await Promise.all([first, second]);

    expect(callsWhileRendering).toBe(1);
    expect(policies).toEqual(["strict", "loose"]);
  });

  it("captures config when rendering is requested, not when the queue runs", async () => {
    const view = createMermaidPlugin().getMermaid();
    const first = view.render("strict", "graph TD; A-->B");
    view.initialize({ securityLevel: "loose" });
    const second = view.render("loose", "graph TD; A-->B");
    await Promise.all([first, second]);

    expect(mermaidLib.initialize).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ securityLevel: "strict" })
    );
    expect(mermaidLib.initialize).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ securityLevel: "loose" })
    );
  });

  it("continues queued renders after initialization fails", async () => {
    vi.mocked(mermaidLib.initialize).mockImplementationOnce(() => {
      throw new Error("invalid config");
    });
    const plugin = createMermaidPlugin();
    const failed = plugin
      .getMermaid({ securityLevel: "loose" })
      .render("failed", "graph TD; A-->B");
    const next = plugin.getMermaid().render("next", "graph TD; A-->B");

    await expect(failed).rejects.toThrow("invalid config");
    await next;
    expect(mermaidLib.render).toHaveBeenCalledTimes(1);
    expect(mermaidLib.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({ securityLevel: "strict" })
    );
  });

  it("continues rendering with strict defaults after a render failure", async () => {
    vi.mocked(mermaidLib.render).mockRejectedValueOnce(new Error("invalid"));
    const plugin = createMermaidPlugin();
    await expect(
      plugin.getMermaid({ securityLevel: "loose" }).render("invalid", "invalid")
    ).rejects.toThrow("invalid");

    await plugin.getMermaid().render("valid", "graph TD; A-->B");
    expect(mermaidLib.render).toHaveBeenCalledTimes(2);
    expect(mermaidLib.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({ securityLevel: "strict" })
    );
  });
});
