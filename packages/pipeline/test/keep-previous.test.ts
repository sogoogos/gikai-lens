import type { Committee, Faction, Membership, Person, Role, Source } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  buildCabinetRolesOrKeepPrevious,
  KANTEI_HOST_INTERVAL,
} from "../src/build/cabinet-roles.ts";
import { buildElections, withoutNewElections } from "../src/build/elections.ts";
import {
  keptReport,
  type PreviousData,
  planForKept,
  previousMembers,
  reasonText,
} from "../src/build/keep-previous.ts";
import { pausedPartyLists } from "../src/build/party-memberships.ts";
import { buildSangiinOrKeepPrevious, SANGIIN_HOST_INTERVAL } from "../src/build/sangiin.ts";
import { buildShugiinCommitteesOrKeepPrevious } from "../src/build/shugiin-committees.ts";
import {
  buildShugiinMembersOrKeepPrevious,
  profileDue,
  SHUGIIN_HOST_INTERVAL,
} from "../src/build/shugiin-members.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import {
  COMMITTEE_LIST_URL,
  FACTION_COUNTS_URL,
  memberListUrl,
  ShugiinUnavailableError,
  shugiinPage,
} from "../src/sources/shugiin.ts";
import { SOUMU } from "../src/sources/soumu-election.ts";
import { makeZip } from "./fixtures/zip.ts";
import { tempDir } from "./temp-dir.ts";

// 取り込みの一部がうまくいかない晩（決定事項47）。人・会派・政党の名前は架空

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

const NOTICE = "&nbsp;&nbsp;現在、こちらの情報はご覧いただくことができません。<br>";
const OLD_TABLE = "<table><caption>令和8年1月22日現在</caption><tr><td>架空党</td></tr></table>";
const HIDDEN = `<html><body><h1>議員一覧</h1><p>${NOTICE}</p><!-- ${OLD_TABLE} --></body></html>`;

describe("衆議院のサイトが、ページの中身を見せていないとき（解散中など）", () => {
  it("案内がコメントの外にあるときだけ、見せていないとみなす", () => {
    expect(() => shugiinPage(sjis(HIDDEN), "https://example.jp/a")).toThrow(
      ShugiinUnavailableError,
    );
    // ふだんのページにも、案内がコメントとして入っていることがある。コメントは除いて返す
    const usual = `<html><body><!--\n<p>${NOTICE}</p>\n-->${OLD_TABLE}</body></html>`;
    expect(shugiinPage(sjis(usual), "https://example.jp/a")).toBe(
      `<html><body>${OLD_TABLE}</body></html>`,
    );
  });

  it("コメントがいくつあっても、あいだにある案内を見落とさない", () => {
    const many = `<html><body><!-- ここから --><p>${NOTICE}</p><!-- ${OLD_TABLE} --></body></html>`;
    expect(() => shugiinPage(sjis(many), "https://example.jp/a")).toThrow(ShugiinUnavailableError);
  });

  it("案内の言い回しが変わっても、コメントに残った前の表は返さない", () => {
    const reworded = HIDDEN.replace("ご覧いただくことができません", "ご覧いただけません");
    expect(shugiinPage(sjis(reworded), "https://example.jp/a")).not.toContain("架空党");
  });

  it("解散で見られなくなると分かっているのは、議員一覧・会派別の議員数・委員名簿の一覧だけ", () => {
    const whole = (url: string) => new ShugiinUnavailableError(url).wholeSection;
    for (const url of [memberListUrl(1), memberListUrl(10), FACTION_COUNTS_URL, COMMITTEE_LIST_URL])
      expect(whole(url)).toBe(true);
    expect(whole(PROFILE)).toBe(false);
    expect(whole(COMMITTEE_LIST_URL.replace("list.htm", "iin_j0010.htm"))).toBe(false);
  });
});

const PROFILE = "https://www.shugiin.go.jp/internet/itdb_giinprof.nsf/html/profile/001.html";
const SHU = "kokkai-shugiin";
const SAN = "kokkai-sangiin";
const person = (id: string): Person =>
  ({
    id,
    slug: `${id}-kakuu`,
    name: { value: `架空 ${id}`, sourceId: `src-list-${id}` },
    nameKana: { value: "かくう", sourceId: `src-list-${id}` },
    birthDate: { value: null, sourceId: `src-list-${id}` },
    gender: { value: null, sourceId: `src-list-${id}` },
    hereditary: { value: { isHereditary: false, relatives: [] }, sourceId: "src-curated-old" },
    exBureaucrat: { value: null, sourceId: `src-list-${id}` },
    career: [],
    photo: null,
    selfReportedTags: [],
  }) as unknown as Person;
