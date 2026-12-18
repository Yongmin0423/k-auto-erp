"use client";

import { useEffect, useState } from "react";
import { mockBlList } from "@/data/mockShipment";
import { taxPeriodOf } from "@/domain/shipment";
import { useErpStore } from "@/store/erpStore";

// 포워더가 보낸 B/L 선적 목록(모의)을 반영하기 전에 줄별 연결 결과를 보여준다.
// 미리보기와 실제 반영(store.loadBlList)이 같은 목록 함수(mockBlList)를 쓴다.
export function BlListDialog({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const vehicles = useErpStore((s) => s.vehicles);
  const approvals = useErpStore((s) => s.approvals);
  const today = useErpStore((s) => s.today);
  const loadBlList = useErpStore((s) => s.loadBlList);
  const [showWaiting, setShowWaiting] = useState(false);
  const { rows, notListed } = mockBlList(vehicles, approvals, today);
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  const groups = [...new Set(rows.map((r) => r.blNo))].map((blNo) => {
    const items = rows.filter((r) => r.blNo === blNo);
    return { blNo, buyer: byId.get(items[0].vehicleId)?.sale.buyer ?? "", items };
  });
  const noDate = rows.filter((r) => !r.shippedAt).length;
  const fileName = `선적목록_${today.replaceAll("-", "")}.xlsx`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="B/L 선적 목록 반영"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-xl"
      >
        <header className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-lg font-semibold">B/L 선적 목록 반영</h2>
          <p className="mt-1 text-sm text-slate-600">
            포워더 파일 <b>{fileName}</b> (모의) · B/L에 적힌 VIN으로 승인 차량과 연결합니다. 반영 전에 줄별 결과를 확인하세요.
          </p>
          <div className="mt-3 grid grid-cols-4 gap-2 text-sm">
            {[
              ["파일 줄 수", `${rows.length}줄`, "text-slate-900"],
              ["선적 완료로 반영", `${rows.length - noDate}대`, "text-emerald-700"],
              ["선적일 빈칸", `${noDate}대`, noDate ? "text-amber-700" : "text-slate-400"],
              ["목록에 없는 승인 차량", `${notListed.length}대`, notListed.length ? "text-slate-700" : "text-slate-400"],
            ].map(([label, value, cls]) => (
              <div key={label} className="rounded-md bg-slate-50 px-3 py-2">
                <div className="text-xs text-slate-500">{label}</div>
                <div className={`font-semibold ${cls}`}>{value}</div>
              </div>
            ))}
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-auto px-6 py-3 text-sm">
          {rows.length === 0 ? (
            <p className="py-8 text-center text-slate-500">
              {notListed.length
                ? `이번 B/L 목록에 실린 차량이 없습니다. 승인·미선적 ${notListed.length}대는 다음 배편입니다.`
                : "선적할 승인 차량이 없습니다. 먼저 차량을 승인하세요."}
            </p>
          ) : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-white text-slate-500">
                <tr>
                  <th className="py-2 text-left font-normal">차량</th>
                  <th className="text-left font-normal">B/L VIN</th>
                  <th className="text-left font-normal">본선 적재일</th>
                  <th className="text-left font-normal">반영 결과</th>
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.blNo} className="divide-y divide-slate-100">
                  <tr className="bg-slate-50">
                    <th colSpan={4} className="px-2 py-1.5 text-left font-medium text-slate-700">
                      B/L {g.blNo} · {g.buyer} · {g.items.length}대
                    </th>
                  </tr>
                  {g.items.map((r) => {
                    const v = byId.get(r.vehicleId);
                    return (
                      <tr key={r.vehicleId} className={r.shippedAt ? "" : "bg-amber-50"}>
                        <td className="py-1.5 pl-2 whitespace-nowrap">
                          <span className="text-slate-400">{r.vehicleId}</span> {v?.model}
                        </td>
                        <td title={r.vin} className="font-mono whitespace-nowrap">…{r.vin.slice(-8)}</td>
                        <td className="whitespace-nowrap">
                          {r.shippedAt || <span className="font-medium text-amber-700">빈칸</span>}
                        </td>
                        <td className="whitespace-nowrap">
                          {r.shippedAt ? (
                            <span className="text-emerald-700">✅ 선적 완료 · {taxPeriodOf(r.shippedAt)} 신고</span>
                          ) : (
                            <span className="text-amber-800">⚠ 선적일 미입력으로 남음 · B/L 원본 보고 입력</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          )}

          {notListed.length > 0 && (
            <div className="mt-3 rounded-md border border-slate-200 p-3 text-xs text-slate-600">
              <button onClick={() => setShowWaiting(!showWaiting)} className="flex w-full items-center justify-between text-left">
                <span>
                  <b>목록에 없는 승인 차량 {notListed.length}대</b> · 다음 배편으로 보고 그대로 둡니다. 수리 후 30일 적재 기한을 계속 셉니다.
                </span>
                <span className="text-slate-400">{showWaiting ? "▲" : "▼"}</span>
              </button>
              {showWaiting && (
                <ul className="mt-2 space-y-1">
                  {[...new Set(notListed.map((v) => v.sale.buyer))].map((buyer) => {
                    const ids = notListed.filter((v) => v.sale.buyer === buyer).map((v) => v.id);
                    return (
                      <li key={buyer}>
                        <b>{buyer}</b> {ids.length}대 · <span className="font-mono">{ids.join(", ")}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-slate-200 px-6 py-3">
          <button onClick={onClose} className="rounded-md border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">취소</button>
          <button
            disabled={!rows.length}
            onClick={() => onDone(loadBlList().message)}
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
          >
            {rows.length}대 반영
          </button>
        </footer>
      </div>
    </div>
  );
}
