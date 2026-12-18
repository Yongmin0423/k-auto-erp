import { activeOwnerReview, ownerReplacementPending, baseDocuments, BASE_DOCS, COUNTERPARTY_LABEL, OWNERSHIP_REASON_LABEL, ownershipChecklist } from "./checklist";
import { invoiceDueDate, monthsBetween, won } from "./format";
import type { ControlSettings, Evaluation, Issue, ShipStatus, Vehicle } from "./types";

// 기획안 2·3·4장의 규칙. 화면 코드와 섞지 않는 순수 함수다.
// 우선순위: 차단 > 확인 대기 > 검토 대기 > 조건부 > 승인 가능
const ORDER: ShipStatus[] = ["blocked", "pending", "review", "conditional", "approvable"];
const LEVEL_TO_SHIP: Record<Issue["level"], ShipStatus | null> = {
  block: "blocked",
  pending: "pending",
  review: "review",
  conditional: "conditional",
  account: null, // 회계 이슈는 선적을 막지 않는다 (4장: 선적 상태와 회계 상태 분리)
};

const HARD_GATE_TEXT = "이 차단은 대표·관리자 권한으로도 해제할 수 없습니다.";
const fullVin = (vin: string) => vin || "(없음)";

// 같은 차량이 두 번 선적되지 않게: 이 VIN을 가진 다른 차량
function duplicatesOf(v: Vehicle, all: Vehicle[]): Vehicle[] {
  return all.filter((x) => x.id !== v.id && x.vin === v.vin);
}

function hardGate(v: Vehicle, all: Vehicle[]): Issue[] {
  const out: Issue[] = [];
  const { result, checkedAt, source } = v.lookup;
  const ev = [`${source} · 조회 ${checkedAt}`];

  if (result === "stolen") {
    out.push({
      code: "STOLEN",
      level: "block",
      title: "도난 확인 차량",
      cause: "조회 결과 도난 신고된 차량입니다.",
      restricted: `매입 확정·선적·대금 지급이 모두 잠겼고, 매입세액은 공제에서 보류합니다. ${HARD_GATE_TEXT}`,
      fix: "매입을 취소하고 수사기관 안내에 따릅니다.",
      owner: "sales",
      evidence: [...ev, "결과: 도난 신고 차량", "장물 유통 방지 · 관세청 수출 통관 시 도난 차량 확인"],
    });
  }
  if (result === "seizure" || result === "mortgage") {
    const label = result === "seizure" ? "압류" : "저당";
    out.push({
      code: "RIGHTS",
      level: "block",
      title: `${label} 미해소`,
      cause: `${label}이 남아 있어 수출 말소등록을 할 수 없습니다.`,
      restricted: `선적 승인과 매입 대금 지급이 잠겼습니다. ${HARD_GATE_TEXT}`,
      fix: `${label} 해제 서류와 정상 조회 결과가 필요합니다. 시연에서는 차단을 유지합니다.`,
      owner: "sales",
      evidence: [...ev, `결과: ${label} 1건`, "압류·저당이 있으면 말소등록 불가 → 수출 불가"],
    });
  }
  if (v.purchase.ownerType === "leaseCapital" && !v.purchase.leaseConsent) {
    out.push({
      code: "LEASE_NO_CONSENT",
      level: "block",
      title: "리스·렌트 차량 승낙서 없음",
      cause: "등록상 소유자가 캐피탈사인데 매각 승낙서가 없습니다.",
      restricted: `선적 승인이 잠겼습니다. ${HARD_GATE_TEXT}`,
      fix: "캐피탈사 매각 승낙서를 올리면 명의 확인으로 넘어갑니다.",
      owner: "sales",
      evidence: ["등록원부 소유자 유형: 리스·렌트사", "승낙 없는 매각은 횡령·장물 위험"],
    });
  }

  const dup = duplicatesOf(v, all);
  if (dup.length) {
    out.push({
      code: "DUP_VIN",
      level: "block",
      title: "중복 VIN",
      cause: `같은 VIN이 ${dup.map((x) => x.id).join(", ")}에도 등록되어 있습니다.`,
      restricted: "한 차량이 두 번 선적·신고되지 않도록 두 건 모두 선적 승인을 잠갔습니다.",
      fix: "잘못 등록된 쪽을 매입 취소하면 나머지 한 건은 다시 검사합니다.",
      owner: "sales",
      evidence: [`VIN ${v.vin}`, ...dup.map((x) => `${x.id} · ${x.model} · ${x.purchase.counterpartyName}`), "같은 VIN의 이중 수출신고는 영세율 이중 적용으로 이어집니다"],
    });
  }

  // 압류·저당·도난이면 말소가 안 되는 이유가 이미 위에 있으므로 따로 띄우지 않는다.
  // 수출신고 전 단계(신규 등록 차량)는 말소도 아직이라 단계 표시로 대신한다.
  const rightsBlocked = ["stolen", "seizure", "mortgage"].includes(v.lookup.result);
  if (!v.deregisteredAt && !rightsBlocked && !v.stage && v.sale.saleType === "zeroRateExport") {
    out.push({
      code: "NOT_DEREG",
      level: "block",
      title: "수출말소 미확인",
      cause: "국내 등록이 말소되지 않았습니다. 국내 등록이 살아 있는 차량은 수출할 수 없습니다.",
      restricted: "선적 승인이 잠겼습니다.",
      fix: "수출 말소등록을 마치고 말소 사실을 올리면 다시 검사합니다.",
      owner: "sales",
      evidence: ["자동차관리법 제13조 (수출 말소등록)"],
    });
  }
  return out;
}

