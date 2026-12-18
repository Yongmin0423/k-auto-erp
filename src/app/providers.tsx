"use client";

import { Fragment, useEffect, useState } from "react";
import { useErpStore } from "@/store/erpStore";

// localStorage를 읽은 뒤에 화면을 그린다. 상단 숫자가 깜빡이거나 하이드레이션 경고가 뜨지 않게 하기 위함.
export function Providers({ children }: { children: React.ReactNode }) {
  // 역할 변경과 시연 초기화 때 이전 화면의 필터, 선택, 상세창을 함께 비운다.
  const viewKey = useErpStore((s) => `${s.role}-${s.resetCount}`);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    Promise.resolve(useErpStore.persist.rehydrate()).then(() => setReady(true));
  }, []);

  if (!ready) {
    return <div className="p-8 text-sm text-slate-500">불러오는 중…</div>;
  }
  return <Fragment key={viewKey}>{children}</Fragment>;
}
