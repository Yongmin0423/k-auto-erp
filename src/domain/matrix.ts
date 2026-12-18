import { evaluate, inputVat, unconfirmedSaleReason } from "./rules";
import type { ControlSettings, Evaluation, Issue, IssueCode, SaleType, Vehicle } from "./types";

// 매입·매출 언밸런스 매트릭스 (기획안 4.2).
// 엑셀에서는 매입 시트와 매출 시트를 따로 봐서 "현금으로 사서 국내 과세로 판" 같은 조합이 안 보였다.
// 차량마다 매입 증빙(행)과 매출 유형(열)으로 한 칸에 넣고, 칸마다 대수와 걸린 세액을 보여준다.
// 판정은 rules.ts의 이슈를 그대로 쓴다. 매트릭스가 따로 규칙을 갖지 않으므로 차량 상세와 숫자가 어긋나지 않는다.

export type PurchaseEvidence = "invoice" | "pending" | "missing" | "special";
export type MatrixColumn = SaleType | "unconfirmed";

export const EVIDENCE_ROWS: { key: PurchaseEvidence; label: string; sub: string }[] = [
  { key: "invoice", label: "세금계산서 수취", sub: "홈택스 매칭 완료" },
  { key: "pending", label: "월합계 미매칭", sub: "발급 대기 또는 수취 후 대조 중" },
  { key: "missing", label: "세금계산서 발급 불가", sub: "사유 검토 중 또는 공제 제외" },
  { key: "special", label: "개인 매입 (중고차 특례)", sub: "세금계산서 대상 아님" },
];

export const SALE_COLUMNS: { key: MatrixColumn; label: string }[] = [
  { key: "zeroRateExport", label: "영세율 수출" },
  { key: "domesticTaxable", label: "국내 과세" },
  { key: "unconfirmed", label: "매출 미확정" },
];

export function evidenceOf(v: Vehicle): PurchaseEvidence {
  const t = v.purchase.taxInvoice;
  if (t === "verified") return "invoice";
  if (t === "pending") return "pending";
  if (t === "missing") return "missing";
  return "special";
}

// 걸린 세액을 매입 쪽(공제)과 매출 쪽(매출세액)으로 나눈다. 두 금액은 합치지 않는다:
// 누가 무엇을 고쳐야 하는지가 다르고, 매출 유형을 고쳐도 매입 쪽 문제는 그대로 남기 때문이다.
const PURCHASE_SIDE: IssueCode[] = ["INVOICE_PENDING", "INVOICE_REVIEW", "R3", "R5"];
// 매출 쪽 어긋남: 해외 바이어인데 국내 과세(R2), 국내 판매 정정 확인 대기, 영세율인데 수출신고서가 계약과 다름
const SALE_CONFLICT: IssueCode[] = ["R2", "DOMESTIC_CLAIM", "DECL_MISMATCH"];

export type CellTone = "ok" | "watch" | "conflict" | "unconfirmed";

export interface MatrixItem {
  v: Vehicle;
  unconfirmedReason?: string;
  purchase: Issue[]; // 매입 쪽 이슈 (공제 보류·제외)
  sale: Issue[]; // 매출 유형 충돌
  domesticConfirmed: boolean; // 회계가 국내 매출로 확정 (충돌이 아니라 정리된 상태)
  stolenHold: number; // 도난 차량: 증빙은 짝이 맞지만 매입 취소 예정이라 공제 보류한 매입세액 (부가세 마감과 같은 기준)
}

export interface MatrixLine {
  title: string;
  side: "purchase" | "sale";
  count: number;
  amount: number;
}

export interface MatrixCell {
  row: PurchaseEvidence;
  col: MatrixColumn;
  items: MatrixItem[];
  purchaseAmount: number; // 공제 보류·제외 매입세액 합
  saleAmount: number; // 유형 충돌로 걸린 매출세액 합
  lines: MatrixLine[]; // 이슈 제목별 대수·금액
  stolen: { count: number; amount: number }; // 그중 도난 차량. 칸 색은 바꾸지 않고 따로 밝힌다
  tone: CellTone;
}

