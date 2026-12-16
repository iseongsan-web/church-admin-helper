/**
 * 교회 행정 도우미 — Google Apps Script 백엔드 (V8 / Asia/Seoul)
 * ------------------------------------------------------------------
 * · 이 파일은 교회 Google Workspace(@i-seongsan.or.kr) 계정의 Apps Script에 붙여넣어
 *   "웹앱"으로 배포한 뒤, GitHub Pages의 교회 행정 도우미 화면에서 연결해 씁니다.
 * · 저장소(공개)에는 시트 ID·캘린더 ID·폴더 ID·토큰 같은 값이 하나도 들어 있지 않습니다.
 *   모든 ID와 토큰은 이 스크립트의 ScriptProperties(또는 설정 시트)에만 저장됩니다.
 * · 처음 한 번 편집기에서 `firstSetup()`을 실행하면
 *     - 스프레드시트 「교회 행정 도우미 DB」 (없으면 생성 / 있으면 연결)
 *     - 캘린더 「교회 행정 도우미 캘린더」 (없으면 생성 / 있으면 연결)
 *     - 드라이브 폴더 「일정관리」 (없으면 생성)
 *     - 관리자 토큰(무작위)
 *   를 만들고, 실행 로그에 연결 정보를 출력합니다.
 *
 * 공개 함수
 *   firstSetup()              최초 셋업 / 기존 ID 연결
 *   showSetupInfo()           현재 연결 정보와 토큰을 실행 로그에 다시 출력
 *   resetAdminToken()         관리자 토큰 재발급 (기존 토큰 무효)
 *   installInboxTrigger()     일정관리 폴더 자동 처리 트리거 (10분마다)
 *   removeInboxTriggers()     트리거 제거
 *   processScheduleInboxFolder()  일정관리 폴더의 새 파일을 일정으로 반영
 *   doGet(e) / doPost(e)      웹앱 JSON API (토큰 검증)
 */

const CFG = Object.freeze({
  APP_NAME: '교회 행정 도우미 API',
  VERSION: '1.0.0',
  TZ: 'Asia/Seoul',
  PROP: {
    DB: 'CAH_DB_ID',
    CAL: 'CAH_CALENDAR_ID',
    INBOX: 'CAH_INBOX_FOLDER_ID',
    TOKEN: 'CAH_ADMIN_TOKEN'
  },
  SHEETS: {
    EVENTS: '일정',
    MANAGERS: '주보담당자',
    ROSTER: '주보담당자순번',
    SHARES: '캘린더공유',
    SETTINGS: '설정',
    HISTORY: '수정이력',
    ANNUAL_REMINDERS: '연간반복알림',
    INBOX_LOG: '처리이력'
  },
  HEADERS: {
    EVENTS: ['ID', '일정명', '시작', '종료', '종일', '분류', '장소', '설명', '주보문구', '공지시작주수', '주보포함', '임사자JSON', '캘린더이벤트ID', '등록일', '수정일', '시작시간표시', '종료시간표시', '상태', '삭제일'],
    MANAGERS: ['주보발행주일', '담당자', '보조담당자', '메모', '수정일'],
    ROSTER: ['순번', '담당자', '보조담당자', '메모', '시작주일', '사용', '수정일'],
    SHARES: ['이메일', '권한', 'ACL규칙ID', '등록일'],
    SETTINGS: ['항목', '값', '설명'],
    HISTORY: ['이력ID', '일정ID', '작업', '수정전', '수정후', '수정일', '변경이유', '수정전JSON', '수정후JSON'],
    ANNUAL_REMINDERS: ['규칙ID', '알림명', '기준행사명', '기준방식', '월', '일', '주차', '요일', '부활절이동일수', '직접기준일', '사전알림값', '사전알림단위', '알림요일', '반복간격일', '알림시간', '사용', '메모', '등록일', '수정일'],
    INBOX_LOG: ['처리일시', '파일명', '파일ID', '결과', '등록건수', '수정건수', '상세', '오류메시지', '파일처리']
  },
  CATEGORIES: ['예배', '회의', '교육', '봉사', '교회행사', '연간알림', '기타'],
  ROLE_KEYS: ['설교자', '기도', '찬양', '봉헌', '안내', '특송', '기타'],
  MAX_UPLOAD_BYTES: 4 * 1024 * 1024,
  AUTH_FAIL_WINDOW_SEC: 600,
  AUTH_FAIL_LIMIT: 60
});

/* ============================================================
 * 1. 최초 셋업 / 운영 도구
 * ============================================================ */

/**
 * 처음 한 번 실행하세요. 기존 DB/캘린더/폴더 ID를 ScriptProperties에 직접 넣어 두었다면
 * 그 값을 그대로 연결합니다.
 */
function firstSetup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    const ss = ensureSpreadsheet_();
    Object.keys(CFG.SHEETS).forEach(function (key) {
      ensureSheet_(ss, CFG.SHEETS[key], CFG.HEADERS[key]);
    });
    const calId = ensureCalendar_();
    const inboxId = ensureInboxFolder_();
    setSetting_(ss, '일정관리폴더ID', inboxId, '일정관리 폴더 ID');
    setSetting_(ss, '캘린더ID', calId, '연동 캘린더 ID');

    let token = props.getProperty(CFG.PROP.TOKEN);
    if (!token) {
      token = generateToken_();
      props.setProperty(CFG.PROP.TOKEN, token);
    }
    const summary = setupSummary_();
    console.log('===== firstSetup 완료 — 아래 값을 GitHub Pages 화면의 잠금 화면/설정에 입력하세요 =====');
    console.log(JSON.stringify(summary, null, 2));
    return summary;
  } finally {
    lock.releaseLock();
  }
}

/** 현재 연결 정보와 관리자 토큰을 실행 로그에 출력합니다. */
function showSetupInfo() {
  const summary = setupSummary_();
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

/** 관리자 토큰을 새로 발급합니다. 기존 토큰은 즉시 무효가 됩니다. */
function resetAdminToken() {
  const token = generateToken_();
  PropertiesService.getScriptProperties().setProperty(CFG.PROP.TOKEN, token);
  const summary = setupSummary_();
  console.log('새 관리자 토큰이 발급되었습니다. 화면 설정에 새 토큰을 입력하세요.');
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

/** 일정관리 폴더를 10분마다(또는 지정한 분마다) 자동 처리하는 트리거를 등록합니다. */
function installInboxTrigger(minutes) {
  const allowed = [1, 5, 10, 15, 30];
  const m = allowed.indexOf(Number(minutes)) >= 0 ? Number(minutes) : 10;
  removeInboxTriggers();
  ScriptApp.newTrigger('processScheduleInboxFolder').timeBased().everyMinutes(m).create();
  console.log(m + '분마다 processScheduleInboxFolder를 실행하는 트리거를 등록했습니다.');
  return { ok: true, minutes: m };
}

/** 등록된 일정관리 자동 처리 트리거를 모두 제거합니다. */
function removeInboxTriggers() {
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'processScheduleInboxFolder') {
      ScriptApp.deleteTrigger(t);
      removed++;
    }
  });
  console.log('제거한 트리거 수: ' + removed);
  return { ok: true, removed: removed };
}

/* ============================================================
 * 2. 웹앱 API 진입점 (doGet / doPost)
 * ============================================================ */

function doGet(e) {
  const p = (e && e.parameter) || {};
  const req = { action: p.action || 'ping' };
  if (p.token) req.token = p.token;
  if (p.payload) {
    try { Object.assign(req, JSON.parse(p.payload)); } catch (err) { /* ignore */ }
  }
  return handleRequest_(req);
}

function doPost(e) {
  let req = {};
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    req = JSON.parse(raw);
  } catch (err) {
    return json_({ ok: false, code: 'BAD_REQUEST', error: '요청 본문이 올바른 JSON이 아닙니다.' });
  }
  return handleRequest_(req);
}

