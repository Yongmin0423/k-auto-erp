import { describe, expect, test } from "vitest";
import { generate } from "@/data/generate";
import { DEFAULT_SETTINGS } from "./checklist";
import { invoiceDueDate } from "./format";
import { checkRequest, limitUsage } from "./limit";
import { countByStatus, evaluate } from "./rules";

const settings = { ...DEFAULT_SETTINGS };

describe("기획안 1장 숫자", () => {
  test("200대 → 143 / 30 / 15 + 2 / 10", () => {
    const vs = generate();
    expect(vs).toHaveLength(200);
    expect(countByStatus(vs, settings)).toEqual({ approvable: 143, conditional: 30, review: 15, pending: 2, blocked: 10 });
  });

  test("승인 가능 중 3대는 특례 공제 제외(R5) 100만 원", () => {
    const r5 = generate().map((v) => evaluate(v, settings, [v])).filter((e) => e.issues.some((i) => i.code === "R5"));
    expect(r5).toHaveLength(3);
    expect(r5.every((e) => e.ship === "approvable" && e.accountHold === 1_000_000)).toBe(true);
  });

  test("근거가 있는 차량의 매출 유형을 고치면 143 → 144", () => {
    const vs = generate();
    const r2 = vs.find((v) => v.sale.saleType === "domesticTaxable" && v.purchase.paymentMethod !== "cash" && v.exportDeclaration.buyer === v.sale.buyer)!;
    r2.sale.saleType = "zeroRateExport";
    expect(countByStatus(vs, settings).approvable).toBe(144);
  });

  test("근거 없이 영세율로 바꿔도(V-015, 신고서 바이어 다름) 승인 가능이 되지 않는다", () => {
    const vs = generate();
    const bad = vs.find((v) => v.sale.saleType === "domesticTaxable" && v.exportDeclaration.buyer !== v.sale.buyer)!;
    bad.sale.saleType = "zeroRateExport";
    expect(evaluate(bad, settings, vs).issues.map((i) => i.code)).toContain("DECL_MISMATCH");
    expect(countByStatus(vs, settings).approvable).toBe(143);
  });

  test("회계가 세금계산서 대기 선적을 모두 막으면 조건부 30 → 0 (영업 처리 필요로)", () => {
    const c = countByStatus(generate(), { ...settings, pendingInvoiceTypes: [] });
    expect(c.conditional).toBe(0);
    expect(c.review).toBe(45);
  });

  test("조건부 30대는 모두 매매상사·경매장 매입, 세금계산서 발행 대기, 매입세액 200만 원", () => {
    const cond = generate().filter((v) => evaluate(v, settings, [v]).ship === "conditional");
    expect(cond).toHaveLength(30);
    expect(cond.every((v) => v.purchase.counterpartyType !== "individual" && v.purchase.taxInvoice === "pending")).toBe(true);
    expect(cond.every((v) => evaluate(v, settings, [v]).issues.find((i) => i.code === "INVOICE_PENDING")!.amount === 2_000_000)).toBe(true);
  });
});

describe("기획안 5장 한도", () => {
  test("잔여 1,500만 원: 8대(매입세액 1,600만)는 100만 초과, 7대는 잔여 100만", () => {
    const { available } = limitUsage(generate(), [], settings);
    expect(available).toBe(15_000_000);
    const eight = checkRequest(Array(8).fill(2_000_000), available);
    expect(eight.ok).toBe(false);
    if (!eight.ok) {
      expect(eight.over).toBe(1_000_000);
      expect(eight.fit).toBe(7);
    }
    const seven = checkRequest(Array(7).fill(2_000_000), available);
    expect(seven.ok && seven.remaining).toBe(1_000_000);
  });
});

describe("통제 설정 변경과 한도", () => {
  test("조건부 승인 후 설정을 바꿔도 차감은 유지되고, 세금계산서가 매칭되면 돌아온다", () => {
    const vs = generate();
    const v = vs.find((x) => x.purchase.taxInvoice === "pending")!;
    const approval = { vehicleId: v.id, type: "conditional" as const, at: "", role: "영업", amount: 2_000_000 };
    expect(limitUsage(vs, [approval], settings).available).toBe(13_000_000);
    expect(limitUsage(vs, [approval], { ...settings, pendingInvoiceTypes: [] }).available).toBe(13_000_000);
    v.purchase.taxInvoice = "verified";
    expect(limitUsage(vs, [approval], settings).available).toBe(15_000_000);
  });
});

describe("표시 상태: 누구 차례인가", () => {
  test("검토 대기 17 = 영업 처리 필요 15 + 회계 확인 중 2", async () => {
    const { displayStatus } = await import("./board");
    const c: Record<string, number> = {};
    for (const v of generate()) {
      const s = displayStatus(v, evaluate(v, settings, [v]));
      c[s] = (c[s] ?? 0) + 1;
    }
    expect(c).toEqual({ approvable: 143, conditional: 30, salesFix: 15, accountingCheck: 2, blocked: 10 });
  });
});

describe("매출 유형 충돌: 영세율 근거", () => {
  test("12대 중 11대는 수출신고가 뒷받침하고, 1대는 신고서 바이어가 달라 영세율로 못 바꾼다", async () => {
    const { zeroRateEvidence } = await import("./rules");
    const r2 = generate().filter((v) => v.sale.saleType === "domesticTaxable");
    const ok = r2.filter((v) => zeroRateEvidence(v).every((c) => c.ok));
    expect(r2).toHaveLength(12);
    expect(ok).toHaveLength(11);
    const bad = r2.find((v) => !ok.includes(v))!;
    expect(zeroRateEvidence(bad).find((c) => !c.ok)!.label).toBe("신고서 바이어 = 계약 바이어");
  });

  test("국내 판매로 정정 → 회계 확인 중, 회계 확인 → 수출 대상에서 제외(차단)", async () => {
    const { displayStatus } = await import("./board");
    const v = generate().find((x) => x.sale.saleType === "domesticTaxable")!;
    v.sale.domesticClaim = { at: "2026-12-17 10:00", reason: "국내 딜러 판매" };
    expect(displayStatus(v, evaluate(v, settings, [v]))).toBe("accountingCheck");
    v.sale.domesticClaim.confirmedAt = "2026-12-17 11:00";
    expect(displayStatus(v, evaluate(v, settings, [v]))).toBe("blocked");
  });
});

