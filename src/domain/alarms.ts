import { activeOwnerReview } from "./checklist";
import { addDays, addHoursStamp, daysBetween, won } from "./format";
import { invoiceDueOf, limitUsage } from "./limit";
import type { Role } from "./permissions";
import { inputVat } from "./rules";
import { loadDeadlineOf } from "./shipment";
import type { Approval, ControlSettings, SettingsChange, TimelineEvent, Vehicle } from "./types";
import { PERIOD, vatClose } from "./vatClose";

// 알람 센터. 기획안 원칙 3("사실만 저장하고 상태는 매번 계산한다")을 알람에도 적용한다.
// 알람을 따로 쌓지 않고, 조회 결과·승인일·기한·매칭 시각 같은 사실과 기준일(today)로 매번 계산한다.
// 그래서 누가 알람을 빠뜨리거나 지울 수 없고, 조건이 풀려야만 '해소됨'으로 넘어간다.
// 단계 이력(언제 누구에게 갔는지)도 기한에서 거꾸로 계산한다. 새로 저장하는 사실은 '확인함' 기록뿐이다.

export type AlarmRisk = "stolenGoods" | "vat" | "response";
export type AlarmLevel = "info" | "warn" | "critical";
export type AlarmKind = "stolen" | "rights" | "invoiceDue" | "loadDue" | "limitLow" | "filingDue" | "reviewResponse";

export const RISK_LABEL: Record<AlarmRisk, string> = { stolenGoods: "장물", vat: "부가세", response: "업무 응답" };
export const LEVEL_LABEL: Record<AlarmLevel, string> = { info: "안내", warn: "임박", critical: "경과·차단" };

export interface AlarmStep {
  date: string; // YYYY-MM-DD
  label: string;
  to: Role[]; // 이 단계에서 알림을 받는 역할
}

export interface Alarm {
  id: string; // 종류와 대상으로 고정 (예: invoiceDue:V-007)
  key: string; // 확인 기록 단위 = id@단계. 단계가 올라가면 새로 확인해야 한다.
  kind: AlarmKind;
  risk: AlarmRisk;
  level: AlarmLevel;
  title: string;
  to: Role[]; // 지금 단계의 받는 사람
  action?: string; // 시스템이 이미 한 조치
  amount?: number; // 걸린 금액 (원)
  vehicleId?: string;
  steps: AlarmStep[]; // 지금까지 지난 단계 (날짜순). 비어 있으면 '지금 상태' 알람
  next?: AlarmStep; // 다음 단계 예고
  resolvedAt?: string; // 있으면 해소된 알람
  resolution?: string;
}

export interface AlarmInput {
  vehicles: Vehicle[];
  approvals: Approval[];
  settings: ControlSettings;
  timeline: TimelineEvent[];
  settingsLog: SettingsChange[];
  today: string;
}

export const LIMIT_ALERT_RATIO = 0.2; // 조건부 한도 잔여가 20% 이하이면 알린다

interface Stage extends AlarmStep {
  level: AlarmLevel;
}

// 단계 목록 중 기준일(또는 해소일)까지 지난 단계로 알람 하나를 만든다. 지난 단계가 없으면 알람도 없다.
function fromStages(
  base: Omit<Alarm, "key" | "level" | "to" | "steps" | "next" | "action"> & { actionAt?: Partial<Record<AlarmLevel, string>> },
  stages: Stage[],
  today: string,
): Alarm | undefined {
  const until = base.resolvedAt ? base.resolvedAt.slice(0, 10) : today;
  const sorted = [...stages].sort((a, b) => a.date.localeCompare(b.date));
  const passed = sorted.filter((s) => s.date <= until);
  if (!passed.length) return undefined;
  const now = passed[passed.length - 1];
  const { actionAt, ...rest } = base;
  return {
    ...rest,
    key: `${base.id}@${now.level}`,
    level: now.level,
    to: now.to,
    action: actionAt?.[now.level],
    steps: passed.map(({ date, label, to }) => ({ date, label, to })),
    next: base.resolvedAt ? undefined : sorted.find((s) => s.date > until),
  };
}

const BOTH: Role[] = ["sales", "accounting"];

