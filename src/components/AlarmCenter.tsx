"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  alarms as computeAlarms,
  escalatedFrom,
  LEVEL_LABEL,
  RISK_LABEL,
  unacknowledged,
  type Alarm,
  type AlarmLevel,
} from "@/domain/alarms";
import { won } from "@/domain/format";
import { ROLE_LABEL, type Role } from "@/domain/permissions";
import { useErpStore } from "@/store/erpStore";

// 다른 화면(배너, 통제 설정)에서 알람 패널을 열 때 보내는 이벤트
export const OPEN_ALARMS = "k-auto-erp:open-alarms";
export const openAlarms = () => window.dispatchEvent(new Event(OPEN_ALARMS));

export function useAlarms() {
  const vehicles = useErpStore((s) => s.vehicles);
  const approvals = useErpStore((s) => s.approvals);
  const settings = useErpStore((s) => s.settings);
  const timeline = useErpStore((s) => s.timeline);
  const settingsLog = useErpStore((s) => s.settingsLog);
  const today = useErpStore((s) => s.today);
  return useMemo(
    () => computeAlarms({ vehicles, approvals, settings, timeline, settingsLog, today }),
    [vehicles, approvals, settings, timeline, settingsLog, today],
  );
}

const LEVEL_STYLE: Record<AlarmLevel, { icon: string; badge: string; card: string }> = {
  critical: { icon: "🔴", badge: "bg-red-100 text-red-800", card: "border-red-200 bg-red-50/60" },
  warn: { icon: "🟠", badge: "bg-amber-100 text-amber-900", card: "border-amber-200 bg-amber-50/50" },
  info: { icon: "🔵", badge: "bg-sky-100 text-sky-800", card: "border-slate-200 bg-white" },
};

const roles = (rs: Role[]) => rs.map((r) => ROLE_LABEL[r]).join("·");

