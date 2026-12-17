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
}

export interface PrefFundsYear {
  pages: readonly PrefFundsPage[];
  /** この年分の一覧に報告書がないと確かめた団体（名簿の団体名と、載っているはずのページ）。「報告書が見つからない」と記録する */
  notListed?: readonly { org: string; page: string }[];
}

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
  },
  {
    prefCode: "23", // 愛知県。サイトが自動の取得に 403 を返す
    url: "https://www.pref.aichi.jp/",
    reason: "愛知県のサイトが自動の取得を受け付けていないため、取り込んでいません",
    checkedOn: "2026-12-10",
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
      },
    },
  },
  {
    prefCode: "02", // 青森県
    cite: { to: "page" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.aomori.lg.jp/soshiki/senkan/07_kokkaikenkei.html" }],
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
      },
    },
  },
  {
    prefCode: "10", // 群馬県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.gunma.jp/page/758542.html" }],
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
          },
          {
            url: "https://www.senkyo.metro.tokyo.lg.jp/organization/shuushihoukoku-syokan/seijishikin-tsuika20261119",
            only: /\/20261119-07tsuika\d+$/,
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
        // 国会議員関係政治団体と資金管理団体の「か」のページに、この名前の団体がない（2026-12-17 に確かめた）
        notListed: [
          {
            org: "金澤ゆい後援会",
            page: "https://www.pref.kanagawa.jp/osirase/9400/r81126/0206kanri_ka/index.html",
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
      },
    },
  },
  {
    prefCode: "20", // 長野県
    cite: { to: "top", url: "https://www.pref.nagano.lg.jp/" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.nagano.lg.jp/senkan/syuushihoukoku/r07/kokkaigiin.html" }],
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
      },
    },
  },
  {
    prefCode: "31", // 鳥取県
    cite: { to: "top", url: "https://www.pref.tottori.lg.jp/" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.tottori.lg.jp/330172.htm" }],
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
      },
    },
  },
  {
    prefCode: "33", // 岡山県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.okayama.lg.jp/page/1063321.html" }],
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
      },
    },
  },
  {
    prefCode: "37", // 香川県
    cite: { to: "pdf" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.kagawa.lg.jp/senkyoi/seijishikin/teiki8/shikin_1.html" }],
      },
    },
  },
  {
    prefCode: "38", // 愛媛県
    cite: { to: "top", url: "https://www.pref.ehime.jp/" },
    years: {
      2025: {
        pages: [{ url: "https://www.pref.ehime.jp/page/146731.html" }],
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
        pages: [{ url: "https://www.pref.oita.jp/soshiki/25000/r8kokkaigiinn.html" }],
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
      },
    },
  },
  {
    prefCode: "47", // 沖縄県
    cite: { to: "top", url: "https://www.pref.okinawa.lg.jp/" },
    years: {
      2025: {
        pages: [
          { url: "https://www.pref.okinawa.lg.jp/kensei/senkyo/1004929/1042146.html" },
          { url: "https://www.pref.okinawa.lg.jp/kensei/senkyo/1004929/1042147.html" },
          { url: "https://www.pref.okinawa.lg.jp/kensei/senkyo/1004929/1042148.html" },
        ],
      },
    },
  },
];

