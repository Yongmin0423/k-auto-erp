// 저장하는 것은 "사실"뿐이다. 상태(승인 가능, 차단 등)는 rules.ts가 매번 계산한다.

export type LookupResult = "clear" | "seizure" | "mortgage" | "stolen" | "timeout";
export type DocStatus = "missing" | "uploaded" | "verified" | "returned";
export type CounterpartyType = "dealer" | "auction" | "individual";
export type OwnerType = "individual" | "corporation" | "leaseCapital";
export type OwnershipReason = "proxy" | "inheritance" | "corporate" | "lease";
export type SaleType = "zeroRateExport" | "domesticTaxable";

export interface DocItem {
  name: string;
  status: DocStatus;
  revision?: number;
  returned?: { reason: string; at: string; requestedBy?: "sales" | "accounting" }; // 이전 저장본은 회계 요청
}

export interface DomesticDraft {
  buyer: string;
  amountKrw: number;
}

export interface InvoiceLine {
  number: string;
  supplier: string;
  month: string;
  supply: number;
  vat: number;
}

export interface Vehicle {
  // 실제로 확인한 대금 누계(원). 증빙과 선적 여부는 별도로 판정한다.
  settlement?: { paid: number; received: number };
  id: string;
  vin: string; // 압류·도난 조회에 쓴 VIN (등록원부 기준)
  model: string;
  year: number;
  manufacturedAt: string; // 제작일 → R5 판정

  purchase: {
    counterpartyType: CounterpartyType;
    counterpartyName: string; // 판 사람
    registeredOwner: string; // 등록원부상 소유자 → 명의 불일치 판정
    documentVin: string; // 매입 서류(등록증·계약서)에 적힌 VIN → R1 판정
    ownerType: OwnerType;
    ownershipReason?: OwnershipReason;
    leaseConsent?: boolean;
    ownerConfirmed?: boolean; // 회계가 명의 체크리스트를 확인함
    ownerReview?: { requestedAt: string; plannedShipDate: string; rejectedReason?: string; rejectedAt?: string; rejectedDoc?: string };
    paymentMethod: "transfer" | "cash";
    amount: number; // 매입가 (한도 계산 기준)
    purchasedAt: string; // 매입일 = 매입 세금계산서의 공급일. 수취 기한은 이 날짜로 정해지고 시연 기준일과 무관하다.
    deductionMethod: "general" | "usedCarSpecial";
    // 매입 세금계산서 (홈택스 매칭 결과). pending: 매입처의 월합계 발급 대기
    // missing: 발행 대상인데 받을 수 없음(현금 거래 등) / none: 개인 매입처럼 세금계산서 대상이 아님
    taxInvoice: "verified" | "pending" | "missing" | "none";
    invoiceReview?: {
      reason: string;
      requestedAt: string;
      confirmedAt?: string;
      rejection?: { reason: string; at: string };
    };
    receivedInvoice?: InvoiceLine; // 수취 후 매칭 전까지 대조할 자료
    matchedInvoice?: { line: InvoiceLine; at: string; role: string };
    invoiceNumber?: string; // 모의 대사로 연결한 세금계산서 승인번호
    documents: DocItem[];
  };

  // previous: 재조회로 결과가 바뀌었을 때 직전 결과. 알람 센터가 '언제 무엇이 풀렸는지'를 남기는 데 쓴다.
  lookup: { result: LookupResult; checkedAt: string; source: string; previous?: { result: LookupResult; checkedAt: string } };

  sale: {
    buyer: string;
    buyerCountry: string;
    saleType: SaleType;
    invoiceVin: string; // 인보이스에 적힌 VIN → R1 판정, 수출신고서와 대조
    amountUsd: number;
    amountKrw: number;
    // 매출 유형 충돌에서 영업이 "국내 판매가 맞음"을 고른 기록. 회계가 확인하면 수출 대상에서 빠진다.
    domesticDraft?: DomesticDraft;
    domesticClaim?: {
      at: string;
      reason: string;
      confirmedAt?: string;
      // 신규 인보이스에서 요청한 경우 반려 시 작성 중이던 수출 입력값도 복원한다.
      exportDraft?: { buyer: string; buyerCountry: string; amountUsd: number };
    };
    // 회계가 국내 판매 정정을 반려한 기록. 영업이 다시 처리하면 지운다.
    domesticRejected?: { at: string; reason: string };
  };

  // 관세사 수출신고 결과 (Mock). 영세율의 법적 근거라서 신고서에 적힌 VIN·바이어를 계약과 대조한다.
  // acceptedAt이 빈 문자열이면 아직 수리되지 않았다.
  exportDeclaration: { no: string; acceptedAt: string; vin: string; buyer: string };

