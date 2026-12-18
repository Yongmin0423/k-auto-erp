import { BASE_DOCS } from "@/domain/checklist";
import type { Vehicle } from "@/domain/types";
import { generate } from "./generate";

// 검증 예외 샘플 10대. 기본 200대(143/30/15/2/10)는 그대로 두고, 버튼으로 넣었다 뺀다.
// 정상 차량(V-002, 매매상사 매입)을 복사해 한 군데만 틀리게 만든다. 승인 검증이 무엇을 잡는지 한 대씩 보여주는 용도다.

interface SampleCase {
  id: string;
  label: string; // 무엇이 틀렸나
  resolveLabel: string; // 모의 해소 버튼 문구
  model: string;
  break: (v: Vehicle, base: Vehicle[]) => void;
  resolve: (v: Vehicle, today: string) => void;
}

const restoreDocs = (v: Vehicle) => {
  const names = BASE_DOCS[v.purchase.counterpartyType];
  const have = new Set(v.purchase.documents.map((d) => d.name));
  v.purchase.documents = [
    ...names.filter((n) => !have.has(n)).map((name) => ({ name, status: "verified" as const })),
    ...v.purchase.documents,
  ];
};

export const SAMPLE_CASES: SampleCase[] = [
  {
    id: "V-201",
    label: "이미 영세율인데 수출신고가 수리되지 않음",
    resolveLabel: "관세사 수리 결과 받기",
    model: "현대 아반떼",
    break: (v) => (v.exportDeclaration.acceptedAt = ""),
    resolve: (v, today) => (v.exportDeclaration.acceptedAt = today),
  },
  {
    id: "V-202",
    label: "수출신고서의 VIN이 인보이스와 다름",
    resolveLabel: "관세사 신고 정정 결과 받기",
    model: "기아 K5",
    break: (v) => (v.exportDeclaration.vin = v.vin.slice(0, -1) + (v.vin.endsWith("7") ? "1" : "7")),
    resolve: (v) => (v.exportDeclaration.vin = v.sale.invoiceVin),
  },
  {
    id: "V-203",
    label: "수출신고서의 바이어가 계약과 다름",
    resolveLabel: "관세사 신고 정정 결과 받기",
    model: "현대 투싼",
    break: (v) => (v.exportDeclaration.buyer = v.sale.buyer === "Lima Cars SAC" ? "Amman Motors" : "Lima Cars SAC"),
    resolve: (v) => (v.exportDeclaration.buyer = v.sale.buyer),
  },
  {
    id: "V-204",
    label: "매입 서류가 한 장도 없음",
    resolveLabel: "필수 서류 첨부·모의 대조",
    model: "기아 모닝",
    break: (v) => (v.purchase.documents = []),
    resolve: restoreDocs,
  },
  {
    id: "V-205",
    label: "필수 서류(매매계약서)가 목록에서 빠짐",
    resolveLabel: "매매계약서 첨부·모의 대조",
    model: "현대 쏘나타",
    break: (v) => (v.purchase.documents = v.purchase.documents.filter((d) => d.name !== "매매계약서")),
    resolve: restoreDocs,
  },
  {
    id: "V-206",
    label: "매입 서류의 VIN이 조회한 VIN과 다름 (등록증 오기)",
    resolveLabel: "등록증 원본으로 VIN 정정",
    model: "기아 스포티지",
    break: (v) => (v.purchase.documentVin = v.vin.slice(0, 5) + (v.vin[5] === "8" ? "B" : "8") + v.vin.slice(6)),
    resolve: (v) => (v.purchase.documentVin = v.vin),
  },
  {
    id: "V-207",
    label: "인보이스에 다른 차량의 VIN이 들어감 (복사 실수)",
    resolveLabel: "인보이스 VIN 정정",
    model: "현대 그랜저",
    break: (v, base) => (v.sale.invoiceVin = base.find((x) => x.id === "V-003")!.vin),
    resolve: (v) => (v.sale.invoiceVin = v.vin),
  },
  {
    id: "V-208",
    label: "수출 말소등록이 확인되지 않음",
    resolveLabel: "말소 사실 올리기",
    model: "기아 쏘렌토",
    break: (v) => (v.deregisteredAt = undefined),
    resolve: (v, today) => (v.deregisteredAt = today),
  },
  {
    id: "V-209",
    label: "같은 VIN이 V-210에도 등록됨 (먼저 등록한 건)",
    resolveLabel: "V-210 매입 취소",
    model: "현대 싼타페",
    break: () => {},
    resolve: () => {},
  },
  {
    id: "V-210",
    label: "같은 VIN이 V-209에도 등록됨 (중복 입력)",
    resolveLabel: "이 차량 매입 취소",
    model: "현대 싼타페",
    break: () => {},
    resolve: () => {},
  },
];

export const SAMPLE_IDS = SAMPLE_CASES.map((c) => c.id);
const DUP_DROP = "V-210";

export function exceptionSamples(): Vehicle[] {
  const base = generate();
  const tpl = base.find((v) => v.id === "V-002")!;
  const out = SAMPLE_CASES.map((c, i) => {
    const v = structuredClone(tpl);
    const vin = `KMHEX${tpl.vin.slice(5, 11)}SMP${String(i + 1).padStart(3, "0")}`; // 17자리, 끝 8자리가 샘플마다 다름
    v.id = c.id;
    v.model = c.model;
    v.vin = vin;
    v.purchase.documentVin = vin;
    v.sale.invoiceVin = vin;
    v.exportDeclaration.vin = vin;
    v.exportDeclaration.no = `12345-26-${String(900001 + i)}X`;
    v.sample = { label: c.label, resolveLabel: c.resolveLabel };
    c.break(v, base);
    return v;
  });
  // 중복 VIN: V-210을 V-209와 같은 VIN으로 입력
  const [a, b] = [out.find((v) => v.id === "V-209")!, out.find((v) => v.id === DUP_DROP)!];
  b.vin = b.purchase.documentVin = b.sale.invoiceVin = b.exportDeclaration.vin = a.vin;
  return out;
}

// 모의 해소: 원인을 없앤 뒤 같은 규칙으로 다시 검사하면 승인 가능으로 돌아오는 것을 보여준다.
export function resolveSample(vs: Vehicle[], id: string, today: string): Vehicle[] {
  if (id === "V-209" || id === DUP_DROP) {
    return vs.filter((v) => v.id !== DUP_DROP).map((v) => (v.id === "V-209" ? { ...v, sample: { ...v.sample!, resolved: true } } : v));
  }
  const c = SAMPLE_CASES.find((x) => x.id === id);
  if (!c) return vs;
  return vs.map((v) => {
    if (v.id !== id) return v;
    const n = structuredClone(v);
    c.resolve(n, today);
    n.sample = { ...n.sample!, resolved: true };
    return n;
  });
}