function handleRequest_(req) {
  const action = String((req && req.action) || '');
  if (action === 'ping') {
    const props = PropertiesService.getScriptProperties();
    return json_({
      ok: true,
      data: {
        app: CFG.APP_NAME,
        version: CFG.VERSION,
        time: nowIso_(),
        timezone: CFG.TZ,
        setupDone: !!props.getProperty(CFG.PROP.DB)
      }
    });
  }
  if (isAuthThrottled_()) {
    return json_({ ok: false, code: 'AUTH_LIMIT', error: '토큰 입력 실패가 너무 많습니다. 잠시 후 다시 시도하세요.' });
  }
  if (!verifyToken_(req && req.token)) {
    noteAuthFailure_();
    return json_({ ok: false, code: 'AUTH', error: '관리자 토큰이 올바르지 않습니다.' });
  }
  try {
    switch (action) {
      case 'bootstrap': return json_({ ok: true, data: getBootstrap_() });

      case 'event.save': return json_({ ok: true, data: apiSaveEvent_(req.event) });
      case 'event.delete': return json_({ ok: true, data: apiDeleteEvent_(req.id, req.reason) });
      case 'event.restore': return json_({ ok: true, data: apiRestoreEvent_(req.id) });

      case 'manager.save': return json_({ ok: true, data: apiSaveManager_(req.manager) });
      case 'manager.delete': return json_({ ok: true, data: apiDeleteManager_(req.sunday) });

      case 'roster.save': return json_({ ok: true, data: apiSaveRoster_(req.roster) });
      case 'roster.delete': return json_({ ok: true, data: apiDeleteRoster_(req.seq) });

      case 'reminder.save': return json_({ ok: true, data: apiSaveReminder_(req.reminder) });
      case 'reminder.delete': return json_({ ok: true, data: apiDeleteReminder_(req.id) });
      case 'reminder.sync': return json_({ ok: true, data: apiSyncReminders_(req.year) });

      case 'share.add': return json_({ ok: true, data: apiShareAdd_(req.email, req.role) });
      case 'share.remove': return json_({ ok: true, data: apiShareRemove_(req.email) });

      case 'inbox.process': return json_({ ok: true, data: apiInboxProcess_() });
      case 'inbox.upload': return json_({ ok: true, data: apiInboxUpload_(req) });

      case 'settings.setFolder': return json_({ ok: true, data: apiSetInboxFolder_(req.folderId) });

      case 'backup.restore': return json_({ ok: true, data: apiRestoreBackup_(req.data, req.mode) });

      default:
        return json_({ ok: false, code: 'UNKNOWN_ACTION', error: '알 수 없는 요청입니다: ' + action });
    }
  } catch (err) {
    const code = (err && err.code) || 'ERROR';
    const message = (err && err.message) || String(err);
    console.log('API 오류 [' + action + '] ' + code + ': ' + ((err && err.stack) || message));
    return json_({ ok: false, code: code, error: message });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================
 * 3. 토큰 검증 / 요청 제한
 * ============================================================ */

function verifyToken_(token) {
  const stored = PropertiesService.getScriptProperties().getProperty(CFG.PROP.TOKEN);
  if (!stored || typeof token !== 'string' || !token) return false;
  const a = String(token);
  const b = String(stored);
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    diff |= (a.charCodeAt(i % a.length) || 0) ^ (b.charCodeAt(i % b.length) || 0);
  }
  return diff === 0;
}

function noteAuthFailure_() {
  try {
    const cache = CacheService.getScriptCache();
    const k = 'cah_auth_fail';
    const cur = Number(cache.get(k) || '0') + 1;
    cache.put(k, String(cur), CFG.AUTH_FAIL_WINDOW_SEC);
  } catch (err) { /* ignore */ }
}

function isAuthThrottled_() {
  try {
    const v = Number(CacheService.getScriptCache().get('cah_auth_fail') || '0');
    return v > CFG.AUTH_FAIL_LIMIT;
  } catch (err) { return false; }
}

/* ============================================================
 * 4. 컨텍스트 / 셋업 도우미
 * ============================================================ */

function props_() { return PropertiesService.getScriptProperties(); }

function ensureSpreadsheet_() {
  const props = props_();
  let ss = null;
  const id = props.getProperty(CFG.PROP.DB);
  if (id) {
    try { ss = SpreadsheetApp.openById(id); } catch (err) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('교회 행정 도우미 DB');
    props.setProperty(CFG.PROP.DB, ss.getId());
  }
  return ss;
}

function ensureCalendar_() {
  const props = props_();
  let calId = props.getProperty(CFG.PROP.CAL);
  let cal = null;
  if (calId) {
    try { cal = CalendarApp.getCalendarById(calId); } catch (err) { cal = null; }
  }
  if (!cal) {
    cal = CalendarApp.createCalendar('교회 행정 도우미 캘린더', {
      timeZone: CFG.TZ,
      description: '교회 행정 도우미가 관리하는 일정 캘린더'
    });
    calId = cal.getId();
    props.setProperty(CFG.PROP.CAL, calId);
  }
  return calId;
}

function ensureInboxFolder_() {
  const props = props_();
  let id = props.getProperty(CFG.PROP.INBOX);
  let folder = null;
  if (id) {
    try { folder = DriveApp.getFolderById(id); } catch (err) { folder = null; }
  }
  if (!folder) {
    const it = DriveApp.getFoldersByName('일정관리');
    folder = it.hasNext() ? it.next() : DriveApp.createFolder('일정관리');
    id = folder.getId();
    props.setProperty(CFG.PROP.INBOX, id);
  }
  return id;
}

function generateToken_() {
  // 읽기 쉬운 4글자 묶음 4개 (혼동되기 쉬운 0/O/1/l/I 제외)
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  for (let g = 0; g < 4; g++) {
    if (g) out += '-';
    for (let i = 0; i < 4; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

function setupSummary_() {
  const props = props_();
  const dbId = props.getProperty(CFG.PROP.DB);
  let url = '';
  if (dbId) {
    try { url = SpreadsheetApp.openById(dbId).getUrl(); } catch (err) { url = ''; }
  }
  return {
    spreadsheetUrl: url,
    calendarId: props.getProperty(CFG.PROP.CAL) || '',
    inboxFolderId: props.getProperty(CFG.PROP.INBOX) || '',
    adminToken: props.getProperty(CFG.PROP.TOKEN) || '',
    note: 'adminToken은 웹앱 화면의 잠금 화면에 입력하는 관리자 비밀번호입니다. 이 로그를 다른 사람과 공유하지 마세요.'
  };
}

function getDB_() {
  const id = props_().getProperty(CFG.PROP.DB);
  if (!id) {
    const e = new Error('아직 초기 설정이 끝나지 않았습니다. Apps Script 편집기에서 firstSetup()을 먼저 실행하세요.');
    e.code = 'SETUP_REQUIRED';
    throw e;
  }
  let ss;
  try { ss = SpreadsheetApp.openById(id); } catch (err) {
    const e = new Error('저장된 스프레드시트를 열 수 없습니다. firstSetup()을 다시 실행하세요.');
    e.code = 'SETUP_REQUIRED';
    throw e;
  }
  Object.keys(CFG.SHEETS).forEach(function (key) {
    ensureSheet_(ss, CFG.SHEETS[key], CFG.HEADERS[key]);
  });
  return ss;
}

function getCalendar_() {
  const id = props_().getProperty(CFG.PROP.CAL);
  if (!id) return null;
  try { return CalendarApp.getCalendarById(id); } catch (err) { return null; }
}

function getInboxFolder_() {
  const id = props_().getProperty(CFG.PROP.INBOX);
  if (!id) return null;
  try { return DriveApp.getFolderById(id); } catch (err) { return null; }
}

function ensureSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  let fresh = false;
  if (!sh) { sh = ss.insertSheet(name); fresh = true; }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    fresh = true;
  } else {
    // 머리글이 비어 있으면 채워 넣는다
    const cur = sh.getRange(1, 1, 1, Math.max(headers.length, sh.getLastColumn())).getValues()[0];
    if (!cur[0]) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
      sh.setFrozenRows(1);
      fresh = true;
    }
  }
  if (fresh) {
    // 날짜/시간 성격의 열은 텍스트 서식으로 두어 시트가 임의로 날짜 일련번호로 바꾸지 않게 한다
    sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), headers.length).setNumberFormat('@');
  }
  return sh;
}

function nowIso_() {
  return Utilities.formatDate(new Date(), CFG.TZ, "yyyy-MM-dd'T'HH:mm:ss");
}

function newId_(prefix) {
  return prefix + '-' + Utilities.formatDate(new Date(), CFG.TZ, 'yyyyMMdd-HHmmss') + '-' +
    Math.random().toString(36).slice(2, 6).toUpperCase();
}

/* ============================================================
 * 5. 시트 읽기/쓰기 공통
 * ============================================================ */

function sheetObjects_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh) return [];
  const last = sh.getLastRow();
  if (last < 2) return [];
  const width = CFG.HEADERS[headerKeyFor_(name)].length;
  const values = sh.getRange(2, 1, last - 1, width).getValues();
  const out = [];
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    if (row.every(function (c) { return c === '' || c == null; })) continue;
    out.push({ rowIndex: i + 2, values: row.map(function (c) { return c == null ? '' : (c instanceof Date ? Utilities.formatDate(c, CFG.TZ, 'yyyy-MM-dd') : String(c)); }) });
  }
  return out;
}

function headerKeyFor_(sheetName) {
  const keys = Object.keys(CFG.SHEETS);
  for (let i = 0; i < keys.length; i++) if (CFG.SHEETS[keys[i]] === sheetName) return keys[i];
  throw new Error('알 수 없는 시트: ' + sheetName);
}

function writeRow_(ss, name, rowIndex, values) {
  const sh = ss.getSheetByName(name);
  sh.getRange(rowIndex, 1, 1, values.length).setNumberFormat('@');
  sh.getRange(rowIndex, 1, 1, values.length).setValues([values]);
}

function appendRow_(ss, name, values) {
  const sh = ss.getSheetByName(name);
  const row = sh.getLastRow() + 1;
  sh.getRange(row, 1, 1, values.length).setNumberFormat('@');
  sh.getRange(row, 1, 1, values.length).setValues([values]);
  return row;
}

/* ---------- 일정 ---------- */

function rowToEvent_(v) {
  const roles = parseRoles_(v[11]);
  return {
    id: str_(v[0]), title: str_(v[1]), start: str_(v[2]), end: str_(v[3]), allDay: str_(v[4]) === 'Y',
    category: str_(v[5]), location: str_(v[6]), description: str_(v[7]), bulletinText: str_(v[8]),
    bulletinStartWeek: str_(v[9]), bulletinInclude: str_(v[10]) === 'Y', roles: roles,
    calendarEventId: str_(v[12]), createdAt: str_(v[13]), updatedAt: str_(v[14]),
    startDisplay: str_(v[15]), endDisplay: str_(v[16]), status: str_(v[17]) || '활성', deletedAt: str_(v[18])
  };
}

function eventToRow_(e) {
  return [
    e.id, e.title, e.start, e.end, e.allDay ? 'Y' : 'N', e.category, e.location, e.description,
    e.bulletinText, e.bulletinStartWeek == null ? '' : String(e.bulletinStartWeek),
    e.bulletinInclude ? 'Y' : 'N', JSON.stringify(e.roles || {}), e.calendarEventId,
    e.createdAt, e.updatedAt, e.startDisplay, e.endDisplay, e.status, e.deletedAt
  ];
}

function readEvents_(ss) {
  return sheetObjects_(ss, CFG.SHEETS.EVENTS).map(function (o) { const e = rowToEvent_(o.values); e._row = o.rowIndex; return e; });
}

function publicEvent_(e) {
  const out = {};
  Object.keys(e).forEach(function (k) { if (k.charAt(0) !== '_') out[k] = e[k]; });
  return out;
}

function str_(v) { return v == null ? '' : String(v); }

function parseRoles_(raw) {
  if (!raw) return {};
  try {
    const obj = JSON.parse(String(raw));
    const out = {};
    if (obj && typeof obj === 'object') {
      Object.keys(obj).forEach(function (k) {
        const val = str_(obj[k]).trim();
        if (k && val) out[String(k).trim()] = val;
      });
    }
    return out;
  } catch (err) { return {}; }
}

/* ---------- 주보담당자 ---------- */

function rowToManager_(v) {
  return { sunday: str_(v[0]), primary: str_(v[1]), assistant: str_(v[2]), memo: str_(v[3]), updatedAt: str_(v[4]) };
}
function managerToRow_(m) { return [m.sunday, m.primary, m.assistant, m.memo, m.updatedAt]; }