// 영세율 수출로 잡힌 차량의 법적 근거 대조. 처음부터 영세율로 들어온 차량도 똑같이 검사한다.
function exportBasis(v: Vehicle): Issue[] {
  if (v.stage || v.sale.saleType !== "zeroRateExport") return [];
  const d = v.exportDeclaration;
  if (!d.acceptedAt) {
    return [
      {
        code: "NOT_ACCEPTED",
        level: "block",
        title: "수출신고 미수리",
        cause: `수출신고 ${d.no || "(번호 없음)"}이(가) 아직 수리되지 않았습니다.`,
        restricted: "수리 전에는 선적할 수 없고, 영세율 근거도 없습니다.",
        fix: "관세사의 수리 결과가 들어오면 다시 검사합니다.",
        owner: "sales",
        evidence: ["관세법 제241조 (수출신고 수리 후 적재)", "직수출 영세율 근거 · 부가가치세법 제21조"],
      },
    ];
  }
  const failed = zeroRateEvidence(v).filter((c) => !c.ok);
  if (!failed.length) return [];
  return [
    {
      code: "DECL_MISMATCH",
      level: "review",
      title: "수출신고서와 인보이스 불일치",
      cause: `수출신고서의 ${failed.map((c) => c.label.split(" = ")[0].replace("신고서 ", "")).join("·")}이(가) 인보이스·계약과 다릅니다.`,
      restricted: "영세율 근거가 성립하지 않아 선적 승인을 보류합니다.",
      fix: "관세사에 신고 정정을 요청하거나 인보이스를 바로잡으면 다시 검사합니다.",
      owner: "sales",
      evidence: [...zeroRateEvidence(v).map((c) => `${c.ok ? "✅" : "❌"} ${c.label}: ${c.detail}`), "직수출 영세율 근거 · 부가가치세법 제21조"],
    },
  ];
}

function pending(v: Vehicle): Issue[] {
  if (v.lookup.result !== "timeout") return [];
  return [
    {
      code: "LOOKUP_TIMEOUT",
      level: "pending",
      title: "조회 실패",
      cause: "압류·도난 조회 응답이 오지 않았습니다. 결과를 모르는 상태입니다.",
      restricted: "결과가 확인될 때까지 승인과 매입 대금 지급을 할 수 없습니다. 관리자 승인으로도 넘길 수 없습니다.",
      fix: "[재조회]를 누릅니다.",
      owner: "sales",
      evidence: [`${v.lookup.source} · 시도 ${v.lookup.checkedAt}`, "결과: 응답 시간 초과"],
    },
  ];
}

