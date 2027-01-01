import { z } from "zod";
import { EntityId, HttpUrl, IsoDate, PersonId, PrefCode, Sha256, SourceId } from "./primitives.ts";
import { sourced } from "./source.ts";

/** 政治団体の届出先（総務大臣か、都道府県の選挙管理委員会か） */
export const FiledWith = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("minister") }),
  z.strictObject({ kind: z.literal("prefecture"), prefCode: PrefCode }),
]);
export type FiledWith = z.infer<typeof FiledWith>;

/**
 * 議員の政治団体。いまは資金管理団体（議員1人に1つ）だけ（docs/plan.md の決定事項31）。
 * 出典は総務省の政治団体名簿（現職国会議員の資金管理団体一覧）。画面には、政治資金の数値と一緒に出す（それまでは出さない）
 */
export const PoliticalOrganization = z.strictObject({
  id: EntityId,
  personId: PersonId,
  kind: z.enum(["fund-management"]),
  name: z.string().min(1),
  filedWith: FiledWith,
  sourceId: SourceId,
  /** 名簿の団体名の外字を、議員の氏名の字で補ったときなど（決定事項27の例外） */
  note: z.string().min(1).optional(),
});
export type PoliticalOrganization = z.infer<typeof PoliticalOrganization>;

/**
 * 議員に関係する国会議員関係政治団体（政党の支部・後援会・政策研究団体など。資金管理団体も入る。決定事項49）。
 * 出典は総務省の政治団体名簿（現職国会議員に係る国会議員関係政治団体の一覧）。1行が、議員1人と団体1つの組。
 * 複数の議員が構成員になっている政策研究団体は、議員ごとに1行ずつある。
 * 画面には、収支報告書の数値と一緒に出す（manifest の relatedFundsPublishedYears に記録するまでは出さない。決定事項52）
 */
export const RelatedOrganization = z.strictObject({
  /** 議員・届出先・団体名から付ける（名簿が新しくなっても、この3つが同じなら変わらない） */
  id: EntityId,
  personId: PersonId,
  name: z.string().min(1),
  filedWith: FiledWith,
  /** 区分：政治資金規正法 第19条の7第1項の第何号か（1と2の両方に当たる団体もある） */
  categories: z.array(z.enum(["1", "2", "3"])).min(1),
  /** 第3号（政策研究団体）での議員の立場：主宰する人・主要な構成員 */
  role: z.enum(["organizer", "member"]).optional(),
  sourceId: SourceId,
  /** 名簿の団体名に外字があるとき、代表者の氏名の書き添えを除いたときなど */
  note: z.string().min(1).optional(),
});
export type RelatedOrganization = z.infer<typeof RelatedOrganization>;

/**
 * 相手方。個人には名前のフィールド自体がない（strictObject なので name を付けると検証で落ちる）。
 * 個人寄附者名は抽出段階で破棄し、保存もしない。
 */
export const Counterparty = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("organization"), name: z.string().min(1) }),
  z.strictObject({ kind: z.literal("individual") }),
  z.strictObject({ kind: z.literal("none") }),
]);
export type Counterparty = z.infer<typeof Counterparty>;

export const FinanceItem = z.strictObject({
  orgId: EntityId,
  category: z.string().min(1),
  /** 円。locator に原本PDFのページを入れる */
  amount: sourced(z.int().nonnegative()),
  counterparty: Counterparty,
});
export type FinanceItem = z.infer<typeof FinanceItem>;

/** 関係政治団体間の資金移動（集計時に二重計上を除くため） */
export const FinanceTransfer = z.strictObject({
  fromOrgId: EntityId,
  toOrgId: EntityId,
  amount: sourced(z.int().nonnegative()),
});

/** 政治資金（Phase 2。型のみ先に用意） */
export const FinanceReport = z.strictObject({
  id: EntityId,
  personId: PersonId,
  year: z.int().min(1989),
  organizations: z
    .array(
      z.strictObject({
        id: EntityId,
        name: z.string().min(1),
        kind: z.enum(["fund-management", "party-branch", "other"]),
        pdf: z.strictObject({ url: HttpUrl, retrievedAt: IsoDate }),
        /** 報告書に記載された合計（団体ごと） */
        statedTotals: z.strictObject({
          income: sourced(z.int().nonnegative()),
          expenditure: sourced(z.int().nonnegative()),
        }),
      }),
    )
    .min(1),
  income: z.array(FinanceItem),
  expenditure: z.array(FinanceItem),
  transfers: z.array(FinanceTransfer),
  /** 合計値の照合結果。ok 以外は公開しない */
  reconciliation: z.strictObject({
    status: z.enum(["ok", "mismatch", "unchecked"]),
    checkedAt: IsoDate.nullable(),
  }),
});
export type FinanceReport = z.infer<typeof FinanceReport>;

const yen = z.int().nonnegative();

/**
 * 収支報告書から読んだ金額（資金管理団体の1年分。docs/plan.md の決定事項31）。
 * 様式の区分ごとの合計だけで、明細（寄附した人・支出の相手先）は持たない。
 * 内訳の合計と報告書に書かれた合計の照合がすべて合ったものだけ（status が ok）。
 * 照合の式にかからない欄（党費・会費の員数、個人の寄附のうち特定寄附、寄附のうちあっせんによるもの）は持たない
 */
