import { activeOwnerReview, COUNTERPARTY_LABEL, PRIOR_PENDING_VAT } from "./checklist";
import { CURRENT_TAX_PERIOD, LOAD_ALERT_DAYS, loadDeadlines, taxPeriodOf } from "./shipment";
import { invoiceDueOf } from "./limit";
import { awaitingInvoiceReview, evaluate, inputVat, specialPendingReasons, unverifiedDocsOf, zeroRateEvidence } from "./rules";
import type { Approval, ControlSettings, Evaluation, SettingsChange, TimelineEvent, Vehicle } from "./types";

// 부가세 마감: 회계 팀장의 네 가지 질문 중 2~4번에 답한다.
//   2. 부가세가 새지 않나?        → 매입세액: 공제 대상 / 증빙 미매칭 / 공제 제외
//   3. 매입·매출 짝이 맞나?       → 영세율 매출: 수출신고 근거 확인 / 근거 미확정
//   4. 감사 때 설명할 수 있나?    → 예외 처리 내역 (누가·언제·무슨 근거로)
// (1번 "나가면 안 되는 차가 나가지 않았나"는 선적 차단 규칙이 이미 답한다.)
// 화면 상태와 마찬가지로 저장하지 않고 매번 계산한다.

export const PERIOD = { label: "2026년 2기 확정신고 (7~12월)", filingDue: "2027-01-25" };

// 감사에서 설명해야 하는 처리 = 사람이 규칙의 결과를 바꾸거나 예외를 허용한 기록
const EXCEPTION_ACTIONS = [
  "조건부 승인",
  "발행 불가 요청",
  "발행 불가 확인",
  "발행 불가 반려",
  "발행 예정 정정",
  "제작일 확인",
  "보완 확인",
  "서류 교체 요청",
  "서류 교체",
  "선적일 입력",
  "세금계산서 매칭",
  "정정본 조회",
  "매출 유형 수정",
  "국내 판매로 정정",
  "국내 매출 확인",
  "국내 판매 정정 반려",
  "명의 확인",
  "명의 확인 반려",
] as const;

interface Bucket {
  count: number;
  amount: number;
  ids: string[];
}
const bucket = (): Bucket => ({ count: 0, amount: 0, ids: [] });
const add = (b: Bucket, id: string, amount: number) => {
  b.count++;
  b.amount += amount;
  b.ids.push(id);
};

export interface NonDeductible {
  id: string;
  reason: string;
  amount: number;
}

export interface CloseTodo {
  key: string;
  label: string;
  hint: string;
  ids: string[];
}

export interface ExceptionRow {
  at: string;
  role: string;
  vehicleId: string;
  action: string;
  detail: string;
}

// 카드에서 펼치는 원거래 한 줄. 카드 금액과 같은 차량·같은 금액으로 만든다 (단일 계산 기준).
export interface CardLine {
  id: string;
  group: string; // 거래처 또는 사유로 묶는 이름
  amount: number;
  note: string;
}
export type CardKey = "deductible" | "pending" | "excluded" | "r2";

