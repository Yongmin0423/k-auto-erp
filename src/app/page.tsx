"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ApproveDialog } from "@/components/ApproveDialog";
import { PurchaseDialog } from "@/components/PurchaseDialog";
import { StatusBadge } from "@/components/StatusBadge";
import { useBoard, type DisplayStatus, type Row } from "@/components/useBoard";
import { VehicleDrawer } from "@/components/VehicleDrawer";
import { ShipNote } from "@/components/ShipmentInfo";
import { BUYERS } from "@/data/generate";
import {
  DATE_BASIS_LABEL,
  dateOf,
  inRange,
  matchesQuery,
  nextDeadline,
  presetRange,
  type DateBasis,
} from "@/domain/tableTools";
import { daysBetween, dday, won } from "@/domain/format";
import { LOOKUP_LABEL, SALE_TYPE_LABEL } from "@/domain/labels";
import { useErpStore } from "@/store/erpStore";

type Filter =
  | "all"
  | "accounting"
  | "invoiceOpen"
  | "zeroUnsure"
  | "samples"
  | DisplayStatus;

const CHIPS: {
  key: Filter;
  label: string;
  count: (c: Record<DisplayStatus, number>) => number;
  cls: string;
}[] = [
  {
    key: "shipped",
    label: "🚢 선적 완료",
    count: (c) => c.shipped,
    cls: "text-slate-800",
  },
  {
    key: "approved",
    label: "✅ 승인 완료",
    count: (c) => c.approved,
    cls: "text-emerald-700",
  },
  {
    key: "approvable",
    label: "🟢 승인 가능",
    count: (c) => c.approvable,
    cls: "text-emerald-700",
  },
  {
    key: "conditional",
    label: "🟡 조건부 후보",
    count: (c) => c.conditional,
    cls: "text-amber-700",
  },
  {
    key: "salesFix",
    label: "🔧 영업 처리 필요",
    count: (c) => c.salesFix,
    cls: "text-sky-700",
  },
  {
    key: "accountingCheck",
    label: "🔍 회계 확인 중",
    count: (c) => c.accountingCheck,
    cls: "text-violet-700",
  },
  {
    key: "blocked",
    label: "🔴 선적 차단",
    count: (c) => c.blocked,
    cls: "text-red-700",
  },
];