export function alarms({ vehicles, approvals, settings, timeline, settingsLog, today }: AlarmInput): Alarm[] {
  const out: Alarm[] = [];
  const push = (a: Alarm | undefined) => a && out.push(a);
  const approvalOf = new Map(approvals.map((a) => [a.vehicleId, a]));

  for (const v of vehicles) {
    const { lookup } = v;
    const checked = lookup.checkedAt.slice(0, 10);

    // ── 장물: 되돌릴 수 없는 위험. 조회 즉시 알리고 시스템이 이미 잠갔음을 함께 보여준다.
    if (lookup.result === "stolen") {
      push(fromStages({
        id: `stolen:${v.id}`, kind: "stolen", risk: "stolenGoods", vehicleId: v.id,
        title: `${v.id} 도난 신고 차량`,
        amount: v.purchase.amount,
        actionAt: { critical: "매입 확정과 선적 승인 잠금 · 누구도 해제할 수 없음" },
      }, [{ date: checked, label: `${lookup.source} · 도난 신고 확인`, to: BOTH, level: "critical" }], today));
    }
    if (lookup.result === "seizure" || lookup.result === "mortgage") {
      const label = lookup.result === "seizure" ? "압류" : "저당";
      push(fromStages({
        id: `rights:${v.id}`, kind: "rights", risk: "stolenGoods", vehicleId: v.id,
        title: `${v.id} ${label} 미해소`,
        amount: v.purchase.amount,
        actionAt: { warn: "선적 승인 잠금 · 해제 서류를 올리고 재조회해야 풀림" },
      }, [{ date: checked, label: `${lookup.source} · ${label} 1건`, to: ["sales"], level: "warn" }], today));
    }

    const approval = approvalOf.get(v.id);

    // ── 부가세: 조건부로 나간 차량의 세금계산서 수취 기한. 승인 때 안내 → D-7 → D-3 회계 참조 → 경과 시 회계로 올라온다.
    if (approval?.type === "conditional") {
      const due = invoiceDueOf(v);
      const approvedOn = approval.at.slice(0, 10);
      const matched = v.purchase.taxInvoice === "verified";
      const stages: Stage[] = [
        { date: approvedOn, label: `조건부 승인 · 수취 기한 ${due} 안내`, to: ["sales"], level: "info" },
        { date: addDays(due, -7), label: "기한 7일 전 · 매입처에 발행 요청", to: ["sales"], level: "warn" },
        { date: addDays(due, -3), label: "기한 3일 전 · 회계 참조", to: BOTH, level: "warn" },
        { date: addDays(due, 1), label: "기한 경과 · 신규 조건부 승인 중지", to: ["accounting", "sales"], level: "critical" },
      ].filter((s, i) => i === 0 || s.date > approvedOn) as Stage[];
      const left = daysBetween(today, due);
      push(fromStages({
        id: `invoiceDue:${v.id}`, kind: "invoiceDue", risk: "vat", vehicleId: v.id,
        title: matched
          ? `${v.id} 세금계산서 수취 (기한 ${due})`
          : left < 0 ? `${v.id} 세금계산서 수취 기한 경과 (D+${-left})` : `${v.id} 세금계산서 수취 기한 ${due} (D-${left})`,
        amount: approval.amount || inputVat(v.purchase.amount),
        actionAt: {
          info: "한도에서 매입세액 차감 · 매칭되면 복구",
          warn: "한도에서 매입세액 차감 · 매칭되면 복구",
          critical: "신규 조건부 승인 중지 · 연체 건이 모두 매칭되면 자동 해제",
        },
        resolvedAt: matched ? v.purchase.matchedInvoice?.at ?? today : undefined,
        resolution: matched ? "홈택스 세금계산서 매칭 완료 · 한도 복구" : undefined,
      }, stages, today));
    }

    // ── 부가세: 승인 후 적재 기한 (수출신고 수리 후 30일). 넘기면 영세율 근거를 다시 확인해야 한다.
    if (approval && v.exportDeclaration.acceptedAt) {
      const due = loadDeadlineOf(v);
      const shippedAt = v.shipment?.shippedAt;
      if (!v.shipment || shippedAt) {
        push(fromStages({
          id: `loadDue:${v.id}`, kind: "loadDue", risk: "vat", vehicleId: v.id,
          title: shippedAt ? `${v.id} 적재 (기한 ${due})` : `${v.id} 적재 기한 ${due}`,
          actionAt: { critical: "영세율 신고 준비 보류 · 적재기한 연장 승인 또는 재신고 필요" },
          resolvedAt: shippedAt,
          resolution: shippedAt ? `B/L 본선 적재 ${shippedAt}` : undefined,
        }, [
          { date: addDays(due, -7), label: "적재 기한 7일 전 · 배편 확인", to: ["sales"], level: "warn" },
          { date: addDays(due, 1), label: "적재 기한 경과 · 회계에도 알림", to: BOTH, level: "critical" },
        ], today));
      }
    }

    // ── 업무 응답: 영업이 요청한 명의 검토에 회계가 응답해야 하는 기한 (통제 설정의 응답 기한).
    // 기한이 지나도 자동 승인은 없다. 알림이 회계와 영업 모두에게 간다.
    const review = v.purchase.ownerReview;
    if (review && !review.rejectedReason) {
      const dueStamp = addHoursStamp(review.requestedAt, settings.reviewResponseHours);
      const closed = !activeOwnerReview(v);
      const done = closed
        ? [...timeline].reverse().find((t) => t.vehicleId === v.id && (t.action === "명의 확인" || t.action === "명의 확인 반려"))
        : undefined;
      if (!closed || done) {
        push(fromStages({
          id: `reviewResponse:${v.id}`, kind: "reviewResponse", risk: "response", vehicleId: v.id,
          title: closed ? `${v.id} 명의 검토 응답` : `${v.id} 명의 검토 응답 기한 ${dueStamp}`,
          actionAt: { info: "회계 확인 전까지 선적 승인 보류", critical: "선적 승인 보류 유지 · 자동 승인 없음" },
          resolvedAt: done?.at,
          resolution: done ? `${done.role} ${done.action}` : undefined,
        }, [
          { date: review.requestedAt.slice(0, 10), label: `명의 검토 요청 · 선적 예정 ${review.plannedShipDate}`, to: ["accounting"], level: "info" },
          { date: addDays(dueStamp.slice(0, 10), 1), label: "응답 기한 경과 · 영업에도 알림", to: ["accounting", "sales"], level: "critical" },
        ], today));
      }
    }
  }

  // ── 부가세: 조건부 한도 잔여. 기한이 아니라 지금 상태라 단계 이력이 없다.
  const limit = limitUsage(vehicles, approvals, settings);
  if (limit.available <= limit.total * LIMIT_ALERT_RATIO) {
    out.push({
      id: "limitLow", key: "limitLow@warn", kind: "limitLow", risk: "vat", level: "warn",
      title: `미수취 매입세액 한도 잔여 ${won(limit.available)} / ${won(limit.total)}`,
      to: BOTH, amount: limit.used,
      action: "한도를 넘는 조건부 승인은 막혀 있음 · 매칭되면 그만큼 복구",
      steps: [],
    });
  }

  // ── 부가세: 신고 기한. 마감 전 남은 일이 있을 때만 D-14부터 회계에 알린다.
  const remaining = vatClose(vehicles, approvals, settings, timeline, settingsLog, today).remaining;
  if (remaining > 0) {
    push(fromStages({
      id: "filingDue", kind: "filingDue", risk: "vat",
      title: `부가세 신고 기한 ${PERIOD.filingDue} · 마감 전 남은 일 ${remaining}건`,
      actionAt: { critical: "신고 기한 경과 · 가산세 검토 필요" },
    }, [
      { date: addDays(PERIOD.filingDue, -14), label: "신고 기한 14일 전", to: ["accounting"], level: "info" },
      { date: addDays(PERIOD.filingDue, -7), label: "신고 기한 7일 전", to: ["accounting"], level: "warn" },
      { date: addDays(PERIOD.filingDue, 1), label: "신고 기한 경과", to: ["accounting"], level: "critical" },
    ], today));
  }

  return out.sort(byUrgency);
}

