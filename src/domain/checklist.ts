import type { ControlSettings, CounterpartyType, DocItem, OwnershipReason, Vehicle } from "./types";

// 거래 유형별 매입 서류. 거래 실재를 증명하는 서류라 모두 필수다. (사내 정산표는 ERP가 매입 정보로 자동 생성)
// 매입 세금계산서는 서류가 아니라 홈택스 매칭 결과(purchase.taxInvoice)로 따로 다룬다.
export const BASE_DOCS: Record<CounterpartyType, string[]> = {
  dealer: ["매매계약서", "자동차등록증"],
  auction: ["낙찰 확인서", "자동차등록증"],
  individual: ["매매계약서", "매도인 신분증 사본", "자동차등록증"],
};

export const COUNTERPARTY_LABEL: Record<CounterpartyType, string> = {
  dealer: "매매상사",
  auction: "경매장",
  individual: "개인",
};

// 명의 불일치 사유별 필수 서류. 회계는 판단하지 않고 이 체크리스트대로 확인한다.
export const OWNERSHIP_DOCS: Record<OwnershipReason, string[]> = {
  proxy: ["위임장", "소유자 인감증명서", "대리인 신분증"],
  inheritance: ["상속 관계 서류", "상속인 전원 동의서"],
  corporate: ["법인 인감증명서", "사업자등록증", "위임장"],
  lease: ["캐피탈사 매각 승낙서"],
};

export const OWNERSHIP_REASON_LABEL: Record<OwnershipReason, string> = {
  proxy: "대리 매도 (가족·직원)",
  inheritance: "상속",
  corporate: "법인 소유",
  lease: "리스·렌트 (소유자가 캐피탈사)",
};

// 세금계산서를 받기 전 조건부 선적을 허용할 수 있는 매입처 유형 (개인은 세금계산서 대상이 아님)
export const INVOICE_COUNTERPARTIES: CounterpartyType[] = ["dealer", "auction"];

export const DEFAULT_SETTINGS: ControlSettings = {
  teamLimit: 50_000_000, // 미수취 매입세액 한도
  pendingInvoiceTypes: ["dealer", "auction"],
  reviewResponseHours: 8,
};

// 이전 선적분 중 아직 세금계산서를 받지 못한 매입세액 (시연 가정)
export const PRIOR_PENDING_VAT = 35_000_000;

// 명의 확인용 추가 서류는 영업이 묶어서 검토를 요청한 뒤 회계가 확인한다.
export function isBaseDoc(v: Vehicle, name: string) {
  return BASE_DOCS[v.purchase.counterpartyType].includes(name);
}

// 구버전 자료와 예외 샘플에서 서류 행 자체가 빠진 경우에도 필수 목록은 유지한다.
export function baseDocuments(v: Vehicle): DocItem[] {
  const p = v.purchase;
  return BASE_DOCS[p.counterpartyType].map(name =>
    p.documents.find(d => d.name === name) ?? { name, status: "missing" });
}

// 영업이 명의 서류를 교체 중이면 교체본이 모두 올라올 때까지 회계 검토를 보류한다.
export function ownerReplacementPending(v: Vehicle) {
  return v.purchase.documents.some(d => d.status === "returned" && d.returned?.requestedBy === "sales" && !isBaseDoc(v, d.name));
}

export function activeOwnerReview(v: Vehicle) {
  const p = v.purchase;
  if (p.ownerConfirmed || p.ownerReview?.rejectedReason || ownerReplacementPending(v)) return undefined;
  return p.ownerReview;
}

export function canVerifyDoc(v: Vehicle, doc: DocItem) {
  if (doc.status !== "uploaded") return false;
  return isBaseDoc(v, doc.name) || !!activeOwnerReview(v);
}

export function ownerRequestBlock(v: Vehicle): string | undefined {
  const p = v.purchase;
  if (ownerReplacementPending(v)) return "교체를 요청한 명의 서류의 새 사본을 올려 주세요.";
  const required = OWNERSHIP_DOCS[p.ownershipReason ?? "proxy"];
  const missing = required.filter(name => !p.documents.some(d => d.name === name && d.status !== "missing"));
  if (missing.length) return `먼저 올려 주세요 · ${missing.join(", ")}`;
  const review = p.ownerReview;
  if (review?.rejectedReason) {
    const doc = p.documents.find(d => d.name === review.rejectedDoc);
    if (!doc || doc.status !== "uploaded") return `${review.rejectedDoc ?? "반려된 명의 서류"} 교체 후 다시 요청할 수 있습니다.`;
  }
}