describe("회계 반려", () => {
  test("반려하면 영업 처리 필요로 돌아가고 반려 표시가 붙는다. 다시 요청하면 사라진다", async () => {
    const { displayStatus, rejectionOf } = await import("./board");
    const v = generate().find((x) => x.purchase.ownerReview)!;
    const st = () => displayStatus(v, evaluate(v, settings, [v]));
    expect(st()).toBe("accountingCheck");
    expect(rejectionOf(v, st())).toBeUndefined();

    v.purchase.ownerReview!.rejectedReason = "인감증명서 발급일이 3개월 지남";
    expect(st()).toBe("salesFix");
    expect(rejectionOf(v, st())).toMatchObject({ kind: "owner", what: "명의 확인", reason: "인감증명서 발급일이 3개월 지남" });

    v.purchase.ownerReview = { requestedAt: "2026-12-17 15:00", plannedShipDate: "2026-12-20" };
    expect(st()).toBe("accountingCheck");
    expect(rejectionOf(v, st())).toBeUndefined();
  });

  test("국내 판매 정정을 반려하면 매출 유형 충돌로 돌아가고 반려 사유가 남는다", async () => {
    const { displayStatus, rejectionOf } = await import("./board");
    const v = generate().find((x) => x.sale.saleType === "domesticTaxable")!;
    v.sale.domesticRejected = { at: "2026-12-17 11:00", reason: "수출 계약서가 있음" };
    const st = displayStatus(v, evaluate(v, settings, [v]));
    expect(st).toBe("salesFix");
    expect(rejectionOf(v, st)).toMatchObject({ kind: "domestic", what: "국내 판매 정정" });
  });
});

describe("회계 할 일과 부가세 마감", () => {
  test("시작 시 회계 확인 필요는 명의 확인 2대뿐 (R5·현금 매입은 할 일이 아님)", async () => {
    const { displayStatus, needsAccounting } = await import("./board");
    const ids = generate()
      .filter((v) => needsAccounting(v, displayStatus(v, evaluate(v, settings, [v]))))
      .map((v) => v.purchase.ownerReview?.requestedAt);
    expect(ids).toHaveLength(2);
    expect(ids.every(Boolean)).toBe(true);
  });

  test("불공제 확정 400만 = R5 3대 300만 + 현금 매입 1대 100만, 세금계산서 대기 30대 6,000만", async () => {
    const { vatClose } = await import("./vatClose");
    const c = vatClose(generate(), [], settings, [], []);
    expect(c.purchase.nonDeductibleTotal).toBe(4_000_000);
    expect(c.purchase.nonDeductible).toHaveLength(4);
    expect(c.purchase.pending.count).toBe(30);
    expect(c.purchase.pending.amount).toBe(60_000_000);
  });

  test("영세율: 근거 확인 + 근거 미확정 + 선적 불가 = 200, 마감 전 남은 일이 계산된다", async () => {
    const { vatClose } = await import("./vatClose");
    const c = vatClose(generate(), [], settings, [], []);
    const s = c.sales;
    expect(s.zeroRate.count + s.zeroRateUnsure.count + s.notShippable.count + s.domestic.count).toBe(200);
    expect(s.notShippable.count).toBe(10);
    expect(s.zeroRateUnsure.count).toBe(12); // 매출 유형 충돌 12대
    expect(c.todos.find((t) => t.key === "accounting")!.ids).toHaveLength(2);
    expect(c.todos.find((t) => t.key === "undecided")!.ids).toHaveLength(1); // 명의 확인 2대는 중복 집계하지 않음
    expect(c.remaining).toBe(30 + 12 + 2 + 1);
  });
});

describe("감사용 예외 처리 내역", () => {
  test("예외 처리와 설정 변경만 모으고, 재조회 같은 일반 처리는 뺀다. CSV는 BOM과 머리글로 시작", async () => {
    const { vatClose, exceptionsCsv } = await import("./vatClose");
    const timeline = [
      { id: 1, vehicleId: "V-004", at: "2026-12-17 10:00", role: "영업", action: "조건부 승인", detail: "월합계 대기" },
      { id: 2, vehicleId: "V-158", at: "2026-12-17 10:05", role: "영업", action: "재조회", detail: "이상 없음" },
      { id: 3, vehicleId: "V-159", at: "2026-12-17 11:00", role: "회계", action: "명의 확인 반려", detail: '위임장 "서명" 누락' },
    ];
    const log = [{ at: "2026-12-17 12:00", role: "회계", field: "teamLimit", before: "5,000만 원", after: "3,000만 원" }];
    const c = vatClose(generate(), [], settings, timeline, log);
    expect(c.exceptions.map((e) => e.action)).toEqual(["통제 설정 변경", "명의 확인 반려", "조건부 승인"]);
    const csv = exceptionsCsv(c.exceptions);
    expect(csv.startsWith("﻿\"시각\",\"처리자\"")).toBe(true);
    expect(csv).toContain('"위임장 ""서명"" 누락"');
  });
});