function review(v: Vehicle): Issue[] {
  const out: Issue[] = [];
  const p = v.purchase;

  // R1 차량 불일치: 조회한 VIN, 매입 서류의 VIN, 인보이스의 VIN이 모두 같아야 한다.
  // 인보이스 작성 전이면 매입 서류 VIN만 본다 (인보이스 VIN 오류는 작성 화면에서 확정 전에 막는다).
  if (p.documentVin !== v.vin || (!v.stage && v.sale.invoiceVin !== v.vin)) {
    const lines = [
      `${p.documentVin === v.vin ? "✅" : "❌"} 매입 서류 VIN ${fullVin(p.documentVin)} / 조회 VIN ${fullVin(v.vin)}`,
      `${v.sale.invoiceVin === v.vin ? "✅" : "❌"} 인보이스 VIN ${fullVin(v.sale.invoiceVin)} / 조회 VIN ${fullVin(v.vin)}`,
    ];
    out.push({
      code: "R1",
      level: "review",
      title: "차량 불일치",
      cause: p.documentVin !== v.vin ? "매입 서류의 VIN이 조회한 VIN과 다릅니다." : "인보이스의 VIN이 매입한 차량과 다릅니다.",
      restricted: "다른 차량을 파는 것일 수 있어 인보이스 확정과 선적 승인을 보류합니다.",
      fix: p.documentVin !== v.vin ? "등록증 원본을 다시 확인해 VIN을 바로잡습니다." : "인보이스의 VIN을 매입 차량 VIN으로 고칩니다.",
      owner: "sales",
      evidence: [...lines, "매입과 매출이 같은 차량이어야 매입세액 공제와 영세율이 짝을 이룹니다"],
    });
  }

  // R2 매출 유형 충돌 (인보이스를 확정한 뒤부터 판정)
  if (v.stage !== "invoiceDraft" && v.sale.saleType === "domesticTaxable") {
    const outputVat = Math.round(v.sale.amountKrw / 10);
    const cashNoInvoice = p.paymentMethod === "cash" && p.taxInvoice === "missing" && p.invoiceReview?.confirmedAt;
    const claim = v.sale.domesticClaim;
    const vatLine = `국내 과세로 처리하면 매출세액 ${won(v.sale.amountKrw)} × 10% = ${won(outputVat)} 발생`;
    const cashLine = cashNoInvoice ? [`현금 매입 ${won(p.amount)} · 매입 세금계산서 없음 → 매입세액 공제 0원 (알림 C)`] : [];

    if (claim?.confirmedAt) {
      // 회계가 국내 매출로 확정 → 수출 선적 대상이 아니다.
      out.push({
        code: "DOMESTIC_SALE",
        level: "block",
        title: "국내 매출 확정 (수출 대상 아님)",
        cause: `영업이 국내 판매로 정정했고 회계가 확인했습니다. 사유: ${claim.reason}`,
        restricted: "수출 선적 목록에서 제외했습니다. 세금계산서 발행 대상입니다.",
        fix: "국내 매출로 처리합니다.",
        owner: "none",
        amount: outputVat,
        evidence: [vatLine, ...cashLine, `영업 정정 ${claim.at} · 회계 확인 ${claim.confirmedAt}`],
      });
    } else if (claim) {
      out.push({
        code: "DOMESTIC_CLAIM",
        level: "review",
        title: "국내 판매로 정정 (회계 확인 중)",
        cause: `영업이 이 거래를 국내 판매로 정정했습니다. 사유: ${claim.reason}`,
        restricted: "세금계산서 발행과 매출세액 처리를 회계가 확인하기 전까지 선적을 보류합니다.",
        fix: "회계가 확인하면 수출 대상에서 빠지고, 반려하면 영업 차례로 돌아갑니다.",
        owner: "accounting",
        amount: outputVat,
        evidence: [vatLine, ...cashLine, `영업 정정 ${claim.at}`],
      });
    } else {
      const checks = zeroRateEvidence(v);
      out.push({
        code: "R2",
        level: "review",
        title: "매출 유형 충돌",
        cause: `해외 바이어(${v.sale.buyer}, ${v.sale.buyerCountry})와 직접수출 계약인데 매출 유형이 '국내 과세'로 지정됐습니다.`,
        restricted: "이 차량의 인보이스 확정과 선적 승인을 보류했습니다.",
        fix: checks.every((c) => c.ok)
          ? "수출신고가 뒷받침하므로 '영세율 수출'로 고칠 수 있습니다. 실제 국내 판매라면 국내 판매로 정정합니다."
          : "수출신고 내용이 계약과 달라 영세율로 고칠 수 없습니다. 관세사에 신고 정정을 요청하거나, 국내 판매로 정정합니다.",
        owner: "sales",
        amount: outputVat,
        evidence: [vatLine, ...cashLine, ...checks.map((c) => `${c.ok ? "✅" : "❌"} ${c.label}: ${c.detail}`), "직수출 영세율 근거 · 부가가치세법 제21조"],
      });
    }
  }

  // 명의 불일치 (리스·렌트는 hardGate에서 차단)
  if (p.counterpartyName !== p.registeredOwner && p.ownerType !== "leaseCapital" && !p.ownerConfirmed) {
    const reason = p.ownershipReason ?? "proxy";
    // 근거에는 "지금 쓸 수 있는 서류"만 ✅로 센다. 교체 요청을 받은 사본은 ❌다.
    const { required: docs, invalid } = ownershipChecklist(v);
    const have = docs.filter((d) => !invalid.includes(d));
    out.push({
      code: "OWNER_MISMATCH",
      level: "review",
      title: "명의 불일치",
      cause: `판 사람(${p.counterpartyName})과 등록상 소유자(${p.registeredOwner})가 다릅니다. 사유: ${OWNERSHIP_REASON_LABEL[reason]}`,
      restricted: "회계가 사유별 서류를 확인하기 전까지 선적 승인을 보류합니다.",
      fix: ownerReplacementPending(v)
        ? "영업이 요청한 명의 서류의 교체본을 올려 주세요."
        : !p.ownerReview
        ? "영업이 체크리스트 서류를 모두 올리고 [회계 검토 요청]을 보냅니다. 회계가 체크리스트로 확인합니다."
        : p.ownerReview.rejectedReason
          ? `회계가 반려했습니다(${p.ownerReview.rejectedReason}). 영업이 서류를 보완해 다시 요청합니다.`
          : "회계 확인 중입니다. 영업은 다른 차량을 계속 진행합니다.",
      owner: activeOwnerReview(v) ? "accounting" : "sales",
      evidence: [
        `필수 서류 ${have.length}/${docs.length}: ${docs.map((d) => (have.includes(d) ? `✅ ${d}` : `❌ ${d}`)).join(" · ")}`,
        "직무 분리: 거래를 성사시키는 영업이 아닌 회계가 확인",
        "기한이 지나도 자동 승인·대표 대리 승인 없음",
      ],
    });
  }

  const unverified = unverifiedDocsOf(v);
  if (unverified.length) {
    out.push({
      code: "DOC_UNVERIFIED", level: "review", owner: "accounting",
      title: "매입 서류 확인 대기",
      cause: `${unverified.join(", ")} · 회계의 원본 대조가 필요합니다.`,
      restricted: "확인이 끝날 때까지 일반·조건부 선적 승인을 보류합니다.",
      fix: "회계가 아래 서류를 열어 원본을 대조한 뒤 확인합니다.",
      evidence: [`조회 VIN ${v.vin} · 매입 서류 VIN ${p.documentVin}`, ...unverified],
    });
  }

  // 매입 서류 누락. 거래 실재를 증명하는 서류라 조건부 대상이 아니다.
  // 올라온 목록만 보지 않고, 거래 유형별 필수 목록에서 출발해 빠진 것을 찾는다.
  const missingDocs = missingDocsOf(v).map((name) => ({ name }));
  if (missingDocs.length) {
    out.push({
      code: "DOC_MANDATORY",
      level: "review",
      title: "매입 서류 누락",
      cause: `${missingDocs.map((d) => d.name).join(", ")}이(가) 없습니다.`,
      restricted: "거래 실재를 증명하는 서류라 조건부 선적 대상이 아닙니다.",
      fix: "서류를 올리면 다시 검사합니다.",
      owner: "sales",
      evidence: [
        `${COUNTERPARTY_LABEL[p.counterpartyType]} 매입 필수 서류: ${BASE_DOCS[p.counterpartyType].join(", ")}`,
        "매입 서류는 모두 필수 · 수출업체는 부가세를 환급받기 때문에 가짜 매입이 가장 먼저 의심받습니다",
      ],
    });
  }
  const returned = p.documents.filter(d => d.status === "returned" &&
    (BASE_DOCS[p.counterpartyType].includes(d.name) || d.returned?.requestedBy === "sales"));
  if (returned.length) {
    out.push({
      code: "DOC_RETURNED", level: "review", owner: "sales", title: "서류 교체 필요",
      cause: returned.map(d => `${d.name} · ${d.returned?.reason}`).join(", "),
      restricted: "회계가 교체본을 다시 확인할 때까지 선적 승인을 보류합니다.",
      fix: "아래 서류에서 교체본을 올려 주세요.",
      evidence: returned.map(d => `${d.name} · ${d.returned?.at} ${d.returned?.requestedBy === "sales" ? "영업" : "회계"} 요청`),
    });
  }
  return out;
}

