/**
 * 都道府県の選挙管理委員会に届け出た資金管理団体の収支報告書：公表のページの登録と読み方（#78・決定事項31・41）。
 *
 * 都道府県は、それぞれのサイトに、団体ごとの報告書の PDF（紙をスキャンした画像）へのリンクを並べている。
 * ページの作りは都道府県ごとに違うが、どこも「団体名の文字のリンク → PDF」なので、読み方は1つにまとめ、
 * 一覧のページの URL だけを都道府県ごとに登録する。年分ごとに URL が変わるので、毎年11月の定期公表のあとに、
 * ここに新しい年分を足す（docs/data-pipeline.md）。
 *
 * - 登録するのは、衆議院議員の資金管理団体が載っているページだけ（必要のないページを取得しない）。
 *   団体が増えて、登録したページに見つからなければ、読み取りの報告に「一覧のページに見つからない」と出るので、ページを足す
 * - 使うのは、報告書の PDF と団体名だけ。PDF は読んだらすぐ消し、金額の合計と、URL・ハッシュだけを残す
 * - 出典のリンク先（cite）は、都道府県のサイトのリンクの決まりに合わせる（2026-12-17 に各サイトで確かめた）
 */
import { cellText } from "../util/html.ts";
import { comparableName } from "../util/japanese-name.ts";
import { normalizeName } from "./soumu-fund-orgs.ts";

/** 出典のリンク先 */
export type PrefFundsCite =
  /** 報告書の PDF（サイトの決まりが、どのページへのリンクも認めている・制限を書いていない） */
  | { to: "pdf" }
  /** 一覧のページ（PDF などのファイルや、はじめに読むページを飛ばした直接のリンクを避けるよう求めている） */
  | { to: "page" }
  /** トップページ（トップページ以外へのリンクは、担当課への問い合わせや連絡を求めている）。題名に、どのページかを書く */
  | { to: "top"; url: string };

export interface PrefFundsPage {
  url: string;
  /** いくつかの年分が1ページに並ぶとき、この年分の PDF の URL の形 */
  only?: RegExp;
  /**
   * 出典の題名に書くページの名前。書かなければ、ページの見出しを使う。トップページにリンクする都道府県で、見出しだけでは
   * 探しにくいときに、上のページの名前から書く
   */
  name?: string;
  /**
   * 公表の回と公表年月日（「令和8年11月18日の定期公表」）。書くと、出典の題名の年分のあとにこれを書き、このページへのリンクも付ける
   * （公表年月日と公表ページを示すようすすめている都道府県。東京都の 2026-12-23 の回答）
   */
  published?: string;
}

export interface PrefFundsYear {
  /** 資金管理団体の報告書が載っているページ */
  pages: readonly PrefFundsPage[];
  /**
   * ほかの国会議員関係政治団体（政党の支部・後援会など。決定事項50）の報告書を探すときに、pages に加えて読むページ。
   * 資金管理団体の読み取りと確かめ直しでは読まない（必要のないページを取得しない）
   */
  relatedPages?: readonly PrefFundsPage[];
  /** この年分の一覧に報告書がないと確かめた団体（名簿の団体名と、載っているはずのページ）。「報告書が見つからない」と記録する */
  notListed?: readonly { org: string; page: string }[];
  /** 団体名だけでは決められない団体（同じ名前の団体がある・名前が変わった・議員の団体か分からない）の、運営者が確かめた報告書 */
  picks?: readonly {
    org: string;
    pdf: string;
    /**
     * 報告書がいくつかの PDF に分かれているときの、2つめから後（順番どおり）。続けて1つの報告書として読む。
     * 出典のリンクは1つめで、ページの番号は通し番号になる。画面が総括表（1つめにある）のページにだけリンクする、
     * ほかの国会議員関係政治団体（決定事項50）でだけ使う。表紙の氏名は、登録のない団体と同じく読み取りのときに確かめる
     */
    rest?: readonly [string, ...string[]];
    reason: string;
  }[];
  /** 名前は同じだが、別の人の団体と運営者が確かめた報告書（名簿の団体名と、一覧の PDF の URL）。その団体の報告書とみない */
  rejects?: readonly { org: string; pdf: string; reason: string }[];
}

/** 団体名からは議員が分からず、文字認識でも表紙の氏名を読めなかった団体。運営者が表紙を見て確かめた（picks の理由） */
const coverConfirmed = (date: string) => `運営者が表紙で議員の氏名を確かめた（${date}）`;

/** 表紙の氏名が、議員の公表の氏名と同じではない団体。運営者が同じ人と確かめた（picks の理由） */
const coverConfirmedOtherName = (date: string) =>
  `表紙の氏名が議員の公表の氏名と同じではないが、同じ人の団体と運営者が確かめた（${date}）`;

/** 報告書が2つの PDF に分かれている団体（picks の理由）。pdf に1つめ、rest に2つめを書く */
const SPLIT_IN_TWO = "一覧で、報告書が2つの PDF に分かれている（2026-12-25 に確かめた）";

export interface PrefFundsSite {
  prefCode: string;
  cite: PrefFundsCite;
  /** 年分（西暦）→ 一覧のページ */
  years: Readonly<Record<number, PrefFundsYear>>;
}

/** 自動の取得を断っているので、取り込まない都道府県（回避しない）。議員ページには、理由つきの「データなし」と出す */
export interface PrefFundsBlocked {
  prefCode: string;
  /** 出典として示すページ（トップページ。どちらも、ほかのページへのリンクの可否が決まりから分からない・問い合わせを求めている） */
  url: string;
  /** 議員ページに出す理由 */
  reason: string;
  checkedOn: string;
  /**
   * 運営者がブラウザで開いて保存した PDF を読むとき（--manual-dir）、年分ごとに、報告書が載っているページの名前
   * （「愛知県のサイトの「…」のページ」のように、見る人がたどれる書き方）。出典の題名に書く。ない年分は読まない
   */
  manualWhere?: Readonly<Record<number, string>>;
  /**
   * 運営者が保存した報告書で、団体名が名簿（総務省の資金管理団体の名簿）と違う書き方の団体。年分ごとに、
   * 名簿の団体名 → 報告書の団体名。運営者が報告書の1ページ目（団体名・代表者）を見て、同じ団体だと確かめたものだけ。
   * 出典の題名は報告書の書き方にし、名簿での書き方を添える（画面の団体名は名簿のまま）
   */
  manualNames?: Readonly<Record<number, Readonly<Record<string, string>>>>;
}

/** 同じホストへの間隔（ミリ秒） */
export const PREF_FUNDS_INTERVAL_MS = 3000;

