"use client";

import { useMemo } from "react";
import { invoiceDeadlines, limitUsage } from "@/domain/limit";
import { loadDeadlines } from "@/domain/shipment";
import { evaluate } from "@/domain/rules";
import {
  accountingFocus,
  displayStatus,
  needsAccounting as needsAccountingOf,
  rejectionOf,
  type AccountingFocus,
  type DisplayStatus,
  type Rejection,
} from "@/domain/board";
import { closeBuckets } from "@/domain/vatClose";
import type { Approval, Evaluation, Vehicle } from "@/domain/types";
import { useErpStore } from "@/store/erpStore";

export type { DisplayStatus };

export interface Row {
  v: Vehicle;
  e: Evaluation;
  approval?: Approval;
  status: DisplayStatus;
  needsAccounting: boolean;
  rejected?: Rejection; // 회계가 반려해 영업에게 돌아온 건
  focus: AccountingFocus; // 회계 화면의 우선 확인일·관련 세액
}

// 화면 전체가 쓰는 계산 결과. 저장된 사실 → evaluate → 표시 상태
export function useBoard() {
  const vehicles = useErpStore((s) => s.vehicles);
  const approvals = useErpStore((s) => s.approvals);
  const settings = useErpStore((s) => s.settings);
  const today = useErpStore((s) => s.today);

  return useMemo(() => {
    const byId = new Map(approvals.map((a) => [a.vehicleId, a]));
    const rows: Row[] = vehicles.map((v) => {
      const e = evaluate(v, settings, vehicles);
      const approval = byId.get(v.id);
      const status = displayStatus(v, e, approval);
      const needsAccounting = needsAccountingOf(v, status, approval);
      return { v, e, approval, status, needsAccounting, rejected: rejectionOf(v, status), focus: accountingFocus(v, e) };
    });
    const counts = {
      shipped: 0,
      approved: 0,
      approvable: 0,
      conditional: 0,
      salesFix: 0,
      accountingCheck: 0,
      blocked: 0,
    } as Record<DisplayStatus, number>;
    rows.forEach((r) => counts[r.status]++);
    const accountingCount = rows.filter((r) => r.needsAccounting).length;
    const rejectedCount = rows.filter((r) => r.rejected).length;
    const limit = limitUsage(vehicles, approvals, settings);
    const deadlines = invoiceDeadlines(vehicles, approvals, today);
    // ② 부가세 마감과 같은 차량 집합 (회계 필터 칩용)
    const b = closeBuckets(vehicles, approvals, settings);
    const closeSets = { invoiceOpen: new Set(b.pending.ids), zeroUnsure: new Set(b.sales.zeroRateUnsure.ids) };
    const loads = loadDeadlines(vehicles, approvals, today);
    return { rows, counts, accountingCount, rejectedCount, limit, deadlines, loads, closeSets };
  }, [vehicles, approvals, settings, today]);
}