export function unverifiedDocsOf(v: Vehicle, includeReturned = false) {
  const p = v.purchase;
  return BASE_DOCS[p.counterpartyType].filter((name) =>
    p.documents.some((d) => d.name === name && (d.status === "uploaded" || (includeReturned && d.status === "returned"))));
}

export function awaitingInvoiceReview(v: Vehicle) {
  const { taxInvoice, invoiceReview: review } = v.purchase;
  return taxInvoice === "missing" && !!review?.reason && !review.rejection && !review.confirmedAt;
}

export function needsManufactureDate(v: Vehicle) {
  return v.purchase.deductionMethod === "usedCarSpecial" && (!v.manufacturedAt || v.manufacturedAt > v.purchase.purchasedAt);
}

export function specialPendingReasons(v: Vehicle): string[] {
  const p = v.purchase;
  if (p.deductionMethod !== "usedCarSpecial") return [];
  const reasons = [];
  if (missingDocsOf(v).length || unverifiedDocsOf(v, true).length) reasons.push("필수 서류");
  if (p.documentVin !== v.vin) reasons.push("매입 서류 VIN");
  if (p.ownerType === "leaseCapital" ? !p.leaseConsent : p.counterpartyName !== p.registeredOwner && !p.ownerConfirmed) reasons.push("소유권");
  if (needsManufactureDate(v)) reasons.push("제작일");
  if (v.sale.domesticClaim?.exportDraft) reasons.push("국내 판매 특례 별도 검토");
  else if (!v.exportDeclaration.acceptedAt || v.stage) reasons.push("수출신고 수리일");
  else if (v.exportDeclaration.vin !== v.vin) reasons.push("신고서 VIN");
  return reasons;
}

