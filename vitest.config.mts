import { defineConfig } from "vitest/config";

// 규칙 함수(src/domain)는 React·Next와 무관한 순수 TypeScript라 Node 환경에서 바로 테스트한다.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
