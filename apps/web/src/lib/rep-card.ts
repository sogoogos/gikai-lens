/**
 * 「わたしの代表カード」：郵便番号で出た現職の議員を、1枚の画像（PNG）にまとめる（#29、docs/plan.md の決定事項46）。
 *
 * - 画像は端末の中（ブラウザの canvas）で作り、どこにも送らない
 * - 郵便番号と、市区町村・町の名前は画像に入れない。選挙区の名前は入るので、住んでいる地域がおおよそ分かることを画面で断る
 * - 載せるのは、どの議員も同じ項目（名前・会派・政党・当選回数）。点数・評価・政治資金の金額は入れない
 * - 入れるかどうかは選挙区ごとに選ぶ。議員を1人ずつは選べない（一部の人だけを、選挙区の代表のように見せないため）。
 *   入れなかった選挙区は、入れていないことを画像に書く
 * - 基準日・出典・サイトの URL を入れる（画像だけが広まっても、どこの何のデータかが分かるように）
 */
import type { DistrictKind } from "@gikai-lens/schema";
import { IMAGE_COLORS as COLORS, sourceLines, wrapText } from "./image-text.ts";
import { PALETTE } from "./palette.ts";
import {
  dissolvedOf,
  type LookupGroup,
  type PostalPayload,
  UNLISTED_TEXT,
} from "./postal-lookup.ts";

/** 選んだ選挙区：選挙区の種類ごとに、districts の添字か、入れない（null） */
export type RepCardChoice = Partial<Record<DistrictKind, number | null>>;

/** 郵便番号の結果によらない、画像に入れる文 */
export interface RepCardMeta {
  siteName: string;
  sample: boolean;
  refDateLine: string;
  /** 画像に書く URL（地元の代表のページ） */
  url: string;
}

export interface RepCardRow {
  label: string;
  value: string;
  /** 値の前に付ける会派の色の印 */
  swatch?: { fill: string; line: string };
}

export interface RepCardPerson {
  name: string;
  kana: string;
  rows: RepCardRow[];
}

export interface RepCardModel extends RepCardMeta {
  title: string;
  sections: { label: string; name: string; people: RepCardPerson[] }[];
  /** 画像に入れていない議員のことなど */
  notes: string[];
  sources: string[];
}

export const REP_CARD_TITLE = "わたしの代表";
const VACANT = "現職の議員はいません（欠員）";

/**
 * 画像に入れられる選挙区。議員のデータがない院の選挙区と、解散中の院の選挙区（決定事項47③）は入れられない。
 * 解散したときの議員を入れないのは、画像は説明なしで広まりやすく、選挙の時期に特定の人の応援と受け取られるおそれがあるため
 */
export function choosable(payload: PostalPayload, group: LookupGroup): number[] {
  return group.districts.filter(
    (i) => payload.districts[i] && !payload.districts[i]?.pending && !dissolvedOf(payload, i),
  );
}

/**
 * はじめに選んでおく選挙区。1つに決まった小選挙区と参議院の選挙区を入れる。
 * 比例代表のブロックは人数が多い（6〜28人）ので、はじめは入れない。候補が複数なら、見る人が選ぶまで入れない
 */
export function defaultChoice(payload: PostalPayload, groups: LookupGroup[]): RepCardChoice {
  return Object.fromEntries(
    groups.map((g) => [
      g.kind,
      g.kind === "pr-block" || g.ambiguous ? null : (choosable(payload, g)[0] ?? null),
    ]),
  );
}

function personOf(m: PostalPayload["members"][number]): RepCardPerson {
  return {
    name: m.name,
    kana: m.kana || "ふりがな：データなし",
    rows: [
      {
        label: "会派",
        value: m.factionName,
        swatch: PALETTE[m.color as keyof typeof PALETTE] ?? PALETTE.neutral,
      },
      { label: "政党", value: m.party },
      { label: "当選回数", value: m.times },
    ],
  };
}

/**
 * 出典の行：政党の一覧は党ごとに分けず、1行にまとめる（どの党の一覧かは並べて書く）。
 * shown は画像に出した議員の出典、counted は注記に人数だけを書いた議員の出典（人数は院の議員一覧によるので、政党は除く）
 */
function cardSources(
  payload: PostalPayload,
  shown: number[],
  counted: number[],
  /** 議員の値のほかに使った出典（解散の日の国会会期一覧など） */
  extra: { publisher: string; retrievedAt: string }[] = [],
): string[] {
  const ids = new Set([...shown, ...counted.filter((i) => !payload.memberSources[i]?.party)]);
  const used: PostalPayload["memberSources"] = [
    ...payload.memberSources.filter((_, i) => ids.has(i)),
    ...extra.map(({ publisher, retrievedAt }) => ({ publisher, retrievedAt })),
  ];
  const parties = used.filter((s) => s.party);
  const lines = sourceLines(used.filter((s) => !s.party));
  if (parties.length === 0) return lines;
  const names = [...new Set(parties.map((s) => s.publisher))].join("・");
  const merged = sourceLines(
    parties.map((s) => ({
      publisher: `${names}の公式サイトの、所属国会議員の一覧`,
      retrievedAt: s.retrievedAt,
    })),
  );
  return [...lines, ...merged];
}

