import type { District, ElectionPartyResult, Membership, Person } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { buildCandidateResults, nameMatches, partyInSummary } from "../src/normalize/candidates.ts";
import {
  candidateName,
  nameFixKey,
  noFixes,
  parsePrWinners,
  parseSingleMemberCandidates,
} from "../src/sources/soumu-candidates.ts";
import { type PdfGlyph, type PdfPage, UNREADABLE } from "../src/util/pdf.ts";

// 総務省の PDF と同じ並びの、架空の文字の配置
// 文字の大きさは字の送りと同じ（右寄せの数の 5.3 は、表の文字と同じ 8.5）
const put = (s: string, x: number, y: number, pitch = 8.5): PdfGlyph[] =>
  [...s].map((text, i) => ({
    text,
    x: x + i * pitch,
    y,
    width: 1,
    size: pitch === 5.3 ? 8.5 : pitch,
  }));
/** 右寄せの数（右端が end） */
const right = (s: string, end: number, y: number) => put(s, end - s.length * 5.3, y, 5.3);

/** 候補者別得票数（小選挙区）の片側の表。dx は右の表のずれ */
const header = (dx: number) => [
  ...put("当落", 50 + dx, 685),
  ...put("年齢", 196 + dx, 685),
  ...put("新前", 325 + dx, 691),
  ...put("得票数", 434 + dx, 685),
  ...put("重複", 475 + dx, 685),
  ...put("惜敗率", 500 + dx, 691),
];
const districtHead = (name: string, dx: number, y: number) => [
  ...put(name, 51 + dx, y),
  ...put("供託物没収点", 421 + dx, y),
  ...right("12,345.600", 530 + dx, y),
];
const candidate = (
  o: {
    mark: "当" | "落";
    name: string;
    ruby?: string;
    realName?: string;
    age: string;
    party: string;
    status: string;
    job: string;
    votes: string;
    dual?: boolean;
    rate?: string;
  },
  dx: number,
  y: number,
) => [
  ...(o.ruby ? put(o.ruby, 68.5 + dx, y + 12) : []),
  ...put(o.mark, 54 + dx, y),
  ...put(o.name, 68.5 + dx, y),
  ...put(o.age, 199 + dx, y, 5.3),
  ...put(o.party, 215 + dx, y),
  ...put(o.status, 329.5 + dx, y),
  ...put(o.job, 344 + dx, y),
  ...right(o.votes, 455 + dx, y),
  ...(o.dual ? put("重", 479.6 + dx, y) : []),
  ...(o.rate ? put(o.rate, 497 + dx, y, 5.3) : []),
  // 本名（括弧書き）と職業の続きは、名前の下の行
  ...(o.realName ? put(`(${o.realName})`, 68.5 + dx, y - 12) : []),
  ...put("代表", 344 + dx, y - 12),
];
const footnote = put("※２「惜敗率」欄の重複立候補者の得票数", 50, 30);

const singlePage: PdfPage = {
  width: 1066,
  height: 754,
  glyphs: [
    ...header(0),
    ...header(483),
    ...footnote,
    ...districtHead("架空県　第1区", 0, 655),
    ...candidate(
      {
        mark: "当",
        name: "架　空　　一　郎",
        ruby: "かくう　いちろう",
        age: "45",
        party: "Ａ党",
        status: "前",
        job: "会社員",
        votes: "98,765",
        dual: true,
        rate: "100.000",
      },
      0,
      630,
    ),
    ...candidate(
      {
        mark: "落",
        name: "みほん　　花　子",
        ruby: "　　　　　はなこ",
        realName: "見　本　　花　子",
        age: "50",
        party: "Ｂ党",
        status: "新",
        job: "団体職員",
        votes: "54,321",
        dual: true,
        rate: "55.000",
      },
      0,
      590,
    ),
    // 左の表の下の区の続きが、右の表の上にある
    ...candidate(
      {
        mark: "落",
        name: "仮ッ置　　次　郎",
        ruby: "かりっおき　じろう",
        age: "61",
        party: "（無所属）",
        status: "元",
        job: "無職",
        votes: "1,234.5",
      },
      483,
      655,
    ),
    ...districtHead("架空県　第2区", 483, 610),
    ...candidate(
      {
        mark: "当",
        name: "見　本　　三　郎",
        ruby: "みほん　さぶろう",
        age: "38",
        party: "Ｂ党",
        status: "新",
        job: "会社役員",
        votes: "77,777",
      },
      483,
      585,
    ),
  ],
};

