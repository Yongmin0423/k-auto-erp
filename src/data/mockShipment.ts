import type { Approval, Vehicle } from "@/domain/types";

// 포워더가 보내 준 B/L 선적 목록 (모의). 실제 파일 파싱·매칭은 하지 않고, 결과를 정해 두었다.
// - 바이어별로 컨테이너를 채워 한 B/L에 싣는다.
// - Bishkek Auto LLC B/L의 첫 두 줄은 포워더 파일에 본선 적재일이 비어 있다 → '선적일 미입력'으로 남는다.
// - Lima Cars SAC(페루) 건은 다음 배편이라 이번 목록에 없다 → 승인·미선적으로 남고 적재 기한을 센다.
const BL_PREFIX: Record<string, string> = {
  "Al Noor Trading": "HDMU-AE",
  "Bishkek Auto LLC": "MSCU-KG",
  "Amman Motors": "MAEU-JO",
};
const NO_DATE_BUYER = "Bishkek Auto LLC";
const NO_DATE_ROWS = 2;

export interface BlRow {
  vehicleId: string;
  vin: string;
  blNo: string;
  shippedAt: string; // "" = 포워더 파일에 적재일 없음
}

export function mockBlList(vs: Vehicle[], approvals: Approval[], today: string): { rows: BlRow[]; notListed: Vehicle[] } {
  const approved = new Set(approvals.map((a) => a.vehicleId));
  const waiting = vs.filter((v) => approved.has(v.id) && !v.shipment);
  let blanks = 0;
  const rows = waiting
    .filter((v) => BL_PREFIX[v.sale.buyer])
    .map((v) => {
      const blank = v.sale.buyer === NO_DATE_BUYER && blanks < NO_DATE_ROWS;
      if (blank) blanks++;
      return {
        vehicleId: v.id,
        vin: v.sale.invoiceVin,
        blNo: `${BL_PREFIX[v.sale.buyer]}${today.replaceAll("-", "").slice(2)}`,
        shippedAt: blank ? "" : today,
      };
    });
  return { rows, notListed: waiting.filter((v) => !BL_PREFIX[v.sale.buyer]) };
}
