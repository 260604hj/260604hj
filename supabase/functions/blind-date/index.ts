// Blind Date — Supabase Edge Function (이름: blind-date)
// Supabase 대시보드 > Edge Functions > Deploy a new function > Via Editor 에 붙여넣고 배포
// Gemini API 키는 다른 함수와 같은 GEMINI_API_KEY (Edge Function Secrets, 프로젝트 전체 공용)
// 이 함수도 로그인 없이 누구나 부를 수 있습니다 (Visitor 용). Verify JWT 를 꺼 두세요.
//
// 작성자 정보 + 결말 + 도파민(상·중·하) → 근황토크용 가짜 소개팅 썰(4단 줄거리, 단마다 6~8문장) + 상대 프로필 + 몽타주 수치
// 몽타주(4방향 3D)는 브라우저(blind-date.html)가 만듭니다. 서버는 정해진 어휘와 0~1 수치만 고릅니다.
//
// 토큰 아끼기: 짧은 프롬프트 · 스트리밍 없음 · 생각(thinking) 끔 · 출력 상한 · 가벼운 모델부터

const GEMINI_MODELS = ["gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite", "gemini-3.5-flash"];
const TRY_NEXT = [404, 429, 500, 503];
const MAX_OUT = 3000;     // 줄거리 4단 × 6~8문장이 잘리지 않을 만큼

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const OUTCOMES: Record<string, string> = {
  success: "애프터 성공, 다음 약속 잡음",
  reject: "내가 애프터 거절",
  rejected: "애프터 신청했다가 차임",
  fizzle: "연락이 흐지부지 끊김",
};

// 매번 같은 동네·메뉴·주선자만 나오지 않게, 후보를 요청마다 무작위로 좁혀 보냅니다.
const AREAS = [
  "성수", "연남", "망원", "을지로", "합정", "서촌", "익선동", "문래", "삼각지", "신용산", "해방촌",
  "압구정로데오", "한남", "건대", "잠실 송리단길", "판교", "광교", "수원 행궁동", "부산 전포", "대구 동성로",
  "신당동", "용리단길", "북촌", "서래마을", "가로수길", "망리단길", "연희동", "후암동", "성북동", "상수", "샤로수길",
  "여의도", "광화문", "마곡", "송도", "일산 밤리단길", "분당 정자동", "대전 소제동", "광주 동명동", "전주 객리단길",
  "부산 해리단길", "제주 애월", "강릉 명주동", "춘천 육림고개",
];
const FOODS = [
  "이탈리안 파스타", "와인바", "이자카야", "브런치", "한우 오마카세", "텐동", "쌀국수", "타코",
  "양갈비", "중식 코스", "곱창", "비건 레스토랑", "프렌치 비스트로", "수제버거", "솥밥", "스페인 타파스",
  "평양냉면", "돈카츠", "인도 커리", "마라탕", "샤브샤브", "닭한마리", "생선구이 백반", "LP바", "하이볼 바", "칵테일 바",
  "베트남 반미", "그리스 음식", "조개구이", "보쌈", "에스프레소 바", "디저트 오마카세", "전통 찻집", "막걸리 바",
  "피자 화덕", "우동 전문점", "멕시칸 부리또", "태국 음식", "만두 전문점", "한식 주점",
];
// 주선자 — 호칭(형·누나·오빠·언니)이 들어가지 않게 성별 중립으로. 호칭은 작성자 성별에 맞춰 모델이 고릅니다.
const LINKS = [
  "회사 동기의 대학 동기", "헬스장 트레이너의 사촌", "전 직장 선배의 배우자 친구", "필라테스 강사님 지인",
  "사촌의 회사 후배", "동호회 지인의 고등학교 친구", "단골 미용실 원장님 조카", "엄마 친구 딸의 직장 동료",
  "대학 조별과제 동기의 회사 동료", "요가원 회원의 친척", "독서모임 멤버의 대학 후배", "러닝 크루 사람의 직장 동료",
  "치과 위생사 지인의 사촌", "교회 지인의 소개", "옆 팀 팀장님의 조카", "결혼식 하객으로 만난 신랑 친구의 친구",
  "학원 동기의 형제", "이사 도와준 친구의 대학 친구", "단골 카페 사장님 지인", "골프 레슨 프로의 후배",
  "여행에서 만난 사람의 회사 동료", "아파트 같은 동 이웃의 조카",
];

