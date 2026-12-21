import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Chamber,
  type Election,
  type Membership,
  type Person,
  type Source,
} from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  buildDissolutionOrKeepPrevious,
  currentDissolution,
  explainUnavailable,
  lastGeneralElection,
  MAX_DISSOLVED_DAYS,
  overdueMessage,
  SESSIONS_SOURCE_ID,
} from "../src/build/dissolution.ts";
import type { Kept } from "../src/build/keep-previous.ts";
import { SHUGIIN_HOST_INTERVAL } from "../src/build/shugiin-members.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import { buildFormerMembers, endAtDissolution } from "../src/normalize/former-members.ts";
import { parseDissolutions, SESSIONS_URL } from "../src/sources/shugiin.ts";

// 衆議院の解散（決定事項47）。国会の回次・日付は、表の作りを確かめるための架空のもの

/** Shift_JIS で書く（衆議院のページの文字コード） */
const sjisTable = (() => {
  const out = new Map<string, number[]>();
  const dec = new TextDecoder("shift_jis");
  for (let lead = 0x81; lead <= 0xfc; lead++) {
    if (lead > 0x9f && lead < 0xe0) continue;
    for (let trail = 0x40; trail <= 0xfc; trail++) {
      const c = dec.decode(new Uint8Array([lead, trail]));
      if ([...c].length === 1 && c !== "\ufffd" && !out.has(c)) out.set(c, [lead, trail]);
    }
  }
  return out;
})();
const sjis = (s: string) =>
  new Uint8Array([...s].flatMap((c) => sjisTable.get(c) ?? [c.codePointAt(0) as number]));

interface Row {
  session: string;
  convened: string;
  end: string;
}
const HEAD = `<tr>
  <th scope="col" width="20%">国会回次</th>
  <th scope="col" width="22%">召集日</th>
  <th scope="col" width="28%">会期終了日</th>
  <th class="right" scope="col" width="10%">会期</th>
 </tr>`;
const page = (rows: Row[], head = HEAD) =>
  `<html><body><h1>国会会期一覧</h1><table>\n<caption>会期の一覧</caption>\n${head}\n${rows
    .map(
      (r) =>
        `<TR VALIGN=top>\n  <td>${r.session}</td>\n  <td>${r.convened}</td>\n  <td>${r.end}</td>\n  <td class="right">1日</td>\n </TR>`,
    )
    .join("\n")}\n</table></body></html>`;

/** 第 top 回から第1回まで。解散した回は dissolved に（回次 → 会期終了日の欄） */
const sessions = (top: number, dissolved: Record<number, string> = {}): Row[] =>
  Array.from({ length: top }, (_, i) => {
    const n = top - i;
    return {
      // 本物のページには、回次とかっこのあいだの空白・桁をそろえる空白がある
      session: `第${n}回${n % 7 === 0 ? " " : ""}（${n % 3 === 0 ? "常会" : n % 3 === 1 ? "臨時会" : "特別会"}）`,
      convened: n >= 220 ? "令和8年1月23日" : n > 200 ? "令和3年1月18日" : "昭和22年 5月20日",
      end: dissolved[n] ?? (n === top ? "<!--令和8年  月  日-->" : "昭和22年12月9日"),
    };
  });

const ROWS = sessions(222, {
  220: "（令和8年1月23日　解散）",
  205: "（令和3年10月14日　解散）",
  120: " （平成 8年 9月27日　解散） ",
});