function rowToRoster_(v) {
  return {
    seq: Number(v[0]) || 0, primary: str_(v[1]), assistant: str_(v[2]), memo: str_(v[3]),
    startSunday: str_(v[4]), active: str_(v[5]) !== 'N', updatedAt: str_(v[6])
  };
}
function rosterToRow_(r) { return [r.seq, r.primary, r.assistant, r.memo, r.startSunday, r.active ? 'Y' : 'N', r.updatedAt]; }

/* ---------- 연간 반복 알림 ---------- */

function rowToReminder_(v) {
  return {
    id: str_(v[0]), name: str_(v[1]), baseEventName: str_(v[2]), baseType: str_(v[3]),
    month: numOrEmpty_(v[4]), day: numOrEmpty_(v[5]), week: numOrEmpty_(v[6]), weekday: numOrEmpty_(v[7]),
    easterOffset: numOrEmpty_(v[8]), fixedDate: str_(v[9]), advanceValue: numOrEmpty_(v[10]),
    advanceUnit: str_(v[11]) || '일', notifyWeekday: str_(v[12]), intervalDays: numOrEmpty_(v[13]),
    notifyTime: str_(v[14]) || '09:00', active: str_(v[15]) !== 'N', memo: str_(v[16]),
    createdAt: str_(v[17]), updatedAt: str_(v[18])
  };
}
function reminderToRow_(r) {
  return [
    r.id, r.name, r.baseEventName, r.baseType, r.month, r.day, r.week, r.weekday, r.easterOffset,
    r.fixedDate, r.advanceValue, r.advanceUnit, r.notifyWeekday, r.intervalDays, r.notifyTime,
    r.active ? 'Y' : 'N', r.memo, r.createdAt, r.updatedAt
  ];
}
function numOrEmpty_(v) { return v === '' || v == null || isNaN(Number(v)) ? '' : Number(v); }

/* ---------- 공유 / 처리이력 ---------- */

function rowToShare_(v) { return { email: str_(v[0]), role: str_(v[1]) || '보기', aclId: str_(v[2]), createdAt: str_(v[3]) }; }
function rowToInboxLog_(v) {
  return { time: str_(v[0]), fileName: str_(v[1]), fileId: str_(v[2]), result: str_(v[3]), created: Number(v[4]) || 0, updated: Number(v[5]) || 0, detail: str_(v[6]), error: str_(v[7]), fileAction: str_(v[8]) };
}

/* ---------- 설정 ---------- */

function settingsMap_(ss) {
  const out = {};
  sheetObjects_(ss, CFG.SHEETS.SETTINGS).forEach(function (o) { out[str_(o.values[0])] = str_(o.values[1]); });
  return out;
}

function setSetting_(ss, key, value, desc) {
  const rows = sheetObjects_(ss, CFG.SHEETS.SETTINGS);
  for (let i = 0; i < rows.length; i++) {
    if (str_(rows[i].values[0]) === key) {
      writeRow_(ss, CFG.SHEETS.SETTINGS, rows[i].rowIndex, [key, value, desc || str_(rows[i].values[2])]);
      return;
    }
  }
  appendRow_(ss, CFG.SHEETS.SETTINGS, [key, value, desc || '']);
}

/* ---------- 수정이력 ---------- */

function appendHistory_(ss, item) {
  const now = nowIso_();
  appendRow_(ss, CFG.SHEETS.HISTORY, [
    newId_('H'), item.eventId || '', item.action || '', item.before || '', item.after || '', now,
    item.reason || '', item.beforeJson || '', item.afterJson || ''
  ]);
}

function recentHistory_(ss, limit) {
  const rows = sheetObjects_(ss, CFG.SHEETS.HISTORY);
  return rows.slice(-limit).reverse().map(function (o) {
    const v = o.values;
    return { id: str_(v[0]), eventId: str_(v[1]), action: str_(v[2]), before: str_(v[3]), after: str_(v[4]), time: str_(v[5]), reason: str_(v[6]) };
  });
}

function logInbox_(ss, time, fileName, fileId, result, created, updated, detail, error, fileAction) {
  appendRow_(ss, CFG.SHEETS.INBOX_LOG, [time, fileName, fileId, result, created, updated, detail, error, fileAction]);
}

function recentInboxLog_(ss, limit) {
  const rows = sheetObjects_(ss, CFG.SHEETS.INBOX_LOG);
  return rows.slice(-limit).reverse().map(function (o) { return rowToInboxLog_(o.values); });
}

/* ============================================================
 * 6. 날짜/시간 도우미
 * ============================================================ */

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

function dateKeyFromParts_(y, m, d) { return y + '-' + pad2_(m) + '-' + pad2_(d); }

function isValidYmd_(y, m, d) {
  if (!(y >= 1990 && y <= 2200) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function parseDateKey_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (!isValidYmd_(y, mo, d)) return null;
  return { y: y, m: mo, d: d };
}

function addDaysToKey_(key, days) {
  const p = parseDateKey_(key);
  if (!p) return key;
  const dt = new Date(p.y, p.m - 1, p.d + days);
  return dateKeyFromParts_(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

function parseLocalDate_(key, hhmm) {
  const p = parseDateKey_(key);
  if (!p) return null;
  let h = 0, mi = 0;
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (t) { h = Number(t[1]); mi = Number(t[2]); }
  return new Date(p.y, p.m - 1, p.d, h, mi, 0);
}

function normalizeTime_(s) {
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!t) return '';
  const h = Number(t[1]), mi = Number(t[2]);
  if (h > 23 || mi > 59) return '';
  return pad2_(h) + ':' + pad2_(mi);
}

/**
 * 다양한 날짜 표기를 { date:'YYYY-MM-DD', time:'HH:mm'|'' } 로 바꾼다.
 * 지원: 2026-12-25, 2026.12.25, 2026/12/25, 2026-12-25 10:30, 2026-12-25T10:30,
 *       12-25 / 12.25 / 12/25 (올해, 이미 지났으면 내년), 12월 25일
 */
function parseAnyDateTime_(input) {
  if (input instanceof Date) {
    return { date: dateKeyFromParts_(input.getFullYear(), input.getMonth() + 1, input.getDate()), time: '' };
  }
  let s = String(input == null ? '' : input).trim();
  if (!s) return null;
  s = s.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();

  let m = /^(\d{4})\s*[.\-\/]\s*(\d{1,2})\s*[.\-\/]\s*(\d{1,2})(?:[T\s]+(\d{1,2})(?::|시\s*)(\d{1,2})?분?)?/.exec(s);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (!isValidYmd_(y, mo, d)) return null;
    let time = '';
    if (m[4] != null) time = normalizeTime_(m[4] + ':' + (m[5] || '00'));
    return { date: dateKeyFromParts_(y, mo, d), time: time };
  }
  m = /^(\d{1,2})\s*월\s*(\d{1,2})\s*일(?:\s*(\d{1,2}):(\d{2}))?/.exec(s);
  if (m) {
    const mo = Number(m[1]), d = Number(m[2]);
    if (!isValidYmd_(2026, mo, d)) return null;
    return { date: '2026-' + pad2_(mo) + '-' + pad2_(d), time: m[3] ? normalizeTime_(m[3] + ':' + m[4]) : '' };
  }
  m = /^(\d{1,2})\s*[.\-\/]\s*(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(s);
  if (m) {
    const mo = Number(m[1]), d = Number(m[2]);
    const now = new Date();
    let y = now.getFullYear();
    if (!isValidYmd_(y, mo, d)) return null;
    const cand = new Date(y, mo - 1, d);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (cand.getTime() < today.getTime() - 31 * 86400000) y = y + 1; // 1달 넘게 지난 날짜는 내년으로
    return { date: dateKeyFromParts_(y, mo, d), time: m[3] ? normalizeTime_(m[3] + ':' + m[4]) : '' };
  }
  return null;
}

/** timed 문자열 'YYYY-MM-DDTHH:mm' → Date (스크립트 표준시간대) */
function parseLocalDateTime_(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(iso || ''));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0);
}

function minToHm_(mins) { return pad2_(Math.floor(mins / 60) % 24) + ':' + pad2_(mins % 60); }

/* ============================================================
 * 7. 일정 저장/삭제/복원 + 캘린더 연동
 * ============================================================ */

function normalizeEventInput_(inp, forUpdate, existing) {
  inp = inp || {};
  const title = str_(inp.title).trim();
  if (!title) throw userError_('일정명을 입력하세요.');

  let startRaw = inp.start;
  let endRaw = inp.end;
  const allDay = inp.allDay === true || inp.allDay === 'Y' || inp.allDay === 'true' || inp.allDay === 1;

  // 시작/종료를 'YYYY-MM-DD' 또는 'YYYY-MM-DDTHH:mm' 로 정규화
  function norm(val, fallbackTime) {
    if (!val) return null;
    const s = String(val).trim();
    let mm = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(s);
    if (mm) {
      const pk = parseDateKey_(mm[1]); const tm = normalizeTime_(mm[2]);
      if (!pk || !tm) return null;
      return { date: mm[1], time: tm };
    }
    mm = /^(\d{4}-\d{2}-\d{2})$/.exec(s);
    if (mm) {
      const pk = parseDateKey_(mm[1]);
      if (!pk) return null;
      return { date: mm[1], time: fallbackTime || '' };
    }
    const any = parseAnyDateTime_(s);
    if (!any) return null;
    return { date: any.date, time: any.time || fallbackTime || '' };
  }

  const s = norm(startRaw, '');
  if (!s) throw userError_('시작 날짜를 올바르게 입력하세요. (예: 2026-12-25 또는 2026-12-25T10:30)');
  let e = norm(endRaw, '');

  if (allDay) {
    const endDate = e ? e.date : s.date;
    if (endDate < s.date) throw userError_('종료 날짜가 시작 날짜보다 빠릅니다.');
    return {
      id: existing ? existing.id : (str_(inp.id) || newId_('EV')),
      title: title, start: s.date, end: endDate, allDay: true,
      startDisplay: '', endDisplay: ''
    };
  }

  // 시간 일정
  let startTime = s.time || '09:00';
  if (!s.time && !e) startTime = '09:00';
  const startIso = s.date + 'T' + startTime;
  let endDate = e ? e.date : s.date;
  let endTime = e ? (e.time || startTime) : '';
  if (!endTime) {
    // 종료 시각이 없으면 1시간 뒤
    const sdt = parseLocalDateTime_(startIso);
    const edt = new Date(sdt.getTime() + 60 * 60000);
    endDate = dateKeyFromParts_(edt.getFullYear(), edt.getMonth() + 1, edt.getDate());
    endTime = pad2_(edt.getHours()) + ':' + pad2_(edt.getMinutes());
  }
  let endIso = endDate + 'T' + endTime;
  if (endIso < startIso) {
    // 종료 시간이 시작보다 이르면 다음 날로
    endDate = addDaysToKey_(s.date, 1);
    endIso = endDate + 'T' + endTime;
  }
  if (endIso === startIso) {
    const sdt = parseLocalDateTime_(startIso);
    const edt = new Date(sdt.getTime() + 60 * 60000);
    endDate = dateKeyFromParts_(edt.getFullYear(), edt.getMonth() + 1, edt.getDate());
    endTime = pad2_(edt.getHours()) + ':' + pad2_(edt.getMinutes());
    endIso = endDate + 'T' + endTime;
  }
  return {
    id: existing ? existing.id : (str_(inp.id) || newId_('EV')),
    title: title, start: startIso, end: endIso, allDay: false,
    startDisplay: startTime, endDisplay: endTime
  };
}

