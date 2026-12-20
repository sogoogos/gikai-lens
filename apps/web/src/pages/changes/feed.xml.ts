/** 最近の変更の Atom フィード（決定事項36）。1日の変更を1項目、訂正は1件ずつ */
import type { APIRoute } from "astro";
import { siteConfig } from "../../../../../gikai-lens.config.ts";
import { type AtomEntry, absoluteLinks, atomXml, xmlText } from "../../lib/atom.ts";
import { allChangeDays, CHANGES_SINCE, type ChangesDay } from "../../lib/changes-view.ts";
import { isSample } from "../../lib/data.ts";
import { formatDate, formatNumber } from "../../lib/format.ts";
import { urls } from "../../lib/urls.ts";

/** フィードに載せる項目の数（古いものは月ごとのページで読む） */
const MAX_ENTRIES = 50;
const site = (path: string) => new URL(path, siteConfig.siteUrl).href;
/** 項目の ID のもと。サイトのドメインを変えても、これは変えない（フィードリーダーに、全部が新しい項目に見えてしまうため） */
const tag = (rest: string) => `tag:gikai-lens.org,2026:${rest}`;
const link = (name: string, href: string | null) =>
  href ? `<a href="${xmlText(href)}">${xmlText(name)}</a>` : xmlText(name);

const dayHtml = (d: ChangesDay): string =>
  d.groups
    .map(
      (g) =>
        `<h3>${link(g.heading, g.href)}</h3><ul>${g.lines
          .map(
            (l) =>
              `<li>${xmlText(l.label)}：${l.items
                .map((x) => `${link(x.name, x.href)}${x.detail ? `（${xmlText(x.detail)}）` : ""}`)
                .join("、")}</li>`,
          )
          .join("")}</ul><p>出典：${g.sources
          .map(
            (s) =>
              `${link(s.title, s.url)}（${xmlText(s.publisher)}・取得日 ${formatDate(s.retrievedAt)}）`,
          )
          .join("、")}</p>`,
    )
    .join("");

export const GET: APIRoute = async () => {
  const entries = (await allChangeDays()).flatMap((d): AtomEntry[] => {
    const month = urls.changes(d.date.slice(0, 7));
    return [
      ...(d.groups.length > 0
        ? [
            {
              id: tag(`changes:${d.date}`),
              title: `${formatDate(d.date)}に確かめた公式の資料の変更（${formatNumber(d.count)}件）`,
              url: site(`${month}#d-${d.date}`),
              date: d.date,
              html: dayHtml(d),
              category: "公式の資料の変更",
            },
          ]
        : []),
      ...d.corrections.map((c) => ({
        id: tag(`corrections:${c.id}`),
        title: `訂正：${c.data.title}`,
        url: site(`${month}#c-${c.id}`),
        date: d.date,
        html: c.rendered?.html ?? "",
        category: "議会レンズの訂正",
      })),
    ];
  });
  const xml = atomXml({
    id: tag("changes"),
    title: `${siteConfig.name}：最近の変更${isSample ? "（サンプルデータ・架空）" : ""}`,
    subtitle: "国会議員・会派・政党・委員会の公式の資料の変更と、議会レンズの誤りの訂正",
    url: site(urls.changes()),
    selfUrl: site(urls.changesFeed()),
    author: siteConfig.name,
    fallbackDate: CHANGES_SINCE,
    entries: entries
      .slice(0, MAX_ENTRIES)
      .map((e) => ({ ...e, html: absoluteLinks(e.html, siteConfig.siteUrl) })),
  });
  return new Response(xml, { headers: { "Content-Type": "application/atom+xml; charset=utf-8" } });
};
