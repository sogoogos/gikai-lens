/**
 * 条件を組み合わせた議席図を、画像（PNG）にして保存する（#119）。
 *
 * - 画像は端末の中（ブラウザの canvas）で作り、どこにも送らない
 * - 画像には、選んだ条件・人数・議席図・会派別の該当数のほか、基準日・出典・サイト名とページの URL を入れる
 *   （画像だけが広まっても、どこの何のデータかが分かるように）
 * - サンプルデータのときは「サンプルデータ（架空）」を必ず入れる
 * - 人数の多い・少ないで色を変えない。席の色は画面の議席図と同じ
 */
import type { Conditions } from "./custom-lens.ts";
import { IMAGE_COLORS as COLORS, wrapText } from "./image-text.ts";

/** 項目の名前（画像と、選んだ条件の文に使う） */
export const CONDITION_LABELS: Record<keyof Conditions, string> = {
  faction: "会派",
  decade: "年代",
  times: "当選回数",
  via: "選出方法",
  region: "地域",
  committee: "委員会",
  exBureaucrat: "元官僚",
};

/**
 * 選んだ条件を「項目：値、値」の行にする。条件がなければ「条件なし（議員全員）」。
 * 値は「、」で区切る（委員会などの名前の中に「・」があるため）
 */
export function conditionLines(
  c: Conditions,
  labelOf: (key: keyof Conditions, value: string) => string,
): string[] {
  const lines = (Object.keys(CONDITION_LABELS) as (keyof Conditions)[])
    .filter((key) => c[key].length > 0)
    .map(
      (key) =>
        `${CONDITION_LABELS[key]}：${(c[key] as (string | number)[]).map((v) => labelOf(key, String(v))).join("、")}`,
    );
  return lines.length > 0 ? lines : ["条件なし（議員全員）"];
}

/** 画像に描く席（画面の議席図から、位置と見た目を写す） */
export interface ImageSeat {
  cx: number;
  cy: number;
  r: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  dash: number[];
}

/** 色の印つきの短い文（凡例・会派別の該当数） */
export interface ImageChip {
  fill: string;
  stroke: string;
  strokeWidth: number;
  dash: number[];
  text: string;
}

export interface ImageModel {
  siteName: string;
  title: string;
  sample: boolean;
  conditions: string[];
  summary: string;
  center: { label: string; big: string; sub: string };
  seats: ImageSeat[];
  /** 議席図の viewBox の幅・高さ */
  view: { width: number; height: number };
  /** 席の見た目の凡例（該当・非該当・データなし・欠員） */
  legend: ImageChip[];
  /** 会派別の該当数（会派の色の印と「A党 12」） */
  factions: ImageChip[];
  refDateLine: string;
  sources: string[];
  url: string;
}

const W = 1200;
const PAD = 64;
const INNER = W - PAD * 2;

/** 描くときに読み込んでおく字（フォントは字の範囲ごとに分けて配信しているため） */
export function imageText(m: ImageModel): string {
  return [
    m.siteName,
    m.title,
    "サンプルデータ（架空）選んだ条件会派別の該当数0123456789%人",
    ...m.conditions,
    m.summary,
    m.center.label,
    m.center.big,
    m.center.sub,
    ...m.legend.map((c) => c.text),
    ...m.factions.map((c) => c.text),
    m.refDateLine,
    ...m.sources,
    m.url,
  ].join("");
}

