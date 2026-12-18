"use client";

import { useMemo } from "react";
import { invoiceDeadlines, limitUsage } from "@/domain/limit";
import { loadDeadlines } from "@/domain/shipment";
import { invoiceState } from "@/domain/invoiceMatch";
import { evaluate, needsManufactureDate } from "@/domain/rules";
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
import type { Approval, Evaluation, IssueCode, Vehicle } from "@/domain/types";
import { useErpStore } from "@/store/erpStore";

export type { DisplayStatus };

export interface Row {
  v: Vehicle;
  e: Evaluation;
  approval?: Approval;
  status: DisplayStatus;
  needsAccounting: boolean;
  review: ReturnType<typeof reviewFor>;
  invoiceHeld: boolean;
  rejected?: Rejection; // 회계가 반려해 영업에게 돌아온 건
  focus: AccountingFocus; // 회계 화면의 우선 확인일·관련 세액
}

// 처리함 버튼과 상세 패널이 같은 검토 사유를 먼저 보여주도록 한다.
const reviewLabels: Partial<Record<IssueCode, string>> = {
  OWNER_MISMATCH: "명의 검토",
  DOMESTIC_CLAIM: "국내 판매 검토",
  INVOICE_REVIEW: "발행 불가 검토",
  DOC_UNVERIFIED: "매입 서류 확인",
};

function reviewFor(v: Vehicle, e: Evaluation) {
  const issue = e.issues.find(i => i.owner === "accounting" && reviewLabels[i.code]);
  if (issue) return { label: reviewLabels[issue.code], issue };
  if (needsManufactureDate(v)) return { label: "제작일 확인", issue: undefined };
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
      const review = needsAccounting ? reviewFor(v, e) : undefined;
      const invoiceHeld = !!v.purchase.receivedInvoice && invoiceState(v, vehicles) === "대조 보류";
      return { v, e, approval, status, needsAccounting, review, invoiceHeld, rejected: rejectionOf(v, status), focus: accountingFocus(v, e) };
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
    // 신고·통제 › 부가세 마감과 같은 차량 집합 (회계 필터 칩용)
    const b = closeBuckets(vehicles, approvals, settings, new Map(rows.map((r) => [r.v.id, r.e])));
    const closeSets = {
      invoiceOpen: new Set(b.pending.ids),
      conditionalCount: b.pendingShipped.count,
      zeroUnsure: new Set(b.sales.zeroRateUnsure.ids),
    };
    const loads = loadDeadlines(vehicles, approvals, today);
    return { rows, counts, accountingCount, rejectedCount, limit, deadlines, loads, closeSets };
  }, [vehicles, approvals, settings, today]);
}