function userError_(msg, code) {
  const e = new Error(msg);
  e.code = code || 'BAD_INPUT';
  return e;
}

function syncEventToCalendar_(cal, ev) {
  if (!cal) return { calendarEventId: '', warning: '연동 캘린더를 찾을 수 없어 캘린더에는 등록하지 못했습니다.' };
  if (ev.calendarEventId) {
    try {
      const old = cal.getEventById(ev.calendarEventId);
      if (old) old.deleteEvent();
    } catch (err) { /* 이미 지워졌을 수 있음 */ }
    ev.calendarEventId = '';
  }
  try {
    const descParts = [];
    if (ev.description) descParts.push(ev.description);
    if (ev.bulletinText) descParts.push('[주보문구] ' + ev.bulletinText);
    if (ev.roles && Object.keys(ev.roles).length) {
      descParts.push('[임사자] ' + Object.keys(ev.roles).map(function (k) { return k + ': ' + ev.roles[k]; }).join(', '));
    }
    const opts = { description: descParts.join('\n\n') };
    if (ev.location) opts.location = ev.location;
    let created;
    if (ev.allDay) {
      const s = parseLocalDate_(ev.start);
      const e = parseLocalDate_(ev.end || ev.start);
      const endExclusive = new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1);
      created = cal.createAllDayEvent(ev.title, s, endExclusive, opts);
    } else {
      const s = parseLocalDateTime_(ev.start);
      const e = parseLocalDateTime_(ev.end);
      if (!s || !e) throw new Error('날짜 형식 오류');
      created = cal.createEvent(ev.title, s, e, opts);
    }
    ev.calendarEventId = created.getId();
    return { calendarEventId: ev.calendarEventId };
  } catch (err) {
    return { calendarEventId: '', warning: '캘린더 등록 실패: ' + (err && err.message || err) };
  }
}

function removeEventFromCalendar_(cal, ev) {
  if (!cal || !ev.calendarEventId) return;
  try {
    const old = cal.getEventById(ev.calendarEventId);
    if (old) old.deleteEvent();
  } catch (err) { /* ignore */ }
  ev.calendarEventId = '';
}

/** 핵심 저장 로직: inp에서 전체 일정 객체를 만들어 시트에 반영한다. 반환 {event, warning} */
function saveEventCore_(ss, cal, inp, opts) {
  opts = opts || {};
  const events = readEvents_(ss);
  const id = str_(inp.id);
  let existing = null;
  if (id) existing = events.filter(function (x) { return x.id === id; })[0] || null;

  const norm = normalizeEventInput_(inp, !!existing, existing);
  const now = nowIso_();
  const next = {
    id: existing ? existing.id : norm.id,
    title: norm.title,
    start: norm.start,
    end: norm.end,
    allDay: norm.allDay,
    category: str_(inp.category) || '기타',
    location: str_(inp.location).trim(),
    description: str_(inp.description).trim(),
    bulletinText: str_(inp.bulletinText).trim(),
    bulletinStartWeek: inp.bulletinStartWeek == null ? '' : String(inp.bulletinStartWeek).trim(),
    bulletinInclude: inp.bulletinInclude === true || inp.bulletinInclude === 'Y' || inp.bulletinInclude === 'true',
    roles: sanitizeRoles_(inp.roles),
    calendarEventId: existing ? existing.calendarEventId : '',
    createdAt: existing ? existing.createdAt : now,
    updatedAt: now,
    startDisplay: norm.startDisplay,
    endDisplay: norm.endDisplay,
    status: '활성',
    deletedAt: ''
  };
  if (existing && existing.status === '삭제') { next.status = '활성'; next.deletedAt = ''; }

  // 캘린더 연동 (opts.skipCalendar가 true면 건너뜀)
  let warning = '';
  if (!opts.skipCalendar) {
    const r = syncEventToCalendar_(cal, next);
    if (r.warning) warning = r.warning;
  }

  if (existing) {
    writeRow_(ss, CFG.SHEETS.EVENTS, existing._row, eventToRow_(next));
  } else {
    appendRow_(ss, CFG.SHEETS.EVENTS, eventToRow_(next));
  }

  appendHistory_(ss, {
    eventId: next.id,
    action: opts.historyAction || (existing ? '수정' : '등록'),
    before: existing ? existing.title + ' / ' + existing.start : '',
    after: next.title + ' / ' + next.start,
    reason: opts.reason || '',
    beforeJson: existing ? JSON.stringify(publicEvent_(existing)) : '',
    afterJson: JSON.stringify(next)
  });

  return { event: next, warning: warning };
}

function sanitizeRoles_(roles) {
  const out = {};
  if (!roles || typeof roles !== 'object') return out;
  Object.keys(roles).forEach(function (k) {
    const key = String(k).trim().slice(0, 20);
    const val = str_(roles[k]).trim().slice(0, 80);
    if (key && val) out[key] = val;
  });
  return out;
}

function apiSaveEvent_(inp) {
  if (!inp || typeof inp !== 'object') throw userError_('일정 정보가 없습니다.');
  const ss = getDB_();
  const cal = getCalendar_();
  const r = saveEventCore_(ss, cal, inp);
  return { event: publicEvent_(r.event), warning: r.warning || '' };
}

function apiDeleteEvent_(id, reason) {
  if (!id) throw userError_('일정 ID가 없습니다.');
  const ss = getDB_();
  const cal = getCalendar_();
  const events = readEvents_(ss);
  const ex = events.filter(function (x) { return x.id === id; })[0];
  if (!ex) throw userError_('일정을 찾을 수 없습니다.');
  if (ex.status === '삭제') return { id: id, alreadyDeleted: true };
  const before = publicEvent_(ex);
  removeEventFromCalendar_(cal, ex);
  ex.status = '삭제';
  ex.deletedAt = nowIso_();
  ex.updatedAt = ex.deletedAt;
  writeRow_(ss, CFG.SHEETS.EVENTS, ex._row, eventToRow_(ex));
  appendHistory_(ss, {
    eventId: ex.id, action: '삭제', before: ex.title + ' / ' + ex.start, after: '',
    reason: str_(reason).trim(), beforeJson: JSON.stringify(before), afterJson: JSON.stringify(publicEvent_(ex))
  });
  return { id: id };
}

function apiRestoreEvent_(id) {
  if (!id) throw userError_('일정 ID가 없습니다.');
  const ss = getDB_();
  const cal = getCalendar_();
  const events = readEvents_(ss);
  const ex = events.filter(function (x) { return x.id === id; })[0];
  if (!ex) throw userError_('일정을 찾을 수 없습니다.');
  if (ex.status !== '삭제') return { event: publicEvent_(ex), warning: '' };
  const before = publicEvent_(ex);
  ex.status = '활성';
  ex.deletedAt = '';
  ex.updatedAt = nowIso_();
  const r = syncEventToCalendar_(cal, ex);
  writeRow_(ss, CFG.SHEETS.EVENTS, ex._row, eventToRow_(ex));
  appendHistory_(ss, {
    eventId: ex.id, action: '복원', before: ex.title + ' / ' + ex.start, after: ex.title + ' / ' + ex.start,
    reason: '', beforeJson: JSON.stringify(before), afterJson: JSON.stringify(publicEvent_(ex))
  });
  return { event: publicEvent_(ex), warning: r.warning || '' };
}

/* ============================================================
 * 8. 주보 담당자 / 순번
 * ============================================================ */

function apiSaveManager_(m) {
  if (!m) throw userError_('담당자 정보가 없습니다.');
  const sunday = str_(m.sunday).trim();
  if (!parseDateKey_(sunday)) throw userError_('주보 발행 주일(날짜)이 올바르지 않습니다.');
  const ss = getDB_();
  const rows = sheetObjects_(ss, CFG.SHEETS.MANAGERS);
  const next = {
    sunday: sunday, primary: str_(m.primary).trim(), assistant: str_(m.assistant).trim(),
    memo: str_(m.memo).trim(), updatedAt: nowIso_()
  };
  const ex = rows.filter(function (o) { return str_(o.values[0]) === sunday; })[0];
  if (ex) writeRow_(ss, CFG.SHEETS.MANAGERS, ex.rowIndex, managerToRow_(next));
  else appendRow_(ss, CFG.SHEETS.MANAGERS, managerToRow_(next));
  return { manager: next };
}

function apiDeleteManager_(sunday) {
  const ss = getDB_();
  const rows = sheetObjects_(ss, CFG.SHEETS.MANAGERS).filter(function (o) { return str_(o.values[0]) === str_(sunday); });
  const sh = ss.getSheetByName(CFG.SHEETS.MANAGERS);
  for (let i = rows.length - 1; i >= 0; i--) sh.deleteRow(rows[i].rowIndex);
  return { sunday: str_(sunday) };
}

