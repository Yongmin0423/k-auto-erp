import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { EXAMPLE_VINS } from "@/data/mockIntake";
import { mockInvoice } from "@/data/mockInvoice";
import { displayStatus, needsAccounting, rejectionOf } from "@/domain/board";
import { BASE_DOCS, OWNERSHIP_DOCS } from "@/domain/checklist";
import { compareInvoice } from "@/domain/invoiceMatch";
import { limitUsage } from "@/domain/limit";
import { balances } from "@/domain/settlement";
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
  state().receiveInvoices([id]);
  expect(state().matchInvoices([id]).ok).toBe(false);
  state().verifyDoc(id, "매매계약서");
  expect(ship(id)).toBe("review");
  expect(state().matchInvoices([id]).ok).toBe(true);
  expect(ship(id)).toBe("approvable");
});

test("서류 확인은 회계만, 서류 VIN이 ERP와 다르면 확인 완료할 수 없다", () => {
  const id = state().registerPurchase({ ...form, docs: ["자동차등록증"] }, false).id!;
  state().uploadDoc(id, "매매계약서");
  expect(state().verifyDoc(id, "매매계약서").ok).toBe(false); // 영업은 확인 불가
  state().setRole("accounting");
  useErpStore.setState((s) => ({
    vehicles: s.vehicles.map((v) => v.id === id ? { ...v, purchase: { ...v.purchase, documentVin: "KMH11111111111111" } } : v),
  }));
  const blocked = state().verifyDoc(id, "매매계약서");
  expect(blocked.ok).toBe(false);
  expect(blocked.message).toContain("차대번호");
  expect(vehicle(id).purchase.documents.find((d) => d.name === "매매계약서")!.status).toBe("uploaded");
  useErpStore.setState((s) => ({
    vehicles: s.vehicles.map((v) => v.id === id ? { ...v, purchase: { ...v.purchase, documentVin: v.vin } } : v),
  }));
  expect(state().verifyDoc(id, "매매계약서").ok).toBe(true);
  expect(vehicle(id).purchase.documents.find((d) => d.name === "매매계약서")!.status).toBe("verified");
});

