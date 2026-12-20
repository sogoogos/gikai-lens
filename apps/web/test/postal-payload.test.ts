/**
 * 配る対応表（/lookup/postal.json）の中身を、サンプルデータで確かめる。
 * わたしの代表カード（決定事項46）は、ここに書いた値と出典だけで画像を作る
 */
import { fileURLToPath } from "node:url";
import type { APIContext } from "astro";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { type PostalPayload, UNLISTED_TEXT } from "../src/lib/postal-lookup.ts";

let payload: PostalPayload;
let data: typeof import("../src/lib/data.ts");

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  data = await import("../src/lib/data.ts");
  // サンプルの出典は発行者と取得日がほとんど同じなので、出典ごとに違う発行者にして、抜けが分かるようにする
  for (const s of data.ds.sources) s.publisher = `発行者 ${s.id}`;
  const { GET } = await import("../src/pages/lookup/postal.json.ts");
  payload = (await (await GET({} as APIContext)).json()) as PostalPayload;
  return () => vi.unstubAllEnvs();
});

describe("対応表の議員の値と出典", () => {
  const personOf = (url: string) => {
    const id = /\/members\/(m\d+)-/.exec(url)?.[1] ?? "";
    return { id, person: data.get(data.personById, id), m: data.primaryMembership(id) };
  };

  it("会派・政党・当選回数が、データの値と合う", () => {
    expect(payload.members.length).toBeGreaterThan(100);
    for (const x of payload.members) {
      const { id, m } = personOf(x.url);
      const parties = data.partiesOf(id, null).map((p) => p.party.name);
      expect(x.factionName).toBe(data.factionOf(m)?.name ?? "データなし");
      expect(x.party).toBe(parties.length > 0 ? parties.join("・") : UNLISTED_TEXT);
      expect(x.unlisted ?? false).toBe(parties.length === 0);
      expect(x.times.startsWith(`${m.timesElected.value}回`)).toBe(true);
    }
  });

  it("出している値の出典（発行者と取得日）が、すべて入っている", () => {
    for (const x of payload.members) {
      const { id, person, m } = personOf(x.url);
      const affiliation = data.currentAffiliation(m);
      const ids = [
        person.name.sourceId,
        person.nameKana.sourceId,
        m.districtId.sourceId,
        m.timesElected.sourceId,
        m.affiliations.find((a) => a.value === affiliation)?.sourceId,
        data.factionOf(m)?.sourceId,
        ...data.partiesOf(id, null).map((p) => p.membership.sourceId),
      ].filter((s) => s !== undefined);
      const key = (s: { publisher: string; retrievedAt: string }) =>
        `${s.publisher} ${s.retrievedAt}`;
      const listed = x.src.map((i) => payload.memberSources[i]).filter((s) => s !== undefined);
      expect(new Set(listed.map(key))).toEqual(new Set(ids.map((s) => key(data.resolveSource(s)))));
    }
  });

  it("参議院の比例代表（全国）の人数と、その出典が入っている", () => {
    const national = data.ds.districts.find((d) => d.kind === "councillor-national-pr");
    const sangiin = data.get(data.chamberById, national?.chamberId ?? "");
    const members = data.currentMembers(sangiin).filter((m) => m.districtId.value === national?.id);
    expect(members.length).toBeGreaterThan(0);
    expect(payload.nationalPr?.members).toBe(members.length);
    expect(payload.nationalPr?.src.length).toBeGreaterThan(0);
  });
});
