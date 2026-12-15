import { type CuratedDeparture, Membership, type Person, type Source } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  buildFormerMembers,
  closeDeparted,
  MAX_DEPARTURES,
  maybeSamePerson,
  membershipId,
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
    expect(close([m], []).departed[0]?.to).toBe("2026-12-16");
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
  const run = (over: Partial<Parameters<typeof buildFormerMembers>[0]> = {}) =>
    buildFormerMembers({
      prev,
      currentPeople: [person("m2", "見本 花子", "みほん はなこ", "1970-05")],
      departed,
      liveSources: live,
      registered: [],
      ...over,
    });
  const registration = (over: Partial<CuratedDeparture> = {}): CuratedDeparture => ({
    membershipId: "ms-m1-shugiin",
    personId: "m1",
    name: "架空一郎",
    lastDay: "2026-12-12",
    source: {
      url: "https://example.com/koho",
      title: "架空の公報",
      publisher: "衆議院",
      retrievedAt: "2026-12-17",
      licenseId: "shugiin",
    },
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
    expect(r.sources.map((s) => [s.id, s.retrievedAt, s.raw?.sha256[0]]).sort()).toEqual([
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
        sources: [...first.sources, source(profileId("m2"), "2026-12-10")],
      },
      currentPeople: [person("m2", "見本 花子", "みほん はなこ", "1970-05")],
      departed: [],
      liveSources: [source(LIST, "2026-12-20", "c"), source(profileId("m2"), "2026-12-10")],
      registered: [],
    });
    expect(next.people).toEqual(first.people);
    expect(next.memberships).toEqual(first.memberships);
    expect(next.notes).toEqual([]);
    expect(next.sources.map((s) => s.id).sort()).toEqual(first.sources.map((s) => s.id).sort());
  });

  it("院を移った人は、人はいまの院の記録を使い、前の院の在職だけを残す", () => {
    const r = run({
      currentPeople: [person("m1"), person("m2", "見本 花子", "みほん はなこ", "1970-05")],
    });
    expect(r.people).toEqual([]);
    expect(r.memberships.map((m) => [m.id, m.to])).toEqual([["ms-m1-shugiin", "2026-12-15"]]);
    expect(r.problems).toEqual([]);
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
    const ids = r.sources.map((s) => s.id);
    expect(ids).toContain("src-curated-departure-ms-m1-shugiin");
    // 一覧で確かめた日の出典は使わなくなるので残さない
    expect(ids).not.toContain(LIST);
  });

  it("あとから登録しても、前に終わらせた在職に反映する", () => {
    const first = run();
    const r = buildFormerMembers({
      prev: { people: first.people, memberships: first.memberships, sources: first.sources },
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
    expect(problem({ lastDay: "2026-12-18" })).toContain("より後");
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
    const currentPeople = [person("m2", "見本 花子", "みほん はなこ", "1970-05"), renamed];
    expect(run({ currentPeople }).problems).toEqual([
      expect.stringContaining("同じ人かもしれない"),
    ]);
    expect(run({ currentPeople, registered: [registration()] }).problems).toEqual([]);
    // まったく違う人が新しく載っただけなら止めない
    const stranger = person("m3", "例示 次郎", "れいじ じろう", "1980-03");
    expect(run({ currentPeople: [...currentPeople.slice(0, 1), stranger] }).problems).toEqual([]);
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
