"use client";

import { ReasonDialog } from "./ReasonDialog";
import { can } from "@/domain/permissions";
import { useState } from "react";
import { BUYERS, RATE } from "@/data/generate";
import { COUNTERPARTY_LABEL } from "@/domain/checklist";
import { usd, won } from "@/domain/format";
import { invoiceProblems, marginOf, type FieldProblem, type InvoiceDraft } from "@/domain/intake";
import { SALE_TYPE_LABEL } from "@/domain/labels";
import type { Vehicle } from "@/domain/types";
import { useErpStore } from "@/store/erpStore";
import { Vin } from "./Vin";

// 새로 매입한 차량의 인보이스 작성 → 수출신고 결과. 상세 패널 안에서 매입 자료와 나란히 보여준다.
export function InvoiceSection({ v, notify }: { v: Vehicle; notify: (m: string) => void }) {
  const { role, saveInvoice, loadDeclaration } = useErpStore();
  // 인보이스 초안을 고칠 수 있는지. 아래 입력칸 전체를 이 값으로 잠근다.
  const sales = can(role, "saveInvoice");

  if (v.stage === "declarationWait") {
    return (
      <section className="rounded-lg border border-slate-300 bg-slate-50 p-3">
        <div className="font-medium">② 인보이스 확정 · 수출신고 대기</div>
        <p className="mt-1 text-xs text-slate-600">
          {v.sale.buyer} ({v.sale.buyerCountry}) · {usd(v.sale.amountUsd)} ≈ {won(v.sale.amountKrw)} · VIN <Vin value={v.sale.invoiceVin} reference={v.vin} /> ·{" "}
          {SALE_TYPE_LABEL[v.sale.saleType]}
        </p>
        <p className="mt-1 text-xs text-slate-600">관세사의 수리 결과가 들어오면 신고서의 VIN·바이어를 인보이스와 대조합니다. 대조가 끝나야 선적 승인과 매출 집계에 들어갑니다.</p>
        {can(role, "loadDeclaration") && (
          <button
            onClick={() => notify(loadDeclaration(v.id).message)}
            className="mt-2 rounded bg-slate-900 px-3 py-1.5 text-xs text-white"
          >
            모의 수출신고 결과 불러오기
          </button>
        )}
      </section>
    );
  }
  return <InvoiceForm key={v.id} v={v} sales={sales} notify={notify} save={saveInvoice} />;
}

