/**
 * 解散中の見せ方（決定事項47②）のうち、ページの中身（ページの更新日のもと）と整合性の検査を、サンプルデータで確かめる。
 * 解散中は、解散したときの議員（解散の日に在職していた人）を、解散の日の所属で出し、断り書きを出すページの更新日を進める
 */
import {
  checkIntegrity,
  currentFactions,
  currentMemberships,
  endedAtDissolution,
  memberDate,
  pageDataEntries,
} from "@gikai-lens/core";
import type { Dataset, Membership } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { generateSampleDataset, SAMPLE_DATE } from "../src/sample/generate.ts";

const SHU = "kokkai-shugiin";
/** 解散の日（基準日より前） */
const D = "2026-11-20";

/** 衆議院を解散中にしただけのデータ（だれも移っていない） */
function dissolvedOnly(): Dataset {
  const ds = generateSampleDataset();
  const sourceId = ds.sources[0]?.id ?? "";
  return {
    ...ds,
    chambers: ds.chambers.map((c) =>
      c.id === SHU ? { ...c, dissolution: { date: D, sourceId } } : c,
    ),
  };
}

/**
 * 衆議院を解散中にし、小選挙区の1人を「解散中に参議院へ移った人」と同じく、解散の日で在職を終えたデータ
 * （参議院の在職は足していない。ページの中身は、どちらの院かを在職ごとに見るので要らない）
 */
function dissolvedSample(): { ds: Dataset; moved: Membership; sourceId: string } {
  const ds = generateSampleDataset();
  const sourceId = ds.sources[0]?.id ?? "";
  const smd = new Set(ds.districts.filter((d) => d.kind === "single-member").map((d) => d.id));
  const moved = currentMemberships(ds, SHU, SAMPLE_DATE).find((m) =>
    smd.has(m.districtId.value ?? ""),
  );
  if (!moved) throw new Error("衆議院の小選挙区の議員がいない");
  const ended: Membership = {
    ...moved,
    to: D,
    end: { sourceId, note: "衆議院の解散の日" },
    affiliations: moved.affiliations.map((a) =>
      a.value && a.value.to === null ? { ...a, value: { ...a.value, to: D } } : a,
    ),
  };
  return {
    ds: {
      ...ds,
      chambers: ds.chambers.map((c) =>
        c.id === SHU ? { ...c, dissolution: { date: D, sourceId } } : c,
      ),
      memberships: ds.memberships.map((m) => (m.id === moved.id ? ended : m)),
      // 取り込み（endAtDissolution）と同じく、移った人の衆議院の役職は除く
      roles: ds.roles.filter((r) => r.personId !== moved.personId),
    },
    moved: ended,
    sourceId,
  };
}

describe("議員を数える日（決定事項47②）", () => {
  it("解散の日で終えた在職（移った人）は、終わりの日が解散の日で、出典が国会会期一覧のものだけ", () => {
    const { ds, moved, sourceId } = dissolvedSample();
    const shu = ds.chambers.find((c) => c.id === SHU);
    if (!shu) throw new Error("衆議院がない");
    expect(endedAtDissolution(ds, shu).map((m) => m.id)).toEqual([moved.id]);
    // ふつうに議員一覧から外れた人（解散の日でも、出典が違う）と、解散の日でない日に終えた人は入らない
    const other = ds.memberships.find((m) => m.chamberId === SHU && m.to === null);
    if (!other) throw new Error("衆議院の議員がいない");
    const variants: Membership[] = [
      { ...other, to: D, end: { sourceId: "src-list" } },
      { ...other, to: "2026-11-19", end: { sourceId } },
    ];
    for (const v of variants)
      expect(
        endedAtDissolution(
          { memberships: ds.memberships.map((m) => (m.id === other.id ? v : m)) },
          shu,
        ).map((m) => m.id),
      ).toEqual([moved.id]);
    // 解散していない院・ほかの院には、ない
    expect(endedAtDissolution(ds, { id: SHU })).toEqual([]);
    expect(endedAtDissolution(ds, { id: "kokkai-sangiin", dissolution: shu.dissolution })).toEqual(
      [],
    );
  });

  it("解散中の院は解散の日、そうでなければ基準日", () => {
    expect(memberDate({ dissolution: { date: D, sourceId: "s" } }, SAMPLE_DATE)).toBe(D);
    expect(memberDate({}, SAMPLE_DATE)).toBe(SAMPLE_DATE);
  });

  it("解散の日に在職していた人は、解散の日で在職を終えた人も入る", () => {
    const { ds, moved } = dissolvedSample();
    const shu = ds.chambers.find((c) => c.id === SHU);
    if (!shu) throw new Error("衆議院がない");
    const atD = currentMemberships(ds, SHU, memberDate(shu, SAMPLE_DATE));
    expect(atD.map((m) => m.id)).toContain(moved.id);
    // 基準日で数えると、移った人が抜ける
    expect(currentMemberships(ds, SHU, SAMPLE_DATE).map((m) => m.id)).not.toContain(moved.id);
  });
});