const LEVEL_ORDER: Record<AlarmLevel, number> = { critical: 0, warn: 1, info: 2 };
const RISK_ORDER: Record<AlarmRisk, number> = { stolenGoods: 0, vat: 1, response: 2 };

// 급한 것부터: 단계(경과·차단 → 임박 → 안내), 같은 단계면 장물 → 부가세 → 응답, 그다음 최근 단계 순
function byUrgency(a: Alarm, b: Alarm): number {
  return LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
    RISK_ORDER[a.risk] - RISK_ORDER[b.risk] ||
    (b.steps.at(-1)?.date ?? "").localeCompare(a.steps.at(-1)?.date ?? "") ||
    a.id.localeCompare(b.id);
}

export interface AlarmAck {
  key: string;
  role: Role;
  at: string;
}

// 역할별로 받아야 하는데 아직 확인하지 않은 열린 알람
export function unacknowledged(list: Alarm[], acks: AlarmAck[], role: Role): Alarm[] {
  const seen = new Set(acks.filter((a) => a.role === role).map((a) => a.key));
  return list.filter((a) => !a.resolvedAt && a.to.includes(role) && !seen.has(a.key));
}

// 처음 알린 역할과 지금 받는 역할이 다르면 "영업 → 회계로 올라옴"처럼 보여준다.
export function escalatedFrom(a: Alarm): Role[] | undefined {
  const first = a.steps[0]?.to;
  if (!first) return undefined;
  return a.to.some((r) => !first.includes(r)) ? first : undefined;
}
