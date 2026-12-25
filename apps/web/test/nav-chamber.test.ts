/** メニューの「議場」「議員」の行き先の院 */
import { fileURLToPath } from "node:url";
import { beforeAll, expect, it, vi } from "vitest";

let navChamber: typeof import("../src/lib/nav-chamber.ts").navChamber;

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  ({ navChamber } = await import("../src/lib/nav-chamber.ts"));
});

it("院のページではその院、ほかのページでは衆議院", () => {
  for (const path of [
    "/kokkai/sangiin/",
    "/kokkai/sangiin/members/",
    "/kokkai/sangiin/committees/kaku/",
    "/kokkai/sangiin/lens/women/",
  ])
    expect(navChamber(path).id, path).toBe("kokkai-sangiin");
  for (const path of ["/", "/kokkai/", "/kokkai/map/", "/kokkai/shugiin/members/", "/glossary/"])
    expect(navChamber(path).id, path).toBe("kokkai-shugiin");
});
