import type { CandidateResult, Source } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { generateSampleDataset } from "../../../packages/pipeline/src/sample/generate.ts";
import { parseCsv } from "../../../packages/pipeline/src/util/csv.ts";
import {
  buildDataFiles,
  COMMON_CSV_COLUMNS,
  type DataFileContext,
  isSharedCandidate,
  sourceIdsOfFile,
  toCsv,
  toJson,
  updatedAtOf,
} from "../src/lib/data-files.ts";
import { licenseTerms } from "../src/lib/license-terms.ts";

const ds = generateSampleDataset();
const refDate = ds.manifest.generatedAt;
const links = {
  member: (p: { id: string }) => `https://example.com/m/${p.id}/`,
  district: (d: { id: string }) => `https://example.com/d/${d.id}/`,
  election: (e: { id: string }) => `https://example.com/e/${e.id}/`,
  party: (p: { id: string }) => `https://example.com/p/${p.id}/`,
  words: (month: string) => `https://example.com/w/${month}/`,
};
const files = buildDataFiles(ds, refDate, links);
const sources = new Map(ds.sources.map((s) => [s.id, s]));
const source = (id: string): Source => {
  const s = sources.get(id);
  if (!s) throw new Error(id);
  return s;
};
const ctx: DataFileContext = {
  refDate,
  isSample: true,
  source,
  termsUrl: "https://example.com/data/#terms",
  pageUrl: (f) => `https://example.com/data/${f.slug}/`,
  license: { name: "CC BY 4.0", url: "https://example.com/by/" },
  publisher: "議会レンズ",
};
const file = (slug: string, from = files) => {
  const f = from.find((x) => x.slug === slug);
  if (!f) throw new Error(slug);
  return f;
};
const isServing = (id: string) => file("members").rows.some((r) => r.cells[0] === id);
const column = (slug: string, key: string, from = files) => {
  const f = file(slug, from);
  const i = f.columns.findIndex((c) => c.key === key);
  if (i < 0) throw new Error(`${slug}.${key}`);
  return f.rows.map((r) => r.cells[i]);
};

