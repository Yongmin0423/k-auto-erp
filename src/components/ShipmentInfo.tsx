"use client";

import { useState } from "react";
import { can } from "@/domain/permissions";
import { dday } from "@/domain/format";
import { CURRENT_TAX_PERIOD, shipPhase } from "@/domain/shipment";
import { useErpStore } from "@/store/erpStore";
import type { Row } from "./useBoard";

// 표의 사유 칸 앞에 붙는 선적 단계 한 줄: 적재 기한 D-day / 선적일 미입력 / 선적일·B/L
// hideLoad: 영업 표는 '다음 기한' 열에 적재 기한이 따로 나오므로 겹쳐 쓰지 않는다.
export function ShipNote({ r, today, hideLoad }: { r: Row; today: string; hideLoad?: boolean }) {
  const p = shipPhase(r.v, !!r.approval, today);
  if (p.kind === "none" || (hideLoad && p.kind === "awaitingLoad")) return null;
  if (p.kind === "awaitingLoad") {
    const tone = p.left < 0 ? "bg-red-50 text-red-700 ring-red-200" : p.left <= 7 ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-slate-50 text-slate-600 ring-slate-200";
    return <span className={`mr-1 rounded px-1.5 py-0.5 ring-1 ${tone}`}>적재 기한 {p.due.slice(5)} ({dday(today, p.due)})</span>;
  }
  // 표는 짧게, B/L 번호는 마우스를 올리면·상세 패널에서 본다.
  if (p.kind === "shippedNoDate") return <span title={`B/L ${p.blNo}`} className="mr-1 rounded bg-amber-50 px-1.5 py-0.5 text-amber-800 ring-1 ring-amber-200">선적일 미입력</span>;
  return (
    <span title={`B/L ${p.blNo}`} className="mr-1 text-slate-500">
      🚢 {p.shippedAt.slice(5)} 선적
      {p.period !== CURRENT_TAX_PERIOD && <span className="text-amber-700"> · {p.period} 신고</span>}
    </span>
  );
}

// 상세 패널의 선적 상자: 승인 후 실리기 전(적재 기한) → B/L 연결(선적일, 신고 기간)
export function ShipmentInfo({ r, notify }: { r: Row; notify: (m: string) => void }) {
  const { today, role, setShippedAt } = useErpStore();
  // 빈칸에서 시작한다. 오늘 날짜를 미리 채우면 B/L 원본을 보지 않고 눌러도 공급시기가 정해져 버린다.
  const [date, setDate] = useState("");
  const p = shipPhase(r.v, !!r.approval, today);
  if (p.kind === "none") return null;

  if (p.kind === "awaitingLoad") {
    const over = p.left < 0;
    return (
      <section className={`rounded-lg border p-3 text-sm ${over ? "border-red-200 bg-red-50 text-red-900" : p.left <= 7 ? "border-amber-200 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50"}`}>
        <div className="font-medium">
          승인 · 아직 선적 전 · 적재 기한 {p.due} ({dday(today, p.due)})
        </div>
        <p className="mt-1 text-xs">
          수출신고 수리일 {r.v.exportDeclaration.acceptedAt} + 30일. {over ? "기한이 지났습니다. 적재기한 연장 승인 또는 재신고가 필요하고, 그전까지 영세율 신고 준비를 보류합니다." : "포워더 B/L 목록이 들어오면 선적일이 붙습니다. 그전까지 매출은 '신고 기간 미정'입니다."}
        </p>
      </section>
    );
  }

  if (p.kind === "shippedNoDate") {
    return (
      <section className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <div className="font-medium">🚢 B/L {p.blNo} 연결 · 선적일 미입력</div>
        <p className="mt-1 text-xs">포워더 파일에 본선 적재일이 비어 있습니다. 직수출의 공급시기는 선적일이라, 날짜가 없으면 어느 신고 기간에 넣을지 정할 수 없습니다.</p>
        {can(role, "setShippedAt") && (
          <div className="mt-2 flex items-center gap-2 text-xs">
            <span>B/L 원본의 본선 적재일</span>
            <input type="date" value={date} min={r.v.exportDeclaration.acceptedAt} max={today} onChange={(e) => setDate(e.target.value)} className="rounded border border-amber-300 bg-white px-2 py-1" />
            <button onClick={() => notify(setShippedAt(r.v.id, date).message)} disabled={!date} title={date ? undefined : "B/L 원본에서 본선 적재일을 확인해 넣으세요"} className="rounded bg-amber-700 px-3 py-1 text-white disabled:opacity-40">
              선적일 입력
            </button>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="rounded-lg border border-slate-300 bg-slate-50 p-3 text-sm">
      <div className="font-medium">
        🚢 선적 완료 · {p.shippedAt} · B/L {p.blNo}
      </div>
      <p className="mt-1 text-xs text-slate-600">
        공급시기 = 선적일 → <b>{p.period}</b> 신고{p.period === CURRENT_TAX_PERIOD ? " (이번 기간 영세율 실적)" : " (이번 신고에서 제외)"} · 수출신고 수리 {r.v.exportDeclaration.acceptedAt}
      </p>
    </section>
  );
}