// 필수 목록에 있는데 올라오지 않은 서류 + 목록에 '없음'으로 표시된 서류
export function missingDocsOf(v: Vehicle): string[] {
  const docs = v.purchase.documents;
  const required = baseDocuments(v).filter(d => d.status === "missing").map(d => d.name);
  const listed = docs.filter((d) => d.status === "missing" && !required.includes(d.name)).map((d) => d.name);
  return [...required, ...listed];
}

// 매입 세금계산서 발행 대기 (월합계). 장물·거래 실재·영세율이 모두 확인된 차량만 여기까지 온다.
function pendingInvoice(v: Vehicle, settings: ControlSettings): Issue[] {
  const p = v.purchase;
  if (p.deductionMethod !== "general" || p.taxInvoice !== "pending") return [];
  const vat = inputVat(p.amount);
  const who = `${p.counterpartyName}(${COUNTERPARTY_LABEL[p.counterpartyType]})`;
  const evidence = [
    `매입세액 = ${won(p.amount)} × 10/110 = ${won(vat)}`,
    "조건부 승인 시 매칭 전까지 이 매입세액만큼 한도를 사용합니다. 실제 공제 여부는 별도 검토합니다 · 부가가치세법 제39조",
    "월합계 발급 기한은 공급일 기준 다음 달 10일이며 주말·공휴일이면 다음 영업일입니다. (부가가치세법 제34조 제3항)",
    `수취 기한 ${invoiceDueDate(p.purchasedAt)} (공급일 = 매입일 ${p.purchasedAt} 기준)`,
  ];
  if (p.receivedInvoice) {
    return [{
      code: "INVOICE_PENDING", level: v.sale.domesticClaim || v.sale.domesticDraft ? "account" : "review",
      owner: "accounting", title: "매입 세금계산서 대조 필요",
      cause: `${who}의 수취 자료가 있습니다. 승인번호 ${p.receivedInvoice.number}`,
      restricted: "매칭 전까지 공제와 신규 선적 승인을 보류합니다. 기존 승인 한도는 유지합니다.",
      fix: "일치하면 매칭하고 차이가 있으면 정정본을 확인하세요.", amount: vat, evidence,
    }];
  }
  if (v.sale.domesticClaim || v.sale.domesticDraft) {
    return [{
      code: "INVOICE_PENDING", level: "account", owner: "accounting",
      title: "매입 세금계산서 발행 대기", cause: `${who} 월합계 발행 대기 중입니다.`,
      restricted: "매칭 전까지 매입세액을 공제 대상에서 보류합니다.",
      fix: "회계가 매입 자료와 수취 자료를 대조해 매칭합니다.", amount: vat, evidence,
    }];
  }
  if (!settings.pendingInvoiceTypes.includes(p.counterpartyType)) {
    return [
      {
        code: "INVOICE_PENDING",
        level: "review",
        title: "매입 세금계산서 미수취",
        cause: `${who}가 세금계산서를 아직 발행하지 않았습니다.`,
        restricted: `회계가 ${COUNTERPARTY_LABEL[p.counterpartyType]} 매입은 세금계산서를 받기 전 선적을 허용하지 않았습니다.`,
        fix: "매입처에 세금계산서 발행을 요청합니다. 홈택스에 들어오면 다시 검사합니다.",
        owner: "sales",
        amount: vat,
        evidence: [...evidence, "회계 통제 설정의 '세금계산서 대기 선적 허용 매입처' 기준"],
      },
    ];
  }
  return [
    {
      code: "INVOICE_PENDING",
      level: "conditional",
      title: "매입 세금계산서 발행 대기",
      cause: `${who}가 월합계 세금계산서를 아직 발행하지 않았습니다.`,
      restricted: "다른 선적 요건을 충족하고 수취 기한이 지나지 않은 경우에만 한도 내 조건부 승인이 가능합니다.",
      fix: `조건부로 승인하면 세금계산서가 홈택스에서 매칭될 때까지 매입세액 ${won(vat)}이 한도에서 차감됩니다.`,
      owner: "sales",
      amount: vat,
      evidence,
    },
  ];
}

