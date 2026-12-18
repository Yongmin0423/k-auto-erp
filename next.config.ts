import type { NextConfig } from "next";

// 과제 지시: 백엔드·DB·실제 API 없이 구현한다.
// 서버 기능을 쓰지 않고 정적 파일(out/)로 내보내는 SPA로 동작한다.
// Next 16 문서: static export는 cacheComponents·partialPrefetching을 아직 지원하지 않으므로 끈다.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true, // 정산·마감 상세 링크를 정적 서버에서 새로고침해도 각 경로의 index.html을 연다.
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