describe("P0-1 승인 검증: 초기 200대에 없는 예외를 주입", async () => {
  const { planApproval } = await import("./approval");
  // 정상 차량 하나(승인 가능)를 골라, 예외를 한 가지씩 넣는다.
  const fresh = () => {
    const vs = generate();
    const v = vs.find((x) => evaluate(x, settings, vs).ship === "approvable" && x.purchase.counterpartyType === "dealer")!;
    return { vs, v };
  };
  const cases: [string, (v: ReturnType<typeof generate>[number], vs: ReturnType<typeof generate>) => void, string, string][] = [
    ["수출신고 미수리", (v) => (v.exportDeclaration.acceptedAt = ""), "blocked", "NOT_ACCEPTED"],
    ["신고서 VIN 불일치", (v) => (v.exportDeclaration.vin = "KMH00000000000000"), "review", "DECL_MISMATCH"],
    ["신고서 바이어 불일치", (v) => (v.exportDeclaration.buyer = "Other Buyer"), "review", "DECL_MISMATCH"],
    ["매입 서류 목록이 비어 있음", (v) => (v.purchase.documents = []), "review", "DOC_MANDATORY"],
    ["필수 서류 하나가 목록에서 빠짐", (v) => (v.purchase.documents = v.purchase.documents.slice(1)), "review", "DOC_MANDATORY"],
    ["매입 서류 VIN 불일치", (v) => (v.purchase.documentVin = "KMH11111111111111"), "review", "R1"],
    ["인보이스 VIN 불일치", (v) => (v.sale.invoiceVin = "KMH22222222222222"), "review", "R1"],
    ["수출말소 미확인", (v) => (v.deregisteredAt = undefined), "blocked", "NOT_DEREG"],
    ["중복 VIN", (v, vs) => (vs.find((x) => x.id !== v.id)!.vin = v.vin), "blocked", "DUP_VIN"],
    ["조회 실패", (v) => (v.lookup.result = "timeout"), "pending", "LOOKUP_TIMEOUT"],
  ];

  test.each(cases)("%s → 승인되지 않고, 정상 차량과 함께 골라도 그 차량만 빠진다", (_, inject, ship, code) => {
    const { vs, v } = fresh();
    inject(v, vs);
    const e = evaluate(v, settings, vs);
    expect(e.ship).toBe(ship);
    expect(e.issues.some((i) => i.code === code)).toBe(true);

    const other = vs.find((x) => x.id !== v.id && evaluate(x, settings, vs).ship === "approvable")!;
    const plan = planApproval([v.id, other.id], vs, [], settings);
    expect(plan.normal.map((x) => x.id)).toEqual([other.id]);
    expect(plan.excluded).toHaveLength(1);
    expect(plan.excluded[0]).toMatchObject({ id: v.id });
    expect(plan.excluded[0].next.length).toBeGreaterThan(0);
  });

  test("원인을 고치면 다시 승인 가능", () => {
    const { vs, v } = fresh();
    const accepted = v.exportDeclaration.acceptedAt;
    v.exportDeclaration.acceptedAt = "";
    expect(planApproval([v.id], vs, [], settings).normal).toHaveLength(0);
    v.exportDeclaration.acceptedAt = accepted;
    expect(planApproval([v.id], vs, [], settings).normal).toHaveLength(1);
  });

  test("재조회 중인 차량은 승인하지 않는다", () => {
    const { vs, v } = fresh();
    const plan = planApproval([v.id], vs, [], settings, { lookingUp: [v.id] });
    expect(plan.normal).toHaveLength(0);
    expect(plan.excluded[0].status).toBe("lookingUp");
  });

  test("같은 요청을 반복하거나 같은 차량을 두 번 넣어도 승인은 한 번만", () => {
    const { vs, v } = fresh();
    const first = planApproval([v.id, v.id], vs, [], settings);
    expect(first.normal).toHaveLength(1);
    const approvals = [{ vehicleId: v.id, type: "normal" as const, at: "", role: "영업", amount: 0 }];
    const again = planApproval([v.id], vs, approvals, settings);
    expect(again.normal).toHaveLength(0);
    expect(again.already).toEqual([v.id]);
  });

  test("회계에만 영향을 주는 사유(R5)는 승인에서 빼지 않는다", () => {
    const vs = generate();
    const r5 = vs.filter((v) => evaluate(v, settings, vs).issues.some((i) => i.code === "R5"));
    expect(planApproval(r5.map((v) => v.id), vs, [], settings).normal).toHaveLength(3);
  });

  test("일괄 승인 대상 전체: 정상 143 + 조건부 30만 남고 27대는 사유와 함께 제외", () => {
    const vs = generate();
    const plan = planApproval(vs.map((v) => v.id), vs, [], settings);
    expect([plan.normal.length, plan.conditional.length, plan.excluded.length]).toEqual([143, 30, 27]);
    expect(plan.excluded.every((x) => x.reason && x.next)).toBe(true);
  });
});

describe("월합계 세금계산서 발급 기한", () => {
  test.each([
    ["2026-11-30", "2026-12-10", "평일은 유지"],
    ["2026-09-30", "2026-10-12", "토요일과 일요일"],
    ["2026-12-31", "2027-01-11", "연도 변경과 일요일"],
    ["2024-03-01", "2024-04-11", "평일인 국회의원 선거일"],
    ["2024-01-31", "2024-02-13", "설 연휴와 대체공휴일"],
    ["2022-09-01", "2022-10-11", "한글날 대체공휴일"],
    ["2027-09-22", "2027-10-12", "일요일과 한글날 대체공휴일 연속"],
    ["2029-01-05", "2029-02-15", "주말과 설 연휴 연속"],
  ])("%s → %s (%s)", (purchase, expected) => {
    expect(invoiceDueDate(purchase)).toBe(expected);
  });
});

