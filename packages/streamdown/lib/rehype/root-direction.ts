import type { Root } from "hast";

export interface RootDirectionOptions {
  dir: "ltr" | "rtl";
}

/**
 * Assign a direction to every top-level element of a block instead of wrapping
 * the block in an extra element. A wrapper (even with `display: contents`)
 * becomes the direct child of the Streamdown root, which breaks the
 * `space-y-4`, first/last-child and caret selectors that target the root's
 * direct children.
 */
export function rehypeRootDirection(options: RootDirectionOptions) {
  return (tree: Root) => {
    for (const node of tree.children) {
      if (node.type !== "element") {
        continue;
      }
      node.properties ??= {};
      if (typeof node.properties.dir !== "string") {
        node.properties.dir = options.dir;
      }
    }
  };
}
