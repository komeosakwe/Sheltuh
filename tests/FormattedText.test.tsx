// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import FormattedText, { UNDERLINE_CLASS } from "@/components/ui/FormattedText";

afterEach(cleanup);

function html(text: string): string {
  const { container } = render(
    <p>
      <FormattedText text={text} />
    </p>,
  );
  return container.innerHTML;
}

function plainHtml(text: string): string {
  const { container } = render(<p>{text}</p>);
  return container.innerHTML;
}

describe("FormattedText", () => {
  it("renders text with nothing formatted exactly as the plain string (one text node)", () => {
    for (const text of ["Four bands, one room.\nDoors 7pm.", "A 5* hotel & <b>no</b> tags", "snake__case and M*A*S*H", ""]) {
      expect(html(text)).toBe(plainHtml(text));
    }
    const { container } = render(
      <p>
        <FormattedText text="Plain words." />
      </p>,
    );
    expect(container.firstChild?.childNodes).toHaveLength(1);
  });

  it("renders bold as <strong>, italic as <em> and underline as a span with its own underline", () => {
    const { container } = render(
      <p>
        <FormattedText text={"Doors at **7pm**, *bring ID*,\n__cash only__ and ***both***."} />
      </p>,
    );
    expect(container.querySelector("strong")).toHaveTextContent("7pm");
    expect(container.querySelector("em")).toHaveTextContent("bring ID");
    const underlined = container.querySelector("span");
    expect(underlined).toHaveTextContent("cash only");
    expect(underlined).toHaveClass(...UNDERLINE_CLASS.split(" "));
    expect(container.querySelector("strong em, em strong")).toHaveTextContent("both");
    // The markers are gone and the line break is kept for the parent's whitespace rule.
    expect(container.textContent).toBe("Doors at 7pm, bring ID,\ncash only and both.");
  });

  it("underlines unlike a link: a double line, which no link (or anything else) uses", () => {
    expect(UNDERLINE_CLASS).toContain("decoration-double");
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (/\.(tsx?|css)$/.test(entry.name) && readFileSync(path.join(process.cwd(), file), "utf8").includes("decoration-double")) {
          users.push(file);
        }
      }
    };
    for (const dir of ["app", "components", "lib"]) walk(dir);
    expect(users).toEqual([path.join("components", "ui", "FormattedText.tsx")]);
  });

  it("never makes markup out of the text: no img, script or link, whatever is typed", () => {
    const { container } = render(
      <p>
        <FormattedText text={'**<img src=x onerror="alert(1)">** *<script>alert(1)</script>* __<a href="javascript:alert(1)">x</a>__ &amp;'} />
      </p>,
    );
    expect(container.querySelector("img, script, a, [onerror], [href]")).toBeNull();
    expect(container.textContent).toBe('<img src=x onerror="alert(1)"> <script>alert(1)</script> <a href="javascript:alert(1)">x</a> &amp;');
  });

  it("source: the parser, the renderer and the toolbar never set HTML", () => {
    for (const file of ["lib/formatted-text.ts", "components/ui/FormattedText.tsx", "components/dashboard/FormattingToolbar.tsx"]) {
      const source = readFileSync(path.join(process.cwd(), file), "utf8");
      expect(source, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment/);
    }
  });
});