export const FundReportValues = z.strictObject({
  /** 収支の総括表 */
  summary: z.strictObject({
    incomeTotal: yen,
    carriedFromLastYear: yen,
    incomeThisYear: yen,
    expenditureTotal: yen,
    carriedToNextYear: yen,
  }),
  /** 収入項目別の内訳 */
  income: z.strictObject({
    /** (1) 個人の負担する党費又は会費 */
    membershipFees: yen,
    /** (2) 寄附 */
    donations: z.strictObject({
      individual: yen,
      corporate: yen,
      politicalOrg: yen,
      subtotal: yen,
      partyAnonymous: yen,
      total: yen,
    }),
    /** (3) 機関紙誌の発行その他の事業による収入 */
    business: yen,
    /** (4) 借入金 */
    loans: yen,
    /** (5) 本部又は支部から供与された交付金に係る収入 */
    grants: yen,
    /** (6) その他の収入 */
    other: yen,
  }),
  /** 支出項目別の内訳 */
  expenditure: z.strictObject({
    ordinary: z.strictObject({
      personnel: yen,
      utilities: yen,
      supplies: yen,
      office: yen,
      subtotal: yen,
    }),
    political: z.strictObject({
      organization: yen,
      election: yen,
      business: z.strictObject({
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
    total: yen,
  }),
});
export type FundReportValues = z.infer<typeof FundReportValues>;

/**
 * 資金管理団体の収支報告書の読み取り結果（1団体・1年分）。
 *   ok：照合がすべて合った。values を載せる
 *   mismatch：合計が合わない・読めない欄がある（人が確かめる。数値は載せない）
 *   not-found：定期公表の一覧に、その団体の報告書がない
 *   not-collected：公表されているが、サイトが自動の取得を断っているので取り込んでいない（決定事項41）
 * 原本の PDF は読んだあと消し、URL とハッシュだけを残す（出典の url と pdf.sha256）
 */
export const FundReport = z.strictObject({
  id: EntityId,
  /** 資金管理団体（political-organizations.json の id） */
  orgId: EntityId,
  personId: PersonId,
  /** 年分（西暦） */
  year: z.int().min(1989),
  status: z.enum(["ok", "mismatch", "not-found", "not-collected"]),
  /** 報告書の PDF（not-found のときは定期公表の一覧、not-collected のときは届出先のサイト） */
  sourceId: SourceId,
  pdf: z
    .strictObject({
      sha256: Sha256,
      pages: z.int().positive(),
      /**
       * 出典の URL が PDF そのものではないとき（届出先のサイトのリンクの決まりに合わせて、トップページか一覧のページに
       * リンクしているとき）だけ true。画面は、PDF のページへ直接リンクせず、ページの番号だけを書く（決定事項41）
       */
      notLinked: z.literal(true).optional(),
      /**
       * 届出先のサイトが自動の取得を受け付けないので、運営者がブラウザで開いて保存した PDF を読んだとき true。
       * 差し替わっていないかの確かめ（funds-recheck）は自動ではできないので、運営者が見直す（決定事項41）
       */
      manual: z.literal(true).optional(),
      /** 読んだページ（その2・その13・その3〜その6） */
      read: z.strictObject({
        summary: z.int().positive(),
        /** その13。支出が 0 円で付いていない報告書では書かない。内訳がすべて その2 に載っている様式（東京都の様式）では その2 のページ */
        expenditure: z.int().positive().optional(),
        /** 収入の項目のページと見分けたページ（合計の帯を作れずに送らなかったページも含む）と、運営者が原本で合計を読んだページ（決定事項85） */
        income: z.array(z.int().positive()),
        /**
         * そのうち、合計の帯を Claude に送って読んだページと、運営者が原本で合計を読んだページ（決定事項85）（内訳がすべて その2 に載っている様式では、その2 のページ）。
         * 画面の原本へのリンクはこれを使う。
         * 2026-12-11 より前の読み取り結果にはない（そのときは、収入の項目のページへのリンクを出さない）
         */
        incomeBands: z.array(z.int().positive()).optional(),
      }),
    })
    .optional(),
  values: FundReportValues.optional(),
  /** 印刷された金額が線で消され、手書きなどで訂正されていた欄 */
  corrections: z.array(z.string().min(1)).optional(),
  /** ok でないときの理由など */
  note: z.string().min(1).optional(),
  /** 読み取った日 */
  checkedOn: IsoDate,
});
export type FundReport = z.infer<typeof FundReport>;

/**
 * 資金管理団体のほかの国会議員関係政治団体（政党の支部・後援会・政策研究団体）の収支報告書の読み取り結果（決定事項50・51）。
 * 1団体・1年分。中身は資金管理団体のもの（FundReport）と同じだが、複数の議員が関係する団体があるので、議員は持たない。
 * orgId は、core の relatedFundTargets の id（1人の団体は related-organizations.json の id、政策研究団体は related-group-…）
 */
export const RelatedFundReport = FundReport.omit({ personId: true });
export type RelatedFundReport = z.infer<typeof RelatedFundReport>;
