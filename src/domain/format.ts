// 숫자는 항상 원화로, 기한은 D-day로 보여준다.

export function won(n: number): string {
  const sign = n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (a >= 100_000_000) {
    const eok = Math.floor(a / 100_000_000);
    const man = Math.round((a % 100_000_000) / 10_000);
    return `${sign}${eok}억${man ? ` ${man.toLocaleString("ko-KR")}만` : ""} 원`;
  }
  if (a >= 10_000 && a % 10_000 === 0) return `${sign}${(a / 10_000).toLocaleString("ko-KR")}만 원`;
  return `${sign}${a.toLocaleString("ko-KR")}원`;
}

export function usd(n: number): string {
  return `USD ${n.toLocaleString("en-US")}`;
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function dday(today: string, due: string): string {
  const d = daysBetween(today, due);
  if (d === 0) return "D-day";
  return d > 0 ? `D-${d}` : `D+${-d} 연체`;
}

// 월합계 세금계산서 발행 기한: 공급일이 속한 달의 다음 달 10일 (부가가치세법 제34조 제3항)
export function invoiceDueDate(date: string): string {
  const [y, m] = date.split("-").map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, "0")}-10`;
}

// 'YYYY-MM-DD HH:mm'에 시간을 더한다. 회계 응답 기한 = 요청 시각 + 설정한 시간 (기준일을 바꿔도 고정)
export function addHoursStamp(stamp: string, hours: number): string {
  const [d, t = "00:00"] = stamp.split(" ");
  const ms = Date.parse(`${d}T${t}:00Z`) + hours * 3_600_000;
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}

export function monthsBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = to.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
}

export function nowStamp(today: string): string {
  const t = new Date();
  const hh = String(t.getHours()).padStart(2, "0");
  const mm = String(t.getMinutes()).padStart(2, "0");
  return `${today} ${hh}:${mm}`;
}
