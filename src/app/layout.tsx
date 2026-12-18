import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "./providers";
import { AppHeader } from "@/components/AppHeader";

export const metadata: Metadata = {
  title: "케이오토글로벌 중고차 수출 ERP",
  description: "매입·매출 대조와 선적 통제를 위한 프로토타입 (Mock 데이터)",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="min-h-full bg-slate-50 text-slate-900">
        <Providers>
          <AppHeader />
          <main className="mx-auto max-w-[1400px] px-6 py-6">{children}</main>
        </Providers>
      </body>
    </html>
  );
}
