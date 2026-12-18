import { BASE_DOCS } from "./checklist";
import { invoiceDueDate } from "./format";
import { inputVat } from "./rules";
import type { DomesticDraft, CounterpartyType, LookupResult, SaleType, Vehicle } from "./types";

// 새 차량 한 대의 매입 등록 → 인보이스 작성 → 수출신고 결과까지. 화면 코드와 섞지 않는 순수 함수다.

export interface PurchaseForm {
  vin: string;
  model: string;
  year: number;
  counterpartyType: CounterpartyType;
  counterpartyName: string;
  paymentMethod: "transfer" | "cash";
  amount: number; // 매입가 (원)
  purchasedAt: string;
  // 매매상사·경매장만: 월합계로 발행 예정 / 발행되지 않는 거래. 개인 매입은 세금계산서 대상이 아니다.
  taxInvoice: "pending" | "missing";
  missingReason?: string;
  docs: string[]; // 첨부한 필수 서류
}

export interface InvoiceDraft {
  buyer: string;
  buyerCountry: string;
  invoiceVin: string;
  amountUsd: number;
  saleType: SaleType;
  domesticDraft?: DomesticDraft;
}

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

// VIN 입력 검사: 형식과 중복. 중복이면 같은 차량이 두 번 매입·선적되지 않도록 등록 단계에서 막는다.
export function vinProblem(vin: string, all: Vehicle[]): string | null {
  if (!vin) return null;
  if (!VIN_RE.test(vin)) return "VIN은 17자리 영문 대문자·숫자입니다 (I·O·Q 제외).";
  const dup = all.find((v) => v.vin === vin);
  if (dup) return `이미 ${dup.id}(${dup.model}, ${dup.purchase.counterpartyName} 매입)로 등록된 VIN입니다. 같은 차량을 두 번 매입·선적할 수 없습니다.`;
  return null;
}

// 매입처 유형으로 정해지는 공제 방식: 개인 매입은 중고차 특례, 매매상사·경매장은 일반 매입세액공제
export const deductionOf = (t: CounterpartyType) => (t === "individual" ? "usedCarSpecial" : "general");

// 결제 수단만으로 오류를 띄우지 않는다. 매입처 × 세금계산서 × 공제 방식의 조합으로 회계 영향을 알려 준다.
export function purchaseNotes(f: PurchaseForm): { tone: "ok" | "warn"; text: string }[] {
  const vat = inputVat(f.amount || 0);
  if (f.counterpartyType === "individual") {
    return [{ tone: "ok", text: "개인 매입이라 세금계산서 대상이 아닙니다. 필수 서류·명의·제작일·수출신고 수리일을 확인한 뒤 특례 공제 여부를 판정합니다." }];
  }
  if (f.taxInvoice === "missing") {
    return [
      {
        tone: "warn",
        text: `일반 공제 대상인데 세금계산서가 발행되지 않는 거래입니다. 회계가 발행 불가 사유를 확인할 때까지 선적 승인과 매입세액 ${vat.toLocaleString("ko-KR")}원 판정을 보류합니다.`,
      },
    ];
  }
  const due = f.purchasedAt ? `발급 기한과 같은 ${invoiceDueDate(f.purchasedAt)}까지 수취합니다.` : "매입일을 입력하면 기한을 계산합니다.";
  return [
    {
      tone: "ok",
      text:
        `월합계 세금계산서 발행 대기로 등록합니다. ${due} 받기 전에는 이 차량의 매입세액 ${vat.toLocaleString("ko-KR")}원이 미수취 매입세액 한도 안에 들어갈 때만 조건부로 보낼 수 있습니다.` +
        (f.paymentMethod === "cash" ? " 현금 결제여도 세금계산서가 발행되면 공제됩니다." : ""),
    },
  ];
}

export function missingPurchaseFields(f: PurchaseForm): string[] {
  const out: string[] = [];
  if (f.counterpartyType !== "individual" && f.taxInvoice === "missing" && !f.missingReason?.trim()) out.push("발행 불가 사유");
  if (!f.vin) out.push("VIN");
  if (!f.counterpartyName.trim()) out.push("매입처");
  if (!(f.amount > 0)) out.push("매입가");
  if (!f.purchasedAt) out.push("매입일");
  return out;
}

// 매입 확정: 조회가 '이상 없음' 또는 확인된 권리 제한(압류·저당)일 때만 차량을 만든다.
// 도난은 매입 자체를 확정할 수 없고, 조회 실패는 재조회로 결과를 알아야 확정할 수 있다.
export function canConfirmPurchase(lookup: LookupResult): { ok: boolean; reason?: string } {
  if (lookup === "stolen") return { ok: false, reason: "도난 신고 차량이라 매입을 확정할 수 없습니다. 대표·관리자 권한으로도 해제할 수 없습니다." };
  if (lookup === "timeout") return { ok: false, reason: "조회 결과를 모르는 상태입니다. [재조회]로 결과를 받아야 확정할 수 있습니다." };
  return { ok: true };
}

