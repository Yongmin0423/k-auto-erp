import type { InvoiceLine } from "@/domain/invoiceMatch";
import { inputVat } from "@/domain/rules";
import type { Vehicle } from "@/domain/types";
import { generate } from "./generate";

// 기본 차량은 최초 매입 자료로 만든 모의 수취 원본과 대조한다.
const originals = new Map(generate().map((v) => [v.id, v.purchase]));

export function mockInvoice(v: Vehicle, corrected = false): InvoiceLine {
  const p = originals.get(v.id) ?? v.purchase;
  const vat = inputVat(p.amount);
  const error = v.id === "V-007" && !corrected;
  return {
    number: `MOCK-${v.id}${v.id === "V-007" && corrected ? "-R" : ""}`,
    supplier: p.counterpartyName,
    month: p.purchasedAt.slice(0, 7),
    supply: p.amount - vat,
    vat: error ? vat - 100_000 : vat,
  };
}
