/**
 * 首相官邸の名簿から、内閣の役職を作る（取得・読み込み・照合）。
 * 毎回取得するのは、トップページ（いまの内閣の名簿の場所を知るため）と名簿4ページ。間隔は fetcher の設定（3秒以上）で守る。
 */
import type { Membership, Person, Role } from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { buildCabinetRoles, type CabinetRoles } from "../normalize/cabinet-roles.ts";
import type { Fetched } from "../normalize/shugiin-members.ts";
import {
  type CabinetRoster,
  findOtherRosterUrls,
  findRosterIndexUrl,
  KANTEI,
  parseCabinetRoster,
  type RosterKind,
} from "../sources/kantei.ts";
import {
  errorText,
  type Kept,
  type PreviousData,
  previousCabinetRoles,
  reasonText,
} from "./keep-previous.ts";

/** fetcher に設定する、首相官邸のサイトへの間隔 */
export const KANTEI_HOST_INTERVAL = { [KANTEI.host]: KANTEI.minIntervalMs };

function checkKanteiInterval(fetcher: PoliteFetcher): void {
  if (fetcher.intervalFor(KANTEI.host) < KANTEI.minIntervalMs)
    throw new Error(`首相官邸のサイトへの間隔が ${KANTEI.minIntervalMs} ミリ秒より短い`);
}

interface CabinetRolesContext {
  people: Person[];
  memberships: Membership[];
  prevRoles: Role[];
}

/**
 * 内閣の役職を取り込む。取得や読み取りに失敗した・名簿の人が議員一覧にいない（議員一覧が前回のままの晩に、
 * 選挙のあとの新しい内閣が載ったなど）ときは、内閣の役職だけ前回のデータのまま進む（決定事項47）
 */
export async function buildCabinetRolesOrKeepPrevious(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: CabinetRolesContext,
  previous: PreviousData | null,
): Promise<CabinetRoles & { fetched: number; kept: Kept | null }> {
  checkKanteiInterval(fetcher);
  let details: string[];
  try {
    const built = await buildCabinetRolesFromSite(fetcher, repoRoot, ctx);
    if (!previous || built.problems.length === 0) return { ...built, kept: null };
    details = built.problems;
  } catch (e) {
    if (!previous) throw e;
    details = [errorText(e)];
  }
  return {
    ...previousCabinetRoles(previous, ctx.memberships),
    notes: [],
    problems: [],
    skippedCouncillors: 0,
    fetched: 0,
    kept: {
      message: `内閣の役職を取り込めなかったので、前回のデータのままにした：${reasonText(details)}`,
      expected: false,
      details,
    },
  };
}

export async function buildCabinetRolesFromSite(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: CabinetRolesContext,
): Promise<CabinetRoles & { fetched: number }> {
  checkKanteiInterval(fetcher);
  let fetched = 0;
  const get = async (url: string) => {
    const o = await obtain(fetcher, repoRoot, url);
    if (!o.reused) fetched++;
    return o;
  };
  const text = (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b);

  const top = await get(KANTEI.topUrl);
  const indexUrl = findRosterIndexUrl(text(top.body));
  const idx = await get(indexUrl);
  const others = findOtherRosterUrls(text(idx.body), indexUrl);
  const pages: [RosterKind, string][] = [
    ["daijin", indexUrl],
    ...(Object.entries(others) as [RosterKind, string][]),
  ];

  const rosters: { kind: RosterKind; page: Fetched<CabinetRoster> }[] = [];
  for (const [kind, url] of pages) {
    const o = kind === "daijin" ? idx : await get(url);
    rosters.push({
      kind,
      page: {
        url,
        parsed: parseCabinetRoster(text(o.body), url),
        raw: o.snapshot,
        retrievedOn: o.retrievedOn,
      },
    });
  }
  return { ...buildCabinetRoles({ rosters, ...ctx }), fetched };
}