describe("P0-3 수취 기한 고정과 연체 시 신규 조건부 중지", async () => {
  const { planApproval } = await import("./approval");
  const { invoiceDeadlines, invoiceDueOf, limitUsage: usage } = await import("./limit");
  const setup = () => {
    const vs = generate();
    const cond = vs.filter((v) => evaluate(v, settings, vs).ship === "conditional");
    const [first, second] = cond;
    const approvals = [{ vehicleId: first.id, type: "conditional" as const, at: "2026-12-17 10:00", role: "영업", amount: 2_000_000 }];
    const normal = vs.find((v) => evaluate(v, settings, vs).ship === "approvable")!;
    return { vs, first, second, normal, approvals };
  };

  test("기한은 매입일 기준이라 시연 기준일이 달을 넘겨도 변하지 않는다", () => {
    const { first } = setup();
    expect(first.purchase.purchasedAt.startsWith("2026-12")).toBe(true);
    expect(invoiceDueOf(first)).toBe("2027-01-11");
  });

  test("기한 전에는 조건부 승인 가능, D-3 이내면 임박으로 잡힌다", () => {
    const { vs, second, approvals } = setup();
    expect(invoiceDeadlines(vs, approvals, "2027-01-07").dueSoon).toHaveLength(0);
    expect(invoiceDeadlines(vs, approvals, "2027-01-08").dueSoon[0].left).toBe(3);
    expect(invoiceDeadlines(vs, approvals, "2027-01-10").dueSoon[0].left).toBe(1);
    expect(invoiceDeadlines(vs, approvals, "2027-01-11").dueSoon[0].left).toBe(0);
    expect(invoiceDeadlines(vs, approvals, "2027-01-11").overdue).toHaveLength(0);
    expect(planApproval([second.id], vs, approvals, settings, { today: "2027-01-11" }).conditional).toHaveLength(1);
  });

  test("기한이 지나면 한도가 남아 있어도 신규 조건부는 막히고, 일반 승인은 된다", () => {
    const { vs, second, normal, approvals } = setup();
    expect(usage(vs, approvals, settings).available).toBe(13_000_000);
    const plan = planApproval([second.id, normal.id], vs, approvals, settings, { today: "2027-01-12" });
    expect(plan.overdue.map((x) => x.left)).toEqual([-1]);
    expect(plan.conditional).toHaveLength(0);
    expect(plan.normal.map((v) => v.id)).toEqual([normal.id]);
    expect(plan.excluded[0].reason).toContain("신규 조건부 승인 중지");
  });

  test("연체 건의 세금계산서가 매칭되면 그 금액만 돌아오고 제한이 풀린다", () => {
    const { vs, first, second, approvals } = setup();
    first.purchase.taxInvoice = "verified";
    expect(usage(vs, approvals, settings).available).toBe(15_000_000);
    expect(invoiceDeadlines(vs, approvals, "2027-01-12").overdue).toHaveLength(0);
    expect(planApproval([second.id], vs, approvals, settings, { today: "2027-01-12" }).excluded[0].reason).toContain("기한 경과");
    second.purchase.purchasedAt = "2027-01-01";
    expect(planApproval([second.id], vs, approvals, settings, { today: "2027-01-12" }).conditional).toHaveLength(1);
  });

  test("연체가 2건이면 1건만 매칭해서는 제한이 유지된다", () => {
    const { vs, first, second, approvals } = setup();
    const both = [...approvals, { ...approvals[0], vehicleId: second.id }];
    first.purchase.taxInvoice = "verified";
    expect(invoiceDeadlines(vs, both, "2027-01-12").overdue.map((x) => x.v.id)).toEqual([second.id]);
  });
});

describe("검증 예외 샘플 10대", async () => {
  const { exceptionSamples, resolveSample } = await import("@/data/exceptions");
  const { displayStatus } = await import("./board");
  const withSamples = () => [...generate(), ...exceptionSamples()];
  const statusOf = (vs: ReturnType<typeof generate>, id: string) => {
    const v = vs.find((x) => x.id === id)!;
    return displayStatus(v, evaluate(v, settings, vs));
  };

  test("넣어도 기본 200대의 숫자는 그대로", () => {
    const vs = withSamples();
    expect(countByStatus(vs.filter((v) => !v.sample), settings)).toEqual({ approvable: 143, conditional: 30, review: 15, pending: 2, blocked: 10 });
    expect(countByStatus(vs, settings)).toEqual({ approvable: 143, conditional: 30, review: 21, pending: 2, blocked: 14 });
  });

  test.each([
    ["V-201", "blocked", "NOT_ACCEPTED"],
    ["V-202", "salesFix", "DECL_MISMATCH"],
    ["V-203", "salesFix", "DECL_MISMATCH"],
    ["V-204", "salesFix", "DOC_MANDATORY"],
    ["V-205", "salesFix", "DOC_MANDATORY"],
    ["V-206", "salesFix", "R1"],
    ["V-207", "salesFix", "R1"],
    ["V-208", "blocked", "NOT_DEREG"],
    ["V-209", "blocked", "DUP_VIN"],
    ["V-210", "blocked", "DUP_VIN"],
  ])("%s → %s (%s), 모의 해소하면 승인 가능", (id, status, code) => {
    let vs = withSamples();
    expect(statusOf(vs, id)).toBe(status);
    const v = vs.find((x) => x.id === id)!;
    expect(evaluate(v, settings, vs).issues.map((i) => i.code)).toContain(code);
    vs = resolveSample(vs, id, "2026-12-18");
    expect(statusOf(vs, id === "V-210" ? "V-209" : id)).toBe("approvable");
  });
});

