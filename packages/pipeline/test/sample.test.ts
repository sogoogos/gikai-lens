import { canonicalJson, checkIntegrity, pageDataEntries } from "@gikai-lens/core";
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

  it("在職の終わり：出典があり、会派の所属と役職が在職のあとに続かないことを確かめる（決定事項35）", () => {
    const ended = ds.memberships.filter((m) => m.to !== null);
    // サンプルには、一覧から外れた人と、院を移った人（いまは参議院議員）を1人ずつ入れてある
    expect(ended).toHaveLength(2);
    const m = ended[0] as Membership;
    const withMembership = (next: Membership) =>
      checkIntegrity(
        { ...ds, memberships: ds.memberships.map((x) => (x.id === m.id ? next : x)) },
        SAMPLE_DATE,
      ).join("\n");
    const { end: _, ...noEnd } = m;
    expect(withMembership(noEnd)).toContain("その出典（end）がそろっていない");
    expect(withMembership({ ...m, to: null })).toContain("その出典（end）がそろっていない");
    expect(withMembership({ ...m, to: "2020-01-01" })).toContain("始まりの日より前");
    for (const to of [null, "2026-11-30"])
      expect(
        withMembership({
          ...m,
          affiliations: m.affiliations.map((a) => ({
            ...a,
            value: a.value ? { ...a.value, to } : null,
          })),
        }),
      ).toContain("在職の終わり（2026-11-15）より後に続く");

    // 役職：いまの役職を、在職が終わった人・別の院の人に付けると止める。党の代表者は国会議員でなくてもよい
    const moved = ended[1] as Membership;
    const roleFor = (kind: "committee" | "chamber" | "cabinet" | "party", personId: string) => {
      const role = ds.roles.find(
        (r) =>
          r.kind === kind &&
          (kind === "cabinet" || r.orgId?.includes("shugiin") || kind === "party"),
      );
      if (!role) throw new Error(`サンプルに ${kind} の役職がない`);
      return checkIntegrity(
        { ...ds, roles: ds.roles.map((r) => (r === role ? { ...r, personId } : r)) },
        SAMPLE_DATE,
      ).join("\n");
    };
    for (const kind of ["committee", "chamber", "cabinet"] as const)
      expect(roleFor(kind, m.personId), kind).toContain("の役職が続いている");
    // 衆議院から参議院へ移った人：衆議院の委員会の役職は続けられないが、内閣の役職はよい
    expect(roleFor("committee", moved.personId)).toContain("の役職が続いている");
    expect(roleFor("cabinet", moved.personId)).not.toContain("の役職が続いている");
    expect(roleFor("party", m.personId)).not.toContain("の役職が続いている");
  });

  it("在職が2つある人のページの中身は、在職の順番が違っても同じ（書き出す前と読み直したあとで更新日がずれない）", () => {
    const moved = ds.memberships.filter((m) => m.to !== null)[1] as Membership;
    const key = `member:${moved.personId}`;
    const reversed = { ...ds, memberships: [...ds.memberships].reverse() };
    expect(canonicalJson(pageDataEntries(reversed, SAMPLE_DATE).get(key))).toBe(
      canonicalJson(pageDataEntries(ds, SAMPLE_DATE).get(key)),
    );
  });

  it("議員の資金管理団体：人がいること、1人に1つ、届出先の都道府県があることを確かめる", () => {
    const org = (id: string, personId: string, prefCode: string | null) => ({
      id,
      personId,
      kind: "fund-management" as const,
      name: "架空会",
      filedWith: prefCode
        ? { kind: "prefecture" as const, prefCode }
        : { kind: "minister" as const },
      sourceId: ds.sources[0]?.id ?? "",
    });
    const errors = checkIntegrity(
      {
        ...ds,
        politicalOrganizations: [
          org("fund-org-m1", "m1", null),
          org("fund-org-m1-b", "m1", "01"),
          org("fund-org-m99999", "m99999", null),
        ],
      },
      SAMPLE_DATE,
    ).join("\n");
    expect(errors).toContain("人 m1 の資金管理団体が 2 つある");
    expect(errors).toContain("politicalOrganization fund-org-m99999: 人 m99999 がない");
  });

  it("収支報告書の読み取り結果：団体と人が合い、数値は照合が合ったものだけ、ほかは理由を書く", () => {
    const sourceId = ds.sources[0]?.id ?? "";
    const org = {
      id: "fund-org-m1",
      personId: "m1",
      kind: "fund-management" as const,
      name: "架空会",
      filedWith: { kind: "minister" as const },
      sourceId,
    };
    const base = {
      orgId: "fund-org-m1",
      personId: "m1",
      year: 2025,
      sourceId,
      checkedOn: SAMPLE_DATE,
    };
    const errors = checkIntegrity(
      {
        ...ds,
        politicalOrganizations: [org],
        fundReports: [
          { ...base, id: "r1", status: "ok" as const },
          { ...base, id: "r2", year: 2024, status: "mismatch" as const },
          {
            ...base,
            id: "r3",
            year: 2023,
            personId: "m2",
            status: "not-found" as const,
            note: "x",
          },
          {
            ...base,
            id: "r4",
            year: 2022,
            orgId: "fund-org-m9",
            status: "not-found" as const,
            note: "x",
          },
          {
            ...base,
            id: "r5",
            year: 2021,
            status: "not-collected" as const,
            note: "x",
            pdf: {
              sha256: "0".repeat(64),
              pages: 9,
              read: { summary: 2, expenditure: 6, income: [] },
            },
          },
        ],
      },
      SAMPLE_DATE,
    ).join("\n");
    expect(errors).toContain("fundReport r1: 照合が合ったのに数値か報告書の情報がない");
    expect(errors).toContain("fundReport r2: 照合が合っていない理由がない");
    expect(errors).toContain("fundReport r3: 人 m2 が団体の人 m1 と違う");
    expect(errors).toContain("fundReport r4: 団体 fund-org-m9 がない");
    expect(errors).toContain("fundReport r5: 報告書がないのに報告書の情報がある");
  });

  it("政党への所属（決定事項33）：人と政党があること、同じ人・政党のいまの所属が1つ、期間の向きを確かめる", () => {
    const pm = (personId: string, partyId: string, from: string, to: string | null) => ({
      personId,
      partyId,
      from,
      to,
      sourceId: ds.parties[0]?.memberListSourceIds[0] ?? "",
    });
    const errors = checkIntegrity(
      {
        ...ds,
        partyMemberships: [
          pm("m1", "party-a", "2026-01-01", null),
          pm("m1", "party-a", "2026-02-01", null),
          pm("m99999", "party-a", "2026-01-01", null),
          pm("m2", "party-zz", "2026-01-01", null),
          pm("m3", "party-a", "2026-03-01", "2026-02-01"),
        ],
      },
      SAMPLE_DATE,
    ).join("\n");
    expect(errors).toContain("同じ人・政党のいまの所属が2つある");
    expect(errors).toContain("人 m99999 がない");
    expect(errors).toContain("政党 party-zz がない");
    expect(errors).toContain("終わりの日が始まりの日より前");
  });

  it("サンプルの政党：代表者があり、1党は国会議員でない代表者。政党の一覧に載らない議員もいる（画面の確かめ用）", () => {
    for (const p of ds.parties) expect(p.leader.value).not.toBeNull();
    const leaderRoles = ds.roles.filter((r) => r.kind === "party");
    // 党の役職は代表者だけ（決定事項33）
    expect(new Set(leaderRoles.map((r) => r.title))).toEqual(new Set(["代表", "党首"]));
    expect(leaderRoles.length).toBe(ds.parties.length - 1);
    const current = ds.memberships.filter((m) => m.to === null);
    const inParty = new Set(
      ds.partyMemberships.filter((pm) => pm.to === null).map((pm) => pm.personId),
    );
    expect(current.some((m) => !inParty.has(m.personId))).toBe(true);
    expect(current.some((m) => inParty.has(m.personId))).toBe(true);
    // 政党の所属の変遷（一覧から消えた記録）もある
    expect(ds.partyMemberships.some((pm) => pm.to !== null)).toBe(true);
  });

  it("党の代表者（決定事項33）：いまの党の役職は党ごとに1つ、肩書きが代表者と同じ、代表者がない党に役職はない", () => {
    const leaderRole = ds.roles.find((r) => r.kind === "party" && r.to === null);
    if (!leaderRole?.orgId) throw new Error("サンプルに党の代表者の役職がない");
    const orgId = leaderRole.orgId;
    const errors = checkIntegrity(
      {
        ...ds,
        roles: [
          ...ds.roles,
          { ...leaderRole, id: "role-dup", personId: "m2" },
          { ...leaderRole, id: "role-title", orgId: "party-b", title: "架空の肩書き" },
        ],
      },
      SAMPLE_DATE,
    ).join("\n");
    expect(errors).toContain(`政党 ${orgId}: いまの党の役職（代表者）が 2人いる`);
    expect(errors).toContain("肩書き「架空の肩書き」が政党 party-b の代表者の肩書き");
    const noLeader = checkIntegrity(
      {
        ...ds,
        parties: ds.parties.map((p) =>
          p.id === orgId ? { ...p, leader: { ...p.leader, value: null } } : p,
        ),
      },
      SAMPLE_DATE,
    ).join("\n");
    expect(noLeader).toContain(`政党 ${orgId} の代表者がないのに、党の役職がある`);
  });

  it("政党の一覧に載っていない議員は、ページの中身にそのことを入れる（政党を取り込む前は入れない）", () => {
    const listed = new Set(
      ds.partyMemberships.filter((pm) => pm.to === null).map((pm) => pm.personId),
    );
    const unlisted = ds.memberships.find((m) => m.to === null && !listed.has(m.personId));
    const inParty = ds.memberships.find((m) => m.to === null && listed.has(m.personId));
    if (!unlisted || !inParty) throw new Error("サンプルに見本がない");
    const entries = pageDataEntries(ds, SAMPLE_DATE);
    expect(entries.get(`member:${unlisted.personId}`)).toMatchObject({
      partyUnlisted: { parties: ds.parties.length },
    });
    expect(entries.get(`member:${inParty.personId}`)).not.toHaveProperty("partyUnlisted");
    // 政党のデータがあれば、記録がない人にも空の記録を入れる（元議員のページも、取り込んだ日に更新日が進む）
    const noRecord = ds.people.find((p) => !ds.partyMemberships.some((pm) => pm.personId === p.id));
    if (!noRecord) throw new Error("サンプルに見本がない");
    expect(entries.get(`member:${noRecord.id}`)).toHaveProperty("partyMemberships", []);
    const before = pageDataEntries(
      {
        ...ds,
        parties: [],
        partyMemberships: [],
        roles: ds.roles.filter((r) => r.kind !== "party"),
      },
      SAMPLE_DATE,
    );
    expect(before.get(`member:${unlisted.personId}`)).not.toHaveProperty("partyUnlisted");
    expect(before.get(`member:${inParty.personId}`)).not.toHaveProperty("partyMemberships");
  });

  it("地図のページの中身は、小選挙区の議員の会派・氏名が変わると変わり、比例代表の議員が変わっても変わらない", () => {
    const mapOf = (d: typeof ds) => canonicalJson(pageDataEntries(d, SAMPLE_DATE).get("map"));
    const base = mapOf(ds);
    const kindOf = new Map(ds.districts.map((d) => [d.id, d.kind]));
    const current = ds.memberships.filter(
      (m) => m.chamberId === "kokkai-shugiin" && m.to === null && m.districtId.value,
    );
    const smd = current.find((m) => kindOf.get(m.districtId.value ?? "") === "single-member");
    // 比例代表の側は全員を書き換える（1人だけだと、ブロックごとにあとから入った1人が残る取り違えを見逃すため）
    const prs = current.filter((m) => kindOf.get(m.districtId.value ?? "") !== "single-member");
    if (!smd || prs.length === 0) throw new Error("サンプルに見本がない");
    const otherFaction = ds.factions.find(
      (f) =>
        f.chamberId === "kokkai-shugiin" &&
        f.id !== smd.affiliations.find((a) => a.value)?.value?.factionId,
    );
    if (!otherFaction) throw new Error("サンプルに見本がない");
    const withFaction = (targets: Membership[], factionId: string) => ({
      ...ds,
      memberships: ds.memberships.map((m) =>
        targets.some((t) => t.id === m.id)
          ? {
              ...m,
              affiliations: m.affiliations.map((a) =>
                a.value ? { ...a, value: { ...a.value, factionId } } : a,
              ),
            }
          : m,
      ),
    });
    const renamed = (targets: Membership[]) => ({
      ...ds,
      people: ds.people.map((p) =>
        targets.some((t) => t.personId === p.id)
          ? { ...p, name: { ...p.name, value: "架空 改名" } }
          : p,
      ),
    });
    expect(mapOf(withFaction([smd], otherFaction.id))).not.toBe(base);
    expect(mapOf(renamed([smd]))).not.toBe(base);
    expect(mapOf(withFaction(prs, otherFaction.id))).toBe(base);
    expect(mapOf(renamed(prs))).toBe(base);
  });

  it("人の ID が manifest の発番済みの最大の番号を超えたら、参照整合性のエラーにする", () => {
    expect(ds.manifest.lastPersonNumber).toBe(ds.people.length);
    const short = { ...ds, manifest: { ...ds.manifest, lastPersonNumber: ds.people.length - 1 } };
    expect(checkIntegrity(short, SAMPLE_DATE).join("\n")).toContain(
      `person m${ds.people.length}: manifest の lastPersonNumber`,
    );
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

  it("廃止された区と、比例復活の対応（落選した区・比例代表で当選した印）を確かめる", () => {
    const abolished = ds.districts.find((d) => d.abolished);
    if (!abolished) throw new Error("サンプルに廃止された区がない");
    // 廃止された区は区域を持たない
    const withMunis = ds.districts.map((d) =>
      d === abolished ? { ...d, municipalities: { ...d.municipalities, value: [] } } : d,
    );
    expect(checkIntegrity({ ...ds, districts: withMunis }, SAMPLE_DATE).join("\n")).toContain(
      "廃止された区に区域がある",
    );
    // 比例代表の当選人の「落選した小選挙区」に、比例代表で当選した落選者がいなければエラー
    const revival = ds.candidateResults.find((r) => r.lostInDistrictId);
    if (!revival) throw new Error("サンプルに比例復活がない");
    const other = ds.districts.find(
      (d) => d.parentId === revival.districtId && d.id !== revival.lostInDistrictId && !d.abolished,
    );
    const moved = ds.candidateResults.map((r) =>
      r === revival ? { ...r, lostInDistrictId: other?.id } : r,
    );
    expect(checkIntegrity({ ...ds, candidateResults: moved }, SAMPLE_DATE).join("\n")).toContain(
      "落選した小選挙区に、比例代表で当選した落選者がいない",
    );
  });

  it("党派の名前の数字はよいが、届出の名前の数字はエラーにする", () => {
    const [first, ...rest] = ds.candidateResults;
    if (!first) throw new Error("サンプルに候補者がない");
    const digitParty = { ...first, party: "架空７２党" };
    expect(checkIntegrity({ ...ds, candidateResults: [digitParty, ...rest] }, SAMPLE_DATE)).toEqual(
      [],
    );
    const digitName = { ...first, name: `${first.name}50` };
    expect(
      checkIntegrity({ ...ds, candidateResults: [digitName, ...rest] }, SAMPLE_DATE).join("\n"),
    ).toContain("「5」");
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