export function inputVat(amount: number): number {
  return Math.round(amount / 11);
}

function account(v: Vehicle): Issue[] {
  const out: Issue[] = [];
  const p = v.purchase;

  // R3 공제 근거 부족
  if (p.deductionMethod === "general" && p.taxInvoice === "missing") {
    const vat = inputVat(p.amount);
    const request = p.invoiceReview;
    if (!request?.confirmedAt) {
      const submitted = awaitingInvoiceReview(v);
      out.push({
        code: "INVOICE_REVIEW", level: "review", owner: submitted ? "accounting" : "sales",
        title: submitted ? "세금계산서 발행 불가 확인" : "발행 불가 사유 보완",
        cause: request?.reason || "영업이 발행 불가 사유를 입력해야 합니다.",
        restricted: `회계 확인 전까지 선적 승인과 매입세액 ${won(vat)} 판정을 보류합니다.`,
        fix: submitted ? "회계가 근거를 확인하고 공제 제외를 승인하거나 반려합니다." : "사유를 보완해 다시 요청하거나 월합계 발행 예정으로 정정하세요.",
        amount: vat, evidence: [p.counterpartyName, `매입가 ${won(p.amount)}`, `요청 ${request?.requestedAt ?? "없음"}`],
      });
      return out;
    }
    out.push({
      code: "R3",
      level: "account",
      title: "공제 제외 (세금계산서 없음)",
      cause: "일반 매입세액공제 대상인데 받을 수 있는 매입 세금계산서가 없습니다.",
      restricted: "이 매입세액은 현재 증빙 기준으로 공제 제외액에 넣습니다. 선적은 별도로 판정합니다.",
      fix: "적격 세금계산서가 확인되면 공제 대상으로 돌아갑니다. 부가세 마감의 공제 제외액에서 금액을 봅니다.",
      owner: "accounting",
      amount: vat,
      evidence: [`회계 확인 ${request.confirmedAt} · ${request.reason}`, `공제 제외 매입세액 = ${won(p.amount)} × 10/110 = ${won(vat)}`, "부가가치세법 제39조 (세금계산서 미수취 시 불공제)"],
    });
  }

  // R5 중고차 의제매입세액공제 특례 제외
  // 특례 근거가 모두 확인되어야 제작일부터 수리일까지의 기간을 판정한다.
  if (p.deductionMethod === "usedCarSpecial" && !specialPendingReasons(v).length) {
    const months = monthsBetween(v.manufacturedAt, v.exportDeclaration.acceptedAt);
    if (months < 12) {
      const credit = Math.round((p.amount * 10) / 110);
      out.push({
        code: "R5",
        level: "account",
        title: "중고차 특례 공제 제외",
        cause: `제작일부터 수출신고 수리일까지 ${months}개월로 1년 미만입니다.`,
        restricted: `특례 공제 ${won(credit)}을 반영하지 않습니다. 선적은 가능합니다.`,
        fix: "별도 조치는 필요 없습니다. 부가세 마감의 공제 제외액에 자동 반영됩니다.",
        owner: "accounting",
        amount: credit,
        evidence: [
          `${won(p.amount)} × 10/110 = ${won(credit)}`,
          `제작 ${v.manufacturedAt} → 수리 ${v.exportDeclaration.acceptedAt} = ${months}개월`,
          "조세특례제한법 제108조, 같은 법 시행령 제110조 제4항",
        ],
      });
    }
  }
  return out;
}