export const PREF_FUNDS_BLOCKED: readonly PrefFundsBlocked[] = [
  {
    prefCode: "03", // 岩手県。PDF を載せている外部のサービス（kintone の公開ページ）の robots.txt が、全体を断っている
    url: "https://www.pref.iwate.jp/",
    reason:
      "岩手県選挙管理委員会は、収支報告書を外部のサービスに載せていて、そのサービスが自動の取得を受け付けていないため、取り込んでいません",
    checkedOn: "2026-12-17",
    // 運営者がブラウザで開いて保存した（2026-12-29）。令和7年分の定期公表のページ
    // （https://www.pref.iwate.jp/iinkai/senkyo/houkoku/1061581/1103236.html）から、外部のサービスの一覧を開く
    manualWhere: {
      2025: "岩手県のサイトの「令和8年11月24日公表（令和7年分定期公表）」から開く「収支報告書PDFデータ【資金管理団体】」のページ",
    },
  },
  {
    prefCode: "23", // 愛知県。サイトが自動の取得に 403 を返す
    url: "https://www.pref.aichi.jp/",
    reason: "愛知県のサイトが自動の取得を受け付けていないため、取り込んでいません",
    checkedOn: "2026-12-10",
    // 運営者がブラウザで開いて確かめた（2026-12-22）。令和7年分の定期公表のページ
    // （https://www.pref.aichi.jp/soshiki/senkyo/081127.html）に、資金管理団体は「その他の政治団体」に含めて、
    // 団体名の50音のページに分けて載っている
    manualWhere: {
      2025: "愛知県のサイトの「政治資金収支報告書（令和8年11月27日公表（令和7年分　定期公表））」から開く「その他の政治団体」の50音順のページ",
    },
    // 名簿では「周平懇話会」。令和7年分の報告書と県の一覧では「周平懇和会」。運営者が報告書の1ページ目の
    // 団体名・代表者（資金管理団体の届出）を見て、同じ団体だと確かめた（2026-12-22。#203）。次の年分や名簿が新しく
    // なったときに、もう一度確かめる
    manualNames: { 2025: { 周平懇話会: "周平懇和会" } },
  },
];

