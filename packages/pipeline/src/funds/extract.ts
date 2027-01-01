/**
 * 収支報告書の合計のページを Claude（Haiku 5.5）に送り、様式の決まった欄の金額を構造化出力で読む（#78・決定事項31）。
 * 送るのは、その2・その13 のページと、その3〜その6 から切り出した合計の帯だけ（pages.ts）。
 * 計算で埋めたり推測したりさせず、読めない欄は決まった値（-1・-2）で返させて、照合で落とす（reconcile.ts）。
 * 構造化出力の JSON Schema は null を許す項目の数に上限があるので、金額は整数にし、ないときは負の値にする。
 */
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { IncomeSection } from "./pages.ts";

export const FUNDS_MODEL = "claude-haiku-5-5";

/**
 * 読み取りに使えるモデル。ふだんは Haiku。手書きの訂正などで「合わない」ものの読み直しには Sonnet を選べる。
 * 価格は100万トークンあたりのドル（入力・出力。2026-12-21 に公式の資料で確かめた）。報告の費用の見積もりに使う
 */
export const FUNDS_MODELS = {
  haiku: { id: FUNDS_MODEL, inputPerMTok: 0.1, outputPerMTok: 0.5 },
  sonnet: { id: "claude-sonnet-5-5", inputPerMTok: 2, outputPerMTok: 10 },
} as const;
export type FundsModelName = keyof typeof FUNDS_MODELS;

/** 使用量の費用（ドル。見積もり） */
export function fundsCost(model: FundsModelName, usage: Usage): number {
  const m = FUNDS_MODELS[model];
  return (usage.inputTokens * m.inputPerMTok + usage.outputTokens * m.outputPerMTok) / 1e6;
}

/** 送る画像（PNG） */
export interface PngImage {
  label: string;
  data: Uint8Array;
}

type JsonSchema = Record<string, unknown>;
const yen: JsonSchema = { type: "integer" };
const obj = (props: Record<string, JsonSchema>): JsonSchema => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(props),
  properties: props,
});

/** 欄の名前（訂正の欄・読めない欄を返させるとき。決まった名前だけを返させる） */
export const FIELD_PATHS = [
  "summary.incomeTotal",
  "summary.carriedFromLastYear",
  "summary.incomeThisYear",
  "summary.expenditureTotal",
  "summary.carriedToNextYear",
  "membershipFees.amount",
  "membershipFees.members",
  "donations.individual",
  "donations.specifiedOfIndividual",
  "donations.corporate",
  "donations.politicalOrg",
  "donations.subtotal",
  "donations.viaMediation",
  "donations.partyAnonymous",
  "donations.total",
  "ordinary.personnel",
  "ordinary.utilities",
  "ordinary.supplies",
  "ordinary.office",
  "ordinary.subtotal",
  "political.organization",
  "political.election",
  "political.business.total",
  "political.business.publication",
  "political.business.advertising",
  "political.business.fundraisingParty",
  "political.business.other",
  "political.research",
  "political.donationsGrants",
  "political.other",
  "political.subtotal",
  "expenditureTotal",
] as const;
const FieldPath = z.enum(FIELD_PATHS);

/** その2・その13 の欄（読めない欄は -1） */
export const SummaryRead = z.strictObject({
  summary: z.strictObject({
    incomeTotal: z.int(),
    carriedFromLastYear: z.int(),
    incomeThisYear: z.int(),
    expenditureTotal: z.int(),
    carriedToNextYear: z.int(),
  }),
  membershipFees: z.strictObject({ amount: z.int(), members: z.int() }),
  donations: z.strictObject({
    individual: z.int(),
    specifiedOfIndividual: z.int(),
    corporate: z.int(),
    politicalOrg: z.int(),
    subtotal: z.int(),
    viaMediation: z.int(),
    partyAnonymous: z.int(),
    total: z.int(),
  }),
  ordinary: z.strictObject({
    personnel: z.int(),
    utilities: z.int(),
    supplies: z.int(),
    office: z.int(),
    subtotal: z.int(),
  }),
  political: z.strictObject({
    organization: z.int(),
    election: z.int(),
    business: z.strictObject({
      total: z.int(),
      publication: z.int(),
      advertising: z.int(),
      fundraisingParty: z.int(),
      other: z.int(),
    }),
    research: z.int(),
    donationsGrants: z.int(),
    other: z.int(),
    subtotal: z.int(),
  }),
  expenditureTotal: z.int(),
  corrections: z.array(FieldPath),
  unreadable: z.array(FieldPath),
});
export type SummaryRead = z.infer<typeof SummaryRead>;

