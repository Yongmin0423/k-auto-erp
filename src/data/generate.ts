import { BASE_DOCS, OWNERSHIP_DOCS } from "@/domain/checklist";
import type { CounterpartyType, DocItem, LookupResult, Vehicle } from "@/domain/types";

// 시연 데이터 200대. 시드를 고정해 항상 같은 결과가 나온다.
// 143 승인 가능(R5 3대 포함) / 30 조건부(매매상사·경매장 월합계 세금계산서 발행 대기)
// 15 영업 처리 필요(R2 12 + 명의 1 + 조회 실패 2) / 2 회계 확인 중(명의) / 10 차단(압류·저당 8 + 도난 2)

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const MODELS = ["현대 아반떼", "현대 쏘나타", "기아 K5", "기아 스포티지", "현대 투싼", "기아 쏘렌토", "현대 그랜저", "기아 모닝", "현대 싼타페", "쉐보레 스파크"];
export const DEALERS = ["한빛모터스", "대성오토", "미래카상사", "서울중고차", "동부모터스"];
export const AUCTIONS = ["A오토옥션", "K중고차경매장"];
const PEOPLE = ["김민수", "이서연", "박지훈", "최유진", "정하늘", "강도윤", "윤서아", "임재현"];
export const BUYERS: [string, string][] = [
  ["Al Noor Trading", "UAE"],
  ["Bishkek Auto LLC", "키르기스스탄"],
  ["Amman Motors", "요르단"],
  ["Lima Cars SAC", "페루"],
];
const VIN_CHARS = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";
export const RATE = 1_450; // 시연용 고정 환율

type Kind = "normal" | "r5" | "conditional" | "r2" | "r2AlertC" | "ownerProxy" | "ownerCorp" | "timeout" | "seizure" | "mortgage" | "stolen";

const PLAN: [Kind, number][] = [
  ["normal", 140],
  ["r5", 3],
  ["conditional", 30],
  ["r2", 11],
  ["r2AlertC", 1],
  ["ownerProxy", 2],
  ["ownerCorp", 1],
  ["timeout", 2],
  ["seizure", 5],
  ["mortgage", 3],
  ["stolen", 2],
];