function InvoiceForm({
  v,
  sales,
  notify,
  save,
}: {
  v: Vehicle;
  sales: boolean;
  notify: (m: string) => void;
  save: (id: string, d: InvoiceDraft, confirm: boolean) => { ok: boolean; message: string };
}) {
  const [d, setD] = useState<InvoiceDraft>({
    buyer: v.sale.buyer,
    buyerCountry: v.sale.buyerCountry,
    invoiceVin: v.sale.invoiceVin || v.vin,
    amountUsd: v.sale.amountUsd,
    saleType: v.sale.saleType,
    domesticDraft: v.sale.domesticDraft,
  });
  const domestic = d.domesticDraft;
  const claimDomestic = useErpStore((s) => s.claimDomestic);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const problems = invoiceProblems(v, d);
  const conflicts = problems.filter((p) => p.kind === "conflict");
  const at = (field: FieldProblem["field"]) => problems.filter((p) => p.field === field);
  const set = (patch: Partial<InvoiceDraft>) => {
    setD((x) => ({ ...x, ...patch }));
    setError("");
  };
  const { krw, margin } = marginOf(v, d.amountUsd || 0, RATE);
  const input = "w-full rounded border border-slate-300 px-2 py-1 text-xs disabled:bg-slate-50";

  const problemsAt = (field: FieldProblem["field"]) => (
    <>
      {at(field).map((p) =>
        p.kind === "required" ? (
          <div key={p.cause} className="mt-1 text-[11px] text-slate-500">
            · {p.cause}
          </div>
        ) : (
          <div key={p.cause} className="mt-1 rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-800">
            <div>
              <b>원인</b> {p.cause}
            </div>
            <div>
              <b>제한</b> {p.restricted}
            </div>
            {sales && p.fix && (
              <button onClick={() => set(p.fix!)} className="mt-1 rounded bg-red-700 px-2 py-0.5 text-white">
                {p.fixLabel}
              </button>
            )}
          </div>
        ),
      )}
    </>
  );

  return (
    <section className="rounded-lg border border-sky-200 bg-sky-50/50 p-3">
      <div className="font-medium">{domestic ? "② 국내 판매 내역 작성" : "② 인보이스 작성"}</div>
      <p className="mt-0.5 text-xs text-slate-600">
        {domestic ? "회계가 국내 매출을 확인하면 수출 선적 대상에서 제외됩니다." : "매입 자료와 비교해 작성하세요. 미완성 초안도 저장할 수 있습니다."}
      </p>
      {v.sale.domesticRejected && (
        <p className="mt-2 rounded bg-red-50 p-2 text-xs text-red-800">회계 반려 · {v.sale.domesticRejected.reason}</p>
      )}

      <table className="mt-2 w-full table-fixed text-xs">
        <thead className="text-slate-500">
          <tr>
            <th className="w-14 py-1 text-left font-normal">항목</th>
            <th className="w-[38%] py-1 text-left font-normal">매입 자료</th>
            <th className="py-1 text-left font-normal">인보이스 초안</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-sky-100 align-top">
          <tr>
            <td className="py-1.5 text-slate-500">VIN</td>
            <td className="py-1.5 font-mono">{v.vin}</td>
            <td className="py-1.5">
              <input
                disabled={!sales}
                value={d.invoiceVin}
                onChange={(e) => set({ invoiceVin: e.target.value.toUpperCase().trim() })}
                className={`${input} font-mono ${at("invoiceVin").some((p) => p.kind === "conflict") ? "border-red-400 text-red-700" : ""}`}
              />
              {problemsAt("invoiceVin")}
            </td>
          </tr>
          <tr>
            <td className="py-1.5 text-slate-500">상대방</td>
            <td className="py-1.5">
              {v.purchase.counterpartyName} ({COUNTERPARTY_LABEL[v.purchase.counterpartyType]})
            </td>
            <td className="py-1.5">
              {domestic ? (
                <input aria-label="국내 매수인" placeholder="국내 매수인" disabled={!sales} className={input}
                  value={domestic.buyer} onChange={(e) => set({ domesticDraft: { ...domestic, buyer: e.target.value } })} />
              ) : (
                <select
                  disabled={!sales}
                  value={d.buyer}
                  onChange={(e) => {
                    const b = BUYERS.find(([n]) => n === e.target.value);
                    set({ buyer: b?.[0] ?? "", buyerCountry: b?.[1] ?? "" });
                  }}
                  className={input}
                >
                  <option value="">바이어 선택</option>
                  {BUYERS.map(([n, c]) => (
                    <option key={n} value={n}>
                      {n} ({c})
                    </option>
                  ))}
                </select>
              )}
              {problemsAt("buyer")}
            </td>
          </tr>
          <tr>
            <td className="py-1.5 text-slate-500">금액</td>
            <td className="py-1.5">
              {won(v.purchase.amount)}
              <div className="text-slate-500">매입일 {v.purchase.purchasedAt}</div>
            </td>
            <td className="py-1.5">
              {domestic ? (
                <>
                  <label className="text-slate-600">공급가액 (원 · 부가세 별도)
                    <input disabled={!sales} type="number" min={1} step={1} className={input}
                      value={domestic.amountKrw || ""}
                      onChange={(e) => set({ domesticDraft: { ...domestic, amountKrw: Number(e.target.value) } })} />
                  </label>
                  {domestic.amountKrw > 0 && <p className="mt-1 text-slate-600">매출세액 {won(Math.round(domestic.amountKrw / 10))}</p>}
                  {problemsAt("domesticDraft")}
                </>
              ) : (
                <>
                  <div className="flex items-center gap-1">
                    <input
                      disabled={!sales}
                      type="number"
                      step={10}
                      value={d.amountUsd || ""}
                      onChange={(e) => set({ amountUsd: Number(e.target.value) })}
                      className={input}
                    />
                    <span className="text-slate-500">USD</span>
                  </div>
                  {d.amountUsd > 0 && (
                    <div className="mt-1 text-slate-600">
                      ≈ {won(krw)} (환율 {RATE.toLocaleString("ko-KR")}) · 마진{" "}
                      <span className={margin < 0 ? "text-red-600" : "text-emerald-700"}>{won(margin)}</span>
                    </div>
                  )}
                  {problemsAt("amountUsd")}
                </>
              )}
            </td>
          </tr>
          <tr>
            <td className="py-1.5 text-slate-500">유형</td>
            <td className="py-1.5">{v.purchase.deductionMethod === "usedCarSpecial" ? "중고차 특례 공제" : "일반 매입세액공제"}</td>
            <td className="py-1.5">
              <div className="text-slate-500">{domestic ? "국내 판매 · 회계 확인 필요" : "계약: 해외 바이어 직접수출"}</div>
              <div className="mt-1 flex gap-1">
                {(["zeroRateExport", "domesticTaxable"] as const).map((k) => (
                  <button
                    key={k}
                    disabled={!sales}
                    onClick={() => set({ saleType: k, domesticDraft: k === "zeroRateExport" ? undefined : domestic })}
                    className={`flex-1 rounded border px-1.5 py-1 ${
                      d.saleType === k
                        ? k === "domesticTaxable" && !domestic
                          ? "border-red-500 bg-red-600 text-white"
                          : "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-300 bg-white"
                    }`}
                  >
                    {SALE_TYPE_LABEL[k]}
                  </button>
                ))}
              </div>
              {problemsAt("saleType")}
            </td>
          </tr>
        </tbody>
      </table>

      {sales && d.saleType === "domesticTaxable" && !domestic && (
        <button className="mt-2 w-full rounded border border-sky-300 bg-white px-3 py-2 text-xs font-medium text-sky-900"
          onClick={() => set({ domesticDraft: { buyer: "", amountKrw: 0 } })}>
          국내 판매가 맞음 → 국내 매수인·공급가액 입력
        </button>
      )}
      {asking && domestic && (
        <ReasonDialog title="국내 판매 확인 요청"
          description={`${domestic.buyer} · 공급가액 ${won(domestic.amountKrw)} · 수출 선적 보류`}
          suggestions={["국내 딜러와 매매계약 체결", "수출 계약 취소 후 국내 판매로 변경"]}
          confirmLabel="사유 제출 및 확인 요청" onClose={() => setAsking(false)}
          onConfirm={(reason) => {
            const result = claimDomestic(v.id, reason, d);
            setAsking(false);
            if (!result.ok) return setError(result.message);
            notify(result.message);
          }} />
      )}
      {error && <div className="mt-2 rounded bg-red-50 p-2 text-xs text-red-800">⚠ {error}</div>}

      {sales ? (
        <div className="mt-3 flex items-center justify-end gap-2">
          <span className="mr-auto text-[11px] text-slate-500">
            {conflicts.length ? `오류 ${conflicts.length}개를 고쳐야 확정됩니다` : problems.length ? `빈 칸 ${problems.length}개` : domestic ? "사유를 입력해 요청하세요" : "확정할 수 있습니다"}
          </span>
          <button
            onClick={() => notify(save(v.id, d, false).message)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs"
          >
            초안 저장
          </button>
          <button
            disabled={problems.length > 0}
            onClick={() => {
              if (domestic) return setAsking(true);
              const res = save(v.id, d, true);
              if (!res.ok) return setError(res.message);
              notify(res.message);
            }}
            className="rounded bg-slate-900 px-3 py-1.5 text-xs text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            {domestic ? (v.sale.domesticRejected ? "회계 재요청" : "회계 확인 요청") : "인보이스 확정"}
          </button>
        </div>
      ) : (
        <p className="mt-2 text-xs text-slate-500">영업이 인보이스를 작성하고 있습니다.</p>
      )}
    </section>
  );
}