const membership = (personId: string, chamberId: string, to: string | null = null): Membership =>
  ({
    id: `ms-${personId}`,
    personId,
    chamberId,
    from: "2026-02-08",
    to,
    affiliations: [],
  }) as unknown as Membership;
const role = (id: string, personId: string, kind: Role["kind"], orgId: string | null): Role =>
  ({
    id,
    personId,
    kind,
    title: id,
    orgId,
    from: "2026-03-01",
    to: null,
    sourceId: `src-${id}`,
  }) as Role;
const source = (id: string): Source => ({ id, retrievedAt: "2026-12-01" }) as Source;

// 衆議院：m1・m2 はいまの議員、m3 は元議員。参議院：m4 はいまの議員
const PREV: PreviousData = {
  people: ["m1", "m2", "m3", "m4"].map(person),
  memberships: [
    membership("m1", SHU),
    membership("m2", SHU),
    membership("m3", SHU, "2026-10-01"),
    membership("m4", SAN),
  ],
  factions: [
    { id: "shugiin-ko", chamberId: SHU, sourceId: "src-shugiin-kaiha" },
    { id: "sangiin-ko", chamberId: SAN, sourceId: "src-sangiin-kaiha" },
  ] as Faction[],
  committees: [
    { id: "c-shu", chamberId: SHU },
    { id: "c-san", chamberId: SAN },
  ] as Committee[],
  roles: [
    role("gicho", "m1", "chamber", SHU),
    role("san-gicho", "m4", "chamber", SAN),
    role("iincho", "m2", "committee", "c-shu"),
    role("iin", "m1", "committee", "c-shu"),
    role("san-iincho", "m4", "committee", "c-san"),
    role("daijin", "m2", "cabinet", null),
    role("seimukan", "m4", "cabinet", null),
  ],
  sources: [
    "src-shugiin-kaiha",
    "src-shugiin-giin-list-1-20261001",
    "src-gicho",
    "src-shugiin-iin-list",
    "src-sangiin-kaiha",
    "src-sangiin-iin-index-1",
    "src-daijin",
    "src-seimukan",
  ].map(source),
};

const root = () => tempDir("keep-previous-");
const fetcherOf = (intervals: Record<string, number>, reply: (url: string) => Response) => {
  const urls: string[] = [];
  const fetcher = new PoliteFetcher({
    hostIntervalsMs: intervals,
    sleepImpl: async () => {},
    retries: 0,
    fetchImpl: (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      urls.push(url);
      return reply(url);
    }) as typeof fetch,
  });
  return { fetcher, urls };
};
const missing = () => new Response("x", { status: 404 });
const hidden = () => new Response(sjis(HIDDEN), { status: 200 });
/** 議員が1人も載っていない一覧 */
const LIST =
  "<html><body>令和8年2月16日現在<table><tr><TD>氏名</TD><td>ふりがな</td><td>会派</td><td>選挙区</td><td>当選回数</td></tr></table></body></html>";
const COUNTS = `<html><body><p>（　）内は女性議員で、内数です。</p><table><caption>令和8年2月16日現在</caption>
<tr><td>甲党</td><td>甲</td><td>1（0）</td></tr><tr><td colspan="2">計</td><td>1（0）</td></tr></table></body></html>`;
const shugiinCtx = {
  districts: [],
  elections: [],
  prev: { ...PREV, lastPersonNumber: 9 },
  today: "2026-12-21",
};

