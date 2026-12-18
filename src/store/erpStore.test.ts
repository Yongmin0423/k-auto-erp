import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { EXAMPLE_VINS } from "@/data/mockIntake";
import { mockInvoice } from "@/data/mockInvoice";
import { displayStatus, needsAccounting, REJECTED_ISSUE, rejectionOf } from "@/domain/board";
import { BASE_DOCS, OWNERSHIP_DOCS, ownerRequestBlock, ownershipChecklist } from "@/domain/checklist";
import { compareInvoice } from "@/domain/invoiceMatch";
import { can, deniedMessage, PERMISSIONS, type Action, type Role } from "@/domain/permissions";
import { limitUsage } from "@/domain/limit";
import { matrixTotals, unbalanceMatrix } from "@/domain/matrix";
import { balances, paymentHold } from "@/domain/settlement";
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

test("신규 매입은 초안과 수출신고 대기를 거쳐 신고 결과가 들어오면 영세율 열로 이동한다", () => {
  const id = state().registerPurchase({ ...form, taxInvoice: "missing", missingReason: "발급 불가 회신" }, false).id!;
  const cells = () => unbalanceMatrix(state().vehicles, state().settings);
  const cell = () => cells().find(c => c.items.some(it => it.v.id === id));
  expect(cell()).toMatchObject({ row: "missing", col: "unconfirmed", tone: "unconfirmed" });
  expect(matrixTotals(cells())).toMatchObject({ vehicles: 201, unconfirmed: 1, conflictVehicles: 12, saleAmount: 21_060_000 });
  expect(state().saveInvoice(id, domesticDraft, false).ok).toBe(true);
  expect(cell()?.col).toBe("unconfirmed");
  expect(state().saveInvoice(id, {
    buyer: "Al Noor Trading", buyerCountry: "UAE", invoiceVin: form.vin, amountUsd: 18000, saleType: "zeroRateExport",
  }, true).ok).toBe(true);
  expect(cell()?.col).toBe("unconfirmed");
  expect(state().loadDeclaration(id).ok).toBe(true);
  expect(cell()).toMatchObject({ row: "missing", col: "zeroRateExport", tone: "watch" });
});

test("신규 국내 판매는 회계 확인 전까지 매출 미확정이며 정정 충돌로 잡히지 않는다", () => {
  const id = state().registerPurchase(form, false).id!;
  expect(state().claimDomestic(id, "국내 계약", domesticDraft).ok).toBe(true);
  const cells = () => unbalanceMatrix(state().vehicles, state().settings);
  expect(matrixTotals(cells())).toMatchObject({ unconfirmed: 1, conflictVehicles: 12, saleAmount: 21_060_000 });
  state().setRole("accounting");
  expect(state().confirmDomestic(id).ok).toBe(true);
  expect(cells().find(c => c.items.some(it => it.v.id === id))?.col).toBe("domesticTaxable");
  expect(matrixTotals(cells())).toMatchObject({ unconfirmed: 0, conflictVehicles: 12, saleAmount: 21_060_000 });
});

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

