import { fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Streamdown, type StreamdownProps } from "../index";
import {
  extractTableDataFromElement,
  tableDataToCSV,
  tableDataToMarkdown,
  tableDataToTSV,
} from "../lib/table/utils";

const buildTable = (cellHtml: string) => {
  const table = document.createElement("table");
  table.innerHTML = `<thead><tr><th>Item</th><th>Link</th></tr></thead><tbody><tr><td>Release</td><td>${cellHtml}</td></tr></tbody>`;
  return table;
};

const toMarkdown = (table: HTMLElement) =>
  tableDataToMarkdown(extractTableDataFromElement(table));

describe("table links", () => {
  it("should keep a link's address in every export", () => {
    const table = buildTable(
      '<a href="https://example.com/releases/v1.2.0">Release notes</a>'
    );
    const data = extractTableDataFromElement(table);

    expect(tableDataToMarkdown(data)).toBe(
      "| Item | Link |\n| --- | --- |\n| Release | [Release notes](https://example.com/releases/v1.2.0) |"
    );
    expect(tableDataToCSV(data)).toBe(
      "Item,Link\nRelease,[Release notes](https://example.com/releases/v1.2.0)"
    );
    expect(tableDataToTSV(data)).toBe(
      "Item\tLink\nRelease\t[Release notes](https://example.com/releases/v1.2.0)"
    );
  });

  it("should keep the address of a link rendered behind link safety", () => {
    const { container } = render(
      <Streamdown>
        {
          "| Item | Link |\n|---|---|\n| Release | [Release notes](https://example.com/releases/v1.2.0) |"
        }
      </Streamdown>
    );
    const table = container.querySelector("table") as HTMLTableElement;

    expect(table.querySelector("button[data-streamdown='link']")).not.toBe(
      null
    );
    expect(toMarkdown(table)).toBe(
      "| Item | Link |\n| --- | --- |\n| Release | [Release notes](https://example.com/releases/v1.2.0) |"
    );
  });

  it("should keep the address of a rendered anchor", () => {
    const { container } = render(
      <Streamdown linkSafety={{ enabled: false }}>
        {
          "| Item | Link |\n|---|---|\n| Release | [Release notes](https://example.com/releases/v1.2.0) |"
        }
      </Streamdown>
    );
    const table = container.querySelector("table") as HTMLTableElement;

    expect(toMarkdown(table)).toBe(
      "| Item | Link |\n| --- | --- |\n| Release | [Release notes](https://example.com/releases/v1.2.0) |"
    );
  });

  it("should escape the link text and encode the address", () => {
    const table = buildTable(
      '<a href="https://example.com/a (1)|b">a | [b] *c*</a>'
    );

    expect(toMarkdown(table)).toContain(
      "| Release | [a \\| \\[b\\] \\*c\\*](https://example.com/a%20%281%29%7Cb) |"
    );
  });

  it("should keep an image inside a link", () => {
    const table = buildTable(
      '<a href="https://example.com/"><img alt="logo" src="https://example.com/logo.png"></a>'
    );

    expect(toMarkdown(table)).toContain(
      "| Release | [![logo](https://example.com/logo.png)](https://example.com/) |"
    );
  });

  it("should keep text next to a link escaped", () => {
    const table = buildTable(
      'see *this* <a href="https://example.com/x">x</a> a|b'
    );

    expect(toMarkdown(table)).toContain(
      "| Release | see \\*this\\* [x](https://example.com/x) a\\|b |"
    );
  });

  it("should leave an autolink, an incomplete link and an anchor without href as text", () => {
    expect(
      toMarkdown(
        buildTable('<a href="https://example.com/x">https://example.com/x</a>')
      )
    ).toContain("| Release | https://example.com/x |");
    expect(
      toMarkdown(
        buildTable('<a href="mailto:ada@example.com">ada@example.com</a>')
      )
    ).toContain("| Release | ada\\@example.com |");
    expect(
      toMarkdown(
        buildTable('<a href="streamdown:incomplete-link">Release no</a>')
      )
    ).toContain("| Release | Release no |");
    expect(toMarkdown(buildTable("<a>anchor</a>"))).toContain(
      "| Release | anchor |"
    );
    expect(
      toMarkdown(
        buildTable('<a href="http://www.example.com/x">www.example.com/x</a>')
      )
    ).toContain("| Release | www.example.com/x |");
  });

  it("should preserve an explicit link when the URL label contains whitespace", () => {
    const table = buildTable(
      '<a href="https://example.com/two%20words">https://example.com/two words</a>'
    );

    expect(toMarkdown(table)).toContain(
      "| Release | [https://example.com/two words](https://example.com/two%20words) |"
    );
  });

  it("should not serialize a bang before a cell link as an image", () => {
    const { container } = render(
      <Streamdown linkSafety={{ enabled: false }}>
        {
          "| Item | Link |\n|---|---|\n| Note | \\![Release](https://example.com/release) |"
        }
      </Streamdown>
    );
    const table = container.querySelector("table") as HTMLTableElement;
    const data = extractTableDataFromElement(table);

    expect(tableDataToMarkdown(data)).toBe(
      "| Item | Link |\n| --- | --- |\n| Note | \\![Release](https://example.com/release) |"
    );
    expect(tableDataToCSV(data)).toBe(
      "Item,Link\nNote,![Release](https://example.com/release)"
    );
    expect(tableDataToTSV(data)).toBe(
      "Item\tLink\nNote\t![Release](https://example.com/release)"
    );
  });

  it("should keep a genuine table image as an image", () => {
    const { container } = render(
      <Streamdown>
        {
          "| Item | Image |\n|---|---|\n| Logo | ![Release](https://example.com/release) |"
        }
      </Streamdown>
    );
    const table = container.querySelector("table") as HTMLTableElement;

    expect(toMarkdown(table)).toBe(
      "| Item | Image |\n| --- | --- |\n| Logo | ![Release](https://example.com/release) |"
    );
  });

  it("should keep the target of a link whose label is a path", () => {
    const { container } = render(
      <Streamdown linkSafety={{ enabled: false }}>
        {"| Item | Link |\n|---|---|\n| Docs | [/docs](/docs) |"}
      </Streamdown>
    );
    const table = container.querySelector("table") as HTMLTableElement;
    const data = extractTableDataFromElement(table);

    expect(tableDataToMarkdown(data)).toBe(
      "| Item | Link |\n| --- | --- |\n| Docs | [/docs](/docs) |"
    );
    expect(tableDataToCSV(data)).toBe("Item,Link\nDocs,[/docs](/docs)");
    expect(tableDataToTSV(data)).toBe("Item\tLink\nDocs\t[/docs](/docs)");
  });
});