/** その2 の欄 */
const SONO2_PROPS = {
  summary: obj({
    incomeTotal: yen,
    carriedFromLastYear: yen,
    incomeThisYear: yen,
    expenditureTotal: yen,
    carriedToNextYear: yen,
  }),
  membershipFees: obj({ amount: yen, members: yen }),
  donations: obj({
    individual: yen,
    specifiedOfIndividual: yen,
    corporate: yen,
    politicalOrg: yen,
    subtotal: yen,
    viaMediation: yen,
    partyAnonymous: yen,
    total: yen,
  }),
};
const FIELD_LISTS = {
  corrections: { type: "array", items: { type: "string", enum: [...FIELD_PATHS] } },
  unreadable: { type: "array", items: { type: "string", enum: [...FIELD_PATHS] } },
};

/** その13 の欄 */
const SONO13_PROPS = {
  ordinary: obj({ personnel: yen, utilities: yen, supplies: yen, office: yen, subtotal: yen }),
  political: obj({
    organization: yen,
    election: yen,
    business: obj({
      total: yen,
      publication: yen,
      advertising: yen,
      fundraisingParty: yen,
      other: yen,
    }),
    research: yen,
    donationsGrants: yen,
    other: yen,
    subtotal: yen,
  }),
  expenditureTotal: yen,
};

const SUMMARY_SCHEMA = obj({ ...SONO2_PROPS, ...SONO13_PROPS, ...FIELD_LISTS });

const SUMMARY_PROMPT = `添付は、日本の政治資金収支報告書（様式第四号）の2ページの画像です。
1枚目：（その2）収支の状況 —「1 収支の総括表」と「2 収入項目別金額の内訳」の (1) 個人の負担する党費又は会費・(2) 寄附
2枚目：（その13）支出の総括表 —「3 支出項目別金額の内訳」

それぞれの欄の金額（円、整数）を、書かれているとおりに読み取ってください。計算で埋めたり推測したりしないでください。
- summary：収支の総括表（収入総額・前年からの繰越額・本年の収入額・支出総額・翌年への繰越額）
- membershipFees：(1) の金額と員数
- donations：(2) の (ｱ)個人からの寄附・(うち特定寄附)・(ｲ)法人その他の団体からの寄附・(ｳ)政治団体からの寄附・小計・(寄附のうち寄附のあっせんによるもの)・イ 政党匿名寄附・合計
- ordinary：1 経常経費の (1)人件費・(2)光熱水費・(3)備品・消耗品費・(4)事務所費・小計
- political：2 政治活動費の (1)組織活動費・(2)選挙関係費・(3)機関紙誌の発行その他の事業費（business.total。ア 機関紙誌の発行事業費・イ 宣伝事業費・ウ 政治資金パーティー開催事業費・エ その他の事業費）・(4)調査研究費・(5)寄附・交付金・(6)その他の経費・小計
- expenditureTotal：その13 の 合計（1+2）
金額の欄が空欄・「0」・横線のときは 0。読めない欄は -1 にして、その欄の名前（summary.incomeTotal のような、返す JSON の項目の名前）を unreadable に入れる。
印刷された金額が線で消され、手書きなどで訂正されているときは、訂正後の金額を読み、その欄の名前（同じ書き方）を corrections に入れる。
金額と欄の名前のほかは出さないでください。`;

/** その2 だけの報告書の読み取り */
const SinglePageRead = SummaryRead.extend({
  /** 支出の内訳と、収入の (3)〜(6) も載っている様式か */
  detailed: z.boolean(),
  otherIncome: z.strictObject({
    business: z.int(),
    loans: z.int(),
    grants: z.int(),
    other: z.int(),
  }),
});
const SINGLE_PAGE_SCHEMA = obj({
  detailed: { type: "boolean" },
  ...SONO2_PROPS,
  otherIncome: obj({ business: yen, loans: yen, grants: yen, other: yen }),
  ...SONO13_PROPS,
  ...FIELD_LISTS,
});

