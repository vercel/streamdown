import type { Root } from "hast";
import { type HardenOptions, harden } from "rehype-harden";
import { INCOMPLETE_IMAGE_PLACEHOLDER } from "remend";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";

// Remend's unfinished image is UI state, not a URL to load. Carry only the
// label through hardening, then give img renderers the documented constant.
export const rehypeHarden: Plugin<[HardenOptions?], Root> = (options) => {
  const transform = harden(options);
  return (tree, file) => {
    if (!String(file.value).includes(INCOMPLETE_IMAGE_PLACEHOLDER)) {
      return transform(tree);
    }

    visit(tree, "element", (node) => {
      if (
        node.tagName === "img" &&
        node.properties.src === INCOMPLETE_IMAGE_PLACEHOLDER
      ) {
        node.tagName = "span";
        node.properties = {
          alt: node.properties.alt,
          dataStreamdownIncompleteImage: true,
        };
        node.children = [];
      }
    });

    const result = transform(tree);
    visit(result, "element", (node) => {
      if (
        node.tagName === "span" &&
        node.properties.dataStreamdownIncompleteImage === true
      ) {
        node.tagName = "img";
        node.properties = {
          alt: node.properties.alt,
          src: INCOMPLETE_IMAGE_PLACEHOLDER,
        };
        node.children = [];
      }
    });
    return result;
  };
};
