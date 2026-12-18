"use client";

import { won } from "@/domain/format";
import { can } from "@/domain/permissions";
import { mockInvoice } from "@/data/mockInvoice";
import { invoiceChecks, compareInvoice } from "@/domain/invoiceMatch";
import type { InvoiceLine, Vehicle } from "@/domain/types";
import { useErpStore } from "@/store/erpStore";

export function InvoiceMatch({ v, notify }: { v: Vehicle; notify: (m: string) => void }) {
  const { vehicles, role, matchInvoices, receiveInvoices } = useErpStore();
  const line = v.purchase.receivedInvoice;
  if (!line) return (
    <div className="space-y-2 text-xs">
      <p>수취 자료가 없습니다. 발행 여부를 확인하고 자료를 불러오세요.</p>
      {can(role, "receiveInvoices") && <button onClick={() => notify(receiveInvoices([v.id]).message)}
        className="rounded bg-slate-900 px-3 py-2 text-white">수취 자료 불러오기 (모의)</button>}
    </div>
  );
  const { checks, errors, duplicate } = compareInvoice(v, line, vehicles);
  return (
    <div className="w-full space-y-2 rounded-md bg-white p-3 text-xs">
      <Comparison checks={checks} />
      <p>승인번호 {line.number} · {duplicate ? "중복" : "미사용"}</p>
      {errors.length > 0 && <p className="font-medium text-red-700">매칭 보류 · {errors.join(" · ")}</p>}
      {can(role, "matchInvoices") && <div className="flex flex-wrap gap-2">
        <button disabled={!!errors.length} onClick={() => notify(matchInvoices([v.id]).message)}
          className="rounded bg-slate-900 px-3 py-2 text-white disabled:opacity-40">홈택스 세금계산서 매칭 (모의)</button>
        {line.number === "MOCK-V-007" && (
          <button onClick={() => notify(receiveInvoices([v.id], true).message)} className="rounded border border-slate-300 px-2">정정본 조회 (모의)</button>
        )}
      </div>}
    </div>
  );
}

function Comparison({ checks }: { checks: ReturnType<typeof invoiceChecks> }) {
  const format = (value: number | string) => typeof value === "number" ? won(value) : value;
  return (
    <div className="w-full space-y-2 text-xs">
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
    </div>
  );
}

// 새로 매칭한 건은 당시 수취 자료를 보존한다. 초기·이전 시연의 모의 재구성 값은 구분한다.
export function MatchedInvoice({ v }: { v: Vehicle }) {
  const record = v.purchase.matchedInvoice;
  const number = v.purchase.invoiceNumber;
  const line: InvoiceLine = record?.line ?? mockInvoice(v, number?.endsWith("-R"));
  const event = useErpStore(s => s.timeline.find(t => t.vehicleId === v.id && t.action === "세금계산서 매칭"));
  const stamp = record ?? event;
  return (
    <details key={v.id} className="mt-1 rounded-md border border-slate-200 bg-white text-xs">
      <summary className="cursor-pointer px-3 py-2 font-medium text-teal-800">
        매칭 상세 보기 · {number ?? line.number}
      </summary>
      <div className="space-y-2 border-t border-slate-100 p-3">
        <Comparison checks={invoiceChecks(v, line)} />
        <div>승인번호 <span className="font-mono">{number ?? line.number}</span></div>
        {stamp && <div>매칭 기록 · {stamp.at} · {stamp.role}</div>}
        <p className="text-slate-500">{record ? "매칭 시점의 수취 자료입니다. 조회만 가능합니다."
          : number ? "이전 시연의 승인번호입니다. 비교 금액은 모의 자료로 재구성했습니다."
          : "초기 시연용 매칭 예시입니다. 별도 처리 이력은 없습니다."}</p>
      </div>
    </details>
  );
}
