"use client";

import { useState } from "react";
import { OWNERSHIP_DOCS, OWNERSHIP_REASON_LABEL } from "@/domain/checklist";
import { addDays, addHoursStamp, dday, usd, won } from "@/domain/format";
import { invoiceDueOf } from "@/domain/limit";
import { LOOKUP_LABEL, OWNER_LABEL, SALE_TYPE_LABEL } from "@/domain/labels";
import Link from "next/link";
import { InvoiceMatch } from "./InvoiceMatch";
import { needsManufactureDate, specialPendingReasons, zeroRateEvidence } from "@/domain/rules";
import type { Issue, Vehicle } from "@/domain/types";
import { ROLE_LABEL, useErpStore, type Role } from "@/store/erpStore";
import { InvoiceSection } from "./InvoiceSection";
import { ShipmentInfo } from "./ShipmentInfo";
import { DocPreviewDialog } from "./DocPreviewDialog";
import { ReasonDialog } from "./ReasonDialog";
import { StatusBadge } from "./StatusBadge";
import type { Row } from "./useBoard";

const LEVEL_STYLE: Record<Issue["level"], string> = {
  block: "border-red-200 bg-red-50",
  pending: "border-slate-300 bg-slate-50",
  review: "border-sky-200 bg-sky-50",
  conditional: "border-amber-200 bg-amber-50",
  account: "border-violet-200 bg-violet-50",
};

const vinTail = (vin: string) => (vin ? `…${vin.slice(-8)}` : "(없음)");

const DOC_STATUS = {
  missing: "❌ 없음",
  uploaded: "📎 올라옴 (확인 전)",
  verified: "✅ 확인 완료",
} as const;

// 매입 세금계산서는 영업이 올리는 서류가 아니라 홈택스 매칭 결과라서 따로 표시한다.
function INVOICE_STATUS(v: Vehicle, today: string): string {
  const t = v.purchase.taxInvoice;
  if (t === "verified") return "✅ 홈택스 매칭 완료";
  if (t === "pending") {
    const due = invoiceDueOf(v);
    if (v.purchase.receivedInvoice) return "수취 완료 · 대조 필요";
    return `❌ 발행 대기 · 기한 ${due} (${dday(today, due)})`;
  }
  if (t === "missing") return v.purchase.invoiceReview?.confirmedAt ? "공제 제외 (회계 확인)" : "발행 불가 검토 중";
  return "— 해당 없음 (개인 매입)";
}

