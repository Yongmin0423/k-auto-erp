import type { Vehicle } from "./types";

export type PaymentKind = "paid" | "received";

// 수출 인보이스는 원화 환산액, 회계가 확인한 국내 판매는 부가세 포함 금액을 사용한다.
// 초안과 매출 유형 검토 중인 거래는 미수금에 넣지 않는다.
export function balances(v: Vehicle) {
  const { paid, received } = v.settlement ?? { paid: 0, received: 0 };
  const s = v.sale;
  const sale = v.stage === "invoiceDraft" ? null
    : s.domesticClaim?.confirmedAt ? s.amountKrw + Math.round(s.amountKrw / 10)
    : s.saleType === "zeroRateExport" ? s.amountKrw : null;
  const payable = v.purchase.amount - paid;
  const receivable = sale === null ? null : sale - received;
  return { paid, received, sale, payable, receivable, complete: payable === 0 && receivable === 0 };
}
