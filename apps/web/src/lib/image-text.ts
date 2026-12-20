/**
 * ブラウザの中で作る画像（PNG）に共通の部品：文の折り返し、出典の行、字や線の色。
 * 使うところ：条件を組み合わせた議席図（custom-lens-image.ts）、わたしの代表カード（rep-card.ts）
 */

/** 字・線・背景の色（画面の色と同じ） */
export const IMAGE_COLORS = {
  bg: "#FFFFFF",
  text: "#1E293B",
  sub: "#64748B",
  border: "#E8ECF1",
  cardLine: "#D3D9E1",
  accent: "#3F7F68",
  sampleBg: "#FFF4D6",
  sampleText: "#7A5A00",
};

/** 院のウェブサイトの名前（出典の一覧の書き方と同じ。参議院の回答。決定事項32） */
const HOUSE_SITES: Record<string, string> = {
  衆議院: "衆議院のウェブサイト",
  参議院ホームページ: "参議院ホームページ",
};

const jpDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${y}年${m}月${d}日`;
};

/**
 * 出典の行：発行者ごとに、取得日の幅を付ける。院のウェブサイトの情報は、議会レンズが整理・整形したことを書く。
 * 発行者の並びは、渡された順（ページの出典の一覧と同じ）
 */
export function sourceLines(sources: { publisher: string; retrievedAt: string }[]): string[] {
  const byPublisher = new Map<string, string[]>();
  for (const s of sources) {
    const dates = byPublisher.get(s.publisher) ?? [];
    dates.push(s.retrievedAt);
    byPublisher.set(s.publisher, dates);
  }
  const lines = [...byPublisher].map(([publisher, dates]) => {
    const sorted = [...dates].sort();
    const from = sorted[0] ?? "";
    const to = sorted[sorted.length - 1] ?? "";
    const when = from === to ? jpDate(from) : `${jpDate(from)}〜${jpDate(to)}`;
    return `出典：${HOUSE_SITES[publisher] ?? publisher}（取得日 ${when}）`;
  });
  const houses = [...byPublisher.keys()].flatMap((p) => (HOUSE_SITES[p] ? [HOUSE_SITES[p]] : []));
  if (houses.length > 0)
    lines.push(`${houses.join("・")}の情報をもとに、議会レンズが整理・整形しています。`);
  return lines;
}

/**
 * 文を幅に収まるように折り返す（日本語なので字ごとに折れる）。
 * - 行の後ろ半分に区切りの字（「・」「、」、URL の「&」「,」など）があれば、その後ろで折る（語の途中で折らない）
 * - 行頭に来てはいけない字（句読点・閉じ括弧など）は、前の行に残す
 */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const NO_HEAD = "、。，．・：；）」』】〕！？ー〜%";
  const BREAK_AFTER = "・、，。 &,/";
  const out: string[] = [];
  let line: string[] = [];
  for (const ch of [...text]) {
    const next = [...line, ch];
    if (line.length > 0 && measure(next.join("")) > maxWidth && !NO_HEAD.includes(ch)) {
      let cut = -1;
      for (let i = line.length - 1; i >= Math.ceil(line.length / 2); i--) {
        if (BREAK_AFTER.includes(line[i] ?? "")) {
          cut = i + 1;
          break;
        }
      }
      if (cut > 0 && cut < line.length) {
        out.push(line.slice(0, cut).join(""));
        line = [...line.slice(cut), ch];
      } else {
        out.push(line.join(""));
        line = [ch];
      }
    } else {
      line = next;
    }
  }
  if (line.length > 0) out.push(line.join(""));
  return out;
}
