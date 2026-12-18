"use client";

import Link from "next/link";
import { can } from "@/domain/permissions";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApproveDialog } from "@/components/ApproveDialog";
import { BlListDialog } from "@/components/BlListDialog";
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
import { planApproval } from "@/domain/approval";
import { daysBetween, dday, won } from "@/domain/format";
import { checkRequest } from "@/domain/limit";
import { inputVat } from "@/domain/rules";
import { LOOKUP_LABEL, SALE_TYPE_LABEL } from "@/domain/labels";
import { SAMPLES_TOGGLED, useErpStore } from "@/store/erpStore";

type Filter =
  | "all"
  | "accounting"
  | "invoiceOpen"
  | "zeroUnsure"
  | "samples"
  | "rejected"
  | DisplayStatus;

const CHIPS: {
  key: Filter;
  icon: string;
  label: string;
  count: (c: Record<DisplayStatus, number>) => number;
  cls: string;
}[] = [
  {
    key: "shipped",
    icon: "🚢",
    label: "선적 완료",
    count: (c) => c.shipped,
    cls: "text-slate-800",
  },
  {
    key: "approved",
    icon: "✅",
    label: "승인 완료",
    count: (c) => c.approved,
    cls: "text-emerald-700",
  },
  {
    key: "approvable",
    icon: "🟢",
    label: "승인 가능",
    count: (c) => c.approvable,
    cls: "text-emerald-700",
  },
  {
    key: "conditional",
    icon: "🟡",
    label: "조건부 후보",
    count: (c) => c.conditional,
    cls: "text-amber-700",
  },
  {
    key: "salesFix",
    icon: "🔧",
    label: "영업 처리 필요",
    count: (c) => c.salesFix,
    cls: "text-sky-700",
  },
  {
    key: "accountingCheck",
    icon: "🔍",
    label: "회계 확인 중",
    count: (c) => c.accountingCheck,
    cls: "text-violet-700",
  },
  {
    key: "blocked",
    icon: "🔴",
    label: "선적 차단",
    count: (c) => c.blocked,
    cls: "text-red-700",
  },
];

function AccountingAction({ row, open }: { row: Row; open: () => void }) {
  const { v, review, invoiceHeld } = row;
  const style = "inline-block rounded-md bg-teal-50 px-2.5 py-1.5 font-medium text-teal-900 hover:bg-teal-100";
  if (review || v.sample || (v.purchase.taxInvoice !== "pending" && row.e.issues.length > 0)) {
    return <button className={style} onClick={open}>{review?.label ?? "상세 보기"} →</button>;
  }
  const pending = v.purchase.taxInvoice === "pending";
  return (
    <Link className={style} href={`/settlement?vehicle=${v.id}${pending ? "&view=invoices" : ""}`}>
      {invoiceHeld ? "보류 사유 확인" : pending ? "증빙 대사" : "대금 확인"} →
    </Link>
  );
}

