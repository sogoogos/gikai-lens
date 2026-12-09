import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * public/_redirects（Cloudflare Pages の 301 の転送）が、公開しているデータ（data/normalized）と合っているか。
 * 議員の URL を直したときに、転送先の打ち間違いや、転送元が今のページと重なるのをここで止める
 */
const root = resolve(import.meta.dirname, "../../..");
const lines = readFileSync(join(root, "apps/web/public/_redirects"), "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l !== "" && !l.startsWith("#"));
const rules = lines.map((l) => l.split(/\s+/));

const peopleDir = join(root, "data/normalized/people");
const slugs = new Set(
  readdirSync(peopleDir).map(
    (f) => (JSON.parse(readFileSync(join(peopleDir, f), "utf8")) as { slug: string }).slug,
  ),
);
const MEMBER = /^\/kokkai\/shugiin\/members\/([^/]+)\/?$/;

describe("_redirects", () => {
  it("1行は「転送元 転送先 301」", () => {
    for (const r of rules) {
      expect(r, r.join(" ")).toHaveLength(3);
      expect(r[0]?.startsWith("/"), r.join(" ")).toBe(true);
      expect(r[1]?.startsWith("/") && r[1].endsWith("/"), r.join(" ")).toBe(true);
      expect(r[2], r.join(" ")).toBe("301");
    }
  });

  it("議員の転送先は今の議員ページで、転送元は今の議員ページと重ならない", () => {
    for (const [from = "", to = ""] of rules) {
      const f = MEMBER.exec(from)?.[1];
      const t = MEMBER.exec(to)?.[1];
      if (f === undefined && t === undefined) continue;
      expect(t !== undefined && slugs.has(t), `転送先 ${to}`).toBe(true);
      expect(f !== undefined && !slugs.has(f), `転送元 ${from}`).toBe(true);
      // 議員の ID（URL の先頭）は変わらない
      expect(f?.split("-")[0], from).toBe(t?.split("-")[0]);
    }
  });

  it("同じ転送元を2回書かない", () => {
    const froms = rules.map((r) => r[0]);
    expect(new Set(froms).size).toBe(froms.length);
  });
});