describe("候補者別得票数（小選挙区）", () => {
  it("区ごとに、届出の名前・党派・新前元・得票数・当落・重複立候補を読み、本名・年齢・職業は読まない", () => {
    const rows = parseSingleMemberCandidates([singlePage]);
    expect(rows.map(({ reading: _, ...r }) => r)).toEqual([
      {
        prefName: "架空県",
        number: 1,
        name: "架空 一郎",
        party: "Ａ党",
        status: "incumbent",
        votes: 98765,
        elected: true,
        dualCandidacy: true,
        transcribed: false,
        locator: "1ページ",
      },
      {
        prefName: "架空県",
        number: 1,
        name: "みほん 花子",
        party: "Ｂ党",
        status: "new",
        votes: 54321,
        elected: false,
        dualCandidacy: true,
        transcribed: false,
        locator: "1ページ",
      },
      {
        prefName: "架空県",
        number: 1,
        name: "仮ッ置 次郎",
        party: "（無所属）",
        status: "former",
        votes: 1234.5,
        elected: false,
        dualCandidacy: false,
        transcribed: false,
        locator: "1ページ",
      },
      {
        prefName: "架空県",
        number: 2,
        name: "見本 三郎",
        party: "Ｂ党",
        status: "new",
        votes: 77777,
        elected: true,
        dualCandidacy: false,
        transcribed: false,
        locator: "1ページ",
      },
    ]);
    // 読み（ルビ）は突き合わせだけに使う。漢字のまとまりの上のルビを当て、かなはそのまま
    expect(rows.map((r) => r.reading)).toEqual([
      "かくういちろう",
      "みほんはなこ",
      "かりっおきじろう",
      "みほんさぶろう",
    ]);
    expect(JSON.stringify(rows)).not.toContain("見本 花子");
  });

  it("姓の中の大きいカタカナ（「仮ツ置」の「ツ」）の上にまたがるルビも、まとまり全体の読みとして読む（#104）", () => {
    const glyphs = singlePage.glyphs.map((g) =>
      // 名前の「ッ」と、そのルビの「っ」
      g.text === "ッ" ? { ...g, text: "ツ" } : g.text === "っ" ? { ...g, text: "つ" } : g,
    );
    const rows = parseSingleMemberCandidates([{ ...singlePage, glyphs }]);
    expect([rows[2]?.name, rows[2]?.reading]).toEqual(["仮ツ置 次郎", "かりつおきじろう"]);
  });

  it("見出しがそろわない・区の見出しより前に候補者がいる表は止める", () => {
    const noHeader = { ...singlePage, glyphs: singlePage.glyphs.filter((g) => g.y !== 691) };
    expect(() => parseSingleMemberCandidates([noHeader])).toThrow("見出し");
    const noDistrict = {
      ...singlePage,
      glyphs: singlePage.glyphs.filter((g) => !(g.y === 655 && g.x < 483)),
    };
    expect(() => parseSingleMemberCandidates([noDistrict])).toThrow("区の見出しより前");
  });

  it("行の間がつまって本名の括弧書きが名前に混ざったとき、読めない字・外字があるときは止める", () => {
    // 本名の行（「みほん 花子」の 12pt 下）を、名前の行の 2.5pt 下に寄せる
    const tight = {
      ...singlePage,
      glyphs: singlePage.glyphs.map((g) => (g.y === 578 && g.x < 200 ? { ...g, y: 587.5 } : g)),
    };
    expect(() => parseSingleMemberCandidates([tight])).toThrow("入るはずのない字（「(」・「)」）");
    const replace = (from: string, to: string) => ({
      ...singlePage,
      glyphs: singlePage.glyphs.map((g) => (g.text === from ? { ...g, text: to } : g)),
    });
    expect(() => parseSingleMemberCandidates([replace("郎", UNREADABLE)])).toThrow("U+FFFD");
    expect(() =>
      parseSingleMemberCandidates([replace("郎", String.fromCodePoint(0xe001))]),
    ).toThrow("U+E001");
  });

  it("行が読めないときの文言に、行の文字（年齢・職業・本名）を入れない", () => {
    const broken = {
      ...singlePage,
      glyphs: singlePage.glyphs.map((g) =>
        g.y === 590 && g.text === "4" ? { ...g, text: "?" } : g,
      ),
    };
    expect(() => parseSingleMemberCandidates([broken])).toThrow(
      "候補者別得票数（1ページ）：架空県第1区の候補者の行の欄（得票数）が読めない",
    );
    const tight = {
      ...broken,
      glyphs: broken.glyphs.map((g) => (g.y === 578 && g.x < 200 ? { ...g, y: 587.5 } : g)),
    };
    let message = "";
    try {
      parseSingleMemberCandidates([tight]);
    } catch (e) {
      message = String(e);
    }
    for (const s of ["みほん", "見本", "50", "団体職員"]) expect(message).not.toContain(s);
  });

  it("回ごとの表の違い：「当」の行の「落合」さん、性別の欄、党派名の折り返し", () => {
    const page: PdfPage = {
      width: 1066,
      height: 754,
      glyphs: [
        ...header(0),
        ...put("性別", 180, 685),
        ...header(483),
        ...put("性別", 663, 685),
        ...footnote,
        ...districtHead("架空県　第1区", 0, 655),
        ...candidate(
          {
            mark: "当",
            name: "落　合　　一　郎",
            age: "45",
            party: "Ａ党",
            status: "前",
            job: "会社員",
            votes: "98,765",
          },
          0,
          630,
        ),
        ...put("男", 183, 630),
        ...candidate(
          {
            mark: "落",
            name: "見　本　　花　子",
            age: "50",
            party: "（Ｃの",
            status: "新",
            job: "団体職員",
            votes: "1,234",
          },
          0,
          590,
        ),
        ...put("女", 183, 590),
        // 党派名の続きは、下の行（本名の行）
        ...put("会）", 215, 578),
      ],
    };
    const rows = parseSingleMemberCandidates([page]);
    expect(rows.map((r) => [r.name, r.party])).toEqual([
      ["落合 一郎", "Ａ党"],
      ["見本 花子", "（Ｃの会）"],
    ]);
  });

  it("名前の欄に空白の文字がなければ、字の位置のあきを空白として読む（第47回）", () => {
    // かなは詰めて、漢字は字1つ分あけて、姓と名の間は字2つ分あける
    const at = (s: string, x: number) =>
      [...s].map((t, i) => ({ text: t, x: x + i * 8.5, y: 630, width: 8.5, size: 8.5 }));
    const page = {
      ...singlePage,
      glyphs: [
        ...singlePage.glyphs.filter((g) => !(g.y === 630 && g.x >= 68 && g.x < 190)),
        ...at("かくう", 68.5),
        { text: "一", x: 68.5 + 8.5 * 5, y: 630, width: 8.5, size: 8.5 },
        { text: "郎", x: 68.5 + 8.5 * 7, y: 630, width: 8.5, size: 8.5 },
      ],
    };
    expect(parseSingleMemberCandidates([page])[0]?.name).toBe("かくう 一郎");
  });

  it("名前が文字になっていない行は止め、字形を見て登録した書き起こしがあれば使う", () => {
    const noName = {
      ...singlePage,
      glyphs: singlePage.glyphs.filter((g) => !(g.y === 585 && g.x >= 483 + 68 && g.x < 483 + 190)),
    };
    expect(() => parseSingleMemberCandidates([noName])).toThrow(
      "架空県第2区の、得票数 77777 の候補者の名前が文字になっていない",
    );
    const fixes = noFixes();
    const key = nameFixKey(1, "架空県第2区", 77777);
    const rows = parseSingleMemberCandidates([noName], {
      ...fixes,
      names: new Map([[key, { name: "見本 三郎", reading: "みほんさぶろう" }]]),
    });
    expect(rows.at(-1)).toMatchObject({ name: "見本 三郎", transcribed: true });
    expect(fixes.used.names.has(key)).toBe(true);
    // 文字で読める名前に書き起こしが登録されていたら止める
    expect(() =>
      parseSingleMemberCandidates([singlePage], {
        ...noFixes(),
        names: new Map([[key, { name: "見本 三郎", reading: null }]]),
      }),
    ).toThrow("書き起こしが登録されている");
  });

  it("名前の字の間の空白をつめ、姓と名の間は空白1つにする", () => {
    expect(candidateName("架　空　　一　郎")).toBe("架空 一郎");
    expect(candidateName("かくう　　いちろう")).toBe("かくう いちろう");
  });
});