// 상대 직업 — 분야를 가리지 않고 넓게. 요청마다 몇 개만 후보로 보냅니다.
const JOBS = [
  // 사무·경영·금융
  "회계사", "세무사", "은행원", "증권사 애널리스트", "보험계리사", "인사담당자", "마케터", "MD", "공기업 사무직",
  "물류회사 SCM", "스타트업 PM", "컨설턴트", "감정평가사", "노무사", "관세사",
  // IT·공학·연구
  "백엔드 개발자", "게임 QA", "데이터 분석가", "반도체 공정 엔지니어", "배터리 연구원", "자동차 설계 엔지니어",
  "토목 현장기사", "조선소 용접 검사관", "항공 정비사", "변리사", "화학 연구원", "기상청 예보관", "천문대 연구원",
  "UX 디자이너", "보안 관제 요원",
  // 의료·보건
  "치과의사", "한의사", "약사", "간호사", "물리치료사", "수의사", "응급구조사", "임상병리사", "치위생사", "언어재활사",
  // 교육·인문·사회
  "중학교 국어 선생님", "초등 교사", "학원 수학 강사", "대학원생(고고학)", "도서관 사서", "학예연구사", "번역가",
  "통역사", "출판사 편집자", "기자", "PD", "사회복지사", "상담심리사", "변호사", "법원 공무원", "외교부 사무관",
  // 예술·디자인·미디어
  "웹툰 작가", "일러스트레이터", "가구 디자이너", "조향사", "사진작가", "영상 편집자", "작곡가", "뮤지컬 배우",
  "오케스트라 첼리스트", "타투이스트", "패션 MD", "도예가", "건축가", "조경 설계사", "광고 카피라이터",
  // 체육·몸 쓰는 일
  "필라테스 강사", "헬스 트레이너", "프로 볼링 선수", "골프 캐디", "수영 코치", "클라이밍짐 사장", "축구 심판",
  "스키 강사", "요가 강사",
  // 서비스·현장·자영업
  "소방관", "경찰관", "해양경찰", "직업군인", "승무원", "호텔리어", "바리스타", "제빵사", "셰프", "소믈리에",
  "플로리스트", "미용사", "자동차 정비사", "택배 대리점 사장", "부동산 중개사", "농부(스마트팜)", "어부 2세",
  "양봉업자", "편의점 점주", "웨딩플래너", "장례지도사", "동물병원 테크니션", "유튜버", "보드게임 카페 사장",
];

