import { inputVat, missingDocsOf, unverifiedDocsOf } from "./rules";
import type { Vehicle } from "./types";

export interface InvoiceLine {
  number: string;
  supplier: string;
  month: string;
  supply: number;
  vat: number;
}

// 시연에서는 승인번호 하나에 차량 한 대의 배분액을 연결한다.
export function compareInvoice(v: Vehicle, line: InvoiceLine, vehicles: Vehicle[]) {
  const p = v.purchase;
  const vat = inputVat(p.amount);
  const duplicate = vehicles.some((x) => x.purchase.invoiceNumber === line.number);
  const checks = [
    { label: "공급자", expected: p.counterpartyName, actual: line.supplier },
    { label: "공급월", expected: p.purchasedAt.slice(0, 7), actual: line.month },
    { label: "공급가액", expected: p.amount - vat, actual: line.supply },
    { label: "세액", expected: vat, actual: line.vat },
  ];
  const errors = checks.filter((c) => c.expected !== c.actual).map((c) => c.label + " 불일치");
  if (!line.number.trim() || duplicate) errors.push(duplicate ? "승인번호 중복" : "승인번호 누락");
  if (p.taxInvoice !== "pending") errors.push("매칭 대상 아님");
  if (missingDocsOf(v).length || unverifiedDocsOf(v).length || p.documentVin !== v.vin) errors.push("매입 서류 확인 필요");
  return { checks, errors, duplicate };
}