function apiSaveRoster_(r) {
  if (!r) throw userError_('순번 정보가 없습니다.');
  const primary = str_(r.primary).trim();
  if (!primary) throw userError_('담당자 이름을 입력하세요.');
  const startSunday = str_(r.startSunday).trim();
  if (startSunday && !parseDateKey_(startSunday)) throw userError_('시작 주일 날짜가 올바르지 않습니다.');
  const ss = getDB_();
  const rows = sheetObjects_(ss, CFG.SHEETS.ROSTER);
  let seq = Number(r.seq);
  let existing = null;
  if (seq > 0) existing = rows.filter(function (o) { return Number(o.values[0]) === seq; })[0] || null;
  if (!existing) {
    let maxSeq = 0;
    rows.forEach(function (o) { maxSeq = Math.max(maxSeq, Number(o.values[0]) || 0); });
    seq = seq > 0 && !rows.some(function (o) { return Number(o.values[0]) === seq; }) ? seq : maxSeq + 1;
  }
  const next = {
    seq: seq, primary: primary, assistant: str_(r.assistant).trim(), memo: str_(r.memo).trim(),
    startSunday: startSunday, active: r.active !== false && r.active !== 'N' && r.active !== false, updatedAt: nowIso_()
  };
  if (existing) writeRow_(ss, CFG.SHEETS.ROSTER, existing.rowIndex, rosterToRow_(next));
  else appendRow_(ss, CFG.SHEETS.ROSTER, rosterToRow_(next));
  return { roster: next };
}

function apiDeleteRoster_(seq) {
  const ss = getDB_();
  const sh = ss.getSheetByName(CFG.SHEETS.ROSTER);
  const rows = sheetObjects_(ss, CFG.SHEETS.ROSTER).filter(function (o) { return Number(o.values[0]) === Number(seq); });
  for (let i = rows.length - 1; i >= 0; i--) sh.deleteRow(rows[i].rowIndex);
  return { seq: Number(seq) };
}

/* ============================================================
 * 9. 연간 반복 알림
 * ============================================================ */

function easterSunday_(year) {
  // Anonymous Gregorian algorithm (Meeus/Jones/Butcher)
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

/** 규칙과 연도로 그 해의 날짜(YYYY-MM-DD)를 계산한다. 계산할 수 없으면 '' */
function computeReminderDate_(r, year) {
  const baseType = r.baseType || 'MONTH_DAY';
  let dt = null;
  if (baseType === 'MONTH_DAY') {
    const mo = Number(r.month), d = Number(r.day);
    if (!isValidYmd_(year, mo, d)) return '';
    dt = new Date(year, mo - 1, d);
  } else if (baseType === 'EASTER') {
    const off = Number(r.easterOffset || 0);
    dt = new Date(easterSunday_(year).getTime() + off * 86400000);
  } else if (baseType === 'NTH_WEEKDAY') {
    const mo = Number(r.month), wk = Number(r.week), wd = Number(r.weekday); // weekday 0=일 ~ 6=토
    if (!(mo >= 1 && mo <= 12) || !(wk >= 1 && wk <= 5 || wk === -1) || !(wd >= 0 && wd <= 6)) return '';
    if (wk === -1) {
      const last = new Date(year, mo, 0); // 이 달의 마지막 날
      const diff = (last.getDay() - wd + 7) % 7;
      dt = new Date(year, mo - 1, last.getDate() - diff);
    } else {
      const first = new Date(year, mo - 1, 1);
      const diff = (wd - first.getDay() + 7) % 7;
      const day = 1 + diff + (wk - 1) * 7;
      const lastDay = new Date(year, mo, 0).getDate();
      if (day > lastDay) return '';
      dt = new Date(year, mo - 1, day);
    }
  } else if (baseType === 'FIXED') {
    const p = parseDateKey_(r.fixedDate);
    if (!p) return '';
    if (!isValidYmd_(year, p.m, p.d)) return '';
    dt = new Date(year, p.m - 1, p.d);
  } else {
    return '';
  }
  return dateKeyFromParts_(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

function apiSaveReminder_(r) {
  if (!r) throw userError_('알림 규칙 정보가 없습니다.');
  const name = str_(r.name).trim();
  if (!name) throw userError_('알림 이름을 입력하세요.');
  const baseType = str_(r.baseType) || 'MONTH_DAY';
  if (['MONTH_DAY', 'EASTER', 'NTH_WEEKDAY', 'FIXED'].indexOf(baseType) < 0) throw userError_('기준 방식을 선택하세요.');
  const ss = getDB_();
  const remSheet = CFG.SHEETS.ANNUAL_REMINDERS;
  const id = str_(r.id) || newId_('AR');
  const existing = sheetObjects_(ss, remSheet)
    .map(function (o) { return { rowIndex: o.rowIndex, obj: rowToReminder_(o.values) }; })
    .filter(function (x) { return x.obj.id === id; })[0] || null;

  const next = {
    id: id, name: name, baseEventName: str_(r.baseEventName).trim(), baseType: baseType,
    month: numOrEmpty_(r.month), day: numOrEmpty_(r.day), week: numOrEmpty_(r.week), weekday: numOrEmpty_(r.weekday),
    easterOffset: numOrEmpty_(r.easterOffset), fixedDate: str_(r.fixedDate).trim(),
    advanceValue: numOrEmpty_(r.advanceValue), advanceUnit: str_(r.advanceUnit) === '주' ? '주' : '일',
    notifyWeekday: str_(r.notifyWeekday).trim(), intervalDays: numOrEmpty_(r.intervalDays),
    notifyTime: normalizeTime_(r.notifyTime) || '09:00',
    active: !(r.active === false || r.active === 'N' || r.active === 'false'),
    memo: str_(r.memo).trim(),
    createdAt: existing ? existing.obj.createdAt : nowIso_(),
    updatedAt: nowIso_()
  };
  const y = new Date().getFullYear();
  if (!computeReminderDate_(next, y) && !computeReminderDate_(next, y + 1)) {
    throw userError_('이 규칙으로는 날짜를 계산할 수 없습니다. 월·일·주차·요일·부활절 이동일수를 확인하세요.');
  }
  if (existing) writeRow_(ss, remSheet, existing.rowIndex, reminderToRow_(next));
  else appendRow_(ss, remSheet, reminderToRow_(next));
  return { reminder: next };
}

function apiDeleteReminder_(id) {
  const ss = getDB_();
  const name = CFG.SHEETS.ANNUAL_REMINDERS;
  const sh = ss.getSheetByName(name);
  const rows = sheetObjects_(ss, name).filter(function (o) { return str_(o.values[0]) === str_(id); });
  for (let i = rows.length - 1; i >= 0; i--) sh.deleteRow(rows[i].rowIndex);
  return { id: str_(id) };
}

function apiSyncReminders_(year) {
  const y = Number(year) || new Date().getFullYear();
  const ss = getDB_();
  const cal = getCalendar_();
  const reminders = sheetObjects_(ss, CFG.SHEETS.ANNUAL_REMINDERS)
    .map(function (o) { return rowToReminder_(o.values); })
    .filter(function (r) { return r.active; });
  const events = readEvents_(ss);
  const created = [], updated = [], failed = [], skipped = [];
  reminders.forEach(function (r) {
    const dateKey = computeReminderDate_(r, y);
    if (!dateKey) { skipped.push({ id: r.id, name: r.name, reason: '날짜 계산 불가' }); return; }
    const eventId = 'AR-' + r.id + '-' + y;
    const ex = events.filter(function (e) { return e.id === eventId; })[0] || null;
    const advText = Number(r.advanceValue) > 0 ? ('사전 알림: ' + r.advanceValue + r.advanceUnit + ' 전 ' + r.notifyTime) : ('알림 시간: ' + r.notifyTime);
    const desc = [r.memo, advText, r.baseType === 'EASTER' ? ('부활절 ' + (Number(r.easterOffset || 0) >= 0 ? '+' : '') + (r.easterOffset || 0) + '일') : ''].filter(Boolean).join('\n');
    const inp = {
      id: ex ? ex.id : eventId,
      title: r.name,
      start: dateKey,
      end: dateKey,
      allDay: true,
      category: '연간알림',
      location: ex ? ex.location : '',
      description: desc,
      bulletinText: ex ? ex.bulletinText : '',
      bulletinStartWeek: ex ? ex.bulletinStartWeek : '',
      bulletinInclude: ex ? ex.bulletinInclude : false,
      roles: ex ? ex.roles : {}
    };
    try {
      const res = saveEventCore_(ss, cal, inp, { historyAction: ex ? '연간알림 수정' : '연간알림 등록', reason: '연간 반복 알림 동기화 ' + y + '년' });
      if (ex) updated.push({ id: ex.id, name: r.name, date: dateKey });
      else created.push({ id: eventId, name: r.name, date: dateKey });
    } catch (err) {
      failed.push({ id: r.id, name: r.name, error: String(err && err.message || err) });
    }
  });
  return { year: y, created: created, updated: updated, skipped: skipped, failed: failed };
}

/* ============================================================
 * 10. 캘린더 공유 (Calendar REST API via UrlFetch)
 * ============================================================ */

function calendarApiFetch_(path, method, bodyObj) {
  const calId = props_().getProperty(CFG.PROP.CAL);
  if (!calId) throw userError_('연동 캘린더가 없습니다. 먼저 firstSetup()을 실행하세요.', 'SETUP_REQUIRED');
  const url = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calId) + path;
  const opt = {
    method: method || 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  };
  if (bodyObj) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(bodyObj); }
  return UrlFetchApp.fetch(url, opt);
}

function apiShareAdd_(email, role) {
  const em = str_(email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw userError_('이메일 주소가 올바르지 않습니다.');
  const korRole = str_(role) === '편집' ? '편집' : '보기';
  const apiRole = korRole === '편집' ? 'writer' : 'reader';
  const res = calendarApiFetch_('/acl', 'post', { role: apiRole, scope: { type: 'user', value: em } });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code === 409) {
    // 이미 공유되어 있음 — 기존 규칙을 찾아 권한을 바꾼다
    const list = calendarApiFetch_('/acl', 'get');
    let ruleId = '';
    try {
      const items = JSON.parse(list.getContentText()).items || [];
      const hit = items.filter(function (it) { return it.scope && String(it.scope.value || '').toLowerCase() === em; })[0];
      if (hit) ruleId = hit.id;
    } catch (err) { /* ignore */ }
    if (!ruleId) throw userError_('이미 공유된 이메일이지만 기존 규칙을 찾지 못했습니다.');
    const upd = calendarApiFetch_('/acl/' + encodeURIComponent(ruleId), 'patch', { role: apiRole });
    if (upd.getResponseCode() >= 300) throw userError_('공유 권한 변경 실패 (' + upd.getResponseCode() + ')');
  } else if (code >= 300) {
    throw userError_('캘린더 공유 추가 실패 (' + code + '): ' + safeApiError_(text));
  }
  let aclId = '';
  try { aclId = JSON.parse(text).id || ''; } catch (err) { /* ignore */ }
  const ss = getDB_();
  const rows = sheetObjects_(ss, CFG.SHEETS.SHARES);
  const ex = rows.filter(function (o) { return str_(o.values[0]).toLowerCase() === em; })[0];
  const rec = { email: em, role: korRole, aclId: aclId, createdAt: ex ? str_(ex.values[3]) : nowIso_() };
  if (ex) writeRow_(ss, CFG.SHEETS.SHARES, ex.rowIndex, [rec.email, rec.role, rec.aclId, rec.createdAt]);
  else appendRow_(ss, CFG.SHEETS.SHARES, [rec.email, rec.role, rec.aclId, rec.createdAt]);
  return { share: rec };
}

function apiShareRemove_(email) {
  const em = str_(email).trim().toLowerCase();
  const ss = getDB_();
  const rows = sheetObjects_(ss, CFG.SHEETS.SHARES).filter(function (o) { return str_(o.values[0]).toLowerCase() === em; });
  if (!rows.length) return { email: em, removed: false };
  const ruleId = str_(rows[0].values[2]);
  let warning = '';
  if (ruleId) {
    const res = calendarApiFetch_('/acl/' + encodeURIComponent(ruleId), 'delete');
    if (res.getResponseCode() >= 300 && res.getResponseCode() !== 404 && res.getResponseCode() !== 410) {
      warning = '캘린더 권한 해제 실패 (' + res.getResponseCode() + '): ' + safeApiError_(res.getContentText());
    }
  }
  const sh = ss.getSheetByName(CFG.SHEETS.SHARES);
  for (let i = rows.length - 1; i >= 0; i--) sh.deleteRow(rows[i].rowIndex);
  return { email: em, removed: true, warning: warning };
}

function safeApiError_(text) {
  try {
    const o = JSON.parse(text);
    return (o.error && (o.error.message || o.error.status)) || text.slice(0, 200);
  } catch (err) { return String(text || '').slice(0, 200); }
}

/* ============================================================
 * 11. 일정관리 폴더 자동 처리 (TXT/CSV/JSON/Google Docs/PDF)
 * ============================================================ */

/**
 * 일정관리 폴더의 모든 파일을 차례로 처리한다.
 *  · 텍스트를 추출해 일정으로 반영(등록/갱신)한 파일만 휴지통으로 보낸다(setTrashed(true)).
 *  · 해석 실패·지원하지 않는 형식은 그대로 보존하고 처리이력 시트에 기록한다.
 */
function processScheduleInboxFolder() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    console.log('processScheduleInboxFolder: 다른 처리 작업이 실행 중이라 건너뜁니다.');
    return { ok: false, busy: true, time: nowIso_() };
  }
  try {
    const ss = getDB_();
    const folder = getInboxFolder_();
    if (!folder) throw new Error('일정관리 폴더를 찾을 수 없습니다. 설정에서 폴더 ID를 확인하세요.');
    const out = { ok: true, time: nowIso_(), total: 0, processed: 0, failed: 0, trashed: 0, items: [] };
    const it = folder.getFiles();
    while (it.hasNext()) {
      const file = it.next();
      out.total++;
      let item;
      try { item = processOneInboxFile_(ss, file); }
      catch (err) { item = { ok: false, file: file.getName(), fileId: file.getId(), error: String(err && err.message || err), trashed: false }; }
      if (item.ok) out.processed++; else out.failed++;
      if (item.trashed) out.trashed++;
      out.items.push(item);
    }
    console.log('processScheduleInboxFolder 결과: ' + JSON.stringify({ total: out.total, processed: out.processed, failed: out.failed, trashed: out.trashed }));
    return out;
  } finally {
    lock.releaseLock();
  }
}