const sum = (is: Issue[]) => is.reduce((a, i) => a + (i.amount ?? 0), 0);

export function unbalanceMatrix(
  vehicles: Vehicle[],
  settings: ControlSettings,
  evaluations?: Map<string, Evaluation>,
): MatrixCell[] {
  const cells: MatrixCell[] = [];
  for (const r of EVIDENCE_ROWS) {
    for (const c of SALE_COLUMNS) {
      cells.push({ row: r.key, col: c.key, items: [], purchaseAmount: 0, saleAmount: 0, lines: [], stolen: { count: 0, amount: 0 }, tone: "ok" });
    }
  }
  const cellOf = (row: PurchaseEvidence, col: MatrixColumn) => cells.find((x) => x.row === row && x.col === col)!;

  for (const v of vehicles) {
    const e = evaluations?.get(v.id) ?? evaluate(v, settings, vehicles);
    const unconfirmedReason = unconfirmedSaleReason(v);
    const stolen = v.lookup.result === "stolen";
    const item: MatrixItem = {
      v,
      unconfirmedReason,
      purchase: stolen ? [] : e.issues.filter((i) => PURCHASE_SIDE.includes(i.code)),
      sale: unconfirmedReason ? [] : e.issues.filter((i) => SALE_CONFLICT.includes(i.code)),
      domesticConfirmed: e.issues.some((i) => i.code === "DOMESTIC_SALE"),
      stolenHold: stolen ? inputVat(v.purchase.amount) : 0,
    };
    cellOf(evidenceOf(v), unconfirmedReason ? "unconfirmed" : v.sale.saleType).items.push(item);
  }

  for (const cell of cells) {
    const lines = new Map<string, MatrixLine>();
    for (const it of cell.items) {
      for (const [side, issues] of [["sale", it.sale], ["purchase", it.purchase]] as const) {
        for (const i of issues) {
          const l = lines.get(i.title) ?? { title: i.title, side, count: 0, amount: 0 };
          l.count++;
          l.amount += i.amount ?? 0;
          lines.set(i.title, l);
        }
      }
      if (it.domesticConfirmed) {
        const l = lines.get("국내 매출 확정") ?? { title: "국내 매출 확정", side: "sale" as const, count: 0, amount: 0 };
        l.count++;
        lines.set(l.title, l);
      }
    }
    cell.lines = [...lines.values()].sort((a, b) => (a.side === b.side ? b.amount - a.amount : a.side === "sale" ? -1 : 1));
    cell.purchaseAmount = sum(cell.items.flatMap((it) => it.purchase));
    cell.saleAmount = sum(cell.items.flatMap((it) => it.sale));
    const stolen = cell.items.filter((it) => it.stolenHold);
    cell.stolen = { count: stolen.length, amount: stolen.reduce((a, it) => a + it.stolenHold, 0) };
    // 빨강 = 매입과 매출이 어긋남(유형 충돌), 주황 = 공제가 보류·제외된 차량이 있음, 초록 = 정상
    if (cell.col === "unconfirmed") cell.tone = "unconfirmed";
    else if (cell.items.some((it) => it.sale.length)) cell.tone = "conflict";
    else if (cell.items.some((it) => it.purchase.length)) cell.tone = "watch";
  }
  return cells;
}

// 매트릭스 아래 합계: 매입 쪽과 매출 쪽을 따로 더한다
export function matrixTotals(cells: MatrixCell[]) {
  const conflictVehicles = cells.reduce((n, c) => n + c.items.filter((it) => it.sale.length).length, 0);
  return {
    vehicles: cells.reduce((n, c) => n + c.items.length, 0),
    unconfirmed: cells.reduce((n, c) => c.col === "unconfirmed" ? n + c.items.length : n, 0),
    conflictVehicles,
    purchaseAmount: cells.reduce((n, c) => n + c.purchaseAmount, 0),
    saleAmount: cells.reduce((n, c) => n + c.saleAmount, 0),
  };
}