/** 取得してよいホスト（sources/hosts.ts） */
export const PREF_FUNDS_HOSTS: readonly string[] = [
  ...new Set(
    PREF_FUNDS_SITES.flatMap((s) =>
      Object.values(s.years).flatMap((y) => y.pages.map((p) => new URL(p.url).host)),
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
  /** リンクの文字から、番号・大きさ・かっこ書きを除いた団体名 */
  orgName: string;
  pdfUrl: string;
  /** かっこ書きのうち、訂正のこと（「令和8年12月1日訂正」）。サイトに書かれているまま */
  correction?: string;
}

export interface PrefFundsList {
  /** ページの見出し（出典の題名に使う） */
  pageName: string;
  rows: PrefFundsRow[];
}

const BRACKET = /\s*[([【]([^()[\]【】]*)[)\]】]\s*$/;

/**
 * リンクの文字から団体名を取り出す。都道府県ごとに、団体名の前に番号（「2008_」「306」）、うしろに大きさや
 * 訂正の日（「(PDF:548KB)」「[PDFファイル/468KB]」「（令和8年12月1日訂正）」「(010019)」）が付く。
 * 数字で始まる団体名もあるので、番号を除いた名前と除かない名前の両方を返す
 */
export function orgNamesInLabel(label: string): { names: string[]; correction?: string } {
  let s = label
    .normalize("NFKC")
    .replace(/(?:新しい|別)ウ[ィイ]ンドウ.*$/, "")
    .replace(/\s*PDFファイル\s*(?=$|\[)/i, " ")
    .trim();
  let correction: string | undefined;
  for (let m = BRACKET.exec(s); m && m.index > 0; m = BRACKET.exec(s)) {
    const inside = m[1] ?? "";
    if (/訂正/.test(inside)) correction = inside.trim();
    s = s.slice(0, m.index).trim();
  }
  const bare = s.replace(/^\d+[\s_.:-]*/, "").trim();
  const names = [...new Set([s, bare])].filter((n) => n !== "");
  return { names, ...(correction ? { correction } : {}) };
}

/** 団体名を比べるための形：全角と半角、長音とハイフン、中黒・空白・句読点の違いを除く（字体の違いは残す） */
const orgKey = (name: string) =>
  normalizeName(name)
    .replace(/[-‐‑–—−]/g, "ー")
    .replace(/[・･.,、。「」『』"'’]/g, "");

/** 一覧のページを読む。PDF へのリンクが1つもなければ止める（ページの作りが変わったとき） */
export function parsePrefFundsPage(html: string, page: PrefFundsPage, year: number): PrefFundsList {
  const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)]
    .map((m) => cellText(m[1] ?? "").normalize("NFKC"))
    .filter((t) => t !== "");
  const title = cellText(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").normalize(
    "NFKC",
  );
  // 見出しに別の年分が書かれていれば止める（登録した URL の年分の間違い。去年のページを今年の分として読まないように）
  const years = [...`${headings.join(" ")} ${title}`.matchAll(/令和(\d+)年分/g)].map(
    (m) => 2018 + Number(m[1]),
  );
  if (!page.only && years.length > 0 && !years.includes(year))
    throw new Error(`一覧のページの年分が${year}年分ではありません：${page.url}`);
  const rows = new Map<string, PrefFundsRow>();
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = cellText(m[2] ?? "");
    let url: URL;
    try {
      url = new URL(cellText(m[1] ?? ""), page.url);
    } catch {
      continue;
    }
    // PDF の URL に拡張子のないサイト（東京都）は、リンクの文字の「PDF」で見分ける
    if (!/\.pdf$/i.test(url.pathname) && !/PDF/i.test(label.normalize("NFKC"))) continue;
    if (page.only && !page.only.test(url.pathname)) continue;
    const { names, correction } = orgNamesInLabel(label);
    const orgName = names.at(-1);
    if (!orgName) continue;
    url.hash = "";
    rows.set(`${url.href} ${label}`, {
      label,
      orgName,
      pdfUrl: url.href,
      ...(correction ? { correction } : {}),
    });
  }
  if (rows.size === 0) throw new Error(`一覧のページに PDF へのリンクがありません：${page.url}`);
  return { pageName: headings.at(-1) ?? title, rows: [...rows.values()] };
}

/**
 * 一覧の行から、その団体の報告書を探す。同じ PDF への行は1つとみる。
 * 字体まで同じ名前を先に探し（「龍の会」と「竜の会」は別の団体）、なければ字体の違いを除いて探す。
 * 違う PDF が2つ以上あれば決めない
 */
export function findPrefFundsRow<T extends Pick<PrefFundsRow, "label" | "pdfUrl">>(
  rows: readonly T[],
  orgName: string,
): { kind: "found"; row: T } | { kind: "none" } | { kind: "ambiguous"; rows: T[] } {
  const want = orgKey(orgName);
  for (const same of [
    (n: string) => orgKey(n) === want,
    (n: string) => comparableName(orgKey(n)) === comparableName(want),
  ]) {
    const hits = rows.filter((r) => orgNamesInLabel(r.label).names.some(same));
    const byPdf = [...new Map(hits.map((r) => [r.pdfUrl, r])).values()];
    if (byPdf.length === 1 && byPdf[0]) return { kind: "found", row: byPdf[0] };
    if (byPdf.length > 1) return { kind: "ambiguous", rows: byPdf };
  }
  return { kind: "none" };
}
