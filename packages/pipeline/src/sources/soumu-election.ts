/**
 * 総務省「選挙関連資料」の速報結果（衆議院議員総選挙・参議院議員通常選挙）。利用条件は公共データ利用規約（PDL1.0）。
 * 一覧ページから回ごとのページを見つけ、リンクの名前で党派別の表（当選人数・得票数）を選ぶ。
 * 表は .xls（古い回）か .xlsx。第44回衆院選は PDF だけなので読まない。
 */
import { cellText } from "../util/html.ts";
import type { Cell, Sheet } from "../util/xlsx.ts";

export const SOUMU = {
  base: "https://www.soumu.go.jp",
  index: {
    shugiin: "https://www.soumu.go.jp/senkyo/senkyo_s/data/shugiin/ichiran.html",
    sangiin: "https://www.soumu.go.jp/senkyo/senkyo_s/data/sangiin/ichiran.html",
  },
  publisher: "総務省",
} as const;

export type ChamberKey = "shugiin" | "sangiin";

/** ページの文字コード（meta の charset。なければ Shift_JIS） */
export function decodePage(body: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(body.subarray(0, 4096));
  const charset = /charset=["']?([\w-]+)/i.exec(head)?.[1]?.toLowerCase() ?? "shift_jis";
  return new TextDecoder(charset === "utf-8" || charset === "utf8" ? "utf-8" : charset).decode(
    body,
  );
}

export interface PageLink {
  text: string;
  url: string;
}

export function pageLinks(html: string, pageUrl: string): PageLink[] {
  return [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
    text: cellText(m[2] ?? "")
      .replace(/（別ウィンドウ）$/, "")
      .trim(),
    url: new URL(m[1] ?? "", pageUrl).toString(),
  }));
}

export interface ElectionPage {
  chamber: ChamberKey;
  /** 第N回 */
  number: number;
  url: string;
}

/** 一覧ページ：「第51回衆議院議員総選挙…」「第27回参議院議員通常選挙結果…」へのリンク */
export function parseElectionIndex(
  html: string,
  pageUrl: string,
  chamber: ChamberKey,
): ElectionPage[] {
  const dir = chamber === "shugiin" ? "shugiin" : "sangiin";
  const seen = new Set<number>();
  const out: ElectionPage[] = [];
  for (const l of pageLinks(html, pageUrl)) {
    const m = new RegExp(`/data/${dir}(\\d+)/index(?:_\\d+)?\\.html$`).exec(l.url);
    const n = /^第(\d+)回/.exec(l.text);
    if (!m?.[1] || !n?.[1] || m[1] !== n[1]) continue;
    const number = Number(n[1]);
    if (seen.has(number)) continue;
    seen.add(number);
    out.push({ chamber, number, url: l.url });
  }
  return out.sort((a, b) => b.number - a.number);
}

const ERA: Record<string, number> = { 昭和: 1925, 平成: 1988, 令和: 2018 };
const digits = (s: string) =>
  Number(s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));

