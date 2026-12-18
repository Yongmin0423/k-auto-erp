"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlarmBell } from "@/components/AlarmCenter";
import { ROLE_LABEL, type Role } from "@/domain/permissions";
import { SAMPLES_TOGGLED, useErpStore } from "@/store/erpStore";

const NAV = [
  { href: "/", label: "① 차량 작업", hint: "차량 단위 · 모든 역할" },
  { href: "/settlement", label: "② 정산 관리", hint: "대금 기록과 증빙 대사" },
  { href: "/control", label: "③ 신고·통제", hint: "회사 단위 · 수정은 회계만" },
];

export function AppHeader() {
  const pathname = usePathname();
  const { role, today, setRole, addDays, setToday, reset, toggleSamples } = useErpStore();
  const hasSamples = useErpStore((s) => s.vehicles.some((v) => v.sample));

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-4 px-6 py-3">
        <div className="mr-4">
          <div className="text-xs text-slate-500">(주)케이오토글로벌</div>
          <div className="font-semibold text-slate-900">중고차 수출 ERP</div>
        </div>

        <nav className="flex gap-1">
          {NAV.map((n) => {
            const active = n.href === "/" ? pathname === "/" : pathname.startsWith(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                title={n.hint}
                className={`rounded-md px-3 py-1.5 text-sm ${
                  active ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                {n.label}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex flex-wrap items-center gap-3 text-sm">
          <div className="flex items-center gap-1 rounded-md border border-slate-200 p-0.5">
            <span className="px-2 text-xs text-slate-500">역할</span>
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
              <button
                key={r}
                onClick={() => setRole(r)}
                className={`rounded px-2.5 py-1 ${
                  role === r ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                {ROLE_LABEL[r]}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <span className="text-xs text-slate-500">시연 기준일</span>
            <input
              type="date"
              value={today}
              onChange={(e) => e.target.value && setToday(e.target.value)}
              className="rounded border border-slate-200 px-2 py-1"
            />
            <button onClick={() => addDays(1)} className="rounded border border-slate-200 px-2 py-1 hover:bg-slate-100">
              +1일
            </button>
          </div>

          {pathname === "/" && (
            <button
              onClick={() => window.dispatchEvent(new CustomEvent(SAMPLES_TOGGLED, { detail: toggleSamples() }))}
              title="기본 200대에 없는 승인 검증 예외(신고 미수리, 신고서 불일치, 서류 없음, VIN 불일치, 말소 미확인, 중복 VIN)를 확인하는 시연용 차량 10대"
              className="rounded border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-100"
            >
              {hasSamples ? "검증 예외 샘플 빼기" : "🧪 검증 예외 샘플 넣기"}
            </button>
          )}

          <button
            onClick={reset}
            className="rounded border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-100"
          >
            시연 데이터 초기화
          </button>
          {/* 알람은 SAP·Oracle·Dynamics·Odoo처럼 헤더 맨 오른쪽에 둔다 */}
          <AlarmBell />
        </div>
      </div>
    </header>
  );
}
