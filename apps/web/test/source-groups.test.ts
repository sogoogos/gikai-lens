import type { Source } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { groupSources } from "../src/lib/source-groups.ts";

const src = (id: string, publisher: string, licenseId: string) =>
  ({ id, publisher, licenseId, title: id, url: "https://example.test/" }) as unknown as Source;

describe("データの出典の区分", () => {
  it("どの出典も1つの区分に入り、決まった順に並び、空の区分は出さない", () => {
    const list = [
      src("a", "架空県選挙管理委員会", "prefecture"),
      src("b", "衆議院", "shugiin"),
      src("c", "架空市", "municipality"),
      src("d", "架空の党", "party-site"),
      src("e", "衆議院", "shugiin"),
      src("src-office-areas-99999", "架空市", "law"),
    ];
    const groups = groupSources(list);
    expect(groups.map((g) => g.name)).toEqual([
      "衆議院",
      "都道府県の選挙管理委員会",
      "市区町村の条例（支所の受け持ち）",
      "政党の公式サイト",
      "そのほか",
    ]);
    expect(groups[0]?.sources.map((s) => s.id)).toEqual(["b", "e"]);
    expect(groups.flatMap((g) => g.sources)).toHaveLength(list.length);
  });
});