function apiInboxProcess_() {
  return processScheduleInboxFolder();
}

function apiInboxUpload_(req) {
  const fileName = sanitizeFileName_(str_(req.fileName));
  const base64 = str_(req.base64);
  if (!fileName) throw userError_('파일 이름이 없습니다.');
  if (!base64) throw userError_('파일 내용이 비어 있습니다.');
  if (!/\.(txt|csv|json|md|pdf)$/i.test(fileName)) throw userError_('TXT, CSV, JSON, MD, PDF 파일만 올릴 수 있습니다.');
  let bytes;
  try { bytes = Utilities.base64Decode(base64); } catch (err) { throw userError_('파일 내용을 읽지 못했습니다.'); }
  if (bytes.length > CFG.MAX_UPLOAD_BYTES) throw userError_('파일이 너무 큽니다. 4MB 이하 파일만 올릴 수 있습니다.');
  const folder = getInboxFolder_();
  if (!folder) throw userError_('일정관리 폴더를 찾을 수 없습니다. 설정에서 폴더를 확인하세요.', 'SETUP_REQUIRED');
  const mime = mimeForName_(fileName);
  const blob = Utilities.newBlob(bytes, mime, fileName);
  const file = folder.createFile(blob);
  const summary = processScheduleInboxFolder();
  const mine = (summary.items || []).filter(function (x) { return x.fileId === file.getId(); })[0] || null;
  return { upload: { fileName: fileName, fileId: file.getId() }, summary: summary, item: mine };
}

function sanitizeFileName_(name) {
  const base = String(name || '').replace(/[\\\/:*?"<>|]/g, '_').trim().slice(0, 120);
  return base;
}

function mimeForName_(name) {
  const n = String(name).toLowerCase();
  if (/\.txt$/.test(n)) return 'text/plain';
  if (/\.csv$/.test(n)) return 'text/csv';
  if (/\.json$/.test(n)) return 'application/json';
  if (/\.md$/.test(n)) return 'text/markdown';
  if (/\.pdf$/.test(n)) return 'application/pdf';
  return 'application/octet-stream';
}

function processOneInboxFile_(ss, file) {
  const name = file.getName();
  const id = file.getId();
  const mime = file.getMimeType();
  const now = nowIso_();
  try {
    const text = extractTextFromDriveFile_(file, mime);
    if (!text || !text.trim()) throw new Error('파일에서 텍스트를 추출하지 못했습니다.');
    const parsed = parseScheduleText_(text, name);
    if (!parsed.items.length) {
      const reason = parsed.errors.length ? parsed.errors.slice(0, 3).join(' / ') : '해석된 일정이 없습니다.';
      throw new Error('일정을 해석하지 못했습니다: ' + reason);
    }
    const result = applyParsedEvents_(ss, parsed.items, name);
    if (result.created + result.updated + result.skipped === 0) throw new Error('반영된 일정이 없습니다.');
    let trashNote = '삭제됨(휴지통)';
    let trashed = true;
    try { file.setTrashed(true); } catch (trashErr) {
      trashed = false;
      trashNote = '휴지통 이동 실패: ' + (trashErr && trashErr.message || trashErr);
    }
    const detailBits = [];
    if (parsed.errors.length) detailBits.push('무시한 줄 ' + parsed.errors.length + '개: ' + parsed.errors.slice(0, 3).join(' / '));
    if (result.skipped) detailBits.push('변경 없음 ' + result.skipped + '건');
    logInbox_(ss, now, name, id, '성공', result.created, result.updated, detailBits.join(' | '), '', trashNote);
    return {
      ok: true, file: name, fileId: id, created: result.created, updated: result.updated,
      skipped: result.skipped || 0, warnings: parsed.errors.slice(0, 5), trashed: trashed
    };
  } catch (err) {
    const msg = String(err && err.message || err);
    logInbox_(ss, now, name, id, '실패', 0, 0, '', msg, '보존됨');
    return { ok: false, file: name, fileId: id, error: msg, trashed: false };
  }
}

function extractTextFromDriveFile_(file, mime) {
  const name = file.getName();
  const id = file.getId();
  if (mime === 'application/vnd.google-apps.document') {
    return DocumentApp.openById(id).getBody().getText();
  }
  if (mime === 'application/vnd.google-apps.spreadsheet') {
    const ss = SpreadsheetApp.openById(id);
    return ss.getSheets().map(function (sh) {
      return sh.getDataRange().getDisplayValues().map(function (row) { return row.join(' | '); }).join('\n');
    }).join('\n');
  }
  if (/^text\//.test(mime) || /\.(txt|csv|json|md)$/i.test(name)) {
    const blob = file.getBlob();
    let text = blob.getDataAsString('UTF-8');
    if (text.indexOf('\uFFFD') >= 0) {
      try { text = blob.getDataAsString('EUC-KR'); } catch (err) { /* ignore */ }
    }
    return text.replace(/^\uFEFF/, '');
  }
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) {
    return pdfToText_(file);
  }
  throw new Error('지원하지 않는 파일 형식입니다 (' + mime + '). TXT·CSV·JSON·PDF·Google 문서만 처리합니다.');
}

/** PDF → Google 문서 변환 후 본문 텍스트 추출 (Drive API v2 convert=true, 임시 문서는 즉시 휴지통) */
function pdfToText_(file) {
  const token = ScriptApp.getOAuthToken();
  const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v2/files?uploadType=media&convert=true', {
    method: 'post',
    contentType: 'application/pdf',
    payload: file.getBlob().getBytes(),
    headers: { Authorization: 'Bearer ' + token },
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error('PDF를 문서로 변환하지 못했습니다 (' + code + '): ' + safeApiError_(res.getContentText()));
  }
  let docId = '';
  try { docId = JSON.parse(res.getContentText()).id || ''; } catch (err) { /* ignore */ }
  if (!docId) throw new Error('PDF 변환 결과에서 문서 ID를 받지 못했습니다.');
  try {
    return DocumentApp.openById(docId).getBody().getText();
  } finally {
    try { DriveApp.getFileById(docId).setTrashed(true); } catch (err) { /* ignore */ }
  }
}

var CATEGORY_GUESS_ = [
  [/예배|기도회|성찬|부흥회|집회|수련회|성회/, '예배'],
  [/회의|위원회|당회|제직회|구역장|교역자회|월례회/, '회의'],
  [/교육|세미나|성경|공부|강의|학교|반\b|훈련/, '교육'],
  [/봉사|구제|나눔|전도|심방|방문|청소|배식/, '봉사']
];

function guessCategory_(title) {
  for (let i = 0; i < CATEGORY_GUESS_.length; i++) if (CATEGORY_GUESS_[i][0].test(title)) return CATEGORY_GUESS_[i][1];
  return '교회행사';
}

