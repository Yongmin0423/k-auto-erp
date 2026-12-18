import { create } from "zustand";
import { persist } from "zustand/middleware";
import { exceptionSamples, resolveSample as resolveSampleIn, SAMPLE_CASES, SAMPLE_IDS } from "@/data/exceptions";
import { generate, RATE } from "@/data/generate";
import { balances, paymentHold, type PaymentKind } from "@/domain/settlement";
import { docMismatches } from "@/domain/documents";
import { compareInvoice } from "@/domain/invoiceMatch";
import { mockInvoice } from "@/data/mockInvoice";
import { mockDeclaration, mockDocumentCheck, mockLookup } from "@/data/mockIntake";
import { mockBlList } from "@/data/mockShipment";
import { loadDeadlineOf, taxPeriodOf } from "@/domain/shipment";
import { canConfirmPurchase, invoiceProblems, missingPurchaseFields, nextVehicleId, vehicleFromPurchase, vinProblem, type InvoiceDraft, type PurchaseForm } from "@/domain/intake";
import { activeOwnerReview, ownerReplacementPending, baseDocuments, canVerifyDoc, COUNTERPARTY_LABEL, DEFAULT_SETTINGS, isAttached, isBaseDoc, ownerRequestBlock, ownershipChecklist, ownershipDocs } from "@/domain/checklist";
import { addDays as shiftDate, addHoursStamp, nowStamp, won } from "@/domain/format";
import { checkRequest, invoiceDueOf, limitUsage } from "@/domain/limit";
import { exclusionSummary, planApproval } from "@/domain/approval";
import { awaitingInvoiceReview, evaluate, inputVat, needsManufactureDate, zeroRateEvidence } from "@/domain/rules";
import { can, deniedMessage, ROLE_LABEL, type Action, type Role } from "@/domain/permissions";
import type { AlarmAck } from "@/domain/alarms";
import type { Approval, ControlSettings, CounterpartyType, SettingsChange, TimelineEvent, Vehicle } from "@/domain/types";

// 시연 기준일. 날짜 이동 버튼으로 기한 알림을 재현한다.
const DEMO_START_DATE = "2026-12-17";

// 상단 시연 도구에서 샘플을 넣고 뺐다는 알림. 차량 작업 화면이 필터와 안내를 맞춘다.
export const SAMPLES_TOGGLED = "erp:samples-toggled";

export interface ActionResult {
  ok: boolean;
  message: string;
}

interface ErpState {
  resetCount: number;
  role: Role;
  today: string;
  vehicles: Vehicle[];
  approvals: Approval[];
  settings: ControlSettings;
  settingsLog: SettingsChange[];
  timeline: TimelineEvent[];
  alarmAcks: AlarmAck[]; // 알람 '확인함' 기록 (알람 자체는 저장하지 않고 매번 계산한다)
  lookingUp: string[]; // 재조회 중인 차량

  setRole: (role: Role) => void;
  addDays: (n: number) => void;
  setToday: (date: string) => void;
  reset: () => void;
  acknowledgeAlarm: (key: string, title: string, vehicleId?: string) => void;

  relookup: (id: string) => Promise<ActionResult>;
  fixSaleType: (id: string) => ActionResult;
  claimDomestic: (id: string, reason: string, draft?: InvoiceDraft) => ActionResult;
  confirmDomestic: (id: string) => ActionResult;
  rejectDomestic: (id: string, reason: string) => ActionResult;
  requestOwnerReview: (id: string, plannedShipDate: string) => ActionResult;
  confirmOwner: (id: string) => ActionResult;
  rejectOwner: (id: string, reason: string, docName: string) => ActionResult;
  requestDocReplacement: (id: string, docName: string, reason: string) => ActionResult;
  returnDoc: (id: string, docName: string, reason: string) => ActionResult;
  approve: (ids: string[], conditional?: { reason: string }) => ActionResult;
  uploadDoc: (id: string, docName: string) => ActionResult;
  verifyDoc: (id: string, docName: string) => ActionResult;
  recordPayment: (id: string, kind: PaymentKind, amount: number) => ActionResult;
  receiveInvoices: (ids: string[], corrected?: boolean) => ActionResult;
  matchInvoices: (ids: string[]) => ActionResult;
  setManufacturedAt: (id: string, date: string) => ActionResult;
  reviewInvoice: (id: string, action: "confirm" | "reject" | "request" | "pending", reason?: string) => ActionResult;
  updateSettings: (patch: Partial<ControlSettings>) => ActionResult;
  registerPurchase: (form: PurchaseForm, retried: boolean) => ActionResult & { id?: string };
  saveInvoice: (id: string, draft: InvoiceDraft, confirm: boolean) => ActionResult;
  loadDeclaration: (id: string) => ActionResult;
  loadBlList: () => ActionResult;
  setShippedAt: (id: string, date: string) => ActionResult;
  toggleSamples: () => boolean; // 넣었으면 true
  resolveSample: (id: string) => void;
}

const show = (x: unknown) =>
  Array.isArray(x)
    ? x.length
      ? x.map((k) => COUNTERPARTY_LABEL[k as CounterpartyType] ?? k).join(", ")
      : "(없음)"
    : typeof x === "number" && x >= 10_000
      ? won(x)
      : String(x);

const fresh = () => ({
  role: "sales" as Role,
  today: DEMO_START_DATE,
  vehicles: generate(),
  approvals: [] as Approval[],
  settings: { ...DEFAULT_SETTINGS },
  settingsLog: [] as SettingsChange[],
  timeline: [] as TimelineEvent[],
  alarmAcks: [] as AlarmAck[],
  lookingUp: [] as string[],
});

