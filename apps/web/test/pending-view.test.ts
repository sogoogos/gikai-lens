/**
 * 準備中（#162。総選挙のあと、議員個人のページができるまで）の議員を入れたデータで、議場とレンズの数え方を確かめる。
 * サンプルデータの写しで、衆議院の在職者4人を、生年・元官僚の両方が準備中／生年だけ準備中／元官僚だけ準備中／
 * 生年が「データなし」（準備中ではない）にする
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ratio } from "@gikai-lens/core";
import { loadDataset, writeDataset } from "@gikai-lens/core/node";
import type { LensPredicate } from "@gikai-lens/schema";
import { beforeAll, describe, expect, it, vi } from "vitest";

let view: typeof import("../src/lib/chamber-view.ts");
let data: typeof import("../src/lib/data.ts");
/** 在職の ID：両方・生年だけ・元官僚だけが準備中、生年がデータなし */
let both: string;
let birthOnly: string;
let exbOnly: string;
let noBirth: string;

beforeAll(async () => {
  const ds = await loadDataset(fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  const current = ds.memberships.filter((m) => m.chamberId === "kokkai-shugiin" && m.to === null);
  const [a, b, c, d] = current;
  if (!a || !b || !c || !d) throw new Error("サンプルデータに衆議院議員が足りない");
  const person = (id: string) => {
    const p = ds.people.find((x) => x.id === id);
    if (!p) throw new Error(`人がいない: ${id}`);
    return p;
  };
  const pa = person(a.personId);
  pa.birthDate = { value: null, sourceId: pa.birthDate.sourceId, pending: true };
  pa.exBureaucrat = { value: null, sourceId: pa.exBureaucrat.sourceId, pending: true };
  const pb = person(b.personId);
  pb.birthDate = { value: null, sourceId: pb.birthDate.sourceId, pending: true };
  pb.exBureaucrat = {
    value: { isExBureaucrat: false, organizations: [] },
    sourceId: pb.exBureaucrat.sourceId,
  };
  const pc = person(c.personId);
  pc.birthDate = { value: "1950-04-01", sourceId: pc.birthDate.sourceId };
  pc.exBureaucrat = { value: null, sourceId: pc.exBureaucrat.sourceId, pending: true };
  const pd = person(d.personId);
  pd.birthDate = { value: null, sourceId: pd.birthDate.sourceId };
  [both, birthOnly, exbOnly, noBirth] = [a.id, b.id, c.id, d.id];

  const dir = mkdtempSync(join(tmpdir(), "pending-"));
  await writeDataset(dir, ds);
  vi.stubEnv("GIKAI_DATA_DIR_ABS", dir);
  data = await import("../src/lib/data.ts");
  view = await import("../src/lib/chamber-view.ts");
  return () => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  };
});

function viewOf(predicate: LensPredicate) {
  const lens = view.lensesFor(data.shugiin).find((l) => l.predicate === predicate);
  if (!lens) throw new Error(`レンズがない: ${predicate}`);
  return view.buildChamberView(data.shugiin, lens);
}

const ids = (ms: { id: string }[]) => ms.map((m) => m.id);

describe("準備中の議員の数え方（#162）", () => {
  it("70歳以上：生年が準備中の人だけを、データなしのうちの準備中に数える", () => {
    const v = viewOf("age-70-plus");
    expect(v.tally.pending).toBe(2);
    expect(v.factions.reduce((n, f) => n + f.tally.pending, 0)).toBe(2);
    expect(ids(v.unknownPending).sort()).toEqual([both, birthOnly].sort());
    // 生年がデータなしの人は「そのほか」。準備中の人は「そのほか」に入らない
    expect(ids(v.unknownOther)).toContain(noBirth);
    expect(ids(v.unknownOther)).not.toContain(both);
    expect(ids(v.unknownOther)).not.toContain(birthOnly);
    // データなしは、準備中とそのほかを合わせた人数
    expect(v.unknownPending.length + v.unknownOther.length).toBe(v.tally.unknown);
    // 元官僚だけ準備中の人は、生年で判定できる
    const pendingSeats = v.seats.filter((s) => s.pending).map((s) => s.member?.membership.id);
    expect(pendingSeats.sort()).toEqual([both, birthOnly].sort());
    // 準備中の人がいるあいだは割合を出さない
    expect(ratio(v.tally)).toBeNull();
  });

  it("元官僚：元官僚が準備中の人だけを数える", () => {
    const v = viewOf("ex-bureaucrat");
    expect(v.tally.pending).toBe(2);
    expect(v.factions.reduce((n, f) => n + f.tally.pending, 0)).toBe(2);
    expect(ids(v.unknownPending).sort()).toEqual([both, exbOnly].sort());
  });

  it("準備中の値を使わないレンズでは、準備中の人はいない", () => {
    const v = viewOf("first-term");
    expect(v.tally.pending).toBe(0);
    expect(v.unknownPending).toEqual([]);
    expect(ratio(v.tally)).not.toBeNull();
    expect(v.seats.some((s) => s.pending)).toBe(false);
  });
});
