"use client";

import Link from "next/link";
import { can } from "@/domain/permissions";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { InvoiceMatch, MatchedInvoice } from "@/components/InvoiceMatch";
import { won } from "@/domain/format";
import { invoiceState } from "@/domain/invoiceMatch";
import { invoiceDueOf, limitUsage } from "@/domain/limit";
import { inputVat } from "@/domain/rules";
import { balances, paymentHold, type PaymentKind } from "@/domain/settlement";
import { matchesQuery } from "@/domain/tableTools";
import type { Vehicle } from "@/domain/types";
import { useErpStore } from "@/store/erpStore";

const money = (value: number | null) => value === null ? "미확정" : value.toLocaleString("ko-KR") + "원";
// 도난 차량은 매출이 '아직 안 정해진' 것이 아니라 생기지 않는다.
const noSale = (v: Vehicle) => (v.lookup.result === "stolen" ? "선적 불가" : null);
const button = "rounded-md border border-slate-300 px-3 py-2 text-xs font-medium hover:bg-slate-50 disabled:opacity-40";
const primary = "rounded-md bg-teal-800 px-3 py-2 text-xs font-medium text-white hover:bg-teal-900 disabled:opacity-40";

export default function SettlementPage() {
  return <Suspense><SettlementRoute /></Suspense>;
}

function SettlementRoute() {
  const q = useSearchParams();
  return <Workspace key={q.toString()} vehicle={q.get("vehicle")} view={q.get("view")} />;
}