export const PREF_FUNDS_SITES: readonly PrefFundsSite[] = [
  {
    prefCode: "01", // 北海道
    cite: { to: "top", url: "https://www.pref.hokkaido.lg.jp/" },
    years: {
      2025: {
        pages: [
          { url: "https://www.pref.hokkaido.lg.jp/hs/seijishikinkouhyou/273339.html" },
          { url: "https://www.kamikawa.pref.hokkaido.lg.jp/ts/tss/senkyo/274077.html" },
          { url: "https://www.kushiro.pref.hokkaido.lg.jp/ts/tss/sichoson/273621.html" },
          { url: "https://www.tokachi.pref.hokkaido.lg.jp/ts/tss/senkyo/kokkaigiinkankei8.html" },
          { url: "https://www.iburi.pref.hokkaido.lg.jp/ts/tss/iburisenkan/273548.html" },
          { url: "https://www.oshima.pref.hokkaido.lg.jp/ts/tss/senkan/274035.html" },
        ],
        relatedPages: [
          { url: "https://www.kushiro.pref.hokkaido.lg.jp/ts/tss/sichoson/273622.html" },
          { url: "https://www.pref.hokkaido.lg.jp/hs/seijishikinkouhyou/273359.html" },
          { url: "https://www.iburi.pref.hokkaido.lg.jp/ts/tss/iburisenkan/273547.html" },
          { url: "https://www.oshima.pref.hokkaido.lg.jp/ts/tss/senkan/274027.html" },
          { url: "https://www.tokachi.pref.hokkaido.lg.jp/ts/tss/senkyo/seitou8.html" },
        ],
        picks: [
          {
            org: "中川紘一足寄後援会",
            pdf: "https://www.tokachi.pref.hokkaido.lg.jp/fs/1/3/2/4/4/6/1/9/_/2004_%E4%B8%AD%E5%B7%9D%E7%B4%98%E4%B8%80%E8%B6%B3%E5%AF%84%E5%BE%8C%E6%8F%B4%E4%BC%9A.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "中川紘一音更後援会",
            pdf: "https://www.tokachi.pref.hokkaido.lg.jp/fs/1/3/2/4/4/6/2/1/_/2005_%E4%B8%AD%E5%B7%9D%E7%B4%98%E4%B8%80%E9%9F%B3%E6%9B%B4%E5%BE%8C%E6%8F%B4%E4%BC%9A.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "中川紘一上士幌後援会",
            pdf: "https://www.tokachi.pref.hokkaido.lg.jp/fs/1/3/2/4/4/6/2/3/_/2006_%E4%B8%AD%E5%B7%9D%E7%B4%98%E4%B8%80%E4%B8%8A%E5%A3%AB%E5%B9%8C%E5%BE%8C%E6%8F%B4%E4%BC%9A.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "中川紘一大樹後援会",
            pdf: "https://www.tokachi.pref.hokkaido.lg.jp/fs/1/3/2/4/4/6/2/5/_/2008_%E4%B8%AD%E5%B7%9D%E7%B4%98%E4%B8%80%E5%A4%A7%E6%A8%B9%E5%BE%8C%E6%8F%B4%E4%BC%9A.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "中川紘一中央幕別後援会",
            pdf: "https://www.tokachi.pref.hokkaido.lg.jp/fs/1/3/2/4/4/6/2/7/_/2009_%E4%B8%AD%E5%B7%9D%E7%B4%98%E4%B8%80%E4%B8%AD%E5%A4%AE%E5%B9%95%E5%88%A5%E5%BE%8C%E6%8F%B4%E4%BC%9A.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "中川紘一十勝連合後援会",
            pdf: "https://www.tokachi.pref.hokkaido.lg.jp/fs/1/3/2/4/4/6/2/8/_/2010_%E4%B8%AD%E5%B7%9D%E7%B4%98%E4%B8%80%E5%8D%81%E5%8B%9D%E9%80%A3%E5%90%88%E5%BE%8C%E6%8F%B4%E4%BC%9A.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "中川紘一豊頃後援会",
            pdf: "https://www.tokachi.pref.hokkaido.lg.jp/fs/1/3/2/4/4/6/2/9/_/2011_%E4%B8%AD%E5%B7%9D%E7%B4%98%E4%B8%80%E8%B1%8A%E9%A0%83%E5%BE%8C%E6%8F%B4%E4%BC%9A.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "中川紘一芽室後援会",
            pdf: "https://www.tokachi.pref.hokkaido.lg.jp/fs/1/3/2/4/4/6/3/0/_/2012_%E4%B8%AD%E5%B7%9D%E7%B4%98%E4%B8%80%E8%8A%BD%E5%AE%A4%E5%BE%8C%E6%8F%B4%E4%BC%9A.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "中川紘一陸別後援会",
            pdf: "https://www.tokachi.pref.hokkaido.lg.jp/fs/1/3/2/4/4/6/3/1/_/2013_%E4%B8%AD%E5%B7%9D%E7%B4%98%E4%B8%80%E9%99%B8%E5%88%A5%E5%BE%8C%E6%8F%B4%E4%BC%9A.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "02", // 青森県
    cite: { to: "page" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.aomori.lg.jp/soshiki/senkan/07_kokkaikenkei.html" }],
        relatedPages: [{ url: "https://www.pref.aomori.lg.jp/soshiki/senkan/07_sonota.html" }],
      },
    },
  },
  {
    prefCode: "04", // 宮城県
    cite: { to: "top", url: "https://www.pref.miyagi.jp/" },
    years: {
      2025: {
        pages: [
          { url: "https://www.pref.miyagi.jp/soshiki/senkyo/r7syushi/r7kokkaigiinnkankei.html" },
          { url: "https://www.pref.miyagi.jp/soshiki/senkyo/r7syushi/r7shikinkanridantai.html" },
        ],
      },
    },
  },
  {
    prefCode: "05", // 秋田県
    cite: { to: "top", url: "https://www.pref.akita.lg.jp/" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.akita.lg.jp/pages/archive/100192" }],
      },
    },
  },
  {
    prefCode: "06", // 山形県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.yamagata.jp/910001/kensei/senkyo/dantai/seijidantai/shushihokoku/kohyo/r7_teiki/r7_teiki.html",
          },
        ],
        picks: [
          {
            org: "鮎友会",
            pdf: "https://www.pref.yamagata.jp/documents/53911/07-04-022.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "07", // 福島県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.fukushima.lg.jp/sec/62010a/syushihoukokusyo-7teiki-kokkaigiin-shikin.html",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.fukushima.lg.jp/sec/62010a/syushihoukokusyo-7teiki-kokkaigiin-seitou.html",
          },
          {
            url: "https://www.pref.fukushima.lg.jp/sec/62010a/syushihoukokusyo-7teiki-kokkaigiin-sonota.html",
          },
        ],
        picks: [
          {
            org: "匠友会",
            pdf: "https://www.pref.fukushima.lg.jp/uploaded/attachment/772798.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "08", // 茨城県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.ibaraki.jp/somu/shichoson/senkyo/seijishikin_syushi_kohyo/r7_11release/r7_kokkaisi.html",
          },
          {
            url: "https://www.pref.ibaraki.jp/somu/shichoson/senkyo/seijishikin_syushi_kohyo/r7_11release/r7_kokkaiku.html",
          },
          {
            url: "https://www.pref.ibaraki.jp/somu/shichoson/senkyo/seijishikin_syushi_kohyo/r7_11release/r7-kokkaika.html",
          },
          {
            url: "https://www.pref.ibaraki.jp/somu/shichoson/senkyo/seijishikin_syushi_kohyo/r7_11release/r7_kokkaina.html",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.ibaraki.jp/somu/shichoson/senkyo/seijishikin_syushi_kohyo/r7_11release/r7_kokumin.html",
          },
          {
            url: "https://www.pref.ibaraki.jp/somu/shichoson/senkyo/seijishikin_syushi_kohyo/r7_11release/r7_jiyuuminnshutou.html",
          },
          {
            url: "https://www.pref.ibaraki.jp/somu/shichoson/senkyo/seijishikin_syushi_kohyo/r7_11release/r7-kokkaia.html",
          },
          {
            url: "https://www.pref.ibaraki.jp/somu/shichoson/senkyo/seijishikin_syushi_kohyo/r7_11release/r7_kokkaita.html",
          },
          {
            url: "https://www.pref.ibaraki.jp/somu/shichoson/senkyo/seijishikin_syushi_kohyo/r7_11release/r7_kokkaiha.html",
          },
        ],
      },
    },
  },
  {
    prefCode: "09", // 栃木県
    cite: { to: "page" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.tochigi.lg.jp/k05/pref/senkyo/jyouhou/houkokusho03/r8kokkai_a.html",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.tochigi.lg.jp/k05/pref/senkyo/jyouhou/houkokusho03/r8seitou_jimin.html",
          },
          {
            url: "https://www.pref.tochigi.lg.jp/k05/pref/senkyo/jyouhou/houkokusho03/r8kokkai_ka.html",
          },
          {
            url: "https://www.pref.tochigi.lg.jp/k05/pref/senkyo/jyouhou/houkokusho03/r8kokkai_sa.html",
          },
          {
            url: "https://www.pref.tochigi.lg.jp/k05/pref/senkyo/jyouhou/houkokusho03/r8kokkai_ha.html",
          },
          {
            url: "https://www.pref.tochigi.lg.jp/k05/pref/senkyo/jyouhou/houkokusho01/r8kokkai_ya.html",
          },
        ],
      },
    },
  },
  {
    prefCode: "10", // 群馬県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.gunma.jp/page/758542.html" }],
        relatedPages: [{ url: "https://www.pref.gunma.jp/page/758522.html" }],
      },
    },
  },
  {
    prefCode: "11", // 埼玉県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_o.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_se.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_ki.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_ri.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_si.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_sa.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_ta.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_a.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_ha.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_ho.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_e.html",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokumin.html",
          },
          { url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-jimin.html" },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-rikken.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_i.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_ko.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_su.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_na.html",
          },
          {
            url: "https://www.pref.saitama.lg.jp/e1701/seijishikin/shushi/r7/shuusi07-kokkai_no.html",
          },
        ],
        picks: [
          {
            org: "きかわだひとし後援会",
            pdf: "https://www.pref.saitama.lg.jp/documents/289583/07_100150.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "税理士によるほさかやすし後援会",
            pdf: "https://www.pref.saitama.lg.jp/documents/289589/07_100500.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "幸手市三幸会",
            pdf: "https://www.pref.saitama.lg.jp/documents/289586/07_100260.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "12", // 千葉県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-o.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-ta.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-mi.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-shi.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-ma.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-ha.html" },
        ],
        relatedPages: [
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokumin.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/jimin.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/rikken.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-ku.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-ko.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-sa.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-se.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-chi.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-no.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-mo.html" },
          { url: "https://www.pref.chiba.lg.jp/senkan/shikin/ichiran/20261130/kokkan-wa.html" },
        ],
      },
    },
  },
  {
    prefCode: "13", // 東京都
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.senkyo.metro.tokyo.lg.jp/organization/shuushihoukoku-syokan/shikin20261118/kokkai20261118",
            published: "令和8年11月18日の定期公表",
          },
          {
            url: "https://www.senkyo.metro.tokyo.lg.jp/organization/shuushihoukoku-syokan/seijishikin-tsuika20261119",
            published: "令和8年11月19日の追加公表",
            only: /\/20261119-07tsuika\d+$/,
          },
        ],
        picks: [
          {
            org: "若博",
            pdf: "https://www.senkyo.metro.tokyo.lg.jp/documents/d/senkyo/07teiki-wa_007",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "ながつま昭を応援する会",
            pdf: "https://www.senkyo.metro.tokyo.lg.jp/documents/d/senkyo/07teiki-na_021",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "葛栄会",
            pdf: "https://www.senkyo.metro.tokyo.lg.jp/documents/d/senkyo/07teiki-ka_035",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "くじらの会",
            pdf: "https://www.senkyo.metro.tokyo.lg.jp/documents/d/senkyo/07teiki-ku_006",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "14", // 神奈川県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0101kuni_a/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0106kuni_ka/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0110kuni_ko/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0112kuni_si/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0111kuni_sa/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0122kuni_ni/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0128kuni_hu/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0130kuni_ho/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0131kuni_ma/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0132kuni_mi/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0144kuni_wa/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0206kanri_ka/index.html" },
        ],
        relatedPages: [
          {
            url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0002kokuminnminnshutou/index.html",
          },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0005jiyuuminsyutou/index.html" },
          {
            url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0006nipponishinnokai/index.html",
          },
          {
            url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0008rikkenminsyutou/index.html",
          },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0102kuni_i/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0109kuni_ke/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0121kuni_na/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0138kuni_yo/index.html" },
          { url: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0140kuni_ri/index.html" },
        ],
        // 国会議員関係政治団体と資金管理団体の「か」のページに、この名前の団体がない（2026-12-17 に確かめた）
        notListed: [
          {
            org: "金澤ゆい後援会",
            page: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0206kanri_ka/index.html",
          },
        ],
        picks: [
          {
            org: "川崎の未来を考える会",
            pdf: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0106kuni_ka/07_9567.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "笠友会",
            pdf: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0140kuni_ri/01_8069.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "15", // 新潟県
    cite: { to: "top", url: "https://www.pref.niigata.lg.jp/" },
    years: {
      2025: {
        pages: [
          { url: "https://www.pref.niigata.lg.jp/sec/senkyo/r7-syusihoukokusyo-teiki-kokkai.html" },
        ],
        relatedPages: [
          { url: "https://www.pref.niigata.lg.jp/sec/senkyo/r7-syusihoukokusyo-teiki-jimin.html" },
          { url: "https://www.pref.niigata.lg.jp/sec/senkyo/r7-syusihoukokusyo-teiki-rikken.html" },
        ],
        picks: [
          {
            org: "新智水会",
            pdf: "https://www.pref.niigata.lg.jp/uploaded/attachment/517172.pdf",
            reason: coverConfirmedOtherName("2026-12-24"),
          },
          {
            org: "智水会",
            pdf: "https://www.pref.niigata.lg.jp/uploaded/attachment/517176.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "16", // 富山県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.toyama.jp/500/kensei/kenseiunei/senkyo/iinkai/seijidantai-syushi/r7pdf-syushi/r7-kokkaigiinnkainnkeidanntai.html",
          },
        ],
      },
    },
  },
  {
    prefCode: "17", // 石川県
    cite: { to: "top", url: "https://www.pref.ishikawa.lg.jp/" },
    years: {
      2025: {
        pages: [
          { url: "https://www.pref.ishikawa.lg.jp/senkan/syuushihoukoku_r07/kokkaigiin.html" },
        ],
        relatedPages: [
          { url: "https://www.pref.ishikawa.lg.jp/senkan/syuushihoukoku_r07/seitou_kokumin.html" },
          { url: "https://www.pref.ishikawa.lg.jp/senkan/syuushihoukoku_r07/seitou_jimin.html" },
          { url: "https://www.pref.ishikawa.lg.jp/senkan/syuushihoukoku_r07/seitou_rikken.html" },
        ],
        picks: [
          {
            org: "おだけかい後援会",
            pdf: "https://www.pref.ishikawa.lg.jp/senkan/syuushihoukoku_r07/documents/2025200003.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "18", // 福井県
    cite: { to: "top", url: "https://www.pref.fukui.lg.jp/" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.fukui.lg.jp/doc/senkan/r7shuushi/kokkaigiin.html" }],
      },
    },
  },
  {
    prefCode: "19", // 山梨県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.yamanashi.jp/senkyo/shushihoukoku/20261130teiki/kokkaigiin.html",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.yamanashi.jp/senkyo/shushihoukoku/20261130teiki/jiyuminnsyutou.html",
          },
        ],
      },
    },
  },
  {
    prefCode: "20", // 長野県
    cite: { to: "top", url: "https://www.pref.nagano.lg.jp/" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.nagano.lg.jp/senkan/syuushihoukoku/r07/kokkaigiin.html",
            name: "政治資金収支報告書（令和7年）国会議員関係政治団体",
          },
        ],
      },
    },
  },
  {
    prefCode: "21", // 岐阜県。衆議院議員の資金管理団体の届出はない（2026-12-23 の名簿）
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [],
        relatedPages: [
          { url: "https://www.pref.gifu.lg.jp/page/524566.html" },
          { url: "https://www.pref.gifu.lg.jp/page/525460.html" },
        ],
      },
    },
  },
  {
    prefCode: "22", // 静岡県
    cite: { to: "page" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.shizuoka.jp/kensei/senkyo/seijishikinshushi/1086357/1086358/1086360.html",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.shizuoka.jp/kensei/senkyo/seijishikinshushi/1086357/1086358/1086359.html",
          },
          {
            url: "https://www.pref.shizuoka.jp/kensei/senkyo/seijishikinshushi/1086357/1086358/1086361.html",
          },
        ],
      },
    },
  },
  {
    prefCode: "24", // 三重県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.mie.lg.jp/SENKAN/HP/m0003000102.htm" }],
      },
    },
  },
  {
    prefCode: "25", // 滋賀県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.shiga.lg.jp/senkyo/33243.html" }],
        picks: [
          {
            org: "薬賢会",
            pdf: "https://www.pref.shiga.lg.jp/documents/33243/20260930181521.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "26", // 京都府
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          { url: "https://www.pref.kyoto.jp/senkan/r8teikikouhyou/r8kokkaigiin-shi.html" },
          { url: "https://www.pref.kyoto.jp/senkan/r8teikikouhyou/r8kokkaigiin-nishida.html" },
          { url: "https://www.pref.kyoto.jp/senkan/r8teikikouhyou/r8kokkaigiin-kou.html" },
          { url: "https://www.pref.kyoto.jp/senkan/r8teikikouhyou/r8kokkaigiin-hon.html" },
        ],
        relatedPages: [
          { url: "https://www.pref.kyoto.jp/senkan/r8teikikouhyou/r8jiyuuminsyutou.html" },
          { url: "https://www.pref.kyoto.jp/senkan/r8teikikouhyou/r8nihonishinnokai.html" },
          { url: "https://www.pref.kyoto.jp/senkan/r8teikikouhyou/r8kokkaigiin-izumi.html" },
          { url: "https://www.pref.kyoto.jp/senkan/r8teikikouhyou/r8-kokkai-ki.html" },
          { url: "https://www.pref.kyoto.jp/senkan/r8teikikouhyou/r8kokkaigiin-zei.html" },
        ],
        picks: [
          {
            org: "康風会",
            pdf: "https://www.pref.kyoto.jp/senkan/r8teikikouhyou/documents/7-k-3273.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "27", // 大阪府
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.osaka.lg.jp/o190010/senkan/syuushikouhyou/r7teiki/r7kokkai.html",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.osaka.lg.jp/o190010/senkan/syuushikouhyou/r7teiki/r7jiyuminsyu.html",
          },
          {
            url: "https://www.pref.osaka.lg.jp/o190010/senkan/syuushikouhyou/r7teiki/r7ishin.html",
          },
          {
            url: "https://www.pref.osaka.lg.jp/o190010/senkan/syuushikouhyou/r7teiki/r7komei.html",
          },
        ],
        picks: [
          {
            org: "譲友会",
            pdf: "https://www.pref.osaka.lg.jp/documents/141852/07ac0108.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "政敬会",
            pdf: "https://www.pref.osaka.lg.jp/documents/141852/07se0276.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "医なお会",
            pdf: "https://www.pref.osaka.lg.jp/documents/141852/07ab0546.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "薬渡会",
            pdf: "https://www.pref.osaka.lg.jp/documents/141852/07ya0255.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "秀和会",
            pdf: "https://www.pref.osaka.lg.jp/documents/141852/07sb0376.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "28", // 兵庫県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          { url: "https://web.pref.hyogo.lg.jp/si01/senkyo/r7shuushihoukoku/kokkaikankei.html" },
        ],
        relatedPages: [
          { url: "https://web.pref.hyogo.lg.jp/si01/senkyo/r7shuushihoukoku/koumeitou.html" },
          {
            url: "https://web.pref.hyogo.lg.jp/si01/senkyo/r7shuushihoukoku/kokuminminshutou.html",
          },
          { url: "https://web.pref.hyogo.lg.jp/si01/senkyo/r7shuushihoukoku/jiyuuminshutou.html" },
          {
            url: "https://web.pref.hyogo.lg.jp/si01/senkyo/r7shuushihoukoku/nipponishinnokai.html",
          },
        ],
        picks: [
          {
            org: "税理士による衆議院議員関よしひろ後援会",
            pdf: "https://web.pref.hyogo.lg.jp/si01/senkyo/r7shuushihoukoku/documents/010734.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "芳香会",
            pdf: "https://web.pref.hyogo.lg.jp/si01/senkyo/r7shuushihoukoku/documents/011296.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "29", // 奈良県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          { url: "https://www.pref.nara.lg.jp/n173/p029074.html" },
          { url: "https://www.pref.nara.lg.jp/n173/p029075.html" },
        ],
        relatedPages: [
          { url: "https://www.pref.nara.lg.jp/n173/p029083.html" },
          { url: "https://www.pref.nara.lg.jp/n173/p029065.html" },
          { url: "https://www.pref.nara.lg.jp/n173/p029080.html" },
          { url: "https://www.pref.nara.lg.jp/n173/p029082.html" },
          { url: "https://www.pref.nara.lg.jp/n173/p029064.html" },
        ],
      },
    },
  },
  {
    prefCode: "30", // 和歌山県。衆議院議員の資金管理団体の届出はない（2026-12-23 の名簿）
    cite: { to: "top", url: "https://www.pref.wakayama.lg.jp/" },
    years: {
      2025: {
        pages: [],
        relatedPages: [
          {
            url: "https://www.pref.wakayama.lg.jp/prefg/010600/wsenkan/kouhyou/r4teiki/d00223317.html",
          },
        ],
      },
    },
  },
  {
    prefCode: "31", // 鳥取県
    cite: { to: "top", url: "https://www.pref.tottori.lg.jp/" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.tottori.lg.jp/330172.htm",
            name: "政治資金収支報告書（PDF）の公表（令和8年11月20日公表）（令和7年定期公表） ＞ 資金管理団体（ら～ろ）",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.tottori.lg.jp/330159.htm",
            name: "政治資金収支報告書（PDF）の公表（令和8年11月20日公表）（令和7年定期公表） ＞ 政党の支部（自由民主党）",
          },
          {
            url: "https://www.pref.tottori.lg.jp/330174.htm",
            name: "政治資金収支報告書（PDF）の公表（令和8年11月20日公表）（令和7年定期公表） ＞ その他の政治団体（あ～お）",
          },
        ],
      },
    },
  },
  {
    prefCode: "32", // 島根県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.shimane.lg.jp/admin/commission/senkyo/shimane_senkyo/sikin/R7teiki/sikinn_ta_r07.html",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.shimane.lg.jp/admin/commission/senkyo/shimane_senkyo/sikin/R7teiki/sonota_ta_r07.html",
          },
          {
            url: "https://www.pref.shimane.lg.jp/admin/commission/senkyo/shimane_senkyo/sikin/R7teiki/sonota_sa_r07.html",
          },
          {
            url: "https://www.pref.shimane.lg.jp/admin/commission/senkyo/shimane_senkyo/sikin/R7teiki/jiyuuminnshutou_r07.html",
          },
        ],
      },
    },
  },
  {
    prefCode: "33", // 岡山県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.okayama.lg.jp/page/1063321.html" }],
        relatedPages: [
          { url: "https://www.pref.okayama.lg.jp/page/1063320.html" },
          { url: "https://www.pref.okayama.lg.jp/page/1063322.html" },
          { url: "https://www.pref.okayama.lg.jp/page/1063323.html" },
          { url: "https://www.pref.okayama.lg.jp/page/1063325.html" },
        ],
      },
    },
  },
  {
    prefCode: "34", // 広島県
    cite: { to: "top", url: "https://www.pref.hiroshima.lg.jp/" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.hiroshima.lg.jp/site/sennkyokannriiinkai/shushihoukokusho-08teiki-kokkaigiin.html",
            name: "令和8年11月27日公表 政治資金収支報告書（令和7年分定期公表） ＞ 国会議員関係政治団体（政党の支部を除く。）",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.hiroshima.lg.jp/site/sennkyokannriiinkai/shushihoukokusho-08teiki-seitoushibu.html",
            name: "令和8年11月27日公表 政治資金収支報告書（令和7年分定期公表） ＞ 政党の支部",
          },
        ],
      },
    },
  },
  {
    prefCode: "35", // 山口県。衆議院議員の資金管理団体の届出はない（2026-12-23 の名簿）
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [],
        relatedPages: [{ url: "https://www.pref.yamaguchi.lg.jp/site/senkyo/350348.html" }],
        picks: [
          {
            org: "自由民主党山口県第一選挙区支部",
            pdf: "https://www.pref.yamaguchi.lg.jp/uploaded/attachment/253597.pdf",
            rest: ["https://www.pref.yamaguchi.lg.jp/uploaded/attachment/253598.pdf"],
            reason: SPLIT_IN_TWO,
          },
          {
            org: "自由民主党山口県第二選挙区支部",
            pdf: "https://www.pref.yamaguchi.lg.jp/uploaded/attachment/255583.pdf",
            rest: ["https://www.pref.yamaguchi.lg.jp/uploaded/attachment/253593.pdf"],
            reason: SPLIT_IN_TWO,
          },
          {
            org: "自由民主党山口県第三選挙区支部",
            pdf: "https://www.pref.yamaguchi.lg.jp/uploaded/attachment/254640.pdf",
            rest: ["https://www.pref.yamaguchi.lg.jp/uploaded/attachment/257212.pdf"],
            reason: SPLIT_IN_TWO,
          },
        ],
      },
    },
  },
  {
    prefCode: "36", // 徳島県
    cite: { to: "top", url: "https://www.pref.tokushima.lg.jp/" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.tokushima.lg.jp/kenseijoho/senkyo/7316364/" }],
        relatedPages: [
          { url: "https://www.pref.tokushima.lg.jp/kenseijoho/senkyo/7316303/" },
          { url: "https://www.pref.tokushima.lg.jp/kenseijoho/senkyo/7316368/" },
          { url: "https://www.pref.tokushima.lg.jp/kenseijoho/senkyo/7316374/" },
          { url: "https://www.pref.tokushima.lg.jp/kenseijoho/senkyo/7316382/" },
        ],
        picks: [
          {
            org: "俊交会",
            pdf: "https://www.pref.tokushima.lg.jp/file/attachment/1080417.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
        ],
      },
    },
  },
  {
    prefCode: "37", // 香川県
    cite: { to: "pdf" },
    years: {
      2025: {
        // 2026-12-23 に、サイトの作りが変わって場所が移ったので直した（前の URL は 404）
        pages: [
          {
            url: "https://www.pref.kagawa.lg.jp/kensei/senkyo/1019140/1019164/1029065/1029076/1029077.html",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.kagawa.lg.jp/kensei/senkyo/1019140/1019164/1029065/1029066/1029068.html",
          },
          {
            url: "https://www.pref.kagawa.lg.jp/kensei/senkyo/1019140/1019164/1029065/1029066/1029071.html",
          },
          {
            url: "https://www.pref.kagawa.lg.jp/kensei/senkyo/1019140/1019164/1029065/1029066/1029075.html",
          },
          {
            url: "https://www.pref.kagawa.lg.jp/kensei/senkyo/1019140/1019164/1029065/1029079/1029080.html",
          },
          {
            url: "https://www.pref.kagawa.lg.jp/kensei/senkyo/1019140/1019164/1029065/1029079/1029082.html",
          },
          {
            url: "https://www.pref.kagawa.lg.jp/kensei/senkyo/1019140/1019164/1029065/1029079/1029083.html",
          },
          {
            url: "https://www.pref.kagawa.lg.jp/kensei/senkyo/1019140/1019164/1029065/1029079/1029085.html",
          },
        ],
      },
    },
  },
  {
    prefCode: "38", // 愛媛県
    cite: { to: "top", url: "https://www.pref.ehime.jp/" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.ehime.jp/page/146731.html",
            name: "令和7年分政治資金収支報告書（令和8年11月27日定期公表分） ＞ 国会議員関係政治団体",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.ehime.jp/page/146742.html",
            name: "令和7年分政治資金収支報告書（令和8年11月27日定期公表分） ＞ 自由民主党",
          },
        ],
      },
    },
  },
  {
    prefCode: "39", // 高知県。衆議院議員の資金管理団体の届出はない（2026-12-23 の名簿）
    cite: { to: "top", url: "https://www.pref.kochi.lg.jp/" },
    years: {
      2025: {
        pages: [],
        relatedPages: [{ url: "https://www.pref.kochi.lg.jp/doc/2026111700149/" }],
      },
    },
  },
  {
    prefCode: "40", // 福岡県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.fukuoka.lg.jp/contents/seizishikinkouhyou-r81127-shikinkanri.html",
          },
          { url: "https://www.pref.fukuoka.lg.jp/contents/seizishikinkouhyou-r81127-sonota.html" },
          {
            url: "https://www.pref.fukuoka.lg.jp/contents/seizishikinkouhyou-r81127-kokkaigiin.html",
          },
        ],
      },
    },
  },
  {
    prefCode: "41", // 佐賀県。衆議院議員の資金管理団体の届出はない（2026-12-23 の名簿）
    cite: { to: "top", url: "https://www.pref.saga.lg.jp/" },
    years: {
      2025: {
        pages: [],
        relatedPages: [
          { url: "https://www.pref.saga.lg.jp/kiji003122044/index.html" },
          { url: "https://www.pref.saga.lg.jp/kiji003122057/index.html" },
          { url: "https://www.pref.saga.lg.jp/kiji003122058/index.html" },
          { url: "https://www.pref.saga.lg.jp/kiji003122062/index.html" },
        ],
      },
    },
  },
  {
    prefCode: "42", // 長崎県。衆議院議員の資金管理団体の届出はない（2026-12-23 の名簿）
    cite: { to: "top", url: "https://www.pref.nagasaki.jp/" },
    years: {
      2025: { pages: [], relatedPages: [{ url: "https://www.pref.nagasaki.jp/doc/55560.html" }] },
    },
  },
  {
    prefCode: "43", // 熊本県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.kumamoto.jp/soshiki/147/282189.html" }],
      },
    },
  },
  {
    prefCode: "44", // 大分県
    cite: { to: "top", url: "https://www.pref.oita.jp/" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.oita.jp/soshiki/25000/r8kokkaigiinn.html",
            name: "政治資金収支報告書の公表 ＞ 国会議員関係政治団体（令和8年11月定期公表分再掲）",
          },
        ],
      },
    },
  },
  {
    prefCode: "45", // 宮崎県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.miyazaki.lg.jp/senkyo/kense/senkyo/seijishikin/public/teiki/2025/sonota/02sonotanoseijidantai_kokkaigiinkankeidantai.html",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.miyazaki.lg.jp/senkyo/kense/senkyo/seijishikin/public/teiki/2025/seitou/08rikkenminshutou.html",
          },
          {
            url: "https://www.pref.miyazaki.lg.jp/senkyo/kense/senkyo/seijishikin/public/teiki/2025/seitou/02kokuminminsyutou.html",
          },
          {
            url: "https://www.pref.miyazaki.lg.jp/senkyo/kense/senkyo/seijishikin/public/teiki/2025/seitou/05jiyuuminshutou.html",
          },
        ],
      },
    },
  },
  {
    prefCode: "46", // 鹿児島県。衆議院議員の資金管理団体の届出はない（2026-12-23 の名簿）
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [],
        relatedPages: [
          { url: "https://www.pref.kagoshima.jp/ka01/kensei/senkyo/shikin/seijishikin-r7.html" },
        ],
        picks: [
          {
            org: "みたぞのさとし後援会",
            pdf: "https://www.pref.kagoshima.jp/ka01/kensei/senkyo/shikin/documents/131193_20261104084746-1.pdf",
            reason: coverConfirmed("2026-12-24"),
          },
          {
            org: "自由民主党鹿児島県第四選挙区支部",
            pdf: "https://www.pref.kagoshima.jp/ka01/kensei/senkyo/shikin/documents/131193_20261030092000-1.pdf",
            rest: [
              "https://www.pref.kagoshima.jp/ka01/kensei/senkyo/shikin/documents/131193_20261030092037-1.pdf",
            ],
            reason: SPLIT_IN_TWO,
          },
        ],
      },
    },
  },
  {
    prefCode: "47", // 沖縄県
    cite: { to: "top", url: "https://www.pref.okinawa.lg.jp/" },
    years: {
      2025: {
        pages: [
          {
            url: "https://www.pref.okinawa.lg.jp/kensei/senkyo/1004929/1042146.html",
            name: "政治資金収支報告書の公表 ＞ 第12条関係（令和7年分政党以外）カ行～サ行",
          },
          {
            url: "https://www.pref.okinawa.lg.jp/kensei/senkyo/1004929/1042147.html",
            name: "政治資金収支報告書の公表 ＞ 第12条関係（令和7年分政党以外）タ行～ナ行",
          },
          {
            url: "https://www.pref.okinawa.lg.jp/kensei/senkyo/1004929/1042148.html",
            name: "政治資金収支報告書の公表 ＞ 第12条関係（令和7年分政党以外）ハ行～ワ行",
          },
        ],
        relatedPages: [
          {
            url: "https://www.pref.okinawa.lg.jp/kensei/senkyo/1004929/1042143.html",
            name: "政治資金収支報告書の公表 ＞ 第12条関係（令和7年分政党）",
          },
        ],
      },
    },
  },
];

