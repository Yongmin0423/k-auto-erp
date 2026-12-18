import { baseDocuments, canVerifyDoc, COUNTERPARTY_LABEL, isAttached, isBaseDoc, isVerified, OWNERSHIP_REASON_LABEL } from "@/domain/checklist";
import { can, isAccountingView } from "@/domain/permissions";
import { dday } from "@/domain/format";
import { invoiceDueOf } from "@/domain/limit";
import type { DocItem, Vehicle } from "@/domain/types";
import { useErpStore } from "@/store/erpStore";
import { MatchedInvoice } from "./InvoiceMatch";

const status = {
  missing: "미첨부",
  uploaded: "확인 전",
  verified: "확인 완료",
  returned: "교체 필요",
};
const action = "rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50";

function invoiceStatus(v: Vehicle, today: string) {
  const p = v.purchase;
  if (p.taxInvoice === "verified") return "✅ 홈택스 매칭 완료";
  if (p.taxInvoice === "missing") return p.invoiceReview?.confirmedAt ? "공제 제외 (회계 확인)" : "발행 불가 검토 중";
  if (p.taxInvoice === "none") return "해당 없음 (개인 매입)";
  if (p.receivedInvoice) return "수취 완료 · 대조 필요";
  const due = invoiceDueOf(v);
  return `발행 대기 · ${due} (${dday(today, due)})`;
}

export function PurchaseDocuments({ v, locked, openDoc, notify }: {
  v: Vehicle;
  locked: boolean;
  openDoc: (name: string, request?: boolean) => void;
  notify: (message: string) => void;
}) {
  const { role, today, uploadDoc } = useErpStore();
  const p = v.purchase;
  const basic = baseDocuments(v);
  const extra = p.documents.filter(d => !isBaseDoc(v, d.name));
  const docs = [...basic, ...extra];
  const attached = docs.filter(isAttached).length;
  const checked = docs.filter(isVerified).length;

  function group(title: string, reason: string, items: DocItem[]) {
    return (
      <div>
        <h4 className="text-sm font-medium">{title}</h4>
        <p className="mt-0.5 text-xs text-slate-500">{reason}</p>
        <ul className="mt-1 divide-y divide-slate-100">
          {items.map(d => (
            <li key={d.name} className="py-2">
              <div className="flex flex-wrap items-center gap-2">
                {d.status === "missing" ? <span>{d.name}</span> :
                  <button onClick={() => openDoc(d.name)} className="text-teal-800 underline underline-offset-2" title="서류 미리보기">{d.name}</button>}
                <span className={`ml-auto text-xs ${d.status === "verified" ? "text-teal-800" : "text-amber-800"}`}>
                  {d.revision && d.revision > 1 ? `${d.revision}차 · ` : ""}{status[d.status]}
                </span>
                {!locked && can(role, "requestDocReplacement") && d.status === "verified" &&
                  <button className={action} onClick={() => openDoc(d.name, true)} title={`${d.name} 교체 요청`}>교체 요청</button>}
                {!locked && can(role, "uploadDoc") && d.status === "missing" &&
                  <button className={action} onClick={() => notify(uploadDoc(v.id, d.name).message)}>올리기</button>}
                {!locked && can(role, "uploadDoc") && (d.status === "uploaded" || d.status === "returned") &&
                  <button className={action} onClick={() => openDoc(d.name)} title={`${d.name} 미리보기에서 교체`}>교체</button>}
                {!locked && can(role, "verifyDoc") && canVerifyDoc(v, d) &&
                  <button className={action} onClick={() => openDoc(d.name)}>열어서 확인</button>}
              </div>
              {d.returned && (
                <p className={`mt-1 text-xs ${d.status === "returned" ? "text-amber-800" : "text-slate-600"}`}>
                  {d.returned.requestedBy === "sales" ? "영업" : "회계"} 요청 · {d.returned.reason}
                </p>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-medium">서류</h3>
        <span className="text-xs text-slate-600">첨부 {attached}/{docs.length} · 확인 완료 {checked}/{docs.length}</span>
      </div>
      {group(`기본 서류 · ${COUNTERPARTY_LABEL[p.counterpartyType]} 매입`,
        p.counterpartyType === "auction" ? "경매 낙찰 내역과 등록 차량을 대조합니다." :
        p.counterpartyType === "individual" ? "개인 매도인의 신분과 차량 소유권을 확인합니다." : "매매계약서와 등록 차량을 대조합니다.", basic)}
      {extra.length > 0 && group(`추가 서류 · ${OWNERSHIP_REASON_LABEL[p.ownershipReason ?? "proxy"]}`,
        `매도인(${p.counterpartyName})과 등록상 소유자(${p.registeredOwner})가 달라 매도 권한을 확인합니다.`, extra)}
      <p className="rounded bg-slate-50 p-2 text-xs text-slate-600">
        {locked ? "승인·선적된 차량의 서류는 조회만 가능합니다." : !isAccountingView(role)
          ? "확인 전 서류는 바로 교체할 수 있습니다. 확인 완료된 서류는 교체 요청에 사유를 남기고 새 사본을 올려 주세요."
          : "기본 서류의 이름을 눌러 교체를 요청할 수 있습니다. 명의 서류는 명의 검토에서 반려합니다."}
      </p>
      <div className="border-t border-slate-200 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h4 className="text-sm font-medium">매입 세금계산서</h4>
          <span className="text-xs">{invoiceStatus(v, today)}</span>
        </div>
        {p.taxInvoice === "verified" && <MatchedInvoice v={v} />}
        {p.taxInvoice === "pending" && <p className="mt-1 text-xs text-slate-500">회계가 홈택스 수취 자료를 매입 내역과 대조해 매칭합니다.</p>}
      </div>
    </section>
  );
}
