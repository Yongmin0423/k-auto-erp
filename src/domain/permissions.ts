// 역할별 권한 표.
//
// "누가 무엇을 할 수 있나"를 이 파일 한 곳에만 적는다. 화면과 스토어가 같은 표를 읽는다.
// - 화면: can()으로 버튼을 숨기거나 잠근다. 누를 수 없는 것은 처음부터 보이지 않게 하는 사용자 경험용이다.
// - 스토어: guard()로 처리 함수 첫 줄에서 다시 확인한다. 화면 어딘가에서 조건을 빠뜨려도 규칙이 지켜지게 하는 통제용이다.
//   실제 시스템이라면 서버 API의 권한 검사에 해당한다. 이 시연 앱에는 서버가 없으므로 스토어가 그 역할을 한다.
// 두 곳이 같은 표를 보므로 "화면에서는 막혔는데 함수는 통과한다" 같은 어긋남이 생기지 않는다.

// 과제의 두 인물(영업 총괄, 회계 팀장)에 맞춰 역할은 둘이다. 차량 매입은 영업팀이 한다.
export type Role = "sales" | "accounting";

export const ROLE_LABEL: Record<Role, string> = {
  sales: "영업",
  accounting: "회계",
};

const SALES: Role[] = ["sales"];
const ACCOUNTING: Role[] = ["accounting"];

// 업무 처리 함수만 적는다. 역할 바꾸기, 날짜 이동, 초기화, 검증 예외 샘플 넣기/빼기는
// 시연을 위한 도구라서 권한 대상이 아니다.
export const PERMISSIONS = {
  // ── 영업: 매입부터 선적까지 거래를 진행한다
  registerPurchase: { roles: SALES, label: "매입 등록" },
  relookup: { roles: SALES, label: "압류·도난 재조회" },
  uploadDoc: { roles: SALES, label: "서류 올리기" },
  requestDocReplacement: { roles: SALES, label: "서류 교체 요청" },
  requestOwnerReview: { roles: SALES, label: "명의 검토 요청" },
  saveInvoice: { roles: SALES, label: "인보이스 작성" },
  loadDeclaration: { roles: SALES, label: "수출신고 결과 받기" },
  fixSaleType: { roles: SALES, label: "영세율 수출로 수정" },
  claimDomestic: { roles: SALES, label: "국내 판매로 정정" },
  requestInvoiceReview: { roles: SALES, label: "세금계산서 발행 불가 요청·정정" },
  approve: { roles: SALES, label: "선적 승인" },
  loadBlList: { roles: SALES, label: "B/L 선적 목록 올리기" },
  setShippedAt: { roles: SALES, label: "선적일 입력" },

  // ── 회계: 증빙을 확인하고 통제 기준을 관리한다
  verifyDoc: { roles: ACCOUNTING, label: "서류 원본 대조" },
  returnDoc: { roles: ACCOUNTING, label: "서류 교체 요청(회계)" },
  confirmOwner: { roles: ACCOUNTING, label: "명의 확인" },
  rejectOwner: { roles: ACCOUNTING, label: "명의 확인 반려" },
  confirmDomestic: { roles: ACCOUNTING, label: "국내 매출 확인" },
  rejectDomestic: { roles: ACCOUNTING, label: "국내 판매 정정 반려" },
  decideInvoiceReview: { roles: ACCOUNTING, label: "세금계산서 발행 불가 확인·반려" },
  setManufacturedAt: { roles: ACCOUNTING, label: "제작일 확인" },
  receiveInvoices: { roles: ACCOUNTING, label: "세금계산서 수취 자료 조회" },
  matchInvoices: { roles: ACCOUNTING, label: "세금계산서 매칭" },
  recordPayment: { roles: ACCOUNTING, label: "지급·입금 기록" },
  updateSettings: { roles: ACCOUNTING, label: "통제 설정 변경" },
} satisfies Record<string, { roles: Role[]; label: string }>;

export type Action = keyof typeof PERMISSIONS;

// 권한(can)과 별개로 "어느 역할의 화면을 보여줄지"를 정할 때 쓴다. 처리함·기본 정렬·안내 문구처럼
// 무엇을 할 수 있느냐가 아니라 무엇을 먼저 보여주느냐의 문제라 권한 표에 넣지 않는다.
export const isAccountingView = (role: Role) => role === "accounting";

// 화면에서 버튼을 보여줄지, 입력칸을 열지 정할 때 쓴다.
export function can(role: Role, action: Action): boolean {
  return PERMISSIONS[action].roles.includes(role);
}

// 권한이 없을 때 사용자에게 보여줄 문장. 스토어의 실패 메시지와 버튼 설명(title)에 같이 쓴다.
export function deniedMessage(action: Action): string {
  const { roles, label } = PERMISSIONS[action];
  return `${label}은(는) ${roles.map((r) => ROLE_LABEL[r]).join("·")}만 할 수 있습니다.`;
}
