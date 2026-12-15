import type { Source } from "@gikai-lens/schema";

/** 出典ごとの利用条件（DATA_LICENSE.md の要約。データ配布ページに出す） */
export interface LicenseTerms {
  name: string;
  url: string | null;
  /** 使うときに要ること */
  text: string;
}

const GOV = "出典を書き、加工したときはそのことも書けば、自由に使えます（CC BY 4.0 と互換）。";

/** 配布するデータの出典に使ってよい利用条件。ここにないものを配ろうとしたら、ビルドを止める */
const TERMS: Partial<Record<Source["licenseId"], LicenseTerms>> = {
  sample: {
    name: "CC0 1.0",
    url: "https://creativecommons.org/publicdomain/zero/1.0/deed.ja",
    text: "架空のサンプルデータです。実在の人物・団体・地名とは関係ありません。",
  },
  "pdl-1.0": {
    name: "公共データ利用規約（第1.0版）",
    url: "https://www.digital.go.jp/resources/open_data/public_data_license_v1.0",
    text: GOV,
  },
  "gov-standard-2.0": {
    name: "政府標準利用規約（第2.0版）",
    url: "https://www.e-stat.go.jp/terms-of-use",
    text: GOV,
  },
  law: {
    name: "法令（著作権の対象外）",
    url: null,
    text: "法令の条文は、著作権法第13条により、著作権の対象になりません。",
  },
  "cc-by-4.0": {
    name: "CC BY 4.0",
    url: "https://creativecommons.org/licenses/by/4.0/deed.ja",
    text: "出典を書き、加工したときはそのことも書けば、自由に使えます。",
  },
  shugiin: {
    name: "衆議院ウェブサイトの規約",
    url: "https://www.shugiin.go.jp/internet/itdb_annai.nsf/html/statics/link.html",
    text: "衆議院が独自に定めた規約があり、国のオープンデータの規約より厳しいものです。衆議院のウェブサイトの内容を使えるのは著作権法で認められた範囲で、出所を書くことが要り、無断の改変は認められていません。議会レンズは、氏名・会派・委員会などの事実の項目だけを取り出し、整理・整形して載せています。文章と写真は入れていません。使うときは、規約と著作権法を確かめて、ご自身で判断してください。",
  },
  sangiin: {
    name: "参議院ホームページの規約",
    url: "https://www.sangiin.go.jp/jpn/footer/chosaku.html",
    text: "参議院が独自に定めた規約があり、国のオープンデータの規約より厳しいものです。参議院ホームページの内容を使えるのは著作権法で認められた範囲で、無断の改変は認められていません。議会レンズは、参議院ホームページの情報をもとに、事実の項目だけを整理・整形して載せています。文章と写真は入れていません。使うときは、参議院ホームページの情報をもとにしていることを書き、規約と著作権法を確かめて、ご自身で判断してください。",
  },
  "japanpost-zipcode": {
    name: "日本郵便 郵便番号データ",
    url: "https://www.post.japanpost.jp/service/search/zipcode/download/",
    text: "日本郵便は著作権を主張せず、自由に配布してよいとしています。",
  },
};

export function licenseTerms(id: Source["licenseId"]): LicenseTerms {
  const t = TERMS[id];
  if (!t) throw new Error(`データ配布：配ってよいと確かめていない利用条件（${id}）`);
  return t;
}