describe("衆議院の議員を取り込めない晩", () => {
  it("見せていないときは、最初のページで取得をやめ、衆議院だけ前回のまま進む（失敗にはしない）", async () => {
    const { fetcher, urls } = fetcherOf(SHUGIIN_HOST_INTERVAL, hidden);
    const shu = await buildShugiinMembersOrKeepPrevious(fetcher, root(), shugiinCtx, PREV);
    expect(urls).toEqual([memberListUrl(1)]);
    expect(shu.kept?.expected).toBe(true);
    expect(shu.kept?.message).toMatch(/いまは見せていない.*前回のデータのまま（衆議院議員 2人）/);
    expect(shu.people.map((p) => p.id)).toEqual(["m1", "m2"]);
    expect(shu.memberships.map((m) => m.personId)).toEqual(["m1", "m2"]);
    expect(shu.departed).toEqual([]);
    expect(shu.factions.map((f) => f.id)).toEqual(["shugiin-ko"]);
    expect(shu.roles.map((r) => r.id)).toEqual(["gicho"]);
    // 発番済みの番号は引き継ぐ（同じ晩に、参議院の新しい議員に付ける ID が重ならないように）
    expect(shu.lastPersonNumber).toBe(9);
    // 元議員だけが使う出典は、元議員の手順で引き継ぐので入れない
    expect(shu.sources.map((s) => s.id)).toEqual(["src-shugiin-kaiha"]);
    expect(shu.problems).toEqual([]);
  });

  it("会派別の議員数のページだけが見せていないときも、同じ", async () => {
    const { fetcher } = fetcherOf(SHUGIIN_HOST_INTERVAL, (url) =>
      url === FACTION_COUNTS_URL ? hidden() : new Response(sjis(LIST), { status: 200 }),
    );
    const shu = await buildShugiinMembersOrKeepPrevious(fetcher, root(), shugiinCtx, PREV);
    expect(shu.kept?.expected).toBe(true);
  });

  it("一覧は読めても確かめに通らなければ、前回のまま進み、人が直すまで続くものとして知らせる", async () => {
    // 選挙のあと、個別のページへのリンクがない一覧（議員を1人も読めない）
    const { fetcher, urls } = fetcherOf(
      SHUGIIN_HOST_INTERVAL,
      (url) => new Response(sjis(url === FACTION_COUNTS_URL ? COUNTS : LIST), { status: 200 }),
    );
    const shu = await buildShugiinMembersOrKeepPrevious(fetcher, root(), shugiinCtx, PREV);
    expect(urls).toHaveLength(11);
    expect(shu.kept?.expected).toBe(false);
    expect(shu.kept?.message).toContain("議員一覧の人数 0 と欠員 0 の合計が定数 1 と合わない");
    expect(shu.people.map((p) => p.id)).toEqual(["m1", "m2"]);
    // 前回のデータがなければ、問題をそのまま返す（書き出さずに止まる）
    const first = await buildShugiinMembersOrKeepPrevious(fetcher, root(), shugiinCtx, null);
    expect(first.kept).toBeNull();
    expect(first.problems.length).toBeGreaterThan(0);
  });

  it("議員1人のプロフィールだけが見せていないときは、解散では説明が付かないので、失敗として知らせる", async () => {
    const row = `<TR><TD><a href='${PROFILE}'>架空　一郎君</a></TD><TD>かくう　いちろう</TD><TD>甲</TD><TD>甲山1</TD><TD>1</TD></TR>`;
    const { fetcher } = fetcherOf(SHUGIIN_HOST_INTERVAL, (url) => {
      if (url === PROFILE) return hidden();
      const html =
        url === FACTION_COUNTS_URL
          ? COUNTS
          : url === memberListUrl(1)
            ? LIST.replace("</table>", `${row}</table>`)
            : LIST;
      return new Response(sjis(html), { status: 200 });
    });
    const shu = await buildShugiinMembersOrKeepPrevious(fetcher, root(), shugiinCtx, PREV);
    expect(shu.kept?.details).toEqual([expect.stringContaining(PROFILE)]);
    expect(shu.kept?.expected).toBe(false);
  });

  it("当選した回がない在職（総選挙のあと一覧だけで作ったもの）は、個別のページができた晩に、前のプロフィールを使い回さず読み直す", async () => {
    const row = `<TR><TD><a href='${PROFILE}'>架空　一郎君</a></TD><TD>かくう　いちろう</TD><TD>甲</TD><TD>青森1</TD><TD>1</TD></TR>`;
    const night = async (electedIn: object) => {
      const { fetcher, urls } = fetcherOf(SHUGIIN_HOST_INTERVAL, (url) => {
        if (url === PROFILE) return missing();
        const html = url === FACTION_COUNTS_URL ? COUNTS : LIST;
        const list = url === memberListUrl(1) ? LIST.replace("</table>", `${row}</table>`) : html;
        return new Response(sjis(list), { status: 200 });
      });
      // 週1回の取り直しの日に当たらない ID
      const id = ["m1", "m2", "m3"].find((x) => !profileDue(x, shugiinCtx.today)) ?? "";
      const p = {
        ...person(id),
        name: { value: "架空 一郎", sourceId: "x" },
        nameKana: { value: "かくう いちろう", sourceId: "x" },
      };
      const ms = {
        ...membership(id, SHU),
        electionId: "e51",
        districtId: { value: "shugiin-02-1", sourceId: "x" },
        timesElected: { value: 1, sourceId: "x" },
        electedVia: { value: "district", sourceId: "x" },
        affiliations: [{ value: { factionId: "shugiin-ko", from: "2026-02-08", to: null } }],
        ...electedIn,
      };
      const ctx = {
        ...shugiinCtx,
        districts: [{ id: "shugiin-02-1", kind: "single-member", prefCodes: ["02"], number: 1 }],
        elections: [{ id: "e51", chamberId: SHU, kind: "general", slug: "51", date: "2026-02-08" }],
        prev: {
          ...shugiinCtx.prev,
          people: [p],
          memberships: [ms],
          factions: [
            { id: "shugiin-ko", chamberId: SHU, name: "甲", shortName: "甲", validTo: null },
          ],
          roles: [],
          sources: [
            {
              ...source(`src-shugiin-profile-${id}`),
              url: PROFILE,
              raw: { path: "x", sha256: "0" },
            },
          ],
        },
      } as unknown as typeof shugiinCtx;
      await buildShugiinMembersOrKeepPrevious(fetcher, root(), ctx, PREV);
      return urls.includes(PROFILE);
    };
    expect(
      await night({ electedIn: { value: [{ term: 51, via: "general" }], sourceId: "x" } }),
    ).toBe(false);
    expect(await night({})).toBe(true);
  });

  it("取得の失敗などは、前回のまま進み、人が直すまで続くものとして知らせる", async () => {
    const { fetcher } = fetcherOf(SHUGIIN_HOST_INTERVAL, missing);
    const shu = await buildShugiinMembersOrKeepPrevious(fetcher, root(), shugiinCtx, PREV);
    expect(shu.kept?.expected).toBe(false);
    expect(shu.kept?.message).toMatch(/取り込めなかったので.*前回のデータのまま（衆議院議員 2人）/);
    expect(shu.people).toHaveLength(2);
  });

  it("前回のデータがない初回と、取得の間隔の設定の誤りは、これまでどおり止める", async () => {
    const { fetcher } = fetcherOf(SHUGIIN_HOST_INTERVAL, missing);
    await expect(
      buildShugiinMembersOrKeepPrevious(fetcher, root(), shugiinCtx, null),
    ).rejects.toThrow();
    const fast = fetcherOf({ "www.shugiin.go.jp": 1000 }, hidden);
    await expect(
      buildShugiinMembersOrKeepPrevious(fast.fetcher, root(), shugiinCtx, PREV),
    ).rejects.toThrow("間隔");
    expect(fast.urls).toEqual([]);
  });

  it("世襲の登録は、取り込めた晩と同じく「まだ登録していない」に戻す（あとで登録を反映する。取り下げた登録を残さない）", () => {
    const p = previousMembers(PREV, SHU, "src-shugiin-").people[0];
    expect(p?.hereditary).toEqual({
      value: null,
      sourceId: "src-list-m1",
      note: expect.stringContaining("まだ登録していない"),
    });
  });
});