/** 画像の中身を作る。選挙区を1つも選んでいなければ null */
export function repCardModel(
  payload: PostalPayload,
  groups: LookupGroup[],
  choice: RepCardChoice,
  meta: RepCardMeta,
): RepCardModel | null {
  const sections: RepCardModel["sections"] = [];
  const notes: string[] = [];
  const shown: number[] = [];
  /** 注記に人数を書いた議員の出典（memberSources の添字） */
  const counted: number[] = [];
  const srcOf = (ids: number[]) => ids.flatMap((i) => payload.members[i]?.src ?? []);
  /** 解散の日の出典（国会会期一覧）。画像だけが広まっても、解散の日をたどれるように出典の行に入れる */
  const dissolutionSources: { publisher: string; retrievedAt: string }[] = [];
  for (const g of groups) {
    // 解散中の院の区は入れず、そのことを院ごとに1回だけ書く
    const dissolved =
      g.districts.length > 0 ? dissolvedOf(payload, g.districts[0] ?? -1) : undefined;
    if (dissolved) {
      if (!notes.includes(dissolved.card)) {
        notes.push(dissolved.card);
        dissolutionSources.push(dissolved.source);
      }
      continue;
    }
    const chosen = choice[g.kind] ?? null;
    // 候補にない選挙区は入れない
    const d =
      chosen !== null && choosable(payload, g).includes(chosen) ? payload.districts[chosen] : null;
    if (d) {
      shown.push(...d.members);
      sections.push({
        label: g.label,
        name: d.name,
        people: d.members.flatMap((i) => {
          const m = payload.members[i];
          return m ? [personOf(m)] : [];
        }),
      });
      continue;
    }
    const only = g.districts.length === 1 ? payload.districts[g.districts[0] ?? -1] : undefined;
    if (only?.pending) notes.push(`${g.label}（${only.name}）の議員のデータは準備中です。`);
    else if (only?.members.length === 0) notes.push(`${g.label}（${only.name}）：${VACANT}`);
    else if (only) {
      counted.push(...srcOf(only.members));
      notes.push(
        `${g.label}（${only.name}）の議員${only.members.length}人は、この画像に入れていません。`,
      );
    } else notes.push(`${g.label}の議員は、この画像に入れていません。`);
  }
  if (sections.length === 0) return null;
  if (payload.nationalPr) {
    counted.push(...payload.nationalPr.src);
    notes.push(
      `このほかに、全国を1つの区域として選ばれる${payload.nationalPr.chamber} 比例代表の議員が${payload.nationalPr.members}人います。`,
    );
  }
  if (sections.some((s) => s.people.length > 1))
    notes.push("議員の並びは、同じ選挙区の中で五十音順です。");
  if (payload.partyCheck && shown.some((i) => payload.members[i]?.unlisted))
    notes.push(
      `「${UNLISTED_TEXT}」は、${payload.partyCheck}確かめた党は、${meta.siteName}の政党の一覧のページに載せています。`,
    );
  return {
    ...meta,
    title: REP_CARD_TITLE,
    sections,
    notes,
    sources: cardSources(payload, srcOf(shown), counted, dissolutionSources),
  };
}

/** 画像の中身を文字にしたもの（画面で読めるように出す。描くときに読み込む字にも使う） */
export function repCardText(m: RepCardModel): string[] {
  return [
    ...(m.sample ? [SAMPLE_TEXT] : []),
    `${m.title}｜${m.siteName}`,
    m.refDateLine,
    ...m.sections.flatMap((s) => [
      `${s.label}：${s.name}`,
      ...(s.people.length === 0
        ? [VACANT]
        : s.people.map(
            (p) =>
              `${p.name}（${p.kana}）　${p.rows.map((r) => `${r.label}：${r.value}`).join("／")}`,
          )),
    ]),
    ...m.notes,
    ...m.sources,
    m.url,
  ];
}

const SAMPLE_TEXT = "サンプルデータ（架空）：実在の議員・政党ではありません";
const W = 1080;
const PAD = 56;
const INNER = W - PAD * 2;
const GAP = 20;

/** 画像の列の数：4人までは1列、それより多ければ2列（縦に長くなりすぎないように） */
export const columnsFor = (people: number): 1 | 2 => (people <= 4 ? 1 : 2);

