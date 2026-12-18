import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { EXAMPLE_VINS } from "@/data/mockIntake";
import { mockInvoice } from "@/data/mockInvoice";
import { displayStatus, needsAccounting, rejectionOf } from "@/domain/board";
import { BASE_DOCS } from "@/domain/checklist";
import { compareInvoice } from "@/domain/invoiceMatch";
import { limitUsage } from "@/domain/limit";
import { evaluate } from "@/domain/rules";
import { vatClose } from "@/domain/vatClose";
import type { PurchaseForm } from "@/domain/intake";

vi.stubGlobal("localStorage", { setItem: vi.fn(), getItem: () => null, removeItem: vi.fn() });
const { useErpStore } = await import("./erpStore");
const state = useErpStore.getState;
const vehicle = (id: string) => state().vehicles.find((x) => x.id === id)!;
const ship = (id: string) => evaluate(vehicle(id), state().settings, state().vehicles).ship;
const close = () => {
  const s = state();
  return vatClose(s.vehicles, s.approvals, s.settings, s.timeline, s.settingsLog);
};
const available = () => limitUsage(state().vehicles, state().approvals, state().settings).available;
const form: PurchaseForm = {
  vin: EXAMPLE_VINS.normal, model: "쏘나타", year: 2020, counterpartyType: "dealer", counterpartyName: "미래카상사",
  paymentMethod: "transfer", amount: 22_000_000, purchasedAt: "2026-12-17", taxInvoice: "pending", docs: BASE_DOCS.dealer,
};
function declare(id: string) {
  expect(state().saveInvoice(id, {
    buyer: "Al Noor Trading", buyerCountry: "UAE", invoiceVin: vehicle(id).vin, amountUsd: 18000, saleType: "zeroRateExport",
  }, true).ok).toBe(true);
  expect(state().loadDeclaration(id).ok).toBe(true);
}
beforeEach(() => state().reset());
afterAll(() => vi.unstubAllGlobals());

test("발행 불가 선택 시 영업 단독 승인 불가, 회계 반려 후 보완·확인 및 이력", () => {
  const request = { ...form, taxInvoice: "missing" as const };
  expect(state().registerPurchase(request, false).ok).toBe(false);
  const id = state().registerPurchase({ ...request, missingReason: "매입처 회신" }, false).id!;
  declare(id);
  expect(state().approve([id]).ok).toBe(false);
  expect(state().reviewInvoice(id, "confirm").ok).toBe(false);
  expect(close().purchase.reviewPending.amount).toBe(2_000_000);
  state().setRole("accounting");
  expect(state().reviewInvoice(id, "reject", " ").ok).toBe(false);
  expect(state().reviewInvoice(id, "reject", "회신 근거 필요").ok).toBe(true);
  expect(state().reviewInvoice(id, "confirm").ok).toBe(false);
  state().setRole("sales");
  expect(state().approve([id]).ok).toBe(false);
  expect(state().reviewInvoice(id, "request", "매입처 확인서 첨부").ok).toBe(true);
  state().setRole("accounting");
  expect(state().reviewInvoice(id, "confirm").ok).toBe(true);
  expect(close().purchase.nonDeductible.find((n) => n.id === id)?.reason).toContain("계좌이체");
  expect(close().purchase.nonDeductibleTotal).toBe(6_000_000);
  expect(close().exceptions.filter((x) => x.vehicleId === id)).toHaveLength(4);
  state().setRole("sales");
  expect(state().approve([id]).ok).toBe(true);
});

test("추가 첨부는 대조 완료까지 조건부 승인 및 매칭을 모두 막는다", () => {
  const id = state().registerPurchase({ ...form, docs: ["자동차등록증"] }, false).id!;
  declare(id);
  state().uploadDoc(id, "매매계약서");
  state().verifyDoc(id, "매매계약서");
  expect(state().approve([id], { reason: "월합계" }).ok).toBe(false);
  state().setRole("accounting");
  expect(state().matchInvoice(id, false).ok).toBe(false);
  state().verifyDoc(id, "매매계약서");
  expect(ship(id)).toBe("conditional");
});