describe("衆議院の委員会を取り込めない晩", () => {
  const ctx = { people: PREV.people, memberships: PREV.memberships, prevRoles: PREV.roles };

  it("議員が前回のままなら、取得せずに前回のまま進む", async () => {
    const { fetcher, urls } = fetcherOf(SHUGIIN_HOST_INTERVAL, missing);
    const iin = await buildShugiinCommitteesOrKeepPrevious(fetcher, root(), ctx, PREV, true);
    expect(urls).toEqual([]);
    expect(iin.kept).toBeNull();
    expect(iin.committees.map((c) => c.id)).toEqual(["c-shu"]);
    expect(iin.roles.map((r) => r.id)).toEqual(["iincho", "iin"]);
    expect(iin.sources.map((s) => s.id)).toEqual(["src-shugiin-iin-list"]);
  });

  it("名簿の人が議員一覧にいないなど、確かめに通らなければ、前回のまま進み、失敗として知らせる", async () => {
    const cell = (s: string) => `<TD>${s}</TD>`;
    const listHtml = `<H2>【常任委員会】</H2><UL><li><A HREF="iin_j0010.htm">内閣委員会</A></li></UL>`;
    const roster = `<div>令和8年11月2日現在</div><H4>内閣委員会　委員名簿</H4>
      <TABLE><TR><TH id="IIN.YAKUSHOKU">役職</TH></TR><TR>${["委員長", "居内　者君", "いない　もの", "甲"].map(cell).join("")}</TR></TABLE>
      <TABLE><TR><TD class="td_1_1">委員</TD><TD>1名</TD><TD>（0名）</TD></TR><TR><TD class="td_1_1">委員長</TD><TD>1名</TD><TD>（0名）</TD></TR></TABLE>`;
    const build = (rosterReply: () => Response) =>
      buildShugiinCommitteesOrKeepPrevious(
        fetcherOf(SHUGIIN_HOST_INTERVAL, (url) =>
          url === COMMITTEE_LIST_URL ? new Response(sjis(listHtml)) : rosterReply(),
        ).fetcher,
        root(),
        ctx,
        PREV,
        false,
      );
    const iin = await build(() => new Response(sjis(roster)));
    expect(iin.kept?.expected).toBe(false);
    expect(iin.kept?.details[0]).toContain("居内 者");
    expect(iin.roles.map((r) => r.id)).toEqual(["iincho", "iin"]);
    // 1つの委員会の名簿だけが見せていないのも、解散では説明が付かない
    const one = await build(hidden);
    expect(one.kept?.expected).toBe(false);
    expect(one.kept?.details[0]).toContain("iin_j0010.htm");
  });

  it("委員名簿だけが見せていないときは、今夜の一覧から外れた議員の役職を残さない", async () => {
    const { fetcher } = fetcherOf(SHUGIIN_HOST_INTERVAL, hidden);
    const memberships = [membership("m1", SHU), membership("m2", SHU, "2026-12-20")];
    const iin = await buildShugiinCommitteesOrKeepPrevious(
      fetcher,
      root(),
      { ...ctx, memberships },
      PREV,
      false,
    );
    expect(iin.kept?.expected).toBe(true);
    expect(iin.roles.map((r) => r.id)).toEqual(["iin"]);
  });
});

