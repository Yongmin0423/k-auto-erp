"use client";

import { useEffect, useState } from "react";
import { COMPANY, docContent, docCopyHtml } from "@/domain/documents";
import type { Vehicle } from "@/domain/types";
import { useErpStore } from "@/store/erpStore";

const STATUS_LABEL = {
  missing: "❌ 없음",
  uploaded: "📎 올라옴 · 회계 확인 전",
  verified: "✅ 회계 확인 완료",
} as const;

// 올라온 매입 서류를 열어 보는 창. 왼쪽은 서류(모의), 오른쪽은 서류 값과 ERP 기준값의 대조.
// 회계는 이 창에서 서류를 본 뒤에만 확인 완료를 누를 수 있다. 다른 값이 있으면 확인 완료가 잠긴다.
export function DocPreviewDialog({
  v,
  name,
  notify,
  onClose,
}: {
  v: Vehicle;
  name: string;
  notify: (message: string) => void;
  onClose: () => void;
}) {
  const role = useErpStore((s) => s.role);
  const verifyDoc = useErpStore((s) => s.verifyDoc);
  const [large, setLarge] = useState(false);
  const doc = v.purchase.documents.find((d) => d.name === name);
  const content = docContent(v, name);
  const mismatches = content.checks.filter((c) => !c.ok);
  const canVerify = role === "accounting" && doc?.status === "uploaded";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!doc || doc.status === "missing") return null;

  const download = () => {
    const blob = new Blob([docCopyHtml(v, name)], { type: "text/html;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${v.purchase.documentVin || v.id}_${name}_모의사본.html`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${name} 미리보기`}
        onClick={(e) => e.stopPropagation()}
        className={`flex flex-col overflow-hidden rounded-xl bg-white shadow-xl ${large ? "h-full w-full" : "max-h-[90vh] w-full max-w-4xl"}`}
      >
        <header className="flex items-center gap-3 border-b border-slate-200 px-5 py-3">
          <div className="min-w-0">
            <h2 className="font-semibold">{name}</h2>
            <p className="text-xs text-slate-500">
              {v.id} · {v.model} · {STATUS_LABEL[doc.status]}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2 text-xs">
            <button onClick={() => setLarge(!large)} className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">
              {large ? "작게 보기" : "크게 보기"}
            </button>
            <button onClick={download} className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50"
              title="실제 서비스에서는 보관한 스캔 원본(PDF)을 내려받습니다">
              내려받기 (모의 사본)
            </button>
            <button onClick={onClose} aria-label="닫기" className="px-2 text-lg text-slate-400 hover:text-slate-700">✕</button>
          </div>
        </header>

        <div className={`grid min-h-0 flex-1 gap-0 overflow-auto ${large ? "lg:grid-cols-[1fr_380px]" : "md:grid-cols-[1fr_320px]"}`}>
          {/* 서류 (모의) */}
          <div className="bg-slate-100 p-5">
            <div className={`relative mx-auto rounded-sm bg-white shadow-md ring-1 ring-slate-200 ${large ? "max-w-3xl p-12 text-base" : "max-w-md p-8 text-sm"}`}>
              <span className="absolute top-3 right-3 rounded border border-slate-300 px-1.5 py-0.5 text-[10px] text-slate-400">모의 스캔본</span>
              <h3 className={`text-center font-semibold tracking-[0.3em] ${large ? "mb-10 text-2xl" : "mb-6 text-lg"}`}>{content.heading}</h3>
              <dl className="divide-y divide-slate-200 border-y border-slate-300">
                {content.fields.map((f) => (
                  <div key={f.label} className="grid grid-cols-[8.5rem_1fr] gap-2 py-2">
                    <dt className="text-slate-500">{f.label}</dt>
                    <dd className={f.label === "차대번호" ? "font-mono" : ""}>{f.value}</dd>
                  </div>
                ))}
              </dl>
              <p className={`text-right text-slate-500 ${large ? "mt-12" : "mt-8"}`}>
                {v.purchase.purchasedAt}
                <br />
                <span className="mt-2 inline-block rounded-full border-2 border-red-400 px-2 py-1 text-xs font-medium text-red-500">
                  {name.includes("인감") ? "인감" : "서명"}
                </span>
              </p>
            </div>
            <p className="mt-3 text-center text-xs text-slate-400">
              시연용으로 차량 정보에서 만든 서류입니다. 실제 서비스에서는 영업이 올린 스캔 파일이 이 자리에 보입니다.
            </p>
          </div>

          {/* 대조 */}
          <aside className="space-y-3 border-l border-slate-200 p-5 text-sm">
            <h3 className="font-medium">원본 대조</h3>
            <table className="w-full text-xs">
              <thead className="text-slate-500">
                <tr><th className="py-1 text-left font-normal">항목</th><th className="text-left font-normal">서류</th><th className="text-left font-normal">ERP 기준</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {content.checks.map((c) => (
                  <tr key={c.label} className={c.ok ? "" : "bg-red-50 text-red-700"}>
                    <td className="py-1.5 pr-2 align-top whitespace-nowrap">{c.ok ? "✅" : "❌"} {c.label}</td>
                    <td className={`pr-2 align-top ${c.label === "차대번호" ? "font-mono text-[10.5px] whitespace-nowrap" : "break-all"}`}>{c.doc || "(없음)"}</td>
                    <td className={`align-top ${c.label === "차대번호" ? "font-mono text-[10.5px] whitespace-nowrap" : "break-all"}`}>
                      {c.erp}
                      <div className="text-[10px] text-slate-400">{c.basis}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {name === "매매계약서" || name === "낙찰 확인서" ? (
              <p className="text-xs text-slate-500">매수인·낙찰자가 {COMPANY}인지도 함께 확인합니다.</p>
            ) : null}

            {mismatches.length > 0 ? (
              <p className="rounded-md bg-red-50 p-2 text-xs text-red-800">
                {mismatches.map((m) => m.label).join(", ")}이(가) ERP와 다릅니다. 확인 완료할 수 없습니다. 영업이 원본을 다시 올리거나 매입 정보를 바로잡아야 합니다.
              </p>
            ) : doc.status === "uploaded" ? (
              <p className="rounded-md bg-slate-50 p-2 text-xs text-slate-600">
                모든 항목이 ERP와 같습니다. 서류 내용과 서명·인감을 확인한 뒤 확인 완료를 누르세요.
              </p>
            ) : null}

            {canVerify ? (
              <button
                disabled={mismatches.length > 0}
                onClick={() => {
                  notify(verifyDoc(v.id, name).message);
                  onClose();
                }}
                className="w-full rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-40"
              >
                확인 완료
              </button>
            ) : doc.status === "uploaded" ? (
              <p className="text-xs text-slate-500">서류 확인은 회계가 합니다.</p>
            ) : null}
          </aside>
        </div>
      </div>
    </div>
  );
}