// ① 차량 작업 화면: 차량 한 대를 다루는 모든 일 (매입·영업·회계 공통)
export default function VehicleWorkPage() {
  const role = useErpStore((s) => s.role);
  const toggleSamples = useErpStore((s) => s.toggleSamples);
  const loadBlList = useErpStore((s) => s.loadBlList);
  const settings = useErpStore((s) => s.settings);
  const today = useErpStore((s) => s.today);
  const {
    rows,
    counts,
    accountingCount,
    rejectedCount,
    limit,
    deadlines,
    loads,
    closeSets,
  } = useBoard();
  const isAcc = role === "accounting";
  const [filter, setFilter] = useState<Filter>(
    role === "accounting" ? "accounting" : "all",
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [buying, setBuying] = useState(false);
  const [toast, setToast] = useState("");

  // 표에서 찾고 거르는 도구 (상태 칩과 함께 걸린다)
  const [query, setQuery] = useState("");
  const [buyer, setBuyer] = useState("");
  const [basis, setBasis] = useState<DateBasis>("purchasedAt");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState<{
    key: "amount" | "deadline";
    dir: 1 | -1;
  } | null>(null);
  const toolsOn = !!(query || buyer || from || to);
  const clearAll = () => {
    setFilter("all");
    setQuery("");
    setBuyer("");
    setFrom("");
    setTo("");
  };
  const toggleSort = (key: "amount" | "deadline") =>
    setSort((s) =>
      s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null,
    );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // 회계가 반려해 돌아온 차량은 영업이 먼저 처리하도록 맨 위에 둔다. 그다음은 방금 매입 등록한 차량(최근 순).
  // 차량마다 가장 가까운 기한 (영업 표의 '다음 기한' 열, 정렬)
  const deadlineOf = useMemo(
    () =>
      new Map(
        rows.map((r) => [r.v.id, nextDeadline(r.v, r.approval, settings)]),
      ),
    [rows, settings],
  );

  const visible = useMemo(
    () =>
      rows
        .filter(
          (r) =>
            matchesQuery(r.v, query) &&
            (!buyer || r.v.sale.buyer === buyer) &&
            inRange(dateOf(r.v, r.approval, basis), from, to),
        )
        .filter((r) => {
          if (filter === "all") return true;
          if (filter === "accounting") return r.needsAccounting;
          if (filter === "samples") return !!r.v.sample;
          if (filter === "invoiceOpen")
            return closeSets.invoiceOpen.has(r.v.id);
          if (filter === "zeroUnsure") return closeSets.zeroUnsure.has(r.v.id);
          return r.status === filter;
        })
        .sort((a, b) => {
          if (sort) {
            const val = (r: Row): string | number =>
              sort.key === "amount"
                ? r.v.purchase.amount
                : ((isAcc ? r.focus.date : deadlineOf.get(r.v.id)?.date) ??
                  "9999");
            const x = val(a);
            const y = val(b);
            return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
          }
          if (!isAcc) {
            if (!!a.rejected !== !!b.rejected)
              return Number(!!b.rejected) - Number(!!a.rejected);
            return (b.v.registeredAt ? b.v.id : "").localeCompare(
              a.v.registeredAt ? a.v.id : "",
            );
          }
          // 회계: 날짜가 빠른 것 → 날짜 없는 것, 같으면 관련 세액 큰 순
          const da = a.focus.date ?? "9999";
          const db = b.focus.date ?? "9999";
          return da !== db
            ? da.localeCompare(db)
            : (b.focus.amount ?? 0) - (a.focus.amount ?? 0);
        }),
    [
      rows,
      filter,
      closeSets,
      isAcc,
      query,
      buyer,
      basis,
      from,
      to,
      sort,
      deadlineOf,
    ],
  );

  const selectable = (r: Row) =>
    role === "sales" &&
    (r.status === "approvable" || r.status === "conditional");
  const selectedRows = rows.filter((r) => selected.has(r.v.id));
  const visibleSelectable = visible.filter(selectable);
  const allChecked =
    visibleSelectable.length > 0 &&
    visibleSelectable.every((r) => selected.has(r.v.id));
  const openRow = rows.find((r) => r.v.id === openId);
  const sampleCount = rows.filter((r) => r.v.sample).length;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const usedPct = Math.min(100, (limit.used / limit.total) * 100);
  const priorPct = (limit.prior / limit.total) * 100;

  return (
    <div className="space-y-4">
      {isAcc && (
        <section className="flex items-center gap-4">
          <h2 className="font-semibold">회계 업무</h2>
          <div className="flex flex-wrap gap-2">
            {(
              [
                [
                  "accounting",
                  "내 처리함",
                  accountingCount,
                  "회계가 지금 조치할 수 있는 건 (서류·명의·발행 불가 확인, 국내 정정과 조건부 승인 건 매칭)",
                ],
                [
                  "invoiceOpen",
                  "세금계산서 미매칭",
                  closeSets.invoiceOpen.size,
                  "부가세 마감의 '증빙 미매칭'과 같은 차량. 매입처 발행을 기다리는 건 포함",
                ],
                [
                  "zeroUnsure",
                  "영세율 근거 미확정",
                  closeSets.zeroUnsure.size,
                  "부가세 마감의 '영세율 근거 미확정'과 같은 차량. 대부분 영업 수정 대기",
                ],
              ] as const
            ).map(([k, label, n, hint]) => (
              <button
                key={k}
                onClick={() => setFilter(filter === k ? "all" : k)}
                title={hint}
                className={`rounded-md border px-3 py-1.5 ${filter === k ? "border-violet-600 bg-violet-50 text-violet-800" : "border-slate-200"}`}
              >
                {label} <b>{n}</b>
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="flex items-baseline gap-2">
        <h2 className="font-semibold text-slate-900">선적 상태</h2>
        <span className="text-sm text-slate-500">
          전체 {rows.length}대 · 숫자를 누르면 해당 차량만 표에 보입니다
        </span>
      </div>
      <section className="-mt-2 grid grid-cols-7 gap-3">
        {CHIPS.map((c) => (
          <button
            key={c.key}
            onClick={() => setFilter(filter === c.key ? "all" : c.key)}
            className={`rounded-lg border bg-white p-3 text-left transition ${
              filter === c.key
                ? "border-slate-900 ring-2 ring-slate-900"
                : "border-slate-200 hover:border-slate-400"
            }`}
          >
            <div className="text-sm text-slate-600">{c.label}</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className={`text-2xl font-semibold ${c.cls}`}>
                {c.count(counts)}
              </span>
              {c.key === "salesFix" && rejectedCount > 0 && (
                <span className="text-xs font-medium text-red-700">
                  ↩ 반려 {rejectedCount}
                </span>
              )}
            </div>
          </button>
        ))}
      </section>

      <section className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm">
        <div className="min-w-[380px] flex-1">
          <div className="flex justify-between text-xs text-slate-600">
            <span>미수취 매입세액 한도 (회계가 설정)</span>
            <span>
              사용 {won(limit.used)} / {won(limit.total)} ·{" "}
              <b className="text-slate-900">잔여 {won(limit.available)}</b>
            </span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
            <div className="flex h-full">
              <div
                className="bg-slate-400"
                style={{ width: `${priorPct}%` }}
                title="이전 선적분 미수취"
              />
              <div
                className="bg-amber-400"
                style={{ width: `${usedPct - priorPct}%` }}
                title="이번 조건부 승인"
              />
            </div>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            이전 선적분 {won(limit.prior)} · 이번 조건부 {won(limit.reserved)}
          </div>
          {deadlines.overdue.length > 0 && (
            <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-800">
              ⛔ 세금계산서 수취 기한 경과 {deadlines.overdue.length}건 ·{" "}
              {deadlines.overdue.slice(0, 5).map((x, i) => (
                <span key={x.v.id}>
                  {i > 0 && ", "}
                  <button
                    onClick={() => setOpenId(x.v.id)}
                    className="font-medium underline"
                  >
                    {x.v.id}
                  </button>{" "}
                  (기한 {x.due}, D+{-x.left})
                </span>
              ))}
              {deadlines.overdue.length > 5 &&
                ` 외 ${deadlines.overdue.length - 5}건`}
              <br />
              <b>신규 조건부 승인을 멈췄습니다.</b> 일반 승인과 세금계산서
              매칭은 계속됩니다. 연체 건이 모두 매칭되면 자동으로 풀립니다.
            </div>
          )}
          {deadlines.dueSoon.length > 0 && (
            <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
              ⏰ 세금계산서 수취 기한 3일 이내 {deadlines.dueSoon.length}건
              (기한 {deadlines.dueSoon[0].due}) · 매입처에 발행을 요청하세요.
            </div>
          )}
          {loads.overdue.length > 0 && (
            <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-800">
              ⛔ 적재 기한 경과 {loads.overdue.length}대 (승인됐지만 수리 후
              30일 안에 싣지 못함 · 기한 {loads.overdue[0].due}부터) · 적재기한
              연장 승인 또는 재신고 전까지 영세율 신고 준비를 보류합니다.
            </div>
          )}
          {loads.dueSoon.length > 0 && (
            <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
              🚢 적재 기한 7일 이내 {loads.dueSoon.length}대 (가장 빠른 기한{" "}
              {loads.dueSoon[0].due}) · 배편을 확인하세요.
            </div>
          )}
        </div>
        {!isAcc && (
          <button
            onClick={() =>
              setFilter(filter === "accounting" ? "all" : "accounting")
            }
            className={`rounded-md border px-3 py-1.5 ${filter === "accounting" ? "border-violet-600 bg-violet-50 text-violet-800" : "border-slate-200"}`}
          >
            회계 확인 필요 {accountingCount}
          </button>
        )}
        {(filter !== "all" || toolsOn) && (
          <button
            onClick={clearAll}
            className="text-xs text-slate-500 underline"
          >
            필터 해제 ({rows.length}대 전체)
          </button>
        )}
        <div className="ml-auto flex items-center gap-2 text-xs">
          {role === "sales" && counts.approved > 0 && (
            <button
              onClick={() => setToast(loadBlList().message)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
              title="포워더가 보낸 B/L 선적 목록(모의)을 올려 VIN으로 B/L 번호와 선적일을 붙입니다"
            >
              🚢 B/L 선적 목록 올리기
            </button>
          )}
          {role === "sales" && (
            <button
              onClick={() => setBuying(true)}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white"
            >
              ＋ 매입 등록
            </button>
          )}
          {sampleCount > 0 && (
            <button
              onClick={() =>
                setFilter(filter === "samples" ? "all" : "samples")
              }
              className={`rounded-md border px-3 py-1.5 text-sm ${filter === "samples" ? "border-sky-600 bg-sky-50 text-sky-800" : "border-slate-200"}`}
            >
              🧪 검증 예외 {sampleCount}대만 보기
            </button>
          )}
          <button
            onClick={() => {
              const added = toggleSamples();
              setFilter(added ? "samples" : "all");
              setOpenId(null);
              setToast(
                added
                  ? "검증 예외 샘플 10대(V-201~V-210)를 넣었습니다. 기본 200대의 숫자는 그대로입니다."
                  : "검증 예외 샘플을 뺐습니다.",
              );
            }}
            className="rounded border border-dashed border-slate-300 px-2 py-1 text-slate-600 hover:bg-slate-50"
            title="기본 200대에 없는 승인 검증 예외(신고 미수리, 신고서 불일치, 서류 없음, VIN 불일치, 말소 미확인, 중복 VIN)를 확인하는 시연용 차량"
          >
            {sampleCount > 0 ? "검증 예외 샘플 빼기" : "🧪 검증 예외 샘플 넣기"}
          </button>
        </div>
      </section>

      {/* 표에서 찾고 거르기: 검색 · 바이어 · 기간. 위의 상태 칩과 함께 걸린다. */}
      <section className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="🔍 차량 ID · VIN · 차종 · 매입처 · 바이어"
          title="차량 ID, VIN(끝자리만 넣어도 됨), 차종, 매입처, 바이어로 찾습니다"
          className="w-52 rounded border border-slate-300 px-2 py-1.5 text-sm"
        />
        <select
          value={buyer}
          onChange={(e) => setBuyer(e.target.value)}
          className="w-40 rounded border border-slate-300 px-2 py-1.5"
        >
          <option value="">바이어 전체</option>
          {BUYERS.map(([b]) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <span className="ml-2 text-slate-500">기간</span>
        <select
          value={basis}
          onChange={(e) => setBasis(e.target.value as DateBasis)}
          className="rounded border border-slate-300 px-2 py-1.5"
        >
          {(Object.keys(DATE_BASIS_LABEL) as DateBasis[]).map((k) => (
            <option key={k} value={k}>
              {DATE_BASIS_LABEL[k]}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="rounded border border-slate-300 px-2 py-1"
        />
        <span>~</span>
        <input
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="rounded border border-slate-300 px-2 py-1"
        />
        {(
          [
            ["month", "이번 달"],
            ["period", "이번 신고 기간"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => {
              const r = presetRange(k, today);
              setFrom(r.from);
              setTo(r.to);
            }}
            className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-50"
          >
            {label}
          </button>
        ))}
        {toolsOn && (
          <span className="ml-auto text-slate-600">
            조건에 맞는 <b>{visible.length}대</b> · 매입가 합계{" "}
            <b>{won(visible.reduce((a, r) => a + r.v.purchase.amount, 0))}</b> ·
            매출 합계{" "}
            <b>{won(visible.reduce((a, r) => a + r.v.sale.amountKrw, 0))}</b>
            {(from || to) && basis !== "purchasedAt" && (
              <span className="text-slate-400">
                {" "}
                · {DATE_BASIS_LABEL[basis]}이 없는 차량은 빠짐
              </span>
            )}
          </span>
        )}
      </section>

      {role === "sales" && (
        <section className="flex items-center gap-3 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">
          <span>선택 {selected.size}대</span>
          <span className="text-slate-400">
            (승인 가능{" "}
            {selectedRows.filter((r) => r.status === "approvable").length} ·
            조건부{" "}
            {selectedRows.filter((r) => r.status === "conditional").length})
          </span>
          <button
            disabled={!selected.size}
            onClick={() => setApproving(true)}
            className="ml-auto rounded bg-white px-3 py-1 font-medium text-slate-900 disabled:opacity-40"
          >
            선택 차량 승인
          </button>
          <button
            disabled={!selected.size}
            onClick={() => setSelected(new Set())}
            className="text-slate-300 disabled:opacity-40"
          >
            선택 해제
          </button>
        </section>
      )}
      {role === "accounting" && (
        <p className="text-xs text-slate-500">
          <b>내 처리함</b>에서 검토 요청과 조건부 승인 건을 확인하세요.{" "}
          <Link href="/settlement?view=conditional" className="font-medium text-teal-800 underline">
            조건부 승인 증빙 대사 ({deadlines.overdue.length ? `연체 ${deadlines.overdue.length}건 · ` : ""}{rows.filter((r) => r.approval?.type === "conditional" && r.v.purchase.taxInvoice === "pending").length}대)
          </Link>
          {" · "}<Link href="/control" className="underline">③ 신고·통제 › 부가세 마감</Link>
        </p>
      )}

      <div className="flex gap-4">
        <div className="h-[calc(100vh-200px)] min-w-0 flex-1 overflow-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50 text-xs text-slate-500">
              <tr>
                {!isAcc && (
                  <th className="w-8 px-3 py-2">
                    <input
                      type="checkbox"
                      checked={allChecked}
                      onChange={() =>
                        setSelected((s) => {
                          const n = new Set(s);
                          visibleSelectable.forEach((r) =>
                            allChecked ? n.delete(r.v.id) : n.add(r.v.id),
                          );
                          return n;
                        })
                      }
                      title="보이는 차량 중 승인 가능·조건부 전체 선택"
                    />
                  </th>
                )}
                <th className="px-2 py-2 text-left font-normal">상태</th>
                <th className="px-2 py-2 text-left font-normal">차량</th>
                <th className="px-2 py-2 text-left font-normal">VIN</th>
                <th className="px-2 py-2 text-left font-normal">매입처</th>
                <th className="px-2 py-2 text-right font-normal">
                  <button
                    onClick={() => toggleSort("amount")}
                    className="whitespace-nowrap hover:text-slate-900"
                  >
                    매입가
                    {sort?.key === "amount"
                      ? sort.dir === 1
                        ? " ▲"
                        : " ▼"
                      : " ↕"}
                  </button>
                </th>
                <th className="px-2 py-2 text-left font-normal">조회</th>
                <th className="px-2 py-2 text-left font-normal">매출</th>
                {isAcc ? (
                  <th className="px-2 py-2 text-left font-normal">
                    <button
                      onClick={() => toggleSort("deadline")}
                      className="whitespace-nowrap hover:text-slate-900"
                    >
                      우선 확인일
                      {sort?.key === "deadline"
                        ? sort.dir === 1
                          ? " ▲"
                          : " ▼"
                        : " ↕"}
                    </button>
                  </th>
                ) : (
                  <th className="px-2 py-2 text-left font-normal">
                    <button
                      onClick={() => toggleSort("deadline")}
                      className="whitespace-nowrap hover:text-slate-900"
                    >
                      다음 기한
                      {sort?.key === "deadline"
                        ? sort.dir === 1
                          ? " ▲"
                          : " ▼"
                        : " ↕"}
                    </button>
                  </th>
                )}
                {isAcc && (
                  <th className="px-2 py-2 text-right font-normal">
                    관련 세액
                  </th>
                )}
                {isAcc && <th className="px-2 py-2 text-left font-normal">정산</th>}
                <th className="px-2 py-2 text-left font-normal">사유</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((r) => {
                const first = r.e.issues[0];
                return (
                  <tr
                    key={r.v.id}
                    onClick={() => setOpenId(r.v.id)}
                    className={`cursor-pointer hover:bg-slate-50 ${openId === r.v.id ? "bg-slate-100" : ""}`}
                  >
                    {!isAcc && <td
                      className="px-3 py-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        disabled={!selectable(r)}
                        checked={selected.has(r.v.id)}
                        onChange={() => toggle(r.v.id)}
                        title={
                          r.status === "blocked"
                            ? "차단 차량은 선택할 수 없습니다"
                            : undefined
                        }
                      />
                    </td>}
                    <td className="px-2 py-2">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      <span className="text-slate-400">{r.v.id}</span>{" "}
                      {r.v.model}
                      {r.v.registeredAt && (
                        <span className="ml-1 rounded bg-sky-100 px-1 text-[10px] font-medium text-sky-800">
                          신규
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 font-mono text-xs whitespace-nowrap">
                      …{r.v.vin.slice(-8)}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      {r.v.purchase.counterpartyName}
                    </td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">
                      {won(r.v.purchase.amount)}
                    </td>
                    <td
                      className={`px-2 py-2 whitespace-nowrap ${r.v.lookup.result === "clear" ? "text-slate-500" : "font-medium text-red-700"}`}
                    >
                      {LOOKUP_LABEL[r.v.lookup.result]}
                    </td>
                    <td
                      className={`px-2 py-2 whitespace-nowrap ${r.v.stage ? "text-slate-400" : r.v.sale.saleType === "domesticTaxable" && !r.v.sale.domesticClaim ? "text-red-700" : "text-slate-600"}`}
                    >
                      {r.v.stage === "invoiceDraft"
                        ? r.v.sale.domesticDraft ? "국내 판매 작성 중" : "인보이스 작성 대기"
                        : r.v.stage === "declarationWait"
                          ? "수출신고 대기"
                          : r.v.sale.domesticClaim
                            ? r.v.sale.domesticClaim.confirmedAt ? "국내 매출 확정" : "국내 판매 검토 중"
                            : SALE_TYPE_LABEL[r.v.sale.saleType]}
                    </td>
                    {isAcc ? (
                      <td className="px-2 py-2 text-xs whitespace-nowrap">
                        {r.focus.label}
                        {r.focus.date && (
                          <span
                            className={`ml-1 ${daysBetween(today, r.focus.date) < 0 ? "font-medium text-red-700" : daysBetween(today, r.focus.date) <= 3 ? "text-amber-700" : "text-slate-400"}`}
                          >
                            ({dday(today, r.focus.date)})
                          </span>
                        )}
                      </td>
                    ) : (
                      <td className="px-2 py-2 text-xs whitespace-nowrap">
                        {(() => {
                          const d = deadlineOf.get(r.v.id);
                          if (!d)
                            return <span className="text-slate-300">—</span>;
                          const left = daysBetween(today, d.date);
                          return (
                            <span
                              title={`${d.label} 기한 ${d.date}`}
                              className={
                                left < 0
                                  ? "font-medium text-red-700"
                                  : left <= 7
                                    ? "text-amber-700"
                                    : "text-slate-600"
                              }
                            >
                              {d.label} {dday(today, d.date)}
                            </span>
                          );
                        })()}
                      </td>
                    )}
                    {isAcc && (
                      <td className="px-2 py-2 text-right text-xs whitespace-nowrap">
                        {r.focus.amount ? won(r.focus.amount) : "—"}
                      </td>
                    )}
                    {isAcc && <td className="px-2 py-2 text-xs whitespace-nowrap">
                      {!r.v.sample && <Link href={`/settlement?vehicle=${r.v.id}`} onClick={(e) => e.stopPropagation()}
                        className="font-medium text-teal-800 underline underline-offset-2">
                        {r.v.purchase.taxInvoice === "pending" ? (r.v.purchase.receivedInvoice ? "대조 확인" : "수취 조회") : "대금 확인"} →
                      </Link>}
                    </td>}
                    <td
                      className="px-2 py-2 text-xs whitespace-nowrap text-slate-600"
                      title={
                        r.rejected
                          ? `반려 사유: ${r.rejected.reason}`
                          : undefined
                      }
                    >
                      <ShipNote r={r} today={today} hideLoad={!isAcc} />
                      {r.rejected && (
                        <span className="mr-1 rounded bg-red-50 px-1.5 py-0.5 font-medium text-red-700 ring-1 ring-red-200">
                          ↩ 반려 · {r.rejected.what}
                        </span>
                      )}
                      {first ? first.title : ""}
                      {r.e.issues.length > 1 && (
                        <span className="text-slate-400">
                          {" "}
                          외 {r.e.issues.length - 1}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible.length === 0 && (
            <div className="p-10 text-center text-sm text-slate-500">
              해당하는 차량이 없습니다.
            </div>
          )}
        </div>

        {openRow && (
          <VehicleDrawer key={openRow.v.id}
            row={openRow}
            onClose={() => setOpenId(null)}
            notify={setToast}
          />
        )}
      </div>

      {buying && (
        <PurchaseDialog
          onClose={() => setBuying(false)}
          onDone={(id, m) => {
            setBuying(false);
            setFilter("all");
            setOpenId(id);
            setToast(m);
          }}
        />
      )}

      {approving && (
        <ApproveDialog
          rows={selectedRows}
          available={limit.available}
          onClose={() => setApproving(false)}
          onDone={(m) => {
            setApproving(false);
            setSelected(new Set());
            setToast(m);
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
