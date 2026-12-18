import * as holidayYears from "@hyunbinseo/holidays-kr/all";
import { getHolidays } from "korean-holidays";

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

// 월력요항 기반 자료(선거일·임시공휴일 포함)를 우선하고 미수록 연도만 규칙으로 추정한다.
// 음력 변환은 차량마다 반복하지 않도록 연도별로 캐시한다.
const holidays = new Map(Object.entries(holidayYears).map(([key, dates]) =>
  [Number(key.slice(1)), new Set(Object.keys(dates))] as const
));

function holidaysFor(year: number) {
  const known = holidays.get(year);
  if (known) return known;
  // getHolidays는 로컬 자정 기준 Date를 반환하므로 UTC 변환 시 날짜가 달라질 수 있다.
  const estimated = new Set(getHolidays(year).map(({ date }) =>
    `${year}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
  ));
  holidays.set(year, estimated);
  return estimated;
}

// 부가가치세법 제34조 제3항. 월합계 발급 기한을 사내 수취·대사 기한으로도 쓴다.
export function invoiceDueDate(date: string): string {
  const [year, month] = date.split("-").map(Number);
  // UTC 월 인덱스는 0부터 시작하므로 매입 월을 그대로 넣으면 다음 달이다.
  const due = new Date(Date.UTC(year, month, 10));
  const closed = holidaysFor(due.getUTCFullYear());
  while (due.getUTCDay() === 0 || due.getUTCDay() === 6 || closed.has(due.toISOString().slice(0, 10))) {
    due.setUTCDate(due.getUTCDate() + 1);
  }
  return due.toISOString().slice(0, 10);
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
