import { won } from "./format";
import type { Vehicle } from "./types";

// 매입 서류 미리보기(모의). 실제 스캔 파일은 없으므로 차량에 저장된 사실로 서류 양식을 채우고,
// 회계가 원본을 보며 확인하는 항목(서류에 적힌 값 ↔ ERP 기준값)을 같은 함수에서 만든다.
// 확인 완료 버튼과 store의 verifyDoc이 이 대조 결과를 함께 쓴다.

export const COMPANY = "(주)케이오토글로벌";

export interface DocField {
  label: string;
  value: string;
}

export interface DocCheck {
  label: string;
  doc: string; // 서류에 적힌 값
  erp: string; // ERP 기준값
  basis: string; // 기준값의 출처
  ok: boolean;
}

export interface DocContent {
  heading: string;
  fields: DocField[];
  checks: DocCheck[];
}

const check = (label: string, doc: string, erp: string, basis: string): DocCheck => ({
  label, doc, erp, basis, ok: doc === erp,
});

export function docContent(v: Vehicle, name: string): DocContent {
  const p = v.purchase;
  const vinCheck = check("차대번호", p.documentVin, v.vin, "압류·도난 조회 VIN");
  const seller = check("판 사람", p.counterpartyName, p.counterpartyName, "매입 등록 거래처");
  const owner = (label: string) => check(label, p.registeredOwner, p.registeredOwner, "등록원부 소유자");
  const amount = check("금액", won(p.amount), won(p.amount), "매입가");
  const date = p.purchasedAt;

  switch (name) {
    case "자동차등록증":
      return {
        heading: "자동차등록증",
        fields: [
          { label: "차명", value: v.model },
          { label: "차대번호", value: p.documentVin },
          { label: "연식", value: `${v.year}년식` },
          { label: "제작연월일", value: v.manufacturedAt || "(판독 불가 · 입력 필요)" },
          { label: "소유자", value: p.registeredOwner },
        ],
        checks: [vinCheck, owner("소유자")],
      };
    case "매매계약서":
      return {
        heading: "자동차 양도증명서 (매매계약서)",
        fields: [
          { label: "양도인(매도인)", value: p.counterpartyName },
          { label: "양수인(매수인)", value: COMPANY },
          { label: "차대번호", value: p.documentVin },
          { label: "매매금액", value: won(p.amount) },
          { label: "계약일", value: date },
        ],
        checks: [vinCheck, { ...seller, label: "매도인" }, amount],
      };
    case "낙찰 확인서":
      return {
        heading: "경매 낙찰 확인서",
        fields: [
          { label: "경매장", value: p.counterpartyName },
          { label: "낙찰자", value: COMPANY },
          { label: "차대번호", value: p.documentVin },
          { label: "낙찰가", value: won(p.amount) },
          { label: "낙찰일", value: date },
        ],
        checks: [vinCheck, { ...seller, label: "경매장" }, { ...amount, label: "낙찰가" }],
      };
    case "매도인 신분증 사본":
    case "대리인 신분증":
      return {
        heading: "주민등록증 사본",
        fields: [
          { label: "성명", value: p.counterpartyName },
          { label: "주민등록번호", value: "******-*******" },
          { label: "용도", value: "자동차 매도 본인 확인" },
        ],
        checks: [{ ...seller, label: "성명" }],
      };
    case "위임장":
      return {
        heading: "위임장",
        fields: [
          { label: "위임인(소유자)", value: p.registeredOwner },
          { label: "수임인(대리인)", value: p.counterpartyName },
          { label: "위임 내용", value: "아래 차량의 매도 및 이전 등록 일체" },
          { label: "차대번호", value: p.documentVin },
          { label: "작성일", value: date },
        ],
        checks: [owner("위임인"), { ...seller, label: "수임인" }, vinCheck],
      };
    case "소유자 인감증명서":
    case "법인 인감증명서":
      return {
        heading: name === "법인 인감증명서" ? "법인 인감증명서" : "인감증명서",
        fields: [
          { label: name === "법인 인감증명서" ? "법인명" : "성명", value: p.registeredOwner },
          { label: "용도", value: "자동차 매도용" },
          { label: "발급일", value: date },
        ],
        checks: [owner(name === "법인 인감증명서" ? "법인명" : "성명")],
      };
    case "사업자등록증":
      return {
        heading: "사업자등록증",
        fields: [
          { label: "상호", value: p.registeredOwner },
          { label: "사업자등록번호", value: "***-**-*****" },
        ],
        checks: [owner("상호")],
      };
    case "상속 관계 서류":
    case "상속인 전원 동의서":
      return {
        heading: name,
        fields: [
          { label: "피상속인(소유자)", value: p.registeredOwner },
          { label: "상속인(매도인)", value: p.counterpartyName },
          { label: "차대번호", value: p.documentVin },
        ],
        checks: [owner("피상속인"), { ...seller, label: "상속인" }, vinCheck],
      };
    case "캐피탈사 매각 승낙서":
      return {
        heading: "리스 차량 매각 승낙서",
        fields: [
          { label: "소유자(캐피탈사)", value: p.registeredOwner },
          { label: "이용자(매도인)", value: p.counterpartyName },
          { label: "차대번호", value: p.documentVin },
        ],
        checks: [owner("소유자"), { ...seller, label: "이용자" }, vinCheck],
      };
    default:
      return { heading: name, fields: [{ label: "차대번호", value: p.documentVin }], checks: [vinCheck] };
  }
}

export function docMismatches(v: Vehicle, name: string): DocCheck[] {
  return docContent(v, name).checks.filter((c) => !c.ok);
}

// 모의 사본 내려받기용. 실제 서비스에서는 보관한 스캔 원본(PDF)을 내려준다.
export function docCopyHtml(v: Vehicle, name: string): string {
  const c = docContent(v, name);
  const revision = v.purchase.documents.find(d => d.name === name)?.revision ?? 1;
  const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const rows = c.fields.map((f) => `<tr><th>${esc(f.label)}</th><td>${esc(f.value)}</td></tr>`).join("");
  return `<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><title>${esc(name)} (모의 사본)</title>
<style>body{font-family:sans-serif;max-width:640px;margin:40px auto}th{text-align:left;padding:6px 16px 6px 0;color:#555}td{padding:6px 0}</style>
<h1>${esc(c.heading)}</h1><p>모의 사본 ${revision}차 · ${esc(v.id)} · 실제 서류가 아닙니다.</p><table>${rows}</table></html>`;
}