describe("総選挙のあとの議員に切り替えた晩の、衆議院の委員会（決定事項47）", () => {
  it("名簿を取り込めなければ、委員会だけを残し、解散したときの役職は載せない", async () => {
    const { fetcher } = fetcherOf(SHUGIIN_HOST_INTERVAL, hidden);
    const iin = await buildShugiinCommitteesOrKeepPrevious(
      fetcher,
      root(),
      { people: PREV.people, memberships: PREV.memberships, prevRoles: PREV.roles, newTerm: true },
      PREV,
      false,
    );
    expect(iin.committees.map((c) => c.id)).toEqual(["c-shu"]);
    expect(iin.roles).toEqual([]);
    // 委員会が使う出典だけを残す
    const used = new Set(iin.committees.map((c) => c.sourceId));
    expect(iin.sources.every((s) => used.has(s.id))).toBe(true);
    expect(iin.kept?.message).toContain("名簿を取り込めるまで載せない");
  });
});

describe("参議院・内閣・政党", () => {
  it("参議院を取り込めなければ、参議院だけ前回のまま進む", async () => {
    const { fetcher } = fetcherOf(SANGIIN_HOST_INTERVAL, missing);
    const ctx = {
      ...shugiinCtx,
      now: () => new Date("2026-12-20T18:20:00Z"),
    };
    const san = await buildSangiinOrKeepPrevious(fetcher, root(), ctx, PREV);
    expect(san.kept?.expected).toBe(false);
    expect(san.kept?.message).toMatch(/参議院.*前回のデータのまま（参議院議員 1人）/);
    expect(san.members.people.map((p) => p.id)).toEqual(["m4"]);
    expect(san.members.problems).toEqual([]);
    expect(san.committees.roles.map((r) => r.id)).toEqual(["san-iincho"]);
    await expect(buildSangiinOrKeepPrevious(fetcher, root(), ctx, null)).rejects.toThrow();
  });

  it("内閣の名簿を取り込めなければ、議員でなくなった人を除いて、前回の役職のまま進む", async () => {
    const { fetcher } = fetcherOf(KANTEI_HOST_INTERVAL, missing);
    const memberships = [membership("m2", SHU), membership("m4", SAN, "2026-12-20")];
    const cab = await buildCabinetRolesOrKeepPrevious(
      fetcher,
      root(),
      { people: PREV.people, memberships, prevRoles: PREV.roles },
      PREV,
    );
    expect(cab.kept?.message).toContain("内閣の役職を取り込めなかった");
    expect(cab.kept?.expected).toBe(false);
    expect(cab.roles.map((r) => r.id)).toEqual(["daijin"]);
    expect(cab.sources.map((s) => s.id)).toEqual(["src-daijin"]);
  });

  it("内閣の名簿に議員一覧にいない人がいても、前回の役職のまま進む", async () => {
    const roster = (title: string) =>
      `<html><head><title>${title} | 首相官邸</title></head><body>
      <a href="/jp/1/meibo/fukudaijin.html">架空内閣 副大臣名簿</a><a href="/jp/1/meibo/seimukan.html">架空内閣 大臣政務官名簿</a><a href="/jp/1/meibo/sourihosakan.html">架空内閣 内閣総理大臣補佐官名簿</a>
      <ul><li class="list-profile__item"><a class="list-profile__link" href="/x.html"><div class="list-profile__title">甲大臣</div><p class="list-profile__name"> 居内 者 <span class="list-profile__name--ruby">（いない もの）</span></p><p class="label label--default"> 衆議院 </p></a></li></ul></body></html>`;
    const { fetcher } = fetcherOf(KANTEI_HOST_INTERVAL, (url) =>
      /\/meibo\//.test(url)
        ? new Response(roster("架空内閣 名簿"))
        : new Response('<a href="/jp/1/meibo/index.html">閣僚等名簿</a>'),
    );
    const cab = await buildCabinetRolesOrKeepPrevious(
      fetcher,
      root(),
      { people: PREV.people, memberships: PREV.memberships, prevRoles: PREV.roles },
      PREV,
    );
    expect(cab.kept?.details[0]).toContain("居内 者");
    expect(cab.roles.map((r) => r.id)).toEqual(["daijin", "seimukan"]);
  });

  it("政党は、衆議院の議員が前回のままの晩は前回のまま。議員でなくなった代表者の党の役職は残さない", () => {
    const prev = {
      parties: [],
      partyMemberships: [],
      sources: [source("src-daihyo"), source("src-daihyo2"), source("src-other")],
      roles: [
        role("daihyo", "m1", "party", "party-a"),
        role("daihyo2", "m4", "party", "party-b"),
        role("gicho", "m1", "chamber", SHU),
      ],
    };
    const party = pausedPartyLists(prev, [
      membership("m1", SHU),
      membership("m4", SAN, "2026-12-20"),
    ]);
    expect(party.roles.map((r) => r.id)).toEqual(["daihyo"]);
    expect(party.sources.map((s) => s.id)).toEqual(["src-daihyo"]);
    expect(party.fallback).toBeNull();
  });

  it("理由が多ければ、先の5件と残りの数だけを書く", () => {
    expect(reasonText(["a", "b"])).toBe("a / b");
    expect(reasonText(["1", "2", "3", "4", "5"])).toBe("1 / 2 / 3 / 4 / 5");
    expect(reasonText(["1", "2", "3", "4", "5", "6", "7"])).toBe("1 / 2 / 3 / 4 / 5 / ほか2件");
  });
});