describe("05 회계 숫자 카드: 금액 → 원거래 → 처리 후 변화", async () => {
  const { vatClose } = await import("./vatClose");
  const { displayStatus, needsAccounting } = await import("./board");
  const { addHoursStamp } = await import("./format");
  const close = (vs: ReturnType<typeof generate>, approvals: Parameters<typeof vatClose>[1] = []) => vatClose(vs, approvals, settings, [], []);
  const card = (c: ReturnType<typeof close>, k: string) => c.cards.find((x) => x.key === k)!;
  const condApprovals = (vs: ReturnType<typeof generate>, n: number) =>
    vs
      .filter((v) => evaluate(v, settings, vs).ship === "conditional")
      .slice(0, n)
      .map((v) => ({ vehicleId: v.id, type: "conditional" as const, at: "", role: "영업", amount: 2_000_000 }));
  const todo = (vs: ReturnType<typeof generate>, approvals: ReturnType<typeof condApprovals>) =>
    vs.filter((v) => needsAccounting(v, displayStatus(v, evaluate(v, settings, vs), approvals.find((a) => a.vehicleId === v.id)), approvals.find((a) => a.vehicleId === v.id))).length;

  test("초기 카드 4개: 2억 2,025만(원 단위 220,254,548) / 6,000만 / 400만 / 2,106만", () => {
    const c = close(generate());
    expect(c.purchase.specialPending).toMatchObject({ count: 3, amount: 5_890_909 });
    expect(card(c, "deductible")).toMatchObject({ amount: 220_254_548, count: 161 });
    expect(card(c, "pending")).toMatchObject({ amount: 60_000_000, count: 30 });
    expect(card(c, "excluded")).toMatchObject({ amount: 4_000_000, count: 4 });
    expect(card(c, "r2")).toMatchObject({ amount: 21_060_000, count: 12 });
  });

  test("도난 차량 2대는 세금계산서가 매칭돼 있어도 공제 보류, 압류·저당 차량은 공제 대상에 남는다", () => {
    const c = close(generate());
    // V-001 1,130만 원 → 1,027,273원, V-197 1,510만 원 → 1,372,727원
    expect(c.purchase.stolenHold).toMatchObject({ count: 2, amount: 2_400_000, ids: ["V-001", "V-197"] });
    const deductibleIds = c.lines.deductible.map((l) => l.id);
    expect(deductibleIds).not.toContain("V-001");
    expect(deductibleIds).toContain("V-013");
  });

  test("카드에서 펼친 원거래의 원 단위 합계 = 카드 금액", () => {
    const c = close(generate());
    for (const x of c.cards) expect(c.lines[x.key].reduce((a, l) => a + l.amount, 0)).toBe(x.amount);
  });

  test("미수취는 거래처별로 묶이고, V-004는 미래카상사 묶음에 있다", () => {
    const c = close(generate());
    const g = c.lines.pending.find((l) => l.id === "V-004")!.group;
    expect(g).toContain("미래카상사");
    expect(c.lines.pending.filter((l) => l.group === g).map((l) => l.id)).toEqual(["V-004", "V-036", "V-134", "V-136", "V-141"]);
  });

  test("조건부 7대(V-004 포함) 승인 후 V-004 매칭: 한도 100만→300만, 미수취 30→29, 내 처리함 9→8, 공제 대상 +200만", () => {
    const vs = generate();
    const approvals = condApprovals(vs, 7);
    expect(approvals.map((a) => a.vehicleId)).toContain("V-004");
    expect(limitUsage(vs, approvals, settings).available).toBe(1_000_000);
    expect(todo(vs, approvals)).toBe(9);
    vs.find((v) => v.id === "V-004")!.purchase.taxInvoice = "verified";
    const c = close(vs, approvals);
    expect(limitUsage(vs, approvals, settings).available).toBe(3_000_000);
    expect(card(c, "pending")).toMatchObject({ amount: 58_000_000, count: 29 });
    expect(card(c, "deductible").amount).toBe(222_254_548);
    expect(todo(vs, approvals)).toBe(8);
  });

  test("영업이 V-021을 영세율로 정정하면 매출 유형 검토액 2,106만 → 1,916만, 12 → 11건", () => {
    const vs = generate();
    vs.find((v) => v.id === "V-021")!.sale.saleType = "zeroRateExport";
    expect(card(close(vs), "r2")).toMatchObject({ amount: 19_160_000, count: 11 });
  });

  test("V-156 명의 반려: 회계 처리함에서 빠지고 영업 처리 필요로 간다", () => {
    const vs = generate();
    const v = vs.find((x) => x.id === "V-156")!;
    expect(todo(vs, [])).toBe(2);
    v.purchase.ownerReview!.rejectedReason = "위임장 서명 누락";
    expect(todo(vs, [])).toBe(1);
    expect(displayStatus(v, evaluate(v, settings, vs))).toBe("salesFix");
  });

  test("회계 응답 기한 = 요청 시각 + 설정 시간 (기준일과 무관, 날짜를 넘기면 다음 날)", () => {
    expect(addHoursStamp("2026-12-17 09:30", 8)).toBe("2026-12-17 17:30");
    expect(addHoursStamp("2026-12-17 20:00", 8)).toBe("2026-12-18 04:00");
  });
});

