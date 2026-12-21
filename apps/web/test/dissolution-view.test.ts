/**
 * 解散中の見せ方（決定事項47②③）を、サンプルデータの衆議院を解散中にして確かめる。
 * 解散したときの議員（解散の日に在職していた人。解散中に参議院へ移った人も入る）を、解散の日の所属で出し、
 * 郵便番号の対応表に断り書きを入れる
 */
import { fileURLToPath } from "node:url";
import type { Membership } from "@gikai-lens/schema";
import type { APIContext } from "astro";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dissolutionText, dissolvedCardText } from "../src/lib/dissolution.ts";
import type { PostalPayload } from "../src/lib/postal-lookup.ts";

const D = "2026-11-20";
let data: typeof import("../src/lib/data.ts");
let moved: Membership;
let payload: PostalPayload;

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  data = await import("../src/lib/data.ts");
  const sourceId = data.ds.sources[0]?.id ?? "";
  const first = data.currentMembers(data.shugiin).find((m) => m.districtId.value);
  if (!first) throw new Error("衆議院の議員がいない");
  moved = first;
  // 読み込んだデータを、その場で解散中にする（取り込みの形：院に解散の日、移った人の在職と会派は解散の日で終える）
  data.shugiin.dissolution = { date: D, sourceId };
  moved.to = D;
  moved.end = { sourceId, note: "衆議院の解散の日" };
  for (const a of moved.affiliations) if (a.value && a.value.to === null) a.value.to = D;
  const { GET } = await import("../src/pages/lookup/postal.json.ts");
  payload = (await (await GET({} as APIContext)).json()) as PostalPayload;
  return () => vi.unstubAllEnvs();
});

describe("解散中の院の議員", () => {
  it("議員を数える日は、解散中の院だけ解散の日", () => {
    expect(data.memberDateOf(data.shugiin)).toBe(D);
    const sangiin = data.get(data.chamberById, "kokkai-sangiin");
    expect(data.memberDateOf(sangiin)).toBe(data.refDate);
    expect(data.dissolutionOf(sangiin)).toBeNull();
    expect(data.dissolutionOf(data.shugiin)?.date).toBe(D);
  });

  it("解散の日で在職を終えた人も、解散したときの議員に入り、解散の日の会派で出る", () => {
    expect(data.currentMembers(data.shugiin).map((m) => m.id)).toContain(moved.id);
    expect(data.currentAffiliation(moved)?.to).toBe(D);
    expect(data.factionOf(moved)).not.toBeNull();
  });
});

describe("郵便番号の対応表", () => {
  it("解散中の院の断り書きと、カードに入れないことの説明が入る", () => {
    expect(payload.dissolved).toHaveLength(1);
    const d = payload.dissolved?.[0];
    expect(d?.chamber).toBe("衆議院");
    expect(d?.notice).toBe(dissolutionText("衆議院", D, "list"));
    expect(d?.notice).toContain("2026年11月20日に解散しました");
    expect(d?.card).toBe(dissolvedCardText("衆議院", D));
    expect(d?.source.url).toBe(data.resolveSource(data.shugiin.dissolution?.sourceId ?? "").url);
  });

  it("解散の日で在職を終えた人は、その区に、衆議院の在職の会派で載る", () => {
    const district = data.get(data.districtById, moved.districtId.value ?? "");
    const row = payload.districts.find((x) => x.url.endsWith(`/${district.slug}/`));
    const person = data.get(data.personById, moved.personId);
    const shown = row?.members.map((i) => payload.members[i]);
    const entry = shown?.find((m) => m?.name === person.name.value);
    expect(entry).toBeDefined();
    expect(entry?.factionName).toBe(data.factionOf(moved)?.name);
  });
});

describe("断り書きの文", () => {
  it("院の一覧・両院を並べるところ・議員のページ・カードで書き分ける", () => {
    expect(dissolutionText("衆議院", D, "list")).toBe(
      "衆議院は2026年11月20日に解散しました。解散したときの議員で、候補者の一覧ではありません。",
    );
    expect(dissolutionText("衆議院", D, "mixed")).toBe(
      "衆議院は2026年11月20日に解散しました。衆議院の議員は、解散したときの議員で、候補者の一覧ではありません。",
    );
    expect(dissolutionText("衆議院", D, "member")).toBe(
      "衆議院は2026年11月20日に解散しました。このページは解散したときの情報で、次の総選挙の候補者かどうかは載せていません。",
    );
    expect(dissolvedCardText("衆議院", D)).toBe(
      "衆議院は2026年11月20日に解散したので、衆議院の議員（解散したときの議員）はこの画像に入れていません。",
    );
  });
});
