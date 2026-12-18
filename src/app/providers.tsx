"use client";

import { useEffect, useState } from "react";
import { useErpStore } from "@/store/erpStore";

// localStorage를 읽은 뒤에 화면을 그린다. 상단 숫자가 깜빡이거나 하이드레이션 경고가 뜨지 않게 하기 위함.
export function Providers({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    Promise.resolve(useErpStore.persist.rehydrate()).then(() => setReady(true));
  }, []);

  if (!ready) {
    return <div className="p-8 text-sm text-slate-500">불러오는 중…</div>;
  }
  return <>{children}</>;
}
