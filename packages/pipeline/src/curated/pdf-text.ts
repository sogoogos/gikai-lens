/**
 * 総務省の資料の外字と、文字になっていない（図形で描かれた）名前の書き起こし（docs/plan.md の決定事項27）：
 * 運営者が原本の字形を見て登録したもの（data/curated/pdf-text/{資料のファイル名}.json）を読み、読み取りに渡す形にする。
 *
 * - ファイル名は資料の URL のファイル名（拡張子を除く）と同じ
 * - 登録したときの原本と、取り込みで取得した原本のハッシュが違えば止める（外字の番号が変わりうるため）
 * - 使われなかった登録は止める（取り違えた行や、いらない登録を残さないため）
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { CuratedPdfText } from "@gikai-lens/schema";
import { nameFixKey, noFixes, type PdfTextFixes } from "../sources/soumu-candidates.ts";

export async function readCuratedPdfText(dir: string): Promise<Map<string, CuratedPdfText>> {
  const out = new Map<string, CuratedPdfText>();
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return out;
  }
  for (const f of files) {
    const parsed = CuratedPdfText.safeParse(JSON.parse(await readFile(join(dir, f), "utf8")));
    if (!parsed.success)
      throw new Error(`data/curated/pdf-text/${f}：形式が違う（${parsed.error.message}）`);
    const base = parsed.data.url
      .split("/")
      .at(-1)
      ?.replace(/\.[^.]+$/, "");
    if (`${base}.json` !== f)
      throw new Error(
        `data/curated/pdf-text/${f}：ファイル名が資料の URL（${parsed.data.url}）と合わない`,
      );
    out.set(parsed.data.url, parsed.data);
  }
  return out;
}

/** 資料1つの登録を、読み取りに渡す形にする。登録がなければ空 */
export function pdfTextFixes(
  entry: CuratedPdfText | undefined,
  sha256: string,
): { fixes: PdfTextFixes; problems: string[] } {
  const fixes = noFixes();
  if (!entry) return { fixes, problems: [] };
  const problems: string[] = [];
  if (entry.sha256 !== sha256)
    problems.push(
      `${entry.url}：原本が書き起こしのときと変わった（data/curated/pdf-text/ の登録を確かめ直す）`,
    );
  const chars = new Map<string, string>();
  for (const g of entry.gaiji) {
    const cp = Number.parseInt(g.code, 16);
    const isPua = (cp >= 0xe000 && cp <= 0xf8ff) || cp >= 0xf0000;
    if (!isPua) problems.push(`${entry.url}：外字の番号 ${g.code} が私用領域でない`);
    const ch = String.fromCodePoint(cp);
    if (chars.has(ch)) problems.push(`${entry.url}：外字 ${g.code} が2度登録されている`);
    chars.set(ch, g.char);
  }
  const names = new Map<string, { name: string; reading: string | null }>();
  for (const n of entry.names) {
    const key = nameFixKey(n.page, n.where, n.row);
    if (names.has(key)) problems.push(`${entry.url}：${n.where} の書き起こしが2度登録されている`);
    names.set(key, { name: n.name, reading: n.reading?.replace(/ /g, "") ?? null });
  }
  return { fixes: { ...fixes, chars, names }, problems };
}

/** 使われなかった登録（読み取りのあとに確かめる） */
export function unusedPdfTextFixes(
  entry: CuratedPdfText | undefined,
  fixes: PdfTextFixes,
): string[] {
  if (!entry) return [];
  const out: string[] = [];
  for (const g of entry.gaiji)
    if (!fixes.used.chars.has(String.fromCodePoint(Number.parseInt(g.code, 16))))
      out.push(`${entry.url}：外字 ${g.code} の登録が、記録する名前・党派に使われていない`);
  for (const n of entry.names)
    if (!fixes.used.names.has(nameFixKey(n.page, n.where, n.row)))
      out.push(`${entry.url}：${n.page}（${n.where}）の名前の書き起こしが、どの行にも当たらない`);
  return out;
}