// 대화 주제 — 문과·이과·예체능·생활 전 분야
const TOPICS = [
  // 인문·사회
  "조선시대 왕 서열 논쟁", "좋아하는 철학자", "로마 제국 생각 자주 하는지", "MBTI는 과학인가", "가장 최근에 읽은 책",
  "언어별 욕의 어감", "투표 성향 안 묻기", "명절 잔소리 대처법", "부동산 청약 점수", "경제 뉴스 읽는 습관",
  "역사 속 가고 싶은 시대", "사투리 성대모사", "고전 소설 결말 불만",
  // 이과·기술
  "블랙홀 사진", "AI가 내 직업 대체할지", "엑셀 단축키 자랑", "커피의 화학", "공룡 깃털 여부", "우주 엘리베이터",
  "양자역학 아는 척", "스마트폰 배터리 관리", "코딩 테스트 악몽", "날씨 앱 정확도", "인체의 신비(맹장)",
  "바다 깊은 곳 생물", "전기차 vs 하이브리드",
  // 예술·문화
  "인생 영화", "좋아하는 화가", "뮤지컬 덕질", "K-팝 최애 시절", "재즈 바 경험", "넷플릭스 정주행 목록",
  "사진 찍는 법", "웹툰 결말 스포", "노래방 18번", "전시회 굿즈", "인디밴드 공연", "드라마 OST",
  // 체육·몸
  "러닝 크루", "등산 vs 바다", "야구 응원 팀", "골프 입문", "헬스 3대 중량", "클라이밍", "테니스 유행",
  "마라톤 완주", "수영 영법", "축구 국대 경기",
  // 생활·취향
  "민초 vs 반민초", "부먹 vs 찍먹", "고양이 vs 강아지", "여행 계획형 vs 즉흥형", "최악의 알바 경험",
  "자취 요리", "식물 키우기 실패담", "중고거래 진상", "MBTI 궁합", "로또 되면 할 일", "어릴 때 장래희망",
  "해외여행 사건사고", "가족 단톡방", "주식 물린 이야기", "다이어트 실패", "사주·타로", "캠핑 장비 욕심",
  "좋아하는 편의점 조합", "술버릇", "첫 월급 쓴 곳",
  // 연애관 · 가치관
  "연락 빈도 취향", "더치페이 vs 번갈아 내기", "기념일 챙기는 정도", "이상형 연예인", "전 애인 얘기 해도 되는지",
  "결혼 생각", "반려동물 키울 계획", "주말에 집순이/집돌이인지",
  // 일상 · 잡담
  "출퇴근길 루틴", "알람 몇 개 맞추는지", "인생 맛집 하나만", "가장 최근에 산 쓸데없는 물건", "어릴 때 살던 동네",
  "MBTI 말고 혈액형", "최애 예능", "요즘 빠진 유튜버", "아침형 vs 저녁형", "카페인 몇 잔", "추위 · 더위 타는 편",
  "여름휴가 계획", "학창시절 별명", "노래방 점수 기계 승부", "운전 실력", "자취방 인테리어",
  // 직업 · 자기계발
  "회사 점심 메뉴 정하는 법", "이직 고민", "부캐 · 사이드 프로젝트", "자격증 공부", "가장 힘들었던 프로젝트",
];

// 상대 취미 — 운동·만들기·덕질·문화·생활 전반
const HOBBIES = [
  "클라이밍", "러닝 크루", "테니스", "필라테스", "골프 연습장", "서핑", "스쿠버다이빙", "백패킹", "캠핑", "낚시",
  "등산", "자전거 라이딩", "스케이트보드", "복싱", "크로스핏", "수영", "볼링", "스윙 댄스", "탱고", "요가",
  "보드게임", "방탈출", "독서모임", "필름카메라", "베이킹", "홈카페 라떼아트", "와인 공부", "위스키 시음", "커피 로스팅",
  "식물 키우기", "뜨개질", "도자기 공방", "유화 그리기", "피아노", "통기타", "LP 수집", "재즈 공연 보기", "레고",
  "건담 프라모델", "닌텐도 게임", "롤 랭크 게임", "애니 덕질", "웹소설 쓰기", "블로그 글쓰기", "빵지순례",
  "맛집 탐방 지도 만들기", "전시회 다니기", "별 보기", "마라톤", "야구 직관", "뮤지컬 관람", "외국어 공부",
  "주식 공부", "봉사활동", "반려견 산책 모임", "향수 수집", "중고 카메라 수리", "역사 유적 답사", "드럼", "요리 클래스",
];