  // 수출 말소등록일. 말소되지 않은 차량은 국내 등록이 살아 있어 선적할 수 없다.
  deregisteredAt?: string;

  // 포워더 B/L 선적 목록에서 붙은 선적 정보. shippedAt(본선 적재일)이 공급시기이고 빈 문자열이면 선적일 미입력이다.
  shipment?: { blNo: string; shippedAt: string };

  // 화면에서 새로 매입 등록한 차량의 진행 단계. 국내 판매 검토로 넘어가면 수출 단계는 비운다.
  // invoiceDraft: 매입 확정, 인보이스 작성 전·작성 중 / declarationWait: 인보이스 확정, 수출신고 결과 대기
  stage?: "invoiceDraft" | "declarationWait";
  registeredAt?: string; // 화면에서 매입 확정한 시각 (신규 표시)

  // 검증 예외 샘플 (기본 200대에 없는 경우를 시연하려고 넣은 차량). 저장된 사실이 아니라 시연용 표시다.
  sample?: { label: string; resolveLabel: string; resolved?: boolean };
}

// 회계가 '통제 설정'에서 바꾸는 값. 규칙 함수는 항상 이 값을 인자로 받는다.
export interface ControlSettings {
  teamLimit: number; // 미수취 매입세액 한도: 세금계산서 없이 나간 차량의 매입세액 합계 상한
  pendingInvoiceTypes: CounterpartyType[]; // 세금계산서 수취 전 조건부 선적을 허용하는 매입처 유형
  reviewResponseHours: number;
}

export type ShipStatus = "blocked" | "pending" | "review" | "conditional" | "approvable";
export type IssueLevel = "block" | "pending" | "review" | "conditional" | "account";
export type Owner = "sales" | "accounting" | "none";

// 판정 규칙(rules.ts)이 만드는 이슈 코드 전체. 화면은 이 코드로 분기하므로 문자열이 아니라 이 타입으로 받는다.
// 규칙에서 이름을 바꾸거나 지우면, 옛 이름으로 비교하는 화면 코드가 타입 오류로 드러난다.
export type IssueCode =
  // 차단
  | "STOLEN" // 도난 확인 차량
  | "RIGHTS" // 압류·저당 미해소
  | "LEASE_NO_CONSENT" // 리스·렌트 승낙서 없음
  | "DUP_VIN" // 중복 VIN
  | "NOT_DEREG" // 수출말소 미확인
  | "NOT_ACCEPTED" // 수출신고 미수리
  | "DECL_MISMATCH" // 수출신고서와 인보이스 불일치
  | "LOOKUP_TIMEOUT" // 조회 실패
  | "R1" // 차량 불일치 (서류 VIN ≠ ERP VIN)
  // 매출 유형
  | "DOMESTIC_SALE" // 국내 매출 확정
  | "DOMESTIC_CLAIM" // 국내 판매로 정정 (회계 확인 중)
  | "R2" // 매출 유형 충돌
  | "INVOICE_DRAFT" // 국내 판매 작성 중
  // 명의·서류
  | "OWNER_MISMATCH" // 명의 불일치
  | "DOC_UNVERIFIED" // 매입 서류 확인 대기
  | "DOC_MANDATORY" // 매입 서류 누락
  | "DOC_RETURNED" // 서류 교체 필요
  // 매입세액
  | "INVOICE_PENDING" // 매입 세금계산서 대조 필요
  | "INVOICE_REVIEW" // 세금계산서 발행 불가 확인
  | "R3" // 공제 제외 (세금계산서 없음)
  | "R5" // 중고차 특례 공제 제외
  | "DECL_WAIT"; // 수출신고 대기

export interface Issue {
  code: IssueCode;
  level: IssueLevel;
  title: string;
  cause: string; // 원인
  restricted: string; // 제한되는 작업
  fix: string; // 해결 방법
  owner: Owner; // 누가 해소하는가
  evidence: string[]; // [근거 보기]
  amount?: number; // 원화 영향
}

export interface Evaluation {
  ship: ShipStatus;
  issues: Issue[];
  accountHold: number; // 회계상 증빙 미수취(대기) + 공제 제외 금액 합계 (화면은 둘을 나눠 표시)
}

export interface Approval {
  vehicleId: string;
  type: "normal" | "conditional";
  at: string;
  role: string;
  reason?: string;
  dueDate?: string; // 승인 당시 기록한 세금계산서 수취 기한 (현재 기한은 매입일과 휴일 자료로 다시 계산)
  amount: number; // 조건부: 한도에서 차감한 매입세액
}

export interface TimelineEvent {
  id: number;
  vehicleId?: string;
  at: string;
  role: string;
  action: string;
  detail?: string;
}

export interface SettingsChange {
  at: string;
  role: string;
  field: string;
  before: string;
  after: string;
}