export function generate(): Vehicle[] {
  const r = rng(20261217);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const vin = () => "KMH" + Array.from({ length: 14 }, () => pick(VIN_CHARS.split(""))).join("");
  const amount = () => (60 + Math.floor(r() * 190)) * 100_000; // 600만~2,490만

  const kinds = PLAN.flatMap(([k, n]) => Array<Kind>(n).fill(k));
  // 화면에서 문제 차량이 섞여 보이도록 순서를 섞는다 (시드 고정)
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }

  let r2Seen = 0;
  return kinds.map((kind, i) => {
    const id = `V-${String(i + 1).padStart(3, "0")}`;
    const isIndividual = kind === "r5" || kind.startsWith("owner");
    const cpType: CounterpartyType = isIndividual ? "individual" : r() < 0.7 ? "dealer" : "auction";
    const cpName = cpType === "dealer" ? pick(DEALERS) : cpType === "auction" ? pick(AUCTIONS) : pick(PEOPLE);
    const year = 2014 + Math.floor(r() * 8);
    const acceptedDay = 5 + Math.floor(r() * 8); // 수리일 12/05~12/12
    const [buyer, country] = pick(BUYERS);

    let price = amount();
    if (kind === "r5" || kind === "r2AlertC") price = 11_000_000;
    if (kind === "conditional") price = 22_000_000; // 매입세액 200만 원

    const documents: DocItem[] = BASE_DOCS[cpType].map((name) => ({ name, status: "verified" }));

    let registeredOwner = cpName;
    let ownerType: Vehicle["purchase"]["ownerType"] = "individual";
    let ownershipReason: Vehicle["purchase"]["ownershipReason"];
    let ownerReview: Vehicle["purchase"]["ownerReview"];
    if (kind === "ownerProxy") {
      registeredOwner = pick(PEOPLE.filter((p) => p !== cpName));
      ownershipReason = "proxy";
      documents.push(...OWNERSHIP_DOCS.proxy.map((name) => ({ name, status: "uploaded" as const })));
      ownerReview = { requestedAt: "2026-12-17 09:30", plannedShipDate: "2026-12-19" }; // 매입 때 서류를 받아 바로 요청함
    }
    if (kind === "ownerCorp") {
      registeredOwner = "(주)한결물산";
      ownerType = "corporation";
      ownershipReason = "corporate";
      documents.push(
        { name: "법인 인감증명서", status: "missing" },
        { name: "사업자등록증", status: "uploaded" },
        { name: "위임장", status: "uploaded" },
      );
    }
    if (cpType !== "individual") ownerType = "individual";

    const lookupResult: LookupResult =
      kind === "timeout" ? "timeout" : kind === "seizure" ? "seizure" : kind === "mortgage" ? "mortgage" : kind === "stolen" ? "stolen" : "clear";
    const source = kind === "stolen" ? "경찰청 도난차량 조회(모의)" : "자동차 압류·저당 조회(모의)";

    const domestic = kind === "r2" || kind === "r2AlertC";
    // 매출 유형 오류 차량 중 첫 1대는 수출신고서의 바이어가 계약과 달라 영세율 근거가 성립하지 않는다.
    const declMismatch = kind === "r2" && r2Seen++ === 0;
    const amountKrw = kind === "r2AlertC" ? 13_000_000 : price + 2_000_000;

    const v: Vehicle = {
      id,
      // 시연용 기초 잔액. V-004는 매입 미지급, 매출 절반 입금 상태다.
      settlement: {
        paid: kind === "conditional" || i % 13 === 0 ? 0 : price,
        received: domestic ? 0 : kind === "conditional" ? amountKrw / 2 : i % 5 === 0 ? 0 : amountKrw,
      },
      vin: vin(),
      model: pick(MODELS),
      year: kind === "r5" ? 2026 : year,
      manufacturedAt: kind === "r5" ? "2026-02-10" : `${year}-0${1 + Math.floor(r() * 9)}-15`,
      purchase: {
        counterpartyType: cpType,
        counterpartyName: cpName,
        registeredOwner,
        documentVin: "", // 아래에서 차량 VIN으로 채움
        ownerType,
        ownershipReason,
        ownerReview,
        paymentMethod: kind === "r2AlertC" ? "cash" : "transfer",
        amount: price,
        purchasedAt: "", // 아래에서 채움
        deductionMethod: cpType === "individual" ? "usedCarSpecial" : "general",
        // 기본 현금 매입 예시는 이미 회계가 발행 불가 사유를 확인한 건이다.
        invoiceReview: kind === "r2AlertC" ? {
          reason: "매입처 발행 불가 회신 확인", requestedAt: "2026-12-16 10:00", confirmedAt: "2026-12-16 11:00",
        } : undefined,
        taxInvoice: cpType === "individual" ? "none" : kind === "r2AlertC" ? "missing" : kind === "conditional" ? "pending" : "verified",
        documents,
      },
      lookup: { result: lookupResult, checkedAt: "2026-12-17 09:12", source },
      sale: {
        buyer,
        buyerCountry: country,
        saleType: domestic ? "domesticTaxable" : "zeroRateExport",
        invoiceVin: "",
        amountUsd: Math.round(amountKrw / RATE / 10) * 10,
        amountKrw,
      },
      exportDeclaration: {
        no: `12345-26-${String(400000 + i).padStart(6, "0")}X`,
        acceptedAt: kind === "r5" ? "2026-12-10" : `2026-12-${String(acceptedDay).padStart(2, "0")}`,
        vin: "", // 아래에서 차량 VIN으로 채움
        buyer: declMismatch ? BUYERS.find(([b]) => b !== buyer)![0] : buyer,
      },
    };
    v.exportDeclaration.vin = v.vin;
    v.purchase.documentVin = v.vin;
    // 매입 → 말소 → 수출신고 수리 순서. 12월 매입분의 월합계 기한은 1월 10일이 일요일이므로 2027-01-11이다.
    v.purchase.purchasedAt = `2026-12-${String(acceptedDay - 4).padStart(2, "0")}`;
    v.sale.invoiceVin = v.vin;
    // 압류·저당·도난 차량은 말소할 수 없다. 나머지는 수리 3일 전에 수출 말소를 마쳤다.
    if (!["seizure", "mortgage", "stolen"].includes(kind)) v.deregisteredAt = `2026-12-${String(acceptedDay - 3).padStart(2, "0")}`;
    return v;
  });
}
