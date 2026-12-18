import { invoiceDeadlines, invoiceDueOf } from "./limit";
import { evaluate } from "./rules";
import type { Approval, ControlSettings, Issue, ShipStatus, Vehicle } from "./types";

// 최종 승인 직전의 재검사. 목록 화면과 같은 evaluate(같은 전체 차량 목록)를 다시 돌려
// 승인 가능·조건부만 남기고, 나머지는 차량별 제외 사유와 다음 조치를 돌려준다.

export interface Exclusion {
  id: string;
  status: ShipStatus | "lookingUp";
  reason: string;
  next: string;
}

const SEVERITY: Issue["level"][] = ["block", "pending", "review"];

export function planApproval(
  ids: string[],
  vehicles: Vehicle[],
  approvals: Approval[],
  settings: ControlSettings,
  opts: { lookingUp?: string[]; today?: string } = {},
) {
  const lookingUp = opts.lookingUp ?? [];
  const overdue = opts.today ? invoiceDeadlines(vehicles, approvals, opts.today).overdue : [];
  const approvedIds = new Set(approvals.map((a) => a.vehicleId));
  const unique = [...new Set(ids)]; // 같은 요청 안의 중복 클릭도 한 번만
  const already = unique.filter((id) => approvedIds.has(id));
  const normal: Vehicle[] = [];
  const conditional: Vehicle[] = [];
  const excluded: Exclusion[] = [];

  for (const id of unique) {
    if (approvedIds.has(id)) continue;
    const v = vehicles.find((x) => x.id === id);
    if (!v) continue;
    if (lookingUp.includes(id)) {
      excluded.push({ id, status: "lookingUp", reason: "재조회 중", next: "조회 결과가 나오면 다시 승인합니다." });
      continue;
    }
    const e = evaluate(v, settings, vehicles);
    if (e.ship === "approvable") normal.push(v);
    else if (e.ship === "conditional" && overdue.length) {
      const ids = overdue.map((x) => x.v.id);
      excluded.push({
        id,
        status: "conditional",
        reason: `신규 조건부 승인 중지 (세금계산서 연체 ${ids.length}건)`,
        next: `${ids.slice(0, 3).join(", ")}${ids.length > 3 ? " 등" : ""}의 세금계산서가 매칭되면 다시 요청할 수 있습니다. 일반 승인은 계속됩니다.`,
      });
    } else if (e.ship === "conditional" && opts.today && invoiceDueOf(v) < opts.today) {
      excluded.push({
        id, status: "conditional",
        reason: `세금계산서 수취 기한 경과 (${invoiceDueOf(v)})`,
        next: "회계가 세금계산서를 매칭한 후 일반 승인을 요청하세요.",
      });
    } else if (e.ship === "conditional") conditional.push(v);
    else {
      // 선적을 막는 이슈 중 가장 심각한 것 하나를 사유로 쓴다. 회계에만 영향을 주는 이슈는 사유가 아니다.
      const top = SEVERITY.map((lv) => e.issues.find((i) => i.level === lv)).find(Boolean)!;
      excluded.push({ id, status: e.ship, reason: top.title, next: top.fix });
    }
  }
  return { normal, conditional, excluded, already, overdue };
}

export function exclusionSummary(excluded: Exclusion[], max = 3): string {
  const head = excluded.slice(0, max).map((x) => `${x.id} ${x.reason}`).join(", ");
  return excluded.length > max ? `${head} 외 ${excluded.length - max}대` : head;
}
