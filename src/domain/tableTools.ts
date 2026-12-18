import { addHoursStamp } from "./format";
import { invoiceDueOf } from "./limit";
import { loadDeadlineOf } from "./shipment";
import type { Approval, ControlSettings, Vehicle } from "./types";

// ① 차량 작업 표에서 찾고 거르는 도구. 규칙·숫자 계산과 무관하게 보이는 행만 고른다.

// 입력칸 하나로 차량 ID, VIN(끝자리), 차종, 매입처, 바이어를 찾는다. 대소문자·공백 무시.
export function matchesQuery(v: Vehicle, q: string): boolean {
  const needle = q.trim().toUpperCase().replaceAll(" ", "");
  if (!needle) return true;
  const hay = [v.id, v.vin, v.model, v.purchase.counterpartyName, v.sale.buyer].join("|").toUpperCase().replaceAll(" ", "");
  return hay.includes(needle);
}

// 기간 필터의 기준 날짜
export type DateBasis = "purchasedAt" | "approvedAt" | "shippedAt";
export const DATE_BASIS_LABEL: Record<DateBasis, string> = {
  purchasedAt: "매입일",
  approvedAt: "승인일",
  shippedAt: "선적일",
};

// 기준 날짜가 없으면(아직 승인·선적 전) undefined → 기간을 걸면 빠진다.
export function dateOf(v: Vehicle, approval: Approval | undefined, basis: DateBasis): string | undefined {
  if (basis === "purchasedAt") return v.purchase.purchasedAt || undefined;
  if (basis === "approvedAt") return approval?.at.slice(0, 10) || undefined;
  return v.shipment?.shippedAt || undefined;
}

export function inRange(date: string | undefined, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (!date) return false;
  return (!from || date >= from) && (!to || date <= to);
}

// 빠른 기간: 이번 달, 이번 부가세 신고 기간(1기 1~6월 / 2기 7~12월)
export function presetRange(kind: "month" | "period", today: string): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number);
  if (kind === "month") {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const mm = String(m).padStart(2, "0");
    return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${last}` };
  }
  return m <= 6 ? { from: `${y}-01-01`, to: `${y}-06-30` } : { from: `${y}-07-01`, to: `${y}-12-31` };
}

// 차량마다 가장 가까운 기한 하나: 회계 검토 응답 기한 / 조건부로 나간 차량의 세금계산서 수취 기한 / 승인 후 적재 기한
export function nextDeadline(v: Vehicle, approval: Approval | undefined, settings: ControlSettings): { date: string; label: string } | undefined {
  const cands: { date: string; label: string }[] = [];
  const r = v.purchase.ownerReview;
  if (r && !r.rejectedReason && !v.purchase.ownerConfirmed) cands.push({ date: addHoursStamp(r.requestedAt, settings.reviewResponseHours).slice(0, 10), label: "회계 응답" });
  if (approval?.type === "conditional" && v.purchase.taxInvoice === "pending") cands.push({ date: invoiceDueOf(v), label: "세금계산서" });
  if (approval && !v.shipment && v.exportDeclaration.acceptedAt) cands.push({ date: loadDeadlineOf(v), label: "적재" });
  return cands.sort((a, b) => a.date.localeCompare(b.date))[0];
}