describe("table links in the HTML clipboard entry", () => {
  const write = vi.fn();

  beforeEach(() => {
    write.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        data: Record<string, Blob>;
        constructor(data: Record<string, Blob>) {
          this.data = data;
        }
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const renderCell = (cell: string, props?: StreamdownProps) =>
    render(<Streamdown {...props}>{`| Link |\n|---|\n| ${cell} |`}</Streamdown>)
      .container;

  const copyTable = async (root: Element, format = "Markdown") => {
    fireEvent.click(
      root.querySelector('button[title="Copy table"]') as HTMLButtonElement
    );
    fireEvent.click(
      root.querySelector(
        `button[title="Copy table as ${format}"]`
      ) as HTMLButtonElement
    );
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    const reader = new FileReader();
    reader.readAsText(write.mock.calls[0][0][0].data["text/html"]);
    await waitFor(() => expect(reader.result).not.toBeNull());
    return new DOMParser().parseFromString(
      reader.result as string,
      "text/html"
    );
  };

  const getHrefs = (copied: Document) =>
    Array.from(copied.querySelectorAll("a"), (a) => a.getAttribute("href"));

  it.each([
    "Markdown",
    "CSV",
    "TSV",
  ])("should copy a link behind link safety as an anchor for %s", async (format) => {
    const container = renderCell("[Release notes](https://example.com/v1)");
    const table = container.querySelector("table") as HTMLTableElement;
    const rendered = table.outerHTML;
    const copied = await copyTable(container, format);

    expect(getHrefs(copied)).toEqual(["https://example.com/v1"]);
    expect(copied.querySelector("a")?.textContent).toBe("Release notes");
    expect(copied.querySelector("button")).toBeNull();
    expect(table.outerHTML).toBe(rendered);
  });

  it("should copy header links and every link in a cell", async () => {
    const { container } = render(
      <Streamdown>
        {
          "| [Head](https://example.com/h) |\n|---|\n| [a](https://example.com/a), [b](mailto:b@example.com) |"
        }
      </Streamdown>
    );
    const copied = await copyTable(container);

    expect(getHrefs(copied)).toEqual([
      "https://example.com/h",
      "https://example.com/a",
      "mailto:b@example.com",
    ]);
    expect(copied.querySelector("td")?.textContent).toBe("a, b");
  });

  it("should keep formatting, code and images inside a copied link", async () => {
    const container = renderCell(
      "[**bold** `code` ![logo](https://example.com/logo.png)](https://example.com/x)"
    );
    const inner = container.querySelector(
      'button[data-streamdown="link"]'
    )?.innerHTML;
    const copied = await copyTable(container);

    expect(copied.querySelector("a")?.innerHTML).toBe(inner);
    expect(copied.querySelector("a img")).not.toBeNull();
    expect(copied.querySelector("a code")?.textContent).toBe("code");
  });

  it("should copy the address exactly as the renderer accepted it", async () => {
    const container = renderCell(
      "[x](<https://example.com/a (1)?q=\"1\"&r='2'&s=é>)"
    );
    const accepted = container
      .querySelector('button[data-streamdown="link"]')
      ?.getAttribute("data-href");
    const copied = await copyTable(container);

    expect(accepted).toContain("&");
    expect(getHrefs(copied)).toEqual([accepted]);
  });

  it("should not turn an incomplete or a blocked link into an anchor", async () => {
    const container = renderCell(
      "[a](streamdown:incomplete-link) [b](javascript:alert%281%29)"
    );
    const copied = await copyTable(container);

    expect(getHrefs(copied)).toEqual([]);
    expect(copied.querySelector("td")?.textContent).toContain("a");
  });

  it("should not turn a script address on an allowed raw button into an anchor", async () => {
    const container = renderCell(
      '<button data-streamdown="link" data-href="java&#10;script:alert(1)">x</button>',
      { allowedTags: { button: ["data*"] } }
    );
    const copied = await copyTable(container);

    expect(copied.querySelector("td button")).not.toBeNull();
    expect(getHrefs(copied)).toEqual([]);
  });

  it("should copy the table unchanged when link safety is off", async () => {
    const container = renderCell("[x](https://example.com/x)", {
      linkSafety: { enabled: false },
    });
    const copied = await copyTable(container);

    expect(copied.querySelector("table")?.outerHTML).toBe(
      container.querySelector("table")?.outerHTML
    );
  });

  it("should copy a custom link component unchanged", async () => {
    const container = renderCell("[x](https://example.com/x)", {
      components: {
        a: ({ children, href }) => (
          <button data-href={href} type="button">
            {children}
          </button>
        ),
      },
    });
    const copied = await copyTable(container);

    expect(copied.querySelector("table")?.outerHTML).toBe(
      container.querySelector("table")?.outerHTML
    );
  });

  it("should copy anchors from the fullscreen table", async () => {
    const container = renderCell("[x](https://example.com/x)");
    fireEvent.click(
      container.querySelector(
        'button[title="View fullscreen"]'
      ) as HTMLButtonElement
    );
    const overlay = document.querySelector(
      '[data-streamdown="table-fullscreen"]'
    ) as HTMLElement;

    expect(getHrefs(await copyTable(overlay))).toEqual([
      "https://example.com/x",
    ]);
  });
});
