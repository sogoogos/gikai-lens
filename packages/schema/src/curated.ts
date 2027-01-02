/**
 * 運営者が出典を調べて登録するデータ（data/curated/）。取り込みのときに検証し、データセットに反映する。
 */
import { z } from "zod";
import { EntityId, HttpUrl, IsoDate, PartialDate, PersonId, Sha256 } from "./primitives.ts";
import { LicenseId } from "./source.ts";

/** 調べたときに見た出典 */
export const CuratedSource = z.strictObject({
  url: HttpUrl,
  title: z.string().min(1),
  /** 発行者（衆議院、首相官邸、〇〇事務所 など） */
  publisher: z.string().min(1),
  /** 確かめた日 */
  retrievedAt: IsoDate,
  licenseId: LicenseId,
});
export type CuratedSource = z.infer<typeof CuratedSource>;

/** 公職の経験がある親族1人（docs/plan.md の決定事項22） */
export const CuratedRelative = z.strictObject({
  /** 本人から見た続柄（父、祖父、義父 など） */
  relation: z.string().min(1),
  /** 親等（1〜3） */
  degree: z.int().min(1).max(3),
  name: z.string().min(1),
  /** 経験した公職（国会議員・首長・閣僚だけ） */
  offices: z.array(z.string().min(1)).min(1),
  /** 親族関係が書かれた出典（本人が公表している記述など） */
  relationshipSources: z.array(CuratedSource).min(1),
  /**
   * 親族関係の出典に親族の姓名がそろっていないとき true。続柄・役職・時期と、本人の姓・選挙区から、
   * 公式の記録で1人に決めたことを画面に書く（決定事項57）
   */
  nameFromRecord: z.literal(true).optional(),
  /** 親族の公職が書かれた出典（公式の記録） */
  officeSources: z.array(CuratedSource).min(1),
});
export type CuratedRelative = z.infer<typeof CuratedRelative>;

/** 世襲（data/curated/hereditary/{人のID}.json） */
export const CuratedHereditary = z.strictObject({
  personId: PersonId,
  /** 取り違えを防ぐための氏名（データの氏名と空白を除いて同じでなければ止める） */
  name: z.string().min(1),
  relatives: z.array(CuratedRelative).min(1),
  /** 運営者が確かめた日 */
  checkedAt: IsoDate,
});
export type CuratedHereditary = z.infer<typeof CuratedHereditary>;

/**
 * 「女性」と確かめた根拠の種類（docs/plan.md の決定事項60）：政党の女性議員の一覧／政党のほかの公表／
 * 本人の公表（公式サイト・本人の SNS の自己紹介）／国会での本人の発言／院の公表（議員プロフィールなど）
 */
export const WomenBasis = z.enum(["party-list", "party-page", "self", "speech", "house"]);
export type WomenBasis = z.infer<typeof WomenBasis>;

/**
 * 女性と確かめた議員（data/curated/women/{名前}.json。出典1つにつき1ファイル）。
 * 「男性」や「確かめられなかった」は登録しない（strictObject なので、欄を足すと止まる）
 */
export const CuratedWomen = z.strictObject({
  basis: WomenBasis,
  source: CuratedSource,
  members: z
    .array(
      z.strictObject({
        personId: PersonId,
        /** 取り違えを防ぐための氏名（データの氏名と空白を除いて同じでなければ止める） */
        name: z.string().min(1),
      }),
    )
    .min(1),
  /** 運営者が確かめた日 */
  checkedAt: IsoDate,
});
export type CuratedWomen = z.infer<typeof CuratedWomen>;

/** 外字（PDF の私用領域の字）1つ。原本の字形を見て書き起こした字 */
export const CuratedGaiji = z.strictObject({
  /** PDF の中の字の番号（私用領域。例：E043） */
  code: z.string().regex(/^(E[0-9A-F]{3}|F[0-8][0-9A-F]{2}|[0-9A-F]{5,6})$/),
  /** 書き起こした字（1字。Unicode にない異体字は、通用の字体） */
  char: z.string().regex(/^\p{Script=Han}$|^\p{Script=Hiragana}$|^\p{Script=Katakana}$/u),
  /** 字形について（Unicode にない異体字のときは、どう違うか） */
  note: z.string().min(1).optional(),
  /** 確かめた箇所（ページと区・ブロックなど。架空でない人名は書かない） */
  seenAt: z.array(z.string().min(1)).min(1),
});
export type CuratedGaiji = z.infer<typeof CuratedGaiji>;

