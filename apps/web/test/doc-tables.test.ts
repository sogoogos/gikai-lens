import { describe, expect, it } from "vitest";
import { stackDocTables } from "../src/lib/doc-tables.ts";

const table = (heads: string[], rows: string[][]) =>
  `<table>\n<thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead>\n<tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;

describe("文書の表をスマホで積む形にする", () => {
  it("3列以上の表は、各セルに見出しの名前と role を付ける", () => {
    const out = stackDocTables(
      table(
        ["データ", "<strong>出典</strong>", "形式"],
        [
          ["あ", '<a href="https://example.test/">い</a>', "う"],
          ["え", "お", "か"],
        ],
      ),
    );
    expect(out).toContain('<table role="table" class="doc-stack">');
    expect(out.match(/data-label="出典"/g)).toHaveLength(2);
    expect(out).toContain('<td role="cell" data-label="形式">か</td>');
    expect(out.match(/role="row"/g)).toHaveLength(3);
    expect(out).toContain('<a href="https://example.test/">い</a>');
  });

  it("2列の表と、表でない所は変えない", () => {
    const html = `<p>前</p>${table(["レンズ", "定義"], [["あ", "い"]])}<p>後</p>`;
    expect(stackDocTables(html)).toBe(html);
  });
});