/** 党派別当選人数（比例代表）：1ページに1ブロック、横に党派が並ぶ */
const prGroup = (x0: number, party: string, seats: number, rows: string[][], label = "党派名") => [
  ...put(`${label}${party}`, x0, 514, 6.6),
  ...put(`当選人数${seats}人`, x0, 488, 6.6),
  ...put("名簿", x0, 472, 6.6),
  ...put("氏名", x0 + 56, 472, 6.6),
  ...put("順位", x0 + 111, 472, 6.6),
  ...put("小選挙区", x0 + 126, 472, 6.6),
  ...put("惜敗率", x0 + 152, 472, 6.6),
  ...rows.flatMap(([rank, name, order, single], i) => {
    const y = 464 - i * 8.2;
    return [
      ...put(rank ?? "", x0 + 4.5, y, 6.6),
      ...put(name ?? "", x0 + 14.7, y, 6.6),
      ...put(order ?? "", x0 + 119.4, y, 6.6),
      ...put(single ?? "", x0 + 134, y, 6.6),
    ];
  }),
];
const prPage: PdfPage = {
  width: 842,
  height: 595,
  glyphs: [
    ...put("比例代表党派別当選人数", 372, 549),
    ...put("架空選挙区", 46, 531, 6.6),
    ...prGroup(45.8, "Ａ党", 2, [
      ["1", "架　空　　一　郎", "", "当"],
      ["1", "みほん　　花　子", "1", "落"],
      ["2", "見　本　　四　郎", "2", ""],
      ["3", "仮　置　　五　郎", "", ""],
    ]),
    ...prGroup(233.7, "Ｂ党", 1, [["1", "例　題　　六　郎", "1", ""]]),
    // 空の列（党派名がない）
    ...put("名簿", 421.6, 472, 6.6),
    ...put("※ 衆議院名簿登載者のうち…", 42, 10, 6.6),
  ],
};

