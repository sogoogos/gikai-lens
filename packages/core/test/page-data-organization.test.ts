/** 組織図のページの更新日（決定事項69）：ページに出すものが変わったときだけ進める */
import { fileURLToPath } from "node:url";
import type { Dataset } from "@gikai-lens/schema";
import { expect, it } from "vitest";
import { loadDataset } from "../src/node/dataset-io.ts";
import { canonicalJson, pageDataEntries } from "../src/page-data.ts";

const ds = await loadDataset(fileURLToPath(new URL("../../../data/sample", import.meta.url)));
const entry = (d: Dataset) =>
  canonicalJson(pageDataEntries(d, ds.manifest.generatedAt).get("organization"));
const without = (test: (r: Dataset["roles"][number]) => boolean): Dataset => {
  const i = ds.roles.findIndex(test);
  expect(i).toBeGreaterThanOrEqual(0);
  return { ...ds, roles: ds.roles.filter((_, j) => j !== i) };
};

it("ふつうの委員が変わっても、中身は変わらない", () => {
  expect(entry(without((r) => r.kind === "committee" && r.title === "委員"))).toBe(entry(ds));
});

it("委員長・大臣が変わると、中身が変わる", () => {
  expect(entry(without((r) => r.kind === "committee" && r.title === "委員長"))).not.toBe(entry(ds));
  expect(entry(without((r) => r.kind === "cabinet"))).not.toBe(entry(ds));
});
