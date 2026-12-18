"use client";

import { useState } from "react";
import { won } from "@/domain/format";
import { invoiceDeadlines, invoiceDueOf } from "@/domain/limit";
import { inputVat } from "@/domain/rules";
import { useErpStore } from "@/store/erpStore";
import type { Row } from "./useBoard";

// 선택한 차량 승인. 조건부 후보(세금계산서 발행 대기)가 섞여 있으면 사유를 받고 미수취 매입세액 한도를 검사한다.
export function ApproveDialog({
  rows,
  available,
  onClose,
  onDone,
}: {
  rows: Row[];
  available: number;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { approve, today, vehicles, approvals } = useErpStore();
  const { overdue } = invoiceDeadlines(vehicles, approvals, today);
  const stopped = overdue.length > 0;
  const normal = rows.filter((r) => r.status === "approvable");
  const cond = rows.filter((r) => r.status === "conditional");
  const condSum = cond.reduce((a, r) => a + inputVat(r.v.purchase.amount), 0);
  const [reason, setReason] = useState("매입처 월합계 세금계산서 발행 대기");
  // 기한은 승인일이 아니라 각 차량의 매입일(공급일)로 정해진다.
  const dues = [...new Set(cond.map((r) => invoiceDueOf(r.v)))].sort();
  const [error, setError] = useState("");

  const submit = () => {
    const res = approve(
      rows.map((r) => r.v.id),
      cond.length && !stopped ? { reason } : undefined,
    );
    if (!res.ok) return setError(res.message);
    onDone(res.message);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-semibold">선택한 차량 승인</h2>
        <p className="mt-1 text-sm text-slate-600">승인 버튼을 누르는 순간 모든 차량을 다시 검사합니다.</p>

        <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
          <dt className="text-slate-500">🟢 승인 가능</dt>
          <dd className="text-right font-medium">{normal.length}대</dd>
          <dt className="text-slate-500">🟡 조건부 후보</dt>
          <dd className="text-right font-medium">
            {cond.length}대 {cond.length > 0 && <span className="text-slate-500">(매입세액 {won(condSum)})</span>}
          </dd>
          {cond.length > 0 && (
            <>
              <dt className="text-slate-500">미수취 매입세액 잔여 한도</dt>
              <dd className={`text-right font-medium ${condSum > available ? "text-red-600" : ""}`}>{won(available)}</dd>
            </>
          )}
        </dl>

        {cond.length > 0 && stopped && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            ⛔ 세금계산서 수취 기한을 넘긴 조건부 건이 {overdue.length}건 있어(
            {overdue
              .slice(0, 3)
              .map((x) => x.v.id)
              .join(", ")}
            {overdue.length > 3 ? " 등" : ""}) <b>신규 조건부 승인이 멈춰 있습니다.</b> 조건부 {cond.length}대는 이번 승인에서 빠지고, 승인 가능 차량만
            승인됩니다.
          </div>
        )}

        {cond.length > 0 && !stopped && (
          <div className="mt-4 space-y-3 rounded-lg bg-amber-50 p-4 text-sm">
            <div className="font-medium text-amber-900">조건부 선적 요청 (세금계산서 발행 대기)</div>
            <label className="block">
              <span className="text-slate-600">사유</span>
              <input value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5" />
            </label>
            <div>
              <span className="text-slate-600">세금계산서 수취 기한</span>
              <div className="mt-1 font-medium">{dues.join(", ")} (매입일이 속한 달의 다음 달 10일 · 월합계 발행 기한)</div>
              <p className="mt-1 text-xs text-slate-500">홈택스에서 세금계산서가 매칭되면 차감한 매입세액만큼 한도가 돌아옵니다.</p>
            </div>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            ⚠ {error}
            <div className="mt-1 text-red-700">선택을 줄이면 바로 승인할 수 있습니다. 한도는 회계가 정한 값입니다.</div>
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-md border border-slate-300 px-4 py-2 text-sm">
            취소
          </button>
          <button onClick={submit} className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white">
            재검사 후 승인
          </button>
        </div>
      </div>
    </div>
  );
}