describe("党派別当選人数（比例代表）", () => {
  it("当選の順位が書かれた人だけを当選人として読み、小選挙区で落選していれば比例復活とする", () => {
    const r = parsePrWinners([prPage]);
    expect(r.winners).toEqual([
      {
        block: "架空",
        party: "Ａ党",
        name: "みほん 花子",
        order: 1,
        lostSingle: true,
        transcribed: false,
        locator: "1ページ",
      },
      {
        block: "架空",
        party: "Ａ党",
        name: "見本 四郎",
        order: 2,
        lostSingle: false,
        transcribed: false,
        locator: "1ページ",
      },
      {
        block: "架空",
        party: "Ｂ党",
        name: "例題 六郎",
        order: 1,
        lostSingle: false,
        transcribed: false,
        locator: "1ページ",
      },
    ]);
    expect(r.seats).toEqual([
      { block: "架空", party: "Ａ党", seats: 2 },
      { block: "架空", party: "Ｂ党", seats: 1 },
    ]);
  });

  it("党派の見出しが「政党等名」（第45〜50回）でも読む", () => {
    const old: PdfPage = {
      ...prPage,
      glyphs: [
        ...put("架空選挙区", 46, 531, 6.6),
        ...prGroup(45.8, "Ａ党", 1, [["1", "見　本　　四　郎", "1", ""]], "政党等名"),
      ],
    };
    expect(parsePrWinners([old]).winners.map((w) => [w.party, w.name])).toEqual([
      ["Ａ党", "見本 四郎"],
    ]);
  });

  it("当選人の名前に読めない字があれば止める", () => {
    const broken = {
      ...prPage,
      glyphs: prPage.glyphs.map((g) => (g.text === "四" ? { ...g, text: UNREADABLE } : g)),
    };
    expect(() => parsePrWinners([broken])).toThrow("U+FFFD");
  });

  it("行が読めないときの文言は、名簿の順位で示し、名前を入れない", () => {
    const broken = {
      ...prPage,
      glyphs: prPage.glyphs.map((g) =>
        g.text === "2" && Math.abs(g.x - (45.8 + 119.4)) < 1 ? { ...g, text: "？" } : g,
      ),
    };
    let message = "";
    try {
      parsePrWinners([broken]);
    } catch (e) {
      message = String(e);
    }
    expect(message).toContain("架空・Ａ党の名簿2位の行の欄（当選順位）が読めない");
    expect(message).not.toContain("見本");
  });
});