const SINGLE_PAGE_PROMPT = `添付は、日本の政治資金収支報告書の（その2）収支の状況のページの画像です。様式は2通りあります。
A：「1 収支の総括表」と「2 収入項目別金額の内訳」の (1) 個人の負担する党費又は会費・(2) 寄附だけが載っている様式。支出は支出総額しか載っていない。
B：左に収入（1 党費又は会費・2 寄附・3 機関紙誌の発行その他の事業による収入・4 借入金・5 本部又は支部から供与された交付金に係る収入・6 その他の収入）、右に支出（1 経常経費・2 政治活動費とその内訳）が、1ページに載っている様式。

それぞれの欄の金額（円、整数）を、書かれているとおりに読み取ってください。計算で埋めたり推測したりしないでください。
- detailed：B なら true、A なら false
- summary：収入総額・前年からの繰越額・本年の収入額・支出総額・翌年への繰越額
- membershipFees：個人の負担する党費又は会費の金額と員数（納入した人の数）
- donations：寄附の、個人からの寄附・(うち特定寄附)・法人その他の団体からの寄附・政治団体からの寄附・この3つの小計（B では「寄附の区分 ア〜ウの計」）・(寄附のうち寄附のあっせんによるもの)・政党匿名寄附・寄附の合計
- otherIncome（B だけ）：business は 3 の金額、loans は 4、grants は 5、other は 6 の金額
- ordinary（B だけ）：人件費・光熱水費・備品消耗品費・事務所費・経常経費の合計
- political（B だけ）：組織活動費・選挙関係費・機関紙誌の発行その他の事業費（とその内訳）・調査研究費・寄附交付金・その他の経費・政治活動費の合計
- expenditureTotal（B だけ）：支出総額
A のとき、「B だけ」の欄はすべて 0。
金額の欄が空欄・「0」・横線のときは 0。読めない欄は -1 にして、その欄の名前（summary.incomeTotal のような、返す JSON の項目の名前）を unreadable に入れる。
印刷された金額が線で消され、手書きなどで訂正されているときは、訂正後の金額を読み、その欄の名前（同じ書き方）を corrections に入れる。
金額と欄の名前のほかは出さないでください。`;

/** その3〜その6 の合計の帯（送った順。行がないか空欄のときは -1、読めないときは -2） */
export const IncomeBandsRead = z.strictObject({
  pages: z.array(
    z.strictObject({
      pageSubtotal: z.int(),
      under100k: z.int(),
      total: z.int(),
    }),
  ),
});
export type IncomeBandsRead = z.infer<typeof IncomeBandsRead>;

const INCOME_SCHEMA = obj({
  pages: {
    type: "array",
    items: obj({ pageSubtotal: yen, under100k: yen, total: yen }),
  },
});

const INCOME_PROMPT = `添付は、日本の政治資金収支報告書の収入のページ（その3〜その6）から切り出した「合計の帯」（この頁の小計・1件10万円未満のもの・合計の行）の画像です。どのページの、どの項目の帯かは、画像の前に書いてあります。
帯ごとに、送った順に、pageSubtotal（この頁の小計）・under100k（1件10万円未満のもの）・total（合計）を、書かれているとおりに読み取ってください。その行がないか、金額の欄が空欄なら -1。「0」と書かれていれば 0。読めない金額は -2。印刷された金額が線で消され、手書きなどで訂正されているときは、訂正後の金額。右側の注意書きは読まなくてよい。帯の数と同じ数だけ返してください。`;

/** その3〜その6 の合計の帯（どの項目かは、ページを見分けた OCR で決めたもの） */
export interface IncomeBand {
  page: number;
  section: IncomeSection;
  total: Uint8Array;
}

/** 収入の項目の名前（様式の番号つき） */
export const SECTION_NAME: Record<IncomeSection, string> = {
  3: "(3) 機関紙誌の発行その他の事業による収入",
  4: "(4) 借入金",
  5: "(5) 本部又は支部から供与された交付金に係る収入",
  6: "(6) その他の収入",
};

