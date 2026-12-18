"use client";

import { useState } from "react";

// 반려·정정처럼 사유가 반드시 남아야 하는 처리에 쓰는 입력 창.
// 사유는 상대방 화면과 처리 이력에 그대로 남으므로, 비어 있으면 확인 버튼이 눌리지 않는다.
export function ReasonDialog({
  title,
  description,
  suggestions = [],
  documents,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  suggestions?: readonly string[];
  documents?: readonly string[];
  confirmLabel: string;
  danger?: boolean;
  onConfirm: (reason: string, docName: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [docName, setDocName] = useState("");
  const trimmed = reason.trim();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-slate-600">{description}</p>

        {documents && (
          <label className="mt-4 block text-sm">
            교체할 서류 *
            <select value={docName} onChange={e => setDocName(e.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2">
              <option value="">서류 선택</option>
              {documents.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
        )}
        {suggestions.length > 0 && (
          <div className="mt-4">
            <div className="mb-1 text-xs text-slate-500">자주 쓰는 사유</div>
            <div className="flex flex-wrap gap-1.5">
              {suggestions.map((s) => (
                <button
                  key={s}
                  onClick={() => setReason(s)}
                  className={`rounded-full border px-2.5 py-1 text-xs ${
                    reason === s ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 hover:bg-slate-100"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        <label className="mt-4 block text-sm">
          <span className="text-slate-600">
            사유 <span className="text-red-600">*</span>
          </span>
          <textarea
            autoFocus
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="상대방이 무엇을 고쳐야 하는지 알 수 있게 적어 주세요."
            className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5"
          />
        </label>
        <p className="mt-1 text-xs text-slate-500">사유는 상대방 화면과 처리 이력에 그대로 남습니다.</p>

        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-md border border-slate-300 px-4 py-2 text-sm">
            취소
          </button>
          <button
            disabled={!trimmed || (!!documents && !docName)}
            onClick={() => onConfirm(trimmed, docName)}
            className={`rounded-md px-4 py-2 text-sm text-white disabled:cursor-not-allowed disabled:opacity-40 ${danger ? "bg-red-600" : "bg-slate-900"}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