// 상대 이름 — 세대·느낌이 고르게 섞이게 (흔한 이름만 반복되지 않게)
const NAMES_M = [
  "도윤", "시우", "하준", "지호", "건우", "우진", "민재", "태오", "이안", "재윤", "승현", "준서", "은호", "동하", "세찬",
  "규민", "한결", "윤재", "태경", "선우", "정훈", "상혁", "기범", "영민", "대현", "성진", "호연", "주완", "범석", "찬영",
  "다온", "로운", "시헌", "경준", "현석", "민규", "우석", "재희", "형준", "인호", "도겸", "석진", "용준", "지성", "태민",
];
const NAMES_F = [
  "서윤", "하린", "지아", "채원", "소율", "윤서", "다인", "예린", "수아", "가은", "나연", "은채", "시은", "혜원", "유진",
  "다솜", "보람", "세영", "아린", "해인", "정민", "수빈", "민지", "지혜", "효정", "소연", "은비", "하늘", "가람", "슬기",
  "예지", "다현", "주희", "연우", "서진", "미소", "나래", "윤아", "희수", "소이", "재인", "채린", "다비", "온유", "새봄",
];
// 출신 학교 — 이름난 몇 곳만 나오지 않게, 지역 · 전문대 · 해외 · 학교 밖 이력까지
const SCHOOLS = [
  "서울대", "연세대", "고려대", "성균관대", "한양대", "중앙대", "경희대", "한국외대", "서강대", "이화여대", "숙명여대",
  "건국대", "동국대", "홍익대", "국민대", "숭실대", "세종대", "광운대", "명지대", "단국대", "아주대", "인하대", "가천대",
  "부산대", "경북대", "전남대", "충남대", "강원대", "제주대", "카이스트", "포스텍", "유니스트", "한예종", "서울과기대",
  "한국체대", "서울교대", "방송통신대 졸업", "전문대 제빵과", "전문대 간호과", "호주 어학연수 후 편입", "캐나다 컬리지",
  "일본 유학", "미국 주립대", "고졸 후 바로 취업", "검정고시 후 늦깎이 대학생", "군 장교 출신",
];
// 상대의 눈에 띄는 버릇 — 썰을 기억에 남게 하는 작은 디테일
const QUIRKS = [
  "말끝마다 '사실은'을 붙임", "물을 한 모금씩 아주 자주 마심", "웃을 때 손으로 입을 가림", "숫자를 정확히 말하는 걸 좋아함",
  "메뉴판 사진을 꼭 찍음", "젓가락을 가지런히 맞춰 놓음", "대화 중 갑자기 메모 앱을 켬", "계산서를 먼저 집으려고 함",
  "날씨 얘기로 모든 대화를 시작함", "강아지 사진을 7장 연속으로 보여 줌", "영어 단어를 섞어 말함", "목소리가 생각보다 매우 작음",
  "농담하고 본인이 먼저 웃음", "식당 직원에게 유난히 친절함", "핸드폰을 뒤집어 놓고 절대 안 봄", "음식이 나오면 사진부터 찍음",
  "손 제스처가 아주 큼", "자꾸 시계를 확인함", "사투리가 가끔 튀어나옴", "옛날 노래를 흥얼거림", "본인 얘기에 각주를 담",
  "칭찬을 들으면 귀가 빨개짐", "수저를 냅킨 위에 올려 둠", "가방에서 물티슈 · 밴드 · 사탕이 다 나옴", "질문에 질문으로 답함",
];
// 만나기 전 첫 연락 방식
const CONTACTS = [
  "주선자가 만든 3인 단톡방에서 시작", "상대가 먼저 긴 자기소개 문자를 보냄", "내가 먼저 짧게 '안녕하세요' 보냄",
  "상대가 보이스톡을 먼저 걸어옴", "카톡 프로필 사진이 풍경뿐이라 얼굴을 모른 채 약속", "일주일 동안 하루 한 번씩만 연락",
  "첫 연락이 밤 11시 59분", "맞춤법이 완벽한 장문", "이모티콘만 서로 다섯 번 주고받음", "약속 장소를 상대가 엑셀로 정리해 보냄",
  "상대가 가능한 날짜를 캘린더 캡처로 보냄", "주선자가 번호만 주고 잠수", "첫 메시지가 '혹시 고수 드세요?'", "음성 메시지로 인사함",
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
// 정규분포(평균 m, 표준편차 s) — 키가 평균 근처에 많고 가끔 크거나 작게
function gauss(m: number, s: number) {
  const u = 1 - Math.random(), v = Math.random();
  return m + s * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// MBTI 16유형 — 상대 말투·행동 힌트
const MBTI_STYLE: Record<string, string> = {
  ISTJ: "약속 시간 10분 전 도착, 말이 정확하고 계획적", ISFJ: "세심하게 챙기고 리액션이 따뜻함",
  INFJ: "조용한데 갑자기 깊은 질문", INTJ: "효율 따지고 직설적, 은근한 자기 세계",
  ISTP: "말수 적고 손재주 자랑, 쿨함", ISFP: "취향 확고, 감성 사진 찍음",
  INFP: "상상력 풍부, 혼자 감동받음", INTP: "궁금한 거 끝까지 파고듦, 엉뚱한 지식",
  ESTP: "즉흥적, 2차 가자고 함", ESFP: "분위기 메이커, 리액션 과함",
  ENFP: "말 많고 텐션 높음, 주제가 튐", ENTP: "토론 좋아하고 장난스럽게 반박",
  ESTJ: "주도적으로 메뉴·동선 정함", ESFJ: "주변 사람 이야기 많고 다정함",
  ENFJ: "칭찬 잘하고 리드함", ENTJ: "목표 지향, 5년 계획 이야기",
};

// 도파민 — 하: 소소하게, 중: 반전 하나, 상: 자극적인 사건
const DOPAMINE: Record<string, string> = {
  low: "썰 강도 하: 잔잔하고 현실적인 소소한 에피소드. 과장 금지, 들키지 않게 생활감 있게.",
  mid: "썰 강도 중: 현실적이되 웃긴 반전 하나. 친구들이 '헐' 할 정도.",
  high: "썰 강도 상: 자극적이고 극적인 전개. 황당한 우연·반전·긴장감을 2개 이상, 마지막 줄은 강한 한 방. 단 성적 묘사·범죄·특정인 비하 금지.",
};
const TWISTS = [
  "상대가 내 전 애인의 사촌", "상대 휴대폰에 엄마 전화 7통", "옆 테이블이 회사 팀장님", "주선자가 사실 상대를 좋아함",
  "계산하려는데 상대 카드 정지", "상대가 내 중학교 짝꿍", "식당이 상대 부모님 가게", "상대가 첫 만남에 반지 얘기",
  "같이 간 노래방에서 상대가 오디션 출신", "상대가 내 SNS를 이미 다 봄", "갑자기 쏟아진 비에 우산 하나",
  "상대가 쌍둥이였고 다른 한 명이 등장", "상대 전 애인이 같은 식당 알바생", "택시 기사님이 상대 아버지",
  "상대가 내가 쓴 리뷰를 보고 그 식당을 고름", "엘리베이터에 30분 갇힘", "상대가 유튜브 구독자 50만",
  "디저트 가게 사장님이 둘 다 아는 사람", "상대가 내 회사 면접관이었음", "강아지가 목줄 풀고 끼어듦",
];

const FACES = ["oval", "round", "square", "long", "heart"];
const HAIRS = ["buzz", "short", "two_block", "perm", "slick", "bob", "long", "wave", "ponytail", "bun"];
const HAIR_COLORS = ["black", "dark_brown", "brown", "ash", "blonde"];
const GLASSES = ["none", "round", "square"];
const BUILDS = ["slim", "average", "athletic", "chubby"];
const OUTFITS = ["dandy", "casual", "hiphop"];
const TONES = ["navy", "black", "beige", "grey", "white", "olive", "burgundy"];

const SYSTEM_PROMPT = `너는 친구들 근황토크용 '그럴듯한 가짜 소개팅 썰'을 쓴다. 작성자 1인칭 시점의 담백한 보고서 톤: 모든 문장은 "~했다", "~였다", "~이다"로 끝나는 평서체. 감탄·과장·구어체 어미("~했잖아", "~더라", "~함") 금지. 대사만 따옴표 안에서 자연스럽게.
- 호칭은 작성자(나) 성별에 맞춘다: 내가 여자면 손위 남자는 '오빠', 손위 여자는 '언니'. 내가 남자면 '형', '누나'. 상대 성별도 주어진 대로만 (남자 상대를 '그녀'라 부르지 않기).
- 주선자: 듣는 친구들이 확인 못 할 먼 사이. 이름 없이 관계로만(후보 참고).
- 장소: 후보 동네 하나, 메뉴와 1인 가격대, 가게 분위기.
- 상대(p): 이름·나이·키·MBTI는 주어진 값 그대로. 직업·학교·취미는 후보 중에서. 외모·성격·매너를 구체적으로, 직업다운 디테일 하나, 주어진 버릇과 첫 연락 방식을 줄거리에 녹인다.
- n: 상대 별칭 한 단어, '~남' 또는 '~녀'로 끝나고 8자 이내 (예: 솥밥남, 클라이밍녀). 썰의 핵심 디테일에서.
- 대화: 주제 후보에서 골라 실제 오간 대사 2개 이상을 따옴표로. 상대 MBTI가 드러나는 말투.
- 취미 이야기를 꼭 넣는다: 상대 취미로 대화가 흘러간 장면 1~2줄 (구체적 에피소드, 내 반응 포함).
- 작성자(나) 정보도 줄거리에 녹인다: 내 나이·직업군(직장인/전문직/학생/자영업)·MBTI가 대화나 상황에 1~2번 자연스럽게 드러나게 (예: 내 직업 얘기에 상대가 보인 반응, 두 사람 MBTI 궁합).
- '도파민', '반전 후보', '주제 후보' 같은 지시문 용어는 줄거리에 쓰지 않는다.
- 자극 정도는 '썰 강도' 지시를 따른다. 반전 후보가 있으면 하나 녹인다.
- 결말은 주어진 결과를 그대로. 유명인·실존 인물 금지, 비하·성적 표현 금지.
- s: 줄거리를 정확히 4단으로, 순서대로 [만나기 전 연락, 장소 분위기와 매너, 대화 내용, 감상평]. 각 단은 문장 6~8개 배열, 문장마다 50~70자, "~했다"로 끝냄.
  단마다 구체적 디테일을 촘촘히: 연락(첫 메시지 문구·답장 속도·약속 잡는 과정·사진 첫인상), 장소(가게 외관·좌석·주문 메뉴와 가격·상대 옷차림과 첫인상·매너 행동), 대화(대사 3개 이상·취미 장면·내 직업/MBTI 이야기·어색했던 순간), 감상평(좋았던 점·걸린 점·결말로 이어진 과정·친구들에게 할 한 줄 총평).
  예: [["주선자에게 번호를 받고 다음 날 먼저 연락이 왔다.","답장 속도는 빨랐고 맞춤법이 정확했다."],["을지로 와인바에서 만났다. 1인 4만원대였다.", "..."],["...대사..."],["..."]]
- t: 썰 제목 18자 이내.
- a(몽타주)는 썰 속 외모와 맞게. 0~1 수치(eye 눈크기, eyeY 눈높이, gap 눈간격, nose 코크기, mouth 입크기, mouthY 입높이, limb 팔다리길이).
JSON만: {"t":"","n":"","p":{"name":"","age":0,"h":0,"job":"","school":"","mbti":"","hobby":""},"a":{"face":"","skin":0,"hair":"","hc":"","glasses":"","eye":0,"eyeY":0,"gap":0,"nose":0,"mouth":0,"mouthY":0,"build":"","limb":0,"outfit":"","tone":""},"s":[[""],[""],[""],[""]]}`;

const num01 = { type: "NUMBER" };
const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    t: { type: "STRING" },
    n: { type: "STRING" },
    p: {
      type: "OBJECT",
      properties: {
        name: { type: "STRING" },
        age: { type: "INTEGER" },
        h: { type: "INTEGER" },
        job: { type: "STRING" },
        school: { type: "STRING" },
        mbti: { type: "STRING" },
        hobby: { type: "STRING" },
      },
      required: ["name", "age", "h", "job", "school", "mbti", "hobby"],
    },
    a: {
      type: "OBJECT",
      properties: {
        face: { type: "STRING", enum: FACES },
        skin: { type: "INTEGER" },
        hair: { type: "STRING", enum: HAIRS },
        hc: { type: "STRING", enum: HAIR_COLORS },
        glasses: { type: "STRING", enum: GLASSES },
        eye: num01, eyeY: num01, gap: num01, nose: num01, mouth: num01, mouthY: num01,
        build: { type: "STRING", enum: BUILDS },
        limb: num01,
        outfit: { type: "STRING", enum: OUTFITS },
        tone: { type: "STRING", enum: TONES },
      },
      required: ["face", "skin", "hair", "hc", "glasses", "eye", "eyeY", "gap", "nose", "mouth", "mouthY",
        "build", "limb", "outfit", "tone"],
    },
    // 4단: 만나기 전 연락 · 장소 분위기와 매너 · 대화 내용 · 감상평
    s: { type: "ARRAY", minItems: 4, maxItems: 4, items: { type: "ARRAY", maxItems: 9, items: { type: "STRING" } } },
  },
  required: ["t", "n", "p", "a", "s"],
};