// ① 차량 작업 화면: 차량 한 대를 다루는 모든 일 (매입·영업·회계 공통)
export default function VehicleWorkPage() {
  const role = useErpStore((s) => s.role);
  const settings = useErpStore((s) => s.settings);
  const today = useErpStore((s) => s.today);
  const vehicles = useErpStore((s) => s.vehicles);
  const approvals = useErpStore((s) => s.approvals);
  const lookingUp = useErpStore((s) => s.lookingUp);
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
  const [blOpen, setBlOpen] = useState(false);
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
          if (filter === "rejected") return !!r.rejected;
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
    can(role, "approve") &&
    (r.status === "approvable" || r.status === "conditional");
  const selectedRows = rows.filter((r) => selected.has(r.v.id));
  const visibleSelectable = visible.filter(selectable);
  const visibleApprovable = visibleSelectable.filter((r) => r.status === "approvable");
  const allChecked =
    visibleSelectable.length > 0 &&
    visibleSelectable.every((r) => selected.has(r.v.id));
  const workArea = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isAcc && openId) workArea.current?.scrollIntoView({ block: "nearest" });
  }, [isAcc, openId]);
  const openRow = rows.find((r) => r.v.id === openId);
  const conditionalCount = closeSets.conditionalCount;
  const allInvoices = filter === "invoiceOpen";
  const batchCount = allInvoices ? closeSets.invoiceOpen.size : filter === "accounting" ? conditionalCount : 0;
  const sampleCount = rows.filter((r) => r.v.sample).length;

  // 상단 시연 도구에서 검증 예외 샘플을 넣고 빼면 표 필터와 알림을 맞춘다.
  useEffect(() => {
    const onToggle = (e: Event) => {
      const added = (e as CustomEvent<boolean>).detail;
      setFilter(added ? "samples" : "all");
      setOpenId(null);
      setToast(
        added
          ? "검증 예외 샘플 10대(V-201~V-210)를 넣었습니다. 기본 200대의 숫자는 그대로입니다."
          : "검증 예외 샘플을 뺐습니다.",
      );
    };
    window.addEventListener(SAMPLES_TOGGLED, onToggle);
    return () => window.removeEventListener(SAMPLES_TOGGLED, onToggle);
  }, []);
  const sampleButton = sampleCount > 0 && (
    <button
      onClick={() => setFilter(filter === "samples" ? "all" : "samples")}
      className={`rounded border px-2 py-0.5 text-xs ${filter === "samples" ? "border-sky-600 bg-sky-50 text-sky-800" : "border-slate-300 text-slate-600 hover:bg-slate-50"}`}
    >
      🧪 검증 예외 샘플 {sampleCount}대만 보기
    </button>
  );
  const clearButton = (filter !== "all" || toolsOn) && (
    <button
      onClick={clearAll}
      className="text-xs text-slate-500 underline"
    >
      필터 해제 ({rows.length}대 전체)
    </button>
  );

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const usedPct = Math.min(100, (limit.used / limit.total) * 100);
  const priorPct = (limit.prior / limit.total) * 100;
  // 선택한 조건부 후보가 한도를 얼마나 쓰는지 승인 전에 보여준다. 승인 창·실제 승인과 같은 판정(planApproval)을 쓴다.
  const pick = useMemo(() => {
    if (!can(role, "approve") || !selected.size) return null;
    const { conditional } = planApproval([...selected], vehicles, approvals, settings, { today, lookingUp });
    if (!conditional.length) return null;
    const check = checkRequest(conditional.map((v) => inputVat(v.purchase.amount)), limit.available);
    return { count: conditional.length, ...check };
  }, [role, selected, vehicles, approvals, settings, today, lookingUp, limit.available]);
  const pickPct = pick ? (Math.min(pick.total, limit.available) / limit.total) * 100 : 0;

  return (
    <div className="space-y-4">
      {isAcc && (
        <section className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">회계 업무</h2>
            <Link href="/control" className="text-sm font-medium text-teal-800 hover:underline">부가세 마감 →</Link>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
                aria-pressed={filter === k}
                className="rounded-md border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 aria-pressed:border-slate-900 aria-pressed:bg-slate-900 aria-pressed:text-white"
              >
                {label} <b>{n}</b>
              </button>
            ))}
            {batchCount > 0 && (
              <Link href={allInvoices ? "/settlement?view=invoices" : "/settlement?view=conditional"}
                className="rounded-md bg-teal-800 px-4 py-2 text-sm font-medium text-white hover:bg-teal-900 md:ml-auto">
                {allInvoices ? "미매칭 전체" : "조건부 승인"} {batchCount}건 {batchCount === 1 ? "대사" : "일괄 대사"} →
              </Link>
            )}
          </div>
          <p className="mt-3 text-sm text-slate-600">
            {allInvoices ? "승인 여부와 관계없이 세금계산서를 기다리거나 대조 중인 차량입니다."
              : filter === "zeroUnsure" ? "차량 상세에서 매출 유형과 수출신고 근거, 처리 담당을 확인하세요."
              : <>검토 대기 {accountingCount - conditionalCount}건 · 조건부 승인 후 증빙 미매칭 {conditionalCount}건</>}
          </p>
        </section>
      )}
      {isAcc ? (
        <section className="flex flex-wrap items-center gap-1 text-xs text-slate-600">
          <h2 className="mr-1 font-medium">선적 상태 · 전체 {rows.length}대</h2>
          {CHIPS.map(c => (
            <button key={c.key} aria-pressed={filter === c.key}
              onClick={() => setFilter(filter === c.key ? "all" : c.key)}
              className="rounded px-2 py-1 hover:bg-slate-200 aria-pressed:bg-slate-700 aria-pressed:text-white">
              {c.label} <b>{c.count(counts)}</b>
            </button>
          ))}
          <span className="ml-auto flex items-center gap-3">{sampleButton}{clearButton}</span>
        </section>
      ) : (
        <>
          <div className="flex items-baseline gap-2">
            <h2 className="font-semibold text-slate-900">선적 상태</h2>
            <span className="text-sm text-slate-500">
              전체 {rows.length}대 · 숫자를 누르면 해당 차량만 표에 보입니다
            </span>
            <span className="ml-auto flex items-center gap-3">{sampleButton}{clearButton}</span>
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
                <div className="text-sm text-slate-600">{c.icon} {c.label}</div>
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
          {rejectedCount > 0 && (
            <section className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
              <span className="font-medium">↩ 회계 반려 {rejectedCount}건</span>
              <span className="text-red-700">
                회계가 사유와 함께 돌려보냈습니다. 사유를 확인하고 보완한 뒤 다시 요청하세요.
              </span>
              <button
                onClick={() => setFilter(filter === "rejected" ? "all" : "rejected")}
                className="ml-auto rounded-md border border-red-300 bg-white px-3 py-1 text-xs font-medium hover:bg-red-100"
              >
                {filter === "rejected" ? "전체 보기" : "반려 건만 보기"}
              </button>
            </section>
          )}
        </>
      )}

      <section className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm">
        <div className="min-w-[380px] flex-1">
          <div className="flex justify-between gap-2 text-xs text-slate-600">
            <span title="회계가 신고·통제 › 통제 설정에서 정합니다">
              미수취 매입세액 한도
            </span>
            {!pick ? (
              <span className="whitespace-nowrap">
                <b className="text-slate-900">잔여 {won(limit.available)}</b> /{" "}
                {won(limit.total)}
              </span>
            ) : pick.ok ? (
              <span className="whitespace-nowrap text-amber-800" aria-live="polite">
                선택 조건부 {pick.count}대 +{won(pick.total)} → 승인 후 잔여{" "}
                <b>{won(pick.remaining)}</b>
              </span>
            ) : (
              <span className="whitespace-nowrap font-medium text-red-700" aria-live="polite">
                선택 조건부 {pick.count}대 {won(pick.total)} · 한도{" "}
                {won(pick.over)} 초과
              </span>
            )}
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
              {pick && (
                <div
                  className={`transition-[width] ${pick.ok ? "" : "bg-red-500"}`}
                  style={{
                    width: `${pickPct}%`,
                    backgroundImage: pick.ok
                      ? "repeating-linear-gradient(135deg, #fbbf24 0 4px, #fde68a 4px 8px)"
                      : undefined,
                  }}
                  title="선택한 조건부 후보 (승인 전)"
                />
              )}
            </div>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {pick && !pick.ok ? (
              <span className="text-red-700">
                잔여 {won(limit.available)}로는 {pick.fit}대까지 승인할 수
                있습니다. 조건부 {pick.count - pick.fit}대를 빼세요.
              </span>
            ) : (
              <>
                사용 {won(limit.used)} = 이전 선적분 {won(limit.prior)} + 이번
                조건부 {won(limit.reserved)}
                {pick && ` · 선택 ${won(pick.total)} (승인 전)`}
              </>
            )}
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
        <div className="ml-auto flex items-center gap-2 text-xs">
          {can(role, "loadBlList") && counts.approved > 0 && (
            <button
              onClick={() => {
                setToast("");
                setBlOpen(true);
              }}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
              title="포워더가 보낸 B/L 선적 목록(모의)을 올려 VIN으로 B/L 번호와 선적일을 붙입니다"
            >
              🚢 B/L 선적 목록 올리기
            </button>
          )}
          {can(role, "registerPurchase") && (
            <button
              onClick={() => setBuying(true)}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white"
            >
              ＋ 매입 등록
            </button>
          )}
        </div>
      </section>

      {/* 표에서 찾고 거르기: 검색 · 바이어 · 기간. 위의 상태 칩과 함께 걸린다. */}
      <section className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="🔍 차량 ID · VIN · 차종 · 거래처"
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

      {can(role, "approve") && (
        <section className="flex items-center gap-3 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">
          <span>선택 {selected.size}대</span>
          <span className="text-slate-400">
            (승인 가능{" "}
            {selectedRows.filter((r) => r.status === "approvable").length} ·
            조건부{" "}
            {selectedRows.filter((r) => r.status === "conditional").length})
          </span>
          <button
            disabled={!visibleApprovable.length || visibleApprovable.every((r) => selected.has(r.v.id))}
            onClick={() =>
              setSelected((s) => {
                const n = new Set(s);
                visibleApprovable.forEach((r) => n.add(r.v.id));
                return n;
              })
            }
            title="표에 보이는 승인 가능 차량을 모두 고릅니다. 조건부는 한도를 보며 체크박스로 고르세요."
            className="rounded border border-slate-500 px-3 py-1 text-slate-100 hover:bg-slate-800 disabled:opacity-40"
          >
            승인 가능 {visibleApprovable.length}대 모두 선택
          </button>
          <button
            disabled={!selected.size || (!!pick && !pick.ok)}
            onClick={() => setApproving(true)}
            title={pick && !pick.ok ? `조건부 매입세액이 잔여 한도를 ${won(pick.over)} 넘습니다. ${pick.fit}대까지 고를 수 있습니다.` : undefined}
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

      <div ref={workArea} className="flex gap-4">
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
                {isAcc && <th className="px-3 py-2 text-left font-normal whitespace-nowrap">처리할 업무</th>}
                <th className="px-2 py-2 text-left font-normal whitespace-nowrap">{isAcc ? "선적 상태" : "상태"}</th>
                <th className="px-2 py-2 text-left font-normal">차량</th>
                {!isAcc && <th className="px-2 py-2 text-left font-normal">VIN</th>}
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
                {!isAcc && <th className="px-2 py-2 text-left font-normal">조회</th>}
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
                  <th className="px-2 py-2 text-right font-normal whitespace-nowrap">
                    관련 세액
                  </th>
                )}
                <th className="px-2 py-2 text-left font-normal">사유</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((r) => {
                const first = isAcc ? r.review?.issue ?? r.e.issues[0] : r.e.issues[0];
                return (
                  <tr
                    key={r.v.id}
                    onClick={() => setOpenId(r.v.id)}
                    className={`cursor-pointer hover:bg-slate-50 ${openId === r.v.id ? "bg-slate-100" : r.rejected ? "bg-red-50/60" : ""} ${r.rejected ? "shadow-[inset_3px_0_0_#dc2626]" : ""}`}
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
                    {isAcc && (
                      <td className="px-3 py-1.5 text-xs whitespace-nowrap" onClick={e => e.stopPropagation()}>
                        <AccountingAction row={r} open={() => setOpenId(r.v.id)} />
                      </td>
                    )}
                    <td className="px-2 py-2">
                      <StatusBadge status={r.status} />
                    </td>
                    <td
                      className="px-2 py-2 whitespace-nowrap"
                      title={isAcc ? `VIN ${r.v.vin}` : undefined}
                    >
                      <span className="text-slate-400">{r.v.id}</span>{" "}
                      {r.v.model}
                      {isAcc && r.v.lookup.result !== "clear" && (
                        <span className="ml-1 rounded bg-red-100 px-1 text-[10px] font-medium text-red-800">
                          {LOOKUP_LABEL[r.v.lookup.result]}
                        </span>
                      )}
                      {r.v.registeredAt && (
                        <span className="ml-1 rounded bg-sky-100 px-1 text-[10px] font-medium text-sky-800">
                          신규
                        </span>
                      )}
                    </td>
                    {!isAcc && (
                      <td title={r.v.vin} className="px-2 py-2 font-mono text-xs whitespace-nowrap">
                        …{r.v.vin.slice(-8)}
                      </td>
                    )}
                    <td className="px-2 py-2 whitespace-nowrap">
                      {r.v.purchase.counterpartyName}
                    </td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">
                      {won(r.v.purchase.amount)}
                    </td>
                    {!isAcc && (
                      <td
                        className={`px-2 py-2 whitespace-nowrap ${r.v.lookup.result === "clear" ? "text-slate-500" : "font-medium text-red-700"}`}
                      >
                        {LOOKUP_LABEL[r.v.lookup.result]}
                      </td>
                    )}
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
                    <td
                      className="min-w-[130px] px-2 py-2 text-xs text-slate-600"
                      title={
                        r.rejected
                          ? `${r.rejected.what} 반려 · ${r.rejected.at}\n사유: ${r.rejected.reason}`
                          : undefined
                      }
                    >
                      {isAcc ? (
                        <div className="empty:hidden"><ShipNote r={r} today={today} /></div>
                      ) : (
                        <ShipNote r={r} today={today} hideLoad />
                      )}
                      {r.rejected && (
                        <span className="mr-1 rounded bg-red-50 px-1.5 py-0.5 font-medium whitespace-nowrap text-red-700 ring-1 ring-red-200">
                          ↩ 회계 반려
                        </span>
                      )}
                      {r.rejected ? (
                        <div className="mt-0.5 max-w-[130px] truncate text-red-700">
                          {r.rejected.what}: {r.rejected.reason}
                        </div>
                      ) : (
                        <>
                          {first ? first.title : ""}
                          {r.e.issues.length > 1 && (
                            <span className="text-slate-400">
                              {" "}
                              외 {r.e.issues.length - 1}
                            </span>
                          )}
                        </>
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

      {blOpen && (
        <BlListDialog
          onClose={() => setBlOpen(false)}
          onDone={(message) => {
            setBlOpen(false);
            setToast(message);
          }}
        />
      )}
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