describe("ページの中身（ページの更新日のもと）", () => {
  it("解散していなければ、これまでと同じ中身（更新日を進めない）", () => {
    const ds = generateSampleDataset();
    const a = pageDataEntries(ds, SAMPLE_DATE);
    // 解散の項目を持たない院の記録で作り直しても、同じ
    const b = pageDataEntries(
      { ...ds, chambers: ds.chambers.map(({ dissolution: _, ...c }) => c) },
      SAMPLE_DATE,
    );
    expect([...b]).toEqual([...a]);
    expect(JSON.stringify([...a])).not.toContain("dissolution");
    expect(Array.isArray(a.get("map"))).toBe(true);
  });

  it("解散した晩は、断り書きを出すページの中身が変わる。選挙の結果・郵便番号・参議院の院のページは変わらない", () => {
    const base = generateSampleDataset();
    const { ds, moved } = dissolvedSample();
    const before = pageDataEntries(base, SAMPLE_DATE);
    const after = pageDataEntries(ds, SAMPLE_DATE);
    const changed = new Set(
      [...after]
        .filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before.get(k)))
        .map(([k]) => k),
    );
    expect(changed).toContain(`chamber:${SHU}`);
    expect(changed).toContain("map");
    for (const prefix of ["district:", "faction:", "committee:", "prefecture:", "party:"])
      expect([...changed].some((k) => k.startsWith(prefix))).toBe(true);
    // 解散したときの議員（在職が続いている人）のページ
    const serving = ds.memberships.find(
      (m) => m.chamberId === SHU && m.to === null && m.personId !== moved.personId,
    );
    expect(changed).toContain(`member:${serving?.personId}`);
    expect(changed).not.toContain("chamber:kokkai-sangiin");
    expect(changed).not.toContain("postal");
    expect([...changed].some((k) => k.startsWith("election"))).toBe(false);
    // 参議院の区・会派・委員会のページは変わらない
    const sangiinKeys = [...changed].filter(
      (k) =>
        (k.startsWith("district:") || k.startsWith("faction:") || k.startsWith("committee:")) &&
        !k.includes("shugiin"),
    );
    expect(sangiinKeys).toEqual([]);
  });

  it("だれも移っていない解散：断り書きを出すページだけ変わる", () => {
    const base = generateSampleDataset();
    const ds = dissolvedOnly();
    const before = pageDataEntries(base, SAMPLE_DATE);
    const after = pageDataEntries(ds, SAMPLE_DATE);
    const changed = (k: string) => JSON.stringify(after.get(k)) !== JSON.stringify(before.get(k));
    const keys = [...after.keys()];
    const shuDistricts = base.districts.filter((d) => d.chamberId === SHU);
    // 変わる：衆議院の院・会派・委員会・いまの区、都道府県、地図、衆議院の議員がいる政党、解散したときの議員のページ
    expect(changed(`chamber:${SHU}`)).toBe(true);
    // 廃止された区も、選挙の結果の説明（「解散したときの議員」）が変わる
    for (const d of shuDistricts) expect(changed(`district:${d.id}`)).toBe(true);
    expect(shuDistricts.some((d) => d.abolished)).toBe(true);
    for (const f of base.factions.filter((x) => x.chamberId === SHU))
      expect(changed(`faction:${f.id}`)).toBe(true);
    for (const c of base.committees.filter((x) => x.chamberId === SHU)) {
      expect(changed(`committee:${c.id}`)).toBe(true);
      // だれも移っていなければ、移った人の数は入れない
      expect(after.get(`committee:${c.id}`)).not.toHaveProperty("movedAtDissolution");
    }
    for (const k of keys.filter((x) => x.startsWith("prefecture:"))) expect(changed(k)).toBe(true);
    expect(changed("map")).toBe(true);
    const shuNow = new Set(currentMemberships(base, SHU, SAMPLE_DATE).map((m) => m.personId));
    for (const party of base.parties) {
      const inParty = base.partyMemberships.some(
        (pm) => pm.partyId === party.id && pm.to === null && shuNow.has(pm.personId),
      );
      expect(changed(`party:${party.id}`)).toBe(inParty);
    }
    // 衆議院の議員がいない党のページは変わらない（サンプルにはないので、1つの党から衆議院の人を除いて確かめる）
    const target = base.parties[0]?.id ?? "";
    const strip = (x: Dataset): Dataset => ({
      ...x,
      partyMemberships: x.partyMemberships.filter(
        (pm) => pm.partyId !== target || !shuNow.has(pm.personId),
      ),
    });
    expect(JSON.stringify(pageDataEntries(strip(ds), SAMPLE_DATE).get(`party:${target}`))).toBe(
      JSON.stringify(pageDataEntries(strip(base), SAMPLE_DATE).get(`party:${target}`)),
    );
    for (const p of base.people) {
      const latest = base.memberships
        .filter((m) => m.personId === p.id)
        .sort((a, b) => (a.from < b.from ? 1 : -1))[0];
      // 在職が続いている衆議院の議員だけ。元議員と参議院の議員のページは変わらない
      expect(changed(`member:${p.id}`)).toBe(latest?.chamberId === SHU && latest.to === null);
    }
    expect(base.people.some((p) => !changed(`member:${p.id}`) && !shuNow.has(p.id))).toBe(true);
    // 変わらない：参議院のページ、選挙の結果、郵便番号
    for (const k of keys.filter((x) => !x.startsWith("member:") && !x.startsWith("party:"))) {
      if (k.includes("sangiin") || k.startsWith("election") || k === "postal")
        expect(changed(k)).toBe(false);
    }
  });

  it("移った人のいる解散：会派・都道府県・地図の中身に、移った人が解散の日の会派で入る", () => {
    const { ds, moved } = dissolvedSample();
    const entries = pageDataEntries(ds, SAMPLE_DATE);
    const factionId = moved.affiliations.at(-1)?.value?.factionId ?? "";
    const faction = entries.get(`faction:${factionId}`) as { members: { personId: string }[] };
    expect(faction.members.map((m) => m.personId)).toContain(moved.personId);
    const district = ds.districts.find((d) => d.id === moved.districtId.value);
    const pref = entries.get(`prefecture:${district?.prefCodes[0]}`) as {
      districts: { id: string; members: { personId: string; factionId: string | null }[] }[];
    };
    expect(pref.districts.find((d) => d.id === district?.id)?.members).toContainEqual(
      expect.objectContaining({ personId: moved.personId, factionId }),
    );
    const map = entries.get("map") as {
      prefectures: { smdMembers: { districtId: string; member: { personId: string } | null }[] }[];
    };
    const square = map.prefectures
      .flatMap((p) => p.smdMembers)
      .find((x) => x.districtId === district?.id);
    expect(square?.member?.personId).toBe(moved.personId);
  });

  it("移った人のいる解散：衆議院のどの委員会のページにも、移った人の数を入れる（役職を載せていない断り書きが出るため）", () => {
    const { ds } = dissolvedSample();
    const entries = pageDataEntries(ds, SAMPLE_DATE);
    for (const c of ds.committees) {
      const e = entries.get(`committee:${c.id}`);
      if (c.chamberId === SHU) expect(e).toHaveProperty("movedAtDissolution", 1);
      else expect(e).not.toHaveProperty("movedAtDissolution");
    }
  });

  it("移った人だけが衆議院の議員だった党も、解散の日の議員がいる党として断り書きを入れる", () => {
    const { ds, moved } = dissolvedSample();
    const target = ds.parties[0]?.id ?? "";
    const shuIds = new Set(
      ds.memberships.filter((m) => m.chamberId === SHU).map((m) => m.personId),
    );
    // この党の衆議院の議員を、移った人だけにする
    const only: Dataset = {
      ...ds,
      partyMemberships: [
        ...ds.partyMemberships.filter((pm) => pm.partyId !== target || !shuIds.has(pm.personId)),
        {
          personId: moved.personId,
          partyId: target,
          from: "2025-01-01",
          to: null,
          sourceId: ds.sources[0]?.id ?? "",
        },
      ],
    };
    expect(pageDataEntries(only, SAMPLE_DATE).get(`party:${target}`)).toHaveProperty("dissolved");
  });

  it("院のページの議員は、解散の日の議員（解散の日で在職を終えた人を含む）", () => {
    const { ds, moved } = dissolvedSample();
    const chamber = pageDataEntries(ds, SAMPLE_DATE).get(`chamber:${SHU}`) as {
      members: { membership: Membership }[];
    };
    expect(chamber.members.map((m) => m.membership.id)).toContain(moved.id);
  });
});

