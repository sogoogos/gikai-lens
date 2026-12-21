/**
 * 解散中の見せ方（決定事項47②）のうち、ページの中身（ページの更新日のもと）と整合性の検査を、サンプルデータで確かめる。
 * 解散中は、解散したときの議員（解散の日に在職していた人）を、解散の日の所属で出し、断り書きを出すページの更新日を進める
 */
import { checkIntegrity, currentMemberships, memberDate, pageDataEntries } from "@gikai-lens/core";
import type { Dataset, Membership } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { generateSampleDataset, SAMPLE_DATE } from "../src/sample/generate.ts";

const SHU = "kokkai-shugiin";
/** 解散の日（基準日より前） */
const D = "2026-11-20";

/** 衆議院を解散中にし、1人を「解散中に参議院へ移った人」と同じく、解散の日で在職を終えたデータ */
function dissolvedSample(): { ds: Dataset; moved: Membership; sourceId: string } {
  const ds = generateSampleDataset();
  const sourceId = ds.sources[0]?.id ?? "";
  const shu = ds.chambers.find((c) => c.id === SHU);
  if (!shu) throw new Error("衆議院がない");
  const moved = currentMemberships(ds, SHU, SAMPLE_DATE)[0];
  if (!moved) throw new Error("衆議院の議員がいない");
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