/* ---------- 텍스트 파서 ---------- */

function parseScheduleText_(text, fileName) {
  const errors = [];
  let src = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!src) return { items: [], errors: ['빈 파일'] };

  // 1) JSON
  if (/^[\[{]/.test(src)) {
    try {
      const json = JSON.parse(src);
      return { items: itemsFromJson_(json, errors), errors: errors };
    } catch (err) {
      errors.push('JSON 해석 실패: ' + err.message);
    }
  }

  // 2) 줄 단위 (CSV/파이프/탭/공백)
  const rawLines = src.split(/\r?\n/).map(function (l) { return l.replace(/\u00A0/g, ' ').trim(); })
    .filter(function (l) { return l && !/^#/.test(l); });
  let headerMap = null;
  const items = [];
  for (let li = 0; li < rawLines.length; li++) {
    const line = rawLines[li];
    // 머리글 행인지 확인 (csv/txt 모두)
    const cols = splitScheduleLine_(line);
    const hm = headerMapping_(cols);
    if (hm) { headerMap = hm; continue; }
    try {
      const item = headerMap ? itemFromMappedCols_(cols, headerMap) : itemFromFreeCols_(cols, line);
      if (item) items.push(item);
      else errors.push('줄 ' + (li + 1) + ': 날짜/일정명을 찾지 못했습니다.');
    } catch (err) {
      errors.push('줄 ' + (li + 1) + ': ' + (err && err.message || err));
    }
  }
  return { items: items, errors: errors };
}

/** 한 줄을 필드 배열로 분리: 파이프 > 탭 > 쉼표(CSV 인용부호 지원) 순 */
function splitScheduleLine_(line) {
  if (line.indexOf('|') >= 0) return line.split('|').map(trim_);
  if (line.indexOf('\t') >= 0) return line.split('\t').map(trim_);
  if (line.indexOf(',') >= 0) return parseCsvLine_(line);
  return [line];
}

function trim_(s) { return String(s == null ? '' : s).trim(); }

function parseCsvLine_(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

var HEADER_ALIASES_ = {
  title: ['일정명', '제목', '행사명', '일정', 'title', 'name', 'event'],
  date: ['날짜', '일자', 'date', 'day'],
  start: ['시작', '시작일시', '시작일', '시작시간', 'start', 'startdate', 'starttime'],
  end: ['종료', '종료일시', '종료일', '종료시간', 'end', 'enddate', 'endtime'],
  allDay: ['종일', '종일여부', 'allday'],
  category: ['분류', '구분', '종류', 'category', 'type'],
  location: ['장소', '곳', 'location', 'place'],
  description: ['설명', '내용', '메모', '비고', 'description', 'memo', 'note']
};

function normKey_(s) { return String(s || '').toLowerCase().replace(/\s+/g, ''); }

/** 첫 줄이 머리글인지 판별해 열 인덱스 맵을 돌려준다 (아니면 null) */
function headerMapping_(cols) {
  if (!cols || cols.length < 2) return null;
  const norm = cols.map(normKey_);
  const map = {};
  Object.keys(HEADER_ALIASES_).forEach(function (key) {
    for (let i = 0; i < norm.length; i++) {
      if (HEADER_ALIASES_[key].some(function (a) { return normKey_(a) === norm[i]; })) { map[key] = i; break; }
    }
  });
  // 임사자 역할 열 (설교자, 기도, 찬양 …)
  const roleCols = {};
  CFG.ROLE_KEYS.concat(['설교', '기도자', '찬양인도', '인도']).forEach(function (rk) {
    for (let i = 0; i < norm.length; i++) {
      if (norm[i] === normKey_(rk)) { roleCols[canonRole_(rk)] = i; break; }
    }
  });
  if (map.title == null) return null;
  if (map.start == null && map.date == null) return null;
  return { map: map, roleCols: roleCols };
}

function canonRole_(rk) {
  if (rk === '설교') return '설교자';
  if (rk === '기도자') return '기도';
  if (rk === '찬양인도' || rk === '인도') return '찬양';
  return rk;
}

function itemFromMappedCols_(cols, hm) {
  const m = hm.map;
  const get = function (k) { return m[k] != null ? trim_(cols[m[k]]) : ''; };
  const roles = {};
  Object.keys(hm.roleCols).forEach(function (rk) {
    const val = trim_(cols[hm.roleCols[rk]]);
    if (val) roles[rk] = val;
  });
  const dateCell = get('date');
  const startCell = get('start');
  const endCell = get('end');
  const allDayCell = get('allDay');
  let start = startCell || dateCell;
  if (dateCell && startCell && dateCell !== startCell) start = combineDateAndTime_(dateCell, startCell);
  let end = endCell;
  if (endCell && dateCell && !/^\d{4}/.test(endCell)) end = combineDateAndTime_(dateCell, endCell);
  return {
    title: get('title'), start: start, end: end,
    allDay: /^(y|yes|true|1|종일|예|o)$/i.test(allDayCell) ? true : undefined,
    category: get('category'), location: get('location'), description: get('description'), roles: roles
  };
}

function combineDateAndTime_(dateCell, timeCell) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateCell) && /^\d{1,2}:\d{2}$/.test(timeCell)) return dateCell + 'T' + normalizeTime_(timeCell);
  return dateCell + ' ' + timeCell;
}

/**
 * 머리글 없는 자유 형식 한 줄 해석.
 * 대표 형식:  날짜[ 시간] | 일정명 | 시작시간 | 종료시간 | 분류 | 장소 | 설명
 * 보조 형식:  일정명 | 날짜 시간 | ... (날짜 열이 뒤에 와도 찾아서 처리)
 * 공백만 있는 줄: "2026-12-25 10:30 성탄감사예배"
 */
function itemFromFreeCols_(cols, rawLine) {
  // 공백만으로 이어진 한 줄 문장
  if (cols.length === 1) {
    const m = /^(\d{4}[.\-\/]\d{1,2}[.\-\/]\d{1,2}(?:\s+\d{1,2}:\d{2})?|\d{1,2}월\s*\d{1,2}일(?:\s+\d{1,2}:\d{2})?|\d{1,2}[.\-\/]\d{1,2}\s+\d{1,2}:\d{2})\s+(.+)$/.exec(rawLine);
    if (!m) return null;
    const dt = parseAnyDateTime_(m[1]);
    if (!dt) return null;
    return { title: m[2].trim(), start: dt.date + (dt.time ? 'T' + dt.time : ''), end: '', allDay: dt.time ? undefined : true, category: '', location: '', description: '', roles: {} };
  }
  const f = cols.slice();
  let dateIdx = -1;
  for (let i = 0; i < f.length; i++) {
    if (parseAnyDateTime_(f[i])) { dateIdx = i; break; }
  }
  if (dateIdx < 0) return null;
  const dateCell = f[dateIdx];
  const rest = f.filter(function (_, i) { return i !== dateIdx; }).filter(function (s, idx, arr) { return !(s === '' && idx === arr.length - 1 && arr.length > 2); });
  const dt = parseAnyDateTime_(dateCell);
  if (!dt) return null;
  const title = rest.length ? rest[0] : '';
  if (!title) return null;
  let startTime = dt.time || '';
  let endTime = '';
  let idx = 1;
  const timeRe = /^\d{1,2}:\d{2}$/;
  // rest[1]·rest[2]은 시작시간·종료시간 자리(비어 있을 수 있음)
  for (let t = 0; t < 2; t++) {
    if (rest.length <= idx) break;
    const cell = rest[idx];
    if (cell === '' || timeRe.test(cell)) {
      if (cell !== '' && timeRe.test(cell)) {
        const hm = normalizeTime_(cell);
        if (!startTime) startTime = hm; else if (!endTime) endTime = hm;
      }
      idx++;
    } else break;
  }
  // 종료 필드가 날짜+시간 형태일 수도 있다
  let endDate = '';
  if (rest[idx] != null && /^\d{4}[.\-\/]\d{1,2}[.\-\/]\d{1,2}/.test(rest[idx])) {
    const ed = parseAnyDateTime_(rest[idx]);
    if (ed) { endDate = ed.date; if (ed.time) endTime = ed.time; idx++; }
  }
  const category = guessOrEmpty_(rest[idx]); if (category.found) idx++;
  const location = rest[idx] != null ? rest[idx] : ''; if (rest[idx] != null) idx++;
  const description = rest.slice(idx).filter(function (s) { return s !== ''; }).join(' | ');

  return {
    title: title,
    start: dt.date + (startTime ? 'T' + startTime : ''),
    end: endDate ? (endDate + (endTime ? 'T' + endTime : '')) : (endTime ? dt.date + 'T' + endTime : ''),
    allDay: startTime ? undefined : true,
    category: category.value, location: location, description: description, roles: {}
  };
}

function guessOrEmpty_(cell) {
  const s = trim_(cell);
  if (!s) return { found: false, value: '' };
  if (CFG.CATEGORIES.indexOf(s) >= 0) return { found: true, value: s };
  return { found: false, value: '' };
}

function itemsFromJson_(json, errors) {
  let arr = [];
  if (Array.isArray(json)) arr = json;
  else if (json && Array.isArray(json.events)) arr = json.events;
  else if (json && Array.isArray(json.items)) arr = json.items;
  else if (json && typeof json === 'object') arr = [json];
  else { errors.push('JSON에서 일정 목록을 찾지 못했습니다.'); return []; }
  const out = [];
  arr.forEach(function (o, i) {
    if (!o || typeof o !== 'object') { errors.push('항목 ' + (i + 1) + ': 객체가 아닙니다.'); return; }
    const pick = function (keys) {
      for (let k = 0; k < keys.length; k++) {
        const key = Object.keys(o).filter(function (kk) { return normKey_(kk) === normKey_(keys[k]); })[0];
        if (key != null && o[key] != null && o[key] !== '') return o[key];
      }
      return '';
    };
    const roles = {};
    const rObj = pick(['roles', '임사자', '임사자JSON']);
    if (rObj && typeof rObj === 'object') {
      Object.keys(rObj).forEach(function (k) { if (trim_(rObj[k])) roles[k] = trim_(rObj[k]); });
    } else if (typeof rObj === 'string' && rObj) {
      try { const p = JSON.parse(rObj); Object.keys(p).forEach(function (k) { if (trim_(p[k])) roles[k] = trim_(p[k]); }); } catch (err) { /* ignore */ }
    }
    CFG.ROLE_KEYS.forEach(function (rk) {
      const v = pick([rk]);
      if (v) roles[rk] = trim_(v);
    });
    const allDayRaw = pick(['allDay', '종일', '종일여부']);
    out.push({
      title: trim_(pick(['title', '일정명', '제목', '행사명', 'name', 'event'])),
      start: trim_(pick(['start', '시작', '시작일시', '시작일', '날짜', 'date'])),
      end: trim_(pick(['end', '종료', '종료일시', '종료일', 'endDate'])),
      allDay: /^(y|yes|true|1|종일|예)$/i.test(String(allDayRaw)) ? true : undefined,
      category: trim_(pick(['category', '분류', '구분', '종류', 'type'])),
      location: trim_(pick(['location', '장소', 'place'])),
      description: trim_(pick(['description', '설명', '내용', '메모', '비고', 'memo', 'note'])),
      roles: roles
    });
  });
  return out;
}

/* ---------- 파싱 결과 반영 ---------- */

function applyParsedEvents_(ss, items, sourceName) {
  const cal = getCalendar_();
  const events = readEvents_(ss);
  const active = events.filter(function (e) { return e.status !== '삭제'; });
  let created = 0, updated = 0, skipped = 0;
  items.forEach(function (raw) {
    // 파일에서 온 항목 정규화: 날짜/시간은 parseAnyDateTime_로 통일
    const item = normalizeParsedItem_(raw);
    if (!item || !item.title) return;
    const dup = active.filter(function (e) {
      return e.title.trim() === item.title.trim() && e.start === item.start && e.allDay === item.allDay;
    })[0];
    if (dup) {
      // 기존 일정이 있으면 빈 칸만 채우고, 내용이 다르면 갱신
      const merged = {
        id: dup.id, title: dup.title, start: dup.start, end: item.end || dup.end, allDay: dup.allDay,
        category: item.category || dup.category || '교회행사',
        location: item.location || dup.location,
        description: item.description || dup.description,
        bulletinText: dup.bulletinText, bulletinStartWeek: dup.bulletinStartWeek, bulletinInclude: dup.bulletinInclude,
        roles: Object.assign({}, dup.roles, item.roles || {})
      };
      const changed = merged.category !== dup.category || merged.location !== dup.location ||
        merged.description !== dup.description || merged.end !== dup.end ||
        JSON.stringify(merged.roles) !== JSON.stringify(dup.roles);
      if (changed) {
        saveEventCore_(ss, cal, merged, { historyAction: '파일 반영(' + sourceName + ')', reason: '일정관리 폴더 파일: ' + sourceName });
        updated++;
      } else {
        skipped++;
      }
      return;
    }
    saveEventCore_(ss, cal, {
      title: item.title, start: item.start, end: item.end, allDay: item.allDay,
      category: item.category || guessCategory_(item.title), location: item.location,
      description: item.description, roles: item.roles || {}
    }, { historyAction: '파일 등록(' + sourceName + ')', reason: '일정관리 폴더 파일: ' + sourceName });
    created++;
  });
  return { created: created, updated: updated, skipped: skipped };
}

function normalizeParsedItem_(raw) {
  if (!raw || !raw.title) return null;
  const dtS = parseAnyDateTime_(raw.start);
  if (!dtS) return null;
  const allDay = raw.allDay === true ? true : (raw.allDay === false ? false : (dtS.time ? false : true));
  let start = dtS.date + (allDay ? '' : 'T' + (dtS.time || '09:00'));
  let end = '';
  if (raw.end) {
    const dtE = parseAnyDateTime_(raw.end);
    if (dtE) end = dtE.date + (allDay ? '' : 'T' + (dtE.time || '23:59'));
  }
  return {
    title: String(raw.title).trim(),
    start: start, end: end, allDay: allDay,
    category: str_(raw.category).trim(), location: str_(raw.location).trim(),
    description: str_(raw.description).trim(), roles: sanitizeRoles_(raw.roles)
  };
}

/* ============================================================
 * 12. 설정 / 백업 복원 / 부트스트랩
 * ============================================================ */

function apiSetInboxFolder_(folderId) {
  const id = str_(folderId).trim();
  if (!id) throw userError_('폴더 ID를 입력하세요.');
  let folder;
  try { folder = DriveApp.getFolderById(id); } catch (err) { throw userError_('해당 ID의 폴더를 찾을 수 없습니다. 폴더 URL의 마지막 부분(예: 1AbC...)을 복사하세요.'); }
  props_().setProperty(CFG.PROP.INBOX, id);
  const ss = getDB_();
  setSetting_(ss, '일정관리폴더ID', id, '일정관리 폴더 ID');
  return { inboxFolderId: id, inboxFolderName: folder.getName() };
}

function getBootstrap_() {
  const ss = getDB_();
  const events = readEvents_(ss).map(publicEvent_).sort(function (a, b) {
    if (a.start === b.start) return a.title < b.title ? -1 : 1;
    return a.start < b.start ? -1 : 1;
  });
  const managers = sheetObjects_(ss, CFG.SHEETS.MANAGERS).map(function (o) { return rowToManager_(o.values); });
  const roster = sheetObjects_(ss, CFG.SHEETS.ROSTER).map(function (o) { return rowToRoster_(o.values); }).sort(function (a, b) { return a.seq - b.seq; });
  const reminders = sheetObjects_(ss, CFG.SHEETS.ANNUAL_REMINDERS).map(function (o) { return rowToReminder_(o.values); });
  const shares = sheetObjects_(ss, CFG.SHEETS.SHARES).map(function (o) { return rowToShare_(o.values); });
  const folder = getInboxFolder_();
  return {
    events: events, managers: managers, roster: roster, reminders: reminders, shares: shares,
    settings: settingsMap_(ss), history: recentHistory_(ss, 200), inboxLog: recentInboxLog_(ss, 100),
    meta: {
      serverTime: nowIso_(), timezone: CFG.TZ, version: CFG.VERSION,
      spreadsheetUrl: ss.getUrl(), calendarId: props_().getProperty(CFG.PROP.CAL) || '',
      inboxFolderId: props_().getProperty(CFG.PROP.INBOX) || '', inboxFolderName: folder ? folder.getName() : '',
      sheets: Object.keys(CFG.SHEETS).map(function (k) { return CFG.SHEETS[k]; })
    }
  };
}

function apiRestoreBackup_(data, mode) {
  if (!data || typeof data !== 'object') throw userError_('백업 데이터가 올바르지 않습니다.');
  const replace = mode === 'replace';
  const ss = getDB_();
  const stats = { events: 0, managers: 0, roster: 0, reminders: 0 };

  if (replace) {
    [CFG.SHEETS.EVENTS, CFG.SHEETS.MANAGERS, CFG.SHEETS.ROSTER, CFG.SHEETS.ANNUAL_REMINDERS].forEach(function (name) {
      const sh = ss.getSheetByName(name);
      if (sh && sh.getLastRow() > 1) sh.deleteRows(2, sh.getLastRow() - 1);
    });
  }

  const cal = getCalendar_();
  if (Array.isArray(data.events)) {
    data.events.forEach(function (e) {
      if (!e || !e.title || !e.start) return;
      try { saveEventCore_(ss, cal, e, { historyAction: '백업 복원', reason: replace ? '전체 복원' : '병합 복원' }); stats.events++; } catch (err) { /* skip invalid */ }
    });
  }
  if (Array.isArray(data.managers)) {
    const map = {};
    sheetObjects_(ss, CFG.SHEETS.MANAGERS).forEach(function (o) { map[str_(o.values[0])] = o.rowIndex; });
    data.managers.forEach(function (m) {
      if (!m || !parseDateKey_(str_(m.sunday))) return;
      const rec = { sunday: str_(m.sunday), primary: str_(m.primary || ''), assistant: str_(m.assistant || ''), memo: str_(m.memo || ''), updatedAt: nowIso_() };
      if (map[rec.sunday]) writeRow_(ss, CFG.SHEETS.MANAGERS, map[rec.sunday], managerToRow_(rec));
      else appendRow_(ss, CFG.SHEETS.MANAGERS, managerToRow_(rec));
      stats.managers++;
    });
  }
  if (Array.isArray(data.roster)) {
    const map = {};
    sheetObjects_(ss, CFG.SHEETS.ROSTER).forEach(function (o) { map[Number(o.values[0])] = o.rowIndex; });
    let maxSeq = 0;
    Object.keys(map).forEach(function (k) { maxSeq = Math.max(maxSeq, Number(k)); });
    data.roster.forEach(function (r) {
      if (!r || !r.primary) return;
      let seq = Number(r.seq) || 0;
      if (!seq) seq = ++maxSeq;
      const rec = { seq: seq, primary: str_(r.primary), assistant: str_(r.assistant || ''), memo: str_(r.memo || ''), startSunday: str_(r.startSunday || ''), active: r.active !== false, updatedAt: nowIso_() };
      if (map[seq]) writeRow_(ss, CFG.SHEETS.ROSTER, map[seq], rosterToRow_(rec));
      else appendRow_(ss, CFG.SHEETS.ROSTER, rosterToRow_(rec));
      stats.roster++;
    });
  }
  if (Array.isArray(data.reminders)) {
    data.reminders.forEach(function (r) {
      if (!r || !r.name) return;
      try {
        const cur = sheetObjects_(ss, CFG.SHEETS.ANNUAL_REMINDERS).map(function (o) { return rowToReminder_(o.values); });
        const exists = cur.some(function (x) { return x.id === str_(r.id); });
        if (!exists || replace) {
          const rec = rowToReminder_([r.id || newId_('AR'), r.name, r.baseEventName || '', r.baseType || 'MONTH_DAY', r.month, r.day, r.week, r.weekday, r.easterOffset, r.fixedDate || '', r.advanceValue, r.advanceUnit || '일', r.notifyWeekday || '', r.intervalDays, r.notifyTime || '09:00', r.active === false ? 'N' : 'Y', r.memo || '', nowIso_(), nowIso_()]);
          appendRow_(ss, CFG.SHEETS.ANNUAL_REMINDERS, reminderToRow_(rec));
          stats.reminders++;
        }
      } catch (err) { /* skip */ }
    });
  }
  return { mode: replace ? 'replace' : 'merge', stats: stats };
}
