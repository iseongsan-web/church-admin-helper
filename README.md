# 교회 행정 도우미 (Church Admin Helper) — v1.32 이식판

인천성산교회 교회 행정 도우미 — **GitHub Pages 정적 화면 + 교회 Workspace(@i-seongsan.or.kr) Apps Script JSON API** 구성입니다.
화면과 기능은 기존 「교회 일정·주보 도우미 **v1.32**」를 그대로 옮겼고, 서버 호출 방식만 Apps Script HTML 서비스에서 **JSON API(관리자 토큰 인증)** 로 바꿨습니다.

- **화면(공개 저장소)**: https://iseongsan-web.github.io/church-admin-helper/
- **저장소**: https://github.com/iseongsan-web/church-admin-helper
- 화면은 공개 주소에 있지만 **데이터는 전혀 들어 있지 않습니다.** 웹앱 주소와 관리자 토큰으로 잠금을 풀어야만 교회 Google 계정 안의 스프레드시트·캘린더·드라이브에 접근합니다.
- 시트 ID, 캘린더 ID, 폴더 ID, API 주소, 비밀번호, 교인 실명 등 민감한 값은 **저장소 어디에도 하드코딩되어 있지 않습니다.**

---

## 1. 구성 파일

| 경로 | 하는 일 | 어디에 올리나 |
| --- | --- | --- |
| `index.html` · `app.js` · `styles.css` | 화면 앱(v1.32 화면 그대로 + 잠금 화면·접속 설정) | 이 GitHub 저장소(자동으로 GitHub Pages 배포) |
| `gas-backend/Code.gs` | Apps Script 백엔드(JSON API + 모든 업무 규칙) | 교회 Workspace 계정의 Apps Script 프로젝트 |
| `gas-backend/appsscript.json` | Apps Script 매니페스트(표준시간대·V8·웹앱 설정) | 같은 프로젝트의 `appsscript.json` |
| `tests/` | 모의 Google 환경에서 도는 자동 검증(배포에는 쓰지 않음) | — |
| `README.md` | 이 안내문 | — |

### 화면 기능 (v1.32와 같습니다)
- **한눈에 보기**: 기준 주일을 고르면 그 주일부터 **14일간 일정 전체**(개수 제한 없음)와 주보 준비 현황, 지난 자료 날짜·이름 검색
- **일정 입력**: 일정명·시작/종료(날짜·시간 따로)·분류·장소·내부 메모·주보 문구·몇 주 전 공지·주보 포함·임사자(역할/이름/비고) → Google 캘린더 자동 반영
- **자료 가져오기**
  - PDF·TXT 선택 또는 텍스트 직접 입력, **적용 연월** 선택, 미리보기에서 항목 선택 후 반영
  - 브라우저가 한컴 PDF의 **글자 위치(x·y)** 를 읽어 표의 열을 복원하고 서버가 그 좌표로 담당자를 배정합니다(외부 라이브러리 없이 동작하며 pdf.js는 보조 수단)
  - 파일명에 `설교표`·`설교담당표`가 들어가면 전용 규칙: 낮예배 사회→주일 2부 사회, 주일저녁 오른쪽 칸만 설교자, 새벽 첫 이름→주일~금 설교자(아래 날짜·문구는 비고), 금요기도회→금요일 설교자, 차량운행 수·금 열 괄호 날짜 기준
  - 다시 가져오면 그 역할만 갱신하고 **성경봉독·안내·헌금위원·일반 일정은 보존**
- **월간 캘린더**: 교회 일정(여러 날 일정 포함), 예배 임사자(주일 1·2부·주일저녁·주일~금 새벽·수요·금요·월삭), 안내/헌금위원 1·2부, **제단색**(그 해 표 우선 + 2026 보완값), **월삭새벽기도회**(매월 1일, 1일이 토요일이면 2일로 이동), **수·금 차량운행 별도 표시**, 이름을 눌러 바로 수정·이력·되돌리기, 연간 검색, 주보 문구 복사, 달력 출력
- **캘린더 공유**: 계정별 권한 부여·해제 (`예배캘린더연동` 시트로 주간 임사자 캘린더 일정 중복 방지)
- **기본 설정**: 교회 이름, 담임목사(기본 설교자), 캘린더 이름, 기본 공지 주점 / **접속·보안**(웹앱 주소·토큰·연결 테스트·잠금·캐시) / **백업·복원**(JSON) / **데이터 스프레드시트 연결**
- **일정관리 폴더**: 드라이브 「일정관리」 폴더의 TXT·CSV·JSON·MD·PDF·**HWPX**·Google 문서/시트를 읽어 일정·임사자로 반영(10분 트리거), 처리이력 표시

---

## 2. 교회 Workspace(@i-seongsan.or.kr) 계정에서 백엔드 만들기

> 아래는 **교회 Workspace 계정으로 로그인한 브라우저**에서 진행합니다.