// 금액 집계. 차량 작업 화면의 회계 필터와 부가세 마감이 같은 차량 집합을 쓰도록 이 함수 하나로 계산한다.
// 이미 판정한 결과(evaluations)를 넘기면 다시 판정하지 않고 그대로 쓴다. 같은 입력이면 결과는 같다.
export function closeBuckets(vehicles: Vehicle[], approvals: Approval[], settings: ControlSettings,
  evaluations?: ReadonlyMap<string, Evaluation>) {
  const approvalOf = new Map(approvals.map((a) => [a.vehicleId, a]));
  const byId = new Map(vehicles.map((v) => [v.id, v]));

  // 매출 (질문 3)
  const zeroRate = bucket(); // 영세율, 수출신고가 뒷받침함, 아직 승인 전 (선적 전 예상)
  const approvedUnshipped = bucket(); // 승인됐지만 아직 B/L이 없음 → 신고 기간 미정 (적재 기한을 센다)
  const shipped = bucket(); // B/L 선적일이 이번 신고 기간 → 이번 기간 영세율 실적
  const shippedNext = bucket(); // 선적일이 다음 신고 기간 → 이번 신고에서 제외
  const shippedNoDate = bucket(); // B/L은 있는데 선적일이 없음 → 신고 기간을 정할 수 없음
  const zeroRateUnsure = bucket(); // 매출 유형 충돌·신고 불일치·국내 정정 확인 대기
  const domestic = bucket(); // 국내 매출 확정 → 매출세액(10%) 발생
  const notShippable = bucket(); // 압류·도난 등으로 선적 불가 → 이번 영세율 매출에서 제외
  const beforeInvoice = bucket(); // 새로 매입한 차량: 인보이스·수출신고 전 → 매출 집계에서 제외 (매입세액은 집계)

  // 매입세액 (질문 2)
  const deductible = bucket(); // 일반 공제: 세금계산서 매칭 완료
  const special = bucket(); // 중고차 특례(의제매입) 공제
  const specialPending = bucket();
  const reviewPending = bucket();
  const stolenHold = bucket(); // 도난 차량: 매입 취소 예정이라 증빙이 있어도 공제 보류
  const pending = bucket(); // 세금계산서 발행 대기
  const pendingShipped = bucket(); // 그중 조건부로 이미 나간 차량
  const nonDeductible: NonDeductible[] = []; // 공제 제외 (현재 증빙 기준)
  const r2 = bucket(); // 아직 열려 있는 매출 유형 충돌의 관련 매출세액
  const lines: Record<CardKey, CardLine[]> = { deductible: [], pending: [], excluded: [], r2: [] };
  const vendor = (v: Vehicle) =>
    v.purchase.counterpartyType === "individual" ? "개인 매입 (중고차 특례)" : `${v.purchase.counterpartyName} (${COUNTERPARTY_LABEL[v.purchase.counterpartyType]})`;

  for (const v of vehicles) {
    const e = evaluations?.get(v.id) ?? evaluate(v, settings, vehicles);
    const p = v.purchase;

    if (v.stage || (v.sale.domesticClaim?.exportDraft && !v.sale.domesticClaim.confirmedAt)) {
      add(beforeInvoice, v.id, v.sale.amountKrw);
    }
    else if (v.sale.domesticClaim?.confirmedAt) add(domestic, v.id, Math.round(v.sale.amountKrw / 10));
    else if (e.ship === "blocked") add(notShippable, v.id, v.sale.amountKrw);
    else if (v.sale.saleType === "zeroRateExport" && zeroRateEvidence(v).every((c) => c.ok)) {
      // 공급시기는 선적일. 선적일이 붙어야 어느 신고 기간의 실적인지 정해진다.
      if (v.shipment?.shippedAt) add(taxPeriodOf(v.shipment.shippedAt) === CURRENT_TAX_PERIOD ? shipped : shippedNext, v.id, v.sale.amountKrw);
      else if (v.shipment) add(shippedNoDate, v.id, v.sale.amountKrw);
      else if (approvalOf.has(v.id)) add(approvedUnshipped, v.id, v.sale.amountKrw);
      else add(zeroRate, v.id, v.sale.amountKrw);
    }
    else add(zeroRateUnsure, v.id, v.sale.amountKrw);

    const vat = inputVat(p.amount);
    const r5 = e.issues.find((i) => i.code === "R5");
    // 도난 차량은 매입을 취소하게 되므로(계약 해제 → 수정세금계산서) 세금계산서가 매칭돼 있어도 공제에 넣지 않는다.
    // 압류·저당은 매입 거래 자체는 유효해 공제는 그대로 두고 선적·지급만 막는다.
    if (v.lookup.result === "stolen") add(stolenHold, v.id, vat);
    else if (p.deductionMethod === "usedCarSpecial") {
      if (specialPendingReasons(v).length) add(specialPending, v.id, vat);
      else if (r5) nonDeductible.push({ id: v.id, reason: "중고차 특례 제외 (제작 1년 미만 수출)", amount: r5.amount ?? 0 });
      else {
        add(special, v.id, vat);
        lines.deductible.push({ id: v.id, group: vendor(v), amount: vat, note: `특례 · ${p.counterpartyName} · ${p.amount.toLocaleString("ko-KR")}원 × 10/110` });
      }
    } else if (p.taxInvoice === "verified") {
      add(deductible, v.id, vat);
      lines.deductible.push({ id: v.id, group: vendor(v), amount: vat, note: `일반 · 세금계산서 매칭 · ${p.amount.toLocaleString("ko-KR")}원 × 10/110` });
    } else if (p.taxInvoice === "pending") {
      add(pending, v.id, vat);
      const shipped = approvalOf.get(v.id)?.type === "conditional";
      if (shipped) add(pendingShipped, v.id, vat);
      lines.pending.push({ id: v.id, group: vendor(v), amount: vat, note: `${p.receivedInvoice ? "수취 자료 대조" : "수취 기한 " + invoiceDueOf(v)} · ${shipped ? "조건부 승인 (한도 차감 중)" : v.sale.domesticClaim ? "국내 판매" : "선적 전"}` });
    } else if (p.taxInvoice === "missing") {
      if (!p.invoiceReview?.confirmedAt) add(reviewPending, v.id, vat);
      else nonDeductible.push({ id: v.id, reason: `세금계산서 없음 (${p.paymentMethod === "cash" ? "현금" : "계좌이체"} · 회계 확인)`, amount: vat });
    }

    const r2Issue = e.issues.find((i) => i.code === "R2");
    if (r2Issue) {
      add(r2, v.id, r2Issue.amount ?? 0);
      const ok = zeroRateEvidence(v).every((c) => c.ok);
      lines.r2.push({
        id: v.id,
        group: ok ? "수출신고 근거 있음 → 영업이 영세율로 수정 가능" : "수출신고 근거 불일치 → 신고 정정 또는 국내 판매 정정",
        amount: r2Issue.amount ?? 0,
        note: `${v.sale.buyer} · 매출 ${v.sale.amountKrw.toLocaleString("ko-KR")}원 × 10% · 담당 영업`,
      });
    }
  }
  for (const n of nonDeductible) lines.excluded.push({ id: n.id, group: n.reason, amount: n.amount, note: byId.get(n.id)?.purchase.counterpartyName ?? "" });

  return {
    sales: { shipped, shippedNext, shippedNoDate, approvedUnshipped, zeroRate, zeroRateUnsure, domestic, notShippable, beforeInvoice },
    deductible, special, specialPending, reviewPending, stolenHold, pending, pendingShipped, nonDeductible, r2, lines };
}

