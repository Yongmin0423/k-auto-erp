"use client";

import { useState } from "react";
import { can } from "@/domain/permissions";
import { useBoard } from "@/components/useBoard";
import { openAlarms } from "@/components/AlarmCenter";
import { VatClosePanel } from "@/components/VatClosePanel";
import { UnbalanceMatrix } from "@/components/UnbalanceMatrix";
import { COUNTERPARTY_LABEL, INVOICE_COUNTERPARTIES } from "@/domain/checklist";
import { won } from "@/domain/format";
import { useErpStore } from "@/store/erpStore";

const FIELD_LABEL: Record<string, string> = {
  teamLimit: "미수취 매입세액 한도",
  pendingInvoiceTypes: "세금계산서 대기 선적 허용 매입처",
  reviewResponseHours: "회계 검토 응답 기한(시간)",
};

// 신고·통제 화면: 회사 단위. 부가세 마감(신고 기간 단위 점검), 매입·매출 대조(매트릭스), 회사 규칙(통제 설정)
export default function ControlPage() {
  const [tab, setTab] = useState<"close" | "matrix" | "settings">("close");
  const { role, settings, settingsLog, updateSettings } = useErpStore();
  const { counts } = useBoard();
  // 한도·허용 매입처 같은 통제 기준은 회계만 바꾼다. 영업에게는 같은 화면을 읽기 전용으로 보여준다.
  const canEdit = can(role, "updateSettings");

  const toggleType = (t: (typeof INVOICE_COUNTERPARTIES)[number]) => {
    const next = settings.pendingInvoiceTypes.includes(t)
      ? settings.pendingInvoiceTypes.filter((d) => d !== t)
      : [...settings.pendingInvoiceTypes, t];
    updateSettings({ pendingInvoiceTypes: next });
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2 text-sm">
        {(
          [
            ["close", "부가세 마감"],
            ["matrix", "매입·매출 대조"],
            ["settings", "통제 설정"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`rounded-md px-3 py-1.5 ${tab === k ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "close" && <VatClosePanel />}
      {tab === "matrix" && <UnbalanceMatrix />}

      {tab === "settings" && (
        <>
          {!canEdit && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
              🔒 통제 설정은 회계만 바꿀 수 있습니다. 현재 역할에서는 읽기만 가능합니다.
            </div>
          )}

          <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm">
            <div className="text-slate-600">설정이 바꾸는 현재 상태</div>
            <div className="mt-1 flex gap-6">
              <span>🟡 조건부 후보 <b>{counts.conditional}</b></span>
              <span>🔧 영업 처리 필요 <b>{counts.salesFix}</b></span>
              <span>🔍 회계 확인 중 <b>{counts.accountingCheck}</b></span>
              <span>🟢 승인 가능 <b>{counts.approvable}</b></span>
            </div>
          </div>

          <section className="grid grid-cols-2 gap-4">
            <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 text-sm">
              <label className="block">
                <span className="text-slate-600">미수취 매입세액 한도</span>
                <select
                  disabled={!canEdit}
                  value={settings.teamLimit}
                  onChange={(e) => updateSettings({ teamLimit: Number(e.target.value) })}
                  className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 disabled:bg-slate-50"
                >
                  {[30_000_000, 50_000_000, 80_000_000].map((n) => (
                    <option key={n} value={n}>
                      {won(n)}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-xs text-slate-500">
                  조건부로 선적 승인한 차량 중 아직 세금계산서가 매칭되지 않은 매입세액의 합계 상한입니다. 매칭이 완료되면 해당 금액만큼 한도가 복구됩니다.
                </span>
              </label>
              <label className="block">
                <span className="text-slate-600">회계 검토 응답 기한 (시간)</span>
                <input
                  type="number"
                  min={1}
                  max={48}
                  disabled={!canEdit}
                  value={settings.reviewResponseHours}
                  onChange={(e) => updateSettings({ reviewResponseHours: Number(e.target.value) })}
                  className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 disabled:bg-slate-50"
                />
                <span className="mt-1 block text-xs text-slate-500">기한이 지나도 자동 승인·대표 대리 승인은 없습니다. 알림만 갑니다.{" "}<button type="button" onClick={openAlarms} className="underline">알람 센터에서 보기 →</button></span>
              </label>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 text-sm">
              <div className="text-slate-600">세금계산서 대기 선적 허용 매입처</div>
              <p className="mt-1 text-xs text-slate-500">
                체크한 매입처에서 산 차량은 월합계 세금계산서를 받기 전에도 한도 안에서 조건부로 보낼 수 있습니다. 체크를 빼면 그 매입처 차량은 세금계산서를
                받을 때까지 선적이 멈춥니다.
              </p>
              <ul className="mt-3 space-y-2">
                {INVOICE_COUNTERPARTIES.map((t) => (
                  <li key={t}>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" disabled={!canEdit} checked={settings.pendingInvoiceTypes.includes(t)} onChange={() => toggleType(t)} />
                      {COUNTERPARTY_LABEL[t]}
                    </label>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-slate-500">장물·명의·매입 서류·수출신고는 이 설정과 상관없이 항상 선적 전에 확인합니다.</p>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-5 text-sm">
            <div className="mb-2 font-medium">변경 이력</div>
            {settingsLog.length === 0 ? (
              <p className="text-xs text-slate-500">아직 변경 이력이 없습니다.</p>
            ) : (
              <table className="w-full text-xs">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1 text-left font-normal">시각</th>
                    <th className="py-1 text-left font-normal">처리자</th>
                    <th className="py-1 text-left font-normal">항목</th>
                    <th className="py-1 text-left font-normal">변경 전 → 후</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {settingsLog.map((c, i) => (
                    <tr key={i}>
                      <td className="py-1.5">{c.at}</td>
                      <td>{c.role}</td>
                      <td>{FIELD_LABEL[c.field] ?? c.field}</td>
                      <td>
                        {c.before} → {c.after}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