test("명의 확인은 체크리스트 서류를 하나씩 원본 대조한 뒤에만 할 수 있다", () => {
  const id = "V-156";
  const docs = OWNERSHIP_DOCS[vehicle(id).purchase.ownershipReason ?? "proxy"];
  state().setRole("accounting");
  const early = state().confirmOwner(id);
  expect(early.ok).toBe(false);
  expect(early.message).toContain("원본을 대조");
  expect(vehicle(id).purchase.documents.filter((d) => docs.includes(d.name)).every((d) => d.status !== "verified")).toBe(true);
  for (const d of docs) expect(state().verifyDoc(id, d).ok).toBe(true);
  expect(state().confirmOwner(id).ok).toBe(true);
  expect(vehicle(id).purchase.ownerConfirmed).toBe(true);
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

test("공휴일 조정 후 기한 당일까지 승인하고 이력에 같은 날짜를 기록한다", () => {
  state().setToday("2027-01-11");
  expect(state().approve(["V-004"], { reason: "월합계" }).ok).toBe(true);
  expect(state().approvals[0].dueDate).toBe("2027-01-11");
  expect(state().timeline[0].detail).toContain("수취 기한 2027-01-11");
  state().setToday("2027-01-12");
  expect(state().approve(["V-007"], { reason: "월합계" }).ok).toBe(false);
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
  expect(state().matchInvoices(["V-004"]).ok).toBe(false);
  state().setRole("accounting");
  state().receiveInvoices(ids);
  expect(state().matchInvoices(["V-007"]).ok).toBe(false);
  expect(available()).toBe(1_000_000);
  expect(close().purchase.pending.amount).toBe(60_000_000);
  expect(state().matchInvoices(["V-004"]).ok).toBe(true);
  expect(state().matchInvoices(["V-004"]).ok).toBe(false);
  expect(available()).toBe(3_000_000);
  expect(close().purchase.pending.amount).toBe(58_000_000);
  state().receiveInvoices(["V-007"], true);
  expect(state().matchInvoices(["V-007"]).ok).toBe(true);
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

test("대금은 회계만 잔액 범위 내에서 나누어 기록하며, 매입세액과 조건부 한도는 변하지 않는다", () => {
  const id = "V-004";
  expect(state().approve([id], { reason: "월합계" }).ok).toBe(true);
  expect(state().recordPayment(id, "paid", 1).ok).toBe(false);
  state().setRole("accounting");
  const balance = () => balances(vehicle(id));
  expect(balance()).toMatchObject({ payable: 22_000_000, receivable: 12_000_000 });
  for (const invalid of [0, -1, 1.1, NaN, 12_000_001]) {
    expect(state().recordPayment(id, "received", invalid).ok).toBe(false);
  }
  expect(state().recordPayment(id, "paid", 22_000_000).ok).toBe(true);
  expect(state().recordPayment(id, "paid", 1).ok).toBe(false);
  expect(state().recordPayment(id, "received", 2_000_000).ok).toBe(true);
  expect(balance()).toMatchObject({ payable: 0, receivable: 10_000_000, complete: false });
  expect(state().recordPayment(id, "received", 10_000_000).ok).toBe(true);
  expect(balance().complete).toBe(true);
  expect(available()).toBe(13_000_000);
  expect(close().purchase.pending.amount).toBe(60_000_000);
  expect(state().timeline.filter(t => t.action === "매출 입금")).toHaveLength(2);
});

test("매출 초안과 회계 확인 전에는 입금 불가, 확인된 국내 판매는 부가세를 포함한다", () => {
  const id = state().registerPurchase(form, false).id!;
  state().setRole("accounting");
  expect(state().recordPayment(id, "received", 1).ok).toBe(false);
  state().setRole("sales");
  expect(state().claimDomestic(id, "국내 계약", domesticDraft).ok).toBe(true);
  state().setRole("accounting");
  expect(balances(vehicle(id)).receivable).toBeNull();
  expect(state().recordPayment(id, "received", 1).ok).toBe(false);
  expect(state().confirmDomestic(id).ok).toBe(true);
  expect(balances(vehicle(id)).receivable).toBe(26_400_000);
});

test("조건부 7대 수취 후 일치 6대만 매칭하고 보류 1대는 처리함과 마감에 남는다", () => {
  const ids = ["V-004", "V-007", "V-025", "V-030", "V-032", "V-036", "V-040"];
  expect(state().approve(ids, { reason: "월합계" }).ok).toBe(true);
  expect(state().receiveInvoices(ids).ok).toBe(false);
  state().setRole("accounting");
  expect(state().receiveInvoices(ids).ok).toBe(true);
  expect(available()).toBe(1_000_000);
  expect(close().purchase.pending.count).toBe(30);
  expect(state().matchInvoices([...ids, "V-004"]).ok).toBe(true);
  expect(available()).toBe(13_000_000);
  expect(close().purchase.pending.amount).toBe(48_000_000);
  expect(close().purchase.pendingShipped.ids).toEqual(["V-007"]);
  expect(state().approvals.filter(a => needsAccounting(vehicle(a.vehicleId), "approved", a)).map(a => a.vehicleId)).toEqual(["V-007"]);
  expect(state().timeline.filter(t => t.action === "세금계산서 매칭")).toHaveLength(6);
  expect(state().matchInvoices(ids).ok).toBe(false);
  expect(state().receiveInvoices(["V-007"], true).ok).toBe(true);
  expect(state().matchInvoices(["V-007"]).ok).toBe(true);
  expect(available()).toBe(15_000_000);
  expect(close().purchase.pendingShipped.count).toBe(0);
});

test("수취 전의 조건부 후보는 기존 판정을 유지하고, 미매칭 승인번호가 중복되면 두 건 모두 보류한다", () => {
  const ids = ["V-004", "V-025"];
  expect(ship("V-004")).toBe("conditional");
  state().setRole("accounting");
  state().receiveInvoices(ids);
  expect(ship("V-004")).toBe("review");
  const line = vehicle("V-004").purchase.receivedInvoice!;
  useErpStore.setState({ vehicles: state().vehicles.map(v => v.id !== "V-025" ? v :
    { ...v, purchase: { ...v.purchase, receivedInvoice: { ...mockInvoice(v), number: line.number } } }) });
  expect(state().matchInvoices(ids).ok).toBe(false);
  expect(close().purchase.pending.count).toBe(30);
});

test("조회 VIN의 앞부분만 다른 경우에도 근거에 전체 번호 두 개가 표시된다", () => {
  state().toggleSamples();
  const v = vehicle("V-206");
  expect(v.purchase.documentVin.slice(-8)).toBe(v.vin.slice(-8));
  expect(v.purchase.documentVin).not.toBe(v.vin);
  const evidence = evaluate(v, state().settings, state().vehicles).issues.find(i => i.code === "R1")!.evidence.join(" ");
  expect(evidence).toContain(v.vin);
  expect(evidence).toContain(v.purchase.documentVin);
});

test("V-156 명의 반려는 지정한 서류를 교체하고 다시 요청한 뒤에만 회계가 확인할 수 있다", () => {
  const id = "V-156";
  const request = () => state().requestOwnerReview(id, "2026-12-20");
  const doc = "위임장";
  state().setRole("accounting");
  expect(state().verifyDoc(id, doc).ok).toBe(true);
  expect(state().rejectOwner(id, "서명 누락", "매매계약서").ok).toBe(false);
  expect(state().rejectOwner(id, "서명 누락", doc).ok).toBe(true);
  expect(state().uploadDoc(id, doc).ok).toBe(false);
  expect(state().confirmOwner(id).ok).toBe(false);
  state().setRole("sales");
  expect(request().ok).toBe(false);
  expect(state().uploadDoc(id, "대리인 신분증").ok).toBe(true);
  expect(request().ok).toBe(false);
  expect(state().uploadDoc(id, doc).ok).toBe(true);
  expect(vehicle(id).purchase.documents.find(d => d.name === doc)).toMatchObject({ status: "uploaded", revision: 2 });
  state().setRole("accounting");
  expect(state().verifyDoc(id, doc).ok).toBe(false);
  state().setRole("sales");
  expect(request().ok).toBe(true);
  state().setRole("accounting");
  expect(state().confirmOwner(id).ok).toBe(false);
  for (const name of OWNERSHIP_DOCS.proxy) expect(state().verifyDoc(id, name).ok).toBe(true);
  expect(state().confirmOwner(id).ok).toBe(true);
  expect(state().timeline.some(t => t.action === "서류 교체" && t.detail?.includes(doc))).toBe(true);
});

test("V-005 회계의 교체 요청은 기존 권한과 승인 후 잠금을 유지한다", () => {
  const id = "V-005";
  const name = "낙찰 확인서";
  const correct = () => state().returnDoc(id, name, "사본 판독 불가");
  expect(state().uploadDoc(id, name).ok).toBe(false);
  expect(correct().ok).toBe(false);
  state().setRole("accounting");
  expect(correct().ok).toBe(true);
  expect(ship(id)).toBe("review");
  expect(state().verifyDoc(id, name).ok).toBe(false);
  state().setRole("sales");
  expect(state().approve([id]).ok).toBe(false);
  expect(state().uploadDoc(id, name).ok).toBe(true);
  expect(state().approve([id]).ok).toBe(false);
  state().setRole("accounting");
  expect(state().verifyDoc(id, name).ok).toBe(true);
  state().setRole("sales");
  expect(state().approve([id]).ok).toBe(true);
  state().setRole("accounting");
  expect(correct().ok).toBe(false);
});

test("반려된 기본 서류는 다시 확인하기 전까지 세금계산서 매칭을 막는다", () => {
  const id = "V-004";
  state().setRole("accounting");
  state().receiveInvoices([id]);
  expect(state().returnDoc(id, "자동차등록증", "재발급 필요").ok).toBe(true);
  expect(state().matchInvoices([id]).ok).toBe(false);
  state().setRole("sales");
  expect(state().uploadDoc(id, "자동차등록증").ok).toBe(true);
  state().setRole("accounting");
  expect(state().matchInvoices([id]).ok).toBe(false);
  expect(state().verifyDoc(id, "자동차등록증").ok).toBe(true);
  expect(state().matchInvoices([id]).ok).toBe(true);
});

test("일괄 매칭과 개별 정정본 매칭은 각각 수취 자료와 담당자·시각을 남긴다", () => {
  state().setRole("accounting");
  const ids = ["V-004", "V-007"];
  state().receiveInvoices(ids);
  const original = vehicle("V-004").purchase.receivedInvoice!;
  expect(state().matchInvoices(ids).ok).toBe(true);
  expect(vehicle("V-004").purchase.matchedInvoice).toEqual({ line: original, role: "회계", at: state().timeline[0].at });
  expect(vehicle("V-007").purchase.matchedInvoice).toBeUndefined();
  state().receiveInvoices(["V-007"], true);
  expect(state().matchInvoices(["V-007"]).ok).toBe(true);
  expect(vehicle("V-007").purchase.matchedInvoice?.line).toMatchObject({ number: "MOCK-V-007-R", vat: 2_000_000 });
  expect(state().matchInvoices(ids).ok).toBe(false);
});

test("서류 목록이 비어도 해당 매입처의 필수 서류만 보완할 수 있다", () => {
  state().toggleSamples();
  const id = "V-204";
  expect(state().uploadDoc(id, "위임장").ok).toBe(false);
  for (const name of BASE_DOCS[vehicle(id).purchase.counterpartyType]) {
    expect(state().uploadDoc(id, name).ok).toBe(true);
  }
  expect(ship(id)).toBe("review");
  state().setRole("accounting");
  for (const doc of vehicle(id).purchase.documents) expect(state().verifyDoc(id, doc.name).ok).toBe(true);
  expect(ship(id)).toBe("approvable");
});

test("영업 교체 요청 즉시 일반 승인을 막고 새 사본을 제출해야 회계 처리함에 들어간다", () => {
  const id = "V-005";
  const name = "낙찰 확인서";
  const doc = () => vehicle(id).purchase.documents.find(d => d.name === name)!;
  const status = () => displayStatus(vehicle(id), evaluate(vehicle(id), state().settings, state().vehicles));
  const request = (reason: string) => state().requestDocReplacement(id, name, reason);
  expect(request("  ").ok).toBe(false);
  expect(state().requestDocReplacement(id, "존재하지 않는 서류", "오류").ok).toBe(false);
  expect(state().uploadDoc(id, name).ok).toBe(false);
  expect(request(" 다른 차량 사본 ").ok).toBe(true);
  expect(request("중복 요청").ok).toBe(false);
  expect(status()).toBe("salesFix");
  expect(rejectionOf(vehicle(id), status())).toBeUndefined();
  expect(needsAccounting(vehicle(id), status())).toBe(false);
  expect(state().approve([id]).ok).toBe(false);
  expect(doc().returned).toMatchObject({ reason: "다른 차량 사본", requestedBy: "sales" });
  state().setRole("accounting");
  expect(state().verifyDoc(id, name).ok).toBe(false);
  expect(state().uploadDoc(id, name).ok).toBe(false);
  state().setRole("sales");
  expect(state().uploadDoc(id, name).ok).toBe(true);
  expect(doc()).toMatchObject({ status: "uploaded", revision: 2, returned: { reason: "다른 차량 사본" } });
  expect(status()).toBe("accountingCheck");
  expect(needsAccounting(vehicle(id), status())).toBe(true);
  expect(state().verifyDoc(id, name).ok).toBe(false);
  expect(state().approve([id]).ok).toBe(false);
  state().setRole("accounting");
  expect(state().verifyDoc(id, name).ok).toBe(true);
  expect(status()).toBe("approvable");
  expect(doc().returned).toBeUndefined();
  expect(request("권한 오류").ok).toBe(false);
  state().setRole("sales");
  expect(request("재교체").ok).toBe(true);
  expect(state().timeline.filter(e => e.action === "보완 확인")).toHaveLength(1);
  expect(state().timeline.filter(e => e.action === "서류 교체 요청").map(e => e.role)).toEqual(["영업", "영업"]);
  expect(state().uploadDoc(id, name).ok).toBe(true);
  state().setRole("accounting");
  expect(state().verifyDoc(id, name).ok).toBe(true);
  state().setRole("sales");
  expect(state().approve([id]).ok).toBe(true);
  expect(request("승인 후 교체").ok).toBe(false);
});

test("영업의 교체가 끝나기 전 조건부 승인과 세금계산서 매칭은 모두 보류한다", () => {
  const id = "V-004";
  const name = "자동차등록증";
  expect(state().requestDocReplacement(id, name, "등록증 오첨부").ok).toBe(true);
  expect(state().approve([id], { reason: "월합계" }).ok).toBe(false);
  expect(available()).toBe(15_000_000);
  state().setRole("accounting");
  state().receiveInvoices([id]);
  expect(state().matchInvoices([id]).ok).toBe(false);
  state().setRole("sales");
  state().uploadDoc(id, name);
  state().setRole("accounting");
  expect(state().matchInvoices([id]).ok).toBe(false);
  expect(state().verifyDoc(id, name).ok).toBe(true);
  expect(state().matchInvoices([id]).ok).toBe(true);
});

test("명의 확인 후에도 영업이 교체를 시작하면 마지막 교체본 제출 뒤 명의 재검토가 자동으로 열린다", () => {
  const id = "V-156";
  state().setRole("accounting");
  for (const name of OWNERSHIP_DOCS.proxy) expect(state().verifyDoc(id, name).ok).toBe(true);
  expect(state().confirmOwner(id).ok).toBe(true);
  state().setRole("sales");
  for (const name of ["위임장", "대리인 신분증"]) {
    expect(state().requestDocReplacement(id, name, "다른 사본").ok).toBe(true);
  }
  expect(vehicle(id).purchase.ownerConfirmed).toBe(false);
  expect(state().uploadDoc(id, "위임장").ok).toBe(true);
  expect(needsAccounting(vehicle(id), "salesFix")).toBe(false);
  state().setRole("accounting");
  expect(state().confirmOwner(id).ok).toBe(false);
  expect(state().verifyDoc(id, "위임장").ok).toBe(false);
  state().setRole("sales");
  expect(state().uploadDoc(id, "대리인 신분증").ok).toBe(true);
  const v = vehicle(id);
  expect(displayStatus(v, evaluate(v, state().settings, state().vehicles))).toBe("accountingCheck");
  state().setRole("accounting");
  expect(state().confirmOwner(id).ok).toBe(false);
  for (const name of ["위임장", "대리인 신분증"]) expect(state().verifyDoc(id, name).ok).toBe(true);
  expect(state().confirmOwner(id).ok).toBe(true);
});