describe("データ配布の表（#125、決定事項34）", () => {
  // 使っている人がいるので、名前を変えたり消したりしない。足すときは最後に足す
  it("表の名前（URL）", () => {
    expect(files.map((f) => f.slug)).toEqual([
      "members",
      "factions",
      "roles",
      "speech-counts",
      "seats",
      "districts",
      "district-areas",
      "election-results",
      "election-turnout",
      "candidates",
      "candidates-sangiin",
      "party-subsidies",
      "party-subsidy-items",
      "kokkai-words",
      "kokkai-words-monthly",
    ]);
  });

  it("どの行にも出典があり、項目の数がそろい、項目の名前と見出しが重ならない", () => {
    for (const f of files) {
      expect(new Set(f.columns.map((c) => c.key)).size).toBe(f.columns.length);
      const labels = [...f.columns.map((c) => c.label), ...COMMON_CSV_COLUMNS];
      expect(new Set(labels).size, f.slug).toBe(labels.length);
      for (const r of f.rows) {
        expect(r.cells).toHaveLength(f.columns.length);
        expect(r.sourceIds.length, f.slug).toBeGreaterThan(0);
      }
      // 構造化データの説明は50字以上（Google の決まり）
      for (const c of f.columns) expect(c.description, `${f.slug}.${c.key}`).not.toBe("");
      expect([f.description, ...f.notes].join("").length).toBeGreaterThanOrEqual(50);
    }
  });

  it("議員は基準日に在職している人だけ。件数の順ではなく、院ごとの五十音順に並べる", () => {
    const current = ds.memberships.filter(
      (m) => m.from <= refDate && (m.to === null || refDate <= m.to),
    );
    expect(file("members").rows).toHaveLength(current.length);
    // 当選した回・年（決定事項39）。まだ取り込んでいない議員は空
    const electedIn = column("members", "electedIn");
    expect(electedIn.filter((v) => v === null)).toHaveLength(
      current.filter((m) => !m.electedIn?.value).length,
    );
    expect(electedIn.some((v) => /^第\d+回(・第\d+回)*$/.test(String(v)))).toBe(true);
    expect(electedIn.some((v) => /^\d{4}年(・\d{4}年)*$/.test(String(v)))).toBe(true);
    const chambers = column("members", "chamber");
    const kana = column("members", "nameKana").filter((_, i) => chambers[i] === chambers[0]);
    const collator = new Intl.Collator("ja");
    expect(kana).toEqual([...kana].sort((a, b) => collator.compare(String(a), String(b))));
    expect(column("speech-counts", "personId")).toEqual(
      column("members", "personId").filter((id) => ds.speechStats.some((s) => s.personId === id)),
    );
  });

  it("会派は、議員数の順ではなく、院ごとの名前の順に並べる（編集原則2）", () => {
    const chambers = column("factions", "chamber");
    const names = column("factions", "name").filter((_, i) => chambers[i] === chambers[0]);
    const collator = new Intl.Collator("ja");
    expect(names.length).toBeGreaterThan(2);
    expect(names).toEqual([...names].sort((a, b) => collator.compare(String(a), String(b))));
    const counts = column("factions", "members").filter((_, i) => chambers[i] === chambers[0]);
    expect(counts).not.toEqual([...counts].sort((a, b) => Number(b) - Number(a)));
  });

  it("選挙は、院ごとに新しい順", () => {
    for (const slug of ["election-results", "election-turnout", "candidates"]) {
      const names = new Map(ds.elections.map((e) => [e.name, e.chamberId]));
      const dates = column(slug, "date").filter(
        (_, i) => names.get(String(column(slug, "election")[i])) === "kokkai-shugiin",
      );
      expect(new Set(dates).size, slug).toBeGreaterThan(1);
      expect(dates).toEqual([...dates].sort().reverse());
    }
  });

  it("投票率は、回ごとに全国の行のあとに都道府県が続く。取り込む前なら、配らない", () => {
    const areas = column("election-turnout", "area");
    const names = ds.prefectures.map((p) => p.name);
    expect(areas).toEqual(ds.electionTurnout.flatMap(() => ["全国", ...names]));
    const first = file("election-turnout").rows[0];
    const [voters, electors, turnout] = ["voters", "electors", "turnout"].map(
      (k) => first?.cells[file("election-turnout").columns.findIndex((c) => c.key === k)],
    );
    expect(turnout).toBeCloseTo((Number(voters) / Number(electors)) * 100, 2);
    const without = buildDataFiles({ ...ds, electionTurnout: [] }, refDate, links);
    expect(without.map((f) => f.slug)).not.toContain("election-turnout");
  });

  it("国会で出た言葉は、件数の順ではなく、期間ごとの五十音順。まとめの行は月とページが空（決定事項78）", () => {
    const year = ds.kokkaiWords?.years[0];
    if (!year) throw new Error("サンプルにない");
    const months = column("kokkai-words", "month");
    expect([...new Set(months)]).toEqual([null, 4, 5, 6]);
    expect(months).toHaveLength(
      year.whole.words.length + year.months.reduce((n, m) => n + m.words.length, 0),
    );
    const urls = column("kokkai-words", "url");
    expect(months.map((m) => m === null)).toEqual(urls.map((u) => u === null));
    expect(urls.at(-1)).toBe("https://example.com/w/2026-06/");
    for (const m of new Set(months)) {
      const readings = column("kokkai-words", "reading").filter((_, i) => months[i] === m);
      const sorted = [...readings].sort((a, b) => String(a).localeCompare(String(b), "ja"));
      expect(readings).toEqual(sorted);
    }
    // 月ごとの表の数は、月の行の数と同じ
    const row = file("kokkai-words").rows.find((r) => r.cells[1] === 5)?.cells ?? [];
    const monthly = file("kokkai-words-monthly").rows.find((r) => r.cells[1] === row[2])?.cells;
    expect(monthly?.[3 + 4]).toBe(row[4]);
    expect(file("kokkai-words").notes.join("")).toContain("2026年6月の会議録は、まだ出そろって");
    const without = buildDataFiles({ ...ds, kokkaiWords: undefined }, refDate, links);
    expect(without.map((f) => f.slug).filter((x) => x.startsWith("kokkai-words"))).toEqual([]);
  });

  it("国会で出た言葉：まだ読んでいない月は空、国会が開かれなかった月は 0", () => {
    const words = ds.kokkaiWords;
    if (!words) throw new Error("サンプルにない");
    const readOn = (retrievedAt: string) =>
      buildDataFiles(
        {
          ...ds,
          sources: ds.sources.map((s) => (s.id === words.sourceId ? { ...s, retrievedAt } : s)),
        },
        refDate,
        links,
      );
    // 7月に6月分までを読んだ
    const files = readOn("2026-07-10");
    const of = (m: number) => new Set(column("kokkai-words-monthly", `month${m}`, files));
    expect([of(1), of(7), of(12)]).toEqual([new Set([0]), new Set([null]), new Set([null])]);
    expect(of(6)).not.toContain(null);
    const next = readOn("2027-01-10");
    expect(new Set(column("kokkai-words-monthly", "month12", next))).toEqual(new Set([0]));
  });

  it("比例復活の印は、小選挙区と比例代表の両方の行に付く", () => {
    const kinds = column("candidates", "kind").filter(
      (_, i) => column("candidates", "prRevival")[i],
    );
    expect(kinds.filter((k) => k === "小選挙区").length).toBeGreaterThan(0);
    expect(kinds.filter((k) => k === "小選挙区")).toHaveLength(kinds.length / 2);
  });

  it("終わった役職・在職していない人の役職・過去の定数・廃止された区の区域は入れない", () => {
    const role = ds.roles.find((r) => r.to === null && r.kind === "committee");
    const chamber = ds.chambers[0];
    const seat = chamber?.seatCounts[0];
    const district = ds.districts.find((d) => d.kind === "single-member" && !d.abolished);
    if (!role || !chamber || !seat?.value || !district) throw new Error("サンプルにない");
    const out = buildDataFiles(
      {
        ...ds,
        roles: [
          ...ds.roles,
          { ...role, id: "role-x", title: "終わった役職", from: "2000-01-01", to: "2000-12-31" },
          { ...role, id: "role-y", title: "議員でない人の役職", personId: "m99999" },
        ],
        chambers: ds.chambers.map((c) =>
          c === chamber
            ? {
                ...c,
                seatCounts: [
                  {
                    ...seat,
                    value: {
                      from: "1990-01-01",
                      to: "1999-12-31",
                      total: 999,
                      breakdown: [{ kind: "single-member" as const, count: 999 }],
                    },
                  },
                  ...c.seatCounts,
                ],
              }
            : c,
        ),
        districts: [
          ...ds.districts,
          { ...district, id: "shugiin-x", name: "廃止区", abolished: true as const },
        ],
      },
      refDate,
      links,
    );
    const titles = column("roles", "title", out);
    expect(titles).not.toContain("終わった役職");
    expect(titles).not.toContain("議員でない人の役職");
    expect(column("seats", "total", out)).not.toContain(999);
    expect(column("districts", "name", out)).toContain("廃止区");
    expect(column("district-areas", "district", out)).not.toContain("廃止区");
  });

  it("数えた期間の始まりが任期の始まりでなければ、発言件数の注記に書く", () => {
    const s = ds.speechStats.find((x) => x.counts.value && !x.counts.note && isServing(x.personId));
    if (!s) throw new Error("発言件数がない");
    const noteWith = (via: string | undefined, counts: string | undefined) => {
      const out = buildDataFiles(
        {
          ...ds,
          memberships: ds.memberships.map((m) =>
            m.personId === s.personId && m.chamberId === s.chamberId
              ? { ...m, electedVia: { ...m.electedVia, note: via } }
              : m,
          ),
          speechStats: ds.speechStats.map((x) =>
            x === s ? { ...x, counts: { ...x.counts, note: counts } } : x,
          ),
        },
        refDate,
        links,
      );
      const i = column("speech-counts", "personId", out).indexOf(s.personId);
      return column("speech-counts", "note", out)[i];
    };
    const via =
      "繰上補充（2025年）。在職の始まりの日は、議員になった日ではなく、架空の議員一覧（2026-12-09現在）で確かめた日";
    const text =
      "数えた期間の始まりは、議員になった日ではなく、架空の議員一覧（2026-12-09現在）で確かめた日。それより前の発言は数えていない";
    expect(noteWith(undefined, undefined)).toBeNull();
    expect(noteWith("繰上補充（2025年）", undefined)).toBeNull();
    expect(noteWith(via, undefined)).toBe(text);
    expect(noteWith(via, "もとの注記")).toBe(`もとの注記。${text}`);
    // 取り込みの文の形が変わって読めないときも、断りを落とさない
    const other = "在職の始まりの日は、別の書き方の日";
    expect(noteWith(other, undefined)).toBe(other);
  });

  it("党派別の結果で、人数か得票数が空の理由を注記に出す", () => {
    const [first, ...rest] = ds.electionResults;
    if (!first) throw new Error("結果がない");
    const changed = {
      ...first,
      party: "注記の党",
      elected: { ...first.elected, value: null, note: "人数がない理由" },
      votes: { ...first.votes, value: null, note: "得票数がない理由" },
    };
    const out = buildDataFiles({ ...ds, electionResults: [changed, ...rest] }, refDate, links);
    const i = column("election-results", "party", out).indexOf("注記の党");
    expect(column("election-results", "note", out)[i]).toBe("人数がない理由。得票数がない理由");
    expect(column("election-results", "elected", out)[i]).toBeNull();
  });

  it("区割りが使われ始めた日の出典に、その日の選挙の出典も付ける", () => {
    const election = ds.elections.find((e) => e.chamberId === "kokkai-shugiin");
    if (!election) throw new Error("選挙がない");
    const out = buildDataFiles(
      { ...ds, districts: ds.districts.map((d) => ({ ...d, validFrom: election.date })) },
      refDate,
      links,
    );
    expect(file("districts", out).rows[0]?.sourceIds).toContain(election.sourceId);
  });

  it("会派の議員数の合計は、会派のある議員の数と同じ", () => {
    const total = column("factions", "members").reduce<number>((n, v) => n + Number(v), 0);
    expect(total).toBe(column("members", "faction").filter((v) => v !== null).length);
  });

  it("世襲・政治資金・政党・性別・本人申告は入れない", () => {
    const keep = new Set(sourceIdsOfFile(file("members")));
    const all = files.map((f) => toJson(f, ctx)).join("");
    const relatives = ds.people.flatMap((p) => p.hereditary.value?.relatives ?? []);
    expect(relatives.length).toBeGreaterThan(0);
    expect(keep.has("src-sample-relatives")).toBe(false);
    expect(all).not.toContain("src-sample-relatives");
    expect(ds.politicalOrganizations.length).toBeGreaterThan(0);
    for (const o of ds.politicalOrganizations) expect(all).not.toContain(o.name);
    const keys = files.flatMap((f) => f.columns.map((c) => c.key));
    for (const k of ["gender", "hereditary", "party-membership", "tags", "photo"])
      expect(keys).not.toContain(k);
    // 党派別の結果の「党派」は、選挙のときの届出の党派。議員の表には党派の列がない
    expect(file("members").columns.map((c) => c.key)).not.toContain("party");
  });

  it("党の役職は、データが入っても配らない", () => {
    const role = ds.roles.find((r) => r.to === null);
    if (!role) throw new Error("役職がない");
    const withParty = {
      ...ds,
      roles: [
        ...ds.roles,
        { ...role, id: "role-x", kind: "party" as const, title: "架空の党役職" },
      ],
    };
    const out = buildDataFiles(withParty, refDate, links);
    expect(column("roles", "title", out)).not.toContain("架空の党役職");
  });
});

