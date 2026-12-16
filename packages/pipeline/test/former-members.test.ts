import { type CuratedDeparture, Membership, type Person, type Source } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  buildFormerMembers,
  closeDeparted,
  listConfirmedOn,
  MAX_DEPARTURES,
  maybeSamePerson,
  membershipId,
  shugiinMatchPool,
} from "../src/normalize/former-members.ts";

const SHU = "kokkai-shugiin";
const SAN = "kokkai-sangiin";
const LIST = "src-shugiin-giin-list-1";
const profileId = (id: string) => `src-shugiin-profile-${id}`;

const source = (id: string, retrievedAt: string, sha = "0"): Source => ({
  id,
  url: `https://example.com/${id}`,
  title: id,
  publisher: "衆議院",
  retrievedAt,
  raw: { path: `data/raw/${id}`, sha256: sha.repeat(64) },
  licenseId: "shugiin",
});
const person = (
  id: string,
  name = "架空 一郎",
  kana = "かくう いちろう",
  birth: string | null = "1960-01",
): Person => ({
  id,
  slug: `${id}-x`,
  name: { value: name, sourceId: LIST },
  nameKana: { value: kana, sourceId: LIST },
  birthDate: { value: birth, sourceId: profileId(id) },
  gender: { value: null, sourceId: profileId(id) },
  career: [],
  hereditary: { value: null, sourceId: profileId(id) },
  exBureaucrat: { value: null, sourceId: profileId(id) },
  photo: null,
  selfReportedTags: [],
});
const membership = (personId: string, over: Partial<Membership> = {}): Membership => ({
  id: `ms-${personId}-shugiin`,
  personId,
  chamberId: SHU,
  electionId: "election-shugiin-51",
  from: "2026-02-08",
  to: null,
  districtId: { value: "shugiin-01-1", sourceId: LIST },
  electedVia: { value: "district", sourceId: profileId(personId) },
  timesElected: { value: 1, sourceId: LIST },
  affiliations: [
    {
      value: { factionId: "shugiin-ko", from: "2026-09-28", to: "2026-11-30" },
      sourceId: LIST,
    },
    { value: { factionId: "shugiin-otsu", from: "2026-12-01", to: null }, sourceId: LIST },
  ],
  ...over,
});
const close = (
  ms: Membership[],
  listed: string[],
  asOf = "2026-12-16",
  lastVersionOn: string | undefined = "2026-12-14",
) =>
  closeDeparted({
    chamberId: SHU,
    asOf,
    retrievedOn: "2026-12-17",
    lastVersionOn: () => lastVersionOn,
    prevMemberships: ms,
    listed: new Set(listed),
    listSourceId: () => LIST,
  });

describe("議員一覧で確かめた日", () => {
  it("ふつうは一覧の「〇日現在」。前の版を初めて取得した日より前なら、今回の取得日", () => {
    const on = (asOf: string, lastVersionOn?: string) =>
      listConfirmedOn({ asOf, retrievedOn: "2026-12-17", lastVersionOn });
    expect(on("2026-12-16", "2026-12-14")).toEqual({ date: "2026-12-16", label: "2026-12-16現在" });
    expect(on("2026-12-14", "2026-12-14")).toEqual({ date: "2026-12-14", label: "2026-12-14現在" });
    expect(on("2026-09-28", "2026-12-07")).toEqual({ date: "2026-12-17", label: "2026-12-17取得" });
    expect(on("2026-09-28")).toEqual({ date: "2026-09-28", label: "2026-09-28現在" });
  });
});

