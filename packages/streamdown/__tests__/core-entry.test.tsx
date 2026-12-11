import { render } from "@testing-library/react";
import rehypeRaw from "rehype-raw";
import { describe, expect, it } from "vitest";
// biome-ignore lint/performance/noNamespaceImport: asserting on the module surface
import * as coreModule from "../core";
import {
  Streamdown as CoreStreamdown,
  defaultRehypePlugins as coreDefaultRehypePlugins,
  registerRawHtmlPlugin,
} from "../core";

const html = "Hello <kbd>Ctrl</kbd> world";

describe("streamdown/core entry (#660)", () => {
  it("does not expose the internal component factory", () => {
    expect("createStreamdown" in coreModule).toBe(false);
    expect("StreamdownDefaults" in coreModule).toBe(false);
  });

  it("does not include rehype-raw in its defaults", () => {
    expect(Object.keys(coreDefaultRehypePlugins)).not.toContain("raw");
    expect(Object.values(coreDefaultRehypePlugins)).not.toContain(rehypeRaw);
  });

  it("escapes raw HTML to text by default", () => {
    const { container } = render(
      <CoreStreamdown mode="static">{html}</CoreStreamdown>
    );
    expect(container.querySelector("kbd")).toBeNull();
    expect(container.textContent).toContain("<kbd>Ctrl</kbd>");
  });

  it("keeps escaping when unregistered rehype-raw is passed, renders once registered", () => {
    const plugins = [rehypeRaw, ...Object.values(coreDefaultRehypePlugins)];
    const before = render(
      <CoreStreamdown mode="static" rehypePlugins={plugins}>
        {html}
      </CoreStreamdown>
    );
    expect(before.container.querySelector("kbd")).toBeNull();
    before.unmount();

    registerRawHtmlPlugin(rehypeRaw);
    const { container } = render(
      <CoreStreamdown
        mode="static"
        rehypePlugins={[rehypeRaw, ...Object.values(coreDefaultRehypePlugins)]}
      >
        {html}
      </CoreStreamdown>
    );
    expect(container.querySelector("kbd")?.textContent).toBe("Ctrl");
  });
});
