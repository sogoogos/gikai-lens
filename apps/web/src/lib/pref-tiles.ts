/**
 * 都道府県のタイル地図の配置。47の都道府県を、日本のおおよその位置に同じ大きさの四角で並べる（[列, 行, 幅]）。
 * 実在の都道府県（コードと名前が合うもの）だけに使い、架空のサンプルデータでは単純な格子に並べる
 * （架空の県を実在の位置に置かないため）。
 */
import type { Prefecture } from "@gikai-lens/schema";

const TILES: Record<string, [col: number, row: number, name: string, width?: number]> = {
  "01": [11, 0, "北海道", 2],
  "02": [12, 1, "青森県"],
  "05": [11, 2, "秋田県"],
  "03": [12, 2, "岩手県"],
  "06": [11, 3, "山形県"],
  "04": [12, 3, "宮城県"],
  "17": [8, 4, "石川県"],
  "16": [9, 4, "富山県"],
  "15": [10, 4, "新潟県"],
  "07": [11, 4, "福島県"],
  "32": [3, 5, "島根県"],
  "31": [4, 5, "鳥取県"],
  "28": [5, 5, "兵庫県"],
  "26": [6, 5, "京都府"],
  "18": [7, 5, "福井県"],
  "21": [8, 5, "岐阜県"],
  "20": [9, 5, "長野県"],
  "10": [10, 5, "群馬県"],
  "09": [11, 5, "栃木県"],
  "08": [12, 5, "茨城県"],
  "35": [2, 6, "山口県"],
  "34": [3, 6, "広島県"],
  "33": [4, 6, "岡山県"],
  "27": [5, 6, "大阪府"],
  "25": [6, 6, "滋賀県"],
  "24": [7, 6, "三重県"],
  "23": [8, 6, "愛知県"],
  "19": [9, 6, "山梨県"],
  "11": [10, 6, "埼玉県"],
  "13": [11, 6, "東京都"],
  "12": [12, 6, "千葉県"],
  "42": [0, 7, "長崎県"],
  "41": [1, 7, "佐賀県"],
  "40": [2, 7, "福岡県"],
  "38": [3, 7, "愛媛県"],
  "37": [4, 7, "香川県"],
  "30": [5, 7, "和歌山県"],
  "29": [6, 7, "奈良県"],
  "22": [9, 7, "静岡県"],
  "14": [11, 7, "神奈川県"],
  "43": [1, 8, "熊本県"],
  "44": [2, 8, "大分県"],
  "39": [3, 8, "高知県"],
  "36": [4, 8, "徳島県"],
  "46": [1, 9, "鹿児島県"],
  "45": [2, 9, "宮崎県"],
  "47": [0, 10, "沖縄県"],
};

export interface PrefTile {
  prefecture: Prefecture;
  col: number;
  row: number;
  width: number;
  /** タイルに書く短い名前（「東京」「北海道」） */
  label: string;
}

export const shortPrefName = (name: string) =>
  name === "北海道" ? name : name.replace(/[都府県]$/, "");

/** タイルの配置。実在の47都道府県なら日本の形に、それ以外は単純な格子に */
export function prefTiles(prefectures: Prefecture[]): {
  tiles: PrefTile[];
  cols: number;
  rows: number;
  geographic: boolean;
} {
  const geographic =
    prefectures.length === 47 && prefectures.every((p) => TILES[p.code]?.[2] === p.name);
  if (geographic) {
    const tiles = prefectures.map((p) => {
      const [col, row, , width = 1] = TILES[p.code] as [number, number, string, number?];
      return { prefecture: p, col, row, width, label: shortPrefName(p.name) };
    });
    return { tiles, cols: 13, rows: 11, geographic };
  }
  const cols = Math.min(6, Math.max(1, prefectures.length));
  const tiles = prefectures.map((p, i) => ({
    prefecture: p,
    col: i % cols,
    row: Math.floor(i / cols),
    width: 1,
    label: shortPrefName(p.name),
  }));
  return { tiles, cols, rows: Math.ceil(prefectures.length / cols), geographic };
}

/**
 * タイルの中に、小選挙区ごとの小さな四角を並べる配置（地図の会派の色分け）。
 * n 個の四角を、幅 width・高さ height の枠に入る、いちばん大きな四角（14〜4）で並べる。四角のあいだは gap
 */
export function squareLayout(
  n: number,
  width: number,
  height: number,
  gap = 2,
): { size: number; cols: number; rows: number } {
  if (n <= 0) return { size: 0, cols: 0, rows: 0 };
  for (let size = 14; size >= 4; size--) {
    const cols = Math.min(n, Math.floor((width + gap) / (size + gap)));
    if (cols < 1) continue;
    const rows = Math.ceil(n / cols);
    // 行ごとの数をそろえる（12個なら 11＋1 ではなく 6＋6）
    if (rows * (size + gap) - gap <= height) return { size, cols: Math.ceil(n / rows), rows };
  }
  const cols = Math.max(1, Math.floor((width + gap) / (4 + gap)));
  return { size: 4, cols, rows: Math.ceil(n / cols) };
}
