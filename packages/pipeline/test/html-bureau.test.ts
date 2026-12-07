import { describe, expect, it } from "vitest";
import { pageUpdatedOn, parseBureauTable, tableDigest } from "../src/sources/hokkaido-bureau.ts";
import { cellText, decodeEntities, tableRowsByCaption } from "../src/util/html.ts";

// 道のページと同じ作りの架空の表（局・町村の名前は架空）
const page = (rows: string, caption = "位置と所管区域") => `<html><body>
<table><caption>別の表</caption><tbody><tr><td>無関係</td></tr></tbody></table>
<div><table>
\t<caption>${caption}</caption>
\t<thead><tr><th scope="col">名称</th><th scope="col">位置</th><th colspan="2" scope="col">所管区域</th></tr></thead>
\t<tbody>${rows}</tbody>
</table></div>
<div class="uppate-date"><time datetime="2020-01-02">2020年1月2日</time></div>
</body></html>`;

const ROWS = `
\t\t<tr><td>甲総合振興局</td><td>見本市　　</td><td>甲地域　　</td><td>乙町、丙村、丁郡泊村</td></tr>
\t\t<tr>
\t\t\t<td valign="middle" width="96">戊振興局</td><td>己町</td><td>戊地域</td>
\t\t\t<td>己町、庚&#x753A;</td>
\t\t</tr>`;

describe("HTML の表", () => {
  it("実体参照を戻し、タグと空白（全角を含む）を詰める", () => {
    expect(decodeEntities("A&amp;B&nbsp;&#x753A;&#30010;&unknown;")).toBe("A&B 町町&unknown;");
    // 0・サロゲート・範囲の外の番号は、HTML の決まりと同じく置き換えの文字（U+FFFD）にする（例外にしない）
    const fffd = String.fromCodePoint(0xfffd);
    expect(decodeEntities("&#99999999;&#x110000;&#0;&#xD800;&#xDFFF;&#x1F600;")).toBe(
      `${fffd.repeat(5)}😀`,
    );
    expect(cellText(" 見本市　　<br/>二行目 ")).toBe("見本市 二行目");
  });
  it("見出しで表を選ぶ。見つからない・複数あるときは止める", () => {
    expect(tableRowsByCaption(page(ROWS), "別の表")).toEqual([["無関係"]]);
    expect(() => tableRowsByCaption(page(ROWS), "ない表")).toThrow("0 個");
    expect(() => tableRowsByCaption(page(ROWS) + page(ROWS), "位置と所管区域")).toThrow("2 個");
  });
});

describe("北海道の振興局の所管区域の表", () => {
  it("局の名前・位置・地域・町村を読む", () => {
    expect(parseBureauTable(page(ROWS))).toEqual([
      {
        name: "甲総合振興局",
        seat: "見本市",
        region: "甲地域",
        municipalities: ["乙町", "丙村", "丁郡泊村"],
      },
      { name: "戊振興局", seat: "己町", region: "戊地域", municipalities: ["己町", "庚町"] },
    ]);
    expect(pageUpdatedOn(page(ROWS))).toBe("2020-01-02");
  });
  it("表の作りが変わったら止める", () => {
    expect(() =>
      parseBureauTable(page("<tr><td>甲総合振興局</td><td>甲地域</td><td>乙町</td></tr>")),
    ).toThrow("行を読めません");
    expect(() =>
      parseBureauTable(
        page("<tr><td>甲総合振興局</td><td>見本市</td><td>甲地域</td><td>見本市、乙町</td></tr>"),
      ),
    ).toThrow("町村名ではありません");
  });
  it("ハッシュは表の中身だけで決まる（ページの他の部分の変更では変わらない）", () => {
    const a = tableDigest(parseBureauTable(page(ROWS)));
    const b = tableDigest(parseBureauTable(`<p>お知らせが増えた</p>${page(ROWS)}`));
    const c = tableDigest(parseBureauTable(page(ROWS.replace("丙村、", ""))));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
