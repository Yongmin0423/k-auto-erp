import { describe, expect, test } from "vitest";
import { generate } from "@/data/generate";
import { exceptionSamples } from "@/data/exceptions";
import { displayStatus } from "./board";
import { evaluate } from "./rules";
import { alarms, escalatedFrom, unacknowledged, type AlarmInput } from "./alarms";
import { DEFAULT_SETTINGS } from "./checklist";
import type { Approval } from "./types";

const settings = { ...DEFAULT_SETTINGS };
const input = (patch: Partial<AlarmInput> = {}): AlarmInput => ({
  vehicles: generate(), approvals: [], settings, timeline: [], settingsLog: [], today: "2026-12-17", ...patch,
});
const conditional = (vehicleId: string): Approval =>
  ({ vehicleId, type: "conditional", at: "2026-12-17 10:00", role: "영업", amount: 2_000_000 });
const find = (list: ReturnType<typeof alarms>, id: string) => list.find((a) => a.id === id);

describe("알람 센터: 사실과 기준일로 계산한다", () => {
  test("시작 시점: 도난·압류·저당은 즉시 영업·회계(멈춤), 조회 실패는 영업, 명의 검토 요청은 회계에 간다", () => {
    const list = alarms(input());
    const stolen = list.filter((a) => a.kind === "stolen");
    expect(stolen.map((a) => a.vehicleId).sort()).toEqual(["V-001", "V-197"]);
    expect(stolen[0]).toMatchObject({ level: "critical", to: ["sales", "accounting"] });
    expect(stolen[0].action).toContain("누구도 해제할 수 없음");
    // 압류·저당은 영업 담당이지만 대금 지급과 걸리므로 회계도 처음부터 받는다
    const rights = list.filter((a) => a.kind === "rights");
    expect(rights).toHaveLength(8);
    expect(rights.every((a) => a.level === "critical" && a.to.join() === "sales,accounting")).toBe(true);
    // 조회 실패는 영업에게 바로
    expect(list.filter((a) => a.kind === "lookupFailed").map((a) => [a.vehicleId, a.level, a.to])).toEqual([
      ["V-158", "warn", ["sales"]], ["V-193", "warn", ["sales"]],
    ]);
    expect(list.filter((a) => a.kind === "reviewResponse").map((a) => [a.vehicleId, a.level, a.to])).toEqual([
      ["V-156", "info", ["accounting"]], ["V-159", "info", ["accounting"]],
    ]);
    // 한도 잔여 30%, 신고 기한 D-14 전이라 두 알람은 아직 없다
    expect(list.some((a) => a.kind === "limitLow" || a.kind === "filingDue")).toBe(false);
    // 급한 것부터: 도난(경과·차단)이 맨 앞
    expect(list[0].kind).toBe("stolen");
  });

  test("세금계산서 수취 기한: 승인 안내 → D-7 영업 → D-3 회계 참조 → 경과 시 회계로 올라오고 신규 조건부 중지", () => {
    const approvals = [conditional("V-007")];
    const at = (today: string) => find(alarms(input({ approvals, today })), "invoiceDue:V-007")!;

    expect(at("2026-12-17")).toMatchObject({ level: "info", to: ["sales"], next: { date: "2027-01-04" } });
    expect(at("2027-01-04")).toMatchObject({ level: "warn", to: ["sales"] });
    expect(at("2027-01-08")).toMatchObject({ level: "warn", to: ["sales", "accounting"] });
    const overdue = at("2027-01-12");
    expect(overdue).toMatchObject({ level: "critical", to: ["accounting", "sales"], title: "V-007 세금계산서 수취 기한 경과 (D+1)", amount: 2_000_000 });
    expect(overdue.action).toContain("신규 조건부 승인 중지");
    expect(overdue.steps.map((s) => s.date)).toEqual(["2026-12-17", "2027-01-04", "2027-01-08", "2027-01-12"]);
    expect(escalatedFrom(overdue)).toEqual(["sales"]);
  });

  test("매칭되면 해소되고, 해소 시각까지 지난 단계만 이력에 남는다", () => {
    const vehicles = generate();
    const v = vehicles.find((x) => x.id === "V-007")!;
    v.purchase.taxInvoice = "verified";
    v.purchase.matchedInvoice = { line: {} as never, at: "2027-01-09 10:00", role: "회계" };
    const a = find(alarms(input({ vehicles, approvals: [conditional("V-007")], today: "2027-01-20" })), "invoiceDue:V-007")!;
    expect(a).toMatchObject({ resolvedAt: "2027-01-09 10:00", level: "warn", next: undefined });
    expect(a.resolution).toContain("매칭 완료");
    expect(a.steps).toHaveLength(3);
    expect(a.title).not.toContain("경과");
  });

  test("명의 검토 응답 기한이 지나면 영업에도 알리고, 회계가 확인하면 해소된다", () => {
    const overdue = find(alarms(input({ today: "2026-12-18" })), "reviewResponse:V-156")!;
    expect(overdue).toMatchObject({ level: "critical", to: ["accounting", "sales"] });
    expect(overdue.action).toContain("자동 승인 없음");

    const vehicles = generate();
    vehicles.find((x) => x.id === "V-156")!.purchase.ownerConfirmed = true;
    const timeline = [{ id: 1, vehicleId: "V-156", at: "2026-12-18 10:00", role: "회계", action: "명의 확인" }];
    const done = find(alarms(input({ vehicles, timeline, today: "2026-12-20" })), "reviewResponse:V-156")!;
    expect(done).toMatchObject({ resolvedAt: "2026-12-18 10:00", resolution: "회계 명의 확인", level: "critical" });
  });

  test("조건부 한도 잔여가 20% 이하이면 영업·회계에 알린다 (지금 상태 알람)", () => {
    const approvals = ["V-004", "V-007", "V-025", "V-030", "V-032", "V-036", "V-040"].map(conditional);
    const limit = find(alarms(input({ approvals })), "limitLow")!;
    expect(limit).toMatchObject({ level: "warn", to: ["sales", "accounting"], steps: [] });
    expect(limit.title).toContain("잔여 100만 원");
  });

  test("부가세 신고 기한: 남은 일이 있으면 D-14 안내, D-7 임박으로 회계에 간다", () => {
    expect(find(alarms(input({ today: "2027-01-10" })), "filingDue")).toBeUndefined();
    expect(find(alarms(input({ today: "2027-01-11" })), "filingDue")).toMatchObject({ level: "info", to: ["accounting"] });
    expect(find(alarms(input({ today: "2027-01-18" })), "filingDue")).toMatchObject({ level: "warn" });
  });

  test("확인은 역할과 단계 단위다. 단계가 올라가면 다시 확인해야 한다", () => {
    const approvals = [conditional("V-007")];
    const warn = alarms(input({ approvals, today: "2027-01-08" }));
    const key = find(warn, "invoiceDue:V-007")!.key;
    const acks = [{ key, role: "accounting" as const, at: "2027-01-08 09:00" }];
    expect(unacknowledged(warn, acks, "accounting").some((a) => a.id === "invoiceDue:V-007")).toBe(false);
    expect(unacknowledged(warn, acks, "sales").some((a) => a.id === "invoiceDue:V-007")).toBe(true);

    const critical = alarms(input({ approvals, today: "2027-01-12" }));
    expect(unacknowledged(critical, acks, "accounting").some((a) => a.id === "invoiceDue:V-007")).toBe(true);
  });

  test("조회 실패가 하루 넘게 풀리지 않으면 회계에도 알리고, 재조회로 풀리면 해소 기록이 남는다", () => {
    expect(find(alarms(input({ today: "2026-12-18" })), "lookupFailed:V-158")).toMatchObject({ level: "critical", to: ["sales", "accounting"] });

    const vehicles = generate();
    const v = vehicles.find((x) => x.id === "V-158")!;
    v.lookup = { ...v.lookup, result: "clear", checkedAt: "2026-12-17 11:00", previous: { result: "timeout", checkedAt: "2026-12-17 09:12" } };
    const a = find(alarms(input({ vehicles, today: "2026-12-20" })), "lookupFailed:V-158")!;
    expect(a).toMatchObject({ resolvedAt: "2026-12-17 11:00", resolution: "재조회 결과: 이상 없음", level: "warn" });
  });

  test("압류가 재조회로 풀리면 해소로 남고, 다른 위험으로 바뀌면 새 알람이 열린다", () => {
    const vehicles = generate();
    const v = vehicles.find((x) => x.id === "V-013")!;
    const before = v.lookup.result;
    v.lookup = { ...v.lookup, result: "clear", checkedAt: "2026-12-18 10:00", previous: { result: before, checkedAt: "2026-12-17 09:12" } };
    expect(find(alarms(input({ vehicles, today: "2026-12-18" })), "rights:V-013")).toMatchObject({ resolvedAt: "2026-12-18 10:00" });

    v.lookup = { ...v.lookup, result: "stolen" };
    const list = alarms(input({ vehicles, today: "2026-12-18" }));
    expect(find(list, "rights:V-013")?.resolution).toBe("재조회 결과: 도난 신고");
    expect(find(list, "stolen:V-013")?.resolvedAt).toBeUndefined();
  });

  test("명의 검토를 회계가 반려해도 응답한 것이므로 해소로 남는다", () => {
    const vehicles = generate();
    const r = vehicles.find((x) => x.id === "V-159")!.purchase.ownerReview!;
    r.rejectedReason = "위임장 인감 불일치";
    r.rejectedAt = "2026-12-17 15:00";
    r.rejectedDoc = "위임장";
    const timeline = [{ id: 1, vehicleId: "V-159", at: "2026-12-17 15:00", role: "회계", action: "명의 확인 반려", detail: "위임장 · 위임장 인감 불일치" }];
    const a = find(alarms(input({ vehicles, timeline, today: "2026-12-18" })), "reviewResponse:V-159")!;
    expect(a).toMatchObject({ resolvedAt: "2026-12-17 15:00", resolution: "회계 명의 확인 반려 · 위임장 인감 불일치", level: "info" });
  });

  test("표의 '선적 차단' 차량과 알람의 빨강(멈춤) 차단 알람은 같은 차량이다 (검증 예외 샘플 포함)", () => {
    const vehicles = [...generate(), ...exceptionSamples()];
    const boardBlocked = vehicles.filter((v) => displayStatus(v, evaluate(v, settings, vehicles)) === "blocked").map((v) => v.id).sort();
    const list = alarms(input({ vehicles }));
    const alarmBlocked = list
      .filter((a) => !a.resolvedAt && a.level === "critical" && ["stolen", "rights", "blocked"].includes(a.kind))
      .map((a) => a.vehicleId!).sort();
    expect(boardBlocked.length).toBeGreaterThan(10);
    expect(alarmBlocked).toEqual(boardBlocked);
    // 차단 알람은 고칠 사람과 회계에게 가고, 해결 방법을 자동 조치에 함께 보여준다
    const extra = list.find((a) => a.kind === "blocked")!;
    expect(extra.to).toContain("accounting");
    expect(extra.action).toMatch(/^선적 승인 잠금 · /);
  });
});
