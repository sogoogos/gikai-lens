/** 選挙の結果のページの、図・表ごとの共有。サンプルデータ（架空）で確かめる */
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
const { chambers } = await import("../src/lib/data.ts");
const { electionsOf, electionView, hasTimeline, pastRoundsOf } = await import(
  "../src/lib/elections.ts"
);
const { electionSectionImages } = await import("../src/lib/section-images.ts");
const { electionShares, roundNumber } = await import("../src/lib/section-share.ts");

const targets = chambers.filter((c) => c.slug && electionsOf(c).length > 0);
/** 画像に書く文字を、ぜんぶつなげる */
const textOf = (node: unknown): string => {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (!node || typeof node !== "object") return "";
  return textOf((node as { props: { children?: unknown } }).props.children);
};
const flat = (c: (typeof targets)[number]) =>
  Object.values(electionShares(c))
    .flat()
    .filter((x) => x !== null && x !== undefined);

describe("図・表ごとの共有（決定事項82）", () => {
  it("両院に、選挙の結果のページがある", () => {
    expect(targets.map((c) => c.slug).sort()).toEqual(["sangiin", "shugiin"]);
  });

  it.each(targets)("$name：「共有」のボタンの画像が、過不足なく作られる", (chamber) => {
    const wanted = flat(chamber).map((s) => s.image.slice(1));
    const made = electionSectionImages(chamber).map((i) => i.file);
    expect(new Set(wanted).size).toBe(wanted.length);
    expect([...made].sort()).toEqual([...wanted].sort());
  });

  it.each(targets)("$name：どの画像にも、出典・ページの URL・架空の印が入る", (chamber) => {
    for (const { file, element } of electionSectionImages(chamber)) {
      const text = textOf(element);
      expect(text, file).toContain("出典：");
      expect(text, file).toContain(`/kokkai/${chamber.slug}/elections/`);
      expect(text, file).toContain("サンプルデータ（架空）");
      expect(text, file).toContain("議会レンズが整形・抽出して作成");
      expect(text, file).not.toMatch(/undefined|NaN|null/);
    }
  });

  it("参議院の人数の画像には、参議院全体の構成ではないことを書く", () => {
    for (const chamber of targets) {
      const images = electionSectionImages(chamber).filter((i) =>
        /-(parties|table|status)\.png$/.test(i.file),
      );
      expect(images).toHaveLength(3);
      for (const { file, element } of images)
        expect(textOf(element).includes("参議院全体の議席の構成ではありません"), file).toBe(
          chamber.slug === "sangiin",
        );
    }
  });

  it("議席図の共有は、もっと古い回を含むすべての回にある。リンクの回の番号は重ならない", () => {
    const chamber = targets.find(hasTimeline);
    if (!chamber) throw new Error("議席の移り変わりのある院がない");
    const { rounds } = electionShares(chamber);
    const all = [...(pastRoundsOf(chamber)?.rounds ?? []), ...electionsOf(chamber)];
    // 名前に回の番号がなければ、執行日を使う
    expect(rounds.map((r) => r.kai)).toEqual(all.map((r) => roundNumber(r.name) ?? r.date));
    expect(new Set(rounds.map((r) => r.kai)).size).toBe(rounds.length);
    for (const r of rounds) expect(r.path).toContain(`?kai=${r.kai}#timeline`);
  });

  it("表の画像の党派ごとの人数を足すと、当選者の合計と同じになる（省くのは当選者のいない党派だけ）", () => {
    for (const chamber of targets) {
      const image = electionSectionImages(chamber).find((i) => i.file.endsWith("-table.png"));
      const text = textOf(image?.element);
      for (const v of electionsOf(chamber).map((e) => electionView(chamber, e))) {
        const shown = v.rows.filter((r) => (r.elected?.total ?? 0) > 0);
        for (const r of shown) expect(text).toContain(r.party);
        expect(shown.reduce((n, r) => n + (r.elected?.total ?? 0), 0)).toBe(v.total.total);
      }
    }
  });
});

describe("roundNumber", () => {
  it("回の番号を取り出す", () => {
    expect(roundNumber("第49回衆議院議員総選挙")).toBe("49");
    expect(roundNumber("サンプル総選挙（架空・第5回）")).toBe("5");
    expect(roundNumber("補欠選挙")).toBeNull();
  });
});