describe("整合性の検査", () => {
  it("解散したサンプルでも通る", () => {
    expect(checkIntegrity(dissolvedSample().ds, SAMPLE_DATE)).toEqual([]);
  });

  it("総選挙のあと、いまの在職に当選した回がなくても、前の在職の記録で新しい選挙の結果を食い違いとみない", () => {
    const ds = generateSampleDataset();
    const latest = ds.elections
      .filter((e) => e.chamberId === SHU && e.kind === "general")
      .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const winners = new Set(
      ds.candidateResults.flatMap((r) =>
        r.electionId === latest?.id && r.elected && r.personId ? [r.personId] : [],
      ),
    );
    const i = ds.memberships.findIndex(
      (m) =>
        winners.has(m.personId) &&
        m.chamberId === SHU &&
        m.to === null &&
        m.electedIn?.value?.some((t) => "term" in t && t.term === Number(latest?.slug)),
    );
    const now = ds.memberships[i];
    if (!latest || !now?.electedIn?.value) throw new Error("サンプルデータに当選した議員がいない");
    // 前の任期の記録（直近の総選挙の回は入っていない）と、当選した回のない、いまの在職
    const terms = now.electedIn.value.filter(
      (t) => !("term" in t) || t.term !== Number(latest.slug),
    );
    const old = {
      ...now,
      id: `${now.id}-old`,
      from: "2020-01-01",
      to: "2020-12-31",
      electedIn: {
        ...now.electedIn,
        value: terms.length > 0 ? terms : [{ term: 1, via: "general" as const }],
      },
    };
    const { electedIn: _, ...pending } = now;
    const clash = (memberships: Dataset["memberships"]) =>
      checkIntegrity({ ...ds, memberships }, SAMPLE_DATE).filter((e) =>
        e.includes("当選した回と食い違う"),
      );
    const rest = ds.memberships.filter((_m, j) => j !== i);
    expect(clash([...rest, old, pending])).toEqual([]);
    // いまの在職の記録なら、食い違いとして止める
    expect(clash([...rest, { ...old, id: now.id, from: now.from, to: null }])).not.toEqual([]);
  });

  it("なくなった会派は、いまの会派に入れない", () => {
    const ds = generateSampleDataset();
    const [f] = ds.factions.filter((x) => x.chamberId === SHU);
    if (!f) throw new Error("サンプルデータに会派がない");
    const closed = { ...f, id: `${f.id}-old`, slug: `${f.slug}-old`, validTo: D };
    const factions = [...ds.factions, closed];
    expect(currentFactions({ factions }, SHU)).toEqual(currentFactions(ds, SHU));
    const key = `chamber:${SHU}`;
    expect(pageDataEntries({ ...ds, factions }, SAMPLE_DATE).get(key)).toEqual(
      pageDataEntries(ds, SAMPLE_DATE).get(key),
    );
  });

  it("「最近の変更」の解散の日が、確かめた日より後なら止める", () => {
    const { ds } = dissolvedSample();
    const source = {
      url: "https://example.com/kaiki",
      title: "国会会期一覧",
      publisher: "衆議院",
      retrievedAt: D,
      licenseId: "sample" as const,
    };
    const last = ds.changes.at(-1)?.date ?? D;
    const ok = { kind: "dissolution" as const, date: last, source, chamberId: SHU, dissolvedOn: D };
    expect(checkIntegrity({ ...ds, changes: [...ds.changes, ok] }, SAMPLE_DATE)).toEqual([]);
    const bad = { ...ok, dissolvedOn: "2099-01-01" };
    expect(
      checkIntegrity({ ...ds, changes: [...ds.changes, bad] }, SAMPLE_DATE).join(""),
    ).toContain("解散の日 2099-01-01 が、確かめた日より後");
  });
});
