/**
 * xlsx（Office Open XML の表計算）の最小限の読み取り。値（文字列・数値）だけを、シートごとの2次元配列で返す。
 * 書式・数式・結合セルは扱わない（結合セルは左上のセルにだけ値がある）。
 */
import { decodeEntities } from "./html.ts";
import { readZip } from "./zip.ts";

export type Cell = string | number | null;
export interface Sheet {
  name: string;
  /** rows[行][列]。空のセルは null */
  rows: Cell[][];
}

const text = (data: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(data);

/** 「AB12」→ 列 27（0始まり 27）・行 11（0始まり） */
export function cellRef(ref: string): { col: number; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m?.[1] || !m[2]) throw new Error(`セルの位置を読めません: ${ref}`);
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) - 1 };
}

/** <t> の中身をつなぐ（ふりがな <rPh> は除く） */
function stringItem(xml: string): string {
  const body = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  return [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
    .map((m) => decodeEntities(m[1] ?? ""))
    .join("");
}

export function readXlsx(buf: Uint8Array): Sheet[] {
  const files = new Map(readZip(buf).map((e) => [e.name, e.data]));
  const get = (name: string) => {
    const d = files.get(name);
    if (!d) throw new Error(`xlsx の中に ${name} がありません`);
    return text(d);
  };
  const shared = files.has("xl/sharedStrings.xml")
    ? [...get("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
        stringItem(m[1] ?? ""),
      )
    : [];

  // シート名と、そのファイル（workbook.xml の r:id → workbook.xml.rels の Target）
  const rels = new Map(
    [...get("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => {
      const attrs = m[1] ?? "";
      const id = /\bId="([^"]+)"/.exec(attrs)?.[1] ?? "";
      const target = /\bTarget="([^"]+)"/.exec(attrs)?.[1] ?? "";
      return [id, target.startsWith("/") ? target.slice(1) : `xl/${target}`];
    }),
  );
  const sheets = [...get("xl/workbook.xml").matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => {
    const attrs = m[1] ?? "";
    const name = decodeEntities(/\bname="([^"]*)"/.exec(attrs)?.[1] ?? "");
    const rid = /\br:id="([^"]+)"/.exec(attrs)?.[1] ?? "";
    return { name, path: rels.get(rid) ?? "" };
  });

  return sheets.map(({ name, path }) => {
    const rows: Cell[][] = [];
    for (const c of get(path).matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] ?? "";
      const inner = c[2] ?? "";
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      if (!ref) continue;
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value: Cell = null;
      if (type === "s" && v !== undefined) value = shared[Number(v)] ?? null;
      else if (type === "inlineStr")
        value = stringItem(/<is>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? "");
      else if (type === "str" && v !== undefined) value = decodeEntities(v);
      else if (type === "b" && v !== undefined) value = v === "1" ? "TRUE" : "FALSE";
      else if (v !== undefined) value = Number(v);
      if (value === null || value === "") continue;
      const { col, row } = cellRef(ref);
      const r = rows[row] ?? [];
      r[col] = value;
      rows[row] = r;
    }
    // 穴を null で埋める
    let width = 0;
    for (let i = 0; i < rows.length; i++) width = Math.max(width, rows[i]?.length ?? 0);
    return {
      name,
      rows: Array.from({ length: rows.length }, (_, i) =>
        Array.from({ length: width }, (_, j) => rows[i]?.[j] ?? null),
      ),
    };
  });
}