export function vatClose(
  vehicles: Vehicle[],
  approvals: Approval[],
  settings: ControlSettings,
  timeline: TimelineEvent[],
  settingsLog: SettingsChange[],
  today?: string, // 적재 기한 임박·경과를 남은 일에 넣을 때 쓴다
) {
  const b = closeBuckets(vehicles, approvals, settings);
  const { deductible, special, pending, pendingShipped, nonDeductible, r2 } = b;
  const { zeroRateUnsure } = b.sales;
  const nonDeductibleTotal = nonDeductible.reduce((a, n) => a + n.amount, 0);

  // 상단 카드 4개. 서로 겹칠 수 있어(한 차량이 공제 제외이면서 매출 유형 충돌) 합계를 내지 않는다.
  const cards: { key: CardKey; label: string; amount: number; count: number; basis: string }[] = [
    {
      key: "deductible",
      label: "공제 대상 매입세액",
      amount: deductible.amount + special.amount,
      count: deductible.count + special.count,
      basis: `일반 ${deductible.amount.toLocaleString("ko-KR")}원 + 특례 ${special.amount.toLocaleString("ko-KR")}원`,
    },
    { key: "pending", label: "증빙 미매칭 매입세액", amount: pending.amount, count: pending.count, basis: "수취 대기 및 대조 미완료" },
    { key: "excluded", label: "공제 제외액", amount: nonDeductibleTotal, count: nonDeductible.length, basis: "현재 증빙 기준 (확정 손실 아님)" },
    { key: "r2", label: "매출 유형 검토액", amount: r2.amount, count: r2.count, basis: "열려 있는 매출 유형 충돌의 매출세액" },
  ];


  // 마감 전에 끝내야 하는 일. 모두 0이 되면 신고서를 만들 수 있다.
  const waitingOnAccounting = vehicles
    .filter((v) => {
      return awaitingInvoiceReview(v) || unverifiedDocsOf(v).length > 0 || activeOwnerReview(v) || (v.sale.domesticClaim && !v.sale.domesticClaim.confirmedAt);
    })
    .map((v) => v.id);
  const todos: CloseTodo[] = [
    {
      key: "invoice",
      label: "매입 세금계산서 미매칭",
      hint: `월합계 발행 기한까지 홈택스 매칭. 기한을 넘긴 차량은 조건부 승인을 보류합니다.${pendingShipped.count ? ` (조건부 승인 ${pendingShipped.count}대 포함)` : ""}`,
      ids: pending.ids,
    },
    {
      key: "zeroRate",
      label: "영세율 근거 미확정",
      hint: "매출 유형 충돌·수출신고 불일치·국내 정정 확인 대기. 영세율인지 국내 매출인지 정해져야 신고할 수 있습니다.",
      ids: zeroRateUnsure.ids,
    },
    {
      key: "shipDate",
      label: "선적일 미입력",
      hint: "B/L은 붙었는데 본선 적재일이 없습니다. 공급시기를 몰라 어느 신고 기간에 넣을지 정할 수 없습니다.",
      ids: b.sales.shippedNoDate.ids,
    },
    {
      key: "loadDue",
      label: `적재 기한 임박·경과 (D-${LOAD_ALERT_DAYS} 이내)`,
      hint: "승인됐지만 아직 실리지 않았습니다. 수출신고 수리 후 30일 안에 싣지 않으면 신고 효력과 영세율 근거를 다시 확인해야 합니다.",
      ids: today ? [...loadDeadlines(vehicles, approvals, today).overdue, ...loadDeadlines(vehicles, approvals, today).dueSoon].map((x) => x.v.id) : [],
    },
    {
      key: "accounting",
      label: "회계 확인 대기",
      hint: "명의·매입 서류·발행 불가 사유·국내 판매 정정을 확인합니다.",
      ids: waitingOnAccounting,
    },
  ];

  // 같은 명의 검토 건을 마감 할 일로 두 번 세지 않는다.
  const waiting = new Set(waitingOnAccounting);
  const undecided = [...b.specialPending.ids, ...b.reviewPending.ids].filter((id) => !waiting.has(id));
  if (undecided.length) todos.push({
    key: "undecided", label: "매입세액 판정 대기",
    hint: "차량에서 특례 증빙과 반려 사유를 확인하세요. 위 회계 확인 대기 건은 제외했습니다.",
    ids: undecided,
  });

  const exceptions: ExceptionRow[] = [
    ...timeline
      .filter((t) => (EXCEPTION_ACTIONS as readonly string[]).includes(t.action))
      .map((t) => ({ at: t.at, role: t.role, vehicleId: t.vehicleId ?? "", action: t.action, detail: t.detail ?? "" })),
    ...settingsLog.map((c) => ({ at: c.at, role: c.role, vehicleId: "", action: "통제 설정 변경", detail: `${c.field}: ${c.before} → ${c.after}` })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return {
    sales: b.sales,
    purchase: { deductible, special, specialPending: b.specialPending, reviewPending: b.reviewPending, stolenHold: b.stolenHold, pending, pendingShipped, priorPending: PRIOR_PENDING_VAT, nonDeductible, nonDeductibleTotal },
    cards,
    lines: b.lines,
    todos,
    remaining: todos.reduce((a, t) => a + t.ids.length, 0),
    exceptions,
  };
}

// 감사용 내역 (엑셀에서 한글이 깨지지 않도록 BOM을 붙인 CSV)
export function exceptionsCsv(rows: ExceptionRow[]): string {
  const esc = (s: string) => `"${s.replaceAll('"', '""')}"`;
  const lines = [["시각", "처리자", "차량", "처리", "근거·사유"], ...rows.map((r) => [r.at, r.role, r.vehicleId, r.action, r.detail])];
  return "﻿" + lines.map((l) => l.map(esc).join(",")).join("\n");
}