describe("議員一覧から外れた議員の在職を終わらせる（決定事項35）", () => {
  it("終わりの日は、載っていないのを確かめた一覧の日の前日。会派の所属も同じ日で終え、日の決め方を注記する", () => {
    const { departed, problems } = close([membership("m1"), membership("m2")], ["m2"]);
    expect(problems).toEqual([]);
    expect(departed).toHaveLength(1);
    expect(departed[0]).toMatchObject({
      id: "ms-m1-shugiin",
      to: "2026-12-15",
      end: {
        sourceId: LIST,
        note: "議員でなくなった日ではなく、衆議院の議員一覧（2026-12-16現在）に載っていないことを確かめた日の前日",
      },
    });
    expect(departed[0]?.affiliations.map((a) => a.value?.to)).toEqual(["2026-11-30", "2026-12-15"]);
  });

  it("一覧の「〇日現在」が、載っていた版の取得日より前なら（名前だけ消えて日付が古いまま）、今回の取得日で決める", () => {
    const m = membership("m1", {
      affiliations: [
        { value: { factionId: "shugiin-ko", from: "2026-09-28", to: null }, sourceId: LIST },
      ],
    });
    const stale = close([m], [], "2026-09-28", "2026-12-07").departed[0];
    expect(stale?.to).toBe("2026-12-16");
    expect(stale?.end?.note).toBe(
      "議員でなくなった日ではなく、衆議院の議員一覧（2026-12-17取得）に載っていないことを確かめた日の前日",
    );
    // 同じ日なら「〇日現在」を使う
    expect(close([m], [], "2026-12-07", "2026-12-07").departed[0]?.to).toBe("2026-12-06");
  });

  it("終わらせた在職の項目の並びは、スキーマの順（翌日に並びだけの差分を出さない）", () => {
    const { departed } = close([membership("m1")], []);
    expect(JSON.stringify(departed)).toBe(JSON.stringify(departed.map((m) => Membership.parse(m))));
    // 当選した回（決定事項39）も残す
    const electedIn = { value: [{ term: 51, via: "general" as const }], sourceId: profileId("m1") };
    const kept = close([membership("m1", { electedIn })], []).departed;
    expect(kept[0]?.electedIn).toEqual(electedIn);
    expect(JSON.stringify(kept)).toBe(JSON.stringify(kept.map((m) => Membership.parse(m))));
  });

  it("別の院の在職・もう終わった在職は触らない", () => {
    const other = membership("m3", { id: "ms-m3-sangiin", chamberId: SAN });
    const ended = membership("m4", { to: "2026-10-01", end: { sourceId: LIST } });
    expect(close([other, ended], []).departed).toEqual([]);
  });

  it("終わりの日は、在職や最後の会派の所属の始まりより前にしない（載った翌日に外れたときなど）", () => {
    const m = membership("m1", {
      from: "2026-12-16",
      affiliations: [
        { value: { factionId: "shugiin-ko", from: "2026-12-16", to: null }, sourceId: LIST },
      ],
    });
    const left = close([m], []).departed[0];
    expect(left?.to).toBe("2026-12-16");
    // 前日ではないので、注記にもそう書かない
    expect(left?.end?.note).toMatch(/載っていないことを確かめた日$/);
  });

  it("一度に多く外れたら（解散・任期満了など）、1人も終わらせずに止める", () => {
    const many = Array.from({ length: MAX_DEPARTURES + 1 }, (_, i) => membership(`m${i + 1}`));
    const r = close(many, []);
    expect(r.departed).toEqual([]);
    expect(r.problems).toEqual([
      expect.stringContaining(`${MAX_DEPARTURES + 1}人が議員一覧にいない`),
    ]);
    expect(close(many.slice(1), []).departed).toHaveLength(MAX_DEPARTURES);
  });

  it("同じ院に戻った人の在職には、前の在職と違う ID を付ける", () => {
    expect(membershipId("m1", SHU, [])).toBe("ms-m1-shugiin");
    expect(membershipId("m1", SHU, [membership("m1")])).toBe("ms-m1-shugiin-2");
    expect(
      membershipId("m1", SHU, [membership("m1"), membership("m1", { id: "ms-m1-shugiin-2" })]),
    ).toBe("ms-m1-shugiin-3");
    expect(membershipId("m1", SAN, [membership("m1")])).toBe("ms-m1-sangiin");
  });
});

