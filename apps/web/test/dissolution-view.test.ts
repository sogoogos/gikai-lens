/**
 * 解散中の見せ方（決定事項47②③）を、サンプルデータの衆議院を解散中にして確かめる。
 * 解散したときの議員（解散の日に在職していた人。解散中に参議院へ移った人も入る）を、解散の日の所属で出し、
 * 郵便番号の対応表に断り書きを入れる
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset, writeDataset } from "@gikai-lens/core/node";
import type { Membership } from "@gikai-lens/schema";
import type { APIContext } from "astro";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dissolutionText, dissolvedCardText, movedRolesText } from "../src/lib/dissolution.ts";
import type { PostalPayload } from "../src/lib/postal-lookup.ts";

const D = "2026-11-20";
/** 移った人が参議院の議員になった日（解散の日より後） */
const JOINED = "2026-11-22";
let data: typeof import("../src/lib/data.ts");
let moved: Membership;
let sangiinOfMoved: Membership;
let payload: PostalPayload;
let urls: typeof import("../src/lib/urls.ts")["urls"];

beforeAll(async () => {
  // サンプルデータの写しを、取り込みと同じ形で解散中にする：院に解散の日、1人は解散中に参議院へ移った
  // （衆議院の在職と会派は解散の日で終え、衆議院の役職は除き、参議院の在職を足す）
  const ds = await loadDataset(fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  const sourceId = ds.sources[0]?.id ?? "";
  const shu = ds.chambers.find((c) => c.id === "kokkai-shugiin");
  const first = ds.memberships.find(
    (m) => m.chamberId === "kokkai-shugiin" && m.to === null && m.districtId.value,
  );
  const template = ds.memberships.find(
    (m) => m.chamberId === "kokkai-sangiin" && m.to === null && m.districtId.value,
  );
  if (!shu || !first || !template) throw new Error("サンプルデータに議員がいない");
  shu.dissolution = { date: D, sourceId };
  first.to = D;
  first.end = { sourceId, note: "衆議院の解散の日" };
  for (const a of first.affiliations) if (a.value && a.value.to === null) a.value.to = D;
  const last = template.affiliations.at(-1);
  if (!last?.value) throw new Error("参議院の会派がない");
  const joined: Membership = {
    ...template,
    id: `ms-${first.personId}-sangiin`,
    personId: first.personId,
    from: JOINED,
    affiliations: [{ ...last, value: { ...last.value, from: JOINED, to: null } }],
  };
  ds.memberships.push(joined);
  ds.roles = ds.roles.filter((r) => r.personId !== first.personId || r.kind === "cabinet");
  const dir = mkdtempSync(join(tmpdir(), "dissolved-"));
  await writeDataset(dir, ds);

  vi.stubEnv("GIKAI_DATA_DIR_ABS", dir);
  data = await import("../src/lib/data.ts");
  const byId = new Map(data.ds.memberships.map((m) => [m.id, m]));
  moved = data.get(byId, first.id);
  sangiinOfMoved = data.get(byId, joined.id);
  urls = (await import("../src/lib/urls.ts")).urls;
  const { GET } = await import("../src/pages/lookup/postal.json.ts");
  payload = (await (await GET({} as APIContext)).json()) as PostalPayload;
  return () => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  };
});

describe("解散中の院の議員", () => {
  it("議員を数える日は、解散中の院だけ解散の日", () => {
    expect(data.memberDateOf(data.shugiin)).toBe(D);
    const sangiin = data.get(data.chamberById, "kokkai-sangiin");
    expect(data.memberDateOf(sangiin)).toBe(data.refDate);
    expect(data.dissolutionOf(sangiin)).toBeNull();
    expect(data.dissolutionOf(data.shugiin)?.date).toBe(D);
  });

  it("移った人は、委員会と院の役職を載せていない人として数える（参議院には数えない）", () => {
    expect(data.movedAtDissolution(data.shugiin).map((m) => m.id)).toEqual([moved.id]);
    expect(data.movedAtDissolution(data.get(data.chamberById, "kokkai-sangiin"))).toEqual([]);
    expect(movedRolesText("衆議院", 1)).toBe(
      "解散のあいだにほかの院の議員になった1人の、衆議院の委員会と役職は載せていません。",
    );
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

  it("移った人は、衆議院の区には衆議院の会派で、参議院の区には参議院の会派で、別々に載る", () => {
    const person = data.get(data.personById, moved.personId);
    const entryIn = (m: Membership) => {
      const district = data.get(data.districtById, m.districtId.value ?? "");
      const row = payload.districts.find((x) => x.url === urls.district(district));
      return row?.members.map((i) => payload.members[i]).find((x) => x?.name === person.name.value);
    };
    // 人のいちばん新しい在職は参議院（直す前の作りでは、衆議院の区にも参議院の会派で載っていた）
    expect(data.primaryMembership(person.id).id).toBe(sangiinOfMoved.id);
    const shuFaction = data.factionOf(moved)?.name;
    const sanFaction = data.factionOf(sangiinOfMoved)?.name;
    expect(shuFaction).toBeDefined();
    expect(sanFaction).toBeDefined();
    expect(entryIn(moved)?.factionName).toBe(shuFaction);
    expect(entryIn(sangiinOfMoved)?.factionName).toBe(sanFaction);
    // 在職ごとに1件ずつ（人ごとに1件にまとめない）
    expect(payload.members.filter((x) => x.name === person.name.value)).toHaveLength(2);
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
