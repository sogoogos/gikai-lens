import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SOURCE_HOSTS } from "../src/sources/hosts.ts";

const sourcesDir = fileURLToPath(new URL("../src/sources/", import.meta.url));

/** src/sources/ 以下の .ts に書かれている URL のホスト（どのファイルにあるか） */
function hostsInSources(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".ts")) {
        for (const m of readFileSync(p, "utf8").matchAll(/https?:\/\/([A-Za-z0-9.-]+)/g)) {
          const host = (m[1] ?? "").toLowerCase();
          found.set(host, [...(found.get(host) ?? []), p.slice(sourcesDir.length)]);
        }
      }
    }
  };
  walk(sourcesDir);
  return found;
}

/** src/sources/ に URL は書いてあるが、取り込みでは取りにいかないホスト（理由を書く） */
const NOT_FETCHED: Record<string, string> = {
  "www.komei.or.jp":
    "夜間の取り込み（GitHub Actions）からの取得に 403 が返る。運営者がブラウザで見て登録する（決定事項44）。出典のリンクだけに使う",
  "www.pref.aichi.jp": "サイトが自動の取得を断っている。出典のリンクだけに使う（決定事項41）",
  "www.pref.iwate.jp":
    "報告書を載せている外部のサービスが自動の取得を断っている。出典のリンクだけに使う（決定事項41）",
};

describe("取得してよいホスト（SOURCE_HOSTS）", () => {
  it("出典のモジュールに書かれている URL のホストは、すべて入っている（出典を足したときの書き忘れを見つける）", () => {
    const missing = [...hostsInSources()]
      .filter(([host]) => !SOURCE_HOSTS.includes(host) && !(host in NOT_FETCHED))
      .map(([host, files]) => `${host}（${[...new Set(files)].join("、")}）`);
    expect(missing, "sources/hosts.ts の SOURCE_HOSTS に足す").toEqual([]);
  });

  it("取りにいかないと決めたホストが、取得してよいホストに入っていない", () => {
    expect(SOURCE_HOSTS.filter((h) => h in NOT_FETCHED)).toEqual([]);
  });

  it("使っていないホストが残っていない", () => {
    const used = hostsInSources();
    expect(SOURCE_HOSTS.filter((h) => !used.has(h))).toEqual([]);
  });
});
