import type { Prefecture } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { prefTiles, shortPrefName, squareLayout } from "../src/lib/pref-tiles.ts";

const NAMES =
  "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(
    " ",
  );
const pref = (code: string, name: string): Prefecture => ({ code, name, sourceId: "src-x" });
const REAL = NAMES.map((n, i) => pref(String(i + 1).padStart(2, "0"), n));

describe("都道府県のタイル地図の配置", () => {
  it("実在の47都道府県は日本の形に並べ、タイルが重ならない", () => {
    const { tiles, cols, rows, geographic } = prefTiles(REAL);
    expect(geographic).toBe(true);
    expect(tiles).toHaveLength(47);
    const cells = tiles.flatMap((t) =>
      Array.from({ length: t.width }, (_, i) => `${t.col + i},${t.row}`),
    );
    expect(new Set(cells).size).toBe(cells.length);
    for (const t of tiles) {
      expect(t.col + t.width).toBeLessThanOrEqual(cols);
      expect(t.row).toBeLessThan(rows);
    }
    expect(tiles.find((t) => t.prefecture.code === "13")?.label).toBe("東京");
  });

  it("架空の県や、名前がコードと合わないときは単純な格子に並べる（実在の位置に置かない）", () => {
    const sample = ["A県", "B県", "C県", "D県", "E県", "F県", "G県"].map((n, i) =>
      pref(String(i + 1).padStart(2, "0"), n),
    );
    const r = prefTiles(sample);
    expect(r.geographic).toBe(false);
    expect(r.cols).toBe(6);
    expect(r.rows).toBe(2);
    expect(r.tiles.map((t) => [t.col, t.row])).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
      [0, 1],
    ]);
    expect(
      prefTiles(REAL.map((p) => (p.code === "13" ? { ...p, name: "架空都" } : p))).geographic,
    ).toBe(false);
  });

  it("タイルの短い名前", () => {
    expect(shortPrefName("北海道")).toBe("北海道");
    expect(shortPrefName("東京都")).toBe("東京");
    expect(shortPrefName("京都府")).toBe("京都");
    expect(shortPrefName("A県")).toBe("A");
  });
});

describe("タイルの中の小選挙区の四角の配置", () => {
  it("枠に入る、いちばん大きな四角で並べる", () => {
    // 2区：14の四角を1行に
    expect(squareLayout(2, 78, 36)).toEqual({ size: 14, cols: 2, rows: 1 });
    // 30区（東京）：枠に収まる大きさまで小さくする
    const tokyo = squareLayout(30, 78, 36);
    expect(tokyo.cols * tokyo.rows).toBeGreaterThanOrEqual(30);
    expect(tokyo.rows * (tokyo.size + 2) - 2).toBeLessThanOrEqual(36);
    expect(tokyo.cols * (tokyo.size + 2) - 2).toBeLessThanOrEqual(78);
    // 幅が2倍のタイル（北海道）は大きく並べられる
    expect(squareLayout(12, 178, 36).size).toBeGreaterThanOrEqual(squareLayout(12, 78, 36).size);
    expect(squareLayout(0, 78, 36)).toEqual({ size: 0, cols: 0, rows: 0 });
    // 行ごとの数をそろえる（北海道の12区は 6＋6）
    expect(squareLayout(12, 178, 36)).toEqual({ size: 14, cols: 6, rows: 2 });
  });
});
