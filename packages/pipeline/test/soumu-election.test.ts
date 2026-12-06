import { describe, expect, it } from "vitest";
import { buildPartyResults } from "../src/normalize/elections.ts";
import {
  countCell,
  electionDate,
  numberCell,
  pageLinks,
  parseElectionIndex,
  parseSeatsTable,
  parseVotesTable,
  partyName,
  pickPartyTables,
} from "../src/sources/soumu-election.ts";
import type { Cell, Sheet } from "../src/util/xlsx.ts";

// 総務省の表と同じ作りの、架空の政党名・数だけの表
const sheet = (rows: Cell[][]): Sheet => ({ name: "Sheet1", rows });
const sexRow = (label: string | null, kind: string, ...vals: Cell[]): Cell[] => [
  label,
  kind,
  ...vals,
];
const MFT = [null, null, "男", "女", "計", "男", "女", "計", "男", "女", "計"];

describe("一覧ページ・回のページ", () => {
  const base = "https://www.example.go.jp/senkyo/data/shugiin/ichiran.html";
  it("回のページへのリンクを、回の番号と合わせて拾う", () => {
    const html = `<a href="/senkyo/data/shugiin3/index.html">第3回衆議院議員総選挙（8.2.8 執行）</a>
      <a href="/senkyo/data/shugiin2/index_1.html">第2回衆議院議員総選挙</a>
      <a href="/senkyo/data/shugiin9/index.html">第8回（番号が合わない）</a>
      <a href="/other.html">関係ないリンク</a>`;
    expect(parseElectionIndex(html, base, "shugiin")).toEqual([
      {
        chamber: "shugiin",
        number: 3,
        url: "https://www.example.go.jp/senkyo/data/shugiin3/index.html",
      },
      {
        chamber: "shugiin",
        number: 2,
        url: "https://www.example.go.jp/senkyo/data/shugiin2/index_1.html",
      },
    ]);
  });
  it("執行日を和暦から読む", () => {
    expect(electionDate("<h2>令和元年7月21日執行 選挙</h2>")).toBe("2019-07-21");
    expect(electionDate("平成２１年８月３０日 執行")).toBe("2009-08-30");
    expect(() => electionDate("日付なし")).toThrow();
  });
  it("党派別の表を名前で選ぶ（都道府県別・PDF は選ばない）", () => {
    const links = pageLinks(
      `<a href="a.xls">届出政党等別男女別新前元別当選人数（小選挙区、比例代表）（別ウィンドウ）</a>
       <a href="b.xls">都道府県別届出政党等別新前元別当選人数（小選挙区）</a>
       <a href="c.xlsx">届出政党等別得票数（小選挙区）</a>
       <a href="d.pdf">党派別得票数（比例代表）</a>`,
      "https://www.example.go.jp/x/index.html",
    );
    const t = pickPartyTables(links, "shugiin");
    expect(t.get("seats")?.url).toBe("https://www.example.go.jp/x/a.xls");
    expect(t.get("votes-single")?.url).toBe("https://www.example.go.jp/x/c.xlsx");
    expect(t.has("votes-pr")).toBe(false);
  });
});

describe("セルの値・政党名", () => {
  it("カンマ・空白・「-」を扱い、括弧の補欠選挙の数を分ける", () => {
    expect(numberCell("14,582,690    ")).toBe(14582690);
    expect(numberCell("-")).toBeNull();
    expect(numberCell(12.5)).toBe(12.5);
    expect(() => numberCell("abc")).toThrow();
    expect(countCell("10(1)")).toEqual({ main: 10, extra: 1 });
    expect(countCell("7")).toEqual({ main: 7, extra: 0 });
  });
  it("空白と注の印を除き、本人・推薦届出の見出しを外す", () => {
    expect(partyName("架空新党　※１")).toBe("架空新党");
    expect(partyName("本人･推薦届出政党等所属")).toBe("政党等所属");
    expect(partyName("　諸　派")).toBe("諸派");
  });
});