test("개인 매입 직후 공제액은 유지되고, 제작일과 수리일 모두 갖춰져야 공제 후보가 된다", () => {
  const id = state().registerPurchase({ ...form, counterpartyType: "individual", docs: BASE_DOCS.individual }, false).id!;
  expect(close().purchase.special.amount).toBe(0);
  expect(vehicle(id).manufacturedAt).toBe("");
  state().setRole("accounting");
  expect(state().setManufacturedAt(id, "2027-01-01").ok).toBe(false);
  expect(state().setManufacturedAt(id, "2020-06-01").ok).toBe(true);
  expect(close().purchase.specialPending.ids).toContain(id);
  state().setRole("sales");
  declare(id);
  expect(close().purchase.special.amount).toBe(2_000_000);
});

test("최초 승인 요청도 수취 기한이 지나면 제외하고 일반 건은 처리한다", () => {
  state().setToday("2027-01-12");
  expect(state().approve(["V-004"], { reason: "월합계" }).ok).toBe(false);
  expect(state().approve(["V-004", "V-002"]).ok).toBe(true);
  expect(state().approvals.map((a) => a.vehicleId)).toEqual(["V-002"]);
  expect(available()).toBe(15_000_000);
});

test("8대 초과 → 7대 승인 → 불일치 보류 → 일치 건 한도 1회 복구", () => {
  const ids = ["V-004", "V-007", "V-025", "V-030", "V-032", "V-036", "V-040", "V-041"];
  const reason = { reason: "월합계 발행 대기" };
  expect(state().approve(ids, reason).ok).toBe(false);
  expect(state().approve(ids.slice(0, 7), reason).ok).toBe(true);
  expect(state().matchInvoice("V-004", false).ok).toBe(false);
  state().setRole("accounting");
  expect(state().matchInvoice("V-007", false).ok).toBe(false);
  expect(available()).toBe(1_000_000);
  expect(close().purchase.pending.amount).toBe(60_000_000);
  expect(state().matchInvoice("V-004", false).ok).toBe(true);
  expect(state().matchInvoice("V-004", false).ok).toBe(false);
  expect(available()).toBe(3_000_000);
  expect(close().purchase.pending.amount).toBe(58_000_000);
  expect(state().matchInvoice("V-007", true).ok).toBe(true);
  expect(available()).toBe(5_000_000);
});

test("공급자·월·금액 불일치와 이미 사용한 승인번호를 함께 검출한다", () => {
  const v = vehicle("V-004");
  const line = { ...mockInvoice(v), month: "2026-11", supplier: "다른 매입처", supply: 100 };
  const other = structuredClone(vehicle("V-002"));
  other.purchase.invoiceNumber = line.number;
  expect(compareInvoice(v, line, [v, other]).errors).toEqual([
    "공급자 불일치", "공급월 불일치", "공급가액 불일치", "승인번호 중복",
  ]);
});

const domesticDraft = {
  invoiceVin: form.vin, saleType: "domesticTaxable" as const, buyer: "", buyerCountry: "", amountUsd: 0,
  domesticDraft: { buyer: "새봄모터스", amountKrw: 24_000_000 },
};