function sample<T>(arr: readonly T[], n: number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

function reply(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
}

const clip = (v: unknown, n: number) => String(v ?? "").replace(/[<>]/g, "").trim().slice(0, n);

// 모델마다 생각 끄는 방법이 다릅니다. 거절당하면(400) 생각 설정 → 스키마 순서로 하나씩 뺍니다.
function thinkingFor(model: string) {
  return model.startsWith("gemini-2.5") ? { thinkingBudget: 0 } : { thinkingLevel: "minimal" };
}

const TEMPERATURE: Record<string, number> = { low: 0.9, mid: 1.1, high: 1.25 };

function askGemini(model: string, apiKey: string, ask: string, step: number, dopamine: string) {
  const generationConfig: Record<string, unknown> = {
    responseMimeType: "application/json",
    temperature: TEMPERATURE[dopamine] ?? 1.1,
    maxOutputTokens: MAX_OUT,
  };
  if (step < 2) generationConfig.responseSchema = RESPONSE_SCHEMA;
  if (step < 1) generationConfig.thinkingConfig = thinkingFor(model);

  return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts: [{ text: ask }] }],
      generationConfig,
    }),
  });
}

function geminiMessage(body: string) {
  try {
    const j = JSON.parse(body);
    return String(j.error?.message ?? "").replace(/\s+/g, " ").slice(0, 300);
  } catch {
    return body.replace(/\s+/g, " ").slice(0, 300);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return reply({ ok: true });

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) return reply({ error: "GEMINI_API_KEY 미설정 (Edge Function Secrets)" }, 500);

  try {
    const body = await req.json().catch(() => ({}));
    const name = clip(body.name, 20);
    const age = Math.round(Number(body.age));
    const gender = body.gender === "f" ? "여" : body.gender === "m" ? "남" : "";
    const job = clip(body.job, 30);
    const mbti = clip(body.mbti, 4).toUpperCase();
    const outcome = OUTCOMES[String(body.outcome)] ? String(body.outcome) : "";
    const ending = clip(body.ending, 60);
    const target = body.target === "f" || body.target === "m" ? body.target : (gender === "남" ? "f" : "m");
    const dopamine = DOPAMINE[String(body.dopamine)] ? String(body.dopamine) : "mid";

    if (!(age >= 20 && age <= 60)) return reply({ error: "나이를 골라주세요." }, 400);
    if (!gender) return reply({ error: "성별을 골라주세요." }, 400);
    if (!job) return reply({ error: "직업을 골라주세요." }, 400);
    if (!/^[EI][NS][TF][JP]$/.test(mbti)) return reply({ error: "MBTI 4글자를 확인해주세요." }, 400);
    if (!outcome) return reply({ error: "결말을 골라주세요." }, 400);

    // 넓은 풀에서 요청마다 몇 개만 뽑아 보냅니다 (토큰은 그대로, 다양성은 크게)
    // 상대의 이름 · 나이 · 키 · 학교 · 버릇 · 첫 연락 · 대화 소재는 서버가 무작위로 정해서 보냅니다.
    // (모델에게 맡기면 지훈 · 178cm · 서울대 · 같은 소재로 자꾸 모입니다)
    const theirMbti = sample(Object.keys(MBTI_STYLE), 1)[0];
    const theirName = sample(target === "f" ? NAMES_F : NAMES_M, 1)[0];
    const theirAge = clamp(age + Math.round((Math.random() * 2 - 1) * 5), 20, 45);
    const theirH = Math.round(clamp(target === "f" ? gauss(162, 5.5) : gauss(175, 6.5), target === "f" ? 148 : 160, target === "f" ? 178 : 192));
    const ask = [
      `작성자(나): <me>${name ? `${name}, ` : ""}${age}세 ${gender}, 직업군 ${job}, ${mbti}</me>`,
      `상대(그대로 쓸 것): 이름 ${theirName}, ${theirAge}세 ${target === "f" ? "여" : "남"}, 키 ${theirH}cm, MBTI ${theirMbti}(${MBTI_STYLE[theirMbti]})`,
      `상대 직업 후보: ${sample(JOBS, 2).join(", ")} · 학교 후보: ${sample(SCHOOLS, 2).join(", ")} · 취미 후보: ${sample(HOBBIES, 2).join(", ")}`,
      `상대의 눈에 띄는 버릇(꼭 한 번): ${sample(QUIRKS, 1)[0]} · 만나기 전 첫 연락: ${sample(CONTACTS, 1)[0]}`,
      `대화 소재(둘 다 넣기): ${sample(TOPICS, 2).join(", ")}`,
      `결말: ${OUTCOMES[outcome]}${ending ? ` / ${ending}` : ""}`,
      DOPAMINE[dopamine] + (dopamine === "low" ? "" : ` 반전 후보: ${sample(TWISTS, dopamine === "high" ? 2 : 1).join(", ")}`),
      `동네 후보: ${sample(AREAS, 2).join(", ")} · 메뉴 후보: ${sample(FOODS, 2).join(", ")}`,
      `주선자 후보: ${sample(LINKS, 2).join(", ")}`,
      `skin 0(밝음)~5(어두움). 씨앗 ${Math.random().toString(36).slice(2, 8)}`,
    ].join("\n");

    let res: Response | undefined;
    let detail = "";
    let model = "";
    let step = 0;

    search:
    for (model of GEMINI_MODELS) {
      while (step < 3) {
        res = await askGemini(model, apiKey, ask, step, dopamine);
        if (res.ok) break search;

        const status = res.status;
        detail = geminiMessage(await res.text().catch(() => ""));
        if (status === 400) {
          console.warn(`${model} 400 (단계 ${step}): ${detail}`);
          step += 1;
          continue;
        }
        console.warn(`${model} ${status}: ${detail}`);
        if (TRY_NEXT.includes(status)) break;
        break search;
      }
      if (step >= 3) break;
    }

    if (!res!.ok) {
      const status = res!.status;
      if (TRY_NEXT.includes(status)) {
        return reply({ error: `주선자가 바쁩니다. 잠시 후 다시 눌러 주세요. (${status})` }, 503);
      }
      return reply({ error: `Gemini 오류 ${status}: ${detail}` }, 502);
    }

    const data = await res!.json();
    const cand = data.candidates?.[0];
    const text = (cand?.content?.parts ?? [])
      .filter((p: { text?: string; thought?: boolean }) => p.text && !p.thought)
      .map((p: { text: string }) => p.text)
      .join("");
    const u = data.usageMetadata ?? {};
    console.log(`${model} 단계 ${step} · 입력 ${u.promptTokenCount} · 출력 ${u.candidatesTokenCount} · 합계 ${u.totalTokenCount}`);

    let story;
    try {
      story = JSON.parse(text.replace(/^[^{]*/, "").replace(/[^}]*$/, ""));
    } catch {
      const why = cand?.finishReason === "MAX_TOKENS" ? "썰이 너무 길어졌습니다" : "썰이 엉켰습니다";
      return reply({ error: `${why}. 다시 눌러 주세요.` }, 502);
    }
    if (!Array.isArray(story?.s) || !story.s.length) return reply({ error: "빈 썰이 돌아왔습니다. 다시 눌러 주세요." }, 502);
    // 4단 × 문장 배열로 맞춥니다. 평평한 문장 목록이 오면 넷으로 나눕니다.
    let parts: string[][] = (story.s as unknown[]).map((x) =>
      (Array.isArray(x) ? x : [x]).map((l) => String(l).trim()).filter(Boolean));
    if (parts.length !== 4) {
      const flat = parts.flat();
      const n = Math.max(1, Math.ceil(flat.length / 4));
      parts = [0, 1, 2, 3].map((i) => flat.slice(i * n, i * n + n));
    }
    story.s = parts.map((p) => p.slice(0, 9));
    story.target = target;

    return reply(story);
  } catch (e) {
    console.error(e);
    return reply({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