// localStorage에 저장하는 것은 업무 데이터뿐이다. 재조회 중 표시, 초기화 횟수, 처리 함수는 저장하지 않는다.
type Saved = Pick<ErpState, "role" | "today" | "vehicles" | "approvals" | "settings" | "settingsLog" | "timeline" | "alarmAcks">;
const savedOf = ({ role, today, vehicles, approvals, settings, settingsLog, timeline, alarmAcks }: Saved): Saved =>
  ({ role, today, vehicles, approvals, settings, settingsLog, timeline, alarmAcks });

export const useErpStore = create<ErpState>()(
  persist(
    (set, get) => {
      const log = (action: string, vehicleId?: string, detail?: string) =>
        set((s) => ({
          timeline: [
            { id: s.timeline.length + 1, vehicleId, at: nowStamp(s.today), role: ROLE_LABEL[s.role], action, detail },
            ...s.timeline,
          ],
        }));
      const patchVehicle = (id: string, fn: (v: Vehicle) => Vehicle) =>
        set((s) => ({ vehicles: s.vehicles.map((v) => (v.id === id ? fn(structuredClone(v)) : v)) }));

      const locked = (v: Vehicle) => !!v.shipment || get().approvals.some(a => a.vehicleId === v.id);

      // 모든 업무 처리 함수의 첫 줄에서 부른다. 지금 역할이 권한 표(PERMISSIONS)에 없으면
      // 실패 결과를 돌려주고, 있으면 undefined를 돌려줘 함수가 이어서 상태 검사를 하게 한다.
      // 화면이 버튼을 숨기거나 잠그는 것과 별개로, 어떤 경로로 불려도 여기서 한 번 더 막는다.
      const guard = (action: Action): ActionResult | undefined =>
        can(get().role, action) ? undefined : { ok: false, message: deniedMessage(action) };

      // 처리 함수는 권한(guard) → 차량(findVehicle) → 업무 조건 순서로 검사한다.
      // 차량이 없으면 업무 조건 안내 대신 이 결과를 돌려준다. 화면은 표에 있는 ID만 넘기지만,
      // 스토어는 어떤 경로로 불려도 멈추지 않고 실패 결과를 돌려준다.
      const findVehicle = (id: string) => get().vehicles.find((v) => v.id === id);
      const notFound = (id: string): ActionResult => ({ ok: false, message: `차량 ${id}을(를) 찾을 수 없습니다.` });

      // 서류의 현재 확인만 해제한다. 교체 사유와 종전 확인 기록은 차량 이력에 남긴다.
      const requestReplacement = (id: string, docName: string, reason: string, requester: Role): ActionResult => {
        const denied = guard(requester === "sales" ? "requestDocReplacement" : "returnDoc");
        if (denied) return denied;
        const v = findVehicle(id);
        if (!v) return notFound(id);
        const doc = v.purchase.documents.find(d => d.name === docName);
        const sales = requester === "sales";
        if (!doc || locked(v) || !reason.trim() ||
            (sales ? doc.status !== "verified" :
              !isBaseDoc(v, docName) || (doc.status !== "uploaded" && doc.status !== "verified"))) {
          return { ok: false, message: "현재 이 서류의 교체를 요청할 수 없습니다." };
        }
        const at = nowStamp(get().today);
        patchVehicle(id, x => {
          const target = x.purchase.documents.find(d => d.name === docName)!;
          target.status = "returned";
          target.returned = { reason: reason.trim(), at, requestedBy: requester };
          if (!isBaseDoc(x, docName)) x.purchase.ownerConfirmed = false;
          return x;
        });
        log("서류 교체 요청", id, `${docName} · ${doc.revision ?? 1}차 사본 · ${reason.trim()}`);
        return { ok: true, message: sales
          ? `${docName} 교체 요청을 기록했습니다. 새 사본을 올려 주세요.`
          : `${docName} 교체를 영업에 요청했습니다.` };
      };

      return {
        ...fresh(),
        resetCount: 0,

        setRole: (role) => set({ role }),
        addDays: (n) => set((s) => ({ today: shiftDate(s.today, n) })),
        setToday: (today) => set({ today }),
        reset: () => set((s) => ({ ...fresh(), resetCount: s.resetCount + 1 })),

        // 알람 확인은 권한 대상 업무가 아니라 "내가 봤다"는 기록이다. 역할·단계별로 한 번만 남기고,
        // 감사 때 "누가 언제 이 알람을 봤는가"를 보여주도록 차량 이력에도 남긴다.
        acknowledgeAlarm: (key, title, vehicleId) => {
          const { role, alarmAcks } = get();
          if (alarmAcks.some((a) => a.key === key && a.role === role)) return;
          set({ alarmAcks: [...alarmAcks, { key, role, at: nowStamp(get().today) }] });
          log("알람 확인", vehicleId, title);
        },

        // 조회 결과는 Mock: 0.8초 뒤 '이상 없음'으로 돌아온다.
        relookup: async (id) => {
          const denied = guard("relookup");
          if (denied) return denied;
          if (!findVehicle(id)) return notFound(id);
          set((s) => ({ lookingUp: [...s.lookingUp, id] }));
          await new Promise((r) => setTimeout(r, 800));
          const before = findVehicle(id);
          // 기다리는 사이 시연 데이터를 초기화하면 조회 대상이 사라진다.
          if (!before || !get().lookingUp.includes(id)) return { ok: false, message: "재조회가 취소되었습니다." };
          const result = before.lookup.result === "timeout" ? "clear" : before.lookup.result;
          const previous = result !== before.lookup.result ? { result: before.lookup.result, checkedAt: before.lookup.checkedAt } : before.lookup.previous;
          patchVehicle(id, (v) => ({ ...v, lookup: { ...v.lookup, result, checkedAt: nowStamp(get().today), previous } }));
          set((s) => ({ lookingUp: s.lookingUp.filter((x) => x !== id) }));
          const summary = result === "clear" ? "이상 없음" : "변동 없음 (차단 유지)";
          log("재조회", id, `결과: ${summary}`);
          return { ok: true, message: `${id} 재조회 결과: ${summary}` };
        },

        // 영세율로 바꾸려면 수출신고가 뒷받침해야 한다. 근거가 없으면 영업이 0%로 바꿀 수 없다.
        fixSaleType: (id) => {
          const denied = guard("fixSaleType");
          if (denied) return denied;
          const v = findVehicle(id);
          if (!v) return notFound(id);
          if (v.stage || v.sale.domesticClaim) {
            return { ok: false, message: "현재 단계에서는 영세율로 변경할 수 없습니다." };
          }
          const checks = zeroRateEvidence(v);
          const failed = checks.filter((c) => !c.ok);
          if (failed.length) return { ok: false, message: `영세율 근거가 부족합니다: ${failed.map((c) => c.label).join(", ")}` };
          patchVehicle(id, (x) => {
            x.sale.saleType = "zeroRateExport";
            x.sale.domesticRejected = undefined;
            return x;
          });
          log("매출 유형 수정", id, `국내 과세 → 영세율 수출 · 근거: 수출신고 ${v.exportDeclaration.no} 수리(${v.exportDeclaration.acceptedAt}), VIN·바이어 일치`);
          return { ok: true, message: "수출신고 근거를 확인하고 '영세율 수출'로 고쳤습니다." };
        },

        claimDomestic: (id, reason, draft) => {
          const denied = guard("claimDomestic");
          if (denied) return denied;
          const { today } = get();
          const v = findVehicle(id);
          if (!v) return notFound(id);
          if (v.sale.domesticClaim || !reason.trim()) {
            return { ok: false, message: "영업에서 정정 사유와 현재 검토 상태를 확인하세요." };
          }
          const at = nowStamp(today);
          const claim = { at, reason: reason.trim() };
          if (draft) {
            const domestic = draft.domesticDraft;
            if (v.stage !== "invoiceDraft" || !domestic) return { ok: false, message: "국내 판매 초안을 확인하세요." };
            const problems = invoiceProblems(v, draft);
            if (problems.length) return { ok: false, message: problems.map((p) => p.cause).join(" / ") };
            const { buyer, buyerCountry, amountUsd, invoiceVin } = draft;
            patchVehicle(id, (x) => {
              x.stage = undefined;
              x.sale = {
                buyer: domestic.buyer.trim(), buyerCountry: "대한민국", amountKrw: domestic.amountKrw,
                amountUsd: 0, invoiceVin, saleType: "domesticTaxable",
                domesticClaim: { ...claim, exportDraft: { buyer, buyerCountry, amountUsd } },
              };
              return x;
            });
          } else {
            if (v.stage || v.sale.saleType !== "domesticTaxable") return { ok: false, message: "매출 유형을 확인하세요." };
            patchVehicle(id, (x) => {
              x.sale.domesticClaim = claim;
              x.sale.domesticRejected = undefined;
              return x;
            });
          }
          const detail = draft?.domesticDraft;
          const sale = detail ? `${detail.buyer.trim()} · 공급가액 ${won(detail.amountKrw)} · ` : "";
          log("국내 판매로 정정", id, `${sale}사유: ${claim.reason} · 회계 확인 요청`);
          return { ok: true, message: "국내 판매로 회계 확인을 요청했습니다. 수출 선적은 보류됩니다." };
        },

        confirmDomestic: (id) => {
          const denied = guard("confirmDomestic");
          if (denied) return denied;
          const { today } = get();
          const v = findVehicle(id);
          if (!v) return notFound(id);
          const claim = v.sale.domesticClaim;
          if (!claim || claim.confirmedAt) {
            return { ok: false, message: "회계 확인 대기 중인 거래만 처리할 수 있습니다." };
          }
          patchVehicle(id, (x) => {
            x.sale.domesticClaim = { ...claim, confirmedAt: nowStamp(today) };
            return x;
          });
          log("국내 매출 확인", id, `수출 대상 제외 · 매출세액 ${won(Math.round(v.sale.amountKrw / 10))} · ${claim.reason}`);
          return { ok: true, message: "국내 매출로 확인했습니다. 수출 선적 대상에서 제외합니다." };
        },

        rejectDomestic: (id, reason) => {
          const denied = guard("rejectDomestic");
          if (denied) return denied;
          const { today } = get();
          const v = findVehicle(id);
          if (!v) return notFound(id);
          const claim = v.sale.domesticClaim;
          if (!claim || claim.confirmedAt || !reason.trim()) {
            return { ok: false, message: "회계 확인 대기 상태와 반려 사유를 확인하세요." };
          }
          patchVehicle(id, (x) => {
            if (claim.exportDraft) {
              x.stage = "invoiceDraft";
              const { buyer, amountKrw } = x.sale;
              x.sale = { ...x.sale, ...claim.exportDraft, domesticDraft: { buyer, amountKrw } };
            }
            x.sale.domesticClaim = undefined;
            x.sale.domesticRejected = { at: nowStamp(today), reason: reason.trim() };
            return x;
          });
          log("국내 판매 정정 반려", id, `${reason.trim()} · 영업 차례로 돌아감`);
          return { ok: true, message: "반려했습니다. 사유와 함께 영업 차례로 돌아갑니다." };
        },

        // 체크리스트 서류가 모두 올라와야 회계에 요청할 수 있다. 회계는 완성된 건만 받는다.
        requestOwnerReview: (id, plannedShipDate) => {
          const denied = guard("requestOwnerReview");
          if (denied) return denied;
          const v = findVehicle(id);
          if (!v) return notFound(id);
          if (locked(v) || v.purchase.ownerConfirmed ||
              v.purchase.registeredOwner === v.purchase.counterpartyName ||
              (v.purchase.ownerReview && !v.purchase.ownerReview.rejectedReason)) {
            return { ok: false, message: "현재 명의 검토를 요청할 수 없습니다." };
          }
          const blocked = ownerRequestBlock(v);
          if (blocked) return { ok: false, message: blocked };
          const requestedAt = nowStamp(get().today);
          patchVehicle(id, (x) => {
            x.purchase.ownerReview = { requestedAt, plannedShipDate };
            return x;
          });
          log("회계 검토 요청", id, `선적 예정일 ${plannedShipDate} · 응답 기한 ${addHoursStamp(requestedAt, get().settings.reviewResponseHours)}`);
          return { ok: true, message: "회계 검토를 요청했습니다. 회계 확인 중으로 넘어갔고, 다른 차량은 계속 진행할 수 있습니다." };
        },

        confirmOwner: (id) => {
          const denied = guard("confirmOwner");
          if (denied) return denied;
          const v = findVehicle(id);
          if (!v) return notFound(id);
          if (!activeOwnerReview(v) || locked(v)) {
            return { ok: false, message: "영업의 검토 요청 후 확인할 수 있습니다." };
          }
          const { required: docs, notAttached, unverified } = ownershipChecklist(v);
          if (notAttached.length) return { ok: false, message: `체크리스트 서류가 없습니다: ${notAttached.join(", ")}` };
          // 서류마다 열어서 원본 대조(verifyDoc)를 끝낸 뒤에만 명의를 확인한다. 버튼 하나로 일괄 '확인 완료' 처리하지 않는다.
          if (unverified.length) return { ok: false, message: `먼저 서류를 열어 원본을 대조하세요: ${unverified.join(", ")}` };
          patchVehicle(id, (x) => {
            x.purchase.ownerConfirmed = true;
            return x;
          });
          log("명의 확인", id, `체크리스트 ${docs.length}/${docs.length} 원본 대조 완료`);
          return { ok: true, message: "명의 확인 완료. 선적 판정을 다시 계산했습니다." };
        },

        rejectOwner: (id, reason, docName) => {
          const denied = guard("rejectOwner");
          if (denied) return denied;
          const v = findVehicle(id);
          if (!v) return notFound(id);
          const review = activeOwnerReview(v);
          if (locked(v) || !review || !reason.trim() ||
              !ownershipDocs(v).includes(docName) ||
              !isAttached(v.purchase.documents.find(d => d.name === docName))) {
            return { ok: false, message: "검토 중인 명의 서류와 반려 사유를 확인하세요." };
          }
          const at = nowStamp(get().today);
          patchVehicle(id, x => {
            x.purchase.ownerReview = { ...review, rejectedReason: reason, rejectedAt: at, rejectedDoc: docName };
            const doc = x.purchase.documents.find(d => d.name === docName)!;
            doc.status = "returned";
            doc.returned = { reason, at, requestedBy: "accounting" };
            return x;
          });
          log("명의 확인 반려", id, `${docName} · ${reason}`);
          return { ok: true, message: `${docName} 교체를 영업에 요청했습니다.` };
        },

        // 최종 승인 단계의 재검사: 누르는 순간 목록과 같은 규칙으로 다시 평가해 승인 가능/조건부만 승인한다.
        approve: (ids, conditional) => {
          const denied = guard("approve");
          if (denied) return denied;
          const { vehicles, approvals, settings, today, role, lookingUp } = get();
          const plan = planApproval(ids, vehicles, approvals, settings, { lookingUp, today });
          const { normal, excluded, already } = plan;
          const cond = plan.conditional;
          if (!normal.length && !cond.length) {
            return {
              ok: false,
              message: excluded.length
                ? `승인할 수 있는 차량이 없습니다. 제외 ${excluded.length}대: ${exclusionSummary(excluded)}`
                : `이미 승인된 차량입니다 (${already.length}대). 다시 기록하지 않습니다.`,
            };
          }

          if (cond.length && !conditional?.reason.trim()) {
            return { ok: false, message: "조건부 후보가 포함되어 있습니다. 사유를 입력해 주세요." };
          }
          if (cond.length) {
            const { available } = limitUsage(vehicles, approvals, settings);
            const check = checkRequest(cond.map((v) => inputVat(v.purchase.amount)), available);
            if (!check.ok) {
              return {
                ok: false,
                message: `선택한 조건부 ${cond.length}대의 매입세액 ${won(check.total)}이 잔여 한도 ${won(available)}을 ${won(check.over)} 초과합니다. ${check.fit}대까지 요청할 수 있습니다.`,
              };
            }
          }

          const at = nowStamp(today);
          const newApprovals: Approval[] = [
            ...normal.map((v) => ({ vehicleId: v.id, type: "normal" as const, at, role: ROLE_LABEL[role], amount: 0 })),
            ...cond.map((v) => ({
              vehicleId: v.id,
              type: "conditional" as const,
              at,
              role: ROLE_LABEL[role],
              reason: conditional!.reason,
              dueDate: invoiceDueOf(v),
              amount: inputVat(v.purchase.amount),
            })),
          ];
          set({ approvals: [...approvals, ...newApprovals] });
          normal.forEach((v) => log("승인", v.id, "재검사 통과"));
          excluded.forEach((x) => log("승인 제외", x.id, `${x.reason} · ${x.next}`));
          cond.forEach((v) =>
            log("조건부 승인", v.id, `${conditional!.reason} · 세금계산서 수취 기한 ${invoiceDueOf(v)} (매입일 ${v.purchase.purchasedAt} 기준) · 매입세액 ${won(inputVat(v.purchase.amount))} 한도 차감`),
          );
          return {
            ok: true,
            message:
              `${normal.length}대 승인${cond.length ? `, 조건부 ${cond.length}대 승인` : ""}` +
              (excluded.length ? ` · 재검사에서 ${excluded.length}대 제외: ${exclusionSummary(excluded)}` : "") +
              (already.length ? ` · 이미 승인 ${already.length}대는 다시 기록하지 않음` : ""),
          };
        },

        requestDocReplacement: (id, name, reason) => requestReplacement(id, name, reason, "sales"),
        returnDoc: (id, name, reason) => requestReplacement(id, name, reason, "accounting"),

        uploadDoc: (id, docName) => {
          const denied = guard("uploadDoc");
          if (denied) return denied;
          const v = findVehicle(id);
          if (!v) return notFound(id);
          const doc = (isBaseDoc(v, docName) ? baseDocuments(v) : v.purchase.documents).find(d => d.name === docName);
          if (!doc || locked(v) || doc.status === "verified") {
            return { ok: false, message: "영업은 승인 전 미첨부·확인 전·반려 서류만 올릴 수 있습니다." };
          }
          const replace = isAttached(doc);
          const revision = replace ? (doc.revision ?? 1) + 1 : 1;
          patchVehicle(id, x => {
            const p = x.purchase;
            const target = p.documents.find(d => d.name === docName);
            if (target) {
              target.status = "uploaded";
              target.revision = revision;
              // 재검토 화면에서 교체 사유를 함께 보여주고 확인이 끝나면 이력에만 남긴다.
            } else {
              p.documents.push({ name: docName, status: "uploaded", revision });
            }
            if (!isBaseDoc(x, docName) && doc.status === "returned" && doc.returned?.requestedBy === "sales"
                && !ownerReplacementPending(x) && !p.ownerReview?.rejectedReason) {
              p.ownerReview = {
                requestedAt: nowStamp(get().today),
                plannedShipDate: p.ownerReview?.plannedShipDate ?? shiftDate(get().today, 3),
              };
            }
            // 구버전 반려 건은 대상 서류를 저장하지 않았다. 첫 명의 서류 교체를 보완으로 본다.
            if (p.ownerReview?.rejectedReason && !p.ownerReview.rejectedDoc && !isBaseDoc(x, docName)) {
              p.ownerReview.rejectedDoc = docName;
            }
            // 등록증 오기 샘플에서만 모의 정정본을 제공한다. 일반 업로드는 VIN을 바꾸지 않는다.
            if (v.sample && v.id === "V-206" && docName === "자동차등록증") p.documentVin = v.vin;
            return x;
          });
          log(replace ? "서류 교체" : "서류 올림", id, `${docName} · 모의 사본 ${revision}차 · 회계 확인 대기`);
          return { ok: true, message: `${docName} ${revision}차 사본을 올렸습니다. 회계 확인이 필요합니다.` };
        },

        // 미리보기 창의 대조와 같은 결과를 다시 확인한다. ERP와 다른 값이 있는 서류는 확인 완료할 수 없다.
        verifyDoc: (id, docName) => {
          const denied = guard("verifyDoc");
          if (denied) return denied;
          const v = findVehicle(id);
          if (!v) return notFound(id);
          const doc = v.purchase.documents.find((d) => d.name === docName);
          if (locked(v) || !doc || !canVerifyDoc(v, doc)) {
            return { ok: false, message: "회계 확인 전인 서류만 확인할 수 있습니다." };
          }
          const diff = docMismatches(v, docName);
          if (diff.length) return { ok: false, message: `${docName}의 ${diff.map((d) => d.label).join(", ")}이(가) ERP와 다릅니다.` };
          patchVehicle(id, (v) => {
            const target = v.purchase.documents.find(d => d.name === docName)!;
            target.status = "verified";
            delete target.returned;
            return v;
          });
          log("보완 확인", id, `${docName} ${doc.revision ?? 1}차 사본 원본 대조 확인`);
          return { ok: true, message: `${docName} 확인 완료` };
        },

        setManufacturedAt: (id, date) => {
          const denied = guard("setManufacturedAt");
          if (denied) return denied;
          const v = findVehicle(id);
          if (!v) return notFound(id);
          if (!needsManufactureDate(v) ||
              !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
              new Date(date).toISOString().slice(0, 10) !== date || date > v.purchase.purchasedAt) {
            return { ok: false, message: "등록증의 제작일을 매입일 이전 또는 당일로 입력하세요." };
          }
          patchVehicle(id, (x) => ({ ...x, manufacturedAt: date }));
          log("제작일 확인", id, `등록증 기준 ${date}`);
          return { ok: true, message: "제작일을 반영해 특례 여부를 다시 판정했습니다." };
        },

        reviewInvoice: (id, action, reason = "") => {
          // 발행 불가 요청·발행 예정 정정은 영업, 확인·반려는 회계가 한다.
          const accounting = action === "confirm" || action === "reject";
          const denied = guard(accounting ? "decideInvoiceReview" : "requestInvoiceReview");
          if (denied) return denied;
          const { today } = get();
          const v = findVehicle(id);
          if (!v) return notFound(id);
          if (v.purchase.taxInvoice !== "missing" || v.purchase.invoiceReview?.confirmedAt ||
              accounting !== awaitingInvoiceReview(v)) {
            return { ok: false, message: "현재 역할과 검토 상태를 확인하세요." };
          }
          const at = nowStamp(today);
          const detail = reason.trim();
          if ((action === "reject" || action === "request") && !detail) return { ok: false, message: "사유를 입력하세요." };
          patchVehicle(id, (x) => {
            const p = x.purchase;
            if (action === "pending") {
              p.taxInvoice = "pending";
              p.invoiceReview = undefined;
            } else if (action === "request") p.invoiceReview = { reason: detail, requestedAt: at };
            else if (action === "reject") p.invoiceReview!.rejection = { reason: detail, at };
            else p.invoiceReview!.confirmedAt = at;
            return x;
          });
          const label = { confirm: "발행 불가 확인", reject: "발행 불가 반려", request: "발행 불가 요청", pending: "발행 예정 정정" }[action];
          log(label, id, detail || v.purchase.invoiceReview?.reason);
          return { ok: true, message: `${label} 완료 · 선적과 공제 여부를 다시 판정했습니다.` };
        },

        recordPayment: (id, kind, amount) => {
          const denied = guard("recordPayment");
          if (denied) return denied;
          const v = findVehicle(id);
          if (!v) return notFound(id);
          if (v.sample) return { ok: false, message: "검증 예외 샘플은 거래 대금을 기록하지 않습니다." };
          const hold = kind === "paid" ? paymentHold(v) : null;
          if (hold) return { ok: false, message: `${hold.title} · ${hold.detail}` };
          const b = balances(v);
          const left = kind === "paid" ? b.payable : b.receivable;
          if (left === null) return { ok: false, message: v.lookup.result === "stolen" ? "도난 차량은 선적할 수 없어 매출 입금을 기록하지 않습니다." : "매출을 먼저 확정하세요." };
          if (!Number.isSafeInteger(amount) || amount <= 0 || amount > left) {
            return { ok: false, message: `잔액 ${won(left)} 이내의 금액을 원 단위로 입력하세요.` };
          }
          patchVehicle(id, (x) => {
            x.settlement = { paid: b.paid, received: b.received, [kind]: b[kind] + amount };
            return x;
          });
          const action = kind === "paid" ? "매입 지급" : "매출 입금";
          const detail = `${won(amount)} · 잔액 ${won(left - amount)}`;
          log(action, id, detail);
          return { ok: true, message: `${id} ${action} 기록 · ${detail}` };
        },

        // 수취 자료만 저장한다. 대조 후 매칭을 확정하기 전에는 한도를 돌려주지 않는다.
        receiveInvoices: (ids, corrected = false) => {
          const denied = guard("receiveInvoices");
          if (denied) return denied;
          const { vehicles } = get();
          const targets = new Set(ids);
          let count = 0;
          const next = vehicles.map((v) => {
            const p = v.purchase;
            if (v.sample || !targets.has(v.id) || p.taxInvoice !== "pending") return v;
            if (corrected ? p.receivedInvoice?.number !== "MOCK-V-007" : !!p.receivedInvoice) return v;
            count++;
            return { ...v, purchase: { ...p, receivedInvoice: mockInvoice(v, corrected) } };
          });
          if (!count) return { ok: false, message: "새로 받을 자료가 없습니다." };
          set({ vehicles: next });
          if (corrected) log("정정본 조회", "V-007", "모의 수취 자료의 세액 정정");
          return { ok: true, message: `모의 수취 자료 ${count}건을 대조했습니다. 일치 건만 매칭할 수 있습니다.` };
        },

        // 개별·일괄 모두 저장 직전 동일한 조건을 검사한다. 보류 건은 그대로 둔다.
        matchInvoices: (ids) => {
          const denied = guard("matchInvoices");
          if (denied) return denied;
          const { vehicles, role, approvals, settings, today, timeline } = get();
          const targets = new Set(ids);
          const reserved = new Map(approvals.filter(a => a.type === "conditional").map(a => [a.vehicleId, a.amount]));
          const events: TimelineEvent[] = [];
          const at = nowStamp(today);
          const next = vehicles.map((v): Vehicle => {
            const line = v.purchase.receivedInvoice;
            if (v.sample || !targets.has(v.id) || !line || compareInvoice(v, line, vehicles).errors.length) return v;
            const restored = reserved.get(v.id);
            const detail = `${line.number} · ${line.supplier} ${line.month} · 세액 ${won(line.vat)}` +
              (restored ? ` · 한도 ${won(restored)} 복구` : "");
            events.push({ id: timeline.length + events.length + 1, vehicleId: v.id, role: ROLE_LABEL[role],
              at, action: "세금계산서 매칭", detail });
            return { ...v, purchase: { ...v.purchase, taxInvoice: "verified", invoiceNumber: line.number, matchedInvoice: { line, at, role: ROLE_LABEL[role] }, receivedInvoice: undefined } };
          });
          if (!events.length) return { ok: false, message: "수취 자료와 매입 내역이 일치하는 미매칭 건이 없습니다." };
          const before = limitUsage(vehicles, approvals, settings).available;
          const after = limitUsage(next, approvals, settings).available;
          set({ vehicles: next, timeline: [...events.reverse(), ...timeline] });
          return { ok: true, message: `${events.length}건 매칭 완료` +
            (targets.size > events.length ? ` · ${targets.size - events.length}건 제외` : "") +
            (after > before ? ` · 한도 ${won(after - before)} 복구 → 잔여 ${won(after)}` : "") };
        },

        // 매입 확정: 입력 화면과 같은 검사(필수 칸, VIN 형식·중복, 모의 조회)를 다시 거친 뒤 차량을 만든다.
        registerPurchase: (form, retried) => {
          const denied = guard("registerPurchase");
          if (denied) return denied;
          const { vehicles, today } = get();
          const missing = missingPurchaseFields(form);
          if (missing.length) return { ok: false, message: `먼저 입력해 주세요: ${missing.join(", ")}` };
          const vinErr = vinProblem(form.vin, vehicles);
          if (vinErr) return { ok: false, message: vinErr };
          const lookup = mockLookup(form.vin, nowStamp(today), retried);
          const gate = canConfirmPurchase(lookup.result);
          if (!gate.ok) return { ok: false, message: gate.reason! };
          const id = nextVehicleId(vehicles);
          const v = vehicleFromPurchase(form, id, lookup, nowStamp(today));
          mockDocumentCheck(v);
          set((s) => ({ vehicles: [...s.vehicles, v] }));
          if (v.purchase.invoiceReview) log("발행 불가 요청", id, v.purchase.invoiceReview.reason);
          if (v.purchase.documents.some((d) => d.status === "verified")) log("모의 서류 대조", id, "첨부 원본 VIN 일치");
          const lacking = v.purchase.documents.filter((d) => d.status === "missing").map((d) => d.name);
          log(
            "매입 확정",
            id,
            `${form.counterpartyName} · ${won(form.amount)} · 조회 ${lookup.result === "clear" ? "이상 없음" : lookup.result} · 서류 ${v.purchase.documents.length - lacking.length}/${v.purchase.documents.length}` +
              (lacking.length ? ` (없음: ${lacking.join(", ")})` : ""),
          );
          return { ok: true, id, message: `${id} 매입을 확정했습니다. 이어서 인보이스를 작성하세요.` };
        },

        // 인보이스 초안은 미완성이어도 저장한다. 확정은 VIN·매출 유형 충돌이 없고 필수 칸이 찼을 때만.
        saveInvoice: (id, draft, confirm) => {
          const denied = guard("saveInvoice");
          if (denied) return denied;
          const v = findVehicle(id);
          if (!v) return notFound(id);
          if (v.stage !== "invoiceDraft" || v.sale.domesticClaim) {
            return { ok: false, message: "영업에서 작성 중인 초안만 변경할 수 있습니다." };
          }
          if (confirm && (draft.saleType === "domesticTaxable" || draft.domesticDraft)) return { ok: false, message: "국내 판매는 회계 확인을 요청하세요." };
          const problems = invoiceProblems(v, draft);
          patchVehicle(id, (x) => {
            x.sale = { ...x.sale, ...draft, domesticDraft: draft.domesticDraft,
              amountKrw: draft.domesticDraft?.amountKrw ?? Math.round(draft.amountUsd * RATE) };
            if (confirm && !problems.length) x.sale.domesticRejected = undefined;
            return x;
          });
          if (!confirm) {
            log("인보이스 초안 저장", id, problems.length ? `남은 항목 ${problems.length}개` : "확정 가능");
            return { ok: true, message: "초안을 저장했습니다." };
          }
          if (problems.length) {
            return { ok: false, message: `확정할 수 없습니다: ${problems.map((p) => p.cause).join(" / ")}` };
          }
          patchVehicle(id, (x) => ({ ...x, stage: "declarationWait" }));
          log("인보이스 확정", id, `${draft.buyer} · ${draft.amountUsd.toLocaleString("en-US")} USD · VIN 매입과 일치 · 수출신고 대기`);
          return { ok: true, message: "인보이스를 확정했습니다. 수출신고 결과를 기다립니다." };
        },

        // 관세사 수출신고 결과(모의)를 붙이고, 기존 규칙으로 신고서와 인보이스를 대조한다.
        loadDeclaration: (id) => {
          const denied = guard("loadDeclaration");
          if (denied) return denied;
          const { today } = get();
          const source = findVehicle(id);
          if (!source) return notFound(id);
          if (source.stage !== "declarationWait" || source.sale.saleType !== "zeroRateExport") {
            return { ok: false, message: "확정된 수출 인보이스만 수출신고 결과를 받을 수 있습니다." };
          }
          patchVehicle(id, (x) => ({ ...x, ...mockDeclaration(x, today), stage: undefined }));
          // 수정한 결과로 다시 판정하려고 새 상태에서 차량을 다시 읽는다.
          const { vehicles, settings } = get();
          const v = findVehicle(id);
          if (!v) return notFound(id);
          const e = evaluate(v, settings, vehicles);
          const label = { approvable: "승인 가능", conditional: "조건부 후보", review: "검토 대기", pending: "확인 대기", blocked: "선적 차단" }[e.ship];
          log("수출신고 결과 (모의)", id, `${v.exportDeclaration.no} 수리 · 신고서 VIN·바이어를 인보이스와 대조 → ${label}`);
          return { ok: true, message: `수출신고 수리 결과를 붙였습니다. 신고서와 인보이스를 대조한 결과: ${label}` };
        },

        // 포워더 B/L 선적 목록(모의)을 올린다. 차량별로 다시 입력하지 않고 VIN으로 B/L·선적일을 붙인다.
        loadBlList: () => {
          const denied = guard("loadBlList");
          if (denied) return denied;
          const { vehicles, approvals, today } = get();
          const { rows, notListed } = mockBlList(vehicles, approvals, today);
          if (!rows.length) {
            return {
              ok: false,
              message: notListed.length
                ? `이번 B/L 목록에 실린 차량이 없습니다. 승인·미선적 ${notListed.length}대는 다음 배편입니다.`
                : "선적할 승인 차량이 없습니다. 먼저 차량을 승인하세요.",
            };
          }
          const byId = new Map(rows.map((r) => [r.vehicleId, r]));
          set((s) => ({
            vehicles: s.vehicles.map((v) => {
              const r = byId.get(v.id);
              return r ? { ...v, shipment: { blNo: r.blNo, shippedAt: r.shippedAt } } : v;
            }),
          }));
          rows.forEach((r) =>
            log("선적 확인", r.vehicleId, `B/L ${r.blNo} · ${r.shippedAt ? `선적일 ${r.shippedAt} → ${taxPeriodOf(r.shippedAt)} 신고` : "선적일 없음 (포워더 파일 빈칸)"}`),
          );
          const noDate = rows.filter((r) => !r.shippedAt).length;
          return {
            ok: true,
            message:
              `B/L 목록 ${rows.length}대를 VIN으로 연결했습니다.` +
              (noDate ? ` 선적일이 빈 ${noDate}대는 '선적일 미입력'으로 남깁니다.` : "") +
              (notListed.length ? ` 목록에 없는 승인 차량 ${notListed.length}대는 적재 기한을 계속 셉니다.` : ""),
          };
        },

        // B/L 원본을 보고 본선 적재일을 직접 입력한다. 수리일 이후·오늘 이전만 받는다. 감사 내역에 남는다.
        setShippedAt: (id, date) => {
          const denied = guard("setShippedAt");
          if (denied) return denied;
          const { today } = get();
          const v = findVehicle(id);
          if (!v) return notFound(id);
          if (!v.shipment) return { ok: false, message: "B/L이 연결된 차량만 선적일을 입력할 수 있습니다." };
          if (!date) return { ok: false, message: "선적일을 입력하세요." };
          if (date < v.exportDeclaration.acceptedAt) return { ok: false, message: `선적일은 수출신고 수리일(${v.exportDeclaration.acceptedAt}) 이후여야 합니다.` };
          if (date > today) return { ok: false, message: "아직 오지 않은 날짜는 선적일로 넣을 수 없습니다." };
          patchVehicle(id, (x) => ({ ...x, shipment: { ...x.shipment!, shippedAt: date } }));
          const late = date > loadDeadlineOf(v);
          log("선적일 입력", id, `B/L ${v.shipment.blNo} 원본 기준 본선 적재일 ${date} → ${taxPeriodOf(date)} 신고${late ? " · 적재 기한 경과 후 선적" : ""}`);
          return { ok: true, message: `선적일 ${date}을 넣었습니다. ${taxPeriodOf(date)} 신고 대상입니다.` };
        },

        // 검증 예외 샘플 10대를 넣거나 뺀다. 기본 200대는 건드리지 않는다.
        toggleSamples: () => {
          const has = get().vehicles.some((v) => v.sample);
          if (has) {
            set((s) => ({
              vehicles: s.vehicles.filter((v) => !v.sample),
              approvals: s.approvals.filter((a) => !SAMPLE_IDS.includes(a.vehicleId)),
            }));
            log("검증 예외 샘플 빼기", undefined, "V-201~V-210 제거 · 기본 200대로 돌아감");
            return false;
          }
          set((s) => ({ vehicles: [...s.vehicles, ...exceptionSamples()] }));
          log("검증 예외 샘플 넣기", undefined, `V-201~V-210 · ${SAMPLE_CASES.map((c) => c.label).join(" / ")}`);
          return true;
        },

        resolveSample: (id) => {
          const c = SAMPLE_CASES.find((x) => x.id === id)!;
          set((s) => {
            const vehicles = resolveSampleIn(s.vehicles, id, s.today);
            const ids = new Set(vehicles.map((v) => v.id));
            return { vehicles, approvals: s.approvals.filter((a) => ids.has(a.vehicleId)) };
          });
          log("모의 해소", id === "V-210" ? "V-209" : id, `${c.resolveLabel} · 다시 검사`);
        },

        updateSettings: (patch) => {
          const denied = guard("updateSettings");
          if (denied) return denied;
          const { settings, today, role } = get();
          const changes: SettingsChange[] = Object.entries(patch).map(([k, val]) => ({
            at: nowStamp(today),
            role: ROLE_LABEL[role],
            field: k,
            before: show(settings[k as keyof ControlSettings]),
            after: show(val),
          }));
          set((s) => ({ settings: { ...s.settings, ...patch }, settingsLog: [...changes, ...s.settingsLog] }));
          return { ok: true, message: "통제 설정을 바꿨습니다." };
        },
      };
    },
    {
      name: "k-auto-erp",
      version: 10,
      // 저장 형식이 바뀌면(버전이 다르면) 예전 저장본을 고치지 않고 시연 데이터를 새로 만든다.
      migrate: () => savedOf(fresh()),
      partialize: (s: ErpState) => savedOf(s),
      // 정적 HTML과 localStorage 상태가 어긋나지 않도록, Providers에서 마운트 후 직접 복원한다.
      skipHydration: true,
    },
  ),
);
