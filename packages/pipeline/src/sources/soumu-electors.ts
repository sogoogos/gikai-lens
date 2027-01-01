/**
 * 総務省「選挙人名簿及び在外選挙人名簿登録者数」の、選挙区ごとの登録者数（決定事項62）。
 *
 * - 取得は運営者が年に1回ほど行い（pnpm data:fetch:electors）、data/reference/electors.json に置く。
 *   数字は年に1回（9月1日現在）しか出ないので、夜間の取り込みでは取得しない
 * - 利用条件：公共データ利用規約（第1.0版）。選挙結果と同じ
 */
import { type District, type Electors, HttpUrl, IsoDate, type Source } from "@gikai-lens/schema";
import { z } from "zod";
import type { Cell, Sheet } from "../util/xlsx.ts";
import { SOUMU } from "./soumu-election.ts";

export const ELECTORS_SOURCE = {
  publisher: SOUMU.publisher,
  licenseId: "pdl-1.0",
  title: "選挙人名簿及び在外選挙人名簿登録者数（令和8年9月1日現在） 参考資料1～6",
  /** 表へのリンクがあるページ（人が読む出典のリンク） */
  pageUrl: "https://www.soumu.go.jp/senkyo/senkyo_s/data/meibo/meibo_R08.html",
  fileUrl: "https://www.soumu.go.jp/main_content/001108464.xlsx",
  asOf: "2026-09-01",
} as const;
export const ELECTORS_FILE = "data/reference/electors.json";
const SOURCE_ID = "src-soumu-electors";

const ElectorTables = z.strictObject({
  /** 衆議院の小選挙区（「東京都第8区」） */
  single: z.array(z.strictObject({ name: z.string().min(1), electors: z.int().positive() })).min(1),
  /** 参議院の選挙区（「東京都」「鳥取県・島根県」） */
  councillor: z
    .array(
      z.strictObject({
        name: z.string().min(1),
        seats: z.int().positive(),
        electors: z.int().positive(),
      }),
    )
    .min(1),
});
export type ElectorTables = z.infer<typeof ElectorTables>;

export const ElectorsFile = ElectorTables.extend({
  title: z.string().min(1),
  publisher: z.string().min(1),
  pageUrl: HttpUrl,
  fileUrl: HttpUrl,
  licenseId: z.literal(ELECTORS_SOURCE.licenseId),
  retrievedAt: IsoDate,
  /** 取得した xlsx の sha256 */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  asOf: IsoDate,
}).strict();
export type ElectorsFile = z.infer<typeof ElectorsFile>;

const norm = (v: Cell | undefined) =>
  String(v ?? "")
    .normalize("NFKC")
    .replace(/\s/g, "");

/** 「2026-09-01」→「令和8年9月1日現在」 */
function eraText(asOf: string): string {
  const [y, m, d] = asOf.split("-").map(Number) as [number, number, number];
  return `令和${y - 2018}年${m}月${d}日現在`;
}

/**
 * 参考資料1（小選挙区・選挙区順）・2（同・登録者数順）・4（参議院の選挙区）・5（同・議員1人当たりの順）を読む。
 * 都道府県ごとの計・全国の計・「最小選挙区との較差」が、読んだ数から計算したものと同じことを確かめる
 */