/** 文字になっていない（図形で描かれた）名前1つ。原本の字形を見て書き起こしたもの */
export const CuratedTranscribedName = z.strictObject({
  /** PDF のページ（Excel は行） */
  page: z.int().positive(),
  /** 区（「東京都第2区」）、または比例代表のブロックと党派（「東京都・自由民主党」） */
  where: z.string().min(1),
  /** 行を決めるもの：小選挙区は得票数、比例代表は名簿の順位 */
  row: z.number().nonnegative(),
  /** 書き起こした届出の名前（姓と名の間は空白1つ） */
  name: z.string().min(1),
  /** 書き起こしたルビ（議員との突き合わせにだけ使う。記録しない） */
  reading: z
    .string()
    .regex(/^[\p{Script=Hiragana}ー ]+$/u)
    .nullable(),
});
export type CuratedTranscribedName = z.infer<typeof CuratedTranscribedName>;

/**
 * 総務省の資料の外字・文字になっていない名前の書き起こし（data/curated/pdf-text/{資料のファイル名}.json。
 * docs/plan.md の決定事項27）。原本が変わったら（sha256 が違えば）取り込みを止める
 */
export const CuratedPdfText = z.strictObject({
  url: HttpUrl,
  /** 書き起こしに使った原本 */
  sha256: Sha256,
  title: z.string().min(1),
  gaiji: z.array(CuratedGaiji),
  names: z.array(CuratedTranscribedName),
  /** 運営者が確かめた日 */
  checkedAt: IsoDate,
});
export type CuratedPdfText = z.infer<typeof CuratedPdfText>;

/** 本人の発言と確かめた会議録の発言1つ */
export const CuratedSpeechEvidence = z.strictObject({
  /** 会議録の発言の URL（国会会議録検索システム） */
  url: HttpUrl,
  date: IsoDate,
  /** 院と会議の名前（「衆議院 決算行政監視委員会」） */
  meeting: z.string().min(1),
  /** 本人の発言と確かめた理由（会派・委員会の名簿・発言者の書き方など） */
  reason: z.string().min(1),
});
export type CuratedSpeechEvidence = z.infer<typeof CuratedSpeechEvidence>;

/**
 * 国会会議録での読み（docs/plan.md の決定事項24。data/curated/speech-speaker/{人のID}.json）。
 * 会議録での読みの書き方が、衆議院のサイトのふりがなと違う議員について、運営者が会議録で本人の発言と確かめて登録する
 */
export const CuratedSpeechSpeaker = z.strictObject({
  personId: PersonId,
  /** 取り違えを防ぐための氏名（データの氏名と空白を除いて同じでなければ止める） */
  name: z.string().min(1),
  /** 会議録での読み（ひらがな。空白なし） */
  speakerYomi: z.string().regex(/^[\p{Script=Hiragana}ー]+$/u),
  /** 会議録での氏名の表記（データの氏名と違うときだけ） */
  speakerName: z.string().min(1).optional(),
  /** 本人の発言と確かめた会議録の発言 */
  evidence: z.array(CuratedSpeechEvidence).min(1),
  /** 運営者が確かめた日 */
  checkedAt: IsoDate,
});
export type CuratedSpeechSpeaker = z.infer<typeof CuratedSpeechSpeaker>;

/**
 * 歴代の内閣での役職の突き合わせを補う登録（docs/plan.md の決定事項90。data/curated/cabinet-posts/{人のID}.json）。
 * 首相官邸の名簿と国会会議録だけでは決められないところを、運営者が公式の記録で確かめて登録する
 */
export const CuratedCabinetPosts = z
  .strictObject({
    personId: PersonId,
    /** 取り違えを防ぐための氏名（データの氏名と字体・空白を除いて同じでなければ止める） */
    name: z.string().min(1),
    /** 首相官邸の名簿でのふりがな（名簿の誤りなどで、データのふりがなと違うときだけ） */
    rosterKana: z
      .string()
      .regex(/^[\p{Script=Hiragana}ー\s]+$/u)
      .optional(),
    /** 会議録での氏名の書き方（ひらがなと漢字の交ぜ書きなど、データの氏名と違うときだけ） */
    recordNames: z.array(z.string().min(1)).min(1).optional(),
    /** 名簿と会議録に載っている同じ氏名の人が、この人ではないとき true */
    namesake: z.literal(true).optional(),
    /** 内閣の途中で就いたのに、名簿に日が書かれていない役職の、就いた日（日が分からなければ年月だけ） */
    starts: z
      .array(
        z.strictObject({
          /** data/reference/cabinets.json の内閣の id */
          cabinetId: EntityId,
          /** 名簿に書かれている役職の名前 */
          title: z.string().min(1),
          from: PartialDate,
          source: CuratedSource,
        }),
      )
      .min(1)
      .optional(),
    /** 登録する理由と、確かめたこと */
    reason: z.string().min(1),
    checkedAt: IsoDate,
  })
  .refine((c) => c.rosterKana || c.recordNames || c.namesake || c.starts, {
    message: "rosterKana・recordNames・namesake・starts のどれかを書く",
  });