describe("国会会期一覧から、解散の日を読む", () => {
  it("会期終了日の欄の「（…解散）」を、新しい順に読む。桁をそろえる空白・会期中の欄のコメントがあってもよい", () => {
    const html = page(ROWS).replace(/<!--[\s\S]*?-->/g, "");
    expect(parseDissolutions(html)).toEqual([
      { session: 220, date: "2026-01-23" },
      { session: 205, date: "2021-10-14" },
      { session: 120, date: "1996-09-27" },
    ]);
  });

  it("表の見出しが違う・第1回までそろっていない・回次が飛んでいる・日付が読めないときは止める", () => {
    expect(() => parseDissolutions(page(ROWS, HEAD.replace("召集日", "開会日")))).toThrow(/見出し/);
    expect(() => parseDissolutions(page(ROWS.slice(0, 150)))).toThrow(
      /第1回までそろっていません（いちばん古い行が第73回）/,
    );
    expect(() => parseDissolutions(page(sessions(150)))).toThrow(/会期が 150 回分しかありません/);
    const badEnd = ROWS.map((r, i) => (i === 5 ? { ...r, end: "昭和22年12月" } : r));
    expect(() => parseDissolutions(page(badEnd))).toThrow(/和暦の日付を読めません/);
    const two = page(ROWS).replace(
      "</table>",
      "</table><table><caption>会期の一覧</caption></table>",
    );
    expect(() => parseDissolutions(two)).toThrow(/表が 2 個/);
    expect(() =>
      parseDissolutions(page(ROWS.filter((r) => !r.session.startsWith("第100回")))),
    ).toThrow(/第101回の次が第99回/);
    const broken = ROWS.map((r, i) => (i === 2 ? { ...r, end: "（令和8年1月　解散）" } : r));
    expect(() => parseDissolutions(page(broken))).toThrow(/和暦の日付を読めません/);
    const early = ROWS.map((r, i) => (i === 2 ? { ...r, end: "（令和7年1月23日　解散）" } : r));
    expect(() => parseDissolutions(page(early))).toThrow(/召集日 2026-01-23 より前/);
    expect(() => parseDissolutions(page(ROWS).replace("会期の一覧", "会期"))).toThrow(/表が 0 個/);
  });
});

const election = (
  id: string,
  chamberId: string,
  date: string,
  kind: Election["kind"],
): Election => ({
  id,
  chamberId,
  slug: id.split("-").at(-1) as string,
  name: id,
  date,
  kind,
  sourceId: "src-soumu",
});
const ELECTIONS = [
  election("election-shugiin-51", "kokkai-shugiin", "2026-02-08", "general"),
  election("election-shugiin-50", "kokkai-shugiin", "2024-10-27", "general"),
  election("election-sangiin-27", "kokkai-sangiin", "2027-07-20", "regular"),
];

describe("解散しているか", () => {
  it("いちばん新しい解散が、データにあるいちばん新しい衆議院の総選挙より後のときだけ", () => {
    expect(lastGeneralElection(ELECTIONS)).toBe("2026-02-08");
    const before = [{ session: 220, date: "2026-01-23" }];
    expect(currentDissolution(before, "2026-02-08")).toBeNull();
    const after = [{ session: 225, date: "2027-11-01" }, ...before];
    expect(currentDissolution(after, "2026-02-08")).toEqual({ session: 225, date: "2027-11-01" });
    // 総選挙のデータがなければ決めない
    expect(currentDissolution(after, null)).toBeNull();
    expect(currentDissolution([], "2026-02-08")).toBeNull();
  });
});

const root = () => mkdtempSync(join(tmpdir(), "dissolution-"));
const fetcherOf = (reply: () => Response) => {
  const urls: string[] = [];
  const fetcher = new PoliteFetcher({
    hostIntervalsMs: SHUGIIN_HOST_INTERVAL,
    sleepImpl: async () => {},
    retries: 0,
    fetchImpl: (async (input: string | URL | Request) => {
      urls.push(String(input instanceof Request ? input.url : input));
      return reply();
    }) as typeof fetch,
  });
  return { fetcher, urls };
};
const DISSOLVED_ROWS = sessions(222, {
  222: "（令和8年12月20日　解散）",
  220: "（令和8年1月23日　解散）",
});

const CHAMBER: Chamber = Chamber.parse({
  id: "kokkai-shugiin",
  assemblyId: "kokkai",
  slug: "shugiin",
  name: "衆議院",
  shortName: "衆院",
  termYears: 4,
  seatCounts: [
    {
      value: {
        from: "2022-12-28",
        to: null,
        total: 465,
        breakdown: [
          { kind: "single-member", count: 289 },
          { kind: "pr-block", count: 176 },
        ],
      },
      sourceId: "src-egov-koshoku",
    },
  ],
  dissolution: {
    sourceId: SESSIONS_SOURCE_ID,
    locator: "第222回国会の会期終了日の欄",
    date: "2026-12-20",
  },
});
const KAIKI: Source = {
  id: SESSIONS_SOURCE_ID,
  url: SESSIONS_URL,
  title: "国会会期一覧",
  publisher: "衆議院",
  retrievedAt: "2026-12-20",
  raw: { path: "data/raw/x", sha256: "0".repeat(64) },
  licenseId: "shugiin",
};