// 영세율(0%)로 바꿀 수 있는 근거: 수출신고가 수리됐고, 신고서의 VIN·바이어가 계약과 같아야 한다.
export function zeroRateEvidence(v: Vehicle) {
  const d = v.exportDeclaration;
  return [
    { label: "수출신고 수리", ok: !!d.acceptedAt, detail: `${d.no} · 수리 ${d.acceptedAt || "없음"}` },
    { label: "신고서 VIN = 인보이스 VIN", ok: !!d.vin && d.vin === v.sale.invoiceVin, detail: `${fullVin(d.vin)} / ${fullVin(v.sale.invoiceVin)}` },
    { label: "신고서 바이어 = 계약 바이어", ok: d.buyer === v.sale.buyer, detail: `${d.buyer} / ${v.sale.buyer}` },
  ];
}

// 매출 초안의 기본 유형은 입력용이다. 매트릭스와 부가세 마감에서 같은 기준으로 따로 집계한다.
export function unconfirmedSaleReason(v: Vehicle) {
  if (v.stage === "invoiceDraft") return v.sale.domesticDraft ? "국내 판매 작성 중" : "인보이스 작성 대기";
  if (v.stage === "declarationWait") return "수출신고 대기";
  const claim = v.sale.domesticClaim;
  if (claim?.exportDraft && !claim.confirmedAt) return "국내 판매 검토 중";
}