export type CuratedCabinetPosts = z.infer<typeof CuratedCabinetPosts>;

/**
 * 名簿が、途中の一斉の入れ替えのあとの顔ぶれしか載せていない内閣の、入れ替えの日の出典
 * （docs/plan.md の決定事項90。data/curated/cabinet-turnover.json）
 */
export const CuratedCabinetTurnover = z.strictObject({
  cabinetId: EntityId,
  on: IsoDate,
  /** 役職の種類ごとの出典 */
  sources: z.strictObject({ "vice-minister": CuratedSource, secretary: CuratedSource }),
  reason: z.string().min(1),
  checkedAt: IsoDate,
});
export type CuratedCabinetTurnover = z.infer<typeof CuratedCabinetTurnover>;

/**
 * 在職の終わりの登録（docs/plan.md の決定事項35。data/curated/departures/{在職のID}.json）。
 * 取り込みは、議員一覧から外れたのを確かめた日の前日を終わりの日にする。公式の資料で日が分かったら、運営者が登録して置き換える。
 * 日が分からなくても、その院の議員でなくなったことを確かめた印として登録できる（lastDay と source を null にする。終わりの日は
 * 取り込みが決めたまま）。「同じ人かもしれない」で取り込みが止まったときに使う。
 * 議員でなくなった理由は書かない（strictObject なので、欄を足すと止まる）
 */
export const CuratedDeparture = z
  .strictObject({
    /** 在職の ID（data/normalized/kokkai/{院}/memberships.json の id。例：ms-m123-shugiin） */
    membershipId: EntityId,
    personId: PersonId,
    /** 取り違えを防ぐための氏名（データの氏名と空白を除いて同じでなければ止める） */
    name: z.string().min(1),
    /** 議員だった最後の日（辞職・死去の日はその日）。公式の資料で確かめられなければ null */
    lastDay: IsoDate.nullable(),
    /** 日が書かれた公式の資料。lastDay が null なら null */
    source: CuratedSource.nullable(),
    /** 運営者が確かめた日 */
    checkedAt: IsoDate,
  })
  .refine((d) => (d.lastDay === null) === (d.source === null), {
    message: "lastDay と source は、両方書くか、両方 null にする",
  });
export type CuratedDeparture = z.infer<typeof CuratedDeparture>;

/** 政党の一覧に載っている議員1人 */
export const CuratedPartyMember = z.strictObject({
  /** 一覧の表記のままの氏名 */
  name: z.string().min(1),
  /** 一覧のふりがな（ひらがな。姓と名の間は空白1つ） */
  kana: z.string().regex(/^[\p{Script=Hiragana}ー]+( [\p{Script=Hiragana}ー]+)*$/u),
});
export type CuratedPartyMember = z.infer<typeof CuratedPartyMember>;

/**
 * 政党の所属国会議員の一覧（docs/plan.md の決定事項44。data/curated/party-lists/{政党のID}.json）。
 * 自動の取り込みで取得できない党について、運営者がブラウザで一覧と代表者のページを見て登録する
 */
export const CuratedPartyList = z
  .strictObject({
    partyId: EntityId,
    /** 院ごとの一覧 */
    pages: z
      .array(
        z
          .strictObject({
            house: z.enum(["衆議院", "参議院"]),
            /** 一覧のページに書かれている人数（写し落としに気づくため。members の数と同じでなければ止める） */
            count: z.int().nonnegative(),
            members: z.array(CuratedPartyMember),
          })
          .refine((p) => p.count === p.members.length, {
            message: "count（ページに書かれた人数）と members の数が違う",
          }),
      )
      .min(1),
    /** 代表者の肩書き（党の呼び方のまま）と氏名 */
    leader: z.strictObject({ title: z.string().min(1), name: z.string().min(1) }),
    /** 運営者が一覧と代表者のページを見た日 */
    checkedAt: IsoDate,
  })
  .refine((d) => d.pages.length === 2 && d.pages[0]?.house !== d.pages[1]?.house, {
    message: "衆議院と参議院の一覧を、1つずつ書く",
  })
  .refine((d) => d.pages.some((p) => p.members.length > 0), {
    message: "衆議院・参議院とも0人になっている",
  });
export type CuratedPartyList = z.infer<typeof CuratedPartyList>;
