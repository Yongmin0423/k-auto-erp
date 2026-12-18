import { addDays, daysBetween } from "./format";
import type { Approval, Vehicle } from "./types";

// 기획안 1장 '선적 확인'과 3장 공급시기. 직수출의 공급시기는 수출신고 수리일이 아니라 B/L의 본선 적재일(선적일)이다.

// 적재 기한: 수출신고 수리일부터 30일 안에 실어야 한다 (관세법 제251조). D-7부터 알린다.
export const LOAD_DAYS = 30;
export const LOAD_ALERT_DAYS = 7;

export function loadDeadlineOf(v: Vehicle): string {
  return addDays(v.exportDeclaration.acceptedAt, LOAD_DAYS);
}

// 부가세 신고 기간 (1기 1~6월, 2기 7~12월)
export function taxPeriodOf(date: string): string {
  const [y, m] = date.split("-").map(Number);
  return `${y}년 ${m <= 6 ? 1 : 2}기`;
}
export const CURRENT_TAX_PERIOD = "2026년 2기";

// 승인됐는데 아직 B/L이 붙지 않은 차량과 적재 기한까지 남은 일수 (음수면 경과)
export function unshippedApproved(vs: Vehicle[], approvals: Approval[], today: string) {
  const approved = new Set(approvals.map((a) => a.vehicleId));
  return vs
    .filter((v) => approved.has(v.id) && !v.shipment && v.exportDeclaration.acceptedAt)
    .map((v) => ({ v, due: loadDeadlineOf(v), left: daysBetween(today, loadDeadlineOf(v)) }));
}

export function loadDeadlines(vs: Vehicle[], approvals: Approval[], today: string) {
  const open = unshippedApproved(vs, approvals, today);
  return {
    overdue: open.filter((x) => x.left < 0),
    dueSoon: open.filter((x) => x.left >= 0 && x.left <= LOAD_ALERT_DAYS),
  };
}

// 차량 한 대의 선적 단계 표시 (표의 사유 칸, 상세 패널, 회계 화면)
export type ShipPhase =
  | { kind: "none" }
  | { kind: "awaitingLoad"; due: string; left: number }
  | { kind: "shippedNoDate"; blNo: string }
  | { kind: "shipped"; blNo: string; shippedAt: string; period: string };

export function shipPhase(v: Vehicle, approved: boolean, today: string): ShipPhase {
  if (v.shipment) {
    if (!v.shipment.shippedAt) return { kind: "shippedNoDate", blNo: v.shipment.blNo };
    return { kind: "shipped", blNo: v.shipment.blNo, shippedAt: v.shipment.shippedAt, period: taxPeriodOf(v.shipment.shippedAt) };
  }
  if (approved && v.exportDeclaration.acceptedAt) {
    const due = loadDeadlineOf(v);
    return { kind: "awaitingLoad", due, left: daysBetween(today, due) };
  }
  return { kind: "none" };
}
