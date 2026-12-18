"use client";

import { useState } from "react";
import { AUCTIONS, DEALERS, MODELS } from "@/data/generate";
import { EXAMPLE_VINS, mockLookup } from "@/data/mockIntake";
import { BASE_DOCS, COUNTERPARTY_LABEL } from "@/domain/checklist";
import { nowStamp, won } from "@/domain/format";
import { canConfirmPurchase, missingPurchaseFields, purchaseNotes, vinProblem, type PurchaseForm } from "@/domain/intake";
import { LOOKUP_LABEL } from "@/domain/labels";
import { inputVat } from "@/domain/rules";
import type { CounterpartyType } from "@/domain/types";
import { useErpStore } from "@/store/erpStore";

// 새 차량 한 대의 매입 등록. 입력하는 동안 중복 VIN, 압류·도난 모의 조회, 매입처별 필수 서류를 바로 보여준다.
export function PurchaseDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: string, message: string) => void }) {
  const { vehicles, today, registerPurchase } = useErpStore();
  const [f, setF] = useState<PurchaseForm>({
    vin: "",
    model: MODELS[1],
    year: 2020,
    counterpartyType: "dealer",
    counterpartyName: DEALERS[0],
    paymentMethod: "transfer",
    amount: 22_000_000,
    purchasedAt: today,
    taxInvoice: "pending",
    docs: [...BASE_DOCS.dealer],
  });
  const [retriedVin, setRetriedVin] = useState("");
  const [error, setError] = useState("");
  const set = (patch: Partial<PurchaseForm>) => {
    setF((x) => ({ ...x, ...patch }));
    setError("");
  };

  const vinErr = vinProblem(f.vin, vehicles);
  const lookup = f.vin && !vinErr ? mockLookup(f.vin, nowStamp(today), retriedVin === f.vin) : null;
  const gate = lookup ? canConfirmPurchase(lookup.result) : null;
  const missing = missingPurchaseFields(f);
  const canConfirm = !vinErr && !!gate?.ok && !missing.length;
  const required = BASE_DOCS[f.counterpartyType];
  const lacking = required.filter((d) => !f.docs.includes(d));
  const dupExample = vehicles[1]?.vin ?? "";

  const setType = (t: CounterpartyType) =>
    set({
      counterpartyType: t,
      counterpartyName: t === "dealer" ? DEALERS[0] : t === "auction" ? AUCTIONS[0] : "",
      docs: [...BASE_DOCS[t]],
    });

  const submit = () => {
    const res = registerPurchase(f, retriedVin === f.vin);
    if (!res.ok) return setError(res.message);
    onDone(res.id!, res.message);
  };

  const input = "mt-1 w-full rounded border border-slate-300 px-2 py-1.5";

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-semibold">매입 등록</h2>
        <p className="mt-1 text-sm text-slate-600">VIN을 넣으면 중복 여부와 압류·도난 조회 결과가 바로 나옵니다. 확정하면 인보이스 작성으로 이어집니다.</p>

        {/* 1. VIN과 조회 */}
        <section className="mt-5">
          <div className="flex items-end justify-between">
            <label className="block flex-1 text-sm">
              <span className="text-slate-600">VIN (17자리)</span>
              <input
                value={f.vin}
                onChange={(e) => set({ vin: e.target.value.toUpperCase().trim() })}
                placeholder="예: KMHL341CBRA500123"
                className={`${input} font-mono ${vinErr ? "border-red-400" : ""}`}
              />
            </label>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-slate-500">예시 VIN</span>
            {(
              [
                ["정상", EXAMPLE_VINS.normal],
                ["도난", EXAMPLE_VINS.stolen],
                ["조회 실패", EXAMPLE_VINS.timeout],
                ["중복 (V-002)", dupExample],
              ] as const
            ).map(([label, vin]) => (
              <button key={label} onClick={() => set({ vin })} className="rounded border border-slate-300 px-2 py-0.5 hover:bg-slate-50">
                {label}
              </button>
            ))}
          </div>

          {vinErr && <p className="mt-2 rounded bg-red-50 px-3 py-2 text-sm text-red-700">⚠ {vinErr}</p>}
          {lookup && (
            <div
              className={`mt-2 rounded px-3 py-2 text-sm ${
                lookup.result === "stolen"
                  ? "bg-red-50 text-red-800"
                  : lookup.result === "timeout"
                    ? "bg-slate-100 text-slate-700"
                    : lookup.result === "clear"
                      ? "bg-emerald-50 text-emerald-800"
                      : "bg-amber-50 text-amber-800"
              }`}
            >
              <div className="font-medium">
                조회 결과: {LOOKUP_LABEL[lookup.result]} <span className="font-normal text-xs opacity-70">· {lookup.source} · {lookup.checkedAt}</span>
              </div>
              {gate && !gate.ok && <div className="mt-0.5">{gate.reason}</div>}
              {lookup.result === "timeout" && (
                <button onClick={() => setRetriedVin(f.vin)} className="mt-1.5 rounded bg-slate-800 px-3 py-1 text-xs text-white">
                  재조회
                </button>
              )}
            </div>
          )}
        </section>

        {/* 2. 차량·매입 정보 */}
        <section className="mt-5 grid grid-cols-2 gap-3 text-sm">
          <label>
            <span className="text-slate-600">차종</span>
            <select value={f.model} onChange={(e) => set({ model: e.target.value })} className={input}>
              {MODELS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="text-slate-600">연식</span>
            <input type="number" value={f.year} onChange={(e) => set({ year: Number(e.target.value) })} className={input} />
          </label>
          <div>
            <span className="text-slate-600">매입처 유형</span>
            <div className="mt-1 flex gap-1">
              {(["dealer", "auction", "individual"] as CounterpartyType[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setType(t)}
                  className={`flex-1 rounded border px-2 py-1.5 ${f.counterpartyType === t ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300"}`}
                >
                  {COUNTERPARTY_LABEL[t]}
                </button>
              ))}
            </div>
          </div>
          <label>
            <span className="text-slate-600">{f.counterpartyType === "individual" ? "매도인 이름" : "매입처"}</span>
            <input
              list="cp-names"
              value={f.counterpartyName}
              onChange={(e) => set({ counterpartyName: e.target.value })}
              className={input}
            />
            <datalist id="cp-names">
              {(f.counterpartyType === "dealer" ? DEALERS : f.counterpartyType === "auction" ? AUCTIONS : []).map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </label>
          <label>
            <span className="text-slate-600">매입가 (원)</span>
            <input
              type="number"
              step={100000}
              value={f.amount || ""}
              onChange={(e) => set({ amount: Number(e.target.value) })}
              className={input}
            />
            <span className="text-xs text-slate-500">
              {f.amount > 0 && `${won(f.amount)} · 매입세액 ${won(inputVat(f.amount))}`}
            </span>
          </label>
          <label>
            <span className="text-slate-600">매입일 (공급일)</span>
            <input type="date" value={f.purchasedAt} onChange={(e) => set({ purchasedAt: e.target.value })} className={input} />
          </label>
          <div>
            <span className="text-slate-600">결제 수단</span>
            <div className="mt-1 flex gap-1">
              {(
                [
                  ["transfer", "계좌이체"],
                  ["cash", "현금"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => set({ paymentMethod: k })}
                  className={`flex-1 rounded border px-2 py-1.5 ${f.paymentMethod === k ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {f.counterpartyType !== "individual" ? (
            <div>
              <span className="text-slate-600">매입 세금계산서</span>
              <div className="mt-1 flex gap-1">
                {(
                  [
                    ["pending", "월합계 발행 예정"],
                    ["missing", "발행 안 되는 거래"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => set({ taxInvoice: k })}
                    className={`flex-1 rounded border px-2 py-1.5 ${f.taxInvoice === k ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div>
              <span className="text-slate-600">매입 세금계산서</span>
              <div className="mt-1 rounded bg-slate-50 px-2 py-1.5 text-slate-600">해당 없음 (개인 매입 · 중고차 특례)</div>
            </div>
          )}
          {f.counterpartyType !== "individual" && f.taxInvoice === "missing" && (
            <label className="col-span-2">
              <span className="text-slate-600">발행 불가 사유 (회계 확인 요청)</span>
              <input className={input} value={f.missingReason ?? ""}
                placeholder="매입처의 회신 내용과 확인 근거를 입력하세요"
                onChange={(e) => set({ missingReason: e.target.value })} />
            </label>
          )}
        </section>

        <div className="mt-3 space-y-1 text-xs">
          {purchaseNotes(f).map((n) => (
            <p key={n.text} className={`rounded px-3 py-2 ${n.tone === "warn" ? "bg-violet-50 text-violet-800" : "bg-slate-50 text-slate-600"}`}>
              {n.tone === "warn" ? "⚠ " : "ⓘ "}
              {n.text}
            </p>
          ))}
        </div>

        {/* 3. 필수 증빙 */}
        <section className="mt-5 text-sm">
          <div className="font-medium">
            {COUNTERPARTY_LABEL[f.counterpartyType]} 매입 필수 서류{" "}
            <span className="font-normal text-slate-500">
              ({required.length - lacking.length}/{required.length} 첨부)
            </span>
          </div>
          <ul className="mt-2 space-y-1">
            {required.map((d) => (
              <li key={d}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={f.docs.includes(d)}
                    onChange={(e) => set({ docs: e.target.checked ? [...f.docs, d] : f.docs.filter((x) => x !== d) })}
                  />
                  {d} <span className="text-xs text-slate-400">(모의 첨부)</span>
                </label>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">정상 예시 VIN은 첨부 원본과 자동 대조합니다. 그 외 VIN과 추가 첨부는 회계 확인 후 승인할 수 있습니다.</p>
          {lacking.length > 0 && (
            <p className="mt-2 text-xs text-amber-700">빠진 서류({lacking.join(", ")})는 매입 확정 후 &apos;매입 서류 누락&apos;으로 선적이 보류됩니다. 나중에 올려도 됩니다.</p>
          )}
        </section>

        {error && <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">⚠ {error}</div>}

        <div className="mt-6 flex items-center justify-end gap-2">
          {!canConfirm && (
            <span className="mr-auto text-xs text-slate-500">
              {missing.length ? `입력 필요: ${missing.join(", ")}` : vinErr ? "VIN을 고쳐야 확정할 수 있습니다" : gate && !gate.ok ? "조회 결과 때문에 확정할 수 없습니다" : ""}
            </span>
          )}
          <button onClick={onClose} className="rounded-md border border-slate-300 px-4 py-2 text-sm">
            취소
          </button>
          <button onClick={submit} disabled={!canConfirm} className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white disabled:cursor-not-allowed disabled:opacity-40">
            매입 확정
          </button>
        </div>
      </div>
    </div>
  );
}