describe("配る候補者（決定事項34）", () => {
  const base: CandidateResult = {
    electionId: "e",
    districtId: "d",
    kind: "single-member",
    name: "架空 太郎",
    party: "架空の党",
    status: "new",
    votes: 10,
    elected: false,
    dualCandidacy: false,
    personId: null,
    sourceId: "src-x",
  };
  const serving = (id: string) => id === "m1";
  it("当選人・比例復活の人・いまの国会議員だけ", () => {
    expect(isSharedCandidate(base, serving)).toBe(false);
    expect(isSharedCandidate({ ...base, dualCandidacy: true }, serving)).toBe(false);
    expect(isSharedCandidate({ ...base, elected: true }, serving)).toBe(true);
    expect(isSharedCandidate({ ...base, prWinner: true }, serving)).toBe(true);
    expect(isSharedCandidate({ ...base, personId: "m1" }, serving)).toBe(true);
    // 議員として載せていても、いま在職していなければ配らない
    expect(isSharedCandidate({ ...base, personId: "m2" }, serving)).toBe(false);
  });

  it("配らない落選者は、名前も得票数も出さず、人数を書く", () => {
    const first = ds.candidateResults.find((r) => r.kind === "single-member");
    const election = ds.elections.find((e) => e.id === first?.electionId);
    if (!first || !election) throw new Error("サンプルに候補者がない");
    const loser: CandidateResult = {
      electionId: first.electionId,
      districtId: first.districtId,
      kind: first.kind,
      name: "配らない 花子",
      party: first.party,
      status: "new",
      votes: 987654321,
      elected: false,
      dualCandidacy: false,
      personId: null,
      sourceId: first.sourceId,
    };
    // 議員として載せていても、いま在職していない人の落選の行も配らない
    const former: CandidateResult = { ...loser, name: "辞めた 次郎", personId: "m99999" };
    const before = ds.candidateResults.filter(
      (r) => r.electionId === election.id && !isSharedCandidate(r, isServing),
    ).length;
    const out = buildDataFiles(
      { ...ds, candidateResults: [...ds.candidateResults, loser, former] },
      refDate,
      links,
    );
    const f = file("candidates", out);
    for (const text of [toCsv(f, ctx), toJson(f, ctx)]) {
      expect(text).not.toContain("配らない 花子");
      expect(text).not.toContain("辞めた 次郎");
      expect(text).not.toContain("987654321");
    }
    expect(f.notes.join("")).toContain(
      `${election.name}では、入れていない小選挙区の落選者が${before + 2}人います`,
    );
    expect(f.rows).toHaveLength(
      ds.candidateResults.filter(
        (r) => !r.kind.startsWith("councillor-") && isSharedCandidate(r, isServing),
      ).length,
    );
  });
  it("参議院の候補者ごとの結果は、衆議院とは別の表にし、いまの国会議員でない落選者を入れない（決定事項73）", () => {
    const base = ds.candidateResults.find((r) => r.kind === "councillor-prefectural" && r.elected);
    if (!base) throw new Error("サンプルにない");
    const loser: CandidateResult = {
      ...base,
      name: "配らない 三郎",
      votes: 987654321,
      elected: false,
      personId: null,
    };
    const out2 = buildDataFiles(
      { ...ds, candidateResults: [...ds.candidateResults, loser] },
      refDate,
      links,
    );
    const f = file("candidates-sangiin", out2);
    for (const text of [toCsv(f, ctx), toJson(f, ctx)]) {
      expect(text).not.toContain("配らない 三郎");
      expect(text).not.toContain("987654321");
    }
    const kinds = new Set(column("candidates-sangiin", "kind"));
    expect(kinds).toEqual(new Set(["選挙区（参議院）", "比例代表（全国）"]));
    // 特定枠の人だけ、得票数が空
    const votes = column("candidates-sangiin", "votes");
    const priority = column("candidates-sangiin", "priority");
    expect(priority).toContain(true);
    expect(votes.map((v) => v === null)).toEqual(priority);
    const out = JSON.stringify(file("candidates", buildDataFiles(ds, refDate, links)).rows);
    expect(out).toContain("shugiin-");
    expect(out).not.toContain("sangiin-");
  });
});