export function nextVehicleId(all: Vehicle[]): string {
  const used = all.map((v) => Number(v.id.slice(2))).filter((n) => n >= 301);
  return `V-${used.length ? Math.max(...used) + 1 : 301}`;
}

export function vehicleFromPurchase(
  f: PurchaseForm,
  id: string,
  lookup: { result: LookupResult; checkedAt: string; source: string },
  registeredAt: string,
): Vehicle {
  const individual = f.counterpartyType === "individual";
  return {
    id,
    vin: f.vin,
    model: f.model,
    year: f.year,
    manufacturedAt: "", // 연식으로 제작일을 추정하지 않는다.
    purchase: {
      counterpartyType: f.counterpartyType,
      counterpartyName: f.counterpartyName.trim(),
      registeredOwner: f.counterpartyName.trim(),
      documentVin: f.vin,
      ownerType: "individual",
      paymentMethod: f.paymentMethod,
      amount: f.amount,
      purchasedAt: f.purchasedAt,
      deductionMethod: deductionOf(f.counterpartyType),
      taxInvoice: individual ? "none" : f.taxInvoice,
      invoiceReview: !individual && f.taxInvoice === "missing" && f.missingReason?.trim()
        ? { reason: f.missingReason.trim(), requestedAt: registeredAt } : undefined,
      documents: BASE_DOCS[f.counterpartyType].map((name) => ({ name, status: f.docs.includes(name) ? "uploaded" : "missing" })),
    },
    lookup,
    // 인보이스는 아직 없다. 빈 값으로 두고 stage로 판정에서 뺀다.
    sale: { buyer: "", buyerCountry: "", saleType: "zeroRateExport", invoiceVin: "", amountUsd: 0, amountKrw: 0 },
    exportDeclaration: { no: "", acceptedAt: "", vin: "", buyer: "" },
    stage: "invoiceDraft",
    registeredAt,
  };
}

// 인보이스 초안의 필드별 문제. conflict는 확정을 막는 오류, required는 아직 비어 있는 칸이다.
export interface FieldProblem {
  field: keyof InvoiceDraft;
  kind: "conflict" | "required";
  cause: string;
  restricted?: string;
  fixLabel?: string;
  fix?: Partial<InvoiceDraft>;
}

export function invoiceProblems(v: Vehicle, d: InvoiceDraft): FieldProblem[] {
  const out: FieldProblem[] = [];
  if (!d.domesticDraft && !d.buyer) out.push({ field: "buyer", kind: "required", cause: "바이어를 고르세요." });
  if (!d.invoiceVin) out.push({ field: "invoiceVin", kind: "required", cause: "인보이스에 적을 VIN을 입력하세요." });
  else if (d.invoiceVin !== v.vin) {
    out.push({
      field: "invoiceVin",
      kind: "conflict",
      cause: `인보이스 VIN …${d.invoiceVin.slice(-8)}이(가) 매입한 차량 …${v.vin.slice(-8)}과 다릅니다.`,
      restricted: "다른 차량을 파는 것일 수 있어 인보이스를 확정할 수 없습니다.",
      fixLabel: "매입 VIN으로 맞추기",
      fix: { invoiceVin: v.vin },
    });
  }
  if (d.domesticDraft) {
    const { buyer, amountKrw } = d.domesticDraft;
    if (!buyer.trim()) out.push({ field: "buyer", kind: "required", cause: "국내 매수인을 입력하세요." });
    if (!Number.isSafeInteger(amountKrw) || amountKrw <= 0) {
      out.push({ field: "domesticDraft", kind: "required", cause: "공급가액을 원 단위 양수로 입력하세요." });
    }
    if (d.saleType !== "domesticTaxable") out.push({ field: "saleType", kind: "conflict", cause: "국내 판매는 국내 과세를 선택하세요." });
    return out;
  }
  if (!(d.amountUsd > 0)) out.push({ field: "amountUsd", kind: "required", cause: "수출 금액(USD)을 입력하세요." });
  if (d.buyer && d.saleType === "domesticTaxable") {
    out.push({
      field: "saleType",
      kind: "conflict",
      cause: `해외 바이어(${d.buyer}, ${d.buyerCountry})와 직접수출 계약인데 '국내 과세'를 골랐습니다.`,
      restricted: "매출 유형 충돌이라 인보이스를 확정할 수 없습니다. 국내 과세로 잡으면 매출세액 10%가 생깁니다.",
      fixLabel: "영세율 수출로 바꾸기",
      fix: { saleType: "zeroRateExport" },
    });
  }
  return out;
}

// 수출 금액은 정해진 환율로 원화 환산한다. 매입가와의 차이는 오류가 아니라 마진이다.
export function marginOf(v: Vehicle, amountUsd: number, rate: number) {
  const krw = Math.round(amountUsd * rate);
  return { krw, margin: krw - v.purchase.amount };
}
