import type { LookupResult, Vehicle } from "@/domain/types";

// 매입 등록 시연용 예시 VIN. 예시를 누르든 직접 입력하든 같은 검사를 거친다.
// 조회 결과는 실제 연동이 아니라 VIN별로 미리 정한 모의 결과다. 목록에 없는 VIN은 '이상 없음'으로 돌아온다.
export const EXAMPLE_VINS = {
  normal: "KMHL341CBRA500123",
  stolen: "KNAG341DBRA900666",
  timeout: "KMHJ381CBRA700404",
} as const;

const MOCK_RESULT: Record<string, LookupResult> = {
  [EXAMPLE_VINS.stolen]: "stolen",
  [EXAMPLE_VINS.timeout]: "timeout",
};

// retried: [재조회]를 누른 뒤의 결과. 조회 실패는 다시 조회하면 '이상 없음'으로 돌아온다 (모의).
export function mockLookup(vin: string, checkedAt: string, retried = false) {
  const base = MOCK_RESULT[vin] ?? "clear";
  const result: LookupResult = retried && base === "timeout" ? "clear" : base;
  const source = result === "stolen" ? "경찰청 도난차량 조회(모의)" : "자동차 압류·저당 조회(모의)";
  return { result, checkedAt, source };
}

// 관세사 수출신고 결과(모의). 인보이스대로 신고해 수리됐고, 수출 말소도 같은 날 끝났다고 가정한다.
// 신고서의 VIN·바이어는 인보이스에서 옮겨 적으므로, 이후 대조는 기존 규칙(신고서 불일치)이 그대로 맡는다.
export function mockDeclaration(v: Vehicle, today: string): Pick<Vehicle, "exportDeclaration" | "deregisteredAt"> {
  return {
    exportDeclaration: { no: `12345-26-${String(500000 + Number(v.id.slice(2))).padStart(6, "0")}X`, acceptedAt: today, vin: v.sale.invoiceVin, buyer: v.sale.buyer },
    deregisteredAt: today,
  };
}

// 정상 예시 VIN에만 자동 대조된 원본이 있다. 그 외 첨부는 회계가 직접 확인한다.
export function mockDocumentCheck(v: Vehicle) {
  if (v.vin !== EXAMPLE_VINS.normal || v.purchase.documentVin !== v.vin) return;
  for (const doc of v.purchase.documents) {
    if (doc.status === "uploaded") doc.status = "verified";
  }
}