describe("元議員を残す", () => {
  const prev = {
    people: [person("m1"), person("m2", "見本 花子", "みほん はなこ", "1970-05")],
    memberships: [membership("m1"), membership("m2")],
    sources: [
      source(LIST, "2026-12-14", "a"),
      source(profileId("m1"), "2026-12-10"),
      source(profileId("m2"), "2026-12-10"),
    ],
  };
  const live = [source(LIST, "2026-12-16", "b"), source(profileId("m2"), "2026-12-10")];
  const departed = close(prev.memberships, ["m2"]).departed;
  const hanako = person("m2", "見本 花子", "みほん はなこ", "1970-05");
  const run = (over: Partial<Parameters<typeof buildFormerMembers>[0]> = {}) =>
    buildFormerMembers({
      prev,
      currentPeople: [[hanako], []],
      departed,
      liveSources: live,
      registered: [],
      ...over,
    });
  const source0: NonNullable<CuratedDeparture["source"]> = {
    url: "https://example.com/koho",
    title: "架空の公報",
    publisher: "衆議院",
    retrievedAt: "2026-12-17",
    licenseId: "shugiin",
  };
  const registration = (over: Partial<CuratedDeparture> = {}): CuratedDeparture => ({
    membershipId: "ms-m1-shugiin",
    personId: "m1",
    name: "架空一郎",
    lastDay: "2026-12-12",
    source: source0,
    checkedAt: "2026-12-17",
    ...over,
  });

  it("人と在職を残し、一覧の出典は載っていたときの版（前回の取得日）にする。終わりの日の出典は今回の一覧", () => {
    const r = run();
    expect(r.problems).toEqual([]);
    expect(r.people.map((p) => p.id)).toEqual(["m1"]);
    const frozen = `${LIST}-20261214`;
    expect(r.people[0]?.name.sourceId).toBe(frozen);
    expect(r.people[0]?.birthDate.sourceId).toBe(profileId("m1"));
    const m = r.memberships[0];
    expect(m?.districtId.sourceId).toBe(frozen);
    expect(m?.affiliations.every((a) => a.sourceId === frozen)).toBe(true);
    expect(m?.end?.sourceId).toBe(LIST);
    expect(
      r
        .sourcesFor(r.people)
        .map((s) => [s.id, s.retrievedAt, s.raw?.sha256[0]])
        .sort(),
    ).toEqual([
      [LIST, "2026-12-16", "b"],
      [frozen, "2026-12-14", "a"],
      [profileId("m1"), "2026-12-10", "0"],
    ]);
    expect(r.notes).toEqual([
      expect.stringContaining(
        "架空 一郎（m1）が議員一覧にいないので、在職を 2026-12-15 で終わらせた",
      ),
    ]);
    expect(r.notes[0]).toContain("data/curated/departures/ms-m1-shugiin.json");
  });

  it("翌日からは、前回の記録をそのまま引き継ぐ（日付も出典も変わらず、知らせも出さない）", () => {
    const first = run();
    const next = buildFormerMembers({
      prev: {
        people: [...first.people, person("m2", "見本 花子", "みほん はなこ", "1970-05")],
        memberships: [...first.memberships, membership("m2")],
        sources: [...first.sourcesFor(first.people), source(profileId("m2"), "2026-12-10")],
      },
      currentPeople: [[hanako], []],
      departed: [],
      liveSources: [source(LIST, "2026-12-20", "c"), source(profileId("m2"), "2026-12-10")],
      registered: [],
    });
    expect(next.people).toEqual(first.people);
    expect(next.memberships).toEqual(first.memberships);
    expect(next.notes).toEqual([]);
    expect(
      next
        .sourcesFor(next.people)
        .map((s) => s.id)
        .sort(),
    ).toEqual(
      first
        .sourcesFor(first.people)
        .map((s) => s.id)
        .sort(),
    );
  });

  it("院を移った人は、人はいまの院の記録を使い、前の院の在職だけを残す", () => {
    const r = run({
      currentPeople: [[hanako], [person("m1")]],
    });
    expect(r.people).toEqual([]);
    expect(r.memberships.map((m) => [m.id, m.to])).toEqual([["ms-m1-shugiin", "2026-12-15"]]);
    expect(r.problems).toEqual([]);
    // 同じ ID の本人を「同じ人かもしれない」とは知らせない
    expect(r.notes.join()).not.toContain("同じ人かもしれない");
  });

  it("登録した終わりの日で置き換え、会派の所属の終わりもそろえる。知らせは出さない", () => {
    const r = run({ registered: [registration()] });
    expect(r.problems).toEqual([]);
    expect(r.notes).toEqual([]);
    expect(r.memberships[0]).toMatchObject({
      to: "2026-12-12",
      end: {
        sourceId: "src-curated-departure-ms-m1-shugiin",
        note: "運営者が資料で確かめて登録（2026-12-17）",
      },
    });
    expect(r.memberships[0]?.affiliations.at(-1)?.value?.to).toBe("2026-12-12");
    const ids = r.sourcesFor(r.people).map((s) => s.id);
    expect(ids).toContain("src-curated-departure-ms-m1-shugiin");
    // 一覧で確かめた日の出典は使わなくなるので残さない
    expect(ids).not.toContain(LIST);
  });

  it("あとから登録しても、前に終わらせた在職に反映する", () => {
    const first = run();
    const r = buildFormerMembers({
      prev: {
        people: first.people,
        memberships: first.memberships,
        sources: first.sourcesFor(first.people),
      },
      currentPeople: [],
      departed: [],
      liveSources: live,
      registered: [registration()],
    });
    expect(r.memberships[0]?.to).toBe("2026-12-12");
    expect(r.problems).toEqual([]);
  });

  it("登録の誤り（在職がない・別の人・日付の範囲の外）は止める。まだ一覧に載っている人の登録は、使わずに知らせる", () => {
    const problem = (over: Partial<CuratedDeparture>) =>
      run({ registered: [registration(over)] }).problems.join();
    expect(problem({ membershipId: "ms-m9-shugiin" })).toContain("データにない");
    expect(problem({ name: "見本 花子" })).toContain("違う");
    expect(problem({ personId: "m2" })).toContain("違う");
    expect(problem({ lastDay: "2026-01-01" })).toContain("より前か");
    // 最後の会派の所属の始まり（2026-12-01）より前
    expect(problem({ lastDay: "2026-11-30" })).toContain("より前か");
    // 資料を確かめた日（2026-12-17）より後
    const late = run({
      registered: [
        registration({ lastDay: "2026-12-14", source: { ...source0, retrievedAt: "2026-12-13" } }),
      ],
    });
    expect(late.problems.join()).toContain("資料を確かめた日（2026-12-13）より後");
    const early = run({
      registered: [
        registration({ membershipId: "ms-m2-shugiin", personId: "m2", name: "見本花子" }),
      ],
    });
    expect(early.problems).toEqual([]);
    expect(early.notes.join()).toContain("まだ議員一覧に載っているので使っていない");
  });

  it("外れた議員と新しく載った人が同じ人かもしれなければ止める。終わりの日を登録してあれば止めない", () => {
    const renamed = person("m3", "架空 壱郎", "かくう いちろう");
    const currentPeople = [[hanako, renamed], []];
    expect(run({ currentPeople }).problems).toEqual([
      expect.stringContaining("同じ人かもしれない"),
    ]);
    // 登録があれば、別の人として進めたことを知らせる（院を移った同じ人なのに、つながらなかったときに気づけるように）
    const confirmed = run({ currentPeople, registered: [registration()] });
    expect(confirmed.problems).toEqual([]);
    expect(confirmed.notes).toEqual([expect.stringContaining("別の人として進めた")]);
    // まったく違う人が新しく載っただけなら止めない
    const stranger = person("m3", "例示 次郎", "れいじ じろう", "1980-03");
    expect(run({ currentPeople: [[hanako, stranger], []] }).problems).toEqual([]);
  });

  it("日が分からなくても、議員でなくなったことの確かめとして登録できる（同じ人かもしれないときに進める。終わりの日は取り込みが決めたまま）", () => {
    const renamed = person("m3", "架空 壱郎", "かくう いちろう");
    const r = run({
      currentPeople: [[hanako, renamed], []],
      registered: [registration({ lastDay: null, source: null })],
    });
    expect(r.problems).toEqual([]);
    expect(r.memberships[0]).toMatchObject({ to: "2026-12-15", end: { sourceId: LIST } });
    // 日はまだ登録されていないので、知らせは出す
    expect(r.notes.join()).toContain("公式の資料で日が分かったら");
  });

  it("登録した日が、一覧に載っていないのを確かめた日より後なら止める（打ち間違い）", () => {
    const day = (lastDay: string) =>
      run({
        registered: [registration({ lastDay, source: { ...source0, retrievedAt: "2027-12-31" } })],
      }).problems.join();
    expect(day("2026-12-16")).toBe(""); // 確かめた日の当日まではよい
    expect(day("2026-12-17")).toContain("確かめた日より後");
    expect(day("2027-12-12")).toContain("確かめた日より後");
  });

  it("もう一方の院のいまの議員と同じ人かもしれなければ知らせる（前の晩までに別の ID が付いた人）", () => {
    // 外れた m1 と同じ氏名・生年の人が、参議院に別の ID でいる
    const twin = person("m2", "架空 一郎", "かくう いちろう", "1960");
    const r = run({ currentPeople: [[], [twin]] });
    expect(r.problems).toEqual([]);
    expect(r.notes.join()).toContain(
      "架空 一郎（m1）と、いまの議員 架空 一郎（m2）が、同じ人かもしれない",
    );
    // 生年が違えば別の人
    const other = person("m2", "架空 一郎", "かくう いちろう", "1975-01");
    expect(run({ currentPeople: [[], [other]] }).notes.join()).not.toContain("同じ人かもしれない");
  });

  it("新しく載った人が、もう一方の院にまだ載っている議員と同じ人かもしれなければ、マージを待つように知らせる", () => {
    const noOne = { departed: [], registered: [] };
    const stillListed = person("m1");
    const newcomer = person("m3");
    const r = run({ ...noOne, currentPeople: [[hanako, newcomer], [stillListed]] });
    expect(r.notes).toEqual([
      expect.stringContaining("新しく載った 架空 一郎（m3）と、もう一方の院の議員 架空 一郎（m1）"),
    ]);
    expect(r.notes[0]).toContain("マージせずに");
    // 両院に同時に初めて載ったときは、1回だけ知らせる
    const both = run({ ...noOne, currentPeople: [[newcomer], [person("m4")]] });
    expect(both.notes).toHaveLength(1);
    // 前からいる人どうしは、毎晩は知らせない
    expect(run({ ...noOne, currentPeople: [[hanako], [stillListed]] }).notes).toEqual([]);
  });

  it("世襲は登録を反映する前に戻す。出典は、登録を反映したあとの記録から集める（差し替え・取り下げで、使われない出典を残さない）", () => {
    const old = "src-curated-old";
    const registeredBefore: Person = {
      ...person("m1"),
      hereditary: {
        value: { hasRelative: true, relatives: [] },
        sourceId: old,
        note: "運営者が出典で確かめて登録（2026-12-08）",
      },
    };
    const r = run({
      prev: {
        ...prev,
        people: [registeredBefore, hanako],
        sources: [...prev.sources, source(old, "2026-12-08")],
      },
    });
    expect(r.people[0]?.hereditary).toEqual({
      value: null,
      sourceId: profileId("m1"),
      note: "出典で確かめたものだけを載せる（まだ登録していない）",
    });
    expect(r.sourcesFor(r.people).map((s) => s.id)).not.toContain(old);
    // 登録を反映した人の記録を渡せば、その出典も返す
    expect(r.sourcesFor([registeredBefore]).map((s) => s.id)).toContain(old);
  });

  it("在職の終わりの登録を消したら、日はそのまま残して知らせる", () => {
    const first = run({ registered: [registration()] });
    const next = buildFormerMembers({
      prev: {
        people: first.people,
        memberships: first.memberships,
        sources: first.sourcesFor(first.people),
      },
      currentPeople: [[], []],
      departed: [],
      liveSources: live,
      registered: [],
    });
    expect(next.problems).toEqual([]);
    expect(next.memberships[0]?.to).toBe("2026-12-12");
    expect(next.notes).toEqual([expect.stringContaining("ms-m1-shugiin.json に日の登録がない")]);
  });
});

