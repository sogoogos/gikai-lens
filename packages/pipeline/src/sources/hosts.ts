/**
 * 取り込みで取得してよいホスト（出典のサイト）。PoliteFetcher の allowedHosts に渡す（cli/build.ts）。
 *
 * 出典を足したら、ここにも足す。足し忘れると実行のときに取得が止まるので、その前に気づけるよう、
 * test/source-hosts.test.ts が「src/sources/ に書かれている URL のホストが、ここにあること」を確かめる
 */
import { EGOV_LAW } from "./egov-law.ts";
import { ESTAT_TOWNS } from "./estat-towns.ts";
import { HOKKAIDO_BUREAU } from "./hokkaido-bureau.ts";
import { JAPANPOST } from "./japanpost.ts";
import { KANTEI } from "./kantei.ts";
import { NDL } from "./ndl-speech.ts";
import { PARTY_SITES } from "./party-sites.ts";
import { PREF_FUNDS_HOSTS } from "./pref-funds.ts";
import { SANGIIN_SITE } from "./sangiin.ts";
import { SHUGIIN_SITE } from "./shugiin.ts";
import { SOUMU } from "./soumu-election.ts";
import { POPULATION_SOURCE } from "./stat-population.ts";

export const SOURCE_HOSTS: readonly string[] = [
  new URL(JAPANPOST.zipUrl).host,
  new URL(EGOV_LAW.apiBase).host,
  new URL(HOKKAIDO_BUREAU.url).host,
  new URL(SOUMU.base).host,
  SHUGIIN_SITE.host,
  SANGIIN_SITE.host,
  KANTEI.host,
  NDL.host,
  // 令和2年国勢調査の町丁・字の名前。運営者が1回だけ取得する（pnpm data:fetch:estat-towns）。夜間の取り込みでは取得しない
  ESTAT_TOWNS.host,
  // 人口推計（決定事項61）。運営者が年に1回ほど取得する（pnpm data:fetch:population）。夜間の取り込みでは取得しない
  POPULATION_SOURCE.host,
  // 政党の公式サイト（所属国会議員の一覧。決定事項33）。運営者が見て登録する党（決定事項44）のサイトには、つながない
  ...PARTY_SITES.filter((s) => !s.byHand).map((s) => s.host),
  // 都道府県の選挙管理委員会の、収支報告書の公表のページ（決定事項41）。運営者が起動する「政治資金の取り込み」だけが取得する
  ...PREF_FUNDS_HOSTS,
];