test("도난·압류·조회 실패 차량은 매입 대금을 지급할 수 없고, 재조회로 이상이 없으면 풀린다", async () => {
  state().setRole("accounting");
  // 도난: 지급 금지, 선적할 수 없으니 미수금에서도 뺀다
  expect(state().recordPayment("V-001", "paid", 1_000_000)).toMatchObject({ ok: false, message: expect.stringContaining("지급 금지") });
  expect(balances(vehicle("V-001"))).toMatchObject({ payable: 11_300_000, receivable: null });
  expect(state().recordPayment("V-001", "received", 1).ok).toBe(false);
  // 이미 돈이 오간 도난 차량은 돌려받고 돌려줄 금액을 알려준다
  expect(paymentHold(vehicle("V-197"))!.notes).toEqual([
    "매입처에 이미 지급한 15,100,000원을 돌려받아야 합니다.",
    "선적할 수 없어 바이어에게 받은 17,100,000원을 돌려줘야 합니다.",
  ]);
  // 조회 실패: 보류 → 재조회로 이상 없음이면 지급 가능. 매출 입금은 막지 않는다.
  expect(paymentHold(vehicle("V-158"))!.stop).toBe("hold");
  expect(state().recordPayment("V-158", "paid", 1).message).toContain("지급 보류");
  state().setRole("sales"); // 재조회는 영업이 한다
  vi.useFakeTimers();
  try {
    const pending = state().relookup("V-158");
    await vi.advanceTimersByTimeAsync(800);
    expect((await pending).ok).toBe(true);
  } finally {
    vi.useRealTimers();
  }
  state().setRole("accounting");
  expect(paymentHold(vehicle("V-158"))).toBeNull();
  // V-158은 시연 데이터에서 이미 전액 지급돼, 이제는 보류가 아니라 잔액 때문에 거절된다
  expect(state().recordPayment("V-158", "paid", 1).message).toContain("잔액 0원 이내");
  expect(paymentHold(vehicle("V-004"))).toBeNull();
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

// 명의 서류의 상태(누락·교체 요청·반려)마다 검토 요청 안내와 판정 근거가 어떻게 보이는지 고정한다.
// 누락은 "올려 주세요", 교체 요청·반려는 각각의 안내를 내고, 근거에서는 셋 다 ❌로 센다.
test("명의 서류 상태별로 검토 요청 안내와 판정 근거 표시가 정해져 있다", () => {
  const ownerEvidence = (id: string) =>
    evaluate(vehicle(id), state().settings, state().vehicles).issues.find(i => i.code === "OWNER_MISMATCH")?.evidence[0];

  // 누락: V-102 법인 인감증명서
  expect(ownerRequestBlock(vehicle("V-102"))).toBe("먼저 올려 주세요 · 법인 인감증명서");
  expect(ownerEvidence("V-102")).toBe("필수 서류 2/3: ❌ 법인 인감증명서 · ✅ 사업자등록증 · ✅ 위임장");

  // 모두 첨부: 요청을 막지 않는다
  expect(ownerRequestBlock(vehicle("V-156"))).toBeUndefined();
  expect(ownerEvidence("V-156")).toBe("필수 서류 3/3: ✅ 위임장 · ✅ 소유자 인감증명서 · ✅ 대리인 신분증");

  // 회계 반려: 반려한 서류를 교체하라고 안내하고, 근거에서는 빠진 것으로 센다
  state().setRole("accounting");
  expect(state().rejectOwner("V-156", "서명 누락", "위임장").ok).toBe(true);
  expect(ownerRequestBlock(vehicle("V-156"))).toBe("위임장 교체 후 다시 요청할 수 있습니다.");
  expect(ownerEvidence("V-156")).toBe("필수 서류 2/3: ❌ 위임장 · ✅ 소유자 인감증명서 · ✅ 대리인 신분증");

  // 영업 교체 요청: 새 사본을 올리라고 안내하고, 근거에서는 빠진 것으로 센다
  expect(state().verifyDoc("V-159", "위임장").ok).toBe(true);
  state().setRole("sales");
  expect(state().requestDocReplacement("V-159", "위임장", "다른 사본").ok).toBe(true);
  expect(ownerRequestBlock(vehicle("V-159"))).toBe("교체를 요청한 명의 서류의 새 사본을 올려 주세요.");
  expect(ownerEvidence("V-159")).toBe("필수 서류 2/3: ❌ 위임장 · ✅ 소유자 인감증명서 · ✅ 대리인 신분증");

  // 같은 상태를 판정 함수로 보면: 파일은 있지만(첨부) 근거로 쓸 수 없고(무효) 확인도 풀렸다
  expect(ownershipChecklist(vehicle("V-159"))).toMatchObject({
    notAttached: [],
    invalid: ["위임장"],
    unverified: ["위임장", "소유자 인감증명서", "대리인 신분증"],
  });
  expect(ownershipChecklist(vehicle("V-102"))).toMatchObject({ notAttached: ["법인 인감증명서"], invalid: ["법인 인감증명서"] });
});

// 반려 종류는 kind로 구분하고, 화면 문구(what)와는 무관하다.
// 각 반려가 사유를 붙일 이슈 카드(REJECTED_ISSUE)가 실제로 그 차량의 이슈 목록에 있는지도 확인한다.
test("회계 반려 4종은 각각의 kind를 갖고, 사유를 붙일 이슈 카드가 실제로 있다", () => {
  const rejected = (id: string) => {
    const v = vehicle(id);
    const e = evaluate(v, state().settings, state().vehicles);
    const r = rejectionOf(v, displayStatus(v, e));
    const card = r && REJECTED_ISSUE[r.kind];
    return { kind: r?.kind, reason: r?.reason, cardShown: card ? e.issues.some(i => i.code === card) : undefined };
  };

  // 세금계산서 발행 불가 반려
  const invoiceId = state().registerPurchase({ ...form, taxInvoice: "missing", missingReason: "매입처 회신" }, false).id!;
  declare(invoiceId);
  // 명의 반려, 기존 국내 정정 반려는 영업 요청이 먼저 있어야 한다
  expect(state().claimDomestic("V-021", "국내 계약으로 변경").ok).toBe(true);
  state().setRole("accounting");
  expect(state().reviewInvoice(invoiceId, "reject", "회신 근거 필요").ok).toBe(true);
  expect(state().rejectOwner("V-156", "서명 누락", "위임장").ok).toBe(true);
  expect(state().returnDoc("V-005", "낙찰 확인서", "사본 판독 불가").ok).toBe(true);
  expect(state().rejectDomestic("V-021", "신고 내역 확인").ok).toBe(true);

  expect(rejected(invoiceId)).toEqual({ kind: "invoiceReview", reason: "회신 근거 필요", cardShown: true });
  expect(rejected("V-156")).toEqual({ kind: "owner", reason: "서명 누락", cardShown: true });
  // 서류 반려는 카드가 아니라 서류 목록에서 사유를 보여준다
  expect(rejected("V-005")).toEqual({ kind: "document", reason: "사본 판독 불가", cardShown: undefined });
  expect(rejected("V-021")).toEqual({ kind: "domestic", reason: "신고 내역 확인", cardShown: true });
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

test("재조회는 결과를 돌려주고, 조회 실패는 이상 없음으로 풀리며 차단 사유는 그대로 남는다", async () => {
  vi.useFakeTimers();
  try {
    const timeout = state().vehicles.find(v => v.lookup.result === "timeout")!.id;
    const stolen = state().vehicles.find(v => v.lookup.result === "stolen")!.id;
    const run = async (id: string) => {
      const pending = state().relookup(id);
      expect(state().lookingUp).toContain(id);
      await vi.advanceTimersByTimeAsync(800);
      return pending;
    };
    expect(await run(timeout)).toEqual({ ok: true, message: `${timeout} 재조회 결과: 이상 없음` });
    expect(vehicle(timeout).lookup.result).toBe("clear");
    // 결과가 바뀌면 직전 조회를 남긴다 (알람 해소 기록용). 바뀌지 않으면 남기지 않는다.
    expect(vehicle(timeout).lookup.previous).toEqual({ result: "timeout", checkedAt: "2026-12-17 09:12" });
    expect(await run(stolen)).toEqual({ ok: true, message: `${stolen} 재조회 결과: 변동 없음 (차단 유지)` });
    expect(ship(stolen)).toBe("blocked");
    expect(vehicle(stolen).lookup.previous).toBeUndefined();
    expect(state().lookingUp).toEqual([]);

    // 기다리는 사이 초기화하면 조회는 취소로 끝난다
    const pending = state().relookup(timeout);
    state().reset();
    await vi.advanceTimersByTimeAsync(800);
    expect(await pending).toEqual({ ok: false, message: "재조회가 취소되었습니다." });
  } finally {
    vi.useRealTimers();
  }
});

test("알람 확인은 역할·단계별로 한 번만 기록되고 차량 이력에 남는다", () => {
  state().setRole("accounting");
  state().acknowledgeAlarm("stolen:V-001@critical", "V-001 도난 신고 차량", "V-001");
  state().acknowledgeAlarm("stolen:V-001@critical", "V-001 도난 신고 차량", "V-001");
  expect(state().alarmAcks).toEqual([{ key: "stolen:V-001@critical", role: "accounting", at: expect.stringMatching(/^2026-12-17 /) }]);
  state().setRole("sales");
  state().acknowledgeAlarm("stolen:V-001@critical", "V-001 도난 신고 차량", "V-001");
  expect(state().alarmAcks.map((a) => a.role)).toEqual(["accounting", "sales"]);
  // 이력은 최신순
  expect(state().timeline.filter((t) => t.action === "알람 확인" && t.vehicleId === "V-001").map((t) => t.role)).toEqual(["영업", "회계"]);
  state().reset();
  expect(state().alarmAcks).toEqual([]);
});

// ── 권한 표 (domain/permissions.ts) ─────────────────────────────
// 처리 함수마다 "권한 없는 역할로 직접 불렀을 때"를 한 번씩 호출해 본다.
// 화면 버튼을 거치지 않아도 스토어가 막는지, 막았을 때 상태가 전혀 바뀌지 않는지를 확인한다.
type Store = ReturnType<typeof state>;
const CALLS: Record<Action, (s: Store) => unknown> = {
  registerPurchase: (s) => s.registerPurchase(form, false),
  relookup: (s) => s.relookup("V-001"),
  uploadDoc: (s) => s.uploadDoc("V-001", "자동차등록증"),
  requestDocReplacement: (s) => s.requestDocReplacement("V-001", "자동차등록증", "사본 흐림"),
  requestOwnerReview: (s) => s.requestOwnerReview("V-156", "2026-12-20"),
  saveInvoice: (s) => s.saveInvoice("V-001", { buyer: "X", buyerCountry: "UAE", invoiceVin: "", amountUsd: 1, saleType: "zeroRateExport" }, false),
  loadDeclaration: (s) => s.loadDeclaration("V-001"),
  fixSaleType: (s) => s.fixSaleType("V-001"),
  claimDomestic: (s) => s.claimDomestic("V-001", "국내 판매"),
  requestInvoiceReview: (s) => s.reviewInvoice("V-001", "request", "발행 불가"),
  approve: (s) => s.approve(["V-001"]),
  loadBlList: (s) => s.loadBlList(),
  setShippedAt: (s) => s.setShippedAt("V-001", "2026-12-17"),
  verifyDoc: (s) => s.verifyDoc("V-001", "자동차등록증"),
  returnDoc: (s) => s.returnDoc("V-001", "자동차등록증", "사본 흐림"),
  confirmOwner: (s) => s.confirmOwner("V-156"),
  rejectOwner: (s) => s.rejectOwner("V-156", "위임장 서명 누락", "위임장"),
  confirmDomestic: (s) => s.confirmDomestic("V-001"),
  rejectDomestic: (s) => s.rejectDomestic("V-001", "근거 부족"),
  decideInvoiceReview: (s) => s.reviewInvoice("V-001", "confirm"),
  setManufacturedAt: (s) => s.setManufacturedAt("V-001", "2020-01-01"),
  receiveInvoices: (s) => s.receiveInvoices(["V-001"]),
  matchInvoices: (s) => s.matchInvoices(["V-001"]),
  recordPayment: (s) => s.recordPayment("V-001", "paid", 1),
  updateSettings: (s) => s.updateSettings({ teamLimit: 1 }),
};

test("권한 표에 없는 역할이 처리 함수를 직접 불러도 스토어가 막고 상태는 그대로다", async () => {
  for (const action of Object.keys(PERMISSIONS) as Action[]) {
    for (const role of ["sales", "accounting"] as Role[]) {
      if (can(role, action)) continue;
      state().reset();
      state().setRole(role);
      const before = state();
      const result = await CALLS[action](state());
      expect(result, `${role} → ${action}`).toEqual({ ok: false, message: deniedMessage(action) });
      const after = state();
      expect(after.vehicles, `${role} → ${action}`).toBe(before.vehicles);
      expect(after.approvals).toBe(before.approvals);
      expect(after.settings).toBe(before.settings);
      expect(after.timeline).toBe(before.timeline);
      expect(after.lookingUp).toBe(before.lookingUp);
    }
  }
});

// 차량 하나를 다루는 처리 함수를 없는 차량 ID로 직접 불러 본다.
// 권한은 통과시키고(허용된 역할), 멈추거나 엉뚱한 업무 안내를 내지 않고 "찾을 수 없음"으로 끝나는지 확인한다.
const MISSING = "V-999";
const ON_VEHICLE: Partial<Record<Action, (s: Store) => unknown>> = {
  relookup: (s) => s.relookup(MISSING),
  uploadDoc: (s) => s.uploadDoc(MISSING, "자동차등록증"),
  requestDocReplacement: (s) => s.requestDocReplacement(MISSING, "자동차등록증", "사본 흐림"),
  requestOwnerReview: (s) => s.requestOwnerReview(MISSING, "2026-12-20"),
  saveInvoice: (s) => s.saveInvoice(MISSING, { buyer: "X", buyerCountry: "UAE", invoiceVin: "", amountUsd: 1, saleType: "zeroRateExport" }, false),
  loadDeclaration: (s) => s.loadDeclaration(MISSING),
  fixSaleType: (s) => s.fixSaleType(MISSING),
  claimDomestic: (s) => s.claimDomestic(MISSING, "국내 판매"),
  requestInvoiceReview: (s) => s.reviewInvoice(MISSING, "request", "발행 불가"),
  setShippedAt: (s) => s.setShippedAt(MISSING, "2026-12-17"),
  verifyDoc: (s) => s.verifyDoc(MISSING, "자동차등록증"),
  returnDoc: (s) => s.returnDoc(MISSING, "자동차등록증", "사본 흐림"),
  confirmOwner: (s) => s.confirmOwner(MISSING),
  rejectOwner: (s) => s.rejectOwner(MISSING, "위임장 서명 누락", "위임장"),
  confirmDomestic: (s) => s.confirmDomestic(MISSING),
  rejectDomestic: (s) => s.rejectDomestic(MISSING, "근거 부족"),
  decideInvoiceReview: (s) => s.reviewInvoice(MISSING, "confirm"),
  setManufacturedAt: (s) => s.setManufacturedAt(MISSING, "2020-01-01"),
  recordPayment: (s) => s.recordPayment(MISSING, "paid", 1),
};

test("없는 차량 ID로 처리 함수를 불러도 멈추지 않고 '찾을 수 없음'을 돌려주며 상태는 그대로다", async () => {
  for (const [action, call] of Object.entries(ON_VEHICLE) as [Action, (s: Store) => unknown][]) {
    state().reset();
    state().setRole(PERMISSIONS[action].roles[0]);
    const before = state();
    expect(await call(state()), action).toEqual({ ok: false, message: `차량 ${MISSING}을(를) 찾을 수 없습니다.` });
    const after = state();
    expect(after.vehicles, action).toBe(before.vehicles);
    expect(after.timeline, action).toBe(before.timeline);
    expect(after.lookingUp, action).toBe(before.lookingUp);
  }
});

test("통제 설정은 회계만 바꾸고, 바꾼 사람과 전후 값이 설정 이력에 남는다", () => {
  expect(state().updateSettings({ teamLimit: 10_000_000 })).toEqual({ ok: false, message: "통제 설정 변경은(는) 회계만 할 수 있습니다." });
  expect(state().settings.teamLimit).toBe(50_000_000);
  state().setRole("accounting");
  expect(state().updateSettings({ teamLimit: 60_000_000 }).ok).toBe(true);
  expect(state().settings.teamLimit).toBe(60_000_000);
  expect(state().settingsLog[0]).toMatchObject({ role: "회계", field: "teamLimit", after: "6,000만 원" });
});

test("직무 분리: 권한 표의 업무는 각각 한 역할만 처리하고, 위 호출 목록이 표의 모든 항목을 다룬다", () => {
  for (const [action, { roles }] of Object.entries(PERMISSIONS)) expect(roles, action).toHaveLength(1);
  expect(Object.keys(CALLS).sort()).toEqual(Object.keys(PERMISSIONS).sort());
});
