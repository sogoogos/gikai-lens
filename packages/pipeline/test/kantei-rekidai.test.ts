import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CABINETS_FILE,
  type CabinetRow,
  CabinetsFile,
  cabinetName,
  findCabinetNumbers,
  parseCabinetPage,
  withHandovers,
} from "../src/sources/kantei-rekidai.ts";

const row = (th: string, td: string) => `<tr><th scope="row">${th}</th><td>${td}</td></tr>`;
const list = (label: string, rows: string[]) =>
  `<h3><button type="button">${label}<span class="icon"><span>開く</span></span></button></h3>
   <div><table><thead><tr><th scope="col">職名</th><th scope="col">氏名</th></tr></thead>
   <tbody>${rows.join("")}<tr><td colspan="2">備考<br>（臨代）＝臨時代理を示す。</td></tr></tbody></table></div>`;
const section = (n: number, heading: string, started: string, lists: string[]) =>
  `<section><h2 id="link0${n}">${heading}</h2><p class="module-detail-text">${started}</p>${lists.join("")}</section>`;
const page = (...sections: string[]) =>
  `<html><head><title>第200代 架空 一郎 | 歴代内閣 | 首相官邸</title></head><body><main>${sections.join("")}</main></body></html>`;

describe("首相官邸の歴代内閣のページ（決定事項90）", () => {
  const html = page(
    section(1, "第2次架空内閣", "平成24年12月26日発足<br>平成26年8月18日現在", [
      list("第2次架空内閣 閣僚名簿", [
        row("内閣総理大臣", '架空 一郎<br class="sp-disp">（かくう いちろう）'),
        row(
          "<ul><li>内閣府特命担当大臣<br>（金融）</li><li>架空再生担当</li></ul>",
          "見本 花子＊（みほん はなこ）",
        ),
        row("<ul><li>架空大臣</li><li>平成26年2月1日～</li></ul>", "例示 次郎"),
        row("<ul><li>架空庁長官</li><li>［昭和59年7月1日 廃止］</li></ul>", "廃止 五郎"),
        row("外務大臣", "代理 三郎（臨代）"),
        row("<ul><li>法務大臣</li><li>臨時代理</li><li>平成26年3月1日～</li></ul>", "代理 三郎"),
      ]),
      list("第2次架空内閣 副大臣名簿", [
        row(
          "<ul><li>架空副大臣</li><li>兼内閣府副大臣</li></ul>",
          '<img src="a.png" alt="外字 四郎">（がいじ しろう）',
        ),
      ]),
    ]),
    section(2, "第2次架空内閣 第3次改造内閣", "平成26年9月3日発足", [
      list("第2次架空内閣 第3次改造内閣 閣僚名簿", [row("▲架空大臣", "例示 次郎")]),
    ]),
  );
  const parsed = parseCabinetPage(html, 200);

  it("内閣の名前と始まりの日を、改造ごとに読む", () => {
    expect(parsed.title).toBe("第200代 架空 一郎");
    expect(parsed.cabinets).toEqual([
      { id: "cabinet-200-1", no: 200, name: "第2次架空内閣", startedOn: "2012-12-26" },
      { id: "cabinet-200-2", no: 200, name: "第2次架空第3次改造内閣", startedOn: "2014-09-03" },
    ]);
    expect(cabinetName("第1次架空内閣")).toBe("第1次架空内閣");
  });

  it("役職・氏名・ふりがな・期間を読む。臨時代理は入れない", () => {
    expect(parsed.rows.map((r) => [r.titles, r.name, r.kana, r.from, r.to])).toEqual([
      [["内閣総理大臣"], "架空 一郎", "かくう いちろう", null, null],
      [["内閣府特命担当大臣（金融）", "架空再生担当"], "見本 花子", "みほん はなこ", null, null],
      [["架空大臣"], "例示 次郎", null, "2014-02-01", null],
      [["架空庁長官"], "廃止 五郎", null, null, null],
      [["架空副大臣", "内閣府副大臣"], "外字 四郎", "がいじ しろう", null, null],
      [["架空大臣"], "例示 次郎", null, null, null],
    ]);
    expect(parsed.rows.map((r) => r.kind)).toEqual([
      "minister",
      "minister",
      "minister",
      "minister",
      "vice-minister",
      "minister",
    ]);
  });

  it("官房副長官と総理大臣補佐官を兼ねる人は、それぞれの名簿の役職だけを残す", () => {
    const both = "<ul><li>内閣官房副長官</li><li>内閣総理大臣補佐官（架空担当）</li></ul>";
    const other = "<ul><li>内閣総理大臣補佐官（架空担当）</li><li>内閣広報官</li></ul>";
    const { rows } = parseCabinetPage(
      page(
        section(1, "第2次架空内閣", "平成24年12月26日発足", [
          list("第2次架空内閣 閣僚名簿", [row(both, "例示 次郎")]),
          list("第2次架空内閣 内閣総理大臣補佐官名簿", [
            row(both, "例示 次郎"),
            row(other, "見本 花子"),
          ]),
        ]),
      ),
      200,
    );
    expect(rows.map((r) => [r.kind, r.titles])).toEqual([
      ["minister", ["内閣官房副長官"]],
      ["aide", ["内閣総理大臣補佐官（架空担当）"]],
      ["aide", ["内閣総理大臣補佐官（架空担当）", "内閣広報官"]],
    ]);
  });

  it("作りが想定と違えば止める", () => {
    expect(() => parseCabinetPage("<html></html>", 200)).toThrow("本文がない");
    expect(() => parseCabinetPage(page(section(1, "第2次架空内閣", "日付なし", [])), 200)).toThrow(
      "始まりの日を読めない",
    );
    expect(() =>
      parseCabinetPage(
        page(section(1, "第2次架空内閣", "平成24年12月26日発足", [list("知らない表", [])])),
        200,
      ),
    ).toThrow("知らない名簿");
  });

  it("一覧の番号が抜けていれば止める", () => {
    const a = (n: string) => `<a href="/jp/rekidainaikaku/${n}.html">第${n}代</a>`;
    expect(findCabinetNumbers(a("001") + a("002") + a("002"))).toEqual([1, 2]);
    expect(() => findCabinetNumbers(a("001") + a("003"))).toThrow("続いていない");
  });
});