/** Messages API のうち使うところ（テストで差し替える） */
export interface FundsClient {
  messages: {
    create: (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;
  };
}

/**
 * 答えが返るたびに使用量を数える client。読み取りが途中で失敗しても（終わらない・JSON が読めない）、
 * 使った分を費用の見積もりに入れるため
 */
export function countingUsage(client: FundsClient, add: (usage: Usage) => void): FundsClient {
  return {
    messages: {
      create: async (params) => {
        const res = await client.messages.create(params);
        add({ inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens });
        return res;
      },
    },
  };
}

/** 読み取りのモデルを替えた client（ほかの設定は同じ。Haiku ならそのまま返す） */
export function withModel(client: FundsClient, model: FundsModelName): FundsClient {
  if (model === "haiku") return client;
  const id = FUNDS_MODELS[model].id;
  return { messages: { create: (params) => client.messages.create({ ...params, model: id }) } };
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

const image = (img: PngImage): Anthropic.ContentBlockParam[] => [
  { type: "text", text: img.label },
  {
    type: "image",
    source: {
      type: "base64",
      media_type: "image/png",
      data: Buffer.from(img.data).toString("base64"),
    },
  },
];

async function ask<T>(
  client: FundsClient,
  images: PngImage[],
  prompt: string,
  schema: JsonSchema,
  parse: z.ZodType<T>,
  maxTokens: number,
): Promise<{ value: T; usage: Usage }> {
  const res = await client.messages.create({
    model: FUNDS_MODEL,
    max_tokens: maxTokens,
    output_config: { format: { type: "json_schema", schema } },
    messages: [
      { role: "user", content: [...images.flatMap(image), { type: "text", text: prompt }] },
    ],
  });
  const usage = { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens };
  if (res.stop_reason !== "end_turn")
    throw new Error(`読み取りが終わりませんでした（stop_reason ${res.stop_reason}）`);
  const text = res.content
    .filter((c): c is Anthropic.TextBlock => c.type === "text")
    .map((c) => c.text)
    .join("");
  return { value: parse.parse(JSON.parse(text)), usage };
}

/** その2 と その13 のページを読む */
export function readSummary(client: FundsClient, sono2: Uint8Array, sono13: Uint8Array) {
  return ask(
    client,
    [
      { label: "1枚目（その2）", data: sono2 },
      { label: "2枚目（その13）", data: sono13 },
    ],
    SUMMARY_PROMPT,
    SUMMARY_SCHEMA,
    SummaryRead,
    16000,
  );
}

export interface SinglePageResult {
  /** 読み取った欄。支出の内訳が分からなければ null */
  value: SummaryRead | null;
  /** 収入の (3)〜(6)。このページに載っていない様式では null（その3〜その6 の合計の帯を読む） */
  sections: Record<IncomeSection, number> | null;
  usage: Usage;
}

/**
 * 支出の総括表（その13）のページがない報告書の、その2 だけを読む。
 *   - 収入の (3)〜(6) と支出の内訳も、その2 の1ページに載っている様式（東京都の様式）なら、それを使う
 *   - 載っていない様式なら、支出総額が 0 円のときだけ、支出の内訳をどれも 0 円とする（支出のない団体は、その13 を付けないことが
 *     ある）。0 円でなければ、支出の内訳が分からない
 */
export async function readSinglePage(
  client: FundsClient,
  sono2: Uint8Array,
): Promise<SinglePageResult> {
  const r = await ask(
    client,
    [{ label: "その2", data: sono2 }],
    SINGLE_PAGE_PROMPT,
    SINGLE_PAGE_SCHEMA,
    SinglePageRead,
    16000,
  );
  const { detailed, otherIncome: o, ...value } = r.value;
  const usage = r.usage;
  if (detailed)
    return { value, sections: { 3: o.business, 4: o.loans, 5: o.grants, 6: o.other }, usage };
  if (value.summary.expenditureTotal !== 0) return { value: null, sections: null, usage };
  return {
    value: {
      ...value,
      ordinary: { personnel: 0, utilities: 0, supplies: 0, office: 0, subtotal: 0 },
      political: {
        organization: 0,
        election: 0,
        business: { total: 0, publication: 0, advertising: 0, fundraisingParty: 0, other: 0 },
        research: 0,
        donationsGrants: 0,
        other: 0,
        subtotal: 0,
      },
      expenditureTotal: 0,
    },
    sections: null,
    usage,
  };
}

/** その3〜その6 の合計の帯を読む。返ってきた数が送った帯の数と違えば止める */
export async function readIncomeBands(client: FundsClient, bands: IncomeBand[]) {
  const r = await ask(
    client,
    bands.map((b) => ({
      label: `ページ ${b.page}・${SECTION_NAME[b.section]}・合計の帯`,
      data: b.total,
    })),
    INCOME_PROMPT,
    INCOME_SCHEMA,
    IncomeBandsRead,
    16000,
  );
  if (r.value.pages.length !== bands.length)
    throw new Error(
      `帯を ${bands.length} 送ったのに、${r.value.pages.length} 件の読み取りが返った`,
    );
  return {
    usage: r.usage,
    value: r.value.pages.map((p, i) => ({ ...p, section: (bands[i] as IncomeBand).section })),
  };
}