/** 画像を描く。幅は 1080px、高さは中身に合わせる */
export function drawRepCard(canvas: HTMLCanvasElement, m: RepCardModel, fontFamily: string): void {
  const font = (weight: number, size: number) => `${weight} ${size}px ${fontFamily}`;
  const columns = columnsFor(m.sections.reduce((n, s) => n + s.people.length, 0));
  // 議員の枠の大きさは、どの選挙区でも同じにする
  const cardW = (INNER - GAP * (columns - 1)) / columns;
  const size = columns === 1 ? { name: 46, kana: 24, row: 30 } : { name: 38, kana: 22, row: 26 };
  const cardPad = 28;

  /** 折り返して書き、次の行の上端を返す */
  const write = (
    ctx: CanvasRenderingContext2D,
    draw: boolean,
    s: string,
    x: number,
    y: number,
    width: number,
    style: { weight: number; size: number; color: string; line: number },
  ): number => {
    ctx.font = font(style.weight, style.size);
    let top = y;
    for (const line of wrapText(s, width, (t) => ctx.measureText(t).width)) {
      if (draw) {
        ctx.fillStyle = style.color;
        ctx.fillText(line, x, top + (style.line - style.size) / 2 + style.size * 0.88);
      }
      top += style.line;
    }
    return top;
  };

  /** 議員1人の枠の中身を書き、下端を返す */
  const person = (
    ctx: CanvasRenderingContext2D,
    draw: boolean,
    p: RepCardPerson,
    x: number,
    y: number,
  ): number => {
    const left = x + cardPad;
    const inner = cardW - cardPad * 2;
    let top = y + cardPad - 4;
    top = write(ctx, draw, p.kana, left, top, inner, {
      weight: 400,
      size: size.kana,
      color: COLORS.sub,
      line: size.kana * 1.4,
    });
    top = write(ctx, draw, p.name, left, top, inner, {
      weight: 700,
      size: size.name,
      color: COLORS.text,
      line: size.name * 1.35,
    });
    top += 10;
    const labelW = size.row * 4 + 20;
    const line = size.row * 1.45;
    for (const r of p.rows) {
      write(ctx, draw, r.label, left, top, labelW, {
        weight: 400,
        size: size.row,
        color: COLORS.sub,
        line,
      });
      let valueX = left + labelW;
      if (r.swatch) {
        const radius = size.row * 0.36;
        if (draw) {
          ctx.beginPath();
          ctx.arc(valueX + radius + 1, top + line / 2, radius, 0, Math.PI * 2);
          ctx.fillStyle = r.swatch.fill;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = r.swatch.line;
          ctx.stroke();
        }
        valueX += radius * 2 + 12;
      }
      top = write(ctx, draw, r.value, valueX, top, left + inner - valueX, {
        weight: 400,
        size: size.row,
        color: COLORS.text,
        line,
      });
    }
    return top + cardPad - 4;
  };

  // 1回目は高さを測るだけ、2回目に描く
  const layout = (ctx: CanvasRenderingContext2D, draw: boolean): number => {
    let y = PAD;
    const text = (s: string, weight: number, px: number, color: string, line: number) => {
      y = write(ctx, draw, s, PAD, y, INNER, { weight, size: px, color, line });
    };
    if (m.sample) {
      if (draw) {
        ctx.fillStyle = COLORS.sampleBg;
        ctx.fillRect(0, 0, W, 60);
      }
      write(ctx, draw, SAMPLE_TEXT, PAD, 10, INNER, {
        weight: 700,
        size: 26,
        color: COLORS.sampleText,
        line: 40,
      });
      y += 60;
    }
    text(m.siteName, 700, 28, COLORS.accent, 42);
    text(m.title, 700, 56, COLORS.text, 78);
    text(m.refDateLine, 400, 22, COLORS.sub, 33);

    for (const s of m.sections) {
      y += 32;
      text(s.label, 400, 26, COLORS.sub, 38);
      text(s.name, 700, 38, COLORS.text, 54);
      y += 10;
      if (s.people.length === 0) {
        text(VACANT, 400, 28, COLORS.text, 42);
        continue;
      }
      for (let i = 0; i < s.people.length; i += columns) {
        const row = s.people.slice(i, i + columns);
        const xOf = (j: number) => PAD + j * (cardW + GAP);
        const bottom = Math.max(...row.map((p, j) => person(ctx, false, p, xOf(j), y)));
        if (draw)
          row.forEach((p, j) => {
            ctx.beginPath();
            const box = [xOf(j) + 1, y + 1, cardW - 2, bottom - y - 2] as const;
            // 角の丸い四角を描けない古いブラウザでは、ふつうの四角にする
            if (typeof ctx.roundRect === "function") ctx.roundRect(...box, 20);
            else ctx.rect(...box);
            ctx.lineWidth = 2;
            ctx.strokeStyle = COLORS.cardLine;
            ctx.stroke();
            person(ctx, true, p, xOf(j), y);
          });
        y = bottom + GAP;
      }
      y -= GAP;
    }

    y += 32;
    for (const n of m.notes) text(n, 400, 24, COLORS.text, 36);
    y += 20;
    if (draw) {
      ctx.fillStyle = COLORS.border;
      ctx.fillRect(PAD, y, INNER, 2);
    }
    y += 20;
    for (const line of m.sources) text(line, 400, 20, COLORS.sub, 30);
    text(m.url, 400, 22, COLORS.accent, 34);
    return y + PAD - 16;
  };

  const probe = canvas.getContext("2d");
  if (!probe) throw new Error("canvas が使えない");
  const height = Math.ceil(layout(probe, false));
  canvas.width = W;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas が使えない");
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, height);
  layout(ctx, true);
}
