import { PRIOR_PENDING_VAT } from "./checklist";
import { daysBetween, invoiceDueDate } from "./format";
import type { Approval, ControlSettings, Vehicle } from "./types";

// 기획안 5장: 미수취 매입세액 한도 = 세금계산서 없이 나간 차량의 매입세액 합계.
// 회사가 실제로 잃을 수 있는 돈(세금계산서가 끝내 안 오면 공제 못 받는 금액)으로 위험을 잰다.
// 차량의 세금계산서가 홈택스에서 매칭되면 그 금액만큼 한도가 돌아온다. 통제 설정이 바뀌어도 이미 나간 차량의 차감은 유지된다.
export function isInvoiceOpen(v: Vehicle): boolean {
  return v.purchase.taxInvoice !== "verified";
}

export function limitUsage(vs: Vehicle[], approvals: Approval[], settings: ControlSettings) {
  const byId = new Map(vs.map((v) => [v.id, v]));
  const reserved = approvals
    .filter((a) => a.type === "conditional")
    .reduce((sum, a) => {
      const v = byId.get(a.vehicleId);
      return v && isInvoiceOpen(v) ? sum + a.amount : sum;
    }, 0);
  const used = PRIOR_PENDING_VAT + reserved;
  return { total: settings.teamLimit, prior: PRIOR_PENDING_VAT, reserved, used, available: settings.teamLimit - used };
}

// 세금계산서 수취 기한: 월합계 발급 기한과 같은 날짜로 관리한다. 시연 기준일을 바꿔도 변하지 않는다.
export function invoiceDueOf(v: Vehicle): string {
  return invoiceDueDate(v.purchase.purchasedAt);
}

// 조건부로 나갔는데 아직 세금계산서가 매칭되지 않은 차량과 남은 일수 (음수면 연체)
export function openConditional(vs: Vehicle[], approvals: Approval[], today: string) {
  const byId = new Map(vs.map((v) => [v.id, v]));
  return approvals
    .filter((a) => a.type === "conditional")
    .map((a) => byId.get(a.vehicleId))
    .filter((v): v is Vehicle => !!v && isInvoiceOpen(v))
    .map((v) => {
      const due = invoiceDueOf(v);
      return { v, due, left: daysBetween(today, due) };
    });
}

// 기획안 5장: 수취 기한을 넘긴 건이 하나라도 있으면 신규 조건부 승인만 멈춘다. 일반 승인과 매칭은 계속된다.
// (시연은 영업 담당자 한 명을 가정한다. 실제로는 요청한 담당자 단위로 건다.)
export function invoiceDeadlines(vs: Vehicle[], approvals: Approval[], today: string) {
  const open = openConditional(vs, approvals, today);
  return {
    overdue: open.filter((x) => x.left < 0),
    dueSoon: open.filter((x) => x.left >= 0 && x.left <= 3),
  };
}

// 요청이 한도를 넘으면 몇 대까지 가능한지 알려준다.
export function checkRequest(amounts: number[], available: number) {
  const total = amounts.reduce((a, b) => a + b, 0);
  if (total <= available) return { ok: true as const, total, remaining: available - total };
  const sorted = [...amounts].sort((a, b) => a - b);
  let fit = 0;
  let acc = 0;
  for (const a of sorted) {
    if (acc + a > available) break;
    acc += a;
    fit++;
  }
  return { ok: false as const, total, over: total - available, fit };
}