describe("当選人数の表", () => {
  const table = sheet([
    [
      "3. 開票結果",
      null,
      null,
      null,
      null,
      "（１）届出政党等別男女別新前元別当選人数",
      null,
      null,
      null,
      null,
      null,
    ],
    [null, null, "A党", null, null, "B党", null, null, "とても長い名前の", null, null],
    ["区  分", null, null, null, null, null, null, null, "C党", null, null],
    MFT,
    sexRow("小", "新", 1, null, 1, null, 1, 1, null, null, null),
    sexRow("選", "前", 2, 1, 3, null, null, null, null, null, null),
    sexRow("挙", "元", null, null, null, null, null, null, null, null, null),
    sexRow("区", "計", 3, 1, 4, null, 1, 1, null, null, null),
    sexRow("合", "新", 1, null, 1, null, 1, 1, null, null, null),
    sexRow(null, "前", 2, 1, 3, null, null, null, null, null, null),
    sexRow(null, "元", null, null, null, null, null, null, null, null, null),
    sexRow("計", "計", 3, 1, 4, null, 1, 1, null, null, null),
    // 2つ目の塊：「合計」だけ別の行、「小計」は除く、「(1)」は同時の補欠選挙
    [null, null, null, null, null, null, null, null, "合　計", null, null],
    ["区  分", null, "無所属", null, null, "小   計", null, null, null, null, null],
    MFT,
    sexRow("小", "新", null, null, null, null, null, null, 1, 1, 2),
    sexRow("選", "前", null, "1(1)", "1(1)", null, "1", "1", 2, 2, 4),
    sexRow("挙", "元", null, null, null, null, null, null, null, null, null),
    sexRow("区", "計", null, "1(1)", "1(1)", null, "1", "1", 3, 3, 6),
  ]);
  const seats = parseSeatsTable([table]);
  it("政党名（2行に分かれた名前・別の行の「合計」）と区分を読む", () => {
    expect([...new Set(seats.map((s) => s.party))]).toEqual([
      "A党",
      "B党",
      "とても長い名前のC党",
      "無所属",
      "合計",
    ]);
    expect(seats.filter((s) => s.party === "A党").map((s) => s.tier)).toEqual(["single"]);
  });
  it("新・前・元、男・女・計と、括弧の補欠選挙の数", () => {
    const a = seats.find((s) => s.party === "A党");
    expect(a?.incumbent).toEqual({ male: 2, female: 1, total: 3 });
    expect(a?.byElection).toBeNull();
    const ind = seats.find((s) => s.party === "無所属");
    expect(ind?.total).toEqual({ male: 0, female: 1, total: 1 });
    expect(ind?.byElection?.total).toEqual({ male: 0, female: 1, total: 1 });
  });
});

describe("得票数の表", () => {
  const table = sheet([
    ["（５）党派別得票数（比例代表）", null, null, null, null],
    ["区　分", "A党", "B党　※１", "とても長い名前の", "B党　※２"],
    [null, null, null, "C党", null],
    ["今　回", "1,000.5   ", 2000, "-", 0],
    [null, 0.1, 0.2, 0, 0],
    ["前　回", 900, 0, 50, 1800],
    ["区　分", "諸　派", "合　計", null, null],
    ["今　回", 10, 3010.5, null, null],
  ]);
  it("今回の得票数を読む。前回と比べるためだけの列（今回が 0・「-」）は返さない", () => {
    expect(Object.fromEntries(parseVotesTable([table]))).toEqual({
      A党: 1000.5,
      B党: 2000,
      諸派: 10,
      合計: 3010.5,
    });
  });
});

describe("党派別の結果", () => {
  const sex = (male: number, female: number) => ({ male, female, total: male + female });
  const zero = sex(0, 0);
  const seat = (party: string, m: number, f: number, by: number | null = null) => ({
    party,
    tier: "pr" as const,
    new: sex(m, f),
    incumbent: zero,
    former: zero,
    total: sex(m, f),
    byElection:
      by === null ? null : { new: sex(by, 0), incumbent: zero, former: zero, total: sex(by, 0) },
  });
  const input = (votes: [string, number][], total = 3) => ({
    chamber: "sangiin" as const,
    electionId: "election-sangiin-1",
    seats: [seat("A党", 1, 1, 1), seat("B党", 1, 0), seat("C党", 0, 0), seat("合計", 2, 1, 1)],
    votes: new Map([["pr" as const, new Map([...votes, ["合計", total]])]]),
    sourceIds: { seats: "src-s", votes: new Map([["pr" as const, "src-v"]]) },
  });

  it("当選人数と得票数を合わせる。候補者のいない党派は記録しない。得票数だけの党派は当選人数なし", () => {
    const { results, problems } = buildPartyResults(
      input([
        ["A党", 1.5],
        ["B党", 1],
        ["諸派", 0.5],
      ]),
    );
    expect(problems).toEqual([]);
    expect(
      results.map((r) => [r.party, r.kind, r.elected.value?.total.total ?? null, r.votes.value]),
    ).toEqual([
      ["A党", "councillor-national-pr", 2, 1.5],
      ["B党", "councillor-national-pr", 1, 1],
      ["諸派", "councillor-national-pr", null, 0.5],
    ]);
    expect(results[0]?.elected.value?.concurrentByElection?.total.total).toBe(1);
    expect(results[2]?.elected.note).toBe("当選人数の表にこの名前がない");
  });
  it("政党の合計が表の「合計」と合わなければ知らせる", () => {
    const { problems } = buildPartyResults(
      input(
        [
          ["A党", 1.5],
          ["B党", 1],
        ],
        9,
      ),
    );
    expect(problems).toEqual([expect.stringContaining("得票数の合計")]);
  });
});
