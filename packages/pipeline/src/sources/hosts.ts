/**
 * 取り込みで取得してよいホスト（出典のサイト）。PoliteFetcher の allowedHosts に渡す（cli/build.ts）。
 *
 * 出典を足したら、ここにも足す。足し忘れると実行のときに取得が止まるので、その前に気づけるよう、
 * test/source-hosts.test.ts が「src/sources/ に書かれている URL のホストが、ここにあること」を確かめる
 */
import { EGOV_LAW } from "./egov-law.ts";
import { HOKKAIDO_BUREAU } from "./hokkaido-bureau.ts";
import { JAPANPOST } from "./japanpost.ts";
import { KANTEI } from "./kantei.ts";
import { NDL } from "./ndl-speech.ts";
import { SANGIIN_SITE } from "./sangiin.ts";
import { SHUGIIN_SITE } from "./shugiin.ts";
import { SOUMU } from "./soumu-election.ts";

export const SOURCE_HOSTS: readonly string[] = [
  new URL(JAPANPOST.zipUrl).host,
  new URL(EGOV_LAW.apiBase).host,
  new URL(HOKKAIDO_BUREAU.url).host,
  new URL(SOUMU.base).host,
  SHUGIIN_SITE.host,
  SANGIIN_SITE.host,
  KANTEI.host,
  NDL.host,
];
