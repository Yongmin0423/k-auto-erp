"use client";

import { useEffect, useMemo, useState } from "react";
import { useBoard } from "@/components/useBoard";
import { VehicleDrawer } from "@/components/VehicleDrawer";
import { COUNTERPARTY_LABEL } from "@/domain/checklist";
import { won } from "@/domain/format";
import { OWNER_LABEL } from "@/domain/labels";
import {
  EVIDENCE_ROWS,
  matrixTotals,
  SALE_COLUMNS,
  unbalanceMatrix,
  type CellTone,
  type MatrixCell,
} from "@/domain/matrix";
import { useErpStore } from "@/store/erpStore";

const TONE: Record<CellTone, { label: string; cls: string; active: string }> = {
  ok: { label: "✅ 짝이 맞음", cls: "border-emerald-200 bg-emerald-50/50", active: "ring-emerald-500" },
  watch: { label: "🟠 공제 보류·제외", cls: "border-amber-200 bg-amber-50/60", active: "ring-amber-500" },
  conflict: { label: "🔴 매입·매출 어긋남", cls: "border-red-200 bg-red-50/60", active: "ring-red-500" },
  unconfirmed: { label: "대조 대기", cls: "border-slate-300 bg-slate-50", active: "ring-slate-500" },
};

// 신고·통제 › 매입·매출 대조. 매입 증빙(행) × 매출 유형(열)으로 200대를 나눠 어느 조합에 몇 대, 얼마가 걸렸는지 본다.
// 칸을 누르면 그 칸의 차량이 아래에 나오고, 차량을 누르면 부가세 마감 탭처럼 화면을 옮기지 않고 오른쪽에 상세가 열린다.
export function UnbalanceMatrix() {
  const settings = useErpStore((s) => s.settings);
  const vehicles = useErpStore((s) => s.vehicles);
  const { rows } = useBoard();
  const cells = useMemo(
    () => unbalanceMatrix(vehicles, settings, new Map(rows.map((r) => [r.v.id, r.e]))),
    [vehicles, settings, rows],
  );
  const totals = matrixTotals(cells);
  const [picked, setPicked] = useState<Pick<MatrixCell, "row" | "col"> | null>(null);
  const sel = cells.find((c) => c.items.length && c.row === picked?.row && c.col === picked.col)
    ?? cells.find((c) => c.tone === "conflict") ?? cells.find((c) => c.items.length) ?? cells[0];
  const [openId, setOpenId] = useState<string | null>(null);
  const openRow = rows.find((r) => r.v.id === openId);
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <div className="flex items-start gap-4">
    <section className="min-w-0 flex-1 space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-lg font-semibold">매입·매출 대조</h2>
        <p className="mt-1 text-sm text-slate-600">
          <b>매입 증빙</b>과 <b>매출 유형</b>을 대조합니다. 칸을 누르면 아래 목록에서 결제 수단과 담당자를 확인할 수 있습니다.
          매출 미확정 차량은 매입세액만 집계합니다.
        </p>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <Stat label={`전체 ${totals.vehicles}대 · 매출 미확정 ${totals.unconfirmed}대`} value={`대조 ${totals.vehicles - totals.unconfirmed}대`} />
          <Stat label="매입·매출 어긋남" value={`${totals.conflictVehicles}대`} tone="red" />
          <Stat label="매출 유형 충돌·국내 정정 검토액" value={won(totals.saleAmount)} tone="red" />
          <Stat label="매입세액 · 증빙 미매칭, 발급 불가 검토 및 공제 제외" value={won(totals.purchaseAmount)} tone="amber" />
        </dl>
        <p className="mt-2 text-xs text-slate-600">도난 차량 공제 보류액과 중고차 특례 판정 대기액은 부가세 마감에서 별도로 집계합니다.</p>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[620px] table-fixed text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left">
              <th className="w-[23%] px-4 py-2 font-medium text-slate-600">매입 증빙 ＼ 매출 유형</th>
              {SALE_COLUMNS.map((c) => (
                <th key={c.key} className="px-4 py-2 font-medium text-slate-600">{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {EVIDENCE_ROWS.map((r) => (
              <tr key={r.key} className="border-b border-slate-100 last:border-0">
                <th className="px-4 py-3 text-left align-top font-medium">
                  {r.label}
                  <div className="text-xs font-normal text-slate-500">{r.sub}</div>
                </th>
                {SALE_COLUMNS.map((c) => {
                  const cell = cells.find((x) => x.row === r.key && x.col === c.key)!;
                  return (
                    <td key={c.key} className="p-2 align-top">
                      <Cell cell={cell} active={cell === sel} onPick={() => setPicked({ row: r.key, col: c.key })} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <CellVehicles cell={sel} openId={openId} onOpen={setOpenId} />
    </section>
      {openRow && (
        <div className="sticky top-4">
          <VehicleDrawer key={openRow.v.id} row={openRow} onClose={() => setOpenId(null)} notify={setToast} />
        </div>
      )}
      {toast && <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">{toast}</div>}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "red" | "amber" }) {
  const color = tone === "red" ? "text-red-700" : tone === "amber" ? "text-amber-800" : "text-slate-900";
  return (
    <div className="rounded-md border border-slate-200 px-3 py-2">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`mt-0.5 text-base font-semibold tabular-nums ${color}`}>{value}</dd>
    </div>
  );
}

function Cell({ cell, active, onPick }: { cell: MatrixCell; active: boolean; onPick: () => void }) {
  if (!cell.items.length) {
    return <div className="rounded-md border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-400">해당 차량 없음</div>;
  }
  const t = TONE[cell.tone];
  return (
    <button
      onClick={onPick}
      aria-pressed={active}
      className={`w-full rounded-md border px-3 py-2 text-left hover:brightness-[0.98] ${t.cls} ${active ? `ring-2 ${t.active}` : ""}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="whitespace-nowrap text-xl font-semibold tabular-nums">{cell.items.length}대</span>
        <span className="whitespace-nowrap text-xs">{t.label}</span>
      </div>
      {cell.lines.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-xs">
          {cell.lines.map((l) => (
            <li key={l.title} className="flex flex-wrap justify-between gap-x-2">
              <span>
                <span className="text-slate-500">{l.side === "sale" ? "매출" : "매입"} · </span>
                {l.title} {l.count}대
              </span>
              {l.amount > 0 && <span className="shrink-0 tabular-nums">{won(l.amount)}</span>}
            </li>
          ))}
        </ul>
      )}
      {cell.stolen.count > 0 && (
        // 증빙과 매출 유형은 짝이 맞아 칸 색은 그대로 두되, 부가세 마감에서 공제 보류한 도난 차량을 숨기지 않는다
        <p className="mt-1 flex flex-wrap justify-between gap-x-2 text-xs text-slate-600">
          <span>그중 도난 {cell.stolen.count}대 · 선적 불가, 매입세액 공제 보류</span>
          <span className="shrink-0 tabular-nums">{won(cell.stolen.amount)}</span>
        </p>
      )}
    </button>
  );
}

function CellVehicles({ cell, openId, onOpen }: { cell: MatrixCell; openId: string | null; onOpen: (id: string) => void }) {
  const row = EVIDENCE_ROWS.find((r) => r.key === cell.row)!;
  const col = SALE_COLUMNS.find((c) => c.key === cell.col)!;
  // 어긋난 차량, 공제 보류·제외 차량, 정상 차량 순
  const items = [...cell.items].sort(
    (a, b) =>
      Number(!!b.sale.length) - Number(!!a.sale.length) ||
      Number(!!b.purchase.length) - Number(!!a.purchase.length) ||
      Number(!!b.stolenHold) - Number(!!a.stolenHold) ||
      a.v.id.localeCompare(b.v.id),
  );
  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-4 py-3 text-sm">
        <b>{row.label} × {col.label}</b> · {cell.items.length}대
        {cell.saleAmount > 0 && <span className="text-red-700"> · 매출세액 {won(cell.saleAmount)}</span>}
        {cell.purchaseAmount > 0 && <span className="text-amber-800"> · 매입세액 {won(cell.purchaseAmount)}</span>}
      </div>
      <div className="max-h-[420px] overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="w-[110px] px-4 py-2 font-medium">차량</th>
              <th className="px-4 py-2 font-medium">매입 → 매출</th>
              <th className="px-4 py-2 font-medium">걸린 세액 · 담당</th>
            </tr>
          </thead>
          <tbody>
            {items.map(({ v, sale, purchase, domesticConfirmed, stolenHold, unconfirmedReason }) => (
              <tr
                key={v.id}
                onClick={() => onOpen(v.id)}
                className={`cursor-pointer border-t border-slate-100 align-top hover:bg-slate-50 ${openId === v.id ? "bg-slate-100" : ""}`}
              >
                <td className="px-4 py-2">
                  <span className="font-medium text-slate-900">{v.id}</span>
                  <div className="text-xs text-slate-500">{v.model}</div>
                </td>
                <td className="px-4 py-2 text-xs">
                  <div>
                    <span className="text-slate-500">매입</span> {v.purchase.counterpartyName}({COUNTERPARTY_LABEL[v.purchase.counterpartyType]}) · {won(v.purchase.amount)} · {v.purchase.paymentMethod === "cash" ? "현금" : "계좌이체"}
                  </div>
                  <div>
                    <span className="text-slate-500">매출</span>{" "}
                    {unconfirmedReason ?? `${v.sale.buyer}(${v.sale.buyerCountry}) · ${won(v.sale.amountKrw)}`}
                  </div>
                </td>
                <td className="px-4 py-2 text-xs">
                  {sale.map((i) => <Issue key={i.code} side="매출" title={i.title} amount={i.amount} owner={OWNER_LABEL[i.owner]} tone="red" />)}
                  {domesticConfirmed && <div className="text-slate-600">매출 · 국내 매출 확정 (회계 확인)</div>}
                  {purchase.map((i) => <Issue key={i.code} side="매입" title={i.title} amount={i.amount} owner={OWNER_LABEL[i.owner]} tone="amber" />)}
                  {stolenHold > 0 && <div className="text-slate-700">매입 · 도난 차량 · 공제 보류 {won(stolenHold)} · 매입 취소 예정</div>}
                  {unconfirmedReason && <div className="text-slate-600">매출 · 대조 대기 · 담당 {v.sale.domesticClaim ? "회계" : "영업"}</div>}
                  {!unconfirmedReason && !sale.length && !domesticConfirmed && !purchase.length && !stolenHold && <span className="text-slate-400">짝이 맞음</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Issue({ side, title, amount, owner, tone }: { side: string; title: string; amount?: number; owner: string; tone: "red" | "amber" }) {
  return (
    <div className={tone === "red" ? "text-red-800" : "text-amber-900"}>
      <span className="text-slate-500">{side} · </span>
      {title}
      {amount ? ` · ${won(amount)}` : ""}
      <span className="text-slate-500"> · 담당 {owner}</span>
    </div>
  );
}
