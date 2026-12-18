"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { dday, won } from "@/domain/format";
import { exceptionsCsv, PERIOD, vatClose, type CardKey, type CardLine } from "@/domain/vatClose";
import { useErpStore } from "@/store/erpStore";
import { useBoard } from "./useBoard";
import { VehicleDrawer } from "./VehicleDrawer";

const full = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const CARD_TONE: Record<CardKey, string> = {
  deductible: "text-slate-900",
  pending: "text-amber-700",
  excluded: "text-violet-700",
  r2: "text-red-700",
};

// 부가세 마감: 회계의 기본 화면. 차량을 하나씩 보지 않고, 신고 전에 무엇이 끝나야 하는지와 금액을 본다.
export function VatClosePanel() {
  const vehicles = useErpStore((s) => s.vehicles);
  const approvals = useErpStore((s) => s.approvals);
  const settings = useErpStore((s) => s.settings);
  const timeline = useErpStore((s) => s.timeline);
  const settingsLog = useErpStore((s) => s.settingsLog);
  const today = useErpStore((s) => s.today);

  const c = useMemo(() => vatClose(vehicles, approvals, settings, timeline, settingsLog, today), [vehicles, approvals, settings, timeline, settingsLog, today]);
  const { sales, purchase } = c;
  const { rows } = useBoard();

  // 금액 → 원거래 → 차량 상세. 차량을 찾으러 차량 작업 화면으로 돌아가지 않는다.
  const [card, setCard] = useState<CardKey | null>(null);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const openRow = rows.find((r) => r.v.id === openId);

  // 처리하면 같은 자리에서 금액이 어떻게 바뀌었는지 보여준다 (렌더 중 이전 값과 비교)
  const totals = c.cards.map((x) => x.amount).join("|");
  const [prev, setPrev] = useState({ totals, cards: c.cards });
  const [change, setChange] = useState("");
  if (prev.totals !== totals) {
    const diffs = c.cards
      .map((x, i) => ({ x, before: prev.cards[i]?.amount ?? x.amount }))
      .filter(({ x, before }) => x.amount !== before)
      .map(({ x, before }) => `${x.label} ${won(before)} → ${won(x.amount)}`);
    setPrev({ totals, cards: c.cards });
    setChange(diffs.join(" · "));
  }

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const pick = (k: CardKey) => {
    if (card === k) return setCard(null);
    setCard(k);
    const groups = [...new Set(c.lines[k].map((l) => l.group))];
    setOpenGroups(new Set(groups.length <= 3 ? groups : []));
  };

  const download = () => {
    const blob = new Blob([exceptionsCsv(c.exceptions)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `예외처리내역_${today}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="flex items-start gap-4">
    <div className="min-w-0 flex-1 space-y-4">
      <section
        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-5 py-4 ${
          c.remaining ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50"
        }`}
      >
        <div>
          <div className="font-semibold text-slate-900">{PERIOD.label}</div>
          <div className="text-sm text-slate-600">
            신고 기한 {PERIOD.filingDue} ({dday(today, PERIOD.filingDue)})
          </div>
        </div>
        <div className={`text-lg font-semibold ${c.remaining ? "text-amber-800" : "text-emerald-800"}`}>
          {c.remaining ? `⏳ 마감 전 남은 일 ${c.remaining}건` : "✅ 마감 준비 완료"}
        </div>
      </section>

      <section className={`grid gap-3 ${openRow ? "grid-cols-2" : "grid-cols-4"}`}>
        {c.cards.map((x) => (
          <button
            key={x.key}
            onClick={() => pick(x.key)}
            className={`rounded-lg border bg-white p-4 text-left transition ${
              card === x.key ? "border-slate-900 ring-2 ring-slate-900" : "border-slate-200 hover:border-slate-400"
            }`}
          >
            <div className="text-xs text-slate-500">{x.label}</div>
            <div className={`mt-1 text-2xl font-semibold whitespace-nowrap ${CARD_TONE[x.key]}`}>{won(x.amount)}</div>
            <div className="mt-1 text-xs text-slate-500">
              {x.count}대 · {x.basis}
            </div>
            <div className="mt-2 text-xs text-slate-400">{card === x.key ? "▲ 접기" : "▼ 원거래 보기"}</div>
          </button>
        ))}
      </section>
      <p className="-mt-2 text-xs text-slate-500">
        네 카드는 한 차량이 둘 이상에 걸릴 수 있어 합산하지 않습니다. 이전 선적분 미수취 {won(purchase.priorPending)}은 한도 계산용 가정이라 카드에 넣지 않았습니다.
      </p>
      {change && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
          ✓ 방금 처리로 바뀐 금액 · {change}
        </div>
      )}

      {card === "pending" && purchase.pending.count > 0 && (
        <Link href="/settlement?view=invoices" className="inline-block text-sm font-medium text-teal-800 underline">
          미매칭 {purchase.pending.count}대 일괄 대사 →
        </Link>
      )}
      {card && (
        <CardDrill
          title={c.cards.find((x) => x.key === card)!.label}
          lines={c.lines[card]}
          cardAmount={c.cards.find((x) => x.key === card)!.amount}
          openGroups={openGroups}
          toggleGroup={(g) =>
            setOpenGroups((s) => {
              const n = new Set(s);
              if (n.has(g)) n.delete(g);
              else n.add(g);
              return n;
            })
          }
          openId={openId}
          onOpen={setOpenId}
          model={(id) => rows.find((r) => r.v.id === id)?.v.model ?? ""}
        />
      )}

      <section className="rounded-lg border border-slate-200 bg-white p-5 text-sm">
        <div className="mb-3 flex items-baseline justify-between">
          <h3 className="font-medium">마감 전 남은 일</h3>
          <Link href="/" className="text-xs text-slate-600 underline">
            차량 작업에서 처리 →
          </Link>
        </div>
        <ul className="space-y-3">
          {c.todos.map((t) => (
            <li key={t.key} className="flex gap-3">
              <span className="w-5">{t.ids.length ? "⏳" : "✅"}</span>
              <div className="flex-1">
                <div className="font-medium">
                  {t.label} <span className={t.ids.length ? "text-amber-700" : "text-emerald-700"}>{t.ids.length}대</span>
                </div>
                {t.key === "invoice" && t.ids.length > 0 && (
                  <Link href="/settlement?view=invoices" className="my-1 inline-block rounded-md bg-teal-800 px-3 py-1.5 text-xs font-medium text-white">
                    정산 관리에서 {t.ids.length}대 대사하기 →
                  </Link>
                )}
                <div className="text-xs text-slate-500">{t.hint}</div>
                {t.ids.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-x-2 font-mono text-xs text-slate-600">
                    {t.ids.slice(0, 12).map((id) => (
                      <button key={id} onClick={() => setOpenId(id)} className="underline decoration-slate-300 hover:text-slate-900">
                        {id}
                      </button>
                    ))}
                    {t.ids.length > 12 && <span>외 {t.ids.length - 12}대</span>}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="grid grid-cols-2 gap-4 text-sm">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="font-medium">매입세액 현황</h3>
          <table className="mt-3 w-full">
            <tbody className="divide-y divide-slate-100">
              <Line label="일반 공제 대상 (세금계산서 매칭)" n={purchase.deductible.count} amount={purchase.deductible.amount} />
              <Line label="중고차 특례 공제 (개인 매입)" n={purchase.special.count} amount={purchase.special.amount} />
              {purchase.specialPending.count > 0 && (
                <Line label="특례 판정 대기" sub="공제 대상액에서 보류" n={purchase.specialPending.count} amount={purchase.specialPending.amount} tone="amber" />
              )}
              {purchase.stolenHold.count > 0 && (
                <Line label="도난 차량 · 공제 보류" sub="매입 취소 예정 · 매입처 계약 해제와 수정세금계산서 대상" n={purchase.stolenHold.count} amount={purchase.stolenHold.amount} tone="amber" />
              )}
              {purchase.reviewPending.count > 0 && (
                <Line label="발행 불가 사유 검토 중" n={purchase.reviewPending.count} amount={purchase.reviewPending.amount} tone="amber" />
              )}
              <Line
                label="증빙 미매칭 (수취 대기·대조 미완료)"
                sub={`${purchase.pendingShipped.count ? `조건부 승인 ${purchase.pendingShipped.count}대 ${won(purchase.pendingShipped.amount)} 포함 · ` : ""}대조·매칭 후 공제 대상에 반영`}
                n={purchase.pending.count}
                amount={purchase.pending.amount}
                tone="amber"
              />
              <Line label="이전 선적분 세금계산서 대기" sub="시연 가정" amount={purchase.priorPending} tone="amber" />
              <Line label="공제 제외 (현재 증빙 기준)" n={purchase.nonDeductible.length} amount={purchase.nonDeductibleTotal} tone="red" />
            </tbody>
          </table>
          <ul className="mt-2 space-y-0.5 pl-3 text-xs text-slate-600">
            {purchase.nonDeductible.map((n) => (
              <li key={n.id}>
                <span className="font-mono">{n.id}</span> {n.reason} · {won(n.amount)}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-slate-500">공제 제외액은 증빙과 매입 조건으로 자동 계산한 금액입니다. 차량별 계산 근거는 차량 상세의 [근거 보기]에서 확인할 수 있습니다.</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="font-medium">매출 현황 <span className="text-xs font-normal text-slate-500">(공급시기 = B/L 선적일)</span></h3>
          <table className="mt-3 w-full">
            <tbody className="divide-y divide-slate-100">
              <Line label="선적 완료 · 이번 기간 영세율 실적" sub={`B/L 선적일이 ${PERIOD.label.split(" ")[0]} ${PERIOD.label.split(" ")[1]} 안 · 이번 신고 대상`} n={sales.shipped.count} amount={sales.shipped.amount} tone="strong" />
              {sales.shippedNoDate.count > 0 && (
                <Line label="선적 완료 · 선적일 미입력" sub="B/L은 붙었는데 본선 적재일이 없음 → 신고 기간을 정할 수 없음" n={sales.shippedNoDate.count} amount={sales.shippedNoDate.amount} tone="amber" />
              )}
              {sales.shippedNext.count > 0 && (
                <Line label="선적 완료 · 다음 신고 기간" sub="선적일이 이번 기간 밖 → 이번 신고에서 제외" n={sales.shippedNext.count} amount={sales.shippedNext.amount} />
              )}
              <Line label="승인 · 아직 선적 전" sub="신고 기간 미정 · 수리 후 30일 적재 기한을 셉니다" n={sales.approvedUnshipped.count} amount={sales.approvedUnshipped.amount} />
              <Line label="승인 전 · 영세율 예상 (수출신고 근거 확인)" sub="선적 전 예상액 · 실적 아님" n={sales.zeroRate.count} amount={sales.zeroRate.amount} />
              <Line label="영세율 근거 미확정" sub="매출 유형 충돌·신고 불일치·국내 정정 확인 대기" n={sales.zeroRateUnsure.count} amount={sales.zeroRateUnsure.amount} tone="amber" />
              <Line label="국내 매출 확정 (매출세액 10%)" n={sales.domestic.count} amount={sales.domestic.amount} tone="red" />
              <Line label="선적 불가 (압류·도난 등, 신고 제외)" n={sales.notShippable.count} amount={sales.notShippable.amount} />
              {sales.beforeInvoice.count > 0 && (
                <Line label="신규 매출 미확정 (집계 제외)" n={sales.beforeInvoice.count} amount={sales.beforeInvoice.amount} />
              )}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-slate-500">
            금액은 인보이스 원화 환산액입니다. 국내 매출 확정은 매출세액을 표시합니다. 직수출의 공급시기는 선적일이라, B/L 선적일이 붙은 차량만 이번 신고 기간의 영세율 실적이 됩니다. 승인만 된 차량은 아직 실적이 아닙니다.
          </p>
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5 text-sm">
        <div className="mb-2 flex items-baseline justify-between">
          <h3 className="font-medium">예외 처리 내역</h3>
          <button onClick={download} className="rounded border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-100">
            감사용 내역 내려받기 (CSV)
          </button>
        </div>
        <p className="mb-2 text-xs text-slate-500">자동 판정을 사람이 확인·변경했거나 예외를 허용한 기록입니다. 처리자, 시각, 근거가 함께 남습니다.</p>
        {c.exceptions.length === 0 ? (
          <p className="text-xs text-slate-500">아직 예외 처리가 없습니다. 영업이 조건부 승인을 하거나 회계가 확인·반려하면 여기에 쌓입니다.</p>
        ) : (
          <table className="w-full text-xs">
            <thead className="text-slate-500">
              <tr>
                <th className="py-1 text-left font-normal">시각</th>
                <th className="py-1 text-left font-normal">처리자</th>
                <th className="py-1 text-left font-normal">차량</th>
                <th className="py-1 text-left font-normal">처리</th>
                <th className="py-1 text-left font-normal">근거·사유</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {c.exceptions.slice(0, 15).map((r, i) => (
                <tr key={i}>
                  <td className="py-1.5 whitespace-nowrap">{r.at}</td>
                  <td>{r.role}</td>
                  <td className="font-mono">{r.vehicleId}</td>
                  <td className="whitespace-nowrap">{r.action}</td>
                  <td className="text-slate-600">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {c.exceptions.length > 15 && <p className="mt-2 text-xs text-slate-500">최근 15건만 보입니다. 전체는 CSV로 내려받으세요. (총 {c.exceptions.length}건)</p>}
      </section>
    </div>
      {openRow && (
        <div className="sticky top-4">
          <VehicleDrawer key={openRow.v.id} row={openRow} onClose={() => setOpenId(null)} notify={setToast} />
        </div>
      )}
      {toast && <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">{toast}</div>}
    </div>
  );
}

// 카드를 누르면 펼쳐지는 원거래 목록. 거래처(또는 사유)별로 묶고, 소계와 합계를 원 단위로 보여준다.
function CardDrill({
  title,
  lines,
  cardAmount,
  openGroups,
  toggleGroup,
  openId,
  onOpen,
  model,
}: {
  title: string;
  lines: CardLine[];
  cardAmount: number;
  openGroups: Set<string>;
  toggleGroup: (g: string) => void;
  openId: string | null;
  onOpen: (id: string) => void;
  model: (id: string) => string;
}) {
  // 처리 후에도 묶음 위치가 바뀌지 않도록 이름순으로 고정한다.
  const groups = [...new Set(lines.map((l) => l.group))].sort((a, b) => a.localeCompare(b, "ko")).map((g) => {
    const ls = lines.filter((l) => l.group === g);
    return { g, ls, sum: ls.reduce((a, l) => a + l.amount, 0) };
  });
  const total = lines.reduce((a, l) => a + l.amount, 0);
  return (
    <section className="rounded-lg border border-slate-300 bg-white p-4 text-sm">
      <div className="mb-2 flex items-baseline justify-between">
        <h3 className="font-medium">
          {title} · {lines.length}대 · {full(total)}
        </h3>
        <span className={`text-xs ${total === cardAmount ? "text-emerald-700" : "text-red-700"}`}>
          {total === cardAmount ? "✓ 카드 금액과 원 단위까지 일치" : `⚠ 카드 금액 ${full(cardAmount)}과 다름`}
        </span>
      </div>
      {lines.length === 0 && <p className="text-xs text-slate-500">해당하는 거래가 없습니다.</p>}
      <div className="divide-y divide-slate-100">
        {groups.map(({ g, ls, sum }) => (
          <div key={g}>
            <button onClick={() => toggleGroup(g)} className="flex w-full items-center justify-between py-2 text-left hover:bg-slate-50">
              <span>
                {openGroups.has(g) ? "▾" : "▸"} {g} <span className="text-slate-500">· {ls.length}대</span>
              </span>
              <span className="font-medium">{full(sum)}</span>
            </button>
            {openGroups.has(g) && (
              <table className="mb-2 w-full text-xs">
                <tbody>
                  {ls.map((l) => (
                    <tr
                      key={l.id}
                      onClick={() => onOpen(l.id)}
                      className={`cursor-pointer hover:bg-slate-50 ${openId === l.id ? "bg-slate-100" : ""}`}
                    >
                      <td className="w-16 py-1.5 pl-5 font-mono text-slate-700 underline decoration-slate-300">{l.id}</td>
                      <td className="w-28 whitespace-nowrap">{model(l.id)}</td>
                      <td className="text-slate-600">{l.note}</td>
                      <td className="py-1.5 text-right whitespace-nowrap">{full(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function Line({ label, sub, n, amount, tone }: { label: string; sub?: string; n?: number; amount: number; tone?: "amber" | "red" | "strong" }) {
  const color = tone === "red" ? "text-red-700" : tone === "amber" ? "text-amber-700" : tone === "strong" ? "font-semibold text-slate-900" : "text-slate-900";
  return (
    <tr>
      <td className="py-2">
        <div>{label}</div>
        {sub && <div className="text-xs text-slate-500">{sub}</div>}
      </td>
      <td className="py-2 text-right whitespace-nowrap text-slate-500">{n !== undefined ? `${n}대` : ""}</td>
      <td className={`py-2 pl-3 text-right font-medium whitespace-nowrap ${color}`}>{won(amount)}</td>
    </tr>
  );
}