test("신규 국내 판매는 원화와 매수인·VIN·사유를 검증하고 회계 확인 전까지 매출과 수출을 보류한다", () => {
  const id = state().registerPurchase(form, false).id!;
  const request = (draft = domesticDraft, reason = "국내 계약") => state().claimDomestic(id, reason, draft);
  expect(request({ ...domesticDraft, invoiceVin: "다른 VIN" }).ok).toBe(false);
  expect(request({ ...domesticDraft, domesticDraft: { buyer: " ", amountKrw: 10 } }).ok).toBe(false);
  expect(request({ ...domesticDraft, domesticDraft: { buyer: "매수인", amountKrw: 0 } }).ok).toBe(false);
  expect(request(domesticDraft, " ").ok).toBe(false);
  expect(state().claimDomestic(id, "초안 생략").ok).toBe(false);
  expect(state().saveInvoice(id, domesticDraft, true).ok).toBe(false);
  expect(state().saveInvoice(id, domesticDraft, false).ok).toBe(true);
  expect(vehicle(id).sale.domesticDraft).toEqual(domesticDraft.domesticDraft);
  expect(request().ok).toBe(true);
  const v = vehicle(id);
  const status = displayStatus(v, evaluate(v, state().settings, state().vehicles));
  expect(status).toBe("accountingCheck");
  expect(needsAccounting(v, status)).toBe(true);
  expect(close().todos.find((t) => t.key === "accounting")?.ids).toContain(id);
  expect(close().sales.domestic.count).toBe(0);
  expect(close().sales.zeroRateUnsure.ids).not.toContain(id);
  expect(state().approve([id]).ok).toBe(false);
  expect(state().loadDeclaration(id).ok).toBe(false);
  expect(state().confirmDomestic(id).ok).toBe(false);
  expect(state().rejectDomestic(id, "반려").ok).toBe(false);
  expect(request().ok).toBe(false);
  expect(state().saveInvoice(id, domesticDraft, false).ok).toBe(false);
  state().setRole("accounting");
  expect(state().confirmDomestic(id).ok).toBe(true);
  expect(state().confirmDomestic(id).ok).toBe(false);
  expect(state().rejectDomestic(id, "다시 반려").ok).toBe(false);
  expect(close().sales.domestic).toMatchObject({ count: 1, amount: 2_400_000, ids: [id] });
  expect(close().purchase.pending.ids).toContain(id);
  expect(close().exceptions.filter((x) => x.vehicleId === id).map((x) => x.action)).toEqual(["국내 매출 확인", "국내 판매로 정정"]);
  state().setRole("sales");
  expect(ship(id)).toBe("blocked");
  expect(state().approve([id]).ok).toBe(false);
  expect(available()).toBe(15_000_000);
});

test("반려된 신규 요청은 국내 입력값과 수출 초안을 복원하고 보완 재요청 또는 수출 전환이 가능하다", () => {
  const id = state().registerPurchase(form, false).id!;
  const draft = { ...domesticDraft, buyer: "Al Noor Trading", buyerCountry: "UAE", amountUsd: 18000 };
  expect(state().claimDomestic(id, "국내 전환", draft).ok).toBe(true);
  state().setRole("accounting");
  expect(state().rejectDomestic(id, " ").ok).toBe(false);
  expect(state().rejectDomestic(id, "매수인 확인 필요").ok).toBe(true);
  expect(vehicle(id).stage).toBe("invoiceDraft");
  expect(vehicle(id).sale).toMatchObject(draft);
  expect(rejectionOf(vehicle(id), "salesFix")?.reason).toBe("매수인 확인 필요");
  expect(state().claimDomestic(id, "보완", draft).ok).toBe(false);
  state().setRole("sales");
  expect(state().claimDomestic(id, "보완", draft).ok).toBe(true);
  expect(vehicle(id).sale.domesticRejected).toBeUndefined();
  state().setRole("accounting");
  expect(state().rejectDomestic(id, "수출 계약 확인").ok).toBe(true);
  state().setRole("sales");
  declare(id);
  expect(vehicle(id).sale.domesticDraft).toBeUndefined();
  expect(vehicle(id).sale.domesticRejected).toBeUndefined();
  expect(ship(id)).toBe("conditional");
});

test("기존 국내 정정 반려는 원래의 매출 충돌로 돌아간다", () => {
  expect(state().claimDomestic("V-021", "국내 계약으로 변경").ok).toBe(true);
  expect(state().fixSaleType("V-021").ok).toBe(false);
  state().setRole("accounting");
  expect(state().rejectDomestic("V-021", "신고 내역 확인").ok).toBe(true);
  expect(vehicle("V-021").stage).toBeUndefined();
  state().setRole("sales");
  expect(state().fixSaleType("V-021").ok).toBe(true);
  expect(ship("V-021")).toBe("approvable");
});