describe("政党交付金の表（決定事項76）", () => {
  const subsidies = ds.partySubsidies;
  if (!subsidies) throw new Error("サンプルに政党交付金がない");

  it("資料の順・千円のままで、「不明」は 0 ではなく空にする", () => {
    expect(column("party-subsidies", "name")).toEqual(subsidies.parties.map((p) => p.name));
    expect(column("party-subsidies", "received")).toEqual(subsidies.parties.map((p) => p.received));
    const spent = column("party-subsidies", "spent");
    expect(spent).toEqual(subsidies.parties.map((p) => p.spent));
    expect(spent).toContain(null);
  });

  it("使い道の表は、党ごとに13項目がそろい、足すと支出の総額になる", () => {
    const names = column("party-subsidy-items", "name");
    const totals = column("party-subsidy-items", "total");
    for (const p of subsidies.parties) {
      const xs = totals.filter((_, i) => names[i] === p.name);
      expect(xs).toHaveLength(13);
      if (p.spent === null) continue;
      const sum = xs.reduce<number>((n, x) => n + Number(x), 0);
      expect(Math.abs(sum - p.spent)).toBeLessThanOrEqual(7);
    }
  });

  it("取り込む前は配らない", () => {
    const { partySubsidies: _, ...before } = ds;
    const slugs = buildDataFiles(before, refDate, links).map((f) => f.slug);
    expect(slugs.filter((s) => s.startsWith("party-"))).toEqual([]);
  });
});

