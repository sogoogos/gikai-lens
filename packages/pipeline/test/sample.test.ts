import { checkIntegrity } from "@gikai-lens/core";
import { updatePageLastmod } from "@gikai-lens/core/node";
import { District, Membership, Person, PostalTable } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { generateSampleDataset, SAMPLE_DATE } from "../src/sample/generate.ts";

const ds = generateSampleDataset();

describe("サンプルデータ生成器", () => {
  it("スキーマに合う", () => {
    for (const p of ds.people) expect(Person.safeParse(p).success).toBe(true);
    for (const m of ds.memberships) expect(Membership.safeParse(m).success).toBe(true);
    for (const d of ds.districts) expect(District.safeParse(d).success).toBe(true);
    for (const t of ds.postal) expect(PostalTable.safeParse(t).success).toBe(true);
  });

  it("参照整合性のエラーがない", () => {
    expect(checkIntegrity(ds, SAMPLE_DATE)).toEqual([]);
  });

  it("候補者の名前・党派に本名の括弧書きや読めない字があれば、参照整合性のエラーにする", () => {
    const [first, ...rest] = ds.candidateResults;
    if (!first) throw new Error("サンプルに候補者がない");
    const withRealName = { ...first, name: `${first.name}(見本 花子)` };
    expect(
      checkIntegrity({ ...ds, candidateResults: [withRealName, ...rest] }, SAMPLE_DATE).join("\n"),
    ).toContain("入るはずのない字（「(」・「)」）");
    const unreadable = { ...first, party: `（${String.fromCodePoint(0xfffd)}党）` };
    expect(
      checkIntegrity({ ...ds, candidateResults: [unreadable, ...rest] }, SAMPLE_DATE).join("\n"),
    ).toContain("U+FFFD");
    const control = { ...first, name: `${first.name}${String.fromCodePoint(0)}` };
    expect(
      checkIntegrity({ ...ds, candidateResults: [control, ...rest] }, SAMPLE_DATE).join("\n"),
    ).toContain("U+0000");
    // 本人届出の党派の外側の括弧はよい
    const bracketParty = { ...first, party: "（無所属）" };
    expect(
      checkIntegrity({ ...ds, candidateResults: [bracketParty, ...rest] }, SAMPLE_DATE),
    ).toEqual([]);
  });

  it("毎回同じ結果になる", () => {
    expect(generateSampleDataset()).toEqual(ds);
  });

  it("sample モードで、出典はすべてサンプル", () => {
    expect(ds.manifest.mode).toBe("sample");
    for (const s of ds.sources) {
      expect(s.id.startsWith("src-sample-")).toBe(true);
      expect(new URL(s.url).hostname).toBe("example.com");
    }
  });

  const areas = ds.postal.flatMap((t) => t.areas);

  it("郵便番号は実在しない 000 で始まる番号だけ", () => {
    for (const a of areas) expect(a.postalCode.startsWith("000")).toBe(true);
  });

  it("候補が複数になる郵便番号と、町域で確定する郵便番号の両方を含む", () => {
    const smdCount = (ids: string[]) => ids.filter((id) => /^shugiin-\d{2}-\d+$/.test(id)).length;
    expect(areas.some((a) => smdCount(a.districtIds) > 1 && a.ambiguity !== undefined)).toBe(true);
    expect(areas.some((a) => smdCount(a.districtIds) === 1)).toBe(true);
  });

  it("衆院の在職者数は定数以下", () => {
    const n = ds.memberships.filter((m) => m.chamberId === "kokkai-shugiin").length;
    expect(n).toBeLessThanOrEqual(465);
  });

  it("ページ更新日は内容が変わったページだけ進む", () => {
    const first = updatePageLastmod({}, ds, SAMPLE_DATE, "2026-12-01");
    const same = updatePageLastmod(first, ds, SAMPLE_DATE, "2026-12-02");
    expect(same).toEqual(first);
    const person = ds.people[0];
    if (!person) throw new Error();
    const withoutTags = {
      ...ds,
      people: [{ ...person, selfReportedTags: [] }, ...ds.people.slice(1)],
    };
    const tag = {
      text: "防災",
      reportedAt: "2026-12-01",
      reporter: { office: "x" },
      verification: { method: "email" as const, verifiedAt: "2026-12-01" },
    };
    const withTag = {
      ...ds,
      people: [{ ...person, selfReportedTags: [tag] }, ...ds.people.slice(1)],
    };
    const base = updatePageLastmod({}, withoutTags, SAMPLE_DATE, "2026-12-01");
    const next = updatePageLastmod(base, withTag, SAMPLE_DATE, "2026-12-02");
    const changedKeys = Object.keys(next).filter((k) => next[k]?.updatedAt === "2026-12-02");
    expect(changedKeys).toEqual([`member:${person.id}`]);
  });
});