describe("衆議院の議員と突き合わせる、前回の人", () => {
  it("参議院のいまの議員は除く。参議院の在職の終わりを登録した人と、参議院の元議員は残す", () => {
    const sangiin = (id: string, to: string | null = null) =>
      membership(id, { id: `ms-${id}-sangiin`, chamberId: SAN, to });
    const prev = {
      people: ["m1", "m2", "m3", "m4"].map((id) => person(id)),
      memberships: [membership("m1"), sangiin("m2"), sangiin("m3"), sangiin("m4", "2026-10-01")],
    };
    const ids = (registered: { membershipId: string }[]) =>
      shugiinMatchPool(prev, registered).map((p) => p.id);
    expect(ids([])).toEqual(["m1", "m4"]);
    expect(ids([{ membershipId: "ms-m3-sangiin" }])).toEqual(["m1", "m3", "m4"]);
  });
});

describe("同じ人かもしれないか", () => {
  const a = person("m1");
  it("氏名かふりがなが同じ、または姓か名のふりがなが同じで生年が矛盾しない", () => {
    expect(maybeSamePerson(a, person("m2", "架空一郎", "ちがう よみ", "1999"))).toBe(true);
    expect(maybeSamePerson(a, person("m2", "別 字", "かくう いちろう", "1999"))).toBe(true);
    // 名字が変わった
    expect(maybeSamePerson(a, person("m2", "見本 一郎", "みほん いちろう", "1960-01-05"))).toBe(
      true,
    );
    expect(maybeSamePerson(a, person("m2", "見本 一郎", "みほん いちろう", null))).toBe(true);
    // 同じ名字の別の人
    expect(maybeSamePerson(a, person("m2", "架空 次郎", "かくう じろう", "1975-04"))).toBe(false);
    expect(maybeSamePerson(a, person("m2", "見本 次郎", "みほん じろう", "1960-01"))).toBe(false);
  });
});
