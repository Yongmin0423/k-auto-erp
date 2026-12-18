import { activeOwnerReview } from "./checklist";
import { addHoursStamp } from "./format";
import { invoiceDueOf } from "./limit";
import { loadDeadlineOf } from "./shipment";
import type { DisplayStatus } from "./board";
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
  const r = activeOwnerReview(v);
  if (r) cands.push({ date: addHoursStamp(r.requestedAt, settings.reviewResponseHours).slice(0, 10), label: "회계 응답" });
  if (approval?.type === "conditional" && v.purchase.taxInvoice === "pending") cands.push({ date: invoiceDueOf(v), label: "세금계산서" });
  if (approval && !v.shipment && v.exportDeclaration.acceptedAt) cands.push({ date: loadDeadlineOf(v), label: "적재" });
  return cands.sort((a, b) => a.date.localeCompare(b.date))[0];
}

// ── 표에 보일 행 고르기와 정렬 ─────────────────────────────────────
// 상태 칩(filter)과 찾기 도구(검색·바이어·기간)는 함께 걸린다. 정렬은 열 머리글을 눌렀을 때만 바뀌고,
// 누르지 않았으면 역할별 기본 순서를 쓴다.

export type TableFilter =
  | "all"
  | "accounting" // 회계 처리함
  | "invoiceOpen" // 부가세 마감의 '증빙 미매칭'과 같은 차량
  | "zeroUnsure" // 부가세 마감의 '영세율 근거 미확정'과 같은 차량
  | "samples" // 검증 예외 샘플
  | "rejected" // 회계가 반려해 돌아온 차량
  | DisplayStatus;

export type TableSort = { key: "amount" | "deadline"; dir: 1 | -1 } | null;

export interface TableView {
  filter: TableFilter;
  query: string;
  buyer: string;
  basis: DateBasis;
  from: string;
  to: string;
  sort: TableSort;
  accountingView: boolean; // 회계 화면이면 기한 열과 기본 순서가 회계 기준이다
}

// 표 행 중 이 함수가 읽는 부분만 적는다.
export interface TableRow {
  v: Vehicle;
  approval?: Approval;
  status: DisplayStatus;
  needsAccounting: boolean;
  rejected?: unknown;
  focus: { date?: string; amount?: number };
}

export interface TableContext {
  closeSets: { invoiceOpen: Set<string>; zeroUnsure: Set<string> };
  deadlineOf: (id: string) => string | undefined; // 영업 표의 '다음 기한' 날짜
}

function matchesFilter(r: TableRow, filter: TableFilter, ctx: TableContext): boolean {
  switch (filter) {
    case "all": return true;
    case "accounting": return r.needsAccounting;
    case "samples": return !!r.v.sample;
    case "rejected": return !!r.rejected;
    case "invoiceOpen": return ctx.closeSets.invoiceOpen.has(r.v.id);
    case "zeroUnsure": return ctx.closeSets.zeroUnsure.has(r.v.id);
    default: return r.status === filter;
  }
}

const NO_DATE = "9999"; // 날짜가 없으면 맨 뒤로

export function filterAndSort<R extends TableRow>(rows: R[], view: TableView, ctx: TableContext): R[] {
  const { filter, query, buyer, basis, from, to, sort, accountingView } = view;
  const picked = rows.filter(r =>
    matchesQuery(r.v, query) &&
    (!buyer || r.v.sale.buyer === buyer) &&
    inRange(dateOf(r.v, r.approval, basis), from, to) &&
    matchesFilter(r, filter, ctx));

  return picked.sort((a, b) => {
    // 열 머리글 정렬: 매입가 또는 기한 (회계는 우선 확인일, 영업은 다음 기한)
    if (sort) {
      const val = (r: R): string | number =>
        sort.key === "amount" ? r.v.purchase.amount : (accountingView ? r.focus.date : ctx.deadlineOf(r.v.id)) ?? NO_DATE;
      const x = val(a);
      const y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    }
    // 영업 기본: 회계가 반려해 돌아온 차량 → 방금 매입 등록한 차량(최근 순) → 원래 순서
    if (!accountingView) {
      if (!!a.rejected !== !!b.rejected) return Number(!!b.rejected) - Number(!!a.rejected);
      return (b.v.registeredAt ? b.v.id : "").localeCompare(a.v.registeredAt ? a.v.id : "");
    }
    // 회계 기본: 날짜가 빠른 것 → 날짜 없는 것, 같으면 관련 세액 큰 순
    const da = a.focus.date ?? NO_DATE;
    const db = b.focus.date ?? NO_DATE;
    return da !== db ? da.localeCompare(db) : (b.focus.amount ?? 0) - (a.focus.amount ?? 0);
  });
}
