import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatasetError, loadPreviousDataset } from "@gikai-lens/core/node";
import { afterAll, describe, expect, it } from "vitest";

// 取り込みが前回のデータを読むとき、読めないのを黙って「前回なし」にしない（人の ID と URL が付け直されるため。#44）
describe("前回のデータを読む", () => {
  const dirs: string[] = [];
  const tmp = async () => {
    const d = await mkdtemp(join(tmpdir(), "gikai-prev-"));
    dirs.push(d);
    return d;
  };
  afterAll(async () => {
    for (const d of dirs) await rm(d, { recursive: true, force: true });
  });

  it("manifest.json がなければ初回として null", async () => {
    expect(await loadPreviousDataset(await tmp())).toBeNull();
  });

  it("manifest.json があるのに読めなければ止める", async () => {
    const d = await tmp();
    await writeFile(join(d, "manifest.json"), "{}\n");
    await expect(loadPreviousDataset(d)).rejects.toBeInstanceOf(DatasetError);
  });

  it("読めればデータセットを返す", async () => {
    const ds = await loadPreviousDataset(resolve(import.meta.dirname, "../../../data/sample"));
    expect(ds?.manifest.mode).toBe("sample");
    expect(ds?.people.length).toBeGreaterThan(0);
  });
});