describe("前回のまま進む晩の、知らせ方とほかの手順", () => {
  const kept = (expected: boolean) => ({ message: "理由", expected, details: ["理由"] });
  it("起こると分かっていることは本文だけ、ほかは夜間の取り込みを失敗にもする", () => {
    expect(keptReport(null)).toEqual({ notes: [], fallbacks: [] });
    expect(keptReport(kept(true))).toEqual({ notes: ["理由"], fallbacks: [] });
    expect(keptReport(kept(false))).toEqual({ notes: ["理由"], fallbacks: ["理由"] });
  });
  it("新しい選挙の結果は、議員が前回のままの院だけ待つ。委員名簿と政党は、衆議院が前回のままのときだけ取得しない", () => {
    expect(planForKept({ shugiin: false, sangiin: false })).toEqual({
      holdElections: [],
      keepShugiinCommittees: false,
      pauseParties: false,
    });
    expect(planForKept({ shugiin: true, sangiin: false })).toEqual({
      holdElections: [SHU],
      keepShugiinCommittees: true,
      pauseParties: true,
    });
    expect(planForKept({ shugiin: false, sangiin: true })).toEqual({
      holdElections: [SAN],
      keepShugiinCommittees: false,
      pauseParties: false,
    });
  });
});

// ---- 選挙の結果 ----
type Cell = string | number | null;
/** 表を1枚だけ入れた最小限の xlsx */
const xlsx = (rows: Cell[][]) => {
  const cell = (v: Cell, col: number, row: number) => {
    const ref = `${String.fromCharCode(65 + col)}${row + 1}`;
    if (v === null) return "";
    return typeof v === "number"
      ? `<c r="${ref}"><v>${v}</v></c>`
      : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
  };
  const data = rows
    .map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(v, j, i)).join("")}</row>`)
    .join("");
  const book = makeZip([
    {
      name: "xl/workbook.xml",
      method: 8,
      text: `<workbook xmlns:r="r"><sheets><sheet name="表" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      method: 8,
      text: `<Relationships><Relationship Id="rId1" Type="ws" Target="worksheets/sheet1.xml"/></Relationships>`,
    },
    {
      name: "xl/worksheets/sheet1.xml",
      method: 8,
      text: `<worksheet><sheetData>${data}</sheetData></worksheet>`,
    },
  ]);
  return new Uint8Array(book);
};
const none = [null, null, null];
/** 選挙区・比例代表で、A党の新人が1人ずつ当選した表 */
const SEATS = xlsx([
  [null, null, "A党", null, null, "合計", null, null],
  ["区分", null, ...none, ...none],
  [null, null, "男", "女", "計", "男", "女", "計"],
  ...["選挙区", "比例代表"].flatMap((tier): Cell[][] => [
    [tier, "新", 1, null, 1, 1, null, 1],
    [null, "前", ...none, ...none],
    [null, "元", ...none, ...none],
    [null, "計", 1, null, 1, 1, null, 1],
  ]),
]);
const VOTES = xlsx([
  ["区分", "A党", "合計"],
  ["今回", 100, 100],
]);