// 새로 매입 등록한 차량의 진행 단계. 인보이스·수출신고가 없으면 선적 승인과 매출 집계에서 뺀다.
function stageIssue(v: Vehicle): Issue[] {
  if (v.stage === "invoiceDraft") {
    if (v.sale.domesticDraft) return [{
      code: "INVOICE_DRAFT", level: "review", owner: "sales", title: "국내 판매 작성 중",
      cause: "국내 판매 내역이 아직 회계에 제출되지 않았습니다.",
      restricted: "수출 선적과 국내 매출 집계를 보류합니다.",
      fix: "매수인과 공급가액을 확인한 뒤 회계에 요청하세요.",
      evidence: [`매입 확정 ${v.registeredAt ?? v.purchase.purchasedAt}`],
    }];
    return [
      {
        code: "INVOICE_DRAFT",
        level: "review",
        title: "인보이스 작성 대기",
        cause: "매입은 확정됐고 아직 인보이스가 확정되지 않았습니다.",
        restricted: "인보이스와 수출신고가 없어 선적 승인과 매출 집계에서 제외합니다.",
        fix: "아래 [인보이스 작성]에서 바이어·금액·매출 유형을 입력하고 확정합니다. 미완성 초안은 저장해 둘 수 있습니다.",
        owner: "sales",
        evidence: [`매입 확정 ${v.registeredAt ?? v.purchase.purchasedAt}`, "매입과 같은 차량(VIN)으로 인보이스를 써야 매입세액 공제와 영세율이 짝을 이룹니다"],
      },
    ];
  }
  if (v.stage === "declarationWait") {
    return [
      {
        code: "DECL_WAIT",
        level: "review",
        title: "수출신고 대기",
        cause: "인보이스를 확정했고 관세사의 수출신고 수리 결과를 기다립니다.",
        restricted: "수출신고가 수리되기 전에는 선적할 수 없고 영세율 근거도 없어 매출 집계에서 제외합니다.",
        fix: "수출신고 결과가 들어오면 신고서의 VIN·바이어를 인보이스와 대조합니다. (시연: [모의 수출신고 결과 불러오기])",
        owner: "sales",
        evidence: [`인보이스 ${v.sale.buyer} · VIN ${fullVin(v.sale.invoiceVin)} · ${SALE_TYPE_TEXT[v.sale.saleType]}`, "관세법 제241조 (수출신고 수리 후 적재)"],
      },
    ];
  }
  return [];
}
const SALE_TYPE_TEXT = { zeroRateExport: "영세율 수출", domesticTaxable: "국내 과세" } as const;

// all: 중복 VIN 검사에 쓰는 전체 차량 목록. 목록 화면과 최종 승인이 같은 인자로 부른다.
export function evaluate(v: Vehicle, settings: ControlSettings, all: Vehicle[]): Evaluation {
  const issues = [
    ...hardGate(v, all),
    ...exportBasis(v),
    ...pending(v),
    ...stageIssue(v),
    ...review(v),
    ...pendingInvoice(v, settings),
    ...account(v),
  ];
  let ship: ShipStatus = "approvable";
  for (const i of issues) {
    const s = LEVEL_TO_SHIP[i.level];
    if (s && ORDER.indexOf(s) < ORDER.indexOf(ship)) ship = s;
  }
  // 회계상 공제 보류·제외 금액: 회계 이슈 + 세금계산서 발행 대기 매입세액
  const accountHold = issues
    .filter((i) => i.level === "account" || i.code === "INVOICE_PENDING")
    .reduce((a, i) => a + (i.amount ?? 0), 0);
  return { ship, issues, accountHold };
}

export function countByStatus(vs: Vehicle[], settings: ControlSettings) {
  const c: Record<ShipStatus, number> = { blocked: 0, pending: 0, review: 0, conditional: 0, approvable: 0 };
  for (const v of vs) c[evaluate(v, settings, vs).ship]++;
  return c;
}
