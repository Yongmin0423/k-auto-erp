import { describe, expect, test } from "vitest";
import { exceptionSamples } from "@/data/exceptions";
import { generate } from "@/data/generate";
import { DEFAULT_SETTINGS } from "./checklist";
import { matrixTotals, unbalanceMatrix, type PurchaseEvidence } from "./matrix";
import type { SaleType } from "./types";

const settings = { ...DEFAULT_SETTINGS };
const at = (cells: ReturnType<typeof unbalanceMatrix>, row: PurchaseEvidence, col: SaleType) =>
  cells.find((c) => c.row === row && c.col === col)!;

describe("매입·매출 언밸런스 매트릭스", () => {
  test("200대가 매입 증빙 × 매출 유형 한 칸에 한 번씩 들어가고, 칸마다 대수와 걸린 세액이 나온다", () => {
    const cells = unbalanceMatrix(generate(), settings);
    expect(cells).toHaveLength(8);
    expect(matrixTotals(cells)).toEqual({ vehicles: 200, conflictVehicles: 12, purchaseAmount: 64_000_000, saleAmount: 21_060_000 });

    expect(at(cells, "invoice", "zeroRateExport")).toMatchObject({ tone: "ok", purchaseAmount: 0, saleAmount: 0 });
    expect(at(cells, "invoice", "zeroRateExport").items).toHaveLength(152);
    // 도난 2대는 증빙·매출 유형이 짝이 맞아 초록 칸에 남지만, 부가세 마감과 같은 240만 원을 공제 보류로 밝힌다
    expect(at(cells, "invoice", "zeroRateExport").stolen).toEqual({ count: 2, amount: 2_400_000 });
    expect(at(cells, "invoice", "domesticTaxable")).toMatchObject({ tone: "conflict", saleAmount: 19_760_000 });
    expect(at(cells, "pending", "zeroRateExport")).toMatchObject({ tone: "watch", purchaseAmount: 60_000_000 });
    expect(at(cells, "special", "zeroRateExport").lines).toEqual([{ title: "중고차 특례 공제 제외", side: "purchase", count: 3, amount: 3_000_000 }]);
  });

  test("V-132(현금 매입 + 국내 과세)는 매입 쪽 100만 원과 매출 쪽 130만 원을 합치지 않고 따로 보여준다", () => {
    const cell = at(unbalanceMatrix(generate(), settings), "missing", "domesticTaxable");
    expect(cell.items.map((it) => it.v.id)).toEqual(["V-132"]);
    expect(cell).toMatchObject({ tone: "conflict", purchaseAmount: 1_000_000, saleAmount: 1_300_000 });
    expect(cell.lines.map((l) => [l.side, l.title, l.amount])).toEqual([
      ["sale", "매출 유형 충돌", 1_300_000],
      ["purchase", "공제 제외 (세금계산서 없음)", 1_000_000],
    ]);
  });

  test("영세율로 정정하면 충돌 칸에서 정상 칸으로 옮겨진다 (사실이 바뀌면 칸도 바뀐다)", () => {
    const vehicles = generate();
    vehicles.find((v) => v.id === "V-021")!.sale.saleType = "zeroRateExport";
    const cells = unbalanceMatrix(vehicles, settings);
    expect(at(cells, "invoice", "domesticTaxable").items.map((it) => it.v.id)).not.toContain("V-021");
    expect(at(cells, "invoice", "zeroRateExport").items.find((it) => it.v.id === "V-021")).toMatchObject({ sale: [], purchase: [] });
  });

  test("영세율 매출인데 수출신고서가 계약과 다르면 영세율 칸에서도 어긋남으로 잡는다", () => {
    const vehicles = [...generate(), ...exceptionSamples()];
    const cell = at(unbalanceMatrix(vehicles, settings), "invoice", "zeroRateExport");
    expect(cell.tone).toBe("conflict");
    expect(cell.lines.find((l) => l.title === "수출신고서와 인보이스 불일치")?.count).toBeGreaterThan(0);
  });

  test("판정을 이미 계산했으면 다시 계산하지 않고 그대로 쓴다 (결과는 같다)", async () => {
    const { evaluate } = await import("./rules");
    const vehicles = generate();
    const evaluations = new Map(vehicles.map((v) => [v.id, evaluate(v, settings, vehicles)]));
    expect(unbalanceMatrix(vehicles, settings, evaluations)).toEqual(unbalanceMatrix(vehicles, settings));
  });
});