describe("P0-2 새 차량 한 대: 매입 등록 → 인보이스 → 수출신고", async () => {
  const { EXAMPLE_VINS, mockLookup, mockDeclaration, mockDocumentCheck } = await import("@/data/mockIntake");
  const { RATE } = await import("@/data/generate");
  const intake = await import("./intake");
  const { planApproval } = await import("./approval");
  const { closeBuckets } = await import("./vatClose");
  const { displayStatus } = await import("./board");

  const form = (over: Partial<import("./intake").PurchaseForm> = {}): import("./intake").PurchaseForm => ({
    vin: EXAMPLE_VINS.normal,
    model: "현대 쏘나타",
    year: 2020,
    counterpartyType: "dealer",
    counterpartyName: "한빛모터스",
    paymentMethod: "transfer",
    amount: 22_000_000,
    purchasedAt: "2026-12-17",
    taxInvoice: "pending",
    docs: ["매매계약서", "자동차등록증"],
    ...over,
  });
  const register = (vs: import("./types").Vehicle[], f = form()) => {
    const lookup = mockLookup(f.vin, "2026-12-17 10:00");
    const v = intake.vehicleFromPurchase(f, intake.nextVehicleId(vs), lookup, "2026-12-17 10:00");
    mockDocumentCheck(v);
    vs.push(v);
    return v;
  };
  const draft = (v: import("./types").Vehicle, over: Partial<import("./intake").InvoiceDraft> = {}) => ({
    buyer: "Amman Motors",
    buyerCountry: "요르단",
    invoiceVin: v.vin,
    amountUsd: 16_550,
    saleType: "zeroRateExport" as const,
    ...over,
  });

  test("예시 VIN: 정상·도난·조회 실패, 직접 입력한 VIN도 같은 검사", () => {
    expect(mockLookup(EXAMPLE_VINS.normal, "t").result).toBe("clear");
    expect(intake.canConfirmPurchase(mockLookup(EXAMPLE_VINS.stolen, "t").result).ok).toBe(false);
    expect(intake.canConfirmPurchase(mockLookup(EXAMPLE_VINS.timeout, "t").result).ok).toBe(false);
    expect(intake.canConfirmPurchase(mockLookup(EXAMPLE_VINS.timeout, "t", true).result).ok).toBe(true);
    const vs = generate();
    expect(intake.vinProblem("KMH123", vs)).toMatch("17자리");
    expect(intake.vinProblem(vs[1].vin, vs)).toMatch("V-002");
    expect(intake.vinProblem(EXAMPLE_VINS.normal, vs)).toBeNull();
  });

  test("현금 결제만으로 오류를 띄우지 않는다: 매입처·세금계산서·공제 방식 조합으로 판단", () => {
    expect(intake.purchaseNotes(form({ paymentMethod: "cash" }))[0].tone).toBe("ok");
    expect(intake.purchaseNotes(form({ taxInvoice: "missing" }))[0].tone).toBe("warn");
    expect(intake.purchaseNotes(form({ counterpartyType: "individual", counterpartyName: "김민수" }))[0].tone).toBe("ok");
  });

  test("매입 확정 직후: 인보이스 작성 대기 → 영업 처리 필요, 승인·매출 집계 제외, 매입세액은 집계", () => {
    const vs = generate();
    const v = register(vs);
    expect(v.id).toBe("V-301");
    const e = evaluate(v, settings, vs);
    expect(e.issues.map((i) => i.code)).toEqual(["INVOICE_DRAFT", "INVOICE_PENDING"]);
    expect(displayStatus(v, e)).toBe("salesFix");
    expect(planApproval([v.id], vs, [], settings).excluded[0].reason).toBe("인보이스 작성 대기");
    const b = closeBuckets(vs, [], settings);
    expect(b.sales.beforeInvoice.count).toBe(1);
    expect(b.sales.zeroRate.count + b.sales.zeroRateUnsure.count).toBe(178 + 12);
    expect(b.pending).toMatchObject({ count: 31, amount: 62_000_000 });
    // 기존 200대의 숫자는 그대로
    expect(countByStatus(vs.slice(0, 200), settings)).toEqual({ approvable: 143, conditional: 30, review: 15, pending: 2, blocked: 10 });
  });

  test("인보이스: 다른 VIN·국내 과세는 필드 옆 오류로 확정을 막고, 수정 버튼으로 풀린다", () => {
    const vs = generate();
    const v = register(vs);
    const bad = draft(v, { invoiceVin: vs[2].vin, saleType: "domesticTaxable" });
    const ps = intake.invoiceProblems(v, bad);
    expect(ps.filter((p) => p.kind === "conflict").map((p) => p.field)).toEqual(["invoiceVin", "saleType"]);
    const fixed = ps.reduce((d, p) => ({ ...d, ...p.fix }), bad);
    expect(intake.invoiceProblems(v, fixed)).toEqual([]);
    expect(intake.invoiceProblems(v, draft(v, { buyer: "", amountUsd: 0 })).every((p) => p.kind === "required")).toBe(true);
  });

  test("매입가와 판매가의 차이는 오류가 아니라 마진", () => {
    const vs = generate();
    const v = register(vs);
    expect(intake.marginOf(v, 16_550, RATE)).toEqual({ krw: 23_997_500, margin: 1_997_500 });
  });

  test("인보이스 확정 → 수출신고 대기 → 모의 신고 결과 → 조건부 후보 (매매상사 월합계 대기)", () => {
    const vs = generate();
    const v = register(vs);
    Object.assign(v.sale, draft(v), { amountKrw: Math.round(16_550 * RATE) });
    v.stage = "declarationWait";
    expect(evaluate(v, settings, vs).issues[0].code).toBe("DECL_WAIT");
    expect(closeBuckets(vs, [], settings).sales.beforeInvoice.count).toBe(1);
    Object.assign(v, mockDeclaration(v, "2026-12-18"), { stage: undefined });
    expect(evaluate(v, settings, vs).ship).toBe("conditional");
    expect(closeBuckets(vs, [], settings).sales.zeroRate.count).toBe(179);
  });

  test("개인 매입의 필수 서류는 첨부 후 확인까지 필요하고 제작일 미상은 특례만 보류", () => {
    const vs = generate();
    const v = register(vs, form({ counterpartyType: "individual", counterpartyName: "김민수", docs: ["매매계약서", "자동차등록증"] }));
    Object.assign(v.sale, draft(v));
    Object.assign(v, mockDeclaration(v, "2026-12-18"), { stage: undefined });
    const e = evaluate(v, settings, vs);
    expect(e.issues.map((i) => i.code)).toEqual(["DOC_MANDATORY"]);
    v.purchase.documents.forEach((d) => (d.status = "uploaded"));
    expect(evaluate(v, settings, vs).ship).toBe("review");
    expect(planApproval([v.id], vs, [], settings).excluded[0].reason).toBe("매입 서류 확인 대기");
    v.purchase.documents.forEach((d) => (d.status = "verified"));
    expect(evaluate(v, settings, vs).ship).toBe("approvable");
    expect(closeBuckets(vs, [], settings).specialPending.ids).toContain(v.id);
    v.manufacturedAt = "2020-02-10";
    expect(closeBuckets(vs, [], settings).special.ids).toContain(v.id);
    v.manufacturedAt = "2026-02-10";
    expect(closeBuckets(vs, [], settings).nonDeductible.map((n) => n.id)).toContain(v.id);
    expect(evaluate(v, settings, vs).ship).toBe("approvable");
  });
});