1. https://script.google.com → **새 프로젝트** → 이름 `교회 행정 도우미 API`
2. 기본 `Code.gs`를 모두 지우고 이 저장소의 **`gas-backend/Code.gs` 전체**를 붙여넣습니다.
3. ⚙ 프로젝트 설정 → **`appsscript.json` 매니페스트 파일 표시**를 켜고, `appsscript.json`을 이 저장소의 내용으로 바꿉니다.
4. 저장(💾) 후 함수 목록에서 **`firstSetup`** → ▶ 실행 → 권한 승인
   - 실행 로그에 `spreadsheetUrl`, `calendarId`, `inboxFolderId`, **`adminToken`** 이 출력됩니다. **adminToken을 메모**해 두세요.
5. **배포 → 새 배포 → 웹 앱**
   - 실행 계정: `나`
   - 액세스 권한: **모든 사용자**
   - 배포 후 나오는 **웹 앱 주소(…/exec)** 를 복사합니다.
6. 화면(https://iseongsan-web.github.io/church-admin-helper/)을 열고 잠금 화면에 **웹앱 주소 + adminToken** 을 넣습니다.

> · 코드를 고친 뒤에는 **배포 관리 → 편집(연필) → 새 버전**으로 다시 배포해야 반영됩니다.
> · `…/dev` 주소가 아니라 `…/exec` 주소를 쓰세요.
> · 토큰 재발급: 편집기에서 `resetAdminToken()` 실행 → 화면 접속 정보에 새 토큰 입력.
> · 연결 정보 다시 보기: `showSetupInfo()`.

### 자동 처리 트리거(선택)
편집기에서 **`installInboxTrigger()`** 를 한 번 실행하면 `processScheduleInboxFolder`가 **10분마다** 돌아 「일정관리」 폴더를 처리합니다. 해제는 `removeInboxTriggers()`.

### 이미 쓰던 v1.32 자료 이어 쓰기
기존 v1.32 스프레드시트를 그대로 쓰려면 다음 중 하나를 합니다.

- 편집기에서 `attachExistingDatabase('https://docs.google.com/spreadsheets/d/…/edit')` 실행, 또는
- 화면 **기본 설정 → 접속 · 보안 → 데이터 스프레드시트 연결**에 주소를 넣고 **이 문서로 연결**

기존 문서는 고치지 않고 이어서 읽고 씁니다. 필요한 시트(`예배캘린더연동`, `처리이력`)가 없으면 자동으로 만들고, `수정이력` 시트의 열 구성이 예전 것이면 열 이름을 기준으로 새 구성에 맞춰 옮깁니다.

---

## 3. 데이터 구조(시트)

`교회 행정 도우미 DB` 스프레드시트의 시트들입니다. (v1.32와 같고, `처리이력`만 새로 더했습니다.)

| 시트 | 열 |
| --- | --- |
| `일정` | ID, 일정명, 시작, 종료, 종일, 분류, 장소, 설명, 주보문구, 공지시작주수, 주보포함, 임사자JSON, 캘린더이벤트ID, 등록일, 수정일, 시작시간표시, 종료시간표시, **상태**, **삭제일** |
| `주보담당자` | 주보발행주일, 담당자, 보조담당자, 메모, 수정일 |
| `주보담당자순번` | 순번, 담당자, 보조담당자, 메모, 시작주일, 사용, 수정일 |
| `캘린더공유` | 이메일, 권한, ACL규칙ID, 등록일 |
| `설정` | 항목, 값, 설명 |
| `수정이력` | 이력ID, 일정ID, 주일기준일, 표시일, 예배, 역할, 수정전, 수정후, 수정일, 변경이유, 수정전JSON, 수정후JSON |
| `예배캘린더연동` | 연동키, 주일기준일, 표시일, 요일구분, 캘린더이벤트ID, 내용해시, 수정일 |
| `연간반복알림` | 규칙ID, 알림명, 기준행사명, 기준방식, 월, 일, 주차, 요일, 부활절이동일수, 직접기준일, 사전알림값, 사전알림단위, 알림요일, 반복간격일, 알림시간, 사용, 메모, 등록일, 수정일 |
| `처리이력` | 처리일시, 파일명, 파일ID, 결과, 등록건수, 수정건수, 상세, 오류메시지, 파일처리 |

ScriptProperties 키: `CAH_DB_ID`, `CAH_CALENDAR_ID`, `CAH_INBOX_FOLDER_ID`, `CAH_ADMIN_TOKEN`
(예전 이름 `CHURCH_BULLETIN_DB_ID`·`CHURCH_BULLETIN_CALENDAR_ID` 도 읽습니다.)

---

## 4. API (참고)

웹앱은 JSON POST API입니다. 본문은 `{ "action": "...", "token": "...", "args": [ ... ] }` 이고 `ping`만 토큰이 필요 없습니다.

| action (= v1.32 서버 함수 이름) | 설명 |
| --- | --- |
| `getBootstrapData` | 화면 첫 로딩 자료(일정 전체·설정·주보 담당·연간 알림·공유·폴더·처리이력) |
| `getDashboardWindow` | 기준 주일부터 14일 일정 전체 |
| `saveEvent` / `deleteEvent` / `revertEventHistory` | 일정 저장·삭제 / 수정 이력 되돌리기 |
| `getMonthlyWorshipCalendar` | 그 달의 일정 + 예배 임사자 + 차량운행 + 제단색 + 이력 |
| `saveMonthlyAssignment` / `revertMonthlyAssignmentHistory` | 월간 캘린더 담당자 직접 수정 / 되돌리기 |
| `parsePdfUpload` / `parseTextUpload` | PDF(브라우저 위치구조 + 변환)·텍스트 분석 → 후보 |
| `saveImportedEvents` | 후보 반영(같은 날짜·역할은 갱신, 나머지 역할 보존) |
| `searchArchive` / `searchCalendarYear` | 지난 자료 검색 / 연간 행사·임사자·차량운행 검색 |
| `getBulletinPackage` | 주보 준비 자료 |
| `saveBulletinManager` / `deleteBulletinManager` / `saveManagerRoster` | 주보 담당자·순번 |
| `saveAnnualReminder` / `deleteAnnualReminder` / `syncAnnualReminders` | 절기·행사 사전 알림 |
| `saveSettings` | 기본 설정 |
| `shareCalendar` / `removeCalendarShare` | 캘린더 공유 |
| `exportAppBackup` / `restoreAppBackup` | 전체 JSON 백업 / 복원 |
| `inbox.process` / `inbox.upload` / `settings.setFolder` / `settings.setDatabase` / `settings.serverInfo` | 폴더 처리·파일 업로드·폴더/DB 연결·서버 정보 |

---

## 5. 보안 메모

- 공개 저장소에는 **어떤 비밀 값도 없습니다.** 저장소를 내려받아도 시트·캘린더·폴더에 접근할 수 없습니다.
- 웹앱 주소·토큰·캐시는 브라우저의 `localStorage`(유지 끄면 `sessionStorage`)에만 저장됩니다.
- 웹앱은 매 요청마다 서버에서 토큰을 검사하고, 연속 실패가 많으면 잠시 막습니다.
- 화면은 서버에서 받은 값을 모두 HTML 이스케이프하여 표시합니다.
- 토큰이 유출되었다고 생각되면 `resetAdminToken()` 실행 후 화면 접속 정보에 새 토큰을 입력하세요.

---

## 6. 자동 검증

```bash
python3 tests/run_tests.py            # 전체
python3 tests/run_tests.py scenario1  # 하나만
```

`tests/gas_mock.js`가 스프레드시트·캘린더·드라이브·문서 서비스를 메모리에서 흉내 내고, 실제 `gas-backend/Code.gs`와 `app.js`를 그대로 실행해 13개 시나리오(월간 표 재가져오기 보존, 월삭 토요일 이동, 차량운행 분리·수정·되돌리기, 캘린더 중복 방지, 이력·되돌리기, 백업·복원, 다일 일정 표시, HWPX 파싱, API 토큰, 기존 DB 이어받기, 브라우저 PDF 좌표 경로, 화면 렌더 스모크, v1.0.0 자료 이어받기)를 확인합니다. 결과는 `tests/report.json`에 남습니다.

---

## 7. 자주 겪는 문제

| 증상 | 확인할 것 |
| --- | --- |
| "서버 응답을 해석하지 못했습니다" | 웹앱 주소가 `…/exec`인지, 배포 액세스가 **모든 사용자**인지, 코드 수정 후 **새 버전**으로 배포했는지 |
| "관리자 토큰이 올바르지 않습니다" | `showSetupInfo()`로 토큰 확인 후 화면 접속 정보에 입력 |
| "저장된 스프레드시트를 열 수 없습니다" | 다른 계정으로 배포했거나 문서가 지워졌습니다. `CAH_DB_ID` 값을 확인하거나 `attachExistingDatabase(주소)`로 다시 연결 |
| 일정·월간 달력이 비어 보임 | ① 기본 설정 → 접속·보안에서 **데이터 스프레드시트 연결**이 기존 문서인지 확인 ② 상단 ⟳ 동기화/캐시 비우기 |
| PDF 분석이 잘 안 됨 | 파일명에 `설교표`·`설교담당표`가 있어야 전용 규칙이 적용됩니다. 한컴에서 «다른 이름으로 저장 → PDF»로 저장한 글자 PDF를 쓰세요(스캔 이미지 PDF는 글자가 없습니다) |
| 캘린더에 안 보임 | 같은 계정의 「교회 행정 도우미 캘린더」가 캘린더 목록에서 표시(체크)되어 있는지 |
| 파일이 계속 실패로 남음 | 실패한 파일은 지워지지 않습니다(보존). 형식을 고쳐 다시 넣거나 처리이력을 확인하세요 |

---

## 8. 동작 환경

- 최신 Chrome/Edge/Safari/Android·iOS 브라우저
- Apps Script 런타임 V8, 표준시간대 `Asia/Seoul`
- **고급 Google 서비스 `Calendar`(v3)·`Drive`(v3)가 켜져 있어야 합니다.** 편집기 왼쪽 **서비스 +** 에서 추가하며, 이 설정은 `gas-backend/appsscript.json`(`dependencies.enabledAdvancedServices`)에 들어 있습니다. 캘린더 REST 호출과 PDF→Google 문서 변환에 필요합니다.