/** 取得してよいホスト（sources/hosts.ts） */
export const PREF_FUNDS_HOSTS: readonly string[] = [
  ...new Set(
    PREF_FUNDS_SITES.flatMap((s) =>
      Object.values(s.years).flatMap((y) =>
        [...y.pages, ...(y.relatedPages ?? [])].map((p) => new URL(p.url).host),
      ),
    ),
  ),
];

/** 登録のあるいちばん新しい年分 */
export function latestPrefFundsYear(): number {
  return Math.max(...PREF_FUNDS_SITES.flatMap((s) => Object.keys(s.years).map(Number)));
}

export interface PrefFundsRow {
  /** リンクの文字（大きさの表示などを含む、ページの書き方のまま） */
  label: string;
  pdfUrl: string;
  /** かっこ書きのうち、訂正のこと（「令和8年12月1日訂正」）。サイトに書かれているまま */
  correction?: string;
  /** 「解散」の見出しの下にある（団体名で探すときは使わない。運営者が確かめて登録した picks だけが使う） */
  dissolved?: true;
}

export interface PrefFundsList {
  /** ページの名前（出典の題名に使う） */
  pageName: string;
  rows: PrefFundsRow[];
}

const BRACKET = /\s*[([【]([^()[\]【】]*)[)\]】]\s*$/;
/** 団体名の一部でも、団体を見分ける手がかりでもないと分かっているかっこ書き：形式・大きさ、番号、訂正の日、区分の印 */
const KNOWN_NOTE = /PDF|\d\s*(?:KB|MB|キロバイト|メガバイト)|^\d+$|訂正|^資$/i;