describe("선적 완료 단계: B/L 선적일 = 공급시기", async () => {
  const { mockBlList } = await import("@/data/mockShipment");
  const { closeBuckets, vatClose } = await import("./vatClose");
  const { loadDeadlines, shipPhase, taxPeriodOf } = await import("./shipment");
  const { displayStatus } = await import("./board");

  // 승인 가능 143대를 일반 승인하고 B/L 목록(모의)을 붙인 상태
  const shippedState = () => {
    const vs = generate();
    const approvals = vs
      .filter((v) => evaluate(v, settings, vs).ship === "approvable")
      .map((v) => ({ vehicleId: v.id, type: "normal" as const, at: "2026-12-17 10:00", role: "영업", amount: 0 }));
    const { rows, notListed } = mockBlList(vs, approvals, "2026-12-17");
    const byId = new Map(rows.map((r) => [r.vehicleId, r]));
    vs.forEach((v) => {
      const r = byId.get(v.id);
      if (r) v.shipment = { blNo: r.blNo, shippedAt: r.shippedAt };
    });
    return { vs, approvals, rows, notListed };
  };

  test("승인만으로는 실적이 아니다: 143대 승인 → 매출은 '승인·미선적'(신고 기간 미정)", () => {
    const vs = generate();
    const approvals = vs
      .filter((v) => evaluate(v, settings, vs).ship === "approvable")
      .map((v) => ({ vehicleId: v.id, type: "normal" as const, at: "", role: "영업", amount: 0 }));
    const s = closeBuckets(vs, approvals, settings).sales;
    expect(s.approvedUnshipped.count).toBe(143);
    expect(s.shipped.count).toBe(0);
    expect(s.zeroRate.count).toBe(35);
  });

  test("B/L 목록: 109대 연결(선적일 빈칸 2대), 페루 34대는 다음 배편", () => {
    const { rows, notListed } = shippedState();
    expect(rows).toHaveLength(109);
    expect(rows.filter((r) => !r.shippedAt).map((r) => r.vehicleId)).toEqual(["V-002", "V-005"]);
    expect(notListed).toHaveLength(34);
    expect(notListed.every((v) => v.sale.buyer === "Lima Cars SAC")).toBe(true);
  });

  test("매출: 이번 기간 실적 107대 / 선적일 미입력 2대 / 승인·미선적 34대 / 선적 전 예상 35대", () => {
    const { vs, approvals } = shippedState();
    const s = closeBuckets(vs, approvals, settings).sales;
    expect(s.shipped).toMatchObject({ count: 107, amount: 1_806_700_000 });
    expect(s.shippedNoDate.count).toBe(2);
    expect(s.approvedUnshipped.count).toBe(34);
    expect(s.zeroRate.count).toBe(35);
    const c = vatClose(vs, approvals, settings, [], [], "2026-12-17");
    expect(c.todos.find((t) => t.key === "shipDate")!.ids).toEqual(["V-002", "V-005"]);
  });

  test("표시 상태는 🚢 선적 완료, 선적일이 다음 기간이면 이번 신고에서 빠진다", () => {
    const { vs, approvals } = shippedState();
    const v = vs.find((x) => x.shipment?.shippedAt)!;
    expect(displayStatus(v, evaluate(v, settings, vs), approvals.find((a) => a.vehicleId === v.id))).toBe("shipped");
    expect(taxPeriodOf("2026-12-31")).toBe("2026년 2기");
    expect(taxPeriodOf("2027-01-02")).toBe("2027년 1기");
    vs.find((x) => x.id === "V-002")!.shipment!.shippedAt = "2027-01-02";
    expect(closeBuckets(vs, approvals, settings).sales.shippedNext.count).toBe(1);
  });

  test("적재 기한 = 수리일 + 30일: 12/28에 D-7 이내 4대, 1/12에는 미선적 34대 모두 경과", () => {
    const { vs, approvals } = shippedState();
    expect(loadDeadlines(vs, approvals, "2026-12-17")).toMatchObject({ overdue: [], dueSoon: [] });
    expect(loadDeadlines(vs, approvals, "2026-12-28").dueSoon.map((x) => x.due)).toEqual(Array(4).fill("2027-01-04"));
    expect(loadDeadlines(vs, approvals, "2027-01-12").overdue).toHaveLength(34);
    const lima = vs.find((x) => x.sale.buyer === "Lima Cars SAC" && approvals.some((a) => a.vehicleId === x.id))!;
    expect(shipPhase(lima, true, "2026-12-17").kind).toBe("awaitingLoad");
    const c = vatClose(vs, approvals, settings, [], [], "2026-12-28");
    expect(c.todos.find((t) => t.key === "loadDue")!.ids).toHaveLength(4);
  });
});

