import type { Vehicle } from "./types";

export type PaymentKind = "paid" | "received";

// 수출 인보이스는 원화 환산액, 회계가 확인한 국내 판매는 부가세 포함 금액을 사용한다.
// 초안과 매출 유형 검토 중인 거래, 선적할 수 없는 도난 차량은 미수금에 넣지 않는다.
export function balances(v: Vehicle) {
  const { paid, received } = v.settlement ?? { paid: 0, received: 0 };
  const s = v.sale;
  const sale = v.stage === "invoiceDraft" || v.lookup.result === "stolen" ? null
    : s.domesticClaim?.confirmedAt ? s.amountKrw + Math.round(s.amountKrw / 10)
    : s.saleType === "zeroRateExport" ? s.amountKrw : null;
  const payable = v.purchase.amount - paid;
  const receivable = sale === null ? null : sale - received;
  return { paid, received, sale, payable, receivable, complete: payable === 0 && receivable === 0 };
}

// 장물 리스크는 물건보다 돈에서 먼저 터진다. 선적 차단과 같은 근거(압류·도난 조회 결과)로 매입 대금 지급을 막는다.
//   도난: 지급 금지. 누구도 풀 수 없다. 이미 오간 돈은 돌려받거나 돌려줘야 한다.
//   압류·저당·조회 실패: 해제 서류를 받고 재조회해 이상이 없을 때까지 지급 보류.
// 매출 입금은 막지 않는다. 돈을 받는 쪽은 회사에 위험이 아니다.
export interface PaymentHold {
  stop: "forbidden" | "hold";
  title: string;
  detail: string;
  notes: string[]; // 이미 오간 돈에 대해 할 일
}

export function paymentHold(v: Vehicle): PaymentHold | null {
  const { paid, received } = v.settlement ?? { paid: 0, received: 0 };
  const krw = (n: number) => `${n.toLocaleString("ko-KR")}원`;
  switch (v.lookup.result) {
    case "stolen":
      return {
        stop: "forbidden",
        title: "도난 차량 · 매입 대금 지급 금지",
        detail: "매입을 취소하고 수사기관 안내에 따릅니다. 대표·관리자 권한으로도 풀 수 없습니다.",
        notes: [
          ...(paid ? [`매입처에 이미 지급한 ${krw(paid)}을 돌려받아야 합니다.`] : []),
          ...(received ? [`선적할 수 없어 바이어에게 받은 ${krw(received)}을 돌려줘야 합니다.`] : []),
        ],
      };
    case "seizure":
    case "mortgage":
      return {
        stop: "hold",
        title: `${v.lookup.result === "seizure" ? "압류" : "저당"} 미해소 · 매입 대금 지급 보류`,
        detail: "매입처에서 해제 서류를 받고 재조회해 이상이 없으면 지급할 수 있습니다.",
        notes: paid ? [`이미 ${krw(paid)}을 지급했습니다. 매입처에서 해제 서류를 받아야 합니다.`] : [],
      };
    case "timeout":
      return {
        stop: "hold",
        title: "압류·도난 조회 실패 · 매입 대금 지급 보류",
        detail: "재조회로 이상이 없음을 확인한 뒤 지급합니다.",
        notes: [],
      };
    default:
      return null;
  }
}