describe("途中で代わった人の、就いた日", () => {
  const r = (name: string, titles: string[], more: Partial<CabinetRow> = {}): CabinetRow => ({
    cabinet: "cabinet-200-1",
    kind: "minister",
    titles,
    name,
    kana: null,
    from: null,
    to: null,
    ...more,
  });
  const left = { from: "2020-01-01", to: "2020-05-10" };

  it("前の人が退いた日を、継いだ人の就いた日にする", () => {
    const out = withHandovers([r("前任", ["架空大臣"], left), r("後任", ["架空大臣"])]);
    expect(out[1]?.from).toBe("2020-05-10");
  });

  it("あとの人の就任日だけが書かれている閣僚は、前の人がその日に退いたとみる", () => {
    const next = { from: "2020-05-10" };
    const out = withHandovers([r("前任", ["架空大臣"]), r("後任", ["架空大臣"], next)]);
    expect(out.map((x) => [x.from, x.to])).toEqual([
      [null, "2020-05-10"],
      ["2020-05-10", null],
    ]);
    // 何人もいる副大臣などは、だれの後任か分からないので補わない
    const v = { kind: "vice-minister" as const };
    expect(
      withHandovers([
        r("別の人", ["架空副大臣"], v),
        r("途中", ["架空副大臣"], { ...v, ...next }),
      ])[0]?.to,
    ).toBeNull();
    // 2人いる官房副長官は、閣僚の名簿にあっても補わない
    expect(
      withHandovers([r("別の人", ["内閣官房副長官"]), r("途中", ["内閣官房副長官"], next)])[0]?.to,
    ).toBeNull();
  });

  it("閣僚がもとの役職に加えて兼ねたときは、継いだ役職だけを分ける", () => {
    const out = withHandovers([r("前任", ["防衛大臣"], left), r("兼任", ["外務大臣", "防衛大臣"])]);
    expect(out.slice(1).map((x) => [x.titles, x.from])).toEqual([
      [["外務大臣"], null],
      [["防衛大臣"], "2020-05-10"],
    ]);
  });

  it("副大臣・大臣政務官の兼任は、分けずに一緒に始まったとみる", () => {
    const v = { kind: "vice-minister" as const };
    const out = withHandovers([
      r("前任", ["防衛副大臣", "内閣府副大臣"], { ...v, ...left }),
      r("後任", ["防衛副大臣", "内閣府副大臣"], v),
      r("別の人", ["内閣府副大臣"], v),
    ]);
    expect(out.slice(1).map((x) => [x.name, x.titles, x.from])).toEqual([
      ["後任", ["防衛副大臣", "内閣府副大臣"], "2020-05-10"],
      ["別の人", ["内閣府副大臣"], null],
    ]);
  });

  it("同じ役職に何人もいて決められないときは、日を補わない", () => {
    const v = { kind: "secretary" as const };
    const out = withHandovers([
      r("前任", ["架空大臣政務官"], { ...v, ...left }),
      r("甲", ["架空大臣政務官"], v),
      r("乙", ["架空大臣政務官"], v),
    ]);
    expect(out.map((x) => x.from)).toEqual(["2020-01-01", null, null]);
  });

  it("担当大臣は、どちらの行でも先頭に書かれている担当だけを、継いだとみる", () => {
    const out = withHandovers([
      r("前任", ["架空再生担当", "内閣府特命担当大臣（架空政策）"], left),
      r("後任", ["架空再生担当", "内閣府特命担当大臣（架空政策）"]),
      r("別の大臣", ["財務大臣", "架空再生担当の一部"]),
    ]);
    expect(out.map((x) => x.from)).toEqual(["2020-01-01", "2020-05-10", null]);
  });
});

describe("置いてある名簿（data/reference/cabinets.json）", () => {
  const file = CabinetsFile.parse(
    JSON.parse(readFileSync(join(import.meta.dirname, "../../..", CABINETS_FILE), "utf8")),
  );

  it("第69代から続いていて、内閣は始まった順。どの内閣にも総理大臣がいる", () => {
    expect(file.pages.map((p) => p.no)).toEqual(file.pages.map((_, i) => 69 + i));
    const starts = file.cabinets.map((c) => c.startedOn);
    expect(starts).toEqual([...starts].sort());
    for (const c of file.cabinets)
      expect(
        file.rows.some((r) => r.cabinet === c.id && r.titles.includes("内閣総理大臣")),
        c.name,
      ).toBe(true);
  });

  it("副大臣・大臣政務官の名簿は、2012年12月からのどの内閣にもあり、それより前にはない", () => {
    for (const c of file.cabinets)
      for (const kind of ["vice-minister", "secretary"])
        expect(
          file.rows.some((r) => r.cabinet === c.id && r.kind === kind),
          `${c.name} ${kind}`,
        ).toBe(c.startedOn >= "2012-12-26");
  });

  it("役職の名前に、印や代理・日付が残っていない", () => {
    for (const r of file.rows)
      for (const t of r.titles)
        expect(t).not.toMatch(/^兼|▲|臨時代理|事務代理|廃止|設置］|^(平成|令和).*～$/);
  });
});
