/** 図・表ごとの共有。サンプルデータ（架空）で確かめる */
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
const { chambers } = await import("../src/lib/data.ts");
const { electionsOf, electionView, hasTimeline, LABEL_NOTES, pastRoundsOf } = await import(
  "../src/lib/elections.ts"
);
const { electionSectionImages } = await import("../src/lib/election-images.ts");
const { populationSectionImages } = await import("../src/lib/population-images.ts");
const { populationViews } = await import("../src/lib/population-view.ts");
const { roundSectionImages } = await import("../src/lib/round-images.ts");
const { electionShares, populationShare, roundNumber, roundShares, wordShare } = await import(
  "../src/lib/section-share.ts"
);
const { wordSectionImages } = await import("../src/lib/words-card-image.ts");
const { wordPages } = await import("../src/lib/words.ts");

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

describe("ほかのページの図・表ごとの共有（決定事項82）", () => {
  const rounds = targets.flatMap((c) => electionsOf(c).map((e) => [c, e] as const));
  const pages = [
    {
      name: "各回の選挙の結果",
      shares: rounds.flatMap(([c, e]) =>
        Object.values(roundShares(c, e)).filter((x) => x !== null),
      ),
      images: rounds.flatMap(([c, e]) => roundSectionImages(c, e)),
    },
    {
      name: "国会議員と人口",
      shares: populationViews.map((v) => populationShare(v.chamber)),
      images: populationSectionImages(),
    },
    { name: "国会で出た言葉", shares: wordPages.map(wordShare), images: wordSectionImages() },
  ];

  it.each(pages)("$name：ボタンの画像が過不足なく作られ、出典・URL・架空の印が入る", (page) => {
    expect(page.images.length).toBeGreaterThan(0);
    expect(page.images.map((i) => i.file).sort()).toEqual(
      page.shares.map((s) => s.image.slice(1)).sort(),
    );
    expect(new Set(page.shares.map((s) => s.image)).size).toBe(page.shares.length);
    for (const { file, element } of page.images) {
      const text = textOf(element);
      const share = page.shares.find((s) => s.image === `/${file}`);
      expect(text, file).toContain("出典：");
      expect(text, file).toContain(share?.path);
      expect(text, file).toContain("サンプルデータ（架空）");
      expect(text, file).toMatch(/議会レンズが整形・抽出して作成|を加工して作成しました/);
      expect(text, file).not.toMatch(/undefined|NaN|null/);
    }
  });

  it("参議院の各回の人数の画像にも、参議院全体の構成ではないことを書く", () => {
    for (const [c, e] of rounds)
      for (const { file, element } of roundSectionImages(c, e).slice(0, 2))
        expect(textOf(element).includes("参議院全体の議席の構成ではありません"), file).toBe(
          c.slug === "sangiin",
        );
  });

  it("無所属・諸派などの区分の名前が出る表の画像には、その説明を書く", () => {
    for (const [c, e] of rounds)
      for (const { file, element } of roundSectionImages(c, e).slice(1, 3)) {
        const text = textOf(element);
        for (const [label, note] of Object.entries(LABEL_NOTES))
          expect(text.includes(`${label}：${note.text}`), `${file} ${label}`).toBe(
            text.replaceAll(`${label}：`, "").includes(label),
          );
      }
  });

  it("人口の画像には、加工して作成したことを書く（出典の決まり）", () => {
    for (const { element } of populationSectionImages())
      expect(textOf(element)).toContain("を加工して作成しました");
  });
});

describe("roundNumber", () => {
  it("回の番号を取り出す", () => {
    expect(roundNumber("第49回衆議院議員総選挙")).toBe("49");
    expect(roundNumber("サンプル総選挙（架空・第5回）")).toBe("5");
    expect(roundNumber("補欠選挙")).toBeNull();
  });
});
