import { render } from "@testing-library/react";
import type { Root } from "hast";
import type { PluggableList, Plugin } from "unified";
import { visit } from "unist-util-visit";
import { describe, expect, it } from "vitest";
import { Streamdown } from "../index";
import { Markdown } from "../lib/markdown";

declare module "unified" {
  interface Settings {
    presetText?: string;
  }
}

const createPlugin =
  (value: string): Plugin<[{ suffix?: string }?], Root> =>
  (options) =>
  (tree) => {
    visit(tree, "text", (node) => {
      node.value = value + (options?.suffix ?? "");
    });
  };

describe("processor preset isolation", () => {
  for (const stage of ["remarkPlugins", "rehypePlugins"] as const) {
    for (const mode of ["static", "streaming"] as const) {
      for (const nested of [false, true]) {
        it(`isolates ${stage} presets in ${mode} mode, nested=${nested}`, () => {
          const plugins = (value: string): PluggableList => {
            const preset = { plugins: [createPlugin(value)] };
            return [nested ? { plugins: [preset] } : preset];
          };
          const { container } = render(
            <>
              <section data-testid="left">
                <Streamdown mode={mode} {...{ [stage]: plugins("left") }}>
                  input
                </Streamdown>
              </section>
              <section data-testid="right">
                <Streamdown mode={mode} {...{ [stage]: plugins("right") }}>
                  input
                </Streamdown>
              </section>
            </>
          );
          expect(
            container.querySelector('[data-testid="left"]')?.textContent
          ).toBe("left");
          expect(
            container.querySelector('[data-testid="right"]')?.textContent
          ).toBe("right");
        });
      }
    }

    it(`applies changed options inside a ${stage} preset`, () => {
      const plugin = createPlugin("text");
      const plugins = (suffix: string): PluggableList => [
        { plugins: [[plugin, { suffix }]] },
      ];
      const { container, rerender } = render(
        <Markdown {...{ [stage]: plugins("1") }}>input</Markdown>
      );
      expect(container.textContent).toBe("text1");
      rerender(<Markdown {...{ [stage]: plugins("2") }}>input</Markdown>);
      expect(container.textContent).toBe("text2");
    });

    it(`keeps settings distinct inside ${stage} presets`, () => {
      const plugin: Plugin<[], Root> = function replaceWithSetting() {
        const value = String(this.data("settings")?.presetText);
        return (tree) => {
          visit(tree, "text", (node) => {
            node.value = value;
          });
        };
      };
      const plugins = (presetText: string): PluggableList => [
        { plugins: [plugin], settings: { presetText } },
      ];
      const { container, rerender } = render(
        <Markdown {...{ [stage]: plugins("first") }}>input</Markdown>
      );
      expect(container.textContent).toBe("first");
      rerender(<Markdown {...{ [stage]: plugins("second") }}>input</Markdown>);
      expect(container.textContent).toBe("second");
    });

    it(`reuses equivalent ${stage} preset wrappers`, () => {
      let setups = 0;
      const plugin: Plugin = () => {
        setups += 1;
      };
      const { rerender } = render(
        <Markdown {...{ [stage]: [{ plugins: [plugin] }] }}>first</Markdown>
      );
      rerender(
        <Markdown {...{ [stage]: [{ plugins: [plugin] }] }}>second</Markdown>
      );
      expect(setups).toBe(1);
    });
  }
});
