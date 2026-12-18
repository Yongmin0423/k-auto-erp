import { useState } from "react";

export function Vin({ value, reference = value }: { value: string; reference?: string }) {
  if (!value) return <span className="text-slate-500">(없음)</span>;
  return (
    <span className="font-mono whitespace-nowrap">
      {value === reference ? value : [...value].map((ch, i) =>
        ch === reference[i] ? ch : (
          <mark key={i} className="bg-red-100 font-bold text-red-800 underline" title={`${i + 1}번째 · 기준 ${reference[i] ?? "없음"}`}>{ch}</mark>
        )
      )}
    </span>
  );
}

export function VinEvidence({ text, reference }: { text: string; reference: string }) {
  return text.split(/\b([A-HJ-NPR-Z0-9]{17})\b/g).map((part, i) =>
    i % 2 ? <Vin key={i} value={part} reference={reference} /> : part
  );
}

export function VehicleVin({ value }: { value: string }) {
  const [result, setResult] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult("복사 완료");
    } catch {
      setResult("번호를 선택해 복사하세요");
    }
  }
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
      <span>VIN</span>
      <span className="select-all"><Vin value={value} /></span>
      <button onClick={copy} aria-live="polite" className="text-teal-800 underline">{result || "복사"}</button>
    </div>
  );
}