/** 「令和8年2月8日執行」→ 2026-02-08（ページで最初に出てくるもの） */
export function electionDate(html: string): string {
  const t = cellText(html);
  const m =
    /(昭和|平成|令和)\s*(元|[0-9０-９]+)\s*年\s*([0-9０-９]+)\s*月\s*([0-9０-９]+)\s*日\s*執行/.exec(
      t,
    );
  if (!m?.[1]) throw new Error("執行日が見つかりません");
  const y = (ERA[m[1]] ?? 0) + (m[2] === "元" ? 1 : digits(m[2] ?? ""));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(digits(m[3] ?? ""))}-${pad(digits(m[4] ?? ""))}`;
}

/** 党派別の表の種類 */
export type PartyTable = "seats" | "votes-single" | "votes-pr" | "votes-prefectural";

/** 回のページから、党派別の表（.xls・.xlsx）を名前で選ぶ。都道府県別・選挙区別・得票順の表は選ばない */
export function pickPartyTables(links: PageLink[], chamber: ChamberKey): Map<PartyTable, PageLink> {
  const rules: [PartyTable, RegExp][] =
    chamber === "shugiin"
      ? [
          ["seats", /^届出政党等別男女別新前元別当選人数/],
          ["votes-single", /^(届出政党等別得票数（小選挙区）|小選挙区届出政党等別得票数)$/],
          ["votes-pr", /^(党派別得票数（比例(代表)?）|比例代表党派別得票数)$/],
        ]
      : [
          ["seats", /^党派別男女別新[前現]元別当選人数/],
          ["votes-pr", /^党派別得票数（比例代表）$/],
          ["votes-prefectural", /^党派別得票数（選挙区）$/],
        ];
  const out = new Map<PartyTable, PageLink>();
  for (const [kind, re] of rules) {
    const hits = links.filter((l) => re.test(l.text) && /\.xlsx?$/i.test(l.url));
    if (hits.length > 1 && new Set(hits.map((h) => h.url)).size > 1)
      throw new Error(`「${kind}」に当たる表が複数あります: ${hits.map((h) => h.url).join(" ")}`);
    if (hits[0]) out.set(kind, hits[0]);
  }
  return out;
}

const norm = (c: Cell) => (typeof c === "string" ? c.replace(/[\s　]/g, "") : c);

/** 政党名：空白と、注の印（「立憲民主党　※１」の ※１）を除く */
export function partyName(s: string): string {
  return s
    .replace(/[\s　]/g, "")
    .replace(/※[0-9０-９]+$/, "")
    .replace(/^本人[･・]推薦届出(?=政党等所属)/, "");
}

/** 表の題名・見出しのセル（政党名の一部ではない） */
const TITLE = /当選人数|得票数|開票結果|^[（(][0-9０-９]+[）)]|^[0-9０-９]+[.．]/;

/** 数（"14,582,690    " のような文字列を含む）。"-" や空は null */
export function numberCell(c: Cell): number | null {
  if (typeof c === "number") return c;
  if (typeof c !== "string") return null;
  const s = c.replace(/[,\s　]/g, "");
  if (s === "" || s === "-" || s === "－") return null;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`数ではありません: ${c}`);
  return n;
}

/** 「4(1)」のような当選人数：括弧の外が本来の数、括弧の中は同時に行われた補欠選挙の数（外数） */
export function countCell(c: Cell): { main: number; extra: number } {
  if (typeof c === "string") {
    const m = /^\s*([\d,]*)\s*[（(]\s*(\d+)\s*[）)]\s*$/.exec(c);
    if (m) return { main: numberCell(m[1] ?? "") ?? 0, extra: Number(m[2]) };
  }
  return { main: numberCell(c) ?? 0, extra: 0 };
}

export type SeatTier = "single" | "pr" | "prefectural";
type Sex = { male: number; female: number; total: number };
type Breakdown = { new: Sex; incumbent: Sex; former: Sex; total: Sex };
export interface PartySeats extends Breakdown {
  party: string;
  tier: SeatTier;
  /** 同時に行われた補欠選挙の当選人数（外数）。なければ null */
  byElection: Breakdown | null;
}

const TIERS: Record<string, SeatTier | "sum"> = {
  小選挙区: "single",
  比例代表: "pr",
  選挙区: "prefectural",
  合計: "sum",
};
const ROWS: Record<string, keyof Omit<PartySeats, "party" | "tier">> = {
  新: "new",
  前: "incumbent",
  現: "incumbent",
  元: "former",
  計: "total",
};

/**
 * 「届出政党等（党派）別男女別新前元別当選人数」：政党が横に並び（1政党3列：男・女・計）、
 * 縦は「小選挙区（選挙区）・比例代表・合計」×「新・前（現）・元・計」。「合計」の政党も含めて返す
 */
export function parseSeatsTable(sheets: Sheet[]): PartySeats[] {
  const out: PartySeats[] = [];
  for (const { rows } of sheets) {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] ?? [];
      // 男・女・計 の行を見つけ、その上の政党名の行と、下の4行ずつの区分を読む
      if (
        !(
          norm(row[2] ?? null) === "男" &&
          norm(row[3] ?? null) === "女" &&
          norm(row[4] ?? null) === "計"
        )
      )
        continue;
      // 政党名は列ごとに上へたどる。長い名前は2行に分かれ、「合計」だけ別の行のこともある。
      // 最初に見つかった名前の上に続く名前だけをつなぐ（間が空いたら止める。題名は含めない）
      const parties: { col: number; name: string }[] = [];
      for (let col = 2; col + 2 < row.length; col += 3) {
        const lines: string[] = [];
        for (let k = 1; k <= 4; k++) {
          const c = norm(rows[i - k]?.[col] ?? null);
          const ok = typeof c === "string" && c !== "" && !TITLE.test(c);
          if (ok) lines.unshift(c);
          else if (lines.length > 0) break;
        }
        const name = partyName(lines.join(""));
        if (name !== "" && name !== "小計") parties.push({ col, name });
      }
      if (parties.length === 0) throw new Error("当選人数の表：政党名が見つかりません");
      let r = i + 1;
      while (r + 3 < rows.length) {
        const group = rows.slice(r, r + 4);
        const label = group.map((g) => (typeof g?.[0] === "string" ? norm(g[0]) : "")).join("");
        const tier = TIERS[label as string];
        const kinds = group.map((g) => ROWS[(norm(g?.[1] ?? null) as string) ?? ""]);
        if (!tier || kinds.join() !== "new,incumbent,former,total") break;
        if (tier !== "sum") {
          for (const p of parties) {
            const sex = (g: Cell[] | undefined, part: "main" | "extra"): Sex => ({
              male: countCell(g?.[p.col] ?? null)[part],
              female: countCell(g?.[p.col + 1] ?? null)[part],
              total: countCell(g?.[p.col + 2] ?? null)[part],
            });
            const breakdown = (part: "main" | "extra"): Breakdown => ({
              new: sex(group[0], part),
              incumbent: sex(group[1], part),
              former: sex(group[2], part),
              total: sex(group[3], part),
            });
            const extra = breakdown("extra");
            out.push({
              party: p.name,
              tier,
              ...breakdown("main"),
              byElection: extra.total.total > 0 ? extra : null,
            });
          }
        }
        r += 4;
      }
      i = r - 1;
    }
  }
  return out;
}

/**
 * 「党派別得票数」：「区分」の行から「今回」の行の前までに政党名（長い名前は2行）、「今回」の行に得票数。
 * 「合計」の列を含めて返す。前回・差引の行は読まない。
 * 前回と比べるためだけの列（今回が 0 か「-」。党名が同じ旧党を ※ で区別していることもある）は返さない
 */
export function parseVotesTable(sheets: Sheet[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const { rows } of sheets) {
    for (let i = 0; i < rows.length; i++) {
      if (norm(rows[i]?.[0] ?? null) !== "区分") continue;
      const nowAt = rows.findIndex(
        (r, j) => j > i && j <= i + 4 && norm(r?.[0] ?? null) === "今回",
      );
      if (nowAt < 0) throw new Error("得票数の表：「今回」の行が見つかりません");
      const now = rows[nowAt] ?? [];
      for (let col = 1; col < (rows[i]?.length ?? 0); col++) {
        const name = partyName(
          rows
            .slice(i, nowAt)
            .map((r) => norm(r?.[col] ?? null))
            .filter((c): c is string => typeof c === "string")
            .join(""),
        );
        const votes = numberCell(now[col] ?? null);
        if (name === "" || votes === null || votes === 0) continue;
        if (out.has(name)) throw new Error(`得票数の表：政党名が重複しています: ${name}`);
        out.set(name, votes);
      }
    }
  }
  return out;
}