// ---------------------------------------------------------------- 議員との突き合わせ

const person = (id: string, name: string, kana: string): Person =>
  ({
    id,
    name: { value: name, sourceId: "src-a" },
    nameKana: { value: kana, sourceId: "src-a" },
  }) as Person;

describe("届出の名前と議員の突き合わせ", () => {
  it("漢字の部分は氏名に、かなの部分はふりがなに含まれるか。読みが分かればふりがなと比べる", () => {
    const p = person("m1", "架空 一郎", "かくう いちろう");
    expect(nameMatches({ name: "架空 一郎" }, p)).toBe(true);
    expect(nameMatches({ name: "かくう 一郎" }, p)).toBe(true);
    expect(nameMatches({ name: "架空 いちろう" }, p)).toBe(true);
    expect(nameMatches({ name: "見本 一郎" }, p)).toBe(false);
    expect(nameMatches({ name: "架空 じろう" }, p)).toBe(false);
    expect(nameMatches({ name: "架空 壱郎", reading: "かくういちろう" }, p)).toBe(true);
  });

  it("姓・名ごとに比べ、短い名前が長い氏名の一部にだけ合うものは合うとしない", () => {
    const p = person("m1", "架空 健二", "かくう けんじ");
    expect(nameMatches({ name: "架空 健" }, p)).toBe(false);
    expect(nameMatches({ name: "かくう 健" }, p)).toBe(false);
    expect(nameMatches({ name: "架空 けん" }, p)).toBe(false);
    expect(nameMatches({ name: "空 健二" }, p)).toBe(false);
    expect(nameMatches({ name: "架空 健二" }, p)).toBe(true);
    expect(nameMatches({ name: "かくう 健二" }, p)).toBe(true);
    // 氏名が姓と名に分かれていないときは、名前全体で、先頭から末尾まで合うかを見る
    const q = person("m2", "かくう健二", "かくう けんじ");
    expect(nameMatches({ name: "かくう 健二" }, q)).toBe(true);
    expect(nameMatches({ name: "かくう 健" }, q)).toBe(false);
    expect(nameMatches({ name: "架空 けんじ" }, person("m3", "架空けんじ", "かくう けんじ"))).toBe(
      true,
    );
    // 最後の部分は末尾で比べる（同じ字が前にもあっても合う）
    const r = person("m4", "架空 美奈美", "かくう みなみ");
    expect(nameMatches({ name: "架空 みな美" }, r)).toBe(true);
    expect(nameMatches({ name: "架空 み奈美" }, r)).toBe(true);
    expect(nameMatches({ name: "架空 みな奈" }, r)).toBe(false);
  });

  it("字体の違い（﨑と崎など）は同じとみる。漢字の名前の中の「ッ」は、かなとみない", () => {
    expect(nameMatches({ name: "架﨑 一郎" }, person("m1", "架崎 一郎", "かさき いちろう"))).toBe(
      true,
    );
    expect(
      nameMatches({ name: "見ッ本 はなこ" }, person("m2", "見ッ本 花子", "みつもと はなこ")),
    ).toBe(true);
    // 互換漢字（U+FA1B の「福」など）は、正規化してから比べる
    const compat = String.fromCodePoint(0xfa1b);
    expect(
      nameMatches({ name: `架空 ${compat}一` }, person("m3", "架空 福一", "かくう ふくいち")),
    ).toBe(true);
  });

  it("党派別の表では、括弧書きの党派は無所属・諸派にまとめられている", () => {
    expect(partyInSummary("Ａ党")).toBe("Ａ党");
    expect(partyInSummary("（無所属）")).toBe("無所属");
    expect(partyInSummary("（架空の会）")).toBe("諸派");
  });
});