const VOTES_MISMATCH = xlsx([
  ["区分", "A党", "合計"],
  ["今回", 100, 99],
]);

/** 候補者ごとの表（参議院の選挙区・比例代表）。A党の新人が1人ずつ当選 */
const CAND_HEAD = ["当落", "候補者氏名", "年齢", "党派", "新現元別", "職業", "得票数"];
const CANDIDATES = xlsx([
  ["（13）候補者別得票数（選挙区）"],
  [...CAND_HEAD, ...CAND_HEAD],
  [],
  ["北海道  (定数1名)"],
  [],
  ["当", "架　空　　一　郎", 50, "A党", "新", "農業", 100],
]);
const NATIONAL = xlsx([
  ["政党等の名称"],
  [null, null, null, "A党"],
  ["得票総数(a)+(b)"],
  ["当選人数", null, null, 1],
  [1, "当", "見　本　　花　子", null, null, 10],
]);

describe("選挙の結果", () => {
  const page = (body: string) =>
    new Response(`<html><head><meta charset="utf-8"></head><body>${body}</body></html>`);
  const sanPage = (n: number) => `${SOUMU.base}/senkyo/senkyo_s/data/sangiin${n}/index.html`;
  /** 参議院の第3回は読める。第4回は、行われたばかりで資料が読めない */
  const reply = (broken: (url: string) => boolean) => (url: string) => {
    // 壊れたファイル。ページなら、表へのリンクはあるが執行日がまだ書かれていない
    if (broken(url)) return page(`<a href="seats.xlsx">党派別男女別新前元別当選人数</a>`);
    if (url === SOUMU.index.shugiin)
      return page(`<a href="/senkyo/senkyo_s/data/shugiin2/index.html">第2回衆議院議員総選挙</a>`);
    if (url === SOUMU.index.sangiin)
      return page(
        [4, 3].map((n) => `<a href="${sanPage(n)}">第${n}回参議院議員通常選挙</a>`).join(""),
      );
    if (url.endsWith("/shugiin2/index.html")) return page("令和6年10月27日執行（表は PDF だけ）");
    const m = /sangiin(\d)\/(.+)$/.exec(url);
    if (m?.[2] === "index.html")
      return page(`令和${m[1]}年7月20日執行
        <a href="seats.xlsx">党派別男女別新前元別当選人数</a>
        <a href="pr.xlsx">党派別得票数（比例代表）</a>
        <a href="pref.xlsx">党派別得票数（選挙区）</a>
        <a href="candidates.xlsx">候補者別得票数（選挙区）</a>
        <a href="national.pdf">党派別名簿登載者別得票数、当選人数（比例代表）</a>
        <a href="national.xlsx">党派別名簿登載者別得票数、当選人数（比例代表）</a>`);
    const files: Record<string, typeof SEATS> = {
      "seats.xlsx": SEATS,
      "candidates.xlsx": CANDIDATES,
      "national.xlsx": NATIONAL,
    };
    return new Response(new Blob([files[m?.[2] ?? ""] ?? VOTES]));
  };
  const intervals = { "www.soumu.go.jp": 1000 };
  type Pick = (url: string) => boolean;
  const build = (
    broken: Pick,
    known: ReadonlySet<string> | null,
    /** 表へのリンクがまだないページ */
    pageOnly: Pick = () => false,
    /** 政党ごとの得票数が「合計」と合わない表 */
    mismatched: Pick = () => false,
  ) => {
    const usual = reply(broken);
    const answer = (url: string) =>
      pageOnly(url)
        ? page("令和8年7月20日執行（準備中）")
        : mismatched(url)
          ? new Response(new Blob([VOTES_MISMATCH]))
          : usual(url);
    return buildElections(fetcherOf(intervals, answer).fetcher, root(), new Map(), known);
  };

  it("党派別の当選人数と得票数を、回ごとに読む（表が表計算のファイルでない回は取り込まない）", async () => {
    const el = await build(() => false, null);
    expect(el.problems).toEqual([]);
    expect(el.elections.map((e) => e.id)).toEqual(["election-sangiin-4", "election-sangiin-3"]);
    expect(
      el.electionResults.map((r) => [
        r.electionId,
        r.kind,
        r.party,
        r.elected.value?.total.total,
        r.votes.value,
      ]),
    ).toEqual(
      ["election-sangiin-4", "election-sangiin-3"].flatMap((id) => [
        [id, "councillor-national-pr", "A党", 1, 100],
        [id, "councillor-prefectural", "A党", 1, 100],
      ]),
    );
    expect(el.skipped).toEqual([expect.stringContaining("第2回衆議院議員総選挙")]);
    expect(el.sources.map((s) => s.id)).toEqual(
      ["src-soumu-sangiin-4", "src-soumu-sangiin-3"].flatMap((id) => [
        id,
        `${id}-seats`,
        `${id}-votes-pr`,
        `${id}-votes-prefectural`,
        `${id}-candidates-prefectural`,
        `${id}-winners-pr`,
      ]),
    );
    // 参議院の候補者ごとの表（比例代表は、PDF もあるときは Excel を読む。決定事項72）
    expect(
      el.sangiinCandidates.map((c) => [
        c.electionId,
        c.prefectural.rows.map((r) => r.name),
        c.national.winners.map((w) => w.name),
      ]),
    ).toEqual([
      ["election-sangiin-4", ["架空 一郎"], ["見本 花子"]],
      ["election-sangiin-3", ["架空 一郎"], ["見本 花子"]],
    ]);
  });

  it("投票率の表がない・読めない回は、党派別の結果を載せたまま、理由を返す", async () => {
    const el = await build(() => false, null);
    expect(el.turnout).toEqual([]);
    expect(el.turnoutMissing).toEqual([
      expect.stringMatching(/^第4回参議院議員通常選挙：.*見つからない/),
      expect.stringMatching(/^第3回参議院議員通常選挙：/),
    ]);
  });

  it("前回のデータにない回も、読めれば取り込む", async () => {
    const el = await build(() => false, new Set(["election-sangiin-3"]));
    expect(el.elections.map((e) => e.id)).toEqual(["election-sangiin-4", "election-sangiin-3"]);
    expect(el.deferred).toEqual([]);
  });

  it("前からある回より新しい回に表がまだなければ、知らせて待つ。古い回は知らせない", async () => {
    const sangiinOnly = (xs: string[]) => xs.filter((x) => x.includes("参議院"));
    const pageOnly = (url: string) => url.includes("sangiin4/index");
    const el = await build(() => false, new Set(["election-sangiin-3"]), pageOnly);
    expect(el.elections.map((e) => e.id)).toEqual(["election-sangiin-3"]);
    expect(sangiinOnly(el.waiting)).toEqual([expect.stringContaining("第4回")]);
    const older = await build(
      () => false,
      new Set(["election-sangiin-4"]),
      (url) => url.includes("sangiin3/index"),
    );
    expect(sangiinOnly(older.waiting)).toEqual([]);
    expect(older.skipped).toHaveLength(2);
  });

  it("前からある回の数が合わなくなったら、見送らずに問題として返す（書き出さずに止まる）", async () => {
    const known = new Set(["election-sangiin-3", "election-sangiin-4"]);
    const el = await build(
      () => false,
      known,
      () => false,
      (url) => url.includes("sangiin3/pr.xlsx"),
    );
    expect(el.problems).toEqual([
      expect.stringMatching(/^第3回参議院議員通常選挙：.*得票数の合計/),
    ]);
    expect(el.deferred).toEqual([]);
  });

  it("前回のデータにない回が読めなければ、その回だけ載せずに進む", async () => {
    const el = await build(
      (url) => url.includes("sangiin4/seats"),
      new Set(["election-sangiin-3"]),
    );
    expect(el.problems).toEqual([]);
    expect(el.deferred).toEqual([expect.stringMatching(/^第4回参議院議員通常選挙：/)]);
    expect(el.elections.map((e) => e.id)).toEqual(["election-sangiin-3"]);
    expect(el.sources.some((s) => s.id.startsWith("src-soumu-sangiin-4"))).toBe(false);
    // 新しい回のページから執行日を読めないときも同じ
    const early = await build(
      (url) => url.includes("sangiin4/index"),
      new Set(["election-sangiin-3"]),
    );
    expect(early.deferred).toEqual([expect.stringContaining("執行日")]);
  });

  it("前からある回が読めなければ、これまでどおり止める", async () => {
    await expect(
      build((url) => url.includes("sangiin3/seats"), new Set(["election-sangiin-3"])),
    ).rejects.toThrow();
  });

  it("議員が前回のままの院は、新しい回を出典ごと外す。もう一方の院と、前からある回は残す", async () => {
    const el = await build(() => false, null);
    const known = new Set(["election-sangiin-3"]);
    const held = withoutNewElections(el, SAN, known);
    expect(held.dropped.map((e) => e.id)).toEqual(["election-sangiin-4"]);
    expect(held.elections.elections.map((e) => e.id)).toEqual(["election-sangiin-3"]);
    expect(new Set(held.elections.electionResults.map((r) => r.electionId))).toEqual(known);
    expect(held.elections.sources.map((s) => s.id)).toEqual(
      el.sources.map((s) => s.id).filter((id) => !id.startsWith("src-soumu-sangiin-4")),
    );
    expect(withoutNewElections(el, SHU, known)).toEqual({ elections: el, dropped: [] });
  });
});
