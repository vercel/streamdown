import { render } from "@testing-library/react";
import rehypeRaw from "rehype-raw";
import { describe, expect, it } from "vitest";
import {
  Streamdown as CoreStreamdown,
  defaultRehypePlugins as coreDefaultRehypePlugins,
} from "../core";
// biome-ignore lint/performance/noNamespaceImport: asserting on the module surface
import * as indexModule from "../index";
import { defaultRehypePlugins, Streamdown } from "../index";

const html = "Hello <kbd>Ctrl</kbd> world";

describe("streamdown entry", () => {
  it("does not expose the internal component factory", () => {
    expect("createStreamdown" in indexModule).toBe(false);
    expect("StreamdownDefaults" in indexModule).toBe(false);
  });

  it("prepends rehype-raw to the core defaults", () => {
    expect(Object.keys(defaultRehypePlugins)).toEqual([
      "raw",
      ...Object.keys(coreDefaultRehypePlugins),
    ]);
    expect(defaultRehypePlugins.raw).toBe(rehypeRaw);
    expect(defaultRehypePlugins.sanitize).toBe(
      coreDefaultRehypePlugins.sanitize
    );
  });

  it("renders raw HTML by default", () => {
    const { container } = render(<Streamdown mode="static">{html}</Streamdown>);
    expect(container.querySelector("kbd")?.textContent).toBe("Ctrl");
  });

  it("still applies allowedTags with the default plugins", () => {
    const { container } = render(
      <Streamdown allowedTags={{ mention: ["user_id"] }} mode="static">
        {'Hi <mention user_id="1">@far</mention>'}
      </Streamdown>
    );
    const mention = container.querySelector("mention");
    expect(mention?.getAttribute("user_id")).toBe("1");
  });

  it("is a different component from the core one", () => {
    expect(Streamdown).not.toBe(CoreStreamdown);
    expect(Streamdown.displayName).toBe("Streamdown");
  });
});