export interface LabelNames {
  /** 団体名。前の番号を除いた名前と、除かない名前（数字で始まる団体名がある） */
  names: string[];
  /**
   * 決まった形でないかっこ書きがあるとき、それも除いた名前。かっこの中が議員の名前など、同じ名前の団体を見分ける印かも
   * しれないので、この名前だけで合っても、その団体とは決めない
   */
  unsure: string[];
  correction?: string;
}

/**
 * リンクの文字から団体名を取り出す。都道府県ごとに、団体名の前に番号（「2008_」「306」）、うしろに大きさや
 * 訂正の日（「(PDF:548KB)」「[PDFファイル/468KB]」「（令和8年12月1日訂正）」「(010019)」）が付く
 */
export function orgNamesInLabel(label: string): LabelNames {
  let s = label
    .normalize("NFKC")
    .replace(/(?:新しい|別)ウ[ィイ]ンドウ.*$/, "")
    .replace(/\s*PDFファイル\s*(?=$|\[)/i, " ")
    .trim();
  let correction: string | undefined;
  let certain: string | undefined;
  for (let m = BRACKET.exec(s); m && m.index > 0; m = BRACKET.exec(s)) {
    const inside = (m[1] ?? "").trim();
    if (/訂正/.test(inside)) correction = inside;
    if (!KNOWN_NOTE.test(inside)) certain ??= s;
    s = s.slice(0, m.index).trim();
  }
  const forms = (name: string) =>
    [...new Set([name, name.replace(/^\d+[\s_.:-]*/, "").trim()])].filter((n) => n !== "");
  return {
    names: forms(certain ?? s),
    unsure: certain === undefined ? [] : forms(s),
    ...(correction ? { correction } : {}),
  };
}

/** 団体名を比べるための形：全角と半角、長音とハイフン、中黒・空白・句読点の違いを除く（字体の違いは残す） */
const orgKey = (name: string) =>
  normalizeName(name)
    .replace(/[-‐‑–—−]/g, "ー")
    .replace(/[・･.,、。「」『』"'’]/g, "");

/**
 * 一覧のページを読む。PDF へのリンクが1つもなければ止める（ページの作りが変わったとき）。
 * 「解散」の見出しの下には印を付ける（定期公表の報告書とは別の、解散したときの報告書が並ぶ）
 */
export function parsePrefFundsPage(html: string, page: PrefFundsPage, year: number): PrefFundsList {
  const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)]
    .map((m) => cellText(m[1] ?? ""))
    .filter((t) => t !== "");
  const title = cellText(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  // 見出しに別の年分が書かれていれば止める（登録した URL の年分の間違い。去年のページを今年の分として読まないように）。
  // 見出しに年分のないページもあるので、登録するときに人が確かめる
  const years = [
    ...`${headings.join(" ")} ${title}`.normalize("NFKC").matchAll(/令和(\d+)年分/g),
  ].map((m) => 2018 + Number(m[1]));
  if (!page.only && years.length > 0 && !years.includes(year))
    throw new Error(`一覧のページの年分が${year}年分ではありません：${page.url}`);
  const rows = new Map<string, PrefFundsRow>();
  /** いまの位置にかかる見出し（見出しの段 → 文字） */
  const sections = new Map<number, string>();
  const parts =
    /<h([2-6])\b[^>]*>([\s\S]*?)<\/h\1>|<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(parts)) {
    if (m[1] !== undefined) {
      const level = Number(m[1]);
      for (const l of [...sections.keys()]) if (l >= level) sections.delete(l);
      sections.set(level, cellText(m[2] ?? ""));
      continue;
    }
    const dissolved = [...sections.values()].some((t) => t.includes("解散"));
    const label = cellText(m[4] ?? "");
    let url: URL;
    try {
      url = new URL(cellText(m[3] ?? ""), page.url);
    } catch {
      continue;
    }
    // PDF の URL に拡張子のないサイト（東京都）は、リンクの文字の「PDF」で見分ける
    if (!/\.pdf$/i.test(url.pathname) && !/PDF/i.test(label.normalize("NFKC"))) continue;
    if (page.only && !page.only.test(url.pathname)) continue;
    const { names, correction } = orgNamesInLabel(label);
    if (names.length === 0) continue;
    url.hash = "";
    rows.set(`${url.href} ${label}`, {
      label,
      pdfUrl: url.href,
      ...(correction ? { correction } : {}),
      ...(dissolved ? { dissolved: true as const } : {}),
    });
  }
  if (![...rows.values()].some((r) => !r.dissolved))
    throw new Error(`一覧のページに PDF へのリンクがありません：${page.url}`);
  return { pageName: page.name ?? headings.at(-1) ?? title, rows: [...rows.values()] };
}

/** 1字の違い・足し・抜けを1と数えた、2つの名前の違い */
function distance(a: string, b: string): number {
  const [x, y] = [[...a], [...b]];
  let prev = y.map((_, j) => j + 1);
  x.forEach((c, i) => {
    const next: number[] = [];
    y.forEach((d, j) => {
      const diagonal = j === 0 ? i : (prev[j - 1] ?? 0);
      const left = j === 0 ? i + 1 : (next[j - 1] ?? 0);
      next.push(Math.min(diagonal + (c === d ? 0 : 1), left + 1, (prev[j] ?? 0) + 1));
    });
    prev = next;
  });
  return prev.at(-1) ?? x.length;
}

/**
 * 一覧にある、よく似た名前（違いが2字まで。5字より短い名前は1字まで。か、片方がもう片方を含む）。
 * 報告書が見つからないときの、人が探す手がかり。自動では使わない。番号だけが違う政党の支部は別の支部なので出さない
 */
export function similarOrgNames(
  rows: readonly Pick<PrefFundsRow, "label">[],
  orgName: string,
): string[] {
  const want = orgKey(orgName);
  const number = (s: string) => s.replace(/[0-9〇一二三四五六七八九十]+/g, "#");
  const allowed = [...want].length < 5 ? 1 : 2;
  const names = new Set(rows.flatMap((r) => orgNamesInLabel(r.label).names));
  return [...names]
    .filter((n) => {
      const key = orgKey(n);
      if (key.length < 3 || number(key) === number(want)) return false;
      return key.includes(want) || want.includes(key) || distance(key, want) <= allowed;
    })
    .slice(0, 3);
}

/**
 * 一覧の行から、その団体の報告書を探す。同じ PDF への行は1つとみる。
 * 字体まで同じ名前を先に探し（「龍の会」と「竜の会」は別の団体）、なければ字体の違いを除いて探す。
 * 違う PDF が2つ以上あるときと、決まった形でないかっこ書きを除かないと合わないときは決めない（ambiguous）
 */
export function findPrefFundsRow<T extends Pick<PrefFundsRow, "label" | "pdfUrl" | "dissolved">>(
  rows: readonly T[],
  orgName: string,
): { kind: "found"; row: T } | { kind: "none" } | { kind: "ambiguous"; rows: T[] } {
  const want = orgKey(orgName);
  const read = rows
    .filter((row) => !row.dissolved)
    .map((row) => ({ row, ...orgNamesInLabel(row.label) }));
  for (const same of [
    (n: string) => orgKey(n) === want,
    (n: string) => comparableName(orgKey(n)) === comparableName(want),
  ]) {
    const hits = read.filter((r) => r.names.some(same) || r.unsure.some(same));
    if (hits.length === 0) continue;
    const byPdf = [...new Map(hits.map((r) => [r.row.pdfUrl, r.row])).values()];
    const row = hits.find((r) => r.names.some(same))?.row;
    return byPdf.length === 1 && row ? { kind: "found", row } : { kind: "ambiguous", rows: byPdf };
  }
  return { kind: "none" };
}
