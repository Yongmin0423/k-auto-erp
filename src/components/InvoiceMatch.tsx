"use client";

import { won } from "@/domain/format";
import { compareInvoice } from "@/domain/invoiceMatch";
import type { Vehicle } from "@/domain/types";
import { useErpStore } from "@/store/erpStore";

export function InvoiceMatch({ v, notify }: { v: Vehicle; notify: (m: string) => void }) {
  const { vehicles, role, matchInvoices, receiveInvoices } = useErpStore();
  const line = v.purchase.receivedInvoice;
  if (!line) return (
    <div className="space-y-2 text-xs">
      <p>수취 자료가 없습니다. 발행 여부를 확인하고 자료를 불러오세요.</p>
      {role === "accounting" && <button onClick={() => notify(receiveInvoices([v.id]).message)}
        className="rounded bg-slate-900 px-3 py-2 text-white">수취 자료 불러오기 (모의)</button>}
    </div>
  );
  const { checks, errors, duplicate } = compareInvoice(v, line, vehicles);
  const format = (value: number | string) => typeof value === "number" ? won(value) : value;
  return (
    <div className="w-full space-y-2 rounded-md bg-white p-3 text-xs">
      <h4 className="font-semibold">홈택스 월합계 대조 · 차량 배분액 (모의)</h4>
      <table className="w-full text-right">
        <thead className="text-slate-500">
          <tr><th className="text-left">항목</th><th>매입 자료</th><th>수취 자료</th></tr>
        </thead>
        <tbody>
          {checks.map(({ label, expected, actual }) => (
            <tr key={label} className={expected !== actual ? "bg-red-50 font-medium text-red-700" : ""}>
              <td className="py-1 text-left">{label}</td><td>{format(expected)}</td><td>{format(actual)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>승인번호 {line.number} · {duplicate ? "중복" : "미사용"}</p>
      {errors.length > 0 && <p className="font-medium text-red-700">매칭 보류 · {errors.join(" · ")}</p>}
      {role === "accounting" && <div className="flex flex-wrap gap-2">
        <button disabled={!!errors.length} onClick={() => notify(matchInvoices([v.id]).message)}
          className="rounded bg-slate-900 px-3 py-2 text-white disabled:opacity-40">홈택스 세금계산서 매칭 (모의)</button>
        {line.number === "MOCK-V-007" && (
          <button onClick={() => notify(receiveInvoices([v.id], true).message)} className="rounded border border-slate-300 px-2">정정본 조회 (모의)</button>
        )}
      </div>}
    </div>
  );
}