/** 画像を描く。高さは中身に合わせる（幅は 1200px） */
export function drawImage(canvas: HTMLCanvasElement, m: ImageModel, fontFamily: string): void {
  const font = (weight: number, size: number) => `${weight} ${size}px ${fontFamily}`;
  const probe = canvas.getContext("2d");
  if (!probe) throw new Error("canvas が使えない");

  // 1回目は高さを測るだけ、2回目に描く
  const layout = (ctx: CanvasRenderingContext2D, draw: boolean): number => {
    let y = PAD;
    const text = (s: string, weight: number, size: number, color: string, lineHeight: number) => {
      ctx.font = font(weight, size);
      for (const line of wrapText(s, INNER, (t) => ctx.measureText(t).width)) {
        if (draw) {
          ctx.fillStyle = color;
          ctx.fillText(line, PAD, y + size);
        }
        y += lineHeight;
      }
    };

    // 色の印と文を、左から並べる（幅に収まらなければ次の行へ）
    const chips = (items: ImageChip[], size: number, lineHeight: number) => {
      ctx.font = font(400, size);
      const dot = size * 0.8;
      let x = PAD;
      for (const c of items) {
        const w = dot + 8 + ctx.measureText(c.text).width;
        if (x > PAD && x + w > PAD + INNER) {
          x = PAD;
          y += lineHeight;
        }
        if (draw) {
          const cy = y + lineHeight / 2;
          ctx.beginPath();
          ctx.arc(x + dot / 2, cy, dot / 2 - 1, 0, Math.PI * 2);
          if (c.fill !== "none") {
            ctx.fillStyle = c.fill;
            ctx.fill();
          }
          if (c.stroke !== "none" && c.strokeWidth > 0) {
            ctx.setLineDash(c.dash);
            ctx.lineWidth = c.strokeWidth;
            ctx.strokeStyle = c.stroke;
            ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.fillStyle = COLORS.text;
          ctx.fillText(c.text, x + dot + 8, cy + size * 0.36);
        }
        x += w + 24;
      }
      y += lineHeight;
    };

    if (m.sample) {
      if (draw) {
        ctx.fillStyle = COLORS.sampleBg;
        ctx.fillRect(0, 0, W, 56);
        ctx.font = font(700, 24);
        ctx.fillStyle = COLORS.sampleText;
        ctx.fillText("サンプルデータ（架空）：実在の議員・政党ではありません", PAD, 37);
      }
      y += 56;
    }
    text(m.siteName, 700, 24, COLORS.accent, 36);
    text(m.title, 700, 40, COLORS.text, 56);
    y += 8;
    text("選んだ条件", 700, 22, COLORS.sub, 34);
    for (const line of m.conditions) text(line, 400, 28, COLORS.text, 40);
    y += 16;

    // 議席図
    const scale = INNER / m.view.width;
    const chartH = m.view.height * scale;
    if (draw) {
      for (const s of m.seats) {
        ctx.beginPath();
        ctx.arc(PAD + s.cx * scale, y + s.cy * scale, s.r * scale, 0, Math.PI * 2);
        if (s.fill !== "none") {
          ctx.fillStyle = s.fill;
          ctx.fill();
        }
        if (s.stroke !== "none" && s.strokeWidth > 0) {
          ctx.setLineDash(s.dash.map((d) => d * scale));
          ctx.lineWidth = s.strokeWidth * scale;
          ctx.strokeStyle = s.stroke;
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      // 中央の数字（画面の議席図と同じ3行）
      ctx.textAlign = "center";
      const cx = W / 2;
      const base = y + chartH;
      ctx.fillStyle = COLORS.sub;
      ctx.font = font(400, 24);
      ctx.fillText(m.center.label, cx, base - 104);
      ctx.fillStyle = COLORS.text;
      ctx.font = font(700, 64);
      ctx.fillText(m.center.big, cx, base - 40);
      ctx.fillStyle = COLORS.sub;
      ctx.font = font(400, 24);
      ctx.fillText(m.center.sub, cx, base - 6);
      ctx.textAlign = "start";
    }
    y += chartH + 16;
    chips(m.legend, 20, 32);
    y += 16;

    text(m.summary, 700, 30, COLORS.text, 44);
    y += 8;
    text("会派別の該当数", 700, 22, COLORS.sub, 34);
    chips(m.factions, 24, 38);
    y += 20;

    if (draw) {
      ctx.fillStyle = COLORS.border;
      ctx.fillRect(PAD, y, INNER, 2);
    }
    y += 20;
    text(m.refDateLine, 400, 20, COLORS.sub, 30);
    for (const line of m.sources) text(line, 400, 20, COLORS.sub, 30);
    text(m.url, 400, 20, COLORS.accent, 30);
    return y + PAD - 16;
  };

  const height = Math.ceil(layout(probe, false));
  canvas.width = W;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas が使えない");
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, height);
  layout(ctx, true);
}
