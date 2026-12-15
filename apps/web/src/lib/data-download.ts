/** データ配布ページ（/data/）の中身を、サイトのデータから作る（#125、決定事項34） */
import type { Source } from "@gikai-lens/schema";
import { siteConfig } from "../../../../gikai-lens.config.ts";
import { ds, isSample, refDate, resolveSource } from "./data.ts";
import {
  buildDataFiles,
  type DataFile,
  type DataFileContext,
  sourceIdsOfFile,
  toCsv,
  toJson,
  updatedAtOf,
} from "./data-files.ts";
import { urls } from "./urls.ts";

const absolute = (path: string) => new URL(path, siteConfig.siteUrl).href;

export const dataFiles: DataFile[] = buildDataFiles(ds, refDate, {
  member: (p) => absolute(urls.member(p)),
  district: (d) => absolute(urls.district(d)),
  election: (e) => absolute(urls.election(e)),
});

const ctx: DataFileContext = {
  refDate,
  isSample,
  source: resolveSource,
  termsUrl: absolute(`${urls.data()}#terms`),
  pageUrl: (f) => absolute(urls.data(f.slug)),
  license: siteConfig.contentLicense,
  publisher: siteConfig.name,
};

const FORMATS = {
  csv: { label: "CSV", type: "text/csv", write: toCsv },
  json: { label: "JSON", type: "application/json", write: toJson },
} as const;
export type DataFormat = keyof typeof FORMATS;

const bodies = new Map<string, string>();
/** 配るファイルの中身（1回だけ作る） */
export function dataFileBody(f: DataFile, format: DataFormat): string {
  const key = `${f.slug}.${format}`;
  const body = bodies.get(key) ?? FORMATS[format].write(f, ctx);
  bodies.set(key, body);
  return body;
}

/** ダウンロードのリンクに使う情報 */
export function downloadsOf(f: DataFile) {
  return (Object.keys(FORMATS) as DataFormat[]).map((format) => ({
    label: FORMATS[format].label,
    type: FORMATS[format].type,
    href: urls.dataFile(f.slug, format),
    url: absolute(urls.dataFile(f.slug, format)),
    size: sizeText(Buffer.byteLength(dataFileBody(f, format))),
  }));
}

/** 「約120KB」「約1.3MB」（小さいものは「1KB未満」） */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return "1KB未満";
  return bytes < 1_000_000
    ? `約${Math.round(bytes / 1000)}KB`
    : `約${(bytes / 1_000_000).toFixed(1)}MB`;
}

export interface SourceGroup {
  publisher: string;
  licenseId: Source["licenseId"];
  count: number;
}

/** 表（いくつでも）の出典を、重ねずに、発行者と利用条件ごとにまとめる（多い順ではなく、初めて出る順） */
export function sourceGroupsOf(files: DataFile[]): SourceGroup[] {
  const groups = new Map<string, SourceGroup>();
  for (const id of new Set(files.flatMap(sourceIdsOfFile))) {
    const { publisher, licenseId } = resolveSource(id);
    const key = `${publisher}|${licenseId}`;
    const g = groups.get(key) ?? { publisher, licenseId, count: 0 };
    g.count++;
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** Google データセット検索などに渡す構造化データ（schema.org の Dataset） */
export function datasetJsonLd(f: DataFile): Record<string, unknown> {
  const site = { "@type": "Organization", name: siteConfig.name, url: siteConfig.siteUrl };
  return {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: f.name,
    // 説明は50字以上（Google の決まり）。注意も一緒に読めるようにする
    description: [f.description, ...f.notes].join(""),
    url: ctx.pageUrl(f),
    license: ctx.termsUrl,
    creator: site,
    publisher: site,
    isAccessibleForFree: true,
    inLanguage: "ja",
    spatialCoverage: "日本",
    dateModified: dataFileUpdatedAt(f),
    variableMeasured: f.columns.map((c) => c.label),
    includedInDataCatalog: {
      "@type": "DataCatalog",
      name: `${siteConfig.name}のデータ`,
      url: absolute(urls.data()),
    },
    distribution: downloadsOf(f).map((d) => ({
      "@type": "DataDownload",
      encodingFormat: d.type,
      contentUrl: d.url,
    })),
  };
}

/**
 * 出典が変わらなくても、取り込み方を直して値が変わることのある表（区割りが使われ始めた日など）は、
 * 同じデータを出しているページの更新日（中身で決めている）も見る
 */
const SHOWN_ON: Record<string, string> = {
  seats: "chamber:",
  districts: "district:",
  "district-areas": "district:",
  "election-results": "election:",
  candidates: "district:",
};

export function dataFileUpdatedAt(f: DataFile): string {
  const prefix = SHOWN_ON[f.slug];
  const pages = prefix
    ? Object.entries(ds.pageLastmod).flatMap(([k, v]) => (k.startsWith(prefix) ? v.updatedAt : []))
    : [];
  return [updatedAtOf(f, resolveSource), ...pages].sort().at(-1) as string;
}