describe("표에서 찾고 거르기: 검색·기간·다음 기한", async () => {
  const t = await import("./tableTools");

  test("검색: 차량 ID·VIN 끝자리·차종·매입처·바이어, 대소문자·공백 무시", () => {
    const vs = generate();
    const v = vs.find((x) => x.id === "V-004")!;
    for (const q of ["v-004", "Y5XS7RY5", "현대쏘나타", "미래카상사", "amman motors", ""]) expect(t.matchesQuery(v, q)).toBe(true);
    expect(t.matchesQuery(v, "Lima")).toBe(false);
    expect(vs.filter((x) => t.matchesQuery(x, "미래카상사")).length).toBeGreaterThan(0);
  });

  test("기간: 기준 날짜가 없으면(승인·선적 전) 기간을 걸 때 빠진다", () => {
    const v = generate()[1];
    expect(t.inRange(t.dateOf(v, undefined, "purchasedAt"), "2026-12-01", "2026-12-31")).toBe(true);
    expect(t.inRange(t.dateOf(v, undefined, "approvedAt"), "2026-12-01", "2026-12-31")).toBe(false);
    expect(t.inRange(t.dateOf(v, undefined, "shippedAt"), "", "")).toBe(true);
    expect(t.presetRange("month", "2026-12-17")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(t.presetRange("period", "2026-12-17")).toEqual({ from: "2026-07-01", to: "2026-12-31" });
    expect(t.presetRange("month", "2027-02-03")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });

  test("다음 기한: 회계 응답 < 적재 < 세금계산서 중 가장 가까운 것", () => {
    const vs = generate();
    const owner = vs.find((x) => x.id === "V-156")!;
    expect(t.nextDeadline(owner, undefined, settings)).toEqual({ date: "2026-12-17", label: "회계 응답" });
    const c = vs.find((x) => x.id === "V-004")!;
    const appr = { vehicleId: c.id, type: "conditional" as const, at: "2026-12-17 10:00", role: "영업", amount: 2_000_000 };
    expect(t.nextDeadline(c, appr, settings)!.label).toBe("적재");
    c.shipment = { blNo: "X", shippedAt: "2026-12-17" };
    expect(t.nextDeadline(c, appr, settings)).toEqual({ date: "2027-01-11", label: "세금계산서" });
    expect(t.nextDeadline(vs[2], undefined, settings)).toBeUndefined();
  });

  describe("filterAndSort: 상태 칩·찾기 도구·정렬", () => {
    // 상태·처리함·반려·우선 확인일만 바꿔 끼운 작은 행 목록으로 확인한다.
    const vs = generate();
    const row = (id: string, extra: Partial<import("./tableTools").TableRow> = {}) => ({
      v: vs.find((x) => x.id === id)!, status: "approvable" as const, needsAccounting: false, focus: {}, ...extra,
    });
    const rows = [
      row("V-002", { v: { ...vs.find((x) => x.id === "V-002")!, registeredAt: "2026-12-17 09:00" } }),
      row("V-003", { status: "conditional", needsAccounting: true, focus: { date: "2026-12-20", amount: 100 } }),
      row("V-004", { status: "conditional", rejected: {}, focus: { date: "2026-12-20", amount: 300 } }),
      row("V-005", { needsAccounting: true, focus: { date: "2026-12-18" } }),
      row("V-006", { v: { ...vs.find((x) => x.id === "V-006")!, registeredAt: "2026-12-17 10:00" } }),
    ];
    const view: import("./tableTools").TableView = { filter: "all", query: "", buyer: "", basis: "purchasedAt", from: "", to: "", sort: null, accountingView: false };
    const ctx = {
      closeSets: { invoiceOpen: new Set(["V-003"]), zeroUnsure: new Set<string>() },
      deadlineOf: (id: string) => ({ "V-002": "2026-12-25", "V-005": "2026-12-19" } as Record<string, string>)[id],
    };
    const ids = (v: Partial<import("./tableTools").TableView>) => t.filterAndSort(rows, { ...view, ...v }, ctx).map((r) => r.v.id);

    test("상태 칩: 처리함·반려·부가세 마감 집합·선적 상태로 거른다", () => {
      expect(ids({ filter: "accounting" }).sort()).toEqual(["V-003", "V-005"]);
      expect(ids({ filter: "rejected" })).toEqual(["V-004"]);
      expect(ids({ filter: "invoiceOpen" })).toEqual(["V-003"]);
      expect(ids({ filter: "conditional" }).sort()).toEqual(["V-003", "V-004"]);
      expect(ids({ filter: "samples" })).toEqual([]);
    });

    test("찾기 도구는 상태 칩과 함께 걸린다", () => {
      expect(ids({ filter: "conditional", query: "V-004" })).toEqual(["V-004"]);
      expect(ids({ filter: "accounting", query: "V-004" })).toEqual([]);
      const buyer = vs.find((x) => x.id === "V-003")!.sale.buyer;
      expect(ids({ buyer }).every((id) => vs.find((x) => x.id === id)!.sale.buyer === buyer)).toBe(true);
      expect(ids({ basis: "approvedAt", from: "2026-12-01" })).toEqual([]); // 승인 전 차량은 승인일 기간에서 빠진다
    });

    test("기본 순서: 영업은 반려 → 신규 등록(최근 순) → 원래 순서, 회계는 확인일 빠른 순 → 같으면 세액 큰 순", () => {
      expect(ids({})).toEqual(["V-004", "V-006", "V-002", "V-003", "V-005"]);
      expect(ids({ accountingView: true })).toEqual(["V-005", "V-004", "V-003", "V-002", "V-006"]);
    });

    test("열 정렬: 매입가, 기한(영업은 다음 기한, 회계는 우선 확인일). 날짜 없는 차량은 뒤로", () => {
      const amount = [...rows].sort((a, b) => a.v.purchase.amount - b.v.purchase.amount).map((r) => r.v.id);
      expect(ids({ sort: { key: "amount", dir: 1 } })).toEqual(amount);
      expect(ids({ sort: { key: "amount", dir: -1 } })).toEqual([...amount].reverse());
      expect(ids({ sort: { key: "deadline", dir: 1 } }).slice(0, 2)).toEqual(["V-005", "V-002"]);
      expect(ids({ sort: { key: "deadline", dir: 1 }, accountingView: true }).slice(0, 3)).toEqual(["V-005", "V-003", "V-004"]);
    });
  });
});

test("마감 집계는 이미 판정한 결과를 넘겨받아도 직접 판정할 때와 같다", async () => {
  const { closeBuckets } = await import("./vatClose");
  const vs = generate();
  const approvals = [{ vehicleId: "V-004", type: "conditional" as const, at: "2026-12-17 10:00", role: "영업", amount: 2_000_000 }];
  const evaluations = new Map(vs.map((v) => [v.id, evaluate(v, settings, vs)]));
  expect(closeBuckets(vs, approvals, settings, evaluations)).toEqual(closeBuckets(vs, approvals, settings));
});
