import type { DisplayStatus } from "./board";
import type { LookupResult, SaleType } from "./types";

// 화면에는 코드(R2, blocked) 대신 회계 팀장의 언어로 보여준다.
export const SHIP_LABEL: Record<DisplayStatus, { icon: string; label: string; cls: string }> = {
  shipped: { icon: "🚢", label: "선적 완료", cls: "bg-slate-800 text-white" },
  approved: { icon: "✅", label: "승인 완료", cls: "bg-emerald-600 text-white" },
  approvable: { icon: "🟢", label: "승인 가능", cls: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200" },
  conditional: { icon: "🟡", label: "조건부 후보", cls: "bg-amber-50 text-amber-800 ring-1 ring-amber-200" },
  salesFix: { icon: "🔧", label: "영업 처리 필요", cls: "bg-sky-50 text-sky-800 ring-1 ring-sky-200" },
  accountingCheck: { icon: "🔍", label: "회계 확인 중", cls: "bg-violet-50 text-violet-800 ring-1 ring-violet-200" },
  blocked: { icon: "🔴", label: "선적 차단", cls: "bg-red-50 text-red-800 ring-1 ring-red-200" },
};

export const LOOKUP_LABEL: Record<LookupResult, string> = {
  clear: "이상 없음",
  seizure: "압류",
  mortgage: "저당",
  stolen: "도난",
  timeout: "조회 실패",
};

export const SALE_TYPE_LABEL: Record<SaleType, string> = {
  zeroRateExport: "영세율 수출",
  domesticTaxable: "국내 과세",
};

export const OWNER_LABEL = { sales: "영업", accounting: "회계", none: "-" } as const;
