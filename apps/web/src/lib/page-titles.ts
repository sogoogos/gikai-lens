/**
 * 検索結果に出る題名（title）と説明文（meta description）の作り方（仕様10章）。
 *
 * 載せるのは、そのページの本文に出典つきで載っている値だけ。データなしの項目は、題名にも説明文にも書かない
 * （「年齢」と書いてあるのに、ページに年齢がないことのないように）。
 * 公開から約2週間の検索の実績（2026-12-08〜18）で、議員は「（氏名） 年齢」、委員会は「メンバー」などで
 * 探されていて、1ページ目に出ても開かれていなかったので、年齢と、委員の人数・委員長を入れる。
 */
import { formatDate } from "./format.ts";

export interface MemberTitleInput {
  name: string;
  kana: string;
  /** 「衆議院議員」「元衆議院議員」 */
  label: string;
  /** 選挙区の名前（なければ「データなし」） */
  district: string;
  /** いまの議員か（元議員には年齢・いまの委員会を出さない。決定事項35） */
  current: boolean;
  /** 年齢の表示用の文字（「61」「65〜66」）。出さないとき・分からないときは null */
  age: string | null;
  /** 政治資金の数値を載せているか */
  funds: boolean;
}

export function memberTitle(m: MemberTitleInput, siteName: string): string {
  const topics = [
    m.age === null ? null : "年齢",
    "経歴",
    m.funds ? "政治資金" : null,
    m.current ? "委員会" : "選挙の結果",
  ].filter((t) => t !== null);
  return `${m.name}（${m.kana}）${m.label}・${m.district}｜${topics.join("・")}｜${siteName}`;
}

/** facts：会派・選挙区・当選回数（「A会、A県第1区、当選3回」）。なければ空 */
export function memberDescription(m: MemberTitleInput & { facts: string }): string {
  const facts = [m.facts, m.age === null ? "" : `${m.age}歳`].filter((f) => f !== "").join("、");
  const paren = facts ? `（${facts}${m.current ? "" : "。在職当時"}）` : "";
  const topics = `${m.current ? "経歴・役職・所属委員会" : "経歴・選挙の結果"}${m.funds ? "・政治資金（資金管理団体の収支）" : ""}`;
  return `${m.name}（${m.kana}）は${m.label}${paren}。${topics}を出典付きで掲載しています。`;
}

export interface CommitteeTitleInput {
  /** 「衆議院」 */
  chamber: string;
  committee: string;
  /** 委員（役職の順）。会派は、ページの表と同じ略称（なければ null） */
  members: { title: string; name: string; faction: string | null }[];
  /** 委員名簿の取得日 */
  retrievedAt: readonly string[];
  /** 院の解散中（委員は、解散したときの委員。決定事項47②） */
  dissolved?: boolean;
}

export function committeeTitle(
  c: Pick<CommitteeTitleInput, "chamber" | "committee" | "members" | "dissolved">,
  siteName: string,
): string {
  const count =
    c.members.length > 0 ? `（${c.dissolved ? "解散したときの" : ""}${c.members.length}人）` : "";
  return `${c.chamber} ${c.committee}の委員名簿${count}｜${siteName}`;
}

/** 委員会の代表（委員長。憲法審査会などは会長） */
const HEADS = ["委員長", "会長"];

export function committeeDescription(c: CommitteeTitleInput): string {
  if (c.members.length === 0) return `${c.chamber}の${c.committee}。委員のデータはありません。`;
  const heads = c.members.filter((m) => HEADS.includes(m.title));
  // 空席のときや、1人に決まらないときは書かない
  const head = heads.length === 1 ? heads[0] : undefined;
  const titles = [...new Set(c.members.map((m) => m.title))].join("・");
  const latest = [...c.retrievedAt].sort().at(-1);
  return [
    `${c.chamber}の${c.committee}の${c.dissolved ? "、解散したときの" : ""}委員${c.members.length}人の一覧`,
    `（${c.chamber}の委員名簿をもとに作成${latest ? `。${formatDate(latest)}取得` : ""}）。`,
    head ? `${head.title}は${head.name}${head.faction ? `（${head.faction}）` : ""}。` : "",
    `${titles}の氏名と会派を、出典付きで掲載しています。`,
  ].join("");
}