export function parseElectorTables(sheets: Sheet[], asOf: string): ElectorTables {
  const fail = (message: string): never => {
    throw new Error(`選挙人名簿登録者数：${message}`);
  };
  // 表題の字には、ふりがなが付いていることがある（「（参考資料４）サンコウシリョウ」）。表が次のシートに続くこともある
  const groups = new Map<number, Cell[][][]>();
  let at = 0;
  for (const sheet of sheets) {
    const head = sheet.rows.slice(0, 6).flat().map(norm);
    const no = head.map((x) => /^\(参考資料(\d+)\)/.exec(x)?.[1]).find(Boolean);
    if (no) at = Number(no);
    if (at >= 1 && at <= 5 && at !== 3 && !head.some((x) => x.includes(eraText(asOf))))
      fail(`参考資料${at}が${eraText(asOf)}の表でない`);
    groups.set(at, [...(groups.get(at) ?? []), sheet.rows]);
  }
  const pages = (no: number) => groups.get(no) ?? fail(`参考資料${no}がない`);
  const table = (no: number) => pages(no).flat();
  const int = (v: Cell | undefined, where: string): number =>
    typeof v === "number" && Number.isInteger(v) && v > 0
      ? v
      : fail(`${where}の数が正の整数でない（${String(v)}）`);

  // 参考資料1：「選挙区名｜登録者数」の組が横に並ぶ。組ごとに上から下へ読み、県の終わりの「計」と照らす
  // （県の途中で次の組・次のシートに続くことがある）
  const single: ElectorTables["single"] = [];
  const read = new Set<string>();
  let prefSum = 0;
  let prefs = 0;
  for (const rows of pages(1)) {
    const cols = [
      ...new Set(
        rows.flatMap((r) => (r ?? []).flatMap((x, i) => (/第\d+区/.test(norm(x)) ? [i] : []))),
      ),
    ].sort((a, b) => a - b);
    for (const col of cols)
      for (const row of rows) {
        const label = norm(row?.[col]);
        const name = /^(.+?[都道府県]第\d+区)/.exec(label)?.[1];
        if (name) {
          if (read.has(name)) fail(`${name}が2回ある`);
          read.add(name);
          const electors = int(row?.[col + 1], name);
          single.push({ name, electors });
          prefSum += electors;
        } else if (label.startsWith("計")) {
          if (int(row?.[col + 1], "都道府県の計") !== prefSum)
            fail(`${single.at(-1)?.name}までの合計（${prefSum}）が、都道府県の計と合わない`);
          prefSum = 0;
          prefs += 1;
        }
      }
  }
  if (prefs !== 47 || prefSum !== 0) fail(`都道府県の計が47でない（${prefs}）`);
  const total = single.reduce((n, x) => n + x.electors, 0);

  // 参考資料4：都道府県｜定数｜登録者数｜（空）｜議員1人当たり
  const councillor: ElectorTables["councillor"] = [];
  let sum: { seats: number; electors: number } | null = null;
  for (const row of table(4)) {
    const name = norm(row?.[0]);
    if (typeof row?.[1] !== "number") continue;
    const x = { seats: int(row[1], name), electors: int(row[2], name) };
    if (name.startsWith("合計")) sum = x;
    else {
      const m = /^(北海道|.{2,3}?[都府県](?:・.{2,3}?県)*)/.exec(name);
      if (!m) return fail(`参議院の選挙区の名前が読めない（${name}）`);
      councillor.push({ name: m[1] as string, ...x });
    }
  }
  if (
    !sum ||
    councillor.reduce((n, x) => n + x.seats, 0) !== sum.seats ||
    councillor.reduce((n, x) => n + x.electors, 0) !== sum.electors
  )
    fail("参議院の選挙区の合計が、表の合計と合わない");
  if (total !== sum?.electors) fail("衆議院と参議院の合計が違う");

  // 公表の「最小選挙区との較差」のいちばん大きい数が、読んだ数から計算したものと同じか
  const published = (no: number) =>
    Math.max(
      ...table(no)
        .flat()
        .filter((v): v is number => typeof v === "number" && v < 10 && !Number.isInteger(v)),
    );
  const ratio = (xs: number[]) => Math.max(...xs) / Math.min(...xs);
  for (const [no, mine] of [
    [2, ratio(single.map((x) => x.electors))],
    [5, ratio(councillor.map((x) => x.electors / x.seats))],
  ] as const)
    if (Math.abs(published(no) - mine) > 1e-6)
      fail(`参考資料${no}の較差（${published(no)}）が、計算した数（${mine}）と違う`);
  return ElectorTables.parse({ single, councillor });
}

/**
 * data/reference/electors.json から、データセットに入れる有権者の数と出典を作る。
 * 院ごとに、いまの選挙区と過不足なく合い、区割りが登録者数の日より前のもので、定数も同じときだけ入れる。
 * 合わない院（区割り・定数が変わったあとなど）は入れずに、わけを notes に書く（取り込みは止めない）
 */
export function electorsFrom(
  file: ElectorsFile,
  districts: readonly District[],
): { electors: Electors | undefined; sources: Source[]; notes: string[] } {
  const notes: string[] = [];
  const out: Electors["districts"] = [];
  const add = (
    label: string,
    kind: District["kind"],
    rows: { name: string; electors: number; seats: number }[],
  ) => {
    const now = districts.filter((d) => d.kind === kind && !d.abolished);
    const byName = new Map(rows.map((r) => [r.name, r]));
    const wrong = now.filter((d) => {
      const r = byName.get(d.name.normalize("NFKC"));
      return !r || r.seats !== d.seats.value || (d.validFrom ?? "9999") > file.asOf;
    });
    if (now.length !== rows.length || wrong.length > 0) {
      notes.push(
        `選挙区ごとの有権者の数：${label}の表（${file.asOf} 現在）が、いまの選挙区・定数と合わないので載せない（表 ${rows.length}区、いま ${now.length}区${
          wrong.length > 0
            ? `、合わない区 ${wrong.length}（${wrong
                .slice(0, 5)
                .map((d) => d.name)
                .join("・")}${wrong.length > 5 ? " など" : ""}）`
            : ""
        }）。新しい表が出たら pnpm data:fetch:electors`,
      );
      return;
    }
    for (const d of now)
      out.push({
        districtId: d.id,
        electors: (byName.get(d.name.normalize("NFKC")) as { electors: number }).electors,
      });
  };
  add(
    "衆議院の小選挙区",
    "single-member",
    file.single.map((r) => ({ ...r, seats: 1 })),
  );
  add(
    "参議院の選挙区",
    "councillor-prefectural",
    file.councillor.map((r) => ({ ...r, name: `${r.name}選挙区` })),
  );
  if (out.length === 0) return { electors: undefined, sources: [], notes };
  return {
    electors: { asOf: file.asOf, sourceId: SOURCE_ID, districts: out },
    sources: [
      {
        id: SOURCE_ID,
        url: file.fileUrl,
        pageUrl: file.pageUrl,
        title: file.title,
        publisher: file.publisher,
        retrievedAt: file.retrievedAt,
        licenseId: file.licenseId,
      },
    ],
    notes,
  };
}