// 상단 🔔: 지금 역할이 받아야 하는데 아직 확인하지 않은 알람 수.
// 누르면 SAP·Oracle·Odoo처럼 🔔 아래로 요약 드롭다운이 펼쳐지고, [전체 보기]에서 상세 패널(단계 이력·해소됨)을 연다.
// 배너·통제 설정의 "알람 센터에서 보기"는 바로 전체 보기를 연다.
export function AlarmBell() {
  const [view, setView] = useState<"closed" | "dropdown" | "full">("closed");
  const list = useAlarms();
  const role = useErpStore((s) => s.role);
  const acks = useErpStore((s) => s.alarmAcks);
  const pending = unacknowledged(list, acks, role);
  const critical = pending.some((a) => a.level === "critical");
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOpen = () => setView("full");
    window.addEventListener(OPEN_ALARMS, onOpen);
    return () => window.removeEventListener(OPEN_ALARMS, onOpen);
  }, []);

  // 드롭다운은 바깥을 누르거나 Esc로 닫는다
  useEffect(() => {
    if (view !== "dropdown") return;
    const onDown = (e: MouseEvent) => wrap.current && !wrap.current.contains(e.target as Node) && setView("closed");
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setView("closed");
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [view]);

  return (
    <div ref={wrap} className="relative">
      <button
        onClick={() => setView(view === "dropdown" ? "closed" : "dropdown")}
        aria-label={`알람 센터 · ${ROLE_LABEL[role]} 확인 대기 ${pending.length}건`}
        aria-expanded={view === "dropdown"}
        className={`rounded border px-2.5 py-1 hover:bg-slate-100 ${view === "dropdown" ? "border-slate-400 bg-slate-100" : "border-slate-200"}`}
      >
        🔔 알람
        {pending.length > 0 && (
          <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-xs font-semibold text-white ${critical ? "bg-red-600" : "bg-amber-500"}`}>
            {pending.length}
          </span>
        )}
      </button>
      {view === "dropdown" && <AlarmDropdown list={list} onClose={() => setView("closed")} onShowAll={() => setView("full")} />}
      {view === "full" && <AlarmPanel list={list} onClose={() => setView("closed")} />}
    </div>
  );
}

const LEVELS: AlarmLevel[] = ["critical", "warn", "info"];
const PER_LEVEL = 5; // 단계마다 드롭다운에 보이는 줄 수. 나머지는 전체 보기에서

// 요약 드롭다운: 내 역할이 받는 열린 알람만, 멈춤 → 임박 → 안내 순으로 한 줄씩
function AlarmDropdown({ list, onClose, onShowAll }: { list: Alarm[]; onClose: () => void; onShowAll: () => void }) {
  const role = useErpStore((s) => s.role);
  const acks = useErpStore((s) => s.alarmAcks);
  const mine = list.filter((a) => !a.resolvedAt && a.to.includes(role));
  const resolved = list.filter((a) => a.resolvedAt && a.to.includes(role)).length;
  const pending = unacknowledged(list, acks, role).length;

  return (
    <div
      role="dialog"
      aria-label="알람 요약"
      className="absolute right-0 top-full z-50 mt-2 flex max-h-[75vh] w-[440px] flex-col rounded-lg border border-slate-200 bg-white text-left shadow-xl"
    >
      <div className="border-b border-slate-200 px-4 py-3">
        <div className="flex items-baseline justify-between">
          <span className="font-semibold">알람</span>
          <span className="text-xs text-slate-500">{ROLE_LABEL[role]} 확인 대기 {pending}건</span>
        </div>
        <div className="mt-2 flex gap-1.5 text-xs">
          {LEVELS.map((l) => (
            <span key={l} className={`rounded px-2 py-1 ${LEVEL_STYLE[l].badge}`}>
              {LEVEL_STYLE[l].icon} {LEVEL_LABEL[l]} {mine.filter((a) => a.level === l).length}
            </span>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {mine.length === 0 && <p className="px-4 py-6 text-center text-sm text-slate-500">{ROLE_LABEL[role]}이 받을 열린 알람이 없습니다.</p>}
        {LEVELS.map((l) => {
          const rows = groups(mine.filter((a) => a.level === l));
          if (!rows.length) return null;
          const shown = rows.slice(0, PER_LEVEL);
          const rest = rows.slice(PER_LEVEL).reduce((n, g) => n + g.items.length, 0);
          return (
            <section key={l} className="py-1">
              <h3 className="px-4 pb-1 pt-2 text-xs font-medium text-slate-500">{LEVEL_STYLE[l].icon} {LEVEL_LABEL[l]}</h3>
              <ul>
                {shown.map((g) => (g.items.length >= 3
                  ? <GroupRow key={g.key} items={g.items} onShowAll={onShowAll} />
                  : g.items.map((a) => <AlarmRow key={a.id} a={a} onNavigate={onClose} />)))}
              </ul>
              {rest > 0 && (
                <button onClick={onShowAll} className="px-4 py-1 text-xs text-slate-500 hover:underline">+ {rest}건 더 · 전체 보기에서</button>
              )}
            </section>
          );
        })}
      </div>

      <button
        onClick={onShowAll}
        className="border-t border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        전체 보기 · 단계 이력과 해소됨 {resolved}건 →
      </button>
    </div>
  );
}

function AlarmRow({ a, onNavigate }: { a: Alarm; onNavigate: () => void }) {
  const role = useErpStore((s) => s.role);
  const acks = useErpStore((s) => s.alarmAcks);
  const acknowledge = useErpStore((s) => s.acknowledgeAlarm);
  const acked = acks.some((x) => x.key === a.key && x.role === role);
  const title = a.vehicleId ? (
    <Link href={`/?vehicle=${a.vehicleId}`} onClick={onNavigate} className="hover:underline">{a.title}</Link>
  ) : a.kind === "filingDue" ? (
    <Link href="/control" onClick={onNavigate} className="hover:underline">{a.title}</Link>
  ) : a.title;
  return (
    <li className={`flex items-start gap-2 px-4 py-1.5 text-sm hover:bg-slate-50 ${acked ? "text-slate-500" : ""}`}>
      <span className="mt-0.5 shrink-0 text-xs">{acked ? "·" : "●"}</span>
      <div className="min-w-0 flex-1">
        <div className={`truncate ${acked ? "" : "font-medium"}`}>{title}</div>
        {a.action && <div className="truncate text-xs text-slate-500">{a.action}</div>}
      </div>
      {acked ? (
        <span className="shrink-0 text-xs text-slate-400">확인함</span>
      ) : (
        <button onClick={() => acknowledge(a.key, a.title, a.vehicleId)} className="shrink-0 rounded border border-slate-300 px-1.5 py-0.5 text-xs hover:bg-slate-100">
          확인
        </button>
      )}
    </li>
  );
}

function GroupRow({ items, onShowAll }: { items: Alarm[]; onShowAll: () => void }) {
  const role = useErpStore((s) => s.role);
  const acks = useErpStore((s) => s.alarmAcks);
  const waiting = items.filter((a) => !acks.some((x) => x.key === a.key && x.role === role)).length;
  return (
    <li>
      <button onClick={onShowAll} className="flex w-full items-start gap-2 px-4 py-1.5 text-left text-sm hover:bg-slate-50">
        <span className="mt-0.5 shrink-0 text-xs">{waiting ? "●" : "·"}</span>
        <div className="min-w-0 flex-1">
          <div className={waiting ? "font-medium" : "text-slate-500"}>{groupTitle(items)}</div>
          <div className="truncate text-xs text-slate-500">{items.map((a) => a.vehicleId).filter(Boolean).join(", ")}</div>
        </div>
        <span className="shrink-0 text-xs text-slate-400">{waiting ? `미확인 ${waiting}` : "확인함"} ›</span>
      </button>
    </li>
  );
}

function AlarmPanel({ list, onClose }: { list: Alarm[]; onClose: () => void }) {
  const role = useErpStore((s) => s.role);
  const today = useErpStore((s) => s.today);
  const acks = useErpStore((s) => s.alarmAcks);
  const [tab, setTab] = useState<"open" | "resolved">("open");
  const [mine, setMine] = useState(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const openList = list.filter((a) => !a.resolvedAt);
  const resolved = list.filter((a) => a.resolvedAt).sort((a, b) => b.resolvedAt!.localeCompare(a.resolvedAt!));
  const shown = (tab === "open" ? openList : resolved).filter((a) => !mine || a.to.includes(role));
  const pending = unacknowledged(list, acks, role).length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/20" onClick={onClose}>
      <aside
        role="dialog"
        aria-label="알람 센터"
        className="flex h-full w-full max-w-[480px] flex-col bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-slate-200 px-5 py-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">🔔 알람 센터</h2>
            <button onClick={onClose} aria-label="닫기" className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100">✕</button>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            기준일 {today} · {ROLE_LABEL[role]} 확인 대기 {pending}건. 알람은 조회 결과·기한·매칭 같은 사실로 매번 계산하므로
            누락되거나 지워지지 않고, 조건이 풀려야만 해소됩니다.
          </p>
          <div className="mt-3 flex items-center gap-2 text-sm">
            <button
              onClick={() => setTab("open")}
              className={`rounded-md px-3 py-1.5 ${tab === "open" ? "bg-slate-900 text-white" : "border border-slate-200"}`}
            >
              열린 알람 {openList.filter((a) => !mine || a.to.includes(role)).length}
            </button>
            <button
              onClick={() => setTab("resolved")}
              className={`rounded-md px-3 py-1.5 ${tab === "resolved" ? "bg-slate-900 text-white" : "border border-slate-200"}`}
            >
              해소됨 {resolved.filter((a) => !mine || a.to.includes(role)).length}
            </button>
            <label className="ml-auto flex items-center gap-1 text-xs text-slate-600">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
              내 역할({ROLE_LABEL[role]})만
            </label>
          </div>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto px-5 py-4">
          {shown.length === 0 && (
            <p className="rounded border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500">
              {tab === "open" ? "지금 열린 알람이 없습니다." : "아직 해소된 알람이 없습니다."}
            </p>
          )}
          {groups(shown).map((g) =>
            g.items.length >= 3 ? (
              <details key={g.key} className={`rounded-lg border ${LEVEL_STYLE[g.items[0].level].card}`}>
                <summary className="cursor-pointer px-3 py-2 text-sm">
                  <Head a={g.items[0]} />
                  <span className="font-medium">{groupTitle(g.items)}</span>
                  <span className="text-xs text-slate-500"> · 받는 사람 {roles(g.items[0].to)} · 펼쳐 보기</span>
                  {g.items[0].action && <div className="mt-0.5 text-xs text-slate-600">자동 조치: {g.items[0].action}</div>}
                </summary>
                <div className="space-y-2 border-t border-slate-200 p-2">
                  {g.items.map((a) => <AlarmCard key={a.id} a={a} onNavigate={onClose} />)}
                </div>
              </details>
            ) : (
              g.items.map((a) => <AlarmCard key={a.id} a={a} onNavigate={onClose} />)
            ),
          )}
        </div>

        <p className="border-t border-slate-200 px-5 py-3 text-xs text-slate-500">
          시연에서는 화면 안 알림으로 보여줍니다. 실제 메일·메신저 발송 연동은 이번 범위 밖입니다.
        </p>
      </aside>
    </div>
  );
}

// 같은 종류·단계가 3건 이상이면 한 줄로 묶어 첫 화면이 알람으로 덮이지 않게 한다.
function groups(list: Alarm[]) {
  const out: { key: string; items: Alarm[] }[] = [];
  for (const a of list) {
    const key = `${a.kind}@${a.level}@${a.resolvedAt ? "r" : "o"}`;
    const g = out.find((x) => x.key === key);
    if (g) g.items.push(a);
    else out.push({ key, items: [a] });
  }
  return out;
}

const GROUP_TITLE: Record<Alarm["kind"], string> = {
  stolen: "도난 신고 차량",
  rights: "압류·저당 미해소",
  lookupFailed: "압류·도난 조회 실패",
  blocked: "그 밖의 선적 차단",
  invoiceDue: "세금계산서 수취 기한",
  loadDue: "적재 기한",
  limitLow: "한도 잔여",
  filingDue: "부가세 신고 기한",
  reviewResponse: "명의 검토 응답",
};
const groupTitle = (items: Alarm[]) => `${GROUP_TITLE[items[0].kind]} ${items.length}대`;

function Head({ a }: { a: Alarm }) {
  const s = LEVEL_STYLE[a.level];
  return (
    <span className={`mr-2 inline-block rounded px-1.5 py-0.5 text-xs ${a.resolvedAt ? "bg-emerald-100 text-emerald-800" : s.badge}`}>
      {a.resolvedAt ? "✅ 해소" : `${s.icon} ${LEVEL_LABEL[a.level]}`} · {RISK_LABEL[a.risk]}
    </span>
  );
}

function AlarmCard({ a, onNavigate }: { a: Alarm; onNavigate: () => void }) {
  const role = useErpStore((s) => s.role);
  const acks = useErpStore((s) => s.alarmAcks);
  const acknowledge = useErpStore((s) => s.acknowledgeAlarm);
  const myAck = acks.find((x) => x.key === a.key && x.role === role);
  const others = acks.filter((x) => x.key === a.key && x.role !== role);
  const from = escalatedFrom(a);
  const forMe = a.to.includes(role);

  return (
    <article className={`rounded-lg border p-3 text-sm ${a.resolvedAt ? "border-emerald-200 bg-emerald-50/40" : LEVEL_STYLE[a.level].card}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <Head a={a} />
          <div className="mt-1 font-medium">{a.title}</div>
        </div>
        {a.amount !== undefined && <div className="shrink-0 text-xs text-slate-600">{won(a.amount)}</div>}
      </div>

      <dl className="mt-2 space-y-0.5 text-xs">
        <div>
          <dt className="inline text-slate-500">받는 사람 </dt>
          <dd className="inline">
            {roles(a.to)}
            {from && <span className="font-medium text-red-700"> (처음 {roles(from)} → 지금 {roles(a.to)}, 단계가 올라감)</span>}
          </dd>
        </div>
        {a.action && (
          <div>
            <dt className="inline text-slate-500">자동 조치 </dt>
            <dd className="inline">{a.action}</dd>
          </div>
        )}
        {a.resolvedAt && (
          <div>
            <dt className="inline text-slate-500">해소 </dt>
            <dd className="inline text-emerald-800">{a.resolvedAt} · {a.resolution}</dd>
          </div>
        )}
      </dl>

      {a.steps.length > 0 ? (
        <ol className="mt-2 space-y-0.5 border-l-2 border-slate-200 pl-3 text-xs text-slate-600">
          {a.steps.map((s) => (
            <li key={s.date + s.label}>
              <span className="tabular-nums">{s.date}</span> {s.label} → {roles(s.to)}
            </li>
          ))}
          {a.next && (
            <li className="text-slate-400">
              <span className="tabular-nums">{a.next.date}</span> {a.next.label} → {roles(a.next.to)} (예정)
            </li>
          )}
        </ol>
      ) : (
        <p className="mt-2 text-xs text-slate-500">지금 상태 기준 알람입니다. 조건이 바뀌면 바로 사라집니다.</p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        {a.vehicleId && (
          <Link href={`/?vehicle=${a.vehicleId}`} onClick={onNavigate} className="rounded border border-slate-300 bg-white px-2 py-1 hover:bg-slate-50">
            차량 열기
          </Link>
        )}
        {a.kind === "filingDue" && (
          <Link href="/control" onClick={onNavigate} className="rounded border border-slate-300 bg-white px-2 py-1 hover:bg-slate-50">
            부가세 마감 열기
          </Link>
        )}
        {!a.resolvedAt && forMe && !myAck && (
          <button onClick={() => acknowledge(a.key, a.title, a.vehicleId)} className="rounded bg-slate-900 px-2 py-1 text-white">
            확인
          </button>
        )}
        {[...(myAck ? [myAck] : []), ...others].map((x) => (
          <span key={x.role} className="text-slate-500">확인: {ROLE_LABEL[x.role]} {x.at}</span>
        ))}
      </div>
    </article>
  );
}