function Workspace({ vehicle, view }: { vehicle: string | null; view: string | null }) {
  const { vehicles, approvals, role, settings, receiveInvoices, matchInvoices } = useErpStore();
  // 단건 링크는 매칭이 끝나도 같은 차량의 처리 결과가 남아야 한다.
  const [filter, setFilter] = useState(!vehicle && (view === "conditional" || view === "invoices") ? view : "all");
  const [query, setQuery] = useState(vehicle ?? "");
  const [selected, setSelected] = useState(vehicle);
  const [message, notify] = useState("");
  const [confirming, setConfirming] = useState(false);
  // 정산 화면은 둘 다 볼 수 있고, 세금계산서 매칭·대금 기록 같은 처리는 회계만 한다.
  const editable = can(role, "matchInvoices");
  const approved = new Set(approvals.filter(a => a.type === "conditional").map(a => a.vehicleId));
  const rows = vehicles.filter(v => !v.sample).map(v => {
    const pending = v.purchase.taxInvoice === "pending";
    const conditional = pending && approved.has(v.id);
    const state = invoiceState(v, vehicles);
    const b = balances(v);
    const hold = paymentHold(v);
    const priority = state === "대조 보류" ? 0 : conditional ? 1 : pending ? 2 : b.complete ? 4 : 3;
    return { v, b, hold, state, conditional, priority, pending, vat: pending ? inputVat(v.purchase.amount) : 0 };
  }).sort((a, b) => a.priority - b.priority);
  type Row = typeof rows[number];
  const cards = [
    { key: "payable", label: "매입 미지급금", includes: (r: Row) => r.b.payable > 0, value: (r: Row) => r.b.payable },
    { key: "receivable", label: "매출 미수금", includes: (r: Row) => (r.b.receivable ?? 0) > 0, value: (r: Row) => r.b.receivable ?? 0 },
    { key: "invoices", label: "증빙 미매칭 매입세액", includes: (r: Row) => r.pending, value: (r: Row) => r.vat },
  ];
  const tabs = [
    { key: "all", label: "전체", items: rows },
    { key: "conditional", label: "조건부 승인 미매칭", items: rows.filter(r => r.conditional) },
    { key: "issues", label: "대조 보류", items: rows.filter(r => r.state === "대조 보류") },
  ];
  const card = cards.find(c => c.key === filter);
  // 미지급금 합계에는 남기되, 지금 지급하면 안 되는 금액을 따로 밝힌다.
  const heldPayable = rows.filter(r => r.hold && r.b.payable > 0);
  const heldNote = heldPayable.length
    ? `지급 금지·보류 ${heldPayable.length}대 ${money(heldPayable.reduce((sum, r) => sum + r.b.payable, 0))} 포함`
    : "";
  const tab = tabs.find(t => t.key === filter);
  const filtered = card ? rows.filter(card.includes) : tab?.items ?? rows;
  const visible = filtered.filter(r => matchesQuery(r.v, query));
  const paymentFilter = filter === "payable" || filter === "receivable";
  const invoiceFirst = filter === "conditional" || filter === "invoices" || filter === "issues"
    || (filter === "all" && view === "invoices" && query === vehicle);
  // 전액 기록으로 필터에서 빠져도 사용자가 다른 차량을 선택할 때까지 같은 대상을 유지한다.
  const active = (paymentFilter ? rows : visible).find(r => r.v.id === selected) ?? visible[0];
  const outsideList = active && !visible.includes(active);
  const waiting = visible.filter(r => r.state === "수취 대기");
  const ready = visible.filter(r => r.state === "일치");
  const changeFilter = (key: string) => {
    setFilter(key);
    setQuery("");
    setSelected(null);
    setConfirming(false);
    notify("");
  };
  const readyVat = ready.reduce((sum, r) => sum + r.vat, 0);
  const matchReady = () => {
    setConfirming(false);
    notify(matchInvoices(ready.map(r => r.v.id)).message);
  };
  const emptyText = filter === "conditional" ? "조건부 승인 차량의 세금계산서를 모두 매칭했습니다."
    : filter === "issues" ? "대조 보류 건이 없습니다."
    : filter === "payable" ? "지급할 매입 대금이 없습니다."
    : filter === "receivable" ? "받을 매출 대금이 없습니다."
    : filter === "invoices" ? "미매칭 세금계산서가 없습니다."
    : "해당 차량이 없습니다.";

  const payment = active && (
    <PaymentPanel key={filter + active.v.id} v={active.v} preferReceipt={filter === "receivable"}
      onRecorded={message => {
        setSelected(active.v.id);
        notify(message);
      }} />
  );

  return (
    <div className="space-y-4 text-sm tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">정산 관리</h1>
        <div className="flex gap-4 text-teal-800">
          <Link href="/" className="hover:underline">← {editable ? "내 처리함" : "차량 작업"}</Link>
          <Link href="/control" className="hover:underline">부가세 마감 →</Link>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {cards.map(({ key, label, includes, value }) => (
          <button key={key} onClick={() => changeFilter(key)} aria-pressed={filter === key}
            className="rounded-lg border border-slate-200 bg-white p-4 text-left hover:border-teal-500 aria-pressed:border-teal-700 aria-pressed:bg-teal-50">
            <span className="flex justify-between gap-2 text-slate-600">{label}<span>{rows.filter(includes).length}대 ›</span></span>
            <strong className="mt-1 block text-xl">{money(rows.reduce((sum, r) => sum + value(r), 0))}</strong>
            {key === "payable" && heldNote && <span className="mt-1 block text-xs text-red-700">⛔ {heldNote}</span>}
          </button>
        ))}
      </div>
      {!editable && <p className="rounded-md bg-amber-50 p-3 text-amber-900">영업은 조회만 가능합니다. 대금 기록과 세금계산서 매칭은 회계에서 처리합니다.</p>}
      {message && <p role="status" className="rounded-md bg-teal-50 px-4 py-2 text-teal-900">{message}</p>}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <section className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-1 p-3">
            {tabs.map(t => (
              <button key={t.key} aria-pressed={filter === t.key} onClick={() => changeFilter(t.key)}
                className="rounded-md px-2.5 py-2 text-xs hover:bg-slate-100 aria-pressed:bg-slate-900 aria-pressed:text-white">
                {t.label} {t.items.length}
              </button>
            ))}
            <input type="search" value={query} aria-label="차량 검색" placeholder="차량 ID · 차종 · 거래처"
              className="ml-auto w-48 rounded-md border border-slate-300 px-3 py-2 text-xs"
              onChange={e => { setQuery(e.target.value); setSelected(null); setConfirming(false); notify(""); }} />
          </div>
          <div className="flex min-h-[3.25rem] flex-wrap items-center gap-2 border-y border-slate-200 px-3 py-2 text-xs">
            <span className="mr-auto font-medium">{query ? "검색 결과" : card?.label ?? tab?.label} · {visible.length}대</span>
            {editable && !paymentFilter && visible.length > 1 && !confirming && <>
              {waiting.length > 0 && (
                <button className={button}
                  onClick={() => notify(receiveInvoices(waiting.map(r => r.v.id)).message)}>
                  수취 자료 {waiting.length}건 불러오기 (모의)
                </button>
              )}
              <button className={primary} disabled={!ready.length} onClick={() => setConfirming(true)}>일치 {ready.length}건 일괄 매칭</button>
            </>}
          </div>
          {confirming && (
            <div role="alertdialog" aria-label="일괄 매칭 확인" className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              <span className="mr-auto">일치 <b>{ready.length}건</b> (매입세액 {won(readyVat)})을 매칭할까요? 보류 건은 그대로 남습니다.</span>
              <button className={button + " bg-white"} onClick={() => setConfirming(false)}>취소</button>
              <button className={primary} disabled={!ready.length} onClick={matchReady}>매칭 확정</button>
            </div>
          )}
          <div key={filter + query} className="max-h-[55vh] overflow-auto">
            <table className="w-full whitespace-nowrap text-right text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-600">
                <tr><th className="p-3 text-left">차량 / 매입처</th><th className="px-2">미지급금</th><th className="px-2">미수금</th><th className="px-3">세금계산서</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visible.map(({ v, state, b, hold, conditional }) => (
                  <tr key={v.id} onClick={() => { setSelected(v.id); notify(""); }} aria-selected={active?.v.id === v.id}
                    className="cursor-pointer hover:bg-slate-50 aria-selected:bg-teal-50 aria-selected:shadow-[inset_3px_0_0_#0f766e]">
                    <td className="px-3 py-2 text-left">
                      <button className="font-semibold hover:underline">{v.id} · {v.model}</button>
                      <div className="mt-0.5 text-slate-500">{v.purchase.counterpartyName}{conditional && <span className="ml-2 text-amber-800">조건부 승인</span>}</div>
                    </td>
                    <td className="px-2">
                      {money(b.payable)}
                      {hold && b.payable > 0 && <div className="mt-0.5 font-semibold text-red-700">{hold.stop === "forbidden" ? "지급 금지" : "지급 보류"}</div>}
                    </td>
                    <td className="px-2">{noSale(v) ?? money(b.receivable)}</td>
                    <td className="px-3"><span className={state === "대조 보류" ? "font-semibold text-red-700" : state === "일치" ? "font-semibold text-teal-700" : "text-slate-600"}>{state}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visible.length === 0 && (
              <div className="space-y-2 p-10 text-center text-slate-500">
                <p>{query ? "검색 결과가 없습니다." : emptyText}</p>
                <p className="flex justify-center gap-4">
                  <button className="text-teal-800 underline" onClick={() => changeFilter("all")}>전체 보기</button>
                  {editable && <Link href="/" className="text-teal-800 underline">내 처리함으로</Link>}
                </p>
              </div>
            )}
          </div>
        </section>
        {active && <aside className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="flex flex-wrap items-center justify-between gap-1 font-semibold">{active.v.id} · {active.v.model}
            {active.b.complete && <span className="text-xs text-teal-800">대금 정산 완료</span>}
          </h2>
          {outsideList && (
            <p className="rounded bg-teal-50 px-3 py-2 text-xs text-teal-900">
              {filter === "payable" ? "지급" : "입금"}을 완료해 목록에서 빠졌습니다. 다른 차량은 목록에서 선택하세요.
            </p>
          )}
          {!invoiceFirst && payment}
          <div className={invoiceFirst ? "space-y-2" : "space-y-2 border-t border-slate-200 pt-4"}>
            <h3 className="flex justify-between font-semibold">매입 세금계산서 <span>{active.state}</span></h3>
            {active.v.purchase.taxInvoice === "pending" ? <>
              <p className="text-xs text-slate-600">매입세액 {won(active.vat)} · 수취 기한 {invoiceDueOf(active.v)}</p>
              {active.conditional && <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">조건부 승인 건입니다. 매칭하면 한도 {won(active.vat)}이 복구됩니다.</p>}
              <InvoiceMatch v={active.v} notify={m => {
                // 정정본을 받으면 대조 보류 목록을 벗어나도 같은 차량에서 매칭을 이어간다.
                if (filter === "issues") setFilter("invoices");
                setSelected(active.v.id);
                notify(m);
              }} />
            </> : active.v.purchase.taxInvoice === "verified" && <MatchedInvoice v={active.v} />}
          </div>
          <div className="flex justify-between border-t border-slate-200 pt-3 text-xs text-slate-600">
            <span>조건부 승인 잔여 한도</span><b>{won(limitUsage(vehicles, approvals, settings).available)}</b>
          </div>
          {invoiceFirst && <div className="border-t border-slate-200 pt-4">{payment}</div>}
        </aside>}
      </div>
    </div>
  );
}

function PaymentPanel({ v, preferReceipt, onRecorded }: {
  v: Vehicle;
  preferReceipt: boolean;
  onRecorded: (message: string) => void;
}) {
  const { role, recordPayment } = useErpStore();
  const b = balances(v);
  const hold = paymentHold(v);
  const canPay = b.payable > 0 && !hold;
  const [kind, setKind] = useState<PaymentKind>(canPay && !preferReceipt ? "paid" : "received");
  const [input, setInput] = useState("");
  const paying = kind === "paid";
  const left = (paying ? b.payable : b.receivable) ?? 0;
  const amount = Number(input);
  const valid = /^\d+$/.test(input) && Number.isSafeInteger(amount) && amount > 0 && amount <= left;
  return (
    <div className="space-y-3 text-xs">
      <h3 className="text-sm font-semibold">대금 정산</h3>
      <div className="space-y-1">
        <p>매입 · {v.purchase.counterpartyName}</p>
        <p>매출 · {v.sale.buyer || "미확정"} {b.sale !== null && (v.sale.domesticClaim ? "(부가세 포함)" : "(원화 환산)")}</p>
      </div>
      <table className="w-full text-right">
        <thead className="text-slate-500"><tr><th></th><th>거래액</th><th>누계</th><th>잔액</th></tr></thead>
        <tbody>
          <tr><th className="py-1 text-left">지급</th><td>{money(v.purchase.amount)}</td><td>{money(b.paid)}</td><td className="font-semibold">{money(b.payable)}</td></tr>
          <tr><th className="py-1 text-left">입금</th><td>{noSale(v) ?? money(b.sale)}</td><td>{money(b.received)}</td><td className="font-semibold">{noSale(v) ?? money(b.receivable)}</td></tr>
        </tbody>
      </table>
      {hold && (
        <div role="alert" className="space-y-1 rounded-md border border-red-200 bg-red-50 p-3 text-red-900">
          <p className="font-semibold">⛔ {hold.title}</p>
          <p>{hold.detail}</p>
          {hold.notes.map(n => <p key={n}>· {n}</p>)}
        </div>
      )}
      {can(role, "recordPayment") && (canPay || (b.receivable ?? 0) > 0) && (
        <form className="space-y-2 rounded-md bg-slate-50 p-3" onSubmit={e => {
          e.preventDefault();
          if (!valid) return;
          const result = recordPayment(v.id, kind, amount);
          onRecorded(result.message);
          if (result.ok) {
            setInput("");
            if (amount === left && (paying || canPay)) setKind(paying ? "received" : "paid");
          }
        }}>
          <div className="flex items-center gap-1">
            {(["paid", "received"] as const).map(k => (
              <button key={k} type="button" aria-pressed={kind === k} disabled={!(k === "paid" ? canPay : b.receivable)}
                title={k === "paid" && hold ? hold.title : undefined}
                className="rounded px-2.5 py-1.5 aria-pressed:bg-slate-900 aria-pressed:text-white disabled:opacity-40"
                onClick={() => { setKind(k); setInput(""); }}>{k === "paid" ? "매입 지급" : "매출 입금"}</button>
            ))}
            <button type="button" className="ml-auto text-teal-800 underline" onClick={() => setInput(String(left))}>잔액 전액</button>
          </div>
          <div className="flex gap-2">
            <input aria-label="기록 금액(원)" inputMode="numeric" placeholder="금액 입력 (원)"
              value={/^\d+$/.test(input) ? Number(input).toLocaleString("ko-KR") : input}
              className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 text-right"
              onChange={e => setInput(e.target.value.replaceAll(",", "").trim())} />
            <button className={primary} disabled={!valid}>{paying ? "지급" : "입금"} 기록</button>
          </div>
          {input && <p className={valid ? "text-slate-600" : "text-red-700"}>{valid ? `기록 후 잔액 ${money(left - amount)}` : `${money(left)} 이내의 양의 정수를 입력하세요.`}</p>}
          <p className="text-slate-500">실제 이체 없이 대금만 기록합니다. 증빙은 별도로 매칭하세요.</p>
        </form>
      )}
    </div>
  );
}
