import { describe, expect, it } from "vitest";
import { chamberMoveRedirects } from "../src/lib/redirects.ts";

describe("院を移った人の、前の議員ページの URL の転送（決定事項2・35）", () => {
  const base = (id: string) => `/kokkai/${id.replace("kokkai-", "")}/`;
  const ms = (personId: string, chamber: string, from: string) => ({
    personId,
    chamberId: `kokkai-${chamber}`,
    from,
  });
  const memberships = [
    ms("m1", "shugiin", "2024-10-27"),
    ms("m1", "sangiin", "2028-07-26"),
    ms("m2", "shugiin", "2024-10-27"),
    // 同じ院に戻った人は、URL が変わらない
    ms("m3", "shugiin", "2024-10-27"),
    ms("m3", "shugiin", "2026-02-08"),
  ];
  const primary: Record<string, string> = {
    m1: "kokkai-sangiin",
    m2: "kokkai-shugiin",
    m3: "kokkai-shugiin",
  };

  it("前の院の URL（末尾の / の有無の両方）から、いまの院の URL へ 301 で転送する", () => {
    const people = [
      { id: "m1", slug: "m1-kaku-ichiro" },
      { id: "m2", slug: "m2-mihon-hanako" },
      { id: "m3", slug: "m3-reiji-jiro" },
    ];
    expect(chamberMoveRedirects(people, memberships, base, (id) => primary[id] ?? "")).toEqual([
      "/kokkai/shugiin/members/m1-kaku-ichiro/ /kokkai/sangiin/members/m1-kaku-ichiro/ 301",
      "/kokkai/shugiin/members/m1-kaku-ichiro /kokkai/sangiin/members/m1-kaku-ichiro/ 301",
    ]);
  });
});
