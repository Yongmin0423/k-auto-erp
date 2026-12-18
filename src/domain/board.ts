import { activeOwnerReview, OWNERSHIP_DOCS } from "./checklist";
import { invoiceDueOf } from "./limit";
import { awaitingInvoiceReview, inputVat, needsManufactureDate, specialPendingReasons, unverifiedDocsOf } from "./rules";
import type { Approval, Evaluation, IssueCode, Vehicle } from "./types";

// 화면에 보이는 상태. 규칙(rules.ts)의 선적 판정은 그대로 두고, "누구 차례인가"로 나눠 보여준다.
// - 영업 처리 필요: 영업이 고치거나 올리거나 재조회하면 풀리는 차량
// - 회계 확인 중: 영업이 할 일을 마치고 회계의 확인을 기다리는 차량
export type DisplayStatus = "shipped" | "approved" | "approvable" | "conditional" | "salesFix" | "accountingCheck" | "blocked";

export const DISPLAY_ORDER: DisplayStatus[] = ["shipped", "approved", "approvable", "conditional", "salesFix", "accountingCheck", "blocked"];

// 각 이슈의 owner(누가 해소하는가)는 rules.ts가 차례에 맞게 정한다.
// 예) 명의 불일치: 요청 전·반려 후 = 영업, 요청 후 = 회계 / 국내 판매 정정: 회계
export function displayStatus(v: Vehicle, e: Evaluation, approval?: Approval): DisplayStatus {
  if (approval && v.shipment) return "shipped"; // 이미 실려 나간 차량은 되돌릴 수 없다 (정정은 이력으로)
  if (e.ship === "blocked") return "blocked"; // 승인 후 차단 사유가 생겨도 차단이 먼저
  if (approval) return "approved";
  if (e.ship === "approvable" || e.ship === "conditional") return e.ship;

  // review·pending: 걸린 이슈가 모두 회계 대기 중이면 회계 차례, 하나라도 영업 일이 남으면 영업 차례
  const open = e.issues.filter((i) => i.level === "review" || i.level === "pending");
  const allOnAccounting = open.every((i) => i.owner === "accounting");
  return allOnAccounting ? "accountingCheck" : "salesFix";
}

// 회계가 돌려보낸 건. 영업 차례라 '영업 처리 필요'에 그대로 두되, 반려라는 사실과 사유를 함께 보여준다.
// 영업이 다시 요청·정정하면 기록이 바뀌어 반려 표시도 사라진다.
// kind는 판단용(어떤 반려인지), what은 표시용(표에 보일 문구)이다. 화면은 what으로 분기하지 않는다.
export type RejectionKind = "invoiceReview" | "owner" | "document" | "domestic";
export interface Rejection {
  kind: RejectionKind;
  what: string;
  reason: string;
  at: string;
}

// 반려 사유를 붙여 보여줄 이슈 카드. 서류 반려는 서류 목록에서 보여주므로 카드가 없다.
export const REJECTED_ISSUE: Record<RejectionKind, IssueCode | undefined> = {
  invoiceReview: "INVOICE_REVIEW",
  owner: "OWNER_MISMATCH",
  document: undefined,
  domestic: "R2",
};

export function rejectionOf(v: Vehicle, status: DisplayStatus): Rejection | undefined {
  if (status !== "salesFix") return undefined;
  const rejection = v.purchase.invoiceReview?.rejection;
  if (rejection) return { kind: "invoiceReview", what: "발행 불가 확인", ...rejection };
  const r = v.purchase.ownerReview;
  if (r?.rejectedReason) return { kind: "owner", what: "명의 확인", reason: r.rejectedReason, at: r.rejectedAt ?? "" };
  const doc = v.purchase.documents.find(d => d.status === "returned" && d.returned?.requestedBy !== "sales");
  if (doc?.returned) return { kind: "document", what: doc.name, reason: doc.returned.reason, at: doc.returned.at };
  const d = v.sale.domesticRejected;
  if (d && v.sale.saleType === "domesticTaxable" && !v.sale.domesticClaim) return { kind: "domestic", what: "국내 판매 정정", reason: d.reason, at: d.at };
  return undefined;
}

// 회계가 지금 손대야 하는 차량만. (회계의 차량 단위 일은 일부러 적게 설계했다)
// - 회계 확인 중: 명의 확인, 국내 판매 정정 확인
// - 영업이 올린 서류 확인 (명의 서류는 요청이 들어와야 회계 차례라 제외)
// - 세금계산서 대기로 나간 차량의 홈택스 매칭
export function needsAccounting(v: Vehicle, status: DisplayStatus, approval?: Approval): boolean {
  if (v.sale.domesticClaim && !v.sale.domesticClaim.confirmedAt) return true;
  if (status === "accountingCheck" || activeOwnerReview(v) || awaitingInvoiceReview(v)) return true;
  if (v.purchase.taxInvoice === "pending" && v.purchase.receivedInvoice) return true;
  if (needsManufactureDate(v)) return true;
  if (v.purchase.documents.some((d) => d.status === "uploaded" && !OWNERSHIP_DOC_NAMES.has(d.name))) return true;
  return !!approval && approval.type === "conditional" && v.purchase.taxInvoice === "pending";
}

const OWNERSHIP_DOC_NAMES = new Set(Object.values(OWNERSHIP_DOCS).flat());

// 회계 화면의 '우선 확인일'과 '관련 세액'. 급한 순(날짜 빠른 순 → 세액 큰 순)으로 정렬하는 데 쓴다.
export interface AccountingFocus {
  date?: string; // 비교용 날짜 (YYYY-MM-DD)
  label: string;
  amount?: number;
}

export function accountingFocus(v: Vehicle, e: Evaluation): AccountingFocus {
  const p = v.purchase;
  const r = activeOwnerReview(v);
  const taxOf = (code: IssueCode) => e.issues.find((i) => i.code === code)?.amount;
  if (r) return { date: r.plannedShipDate, label: `선적 예정 ${r.plannedShipDate}` };
  if (v.sale.domesticClaim && !v.sale.domesticClaim.confirmedAt) return { label: "국내 정정 확인", amount: taxOf("DOMESTIC_CLAIM") };
  if (awaitingInvoiceReview(v)) return { label: "발행 불가 확인", amount: inputVat(p.amount) };
  if (unverifiedDocsOf(v).length) return { label: "매입 서류 확인", amount: inputVat(p.amount) };
  if (specialPendingReasons(v).length) return { label: "특례 판정 대기", amount: inputVat(p.amount) };
  if (p.deductionMethod === "general" && p.taxInvoice === "pending") {
    const due = invoiceDueOf(v);
    if (p.receivedInvoice) return { date: due, label: "수취 자료 대조", amount: inputVat(p.amount) };
    return { date: due, label: `수취 기한 ${due}`, amount: inputVat(p.amount) };
  }
  if (taxOf("R2") !== undefined) return { label: "영업 수정 대기", amount: taxOf("R2") };
  const excluded = e.issues.filter((i) => i.level === "account").reduce((a, i) => a + (i.amount ?? 0), 0);
  if (excluded) return { label: "공제 제외", amount: excluded };
  return { label: "—" };
}