describe("国会会期一覧の取得", () => {
  it("解散していれば、解散の日と出典を返す（使った部分のハッシュは、解散した会期と日だけ）", async () => {
    const { fetcher, urls } = fetcherOf(() => new Response(sjis(page(DISSOLVED_ROWS))));
    const d = await buildDissolutionOrKeepPrevious(
      fetcher,
      root(),
      { elections: ELECTIONS, today: "2026-12-21" },
      null,
    );
    expect(urls).toEqual([SESSIONS_URL]);
    expect(d.kept).toBeNull();
    expect(d.dissolution).toEqual({
      sourceId: SESSIONS_SOURCE_ID,
      locator: "第222回国会の会期終了日の欄",
      date: "2026-12-20",
    });
    expect(d.sources.map((s) => [s.id, s.url, s.title, s.licenseId])).toEqual([
      [SESSIONS_SOURCE_ID, SESSIONS_URL, "国会会期一覧", "shugiin"],
    ]);
    expect(Chamber.safeParse({ ...CHAMBER, dissolution: d.dissolution }).success).toBe(true);
    // 新しい会期が増えただけなら、中身は変わっていない（取得日を前回のままにする）
    const more = sessions(223, {
      222: "（令和8年12月20日　解散）",
      220: "（令和8年1月23日　解散）",
    });
    const again = await buildDissolutionOrKeepPrevious(
      fetcherOf(() => new Response(sjis(page(more)))).fetcher,
      root(),
      { elections: ELECTIONS, today: "2026-12-21" },
      null,
    );
    expect(again.dissolution).toEqual(d.dissolution);
    expect(again.sources[0]?.raw?.sha256).not.toBe(d.sources[0]?.raw?.sha256);
    expect(again.sources[0]?.raw?.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(again.sources[0]?.raw?.contentSha256).toBe(d.sources[0]?.raw?.contentSha256);
    // 解散の日が違えば、中身が変わったとする
    const other = sessions(222, {
      222: "（令和8年12月19日　解散）",
      220: "（令和8年1月23日　解散）",
    });
    const changed = await buildDissolutionOrKeepPrevious(
      fetcherOf(() => new Response(sjis(page(other)))).fetcher,
      root(),
      { elections: ELECTIONS, today: "2026-12-21" },
      null,
    );
    expect(changed.dissolution?.date).toBe("2026-12-19");
    expect(changed.sources[0]?.raw?.contentSha256).not.toBe(d.sources[0]?.raw?.contentSha256);
  });

  it("解散していなければ、出典も書かない", async () => {
    const { fetcher } = fetcherOf(() => new Response(sjis(page(ROWS))));
    const d = await buildDissolutionOrKeepPrevious(
      fetcher,
      root(),
      { elections: ELECTIONS, today: "2026-12-21" },
      null,
    );
    expect(d).toMatchObject({ dissolution: null, sources: [], kept: null });
  });

  it("読めない晩は、前回の記録のまま進み、失敗として知らせる。前回のデータがなければ止める", async () => {
    const { fetcher } = fetcherOf(() => new Response("x", { status: 500 }));
    // 前回の出典のうち、引き継ぐのは国会会期一覧だけ
    const prev = { chambers: [CHAMBER], sources: [{ ...KAIKI, id: "src-other" }, KAIKI] };
    const d = await buildDissolutionOrKeepPrevious(
      fetcher,
      root(),
      { elections: ELECTIONS, today: "2026-12-21" },
      prev,
    );
    expect(d.dissolution).toEqual(CHAMBER.dissolution);
    expect(d.sources).toEqual([KAIKI]);
    expect(d.kept?.expected).toBe(false);
    expect(d.kept?.message).toMatch(/^衆議院の国会会期一覧を読めなかったので、.*2026-12-20に解散/);
    // 前回のあとに総選挙の結果を載せていれば（議員を切り替えたあと）、解散は終わっている
    const after = [
      ...ELECTIONS,
      election("election-shugiin-52", "kokkai-shugiin", "2027-01-24", "general"),
    ];
    const d2 = await buildDissolutionOrKeepPrevious(
      fetcher,
      root(),
      { elections: after, today: "2027-03-01" },
      prev,
    );
    expect(d2.dissolution).toBeNull();
    expect(d2.sources).toEqual([]);
    expect(d2.kept?.message).toMatch(/解散していない/);
    await expect(
      buildDissolutionOrKeepPrevious(fetcher, root(), { elections: ELECTIONS }, null),
    ).rejects.toThrow();
  });

  it("国会会期一覧の作りが変わったときも、前回の記録のまま進む", async () => {
    const { fetcher } = fetcherOf(() => new Response(sjis(page(ROWS.slice(0, 10)))));
    const d = await buildDissolutionOrKeepPrevious(
      fetcher,
      root(),
      { elections: ELECTIONS, today: "2026-12-21" },
      { chambers: [{ ...CHAMBER, dissolution: undefined }], sources: [] },
    );
    expect(d).toMatchObject({ dissolution: null, sources: [] });
    expect(d.kept?.details[0]).toMatch(/第1回までそろっていません/);
  });
});

const DISSOLUTION = {
  sourceId: SESSIONS_SOURCE_ID,
  locator: "第222回国会の会期終了日の欄",
  date: "2026-12-20",
};
const hiddenKept: Kept = {
  message: "衆議院のサイトが、議員一覧などをいまは見せていないので、前回のまま",
  expected: true,
  details: ["見せていない"],
};

describe("衆議院のサイトが見せていないのを、失敗にしないのは解散中だけ", () => {
  it("解散の日から70日までは知らせるだけ。解散が載っていない・70日を超えたら失敗", () => {
    expect(explainUnavailable(null, DISSOLUTION, "2026-12-21")).toBeNull();
    const failed = { ...hiddenKept, expected: false };
    expect(explainUnavailable(failed, null, "2026-12-21")).toBe(failed);

    const within = explainUnavailable(hiddenKept, DISSOLUTION, "2027-02-28");
    expect(within?.expected).toBe(true);
    expect(within?.message).toBe(`衆議院は 2026-12-20 に解散している。${hiddenKept.message}`);

    const late = explainUnavailable(hiddenKept, DISSOLUTION, "2027-03-01");
    expect(late?.expected).toBe(false);
    expect(late?.message).toMatch(/解散の日（2026-12-20）から70日を超えている/);

    const unknown = explainUnavailable(hiddenKept, null, "2026-12-21");
    expect(unknown?.expected).toBe(false);
    expect(unknown?.message).toMatch(
      /国会会期一覧に、いちばん新しい総選挙より後の解散が載っていない/,
    );
  });

  it("解散の日から70日を超えても解散中なら、議員一覧が読めても知らせる", () => {
    expect(MAX_DISSOLVED_DAYS).toBe(70);
    expect(overdueMessage(null, "2030-01-01")).toBeNull();
    expect(overdueMessage(DISSOLUTION, "2027-02-28")).toBeNull();
    expect(overdueMessage(DISSOLUTION, "2027-03-01")).toMatch(
      /^衆議院が 2026-12-20 に解散してから70日を超えた/,
    );
  });
});

// ---- 解散中に、衆議院から参議院へ移った人 ----

const LIST = "src-shugiin-giin-list-1";
const person = (id: string): Person => ({
  id,
  slug: `${id}-x`,
  name: { value: "架空 一郎", sourceId: LIST },
  nameKana: { value: "かくう いちろう", sourceId: LIST },
  birthDate: { value: "1960-01", sourceId: `src-shugiin-profile-${id}` },
  gender: { value: null, sourceId: LIST },
  career: [],
  hereditary: { value: null, sourceId: LIST },
  exBureaucrat: { value: null, sourceId: LIST },
  photo: null,
  selfReportedTags: [],
});
const membership = (personId: string): Membership => ({
  id: `ms-${personId}-shugiin`,
  personId,
  chamberId: "kokkai-shugiin",
  electionId: "election-shugiin-51",
  from: "2026-02-08",
  to: null,
  districtId: { value: "shugiin-01-1", sourceId: LIST },
  electedVia: { value: "district", sourceId: LIST },
  timesElected: { value: 1, sourceId: LIST },
  affiliations: [
    { value: { factionId: "shugiin-ko", from: "2026-02-08", to: "2026-11-30" }, sourceId: LIST },
    { value: { factionId: "shugiin-otsu", from: "2026-12-01", to: null }, sourceId: LIST },
  ],
});

describe("解散中に、参議院の議員一覧に載った、解散したときの衆議院議員", () => {
  const shugiin = {
    people: [person("m1"), person("m2")],
    memberships: [membership("m1"), membership("m2")],
    roles: [
      {
        id: "role-m2-speaker",
        personId: "m2",
        kind: "chamber" as const,
        orgId: "kokkai-shugiin",
        title: "議長",
        from: "2026-02-18",
        to: null,
        sourceId: LIST,
      },
    ],
    factions: [],
    sources: [LIST, "src-shugiin-profile-m1", "src-shugiin-profile-m2", "src-other"].map(
      (id): Source => ({ ...KAIKI, id }),
    ),
  };

  it("衆議院の在職を解散の日で終え（最後の会派の所属も）、衆議院のいまの議員と役職から除く", () => {
    const r = endAtDissolution(shugiin, new Set(["m2"]), DISSOLUTION);
    expect(r.shugiin.people.map((p) => p.id)).toEqual(["m1"]);
    expect(r.shugiin.memberships.map((m) => m.personId)).toEqual(["m1"]);
    expect(r.shugiin.roles).toEqual([]);
    // 移った人だけが使っていた出典は外す（ほかの人も使う一覧と、議員の記録が使っていない出典は残す）
    expect(r.shugiin.sources.map((s) => s.id)).toEqual([
      LIST,
      "src-shugiin-profile-m1",
      "src-other",
    ]);
    expect(r.ended).toHaveLength(1);
    const [m] = r.ended;
    expect(m?.to).toBe("2026-12-20");
    expect(m?.end).toEqual({
      sourceId: SESSIONS_SOURCE_ID,
      locator: "第222回国会の会期終了日の欄",
      note: "衆議院の解散の日",
    });
    expect(m?.affiliations.map((a) => a.value?.to)).toEqual(["2026-11-30", "2026-12-20"]);
  });

  it("元議員の手順では、終わった在職として残し、「議員一覧にいない」とは知らせない", () => {
    const r = endAtDissolution(shugiin, new Set(["m2"]), DISSOLUTION);
    const former = buildFormerMembers({
      prev: {
        people: shugiin.people,
        memberships: shugiin.memberships,
        sources: [],
      },
      // m2 は参議院の議員になった（同じ ID）
      currentPeople: [r.shugiin.people, [person("m2")]],
      departed: [],
      dissolved: r.ended,
      liveSources: [],
      registered: [],
    });
    expect(former.problems).toEqual([]);
    expect(former.notes).toEqual([]);
    expect(former.people).toEqual([]);
    expect(former.memberships.map((m) => [m.id, m.to])).toEqual([["ms-m2-shugiin", "2026-12-20"]]);
  });

  it("移った人だけが使っていた一覧のページも、終えた在職では載っていたときの版にする（外す前の出典を渡す）", () => {
    const list9 = "src-shugiin-giin-list-9";
    const only = { ...membership("m2"), districtId: { value: "shugiin-01-1", sourceId: list9 } };
    const sh = {
      ...shugiin,
      memberships: [membership("m1"), only],
      sources: [...shugiin.sources, { ...KAIKI, id: list9 }],
    };
    const r = endAtDissolution(sh, new Set(["m2"]), DISSOLUTION);
    expect(r.shugiin.sources.map((s) => s.id)).not.toContain(list9);
    const former = buildFormerMembers({
      prev: { people: sh.people, memberships: sh.memberships, sources: sh.sources },
      currentPeople: [r.shugiin.people, [person("m2")]],
      departed: [],
      dissolved: r.ended,
      liveSources: sh.sources,
      registered: [],
    });
    const [m] = former.memberships;
    expect(m?.districtId.sourceId).toBe(`${list9}-20261220`);
    expect(m?.end?.sourceId).toBe(SESSIONS_SOURCE_ID);
    expect(former.sourcesFor([]).map((s) => s.id)).toContain(`${list9}-20261220`);
  });

  it("移った人がいなければ、何も変えない", () => {
    const r = endAtDissolution(shugiin, new Set(), DISSOLUTION);
    expect(r.shugiin).toEqual(shugiin);
    expect(r.ended).toEqual([]);
  });
});