export function VehicleDrawer({
  row,
  onClose,
  notify,
}: {
  row: Row;
  onClose: () => void;
  notify: (m: string) => void;
}) {
  const { v, e, approval, status } = row;
  const domestic = !!v.sale.domesticClaim?.exportDraft;
  const role = useErpStore((s) => s.role);
  const timeline = useErpStore((s) => s.timeline).filter(
    (t) => t.vehicleId === v.id,
  );
  const today = useErpStore((s) => s.today);
  const { uploadDoc, resolveSample, setManufacturedAt } = useErpStore();
  const [preview, setPreview] = useState<string | null>(null);
  const pendingReasons = specialPendingReasons(v);
  const [date, setDate] = useState("");
  const review = role === "accounting" ? row.review?.issue : undefined;
  const reviewDocs = review?.code === "DOC_UNVERIFIED";
  const documents = (
    <section>
      <h3 className="mb-2 font-medium">서류</h3>
      <ul className="space-y-1">
        {v.purchase.documents.map((d) => {
          return (
            <li
              key={d.name}
              className="flex items-center justify-between gap-2"
            >
              {d.status === "missing" ? (
                <span>{d.name}</span>
              ) : (
                <button
                  onClick={() => setPreview(d.name)}
                  className="text-left text-teal-800 underline decoration-teal-300 underline-offset-2 hover:decoration-teal-800"
                  title="서류 미리보기"
                >
                  {d.name}
                </button>
              )}
              <span className="flex items-center gap-2 text-xs">
                {DOC_STATUS[d.status]}
                {d.status === "missing" && role !== "accounting" && (
                  <button
                    onClick={() => uploadDoc(v.id, d.name)}
                    className="rounded border border-slate-300 px-2 py-0.5 hover:bg-slate-100"
                  >
                    올리기
                  </button>
                )}
                {d.status === "uploaded" && role === "accounting" && (
                  <button
                    onClick={() => setPreview(d.name)}
                    className="rounded bg-slate-900 px-2 py-0.5 text-white"
                  >
                    열어서 확인
                  </button>
                )}
              </span>
            </li>
          );
        })}
        <li className="flex items-center justify-between gap-2">
          <span>매입 세금계산서</span>
          <span className="flex items-center gap-2 text-xs">
            {INVOICE_STATUS(v, today)}
            {v.purchase.invoiceNumber && <span>{v.purchase.invoiceNumber}</span>}
          </span>
        </li>
      </ul>
      {v.purchase.taxInvoice === "pending" && role !== "accounting" && (
        <p className="mt-2 text-xs text-slate-500">
          세금계산서는 매입처가 홈택스로 발행합니다. 들어오면 회계가
          매칭합니다.
        </p>
      )}
      {v.purchase.documents.some((d) => d.status === "uploaded") &&
        role !== "accounting" && (
          <p className="mt-2 text-xs text-slate-500">
            올라온 서류는 회계가 열어서 원본을 대조해야 확인이 끝납니다.
          </p>
        )}
    </section>
  );

  return (
    <aside className="flex h-[calc(100vh-200px)] w-[460px] shrink-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
      {preview && (
        <DocPreviewDialog v={v} name={preview} notify={notify} onClose={() => setPreview(null)} />
      )}
      <div className="flex items-start justify-between border-b border-slate-200 p-4">
        <div>
          <div className="text-xs text-slate-500">{v.id}</div>
          <div className="font-semibold">
            {v.model} · {v.year}년식
          </div>
          <div className="font-mono text-xs text-slate-600">{v.vin}</div>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            <span className="text-slate-500">선적</span>
            <StatusBadge status={status} />
            <span className="ml-2 text-slate-500">회계</span>
            {(() => {
              // 부가세 마감 카드와 같은 말을 쓴다: 증빙 미매칭 / 공제 제외(현재 증빙으로는 공제 불가)
              const waiting = e.issues
                .filter((i) => i.code === "INVOICE_PENDING")
                .reduce((a, i) => a + (i.amount ?? 0), 0);
              const excluded = e.issues
                .filter((i) => i.level === "account" && i.code !== "INVOICE_PENDING")
                .reduce((a, i) => a + (i.amount ?? 0), 0);
              if (pendingReasons.length || e.issues.some((i) => i.code === "INVOICE_REVIEW"))
                return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">공제 판정 대기</span>;
              if (!waiting && !excluded)
                return (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">
                    정상
                  </span>
                );
              return (
                <>
                  {waiting > 0 && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200">
                      증빙 미매칭 {won(waiting)}
                    </span>
                  )}
                  {excluded > 0 && (
                    <span className="rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-800 ring-1 ring-violet-200">
                      공제 제외 {won(excluded)}
                    </span>
                  )}
                </>
              );
            })()}
          </div>
        </div>
        <button
          onClick={onClose}
          className="text-slate-400 hover:text-slate-700"
          aria-label="닫기"
        >
          ✕
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4 text-sm">
        {review && <IssueCard key={review.code} issue={review} row={row} role={role} notify={notify} openDoc={setPreview} />}
        {reviewDocs && documents}
        {v.sample && (
          <section className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sky-900">
            <div className="font-medium">
              🧪 검증 예외 샘플 · {v.sample.label}
            </div>
            {v.sample.resolved ? (
              <p className="mt-1 text-xs">
                원인을 해소했습니다(모의). 다시 검사한 결과가 위
                선적 상태입니다.
              </p>
            ) : (
              <>
                <p className="mt-1 text-xs">
                  기본 200대에 없는 경우를 확인하려고 넣은 차량입니다. 정상
                  차량(V-002)을 복사해 한 군데만 틀리게 만들었습니다.
                </p>
                <button
                  onClick={() => {
                    resolveSample(v.id);
                    notify(
                      `${v.sample!.resolveLabel} (모의) · 다시 검사했습니다.`,
                    );
                    if (v.id === "V-210") onClose();
                  }}
                  className="mt-2 rounded bg-sky-700 px-3 py-1 text-xs text-white"
                >
                  모의: {v.sample.resolveLabel}
                </button>
              </>
            )}
          </section>
        )}

        {approval && (
          <section className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
            <div className="font-medium text-emerald-900">
              {approval.type === "conditional" ? "조건부 승인" : "승인"} ·{" "}
              {approval.role} · {approval.at}
            </div>
            {approval.type === "conditional" && (
              <div className="mt-1 text-emerald-800">
                사유: {approval.reason}
                <br />
                세금계산서 수취 기한 {invoiceDueOf(v)} (
                {dday(today, invoiceDueOf(v))}, 매입일 {v.purchase.purchasedAt}{" "}
                기준) ·{" "}
                {v.purchase.taxInvoice === "verified"
                  ? "세금계산서 매칭 완료 · 한도 복구됨"
                  : `매입세액 ${won(approval.amount)} 한도 차감 중`}
              </div>
            )}
          </section>
        )}

        <ShipmentInfo r={row} notify={notify} />

        {v.stage && <InvoiceSection v={v} notify={notify} />}

        {e.issues.length === 0 && !approval && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800">
            선적 요건을 충족했습니다. 승인할 수 있습니다.
          </div>
        )}

        {pendingReasons.length > 0 && (
          <section className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <h3 className="font-medium">특례 판정 대기</h3>
            <p>확인 필요 · {pendingReasons.join(", ")}</p>
            <p className="text-xs">근거가 갖춰질 때까지 공제 대상액에서 보류합니다.</p>
            {needsManufactureDate(v) && role === "accounting" && (
              <div className="flex items-center gap-2 text-xs">
                <label>등록증 제작일 <input className="rounded border bg-white p-1" type="date" max={v.purchase.purchasedAt}
                  value={date} onChange={(e) => setDate(e.target.value)} /></label>
                <button className="rounded bg-slate-900 px-2 py-1 text-white disabled:opacity-40"
                  disabled={!date || date > v.purchase.purchasedAt}
                  onClick={() => notify(setManufacturedAt(v.id, date).message)}>제작일 확인</button>
              </div>
            )}
          </section>
        )}

        {e.issues.filter((i) => i !== review && !(role === "sales" && i.code === "INVOICE_DRAFT")).map((i) => (
          <IssueCard
            key={i.code}
            issue={i}
            row={row}
            role={role}
            notify={notify}
            openDoc={setPreview}
          />
        ))}

        {role === "accounting" && !v.sample && (
          <Link className="block text-sm font-medium text-teal-800 underline underline-offset-2"
            href={`/settlement?vehicle=${v.id}${v.purchase.taxInvoice === "pending" ? "&view=invoices" : ""}`}>
            {v.id} 지급·입금 및 증빙 정산 →
          </Link>
        )}

        {v.stage !== "invoiceDraft" && (
          <section>
            <h3 className="mb-2 font-medium">매입 ↔ 매출 대조</h3>
            <table className="w-full text-xs">
              <thead className="text-slate-500">
                <tr>
                  <th className="py-1 text-left font-normal">항목</th>
                  <th className="py-1 text-left font-normal">매입</th>
                  <th className="py-1 text-left font-normal">
                    {domestic ? "국내 매출" : "매출 (인보이스)"}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="py-1.5 text-slate-500">VIN</td>
                  <td
                    className={`font-mono ${v.purchase.documentVin !== v.vin ? "font-medium text-red-600" : ""}`}
                  >
                    {vinTail(v.purchase.documentVin)}{" "}
                    <span className="font-sans text-slate-400">매입 서류</span>
                  </td>
                  <td
                    className={`font-mono ${v.sale.invoiceVin !== v.vin ? "font-medium text-red-600" : ""}`}
                  >
                    {vinTail(v.sale.invoiceVin)}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-500">상대방</td>
                  <td>{v.purchase.counterpartyName}</td>
                  <td>
                    {v.sale.buyer} ({v.sale.buyerCountry})
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-500">금액</td>
                  <td>
                    {won(v.purchase.amount)} ·{" "}
                    {v.purchase.paymentMethod === "cash" ? "현금" : "계좌이체"}{" "}
                    · 매입 {v.purchase.purchasedAt}
                  </td>
                  <td>
                    {domestic ? `공급가액 ${won(v.sale.amountKrw)}` : `${usd(v.sale.amountUsd)} ≈ ${won(v.sale.amountKrw)}`}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-500">유형</td>
                  <td>
                    {v.purchase.deductionMethod === "usedCarSpecial"
                      ? `중고차 특례 · 제작일 ${v.manufacturedAt || "미확인"}`
                      : "일반 매입세액공제"}
                  </td>
                  <td
                    className={
                      v.sale.saleType === "domesticTaxable" && !v.sale.domesticClaim
                        ? "font-medium text-red-600"
                        : ""
                    }
                  >
                    {SALE_TYPE_LABEL[v.sale.saleType]}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-500">조회</td>
                  <td colSpan={2}>
                    {LOOKUP_LABEL[v.lookup.result]} · {v.lookup.checkedAt} ·{" "}
                    <span className="font-mono">{vinTail(v.vin)}</span>
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 align-top text-slate-500">수출신고</td>
                  <td colSpan={2}>
                    {domestic ? "국내 판매 · 해당 없음" : v.stage ? (
                      <span className="text-slate-500">
                        신고 대기 (수리 결과가 들어오면 신고서와 인보이스를
                        대조)
                      </span>
                    ) : (
                      <>
                        {v.exportDeclaration.no} ·{" "}
                        {v.exportDeclaration.acceptedAt ? (
                          `수리 ${v.exportDeclaration.acceptedAt}`
                        ) : (
                          <span className="font-medium text-red-600">
                            미수리
                          </span>
                        )}
                        <br />
                        신고서 VIN{" "}
                        <span
                          className={`font-mono ${v.exportDeclaration.vin !== v.sale.invoiceVin ? "font-medium text-red-600" : ""}`}
                        >
                          {vinTail(v.exportDeclaration.vin)}
                        </span>{" "}
                        · 바이어{" "}
                        <span
                          className={
                            v.exportDeclaration.buyer !== v.sale.buyer
                              ? "font-medium text-red-600"
                              : ""
                          }
                        >
                          {v.exportDeclaration.buyer}
                        </span>
                      </>
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-500">수출말소</td>
                  <td colSpan={2}>
                    {domestic ? "국내 판매 · 해당 없음" : v.deregisteredAt ? (
                      `말소 ${v.deregisteredAt}`
                    ) : v.stage ? (
                      <span className="text-slate-500">
                        수출신고와 함께 확인
                      </span>
                    ) : (
                      <span className="font-medium text-red-600">미확인</span>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        )}

        {!reviewDocs && documents}

        <section>
          <h3 className="mb-2 font-medium">처리 이력</h3>
          {timeline.length === 0 ? (
            <p className="text-xs text-slate-500">아직 처리 이력이 없습니다.</p>
          ) : (
            <ol className="space-y-2 border-l border-slate-200 pl-3">
              {timeline.map((t) => (
                <li key={t.id} className="text-xs">
                  <div className="text-slate-500">
                    {t.at} · {t.role}
                  </div>
                  <div className="font-medium">{t.action}</div>
                  {t.detail && <div className="text-slate-600">{t.detail}</div>}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </aside>
  );
}

// 사유 입력 창 문구. 반려 사유는 영업 화면에 그대로 보이므로 "무엇을 고치면 되는지"가 드러나게 받는다.
const REASON_DIALOG = {
  requestInvoice: {
    title: "발행 불가 사유 보완", description: "매입처의 회신과 확인 근거를 남겨 주세요.", confirmLabel: "회계에 다시 요청",
  },
  rejectInvoice: {
    title: "발행 불가 사유 반려", description: "영업에서 보완할 내용이나 정정할 거래 유형을 알려 주세요.", confirmLabel: "반려", danger: true,
  },
  claimDomestic: {
    title: "국내 판매로 정정",
    description:
      "이 거래를 수출이 아닌 국내 판매로 정정합니다. 매출세액이 생기므로 회계 확인으로 넘어갑니다.",
    suggestions: [
      "바이어가 국내 업체로 변경됨",
      "수출 계약이 취소되어 국내 딜러에 판매",
      "인보이스 작성 오류 (원래 국내 판매 건)",
    ],
    confirmLabel: "정정하고 회계 확인 요청",
  },
  rejectDomestic: {
    title: "국내 판매 정정 반려",
    description: "영업에 돌려보내 확인이 필요한 부분을 보완하도록 합니다.",
    suggestions: [
      "수출 계약서와 수출신고가 있어 국내 판매로 볼 수 없음",
      "국내 매수인 정보(사업자등록증) 필요",
      "정정 사유 불명확",
    ],
    confirmLabel: "반려",
    danger: true,
  },
  rejectOwner: {
    title: "명의 확인 반려",
    description:
      "반려하면 영업 처리 필요로 돌아가고, 영업이 서류를 보완해 다시 요청합니다.",
    suggestions: [
      "인감증명서 발급일이 3개월 지남",
      "위임장의 소유자 서명·날인 누락",
      "서류상 소유자가 등록원부와 다름",
      "사본 판독 불가 (재스캔 필요)",
    ],
    confirmLabel: "반려",
    danger: true,
  },
} as const;

function IssueCard({
  issue,
  row,
  role,
  notify,
  openDoc,
}: {
  issue: Issue;
  row: Row;
  role: Role;
  notify: (m: string) => void;
  openDoc: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<
    keyof typeof REASON_DIALOG | null
  >(null);
  const {
    relookup,
    fixSaleType,
    claimDomestic,
    confirmDomestic,
    rejectDomestic,
    requestOwnerReview,
    confirmOwner,
    rejectOwner,
    reviewInvoice,
    lookingUp,
    today,
    settings,
  } = useErpStore();
  const v = row.v;
  const busy = lookingUp.includes(v.id);
  // 이 카드가 회계 반려로 영업에게 돌아온 건인지
  const rejectedHere =
    (issue.code === "INVOICE_REVIEW" && row.rejected?.what === "발행 불가 확인") ||
    (issue.code === "OWNER_MISMATCH" && row.rejected?.what === "명의 확인") ||
    (issue.code === "R2" && row.rejected?.what === "국내 판매 정정");
  const isOwner = (r: Role) => role === r;
  const notMine = (who: string) => (
    <span className="text-xs text-slate-500">
      → {who}이(가) 처리합니다. 상단에서 역할을 바꿔 보세요.
    </span>
  );

  let actions: React.ReactNode = null;
  if (
    issue.code === "LOOKUP_TIMEOUT" ||
    issue.code === "RIGHTS" ||
    issue.code === "STOLEN"
  ) {
    actions = isOwner("sales") ? (
      <button
        disabled={busy}
        onClick={() => relookup(v.id)}
        className="rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50"
      >
        {busy ? "조회 중…" : "재조회"}
      </button>
    ) : (
      notMine("영업")
    );
  } else if (issue.code === "R2") {
    const checks = zeroRateEvidence(v);
    const canZeroRate = checks.every((c) => c.ok);
    actions = (
      <div className="w-full space-y-2">
        <div className="rounded bg-white/70 p-2 text-xs">
          <div className="mb-1 font-medium">
            영세율 근거 (관세사 수출신고 결과)
          </div>
          {checks.map((c) => (
            <div
              key={c.label}
              className={c.ok ? "" : "font-medium text-red-700"}
            >
              {c.ok ? "✅" : "❌"} {c.label}{" "}
              <span className="text-slate-500">· {c.detail}</span>
            </div>
          ))}
        </div>
        {isOwner("sales") ? (
          <div className="flex flex-wrap gap-2">
            <button
              disabled={!canZeroRate}
              title={
                canZeroRate
                  ? undefined
                  : "수출신고 내용이 계약과 달라 영세율로 바꿀 수 없습니다"
              }
              onClick={() => notify(fixSaleType(v.id).message)}
              className="rounded bg-slate-900 px-3 py-1 text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              수출이 맞음 → 영세율로 수정
            </button>
            <button
              onClick={() => {
                setAsk("claimDomestic");
              }}
              className="rounded border border-slate-300 bg-white px-3 py-1"
            >
              국내 판매가 맞음 → 정정
            </button>
          </div>
        ) : (
          notMine("영업")
        )}
        {!canZeroRate && isOwner("sales") && (
          <div className="text-xs text-red-700">
            관세사에 수출신고 정정을 요청하고, 정정 결과가 오면 다시 검증합니다.
          </div>
        )}
      </div>
    );
  } else if (issue.code === "INVOICE_REVIEW") {
    const primary = "rounded bg-slate-900 px-3 py-1 text-white";
    const secondary = "rounded border border-slate-300 bg-white px-3 py-1";
    if (role !== issue.owner) actions = notMine(issue.owner === "accounting" ? "회계" : "영업");
    else if (role === "accounting") actions = (
      <>
        <button className={primary} onClick={() => notify(reviewInvoice(v.id, "confirm").message)}>확인 후 공제 제외</button>
        <button className={secondary} onClick={() => setAsk("rejectInvoice")}>반려</button>
      </>
    );
    else actions = (
      <>
        <button className={primary} onClick={() => setAsk("requestInvoice")}>사유 보완 후 요청</button>
        <button className={secondary} onClick={() => notify(reviewInvoice(v.id, "pending").message)}>월합계 발행 예정으로 정정</button>
      </>
    );
  } else if (issue.code === "INVOICE_PENDING") {
    const due = invoiceDueOf(v);
    actions = isOwner("accounting") ? (
      <InvoiceMatch v={v} notify={notify} />
    ) : (
      <span className="text-xs text-slate-600">
        {v.purchase.receivedInvoice
          ? "세금계산서를 수취했습니다. 회계에서 매입 자료와 대조 중입니다."
          : v.sale.domesticClaim || v.sale.domesticDraft
          ? "매입처의 세금계산서를 수취하면 회계가 매칭합니다."
          : row.approval
          ? `조건부 승인했습니다. 세금계산서 수취 기한 ${due} (${dday(today, due)}). 홈택스에 들어오면 회계가 매칭합니다.`
          : row.status === "conditional" && due < today
            ? "수취 기한이 지났습니다. 회계 매칭 후 일반 승인을 요청하세요."
          : row.status === "conditional"
            ? "표에서 체크하고 [선택 차량 승인]으로 조건부 요청합니다."
            : "매입처에 세금계산서 발행을 요청해 주세요."}
      </span>
    );
  } else if (issue.code === "DOMESTIC_CLAIM") {
    actions = isOwner("accounting") ? (
      <div className="flex gap-2">
        <button
          onClick={() => notify(confirmDomestic(v.id).message)}
          className="rounded bg-slate-900 px-3 py-1 text-white"
        >
          국내 매출 확인
        </button>
        <button
          onClick={() => {
            setAsk("rejectDomestic");
          }}
          className="rounded border border-slate-300 bg-white px-3 py-1"
        >
          반려
        </button>
      </div>
    ) : (
      <span className="text-xs text-violet-800">
        회계 확인 중입니다. 다른 차량은 계속 진행할 수 있습니다.
      </span>
    );
  } else if (issue.code === "OWNER_MISMATCH") {
    const reason = v.purchase.ownershipReason ?? "proxy";
    const docs = OWNERSHIP_DOCS[reason];
    const review = v.purchase.ownerReview;
    actions = (
      <div className="space-y-2">
        <div className="rounded bg-white/70 p-2 text-xs">
          <div className="mb-1 font-medium">
            체크리스트 · {OWNERSHIP_REASON_LABEL[reason]}
          </div>
          {docs.map((d) => {
            const has = v.purchase.documents.find(
              (x) => x.name === d && x.status !== "missing",
            );
            return (
              <div key={d}>
                {has?.status === "verified" ? "✅" : has ? "📎" : "❌"}{" "}
                {has ? (
                  <button onClick={() => openDoc(d)} className="underline decoration-slate-400 underline-offset-2 hover:text-teal-800">
                    {d}
                  </button>
                ) : (
                  d
                )}
                {has && has.status !== "verified" && (
                  <span className="text-slate-500"> (대조 전)</span>
                )}
              </div>
            );
          })}
        </div>
        {review && !review.rejectedReason && (
          <div className="text-xs text-sky-800">
            회계 검토 중 · 선적 예정 {review.plannedShipDate} · 응답 기한{" "}
            {addHoursStamp(review.requestedAt, settings.reviewResponseHours)}{" "}
            (요청 {review.requestedAt} + {settings.reviewResponseHours}시간)
          </div>
        )}
        {isOwner("sales") && (!review || review.rejectedReason) && (
          <button
            onClick={() =>
              notify(requestOwnerReview(v.id, addDays(today, 3)).message)
            }
            className="rounded bg-slate-900 px-3 py-1 text-white"
          >
            {review?.rejectedReason
              ? "서류 보완 후 다시 요청"
              : "회계 검토 요청"}
          </button>
        )}
        {isOwner("accounting") && !review && (
          <span className="text-xs text-slate-500">
            영업이 서류를 모두 올리고 요청하면 확인할 수 있습니다.
          </span>
        )}
        {isOwner("accounting") && review && !review.rejectedReason && (
          <div className="flex gap-2">
            <button
              onClick={() => notify(confirmOwner(v.id).message)}
              className="rounded bg-slate-900 px-3 py-1 text-white"
            >
              명의 확인
            </button>
            <button
              onClick={() => {
                setAsk("rejectOwner");
              }}
              className="rounded border border-slate-300 bg-white px-3 py-1"
            >
              반려
            </button>
          </div>
        )}
        {isOwner("sales") &&
          v.purchase.documents.some((d) => d.status === "missing") && (
            <span className="text-xs text-slate-500">
              빠진 서류는 아래 &apos;서류&apos;에서 올립니다. 확인은 회계가
              합니다.
            </span>
          )}
      </div>
    );
  } else if (issue.code === "DOC_SUPPLEMENT") {
    actions = (
      <span className="text-xs text-amber-800">
        표에서 이 차량을 선택해 [선택 차량 승인]으로 조건부 요청합니다.
      </span>
    );
  }

  return (
    <section className={`rounded-lg border p-3 ${LEVEL_STYLE[issue.level]}`}>
      <div className="flex items-center justify-between">
        <div className="font-semibold">{issue.title}</div>
        <span className="text-xs text-slate-500">
          담당: {OWNER_LABEL[issue.owner]}
        </span>
      </div>
      <dl className="mt-2 space-y-1">
        <div>
          <dt className="inline text-slate-500">원인 </dt>
          <dd className="inline">{issue.cause}</dd>
        </div>
        <div>
          <dt className="inline text-slate-500">제한 </dt>
          <dd className="inline">{issue.restricted}</dd>
        </div>
        <div>
          <dt className="inline text-slate-500">해결 </dt>
          <dd className="inline">{role === "accounting" && issue.owner === "accounting" && issue.code === "OWNER_MISMATCH"
            ? "제출 서류를 대조하고 명의를 확인하거나 보완 사유를 적어 반려하세요."
            : issue.fix}</dd>
        </div>
      </dl>
      {issue.level === "block" && (
        <div className="mt-2 text-xs font-medium text-red-800">
          🔒 승인 버튼이 없습니다. {ROLE_LABEL.accounting}도 해제할 수 없습니다.
        </div>
      )}
      {rejectedHere && (
        <div className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-800">
          <span className="font-medium">↩ 회계 반려</span> · {row.rejected!.at}
          <div>사유: {row.rejected!.reason}</div>
        </div>
      )}
      {ask && (
        <ReasonDialog
          {...REASON_DIALOG[ask]}
          onClose={() => setAsk(null)}
          onConfirm={(reason) => {
            if (ask === "rejectInvoice" || ask === "requestInvoice") {
              notify(reviewInvoice(v.id, ask === "rejectInvoice" ? "reject" : "request", reason).message);
            } else if (ask === "claimDomestic") {
              notify(claimDomestic(v.id, reason).message);
            } else if (ask === "rejectDomestic") {
              notify(rejectDomestic(v.id, reason).message);
            } else {
              rejectOwner(v.id, reason);
              notify("반려했습니다. 사유와 함께 영업 차례로 돌아갑니다.");
            }
            setAsk(null);
          }}
        />
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {actions}
        <button
          onClick={() => setOpen(!open)}
          className="ml-auto text-xs text-slate-600 underline"
        >
          {open ? "근거 닫기" : "근거 보기"}
        </button>
      </div>
      {open && (
        <ul className="mt-2 list-disc space-y-0.5 rounded bg-white/70 p-2 pl-5 text-xs text-slate-700">
          {issue.evidence.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