describe("CSV と JSON", () => {
  it("中身が同じで、CSV のどの行にも基準日・出典・取得日・利用条件がある", () => {
    for (const f of files) {
      const csv = toCsv(f, ctx);
      expect(csv.startsWith("﻿")).toBe(true);
      const [head, ...rows] = parseCsv(csv);
      expect(head).toEqual([...f.columns.map((c) => c.label), ...COMMON_CSV_COLUMNS]);
      const json = JSON.parse(toJson(f, ctx));
      expect(json).toMatchObject({ sample: true, asOf: refDate, license: { terms: ctx.termsUrl } });
      expect(json.name).toContain("架空");
      expect(rows).toHaveLength(json.rows.length);
      const listed = new Set(json.sources.map((s: Source) => s.id));
      rows.forEach((r, i) => {
        const o = json.rows[i];
        expect(r.slice(0, f.columns.length)).toEqual(
          f.columns.map((c) => (o[c.key] === null ? "" : String(o[c.key]))),
        );
        const [asOf, , urls, dates, terms] = r.slice(f.columns.length);
        expect(asOf).toBe(refDate);
        expect(terms).toBe(ctx.termsUrl);
        expect(urls?.split(" ")).toEqual(o.sourceIds.map((id: string) => source(id).url));
        expect(dates?.split(" ")).toEqual(o.sourceIds.map((id: string) => source(id).retrievedAt));
        for (const id of o.sourceIds) expect(listed.has(id)).toBe(true);
      });
    }
  });

  it("カンマ・引用符・改行を含む値を、そのまま読み戻せる", () => {
    const f = {
      slug: "x",
      name: "x",
      description: "",
      notes: [],
      columns: [
        { key: "a", label: "あ", description: "" },
        { key: "b", label: "い", description: "" },
        { key: "c", label: "う", description: "" },
      ],
      rows: [{ cells: ['1,"2"\n3', null, false], sourceIds: [ds.sources[0]?.id ?? ""] }],
    };
    expect(parseCsv(toCsv(f, ctx))[1]?.slice(0, 3)).toEqual(['1,"2"\n3', "", "false"]);
  });

  it("出典が複数の行では、発行者・URL・取得日が同じ順に並ぶ。行の終わりは CRLF", () => {
    const f = {
      slug: "x",
      name: "x",
      description: "",
      notes: [],
      columns: [{ key: "a", label: "あ", description: "" }],
      rows: [{ cells: [1], sourceIds: ["s2", "s1"] }],
    };
    const two = (id: string): Source => ({
      ...source(ds.sources[0]?.id ?? ""),
      id,
      publisher: `架空 発行者 ${id}`,
      url: `https://example.com/${id}/`,
      retrievedAt: id === "s2" ? "2026-02-02" : "2026-01-01",
    });
    const csv = toCsv(f, { ...ctx, source: two });
    expect(parseCsv(csv)[1]).toEqual([
      "1",
      refDate,
      "架空発行者s2 架空発行者s1",
      "https://example.com/s2/ https://example.com/s1/",
      "2026-02-02 2026-01-01",
      ctx.termsUrl,
    ]);
    expect(csv.split("\r\n")).toHaveLength(3);
    expect(csv.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("更新日は、使っている出典のいちばん新しい取得日", () => {
    const f = file("members");
    const ids = sourceIdsOfFile(f);
    const dated = (id: string) => ({
      ...source(id),
      retrievedAt: id === ids[0] ? "2030-02-02" : "2030-01-01",
    });
    expect(updatedAtOf(f, dated)).toBe("2030-02-02");
  });
});

describe("利用条件", () => {
  it("配ってよいと確かめていない出典は、止める", () => {
    expect(licenseTerms("pdl-1.0").name).toContain("公共データ利用規約");
    for (const id of [
      "member-site",
      "party-site",
      "prefecture",
      "municipality",
      "interview",
      "other",
    ] as const)
      expect(() => licenseTerms(id)).toThrow("確かめていない利用条件");
  });

  it("政治資金は入れず、理由を書く。サイトでもまだ出していないあいだは、議員のページで見られるとは書かない（決定事項41）", () => {
    const noteOf = (fundReports: typeof ds.fundReports, fundsPublishedYears: number[]) =>
      buildDataFiles(
        { ...ds, fundReports, manifest: { ...ds.manifest, fundsPublishedYears } },
        refDate,
        links,
      )
        .find((f) => f.slug === "members")
        ?.notes.find((n) => n.startsWith("政治資金"));
    expect(noteOf(ds.fundReports, [2025])).toContain("衆議院議員のページで見られます");
    const pending = noteOf(ds.fundReports.slice(1), []);
    expect(pending).toContain("サイトでも準備中のため");
    expect(pending).not.toContain("見られます");
  });

  it("政党への所属は入れず、理由を書く。まだ取り込んでいないあいだは、議員のページで見られるとは書かない（決定事項40）", () => {
    const notesOf = (parties: typeof ds.parties) =>
      buildDataFiles({ ...ds, parties }, refDate, links)
        .filter((f) => f.slug === "members" || f.slug === "roles")
        .map((f) => f.notes.filter((n) => n.startsWith("政党")).join());
    for (const n of notesOf(ds.parties)) expect(n).toContain("問い合わせている政党があるため");
    for (const n of notesOf([])) {
      expect(n).toContain("サイトでも準備中のため");
      expect(n).not.toContain("見られます");
    }
  });
});

describe("解散中の院（決定事項47②）", () => {
  it("議員と役職の表に、解散したときのものであることを書く。解散していなければ書かない", () => {
    const dissolved = buildDataFiles(
      {
        ...ds,
        chambers: ds.chambers.map((c) =>
          c.id === "kokkai-shugiin"
            ? { ...c, dissolution: { date: "2026-11-20", sourceId: ds.sources[0]?.id ?? "" } }
            : c,
        ),
      },
      refDate,
      links,
    );
    expect(file("members", dissolved).notes).toContain(
      "衆議院は2026年11月20日に解散しました。衆議院の行は、解散したときの議員です（候補者の一覧ではありません）。解散のあいだにほかの院の議員になった人は、その院の行にだけ入れています。",
    );
    expect(file("roles", dissolved).notes.join("")).toContain(
      "衆議院の委員会と院の役職は、解散したときのものです。",
    );
    for (const slug of ["members", "roles", "factions", "speech-counts"])
      expect(file(slug).notes.join("")).not.toContain("解散");
    expect(file("factions", dissolved).notes.join("")).toContain("解散の日の人数です");
    expect(file("factions", dissolved).notes.join("")).not.toContain(
      "「国会議員の一覧」の会派ごと",
    );
    expect(file("factions", dissolved).columns.find((c) => c.key === "members")?.description).toBe(
      "基準日の人数（衆議院は解散の日の人数）",
    );
    expect(file("factions").columns.find((c) => c.key === "members")?.description).toBe(
      "基準日の人数",
    );
    // 説明も「いま在職している」と書かない。役職の表は、移った人の役職を入れていないことも書く
    for (const slug of ["members", "roles", "speech-counts"]) {
      expect(file(slug, dissolved).description).toContain("国会議員（衆議院は解散したときの議員）");
      expect(file(slug, dissolved).description).not.toContain("いま在職している");
      expect(file(slug).description).toContain("いま在職している国会議員");
    }
    expect(file("roles", dissolved).notes.join("")).toContain(
      "解散のあいだにほかの院の議員になった人の、衆議院の役職は入れていません。",
    );
    expect(file("speech-counts", dissolved).notes.join("")).toContain("解散したときの任期の件数");
  });

  it("解散中に参議院へ移った人は、議員の表には入れず、会派の表の人数には解散の日の会派で数える（サイトの会派のページと同じ）", () => {
    const D = "2026-11-20";
    const moved = ds.memberships.find((m) => m.chamberId === "kokkai-shugiin" && m.to === null);
    if (!moved) throw new Error("衆議院の議員がいない");
    const ended = {
      ...moved,
      to: D,
      affiliations: moved.affiliations.map((a) =>
        a.value && a.value.to === null ? { ...a, value: { ...a.value, to: D } } : a,
      ),
    };
    const withMover = buildDataFiles(
      {
        ...ds,
        chambers: ds.chambers.map((c) =>
          c.id === "kokkai-shugiin"
            ? { ...c, dissolution: { date: D, sourceId: ds.sources[0]?.id ?? "" } }
            : c,
        ),
        memberships: ds.memberships.map((m) => (m.id === moved.id ? ended : m)),
      },
      refDate,
      links,
    );
    const ids = (f: typeof files) => file("members", f).rows.map((r) => r.cells[0]);
    expect(ids(files)).toContain(moved.personId);
    expect(ids(withMover)).not.toContain(moved.personId);
    // 会派ごとの人数は、移った人を含めて、解散していないときと同じ
    const counts = (f: typeof files) => file("factions", f).rows.map((r) => r.cells.slice(0, 4));
    expect(counts(withMover)).toEqual(counts(files));
  });
});
