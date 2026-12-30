import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/test/**/*.test.ts",
      "apps/web/test/**/*.test.ts",
      "tools/nightly-trigger/test/**/*.test.ts",
    ],
    // サンプルデータを何度も作るテストは、ほかの点検と同時に動かすと既定の5秒を超えることがある。
    // 止まってしまったテストを見つけるための上限なので、長めにする
    testTimeout: 30_000,
  },
});
