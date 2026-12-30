/**
 * 共有画像の行の分け方。LINE は画像の真ん中の正方形だけを切り取るので、長い行と名前を分けて、両端が欠けないようにする
 */
import { textUnits } from "./committee-view.ts";
import { nameLines } from "./district-view.ts";

/**
 * 幅（全角の字数）を超える行を分ける。「国会議員 55人（衆議院36・参議院19）」は（ ）の前で、ほかは「・」で分ける。
 * 分けた行には（ ）を付けない
 */
export function wrapImageLine(text: string, maxUnits: number): string[] {
  if (textUnits(text) <= maxUnits) return [text];
  const m = /^(.+?)（(.+)）$/.exec(text);
  const pack = (t: string) => nameLines(t.split("・"), maxUnits, Number.POSITIVE_INFINITY, "");
  return m ? [m[1] as string, ...pack(m[2] as string)] : pack(text);
}

/** 会派などの長い名前を「・」のあとで分ける。つなげると、もとの名前になる */
export function wrapImageName(name: string, maxUnits: number): string[] {
  const i = name.indexOf("・") + 1;
  return textUnits(name) <= maxUnits || i === 0 ? [name] : [name.slice(0, i), name.slice(i)];
}