describe("候補者ごとの結果を作る", () => {
  const district = (
    id: string,
    name: string,
    kind: District["kind"],
    parentId: string | null,
    seats: number,
  ) =>
    ({
      id,
      chamberId: "kokkai-shugiin",
      kind,
      name,
      parentId,
      seats: { value: seats, sourceId: "src-a" },
    }) as District;
  const districts = [
    district("d1", "架空県第1区", "single-member", "blk", 1),
    district("d2", "架空県第2区", "single-member", "blk", 1),
    district("blk", "架空ブロック", "pr-block", null, 2),
  ];
  const people = [
    person("m1", "架空 一郎", "かくう いちろう"),
    person("m2", "見本 花子", "みほん はなこ"),
    person("m3", "見本 四郎", "みほん しろう"),
  ];
  const ms = (personId: string, districtId: string, via: "district" | "pr"): Membership =>
    ({
      id: `ms-${personId}`,
      personId,
      chamberId: "kokkai-shugiin",
      electionId: "e1",
      from: "2026-02-08",
      to: null,
      districtId: { value: districtId, sourceId: "src-list" },
      electedVia: { value: via, sourceId: "src-profile" },
    }) as Membership;
  const memberships = [ms("m1", "d1", "district"), ms("m2", "blk", "pr"), ms("m3", "blk", "pr")];
  const row = (o: Partial<Parameters<typeof buildCandidateResults>[0]["single"][number]>) => ({
    prefName: "架空県",
    number: 1,
    name: "",
    reading: null,
    party: "Ａ党",
    status: "new" as const,
    votes: 0,
    elected: false,
    dualCandidacy: false,
    transcribed: false,
    locator: "1ページ",
    ...o,
  });
  const single = [
    row({ name: "架空 一郎", reading: "かくういちろう", votes: 1000, elected: true }),
    row({
      name: "みほん 花子",
      reading: "みほんはなこ",
      votes: 800,
      dualCandidacy: true,
      transcribed: false,
      locator: "2ページ",
    }),
    row({ number: 2, name: "例題 六郎", party: "Ｂ党", votes: 900, elected: true }),
  ];
  const pr = {
    winners: [
      {
        block: "架空",
        party: "Ａ党",
        name: "みほん 花子",
        order: 1,
        lostSingle: true,
        transcribed: false,
        locator: "3ページ",
      },
      {
        block: "架空",
        party: "Ａ党",
        name: "見本 四郎",
        order: 2,
        lostSingle: false,
        transcribed: false,
        locator: "3ページ",
      },
    ],
    seats: [{ block: "架空", party: "Ａ党", seats: 2 }],
  };
  const party = (name: string, kind: "single-member" | "pr-block", votes: number, seats: number) =>
    ({
      electionId: "e1",
      party: name,
      kind,
      votes: { value: votes, sourceId: "src-a" },
      elected: { value: { total: { total: seats } }, sourceId: "src-a" },
    }) as ElectionPartyResult;
  const input = {
    electionId: "e1",
    single,
    pr,
    sourceIds: { single: "src-single", pr: "src-pr" },
    districts,
    partyResults: [
      party("Ａ党", "single-member", 1800, 1),
      party("Ｂ党", "single-member", 900, 1),
      party("Ａ党", "pr-block", 0, 2),
    ],
    people,
    memberships,
  };

  it("当選人を議員とひも付け、比例代表の議員の当選の区分を比例・比例復活に書き直す", () => {
    const r = buildCandidateResults(input);
    expect(r.problems).toEqual([]);
    expect(r.candidateResults.map((x) => [x.districtId, x.name, x.elected, x.personId])).toEqual([
      ["d1", "架空 一郎", true, "m1"],
      ["d1", "みほん 花子", false, "m2"],
      ["d2", "例題 六郎", true, null],
      ["blk", "みほん 花子", true, "m2"],
      ["blk", "見本 四郎", true, "m3"],
    ]);
    expect(r.candidateResults[3]).toMatchObject({
      kind: "pr-block",
      votes: null,
      status: null,
      dualCandidacy: true,
      lostInDistrictId: "d1",
      sourceId: "src-pr",
      locator: "3ページ",
    });
    // 比例復活の対応（小選挙区の落選者に印、比例代表の当選人に落選した区）
    expect(r.candidateResults.filter((x) => x.prWinner).map((x) => x.name)).toEqual([
      "みほん 花子",
    ]);
    expect(r.candidateResults[4]?.lostInDistrictId).toBeUndefined();
    expect(r.memberships.map((m) => [m.personId, m.electedVia])).toEqual([
      ["m1", { value: "district", sourceId: "src-profile" }],
      ["m2", { value: "pr-revival", sourceId: "src-pr", locator: "3ページ" }],
      ["m3", { value: "pr", sourceId: "src-pr", locator: "3ページ" }],
    ]);
    // 第2区にはいまの議員がいない（ひも付けない）
    expect(r.warnings).toEqual([expect.stringContaining("架空県第2区：いまの議員がいない")]);
  });

  it("当選したあとに在職が終わった人も、この選挙の結果には結んだままにする（決定事項35）", () => {
    const left = buildCandidateResults({
      ...input,
      memberships: memberships.map((m) => ({ ...m, to: "2026-12-15" })),
    });
    expect(left.problems).toEqual([]);
    expect(left.candidateResults.map((x) => x.personId)).toEqual(["m1", "m2", null, "m2", "m3"]);
    expect(left.warnings).toEqual([expect.stringContaining("架空県第2区：いまの議員がいない")]);
    // 補欠選挙で当選した後任は、総選挙の当選人とは結ばない
    const successor = { ...ms("m9", "d1", "district"), electionId: null } as Membership;
    const replaced = buildCandidateResults({
      ...input,
      people: [...people, person("m9", "後任 九郎", "こうにん くろう")],
      memberships: [
        ...memberships.map((m) => (m.personId === "m1" ? { ...m, to: "2026-12-15" } : m)),
        successor,
      ],
    });
    expect(replaced.problems).toEqual([]);
    expect(replaced.candidateResults[0]?.personId).toBe("m1");
  });

  it("党派別の表と得票数・当選人数が合わない、当選人と議員の名前が合わないときは止める", () => {
    const r = buildCandidateResults({
      ...input,
      partyResults: [
        party("Ａ党", "single-member", 1801, 1),
        party("Ｂ党", "single-member", 900, 1),
        party("Ａ党", "pr-block", 0, 3),
      ],
      people: [person("m1", "架空 二郎", "かくう じろう"), ...people.slice(1)],
    });
    expect(r.problems).toEqual([
      "小選挙区の得票数：Ａ党 の候補者の合計 1800 が党派別の表の 1801 と違う",
      "比例代表の当選人：Ａ党 が 2人で、党派別の表の 3人と違う",
      "架空県第1区：当選人「架空 一郎」と、この区の議員「架空 二郎」の名前が合わない",
    ]);
  });
});
