/** 組織図（決定事項69）：内閣の役職を、名簿の役職の名前から府省庁ごとに分ける */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Role } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { cabinetView, placeOf, splitPosts } from "../src/lib/organization-view.ts";

const role = (id: string, title: string) => ({ id, title });
const view = (...titles: string[]) => cabinetView(titles.map((t, i) => role(`r${i + 1}`, t)));
const brief = (v: ReturnType<typeof view>) =>
  v.ministries.map((m) => [
    m.name,
    ...(["minister", "vice", "parliamentary"] as const).map((k) =>
      m[k].map((s) => `${s.role.id}:${s.title}${s.also.length > 0 ? `（${s.also}）` : ""}`),
    ),
  ]);

describe("役職の名前", () => {
  it("かっこの中の「、」では分けない", () => {
    expect(splitPosts("総務大臣、内閣府特命担当大臣（甲、乙）、丙担当")).toEqual([
      "総務大臣",
      "内閣府特命担当大臣（甲、乙）",
      "丙担当",
    ]);
  });

  it("副大臣・大臣政務官を、大臣と取り違えない。「〇〇担当」は府省庁を決めない", () => {
    expect(placeOf("財務大臣")).toEqual({ kind: "minister", ministry: "財務省" });
    expect(placeOf("財務副大臣")).toEqual({ kind: "vice", ministry: "財務省" });
    expect(placeOf("財務大臣政務官")).toEqual({ kind: "parliamentary", ministry: "財務省" });
    expect(placeOf("兼内閣府大臣政務官")).toEqual({ kind: "parliamentary", ministry: "内閣府" });
    expect(placeOf("内閣官房副長官")).toEqual({ kind: "deputy" });
    expect(placeOf("財務大臣補佐官")).toBeNull();
    expect(placeOf("防災担当")).toBeNull();
  });
});

describe("府省庁ごとの一覧", () => {
  it("兼ねる人は、それぞれの府省庁に載せ、先に書かれているほうに役職を全部書く", () => {
    expect(
      brief(
        view(
          "総務大臣、内閣府特命担当大臣（甲）、乙担当",
          "国家公安委員会委員長、内閣府特命担当大臣（丙）",
        ),
      ),
    ).toEqual([
      [
        "内閣府",
        [
          "r2:国家公安委員会委員長、内閣府特命担当大臣（丙）",
          "r1:内閣府特命担当大臣（甲）（総務省）",
        ],
        [],
        [],
      ],
      ["総務省", ["r1:総務大臣、内閣府特命担当大臣（甲）、乙担当（内閣府）"], [], []],
    ]);
  });

  it("内閣官房の人が府省庁も兼ねるときは、両方に載せる", () => {
    const v = view("内閣官房長官、内閣府特命担当大臣（甲）");
    expect(v.chief).toHaveLength(1);
    expect(brief(v)).toEqual([["内閣府", ["r1:内閣府特命担当大臣（甲）（内閣官房）"], [], []]]);
  });

  it("内閣官房の役職があとに書かれていても、内閣官房にも載せる", () => {
    const v = view(
      "財務副大臣、兼内閣総理大臣補佐官（架空担当）",
      "内閣総理大臣補佐官（別の担当）",
    );
    expect(v.advisor.map((s) => [s.role.id, s.title, s.also])).toEqual([
      ["r2", "内閣総理大臣補佐官（別の担当）", []],
      ["r1", "内閣総理大臣補佐官（架空担当）", ["財務省"]],
    ]);
    expect(brief(v)).toEqual([
      ["財務省", [], ["r1:財務副大臣、兼内閣総理大臣補佐官（架空担当）（内閣官房）"], []],
    ]);
  });

  it("どの府省庁にも入らない役職は、捨てずに分けておく", () => {
    const v = view("国務大臣", "架空担当");
    expect(v.others.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(v.ministries).toEqual([]);
  });

  it("いま載せている内閣の役職は、全員がどこかに出る（だれも抜けない）", () => {
    const path = fileURLToPath(new URL("../../../data/normalized/roles.json", import.meta.url));
    const roles = (JSON.parse(readFileSync(path, "utf8")) as Role[]).filter(
      (r) => r.kind === "cabinet",
    );
    const v = cabinetView(roles);
    const shown = new Set([
      ...[...v.pm, ...v.chief, ...v.deputy, ...v.advisor].map((s) => s.role.id),
      ...v.others.map((r) => r.id),
      ...v.ministries.flatMap((m) =>
        [...m.minister, ...m.vice, ...m.parliamentary].map((s) => s.role.id),
      ),
    ]);
    expect(shown.size).toBe(roles.length);
  });
});
