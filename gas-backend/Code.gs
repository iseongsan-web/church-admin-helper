/**
 * 교회 행정 도우미 — Google Apps Script 백엔드 (V8 / Asia/Seoul)
 * ------------------------------------------------------------------
 * 원본 「교회 일정·주보 도우미 v1.32」의 기능을 그대로 이식한 JSON API 서버입니다.
 *  · 화면: GitHub Pages 정적 앱 (index.html + app.js + styles.css)
 *  · 서버: 교회 Google Workspace(@i-seongsan.or.kr) 계정의 이 Apps Script 웹앱
 *  · 모든 요청은 관리자 토큰(CAH_ADMIN_TOKEN)을 검사한 뒤에만 처리합니다.
 *
 * 편집기에서 한 번만 실행하는 함수
 *   firstSetup()                 기존 DB/캘린더/폴더/토큰을 그대로 쓰거나 없으면 만듭니다.
 *   showSetupInfo()              연결 정보(토큰 포함)를 실행 로그에 다시 출력합니다.
 *   resetAdminToken()            관리자 토큰 재발급 (기존 토큰 즉시 무효)
 *   installInboxTrigger(분)      일정관리 폴더 자동 처리 트리거(기본 10분)
 *   removeInboxTriggers()        트리거 제거
 *   attachExistingDatabase(urlOrId)  기존 v1.32 스프레드시트를 그대로 연결합니다.
 *   processScheduleInboxFolder() 일정관리 폴더를 지금 처리합니다.
 *
 * ScriptProperties 키 (기존 값을 그대로 사용합니다)
 *   CAH_DB_ID / CAH_CALENDAR_ID / CAH_INBOX_FOLDER_ID / CAH_ADMIN_TOKEN
 *   (예전 이름 CHURCH_BULLETIN_DB_ID · CHURCH_BULLETIN_CALENDAR_ID 도 읽습니다)
 */

const APP = Object.freeze({
  NAME: '교회 행정 도우미 API',
  VERSION: '1.32.0-api',
  TIME_ZONE: 'Asia/Seoul',
  DB_PROPERTY: 'CAH_DB_ID',
  DB_PROPERTY_LEGACY: 'CHURCH_BULLETIN_DB_ID',
  CALENDAR_PROPERTY: 'CAH_CALENDAR_ID',
  CALENDAR_PROPERTY_LEGACY: 'CHURCH_BULLETIN_CALENDAR_ID',
  INBOX_PROPERTY: 'CAH_INBOX_FOLDER_ID',
  TOKEN_PROPERTY: 'CAH_ADMIN_TOKEN',
  INBOX_FOLDER_NAME: '일정관리',
  SHEETS: {
    EVENTS: '일정',
    MANAGERS: '주보담당자',
    MANAGER_ROSTER: '주보담당자순번',
    SHARES: '캘린더공유',
    SETTINGS: '설정',
    HISTORY: '수정이력',
    WORSHIP_LINKS: '예배캘린더연동',
    ANNUAL_REMINDERS: '연간반복알림',
    INBOX_LOG: '처리이력'
  },
  EVENT_HEADERS: [
    'ID', '일정명', '시작', '종료', '종일', '분류', '장소', '설명',
    '주보문구', '공지시작주수', '주보포함', '임사자JSON', '캘린더이벤트ID',
    '등록일', '수정일', '시작시간표시', '종료시간표시', '상태', '삭제일'
  ],
  MANAGER_HEADERS: ['주보발행주일', '담당자', '보조담당자', '메모', '수정일'],
  MANAGER_ROSTER_HEADERS: ['순번', '담당자', '보조담당자', '메모', '시작주일', '사용', '수정일'],
  SHARE_HEADERS: ['이메일', '권한', 'ACL규칙ID', '등록일'],
  SETTING_HEADERS: ['항목', '값', '설명'],
  HISTORY_HEADERS: ['이력ID', '일정ID', '주일기준일', '표시일', '예배', '역할', '수정전', '수정후', '수정일', '변경이유', '수정전JSON', '수정후JSON'],
  WORSHIP_LINK_HEADERS: ['연동키', '주일기준일', '표시일', '요일구분', '캘린더이벤트ID', '내용해시', '수정일'],
  ANNUAL_REMINDER_HEADERS: [
    '규칙ID', '알림명', '기준행사명', '기준방식', '월', '일', '주차', '요일',
    '부활절이동일수', '직접기준일', '사전알림값', '사전알림단위', '알림요일',
    '반복간격일', '알림시간', '사용', '메모', '등록일', '수정일'
  ],
  INBOX_LOG_HEADERS: ['처리일시', '파일명', '파일ID', '결과', '등록건수', '수정건수', '상세', '오류메시지', '파일처리'],
  PDF_MAX_BYTES: 8 * 1024 * 1024,
  TEXT_MAX_BYTES: 2 * 1024 * 1024,
  MAX_INBOX_FILES: 40,
  AUTH_FAIL_WINDOW_SEC: 600,
  AUTH_FAIL_LIMIT: 60
});

/**
 * 2026년도 예배담당표의 '제단색' 열을 날짜 순서대로 확인한 값입니다.
 * 같은 날짜에 파일로 가져온 제단색이 있으면 그 값을 우선하고, 이 표는 기존 자료를 위한 보완값으로만 사용합니다.
 */
const ALTAR_COLOR_BY_SUNDAY_2026 = Object.freeze({
  '2026-01-04': '흰색', '2026-01-11': '흰색', '2026-01-18': '녹색', '2026-01-25': '녹색',
  '2026-02-01': '녹색', '2026-02-08': '녹색', '2026-02-15': '흰색', '2026-02-22': '보라색',
  '2026-03-01': '보라색', '2026-03-08': '보라색', '2026-03-15': '보라색', '2026-03-22': '보라색', '2026-03-29': '보라색',
  '2026-04-05': '흰색', '2026-04-12': '흰색', '2026-04-19': '흰색', '2026-04-26': '흰색',
  '2026-05-03': '흰색', '2026-05-10': '흰색', '2026-05-17': '흰색', '2026-05-24': '적색', '2026-05-31': '흰색',
  '2026-06-07': '녹색', '2026-06-14': '녹색', '2026-06-21': '녹색', '2026-06-28': '녹색',
  '2026-07-05': '녹색', '2026-07-12': '녹색', '2026-07-19': '녹색', '2026-07-26': '녹색',
  '2026-08-02': '녹색', '2026-08-09': '녹색', '2026-08-16': '녹색', '2026-08-23': '녹색', '2026-08-30': '녹색',
  '2026-09-06': '녹색', '2026-09-13': '녹색', '2026-09-20': '녹색', '2026-09-27': '녹색',
  '2026-10-04': '흰색', '2026-10-11': '녹색', '2026-10-18': '녹색', '2026-10-25': '녹색',
  '2026-11-01': '녹색', '2026-11-08': '녹색', '2026-11-15': '녹색', '2026-11-22': '흰색', '2026-11-29': '보라색',
  '2026-12-06': '보라색', '2026-12-13': '보라색', '2026-12-20': '보라색', '2026-12-27': '흰색'
});

/* ============================================================================
 * 1. 웹앱 JSON API 진입점
 *    화면은 { action, token, args: [...] } 를 POST(text/plain)로 보냅니다.
 *    action 이름은 원본 v1.32의 서버 함수 이름과 같습니다.
 * ========================================================================== */

const API_ACTIONS = Object.freeze({
  /* v1.32 원본 함수 (화면이 부르는 이름 그대로) */
  getBootstrapData: getBootstrapData,
  getDashboardWindow: getDashboardWindow,
  saveManagerRoster: saveManagerRoster,
  saveEvent: saveEvent,
  deleteEvent: deleteEvent,
  revertEventHistory: revertEventHistory,
  saveImportedEvents: saveImportedEvents,
  importPreparedChurchData: importPreparedChurchData,
  getBulletinPackage: getBulletinPackage,
  getMonthlyWorshipCalendar: getMonthlyWorshipCalendar,
  saveMonthlyAssignment: saveMonthlyAssignment,
  revertMonthlyAssignmentHistory: revertMonthlyAssignmentHistory,
  searchArchive: searchArchive,
  searchCalendarYear: searchCalendarYear,
  saveBulletinManager: saveBulletinManager,
  deleteBulletinManager: deleteBulletinManager,
  saveAnnualReminder: saveAnnualReminder,
  deleteAnnualReminder: deleteAnnualReminder,
  syncAnnualReminders: syncAnnualReminders,
  saveSettings: saveSettings,
  exportAppBackup: exportAppBackup,
  restoreAppBackup: restoreAppBackup,
  shareCalendar: shareCalendar,
  removeCalendarShare: removeCalendarShare,
  parsePdfUpload: parsePdfUpload,
  parseTextUpload: parseTextUpload,
  /* 이번 판에서 더한 API */
  'inbox.process': apiProcessInbox_,
  'inbox.upload': apiUploadInboxFile_,
  'inbox.summary': inboxSummary_,
  'settings.setFolder': apiSetInboxFolder_,
  'settings.setDatabase': apiSetDatabase_,
  'settings.serverInfo': apiServerInfo_
});

function doGet(e) {
  const params = (e && e.parameter) || {};
  const request = { action: params.action || 'ping' };
  if (params.token) request.token = params.token;
  if (params.args) {
    try { request.args = JSON.parse(params.args); } catch (error) { request.args = []; }
  }
  return handleApiRequest_(request);
}

function doPost(e) {
  let request = {};
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    request = JSON.parse(raw);
  } catch (error) {
    return jsonOutput_({ ok: false, code: 'BAD_REQUEST', error: '요청 본문이 올바른 JSON이 아닙니다.' });
  }
  return handleApiRequest_(request);
}

function handleApiRequest_(request) {
  const action = String((request && request.action) || '');
  if (action === 'ping') {
    return jsonOutput_({
      ok: true,
      data: {
        app: APP.NAME,
        version: APP.VERSION,
        time: nowIso_(),
        timezone: APP.TIME_ZONE,
        setupDone: !!currentDbId_()
      }
    });
  }
  if (isAuthThrottled_()) {
    return jsonOutput_({ ok: false, code: 'AUTH_LIMIT', error: '토큰 입력 실패가 너무 많습니다. 잠시 후 다시 시도하세요.' });
  }
  if (!verifyAdminToken_(request && request.token)) {
    noteAuthFailure_();
    return jsonOutput_({ ok: false, code: 'AUTH', error: '관리자 토큰이 올바르지 않습니다.' });
  }
  const handler = API_ACTIONS[action];
  if (!handler) {
    return jsonOutput_({ ok: false, code: 'UNKNOWN_ACTION', error: '알 수 없는 요청입니다: ' + action });
  }
  try {
    const args = Array.isArray(request.args) ? request.args : [];
    const data = handler.apply(null, args);
    return jsonOutput_({ ok: true, data: data });
  } catch (error) {
    const code = (error && error.code) || 'ERROR';
    const message = (error && error.message) || String(error);
    console.log('API 오류 [' + action + '] ' + code + ': ' + ((error && error.stack) || message));
    return jsonOutput_({ ok: false, code: code, error: message });
  }
}

function jsonOutput_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function adminToken_() {
  return PropertiesService.getScriptProperties().getProperty(APP.TOKEN_PROPERTY) || '';
}

function verifyAdminToken_(token) {
  const stored = adminToken_();
  if (!stored || typeof token !== 'string' || !token) return false;
  const a = String(token);
  const b = String(stored);
  let diff = a.length ^ b.length;
  const size = Math.max(a.length, b.length);
  for (let i = 0; i < size; i++) {
    diff |= (a.charCodeAt(i % a.length) || 0) ^ (b.charCodeAt(i % b.length) || 0);
  }
  return diff === 0;
}

function noteAuthFailure_() {
  try {
    const cache = CacheService.getScriptCache();
    const current = Number(cache.get('cah_auth_fail') || '0') + 1;
    cache.put('cah_auth_fail', String(current), APP.AUTH_FAIL_WINDOW_SEC);
  } catch (error) { /* 캐시를 못 쓰면 기록만 건너뜁니다. */ }
}

function isAuthThrottled_() {
  try {
    return Number(CacheService.getScriptCache().get('cah_auth_fail') || '0') > APP.AUTH_FAIL_LIMIT;
  } catch (error) {
    return false;
  }
}

/* ============================================================================
 * 2. 편집기에서 실행하는 운영 도구
 * ========================================================================== */

/** 최초 1회 실행합니다. 기존 스프레드시트·캘린더·폴더가 있으면 그대로 연결합니다. */
function firstSetup() {
  ensureSetup_();
  const summary = setupSummary_();
  console.log('===== 교회 행정 도우미 준비 완료 — 아래 값을 화면의 잠금 화면에 입력하세요 =====');
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

/** 현재 연결 정보와 관리자 토큰을 실행 로그에 출력합니다. */
function showSetupInfo() {
  ensureSetup_();
  const summary = setupSummary_();
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

/** 관리자 토큰을 새로 발급합니다. 기존 토큰은 즉시 무효가 됩니다. */
function resetAdminToken() {
  const token = generateAdminToken_();
  PropertiesService.getScriptProperties().setProperty(APP.TOKEN_PROPERTY, token);
  const summary = setupSummary_();
  console.log('새 관리자 토큰이 발급되었습니다. 화면 설정의 접속 정보에 새 토큰을 입력하세요.');
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

/** 일정관리 폴더를 10분마다(또는 지정한 분마다) 자동 처리하는 트리거를 등록합니다. */
function installInboxTrigger(minutes) {
  const allowed = [1, 5, 10, 15, 30];
  const every = allowed.indexOf(Number(minutes)) >= 0 ? Number(minutes) : 10;
  removeInboxTriggers();
  ScriptApp.newTrigger('processScheduleInboxFolder').timeBased().everyMinutes(every).create();
  console.log(every + '분마다 processScheduleInboxFolder를 실행하는 트리거를 등록했습니다.');
  return { ok: true, minutes: every };
}

/** 등록된 일정관리 자동 처리 트리거를 모두 제거합니다. */
function removeInboxTriggers() {
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'processScheduleInboxFolder') {
      ScriptApp.deleteTrigger(trigger);
      removed++;
    }
  });
  console.log('제거한 트리거 수: ' + removed);
  return { ok: true, removed: removed };
}

/**
 * 이미 쓰던 v1.32 스프레드시트를 그대로 연결합니다.
 * 편집기에 스프레드시트 URL이나 ID를 넣고 실행하면 CAH_DB_ID가 그 문서로 바뀝니다.
 * (기존 문서를 고치지 않고 그대로 읽고 씁니다. 화면 설정 탭에서도 같은 일을 할 수 있습니다.)
 */
function attachExistingDatabase(urlOrId) {
  const id = extractSpreadsheetId_(urlOrId);
  if (!id) {
    const hint = '스프레드시트 URL 또는 ID를 인수로 넣어 실행하세요. 예: attachExistingDatabase("https://docs.google.com/spreadsheets/d/…/edit")';
    console.log(hint);
    return { ok: false, message: hint };
  }
  const ss = SpreadsheetApp.openById(id);
  PropertiesService.getScriptProperties().setProperty(APP.DB_PROPERTY, id);
  ensureSchema_(ss);
  ensureSetupExtras_(ss);
  markSetupVerified_(id);
  const summary = setupSummary_();
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

function getBootstrapData() {
  ensureSetup_();
  try {
    ensureAnnualReminderEventsForYears_([new Date().getFullYear(), new Date().getFullYear() + 1]);
  } catch (error) {
    console.warn('연간 반복 알림 자동 생성 생략: ' + error.message);
  }
  const issueSunday = currentWeekSunday_(new Date());
  const allEvents = getAllEvents_().sort(sortEvents_);
  const report = buildBulletinPackage_(formatDate_(issueSunday), allEvents);
  // 저장된 일정을 잘라내지 않고 모두 돌려줍니다.
  // (예전에는 7일 전~120일 뒤 80건만 보내서 월간 달력·일정 목록이 비어 보였습니다.)
  const events = allEvents;
  const shares = getShares_();

  return {
    appName: APP.NAME,
    appVersion: APP.VERSION,
    serverTime: nowIso_(),
    timezone: APP.TIME_ZONE,
    setupDone: true,
    settings: getPublicSettings_(),
    nextIssueSunday: formatDate_(issueSunday),
    events: events,
    shares: shares,
    annualReminders: getAnnualReminderRulesPublic_(),
    inbox: inboxSummary_(),
    dashboard: {
      upcomingCount: events.filter(function (event) {
        return parseLocalDateTime_(event.start) >= startOfDay_(new Date());
      }).length,
      noticeCount: report.notices.length,
      assignmentCount: report.assignments.length,
      shareCount: shares.length
    }
  };
}

/** 한눈에 보기에서 선택한 주일을 시작으로 14일 동안의 일정을 모두 반환합니다. */
function getDashboardWindow(weekDateValue) {
  ensureSetup_();
  const parsed = parseDateOnly_(weekDateValue) || currentWeekSunday_(new Date());
  const start = startOfDay_(sundayOf_(parsed));
  const end = endOfDay_(addDays_(start, 13));
  const events = getAllEvents_().filter(function (event) {
    const eventStart = parseLocalDateTime_(event.start);
    const eventEnd = parseLocalDateTime_(event.end || event.start) || eventStart;
    return eventStart && eventEnd && eventStart <= end && eventEnd >= start;
  }).sort(sortEvents_);
  return {
    ok: true,
    startDate: formatDate_(start),
    endDate: formatDate_(end),
    events: events,
    count: events.length
  };
}

/**
 * 주보 담당자를 한 번만 등록해 두면 시작 주일부터 매주 순서대로 자동 배정합니다.
 * 한 명만 등록하면 매주 같은 담당자가 표시됩니다.
 */
function saveManagerRoster(input) {
  ensureSetup_();
  const startWeek = formatDate_(sundayOf_(parseDateOnly_(input && input.startWeek) || currentWeekSunday_(new Date())));
  const people = Array.isArray(input && input.people) ? input.people : [];
  const normalized = people.map(function (item) {
    return {
      manager: cleanText_(item && item.manager, 80),
      assistant: cleanText_(item && item.assistant, 80),
      note: cleanText_(item && item.note, 300)
    };
  }).filter(function (item) { return item.manager; });
  if (!normalized.length) throw new Error('주보 담당자를 한 명 이상 입력해 주세요.');
  if (normalized.length > 30) throw new Error('주보 담당자는 최대 30명까지 등록할 수 있습니다.');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = getSheet_(APP.SHEETS.MANAGER_ROSTER);
    if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, APP.MANAGER_ROSTER_HEADERS.length).clearContent();
    const now = nowIso_();
    const rows = normalized.map(function (item, index) {
      return [index + 1, item.manager, item.assistant, item.note, startWeek, true, now];
    });
    sheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
    SpreadsheetApp.flush();
    return {
      ok: true,
      roster: getManagerRoster_(),
      managers: getComputedManagers_(currentWeekSunday_(new Date()), 16),
      message: normalized.length === 1
        ? normalized[0].manager + ' 담당자가 매주 자동 표시되도록 저장되었습니다.'
        : normalized.length + '명의 주보 담당 순번이 저장되었습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

function saveEvent(input) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    ensureSetup_();
    const saveContext = {
      trackHistory: true,
      changeReason: cleanText_(input && input.changeReason, 500)
    };
    const saved = saveEventUnlocked_(input || {}, saveContext);
    if (saveContext.change) {
      appendAssignmentHistory_({
        eventId: saved.id,
        weekDate: formatDate_(sundayOf_(parseLocalDateTime_(saved.start))),
        displayDate: String(saved.start || '').slice(0, 10),
        service: '일정',
        role: saveContext.change.fields.join(', '),
        beforeValue: saveContext.change.beforeValue,
        afterValue: saveContext.change.afterValue,
        reason: saveContext.changeReason,
        beforeSnapshot: saveContext.previous,
        afterSnapshot: saved
      });
    }
    SpreadsheetApp.flush();
    invalidateMonthCalendarCacheForEvents_([saveContext.previous, saved]);
    if (hasWorshipAssignments_(saved.assignments)) {
      syncWorshipWeekCalendar_(sundayOf_(parseLocalDateTime_(saved.start)), getAllEvents_());
    }
    return {
      ok: true,
      event: saved,
      message: saveContext.change
        ? '일정을 수정하고 변경 이력을 남겼습니다.'
        : '일정이 저장되고 Google 캘린더에 반영되었습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

/** 일정 수정 이력의 수정 전 상태로 되돌리고, 되돌린 작업도 새 이력으로 남깁니다. */
function revertEventHistory(historyId) {
  ensureSetup_();
  const id = cleanText_(historyId, 100);
  if (!id) throw new Error('되돌릴 수정 이력을 찾지 못했습니다.');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const history = getAssignmentHistories_().find(function (item) {
      return item.id === id && item.service === '일정' && item.eventId;
    });
    if (!history) throw new Error('되돌릴 일정 이력을 찾지 못했습니다. 달력을 다시 불러와 주세요.');
    const events = getAllEvents_();
    const current = events.find(function (event) { return event.id === history.eventId; });
    if (!current) throw new Error('되돌릴 원본 일정이 없습니다.');

    const restored = history.beforeSnapshot
      ? Object.assign({}, history.beforeSnapshot)
      : restoreEventFromHistorySummary_(current, history.beforeValue);
    restored.id = current.id;
    const saveContext = {
      trackHistory: true,
      changeReason: '수정 이력에서 되돌림 · ' + (history.modifiedAt || history.id)
    };
    const saved = saveEventUnlocked_(restored, saveContext);
    if (!saveContext.change) {
      return { ok: true, unchanged: true, event: saved, message: '현재 일정이 이미 선택한 수정 전 내용과 같습니다.' };
    }
    appendAssignmentHistory_({
      eventId: saved.id,
      weekDate: formatDate_(sundayOf_(parseLocalDateTime_(saved.start))),
      displayDate: String(saved.start || '').slice(0, 10),
      service: '일정',
      role: saveContext.change.fields.join(', '),
      beforeValue: saveContext.change.beforeValue,
      afterValue: saveContext.change.afterValue,
      reason: saveContext.changeReason,
      beforeSnapshot: saveContext.previous,
      afterSnapshot: saved
    });
    SpreadsheetApp.flush();
    invalidateMonthCalendarCacheForEvents_([current, saved]);
    if (hasWorshipAssignments_(saved.assignments)) {
      syncWorshipWeekCalendar_(sundayOf_(parseLocalDateTime_(saved.start)), getAllEvents_());
    }
    return { ok: true, event: saved, message: '일정을 선택한 수정 전 내용으로 되돌리고 이력에 기록했습니다.' };
  } finally {
    lock.releaseLock();
  }
}

function saveImportedEvents(items) {
  if (!Array.isArray(items) || !items.length) throw new Error('저장할 일정이 없습니다.');
  if (items.length > 150) throw new Error('한 번에 최대 150개의 일정을 저장할 수 있습니다.');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    ensureSetup_();
    const knownEvents = getAllEvents_();
    removeLegacyVehicleScheduleEventsForRoster_(items, knownEvents);
    const saved = items.map(function (item) {
      const prepared = prepareImportedEvent_(item || {}, knownEvents);
      const result = saveEventUnlocked_(prepared);
      const knownIndex = knownEvents.findIndex(function (event) { return event.id === result.id; });
      if (knownIndex >= 0) knownEvents[knownIndex] = result;
      else knownEvents.push(result);
      return result;
    });
    SpreadsheetApp.flush();
    invalidateMonthCalendarCacheForEvents_(saved);
    syncWorshipWeeksForEvents_(saved);
    return { ok: true, count: saved.length, events: saved, message: saved.length + '개 자료를 추가하거나 최신 내용으로 갱신했습니다.' };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 기존 버전에서 별도 '봉사 일정'으로 저장된 월간 설교표의 차량 담당자를
 * 같은 표를 다시 가져올 때 해당 날짜의 예배 담당자로 자동 정리합니다.
 * 사용자가 직접 만든 일정은 건드리지 않습니다.
 */
function removeLegacyVehicleScheduleEventsForRoster_(items, knownEvents) {
  const targetDates = {};
  (items || []).forEach(function (item) {
    if (item.importMode !== 'sermon_roster_assignments') return;
    const hasVehicle = (item.assignments || []).some(function (assignment) {
      return /^(?:수요예배|금요기도회)\s*차량운행$/.test(String(assignment && assignment.role || ''));
    });
    if (hasVehicle && item.startDate) targetDates[normalizeDateCell_(item.startDate)] = true;
  });
  if (!Object.keys(targetDates).length) return;

  const legacy = (knownEvents || []).filter(function (event) {
    const dateKey = normalizeDateCell_(String(event.start || '').slice(0, 10));
    return targetDates[dateKey] &&
      /^FILE-/.test(String(event.id || '')) &&
      /^차량운행\s*담당\s*[:：]/.test(String(event.title || '')) &&
      /월간\s*사회·설교담당표의\s*차량\s*운행\s*담당자/.test(String(event.description || ''));
  });
  if (!legacy.length) return;

  const legacyIds = {};
  legacy.forEach(function (event) { legacyIds[event.id] = event; });
  const sheet = getSheet_(APP.SHEETS.EVENTS);
  const values = sheet.getDataRange().getDisplayValues();
  for (let rowIndex = values.length - 1; rowIndex >= 1; rowIndex--) {
    const event = legacyIds[values[rowIndex][0]];
    if (!event) continue;
    const calendarEventId = values[rowIndex][12];
    if (calendarEventId) {
      try { calEventRemove_(calendarEventId); }
      catch (error) { console.warn('기존 차량운행 일정의 캘린더 정리 생략: ' + error.message); }
    }
    sheet.deleteRow(rowIndex + 1);
  }
  for (let index = knownEvents.length - 1; index >= 0; index--) {
    if (legacyIds[knownEvents[index].id]) knownEvents.splice(index, 1);
  }
  invalidateMonthCalendarCacheForEvents_(legacy);
}

/**
 * 이 대화에서 분석해 드린 자료 묶음을 같은 ID 기준으로 추가·교체합니다.
 * 같은 주의 자료를 다시 가져오면 중복 생성하지 않고 기존 일정과 임사자를 갱신합니다.
 */
function importPreparedChurchData(payload) {
  ensureSetup_();
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload); }
    catch (error) { throw new Error('분석 자료 형식을 읽을 수 없습니다. 전달받은 전체 내용을 다시 붙여 넣어 주세요.'); }
  }
  const items = Array.isArray(data) ? data : (data && data.events);
  if (!Array.isArray(items) || !items.length) throw new Error('가져올 분석 자료가 없습니다.');
  if (items.length > 250) throw new Error('한 번에 최대 250개의 분석 자료를 가져올 수 있습니다.');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const saved = items.map(function (item) { return saveEventUnlocked_(item || {}); });
    SpreadsheetApp.flush();
    invalidateMonthCalendarCacheForEvents_(saved);
    syncWorshipWeeksForEvents_(saved);
    return {
      ok: true,
      count: saved.length,
      message: saved.length + '건의 분석 자료를 추가하거나 최신 내용으로 갱신했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteEvent(input) {
  const eventId = typeof input === 'string'
    ? cleanText_(input, 100)
    : cleanText_(input && input.eventId, 100);
  if (!eventId) throw new Error('삭제할 일정 ID가 없습니다.');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = getSheet_(APP.SHEETS.EVENTS);
    const values = sheet.getDataRange().getDisplayValues();
    for (let i = 1; i < values.length; i++) {
      if (values[i][0] === eventId) {
        const deletedEvent = eventFromRow_(values[i]);
        const deletedWeek = sundayOf_(parseLocalDateTime_(deletedEvent.start));
        const shouldSyncWorship = hasWorshipAssignments_(deletedEvent.assignments);
        const calendarEventId = values[i][12];
        if (calendarEventId) {
          try {
            calEventRemove_(calendarEventId);
          } catch (error) {
            console.warn('캘린더 일정 삭제 생략: ' + error.message);
          }
        }
        sheet.deleteRow(i + 1);
        SpreadsheetApp.flush();
        invalidateMonthCalendarCacheForEvents_([deletedEvent]);
        if (shouldSyncWorship) {
          syncWorshipWeekCalendar_(deletedWeek, getAllEvents_());
        }
        return {
          ok: true,
          deletedEventId: deletedEvent.id,
          deletedTitle: deletedEvent.title,
          message: '“' + deletedEvent.title + '” 일정이 삭제되고 Google 캘린더에도 반영되었습니다.'
        };
      }
    }
    throw new Error('일정을 찾을 수 없습니다. 화면을 새로고침해 주세요.');
  } finally {
    lock.releaseLock();
  }
}

function getBulletinPackage(issueSunday) {
  ensureSetup_();
  return buildBulletinPackage_(issueSunday);
}

/** 선택한 달의 교회 일정과 예배 임사자를 월간 달력으로 돌려줍니다. */
function getMonthlyWorshipCalendar(monthValue) {
  ensureSetup_();
  const month = normalizeMonth_(monthValue);
  try {
    ensureAnnualReminderEventsForYears_([month.year]);
  } catch (error) {
    console.warn(month.year + '년 반복 알림 생성 생략: ' + error.message);
  }
  const cache = CacheService.getScriptCache();
  const cacheKey = monthCalendarCacheKey_(month.key);
  const cached = cache.get(cacheKey);
  if (cached) {
    const result = JSON.parse(cached);
    result.syncWarning = '';
    return result;
  }

  const events = getAllEvents_();
  const seniorPastorName = getSetting_('seniorPastorName');
  const result = buildMonthlyWorshipCalendar_(month, events, seniorPastorName);

  try {
    cache.put(cacheKey, JSON.stringify(result), 60); // 60초 캐시
  } catch (ignore) {} // 데이터가 100KB 넘으면 캐시 저장 실패할 수 있음, 무시하고 진행

  result.syncWarning = '';
  return result;
}

/** 수정 직후 이전 캐시가 다시 보이지 않도록 해당 월과 인접 월의 월간 자료만 지웁니다. */
function invalidateMonthCalendarCacheForEvents_(items) {
  const list = Array.isArray(items) ? items : [items];
  const keys = {};
  list.forEach(function (item) {
    if (!item) return;
    const raw = typeof item === 'string' ? item : (item.start || item.startDate || item.date || '');
    const date = parseLocalDateTime_(raw);
    if (!date) return;
    for (let offset = -1; offset <= 1; offset++) {
      const monthDate = new Date(date.getFullYear(), date.getMonth() + offset, 1);
      keys[monthCalendarCacheKey_(monthDate.getFullYear() + '-' + pad2_(monthDate.getMonth() + 1))] = true;
    }
  });
  const cacheKeys = Object.keys(keys);
  if (cacheKeys.length) CacheService.getScriptCache().removeAll(cacheKeys);
}

function monthCalendarCacheKey_(monthKey) {
  return 'month-calendar-v7-' + monthKey;
}

function normalizeAltarColor_(value) {
  const text = String(value || '').replace(/\s+/g, '');
  if (/흰색|백색|white/i.test(text)) return '흰색';
  if (/녹색|초록|green/i.test(text)) return '녹색';
  if (/보라색|자색|purple|violet/i.test(text)) return '보라색';
  if (/적색|빨강|홍색|red/i.test(text)) return '적색';
  return '';
}

function altarColorForSunday_(records, sundayKey) {
  const explicit = (records || []).find(function (item) {
    return /제단\s*색|예전\s*색/.test(String(item && item.role || '')) && normalizeAltarColor_(item && item.name);
  });
  if (explicit) return normalizeAltarColor_(explicit.name);
  return normalizeAltarColor_(ALTAR_COLOR_BY_SUNDAY_2026[sundayKey]);
}

/** 월간 달력의 한 역할을 직접 수정하고 수정 전 내용을 이력으로 남깁니다. */
function saveMonthlyAssignment(input) {
  ensureSetup_();
  const displayDate = parseDateOnly_(input && input.date);
  if (!displayDate) throw new Error('수정할 날짜를 확인해 주세요.');

  const definition = findWorshipDefinition_(input && input.serviceKey, input && input.roleKey);
  if (!definition) throw new Error('수정할 예배 항목을 찾지 못했습니다. 화면을 새로고침해 주세요.');
  const isMonthlyFirstDawn = definition.service.key === 'monthly-first-dawn';
  const isVehicleAssignment = /^vehicle-/.test(definition.service.key);
  if (isMonthlyFirstDawn) {
    if (!isMonthlyFirstDawnDate_(displayDate)) throw new Error('선택한 날짜는 월삭새벽기도회 날짜가 아닙니다.');
  } else if (displayDate.getDay() !== definition.service.day) {
    throw new Error('선택한 날짜와 예배·차량운행 요일이 맞지 않습니다.');
  }

  const afterValue = cleanText_(input && input.value, 300);
  const changeReason = cleanText_(input && input.changeReason, 500);
  const weekDate = sundayOf_(displayDate);
  const weekKey = formatDate_(weekDate);
  const seniorPastorName = getSetting_('seniorPastorName');
  const targetKey = canonicalAssignmentKey_(definition.item.role);
  const isDateSpecificDawn = targetKey === canonicalAssignmentKey_('새벽기도회 설교');
  const isDateSpecific = isDateSpecificDawn || isMonthlyFirstDawn || isVehicleAssignment;
  const displayDateKey = formatDate_(displayDate);
  const storageDateKey = isDateSpecific ? displayDateKey : weekKey;
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const events = getAllEvents_();
    const records = collectWorshipRecordsForWeek_(weekDate, events);
    const current = assignmentMatchByRole_(records, definition.item.role, seniorPastorName, displayDateKey);
    const beforeValue = current.value;
    if (beforeValue === afterValue) {
      return {
        ok: true,
        unchanged: true,
        calendar: buildMonthlyWorshipCalendar_(normalizeMonth_(formatDate_(displayDate).slice(0, 7)), events, seniorPastorName),
        message: '변경된 내용이 없습니다.'
      };
    }
    let target = null;
    const requestedEventId = cleanText_(input && input.eventId, 80);
    if (requestedEventId) target = events.find(function (event) { return event.id === requestedEventId; }) || null;
    if (!target && current.eventId) target = events.find(function (event) { return event.id === current.eventId; }) || null;
    if (!target && isDateSpecific) {
      target = events.find(function (event) {
        return String(event.start || '').slice(0, 10) === storageDateKey && (event.assignments || []).some(function (item) {
          return canonicalAssignmentKey_(item.role) === targetKey;
        });
      }) || null;
    }
    if (!target) {
      target = events.find(function (event) {
        return String(event.start || '').slice(0, 10) === storageDateKey &&
          (hasWorshipAssignments_(event.assignments) || /주일예배|예배\s*임사자/.test(String(event.title || '')));
      }) || null;
    }
    if (!target) {
      const internalTitle = isMonthlyFirstDawn
        ? '월삭새벽기도회 담당자'
        : (isVehicleAssignment ? '차량운행 담당자' : (isDateSpecificDawn ? '새벽기도회 임사자' : '주일예배 임사자'));
      const internalCategory = isVehicleAssignment ? '봉사' : '예배';
      const internalDescription = isMonthlyFirstDawn
        ? '월간 캘린더에서 관리하는 월삭새벽기도회 주관·기도'
        : (isVehicleAssignment ? '월간 캘린더에서 별도로 관리하는 차량운행 담당자' : '월간 캘린더에서 직접 관리하는 예배 임사자');
      target = {
        id: (isMonthlyFirstDawn ? 'MONTH-FIRST-DAWN-' : (isVehicleAssignment ? 'MONTH-VEHICLE-' : 'MONTH-WORSHIP-')) + storageDateKey,
        title: internalTitle,
        startDate: storageDateKey,
        startTime: isMonthlyFirstDawn ? '05:00' : '09:00',
        endDate: storageDateKey,
        endTime: isMonthlyFirstDawn ? '06:00' : '10:00',
        allDay: isVehicleAssignment,
        startTimeEnabled: !isVehicleAssignment,
        endTimeEnabled: !isVehicleAssignment,
        category: internalCategory,
        location: isMonthlyFirstDawn ? '대예배실' : '',
        description: internalDescription,
        bulletinText: internalTitle,
        noticeLeadWeeks: 2,
        includeBulletin: false,
        assignments: []
      };
    }

    const assignments = (target.assignments || []).map(function (item) {
      return { role: item.role, name: item.name, note: item.note || '' };
    });
    preserveLegacyFridayHost_(assignments);
    let assignmentIndex = assignments.findIndex(function (item) {
      return canonicalAssignmentKey_(item.role) === targetKey;
    });
    if (targetKey === canonicalAssignmentKey_('금요기도회 주관')) {
      for (let i = assignments.length - 1; i >= 0; i--) {
        if (canonicalAssignmentKey_(assignments[i].role) === canonicalAssignmentKey_('금요기도회 기도') && /주관/.test(assignments[i].name || '')) {
          assignments.splice(i, 1);
        }
      }
      assignmentIndex = assignments.findIndex(function (item) {
        return canonicalAssignmentKey_(item.role) === targetKey;
      });
    }
    if (targetKey === canonicalAssignmentKey_('주일저녁예배 주관')) {
      target.description = updateSundayNightHostDescription_(target.description, afterValue);
    }
    if (afterValue) {
      const replacement = { role: definition.item.role, name: afterValue, note: '월간 캘린더에서 직접 수정' };
      if (assignmentIndex >= 0) assignments[assignmentIndex] = replacement;
      else assignments.push(replacement);
    } else if (assignmentIndex >= 0) {
      assignments.splice(assignmentIndex, 1);
    }
    target.assignments = assignments;

    const saved = saveEventUnlocked_(target);
    appendAssignmentHistory_({
      eventId: saved.id,
      weekDate: weekKey,
      displayDate: formatDate_(displayDate),
      service: definition.service.name,
      role: definition.item.role,
      beforeValue: beforeValue,
      afterValue: afterValue,
      reason: changeReason
    });
    SpreadsheetApp.flush();
    invalidateMonthCalendarCacheForEvents_([target, saved, formatDate_(displayDate)]);

    const refreshedEvents = events.slice();
    const savedIndex = refreshedEvents.findIndex(function (event) { return event.id === saved.id; });
    if (savedIndex >= 0) refreshedEvents[savedIndex] = saved;
    else refreshedEvents.push(saved);
    if (!isMonthlyFirstDawn && !isVehicleAssignment) {
      syncWorshipWeekCalendar_(weekDate, refreshedEvents, seniorPastorName);
    }
    const calendar = buildMonthlyWorshipCalendar_(normalizeMonth_(formatDate_(displayDate).slice(0, 7)), refreshedEvents, seniorPastorName);
    return {
      ok: true,
      event: saved,
      calendar: calendar,
      message: definition.service.name + ' ' + definition.item.label + ' 담당과 변경 이력을 저장했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

/** 이력 ID를 서버에서 다시 확인한 뒤 해당 임사자의 수정 전 값으로 되돌립니다. */
function revertMonthlyAssignmentHistory(input) {
  ensureSetup_();
  const historyId = cleanText_(input && input.historyId, 100);
  if (!historyId) throw new Error('되돌릴 임사자 이력을 확인해 주세요.');
  const history = getAssignmentHistories_().find(function (item) {
    return item.id === historyId && item.service !== '일정';
  });
  if (!history) throw new Error('되돌릴 임사자 이력을 찾지 못했습니다. 달력을 다시 불러와 주세요.');
  const definition = findWorshipDefinition_(input && input.serviceKey, input && input.roleKey);
  if (!definition || canonicalAssignmentKey_(definition.item.role) !== canonicalAssignmentKey_(history.role)) {
    throw new Error('선택한 이력과 임사자 항목이 일치하지 않습니다. 달력을 다시 불러와 주세요.');
  }
  const result = saveMonthlyAssignment(Object.assign({}, input || {}, {
    value: history.beforeValue || '',
    changeReason: '수정 이력에서 되돌림 · ' + (history.modifiedAt || history.id)
  }));
  if (!result.unchanged) result.message = definition.service.name + ' ' + definition.item.label + ' 담당자를 수정 전 내용으로 되돌렸습니다.';
  return result;
}

function buildMonthlyWorshipCalendar_(month, events, seniorPastorName) {
  const firstDay = new Date(month.year, month.month - 1, 1);
  const lastDay = new Date(month.year, month.month, 0);
  const gridStart = sundayOf_(firstDay);
  const gridEnd = addDays_(sundayOf_(lastDay), 6);
  const lastSunday = sundayOf_(lastDay);
  const nextMonthFirstDay = new Date(month.year, month.month, 1);
  const nextMonthFirstSunday = nextSunday_(nextMonthFirstDay);
  const nextMonthWeekKey = formatDate_(nextMonthFirstSunday);
  const nextMonthLabel = nextMonthFirstSunday.getFullYear() + '년 ' + (nextMonthFirstSunday.getMonth() + 1) + '월';
  const histories = getAssignmentHistories_();
  const historyMap = {};
  const eventHistoryMap = {};
  histories.forEach(function (item) {
    const key = item.weekDate + '|' + canonicalAssignmentKey_(item.role);
    if (!historyMap[key]) historyMap[key] = [];
    historyMap[key].push(item);
    if (item.service === '일정' && item.eventId) {
      if (!eventHistoryMap[item.eventId]) eventHistoryMap[item.eventId] = [];
      eventHistoryMap[item.eventId].push(item);
    }
  });

  // 같은 주 자료를 날짜마다 반복 검색하지 않고 주별로 한 번만 계산합니다.
  const recordsByWeek = {};
  function recordsForWeek(date) {
    const key = formatDate_(sundayOf_(date));
    if (!recordsByWeek[key]) recordsByWeek[key] = collectWorshipRecordsForWeek_(sundayOf_(date), events);
    return recordsByWeek[key];
  }

  // 날짜별 일정도 전체 목록을 한 번만 훑어 묶습니다.
  // 여러 날 이어지는 일정은 월간 달력에서 시작일부터 종료일까지 연결해 표시할 수 있도록
  // 달력 범위 안의 모든 날짜에 같은 일정 정보를 넣습니다.
  const eventsByDate = {};
  (events || []).forEach(function (event) {
    const startKey = String(event.start || '').slice(0, 10);
    const storedEndKey = String(event.end || event.start || '').slice(0, 10);
    const startDate = parseDateOnly_(startKey);
    const storedEndDate = parseDateOnly_(storedEndKey);
    if (!startDate) return;
    const endDate = storedEndDate && storedEndDate >= startDate ? storedEndDate : startDate;
    const endKey = formatDate_(endDate);
    const visibleStart = startDate < gridStart ? gridStart : startDate;
    const visibleEnd = endDate > gridEnd ? gridEnd : endDate;
    if (visibleStart > visibleEnd) return;
    const eventHistory = (eventHistoryMap[event.id] || []).slice(0, 20).map(publicHistory_);
    const calendarEvent = {
      id: event.id,
      title: event.title,
      start: event.start,
      end: event.end,
      allDay: event.allDay,
      startTimeEnabled: event.startTimeEnabled,
      endTimeEnabled: event.endTimeEnabled,
      category: event.category,
      location: event.location,
      description: event.description,
      bulletinText: event.bulletinText,
      noticeLeadWeeks: event.noticeLeadWeeks,
      includeBulletin: event.includeBulletin,
      assignments: event.assignments || [],
      edited: eventHistory.length > 0,
      historyCount: eventHistory.length,
      history: eventHistory,
      time: eventVisibleTimeLabel_(event),
      multiDay: startKey !== endKey,
      multiDayStartDate: startKey,
      multiDayEndDate: endKey
    };
    for (let eventDate = startOfDay_(visibleStart); eventDate <= visibleEnd; eventDate = addDays_(eventDate, 1)) {
      const dateKey = formatDate_(eventDate);
      if (!eventsByDate[dateKey]) eventsByDate[dateKey] = [];
      eventsByDate[dateKey].push(Object.assign({}, calendarEvent));
    }
  });

  const days = [];
  for (let date = startOfDay_(gridStart); date <= gridEnd; date = addDays_(date, 1)) {
    const dateKey = formatDate_(date);
    const weekKey = formatDate_(sundayOf_(date));
    const records = recordsForWeek(date);
    const isFirstSunday = date.getDay() === 0 && date.getMonth() === month.month - 1 && date.getDate() <= 7;
    const isLastSunday = dateKey === formatDate_(lastSunday);
    const serviceDefinitions = worshipServiceDefinitions_().filter(function (service) {
      return service.day === date.getDay();
    });
    if (isMonthlyFirstDawnDate_(date)) serviceDefinitions.push(monthlyFirstDawnServiceDefinition_());
    const services = serviceDefinitions.map(function (service) {
      return buildCalendarService_(service, records, seniorPastorName, dateKey, weekKey, historyMap);
    });
    const vehicles = vehicleServiceDefinitions_().filter(function (service) {
      return service.day === date.getDay();
    }).map(function (service) {
      return buildCalendarService_(service, records, seniorPastorName, dateKey, weekKey, historyMap);
    });
    days.push({
      date: dateKey,
      day: date.getDate(),
      weekday: date.getDay(),
      inMonth: date.getMonth() === month.month - 1,
      today: dateKey === formatDate_(new Date()),
      altarColor: date.getDay() === 0 ? altarColorForSunday_(records, dateKey) : '',
      services: services,
      vehicles: vehicles,
      committees: isFirstSunday ? buildMonthlyCommittees_(records, weekKey, historyMap, dateKey) : [],
      nextMonthCommittees: isLastSunday ? buildMonthlyCommittees_(recordsForWeek(nextMonthFirstSunday), nextMonthWeekKey, historyMap, nextMonthWeekKey) : [],
      nextMonthLabel: isLastSunday ? nextMonthLabel : '',
      events: eventsByDate[dateKey] || []
    });
  }
  return {
    ok: true,
    month: month.key,
    title: month.year + '년 ' + month.month + '월',
    days: days,
    updatedCount: histories.filter(function (item) {
      return item.displayDate >= formatDate_(firstDay) && item.displayDate <= formatDate_(lastDay);
    }).length
  };
}

/** 월삭새벽기도회는 매월 1일이며, 1일이 토요일이면 2일 주일로 옮깁니다. */
function monthlyFirstDawnDate_(year, month) {
  const date = new Date(year, month - 1, 1);
  if (date.getDay() === 6) date.setDate(2);
  return date;
}

function isMonthlyFirstDawnDate_(date) {
  if (!(date instanceof Date) || isNaN(date.getTime())) return false;
  return formatDate_(date) === formatDate_(monthlyFirstDawnDate_(date.getFullYear(), date.getMonth() + 1));
}

function isDateSpecificAssignmentRole_(role) {
  const key = canonicalAssignmentKey_(role);
  return key === canonicalAssignmentKey_('새벽기도회 설교') ||
    key === canonicalAssignmentKey_('월삭새벽기도회 주관') ||
    key === canonicalAssignmentKey_('월삭새벽기도회 기도') ||
    key === canonicalAssignmentKey_('수요예배 차량운행') ||
    key === canonicalAssignmentKey_('금요기도회 차량운행');
}

function buildCalendarService_(service, records, seniorPastorName, dateKey, weekKey, historyMap) {
  return {
    key: service.key,
    name: service.name,
    items: service.items.map(function (item) {
      const roleKey = canonicalAssignmentKey_(item.role);
      const matched = assignmentMatchByRole_(records, item.role, seniorPastorName, dateKey);
      const historyItems = historyMap[weekKey + '|' + roleKey] || [];
      const relevantHistory = isDateSpecificAssignmentRole_(item.role)
        ? historyItems.filter(function (history) { return history.displayDate === dateKey; })
        : historyItems;
      const itemHistory = relevantHistory.slice(0, 20).map(publicHistory_);
      return {
        key: item.key,
        role: item.role,
        label: item.label,
        value: matched.value,
        note: matched.note || '',
        eventId: matched.eventId,
        isDefault: matched.isDefault,
        edited: itemHistory.length > 0,
        historyCount: itemHistory.length,
        history: itemHistory
      };
    })
  };
}

function buildMonthlyCommittees_(records, weekKey, historyMap, editDate) {
  return monthlyCommitteeDefinitions_().map(function (group) {
    return {
      key: group.key,
      name: group.name,
      editDate: editDate,
      items: group.items.map(function (item) {
        const matched = assignmentMatchByRole_(records, item.role);
        const itemHistory = (historyMap[weekKey + '|' + canonicalAssignmentKey_(item.role)] || []).slice(0, 20).map(publicHistory_);
        return {
          key: item.key,
          role: item.role,
          label: item.label,
          value: matched.value,
          eventId: matched.eventId,
          editDate: editDate,
          edited: itemHistory.length > 0,
          historyCount: itemHistory.length,
          history: itemHistory
        };
      })
    };
  });
}

/** 화면에는 되돌리기에 필요한 이력 ID와 표시 내용만 보내 응답 크기를 작게 유지합니다. */
function publicHistory_(item) {
  return {
    id: item.id,
    eventId: item.eventId,
    weekDate: item.weekDate,
    displayDate: item.displayDate,
    service: item.service,
    role: item.role,
    beforeValue: item.beforeValue,
    afterValue: item.afterValue,
    modifiedAt: item.modifiedAt,
    reason: item.reason || ''
  };
}

function worshipServiceDefinitions_() {
  return [
    { key: 'sunday-dawn', day: 0, name: '새벽기도회', items: [
      { key: 'preacher', label: '설교자', role: '새벽기도회 설교' },
      { key: 'prayer', label: '기도', role: '새벽기도회 기도' }
    ] },
    { key: 'monday-dawn', day: 1, name: '새벽기도회', items: [
      { key: 'preacher', label: '설교자', role: '새벽기도회 설교' }
    ] },
    { key: 'tuesday-dawn', day: 2, name: '새벽기도회', items: [
      { key: 'preacher', label: '설교자', role: '새벽기도회 설교' }
    ] },
    { key: 'wednesday-dawn', day: 3, name: '새벽기도회', items: [
      { key: 'preacher', label: '설교자', role: '새벽기도회 설교' }
    ] },
    { key: 'thursday-dawn', day: 4, name: '새벽기도회', items: [
      { key: 'preacher', label: '설교자', role: '새벽기도회 설교' }
    ] },
    { key: 'friday-dawn', day: 5, name: '새벽기도회', items: [
      { key: 'preacher', label: '설교자', role: '새벽기도회 설교' }
    ] },
    { key: 'sunday-first', day: 0, name: '주일 1부', items: [
      { key: 'leader', label: '인도', role: '1부 인도' },
      { key: 'scripture', label: '성경봉독', role: '성경봉독 1부' },
      { key: 'preacher', label: '설교', role: '주일 1부 설교' }
    ] },
    { key: 'sunday-second', day: 0, name: '주일 2부', items: [
      { key: 'leader', label: '사회', role: '2부 사회' },
      { key: 'scripture', label: '성경봉독', role: '성경봉독 2부' },
      { key: 'preacher', label: '설교', role: '주일 2부 설교' }
    ] },
    { key: 'sunday-evening', day: 0, name: '주일저녁', items: [
      { key: 'theme', label: '주제', role: '주일저녁예배 주제' },
      { key: 'leader', label: '사회', role: '주일저녁예배 사회' },
      { key: 'prayer', label: '기도', role: '주일저녁예배 기도' },
      { key: 'scripture', label: '성경봉독', role: '주일저녁예배 성경봉독' },
      { key: 'preacher', label: '설교', role: '주일저녁예배 설교' },
      { key: 'host', label: '주관', role: '주일저녁예배 주관' }
    ] },
    { key: 'wednesday', day: 3, name: '수요예배', items: [
      { key: 'preacher', label: '설교자', role: '수요예배 설교' },
      { key: 'prayer', label: '기도', role: '수요예배 기도' }
    ] },
    { key: 'friday', day: 5, name: '금요기도회', items: [
      { key: 'preacher', label: '설교자', role: '금요기도회 설교' },
      { key: 'prayer', label: '기도', role: '금요기도회 기도' },
      { key: 'host', label: '주관', role: '금요기도회 주관' }
    ] }
  ];
}

function monthlyFirstDawnServiceDefinition_() {
  return { key: 'monthly-first-dawn', day: -1, name: '월삭새벽기도회', items: [
    { key: 'host', label: '주관', role: '월삭새벽기도회 주관' },
    { key: 'prayer', label: '기도', role: '월삭새벽기도회 기도' }
  ] };
}

function vehicleServiceDefinitions_() {
  return [
    { key: 'vehicle-wednesday', day: 3, name: '수요예배 차량운행', items: [
      { key: 'driver', label: '담당자', role: '수요예배 차량운행' }
    ] },
    { key: 'vehicle-friday', day: 5, name: '금요기도회 차량운행', items: [
      { key: 'driver', label: '담당자', role: '금요기도회 차량운행' }
    ] }
  ];
}

function monthlyCommitteeDefinitions_() {
  return [
    { key: 'guides', day: 0, name: '안내위원', items: [
      { key: 'first', label: '1부', role: '안내위원 1부' },
      { key: 'second', label: '2부', role: '안내위원 2부' }
    ] },
    { key: 'offering', day: 0, name: '헌금위원', items: [
      { key: 'first', label: '1부', role: '헌금위원 1부' },
      { key: 'second', label: '2부', role: '헌금위원 2부' }
    ] }
  ];
}

function findWorshipDefinition_(serviceKey, roleKey) {
  const services = worshipServiceDefinitions_()
    .concat([monthlyFirstDawnServiceDefinition_()])
    .concat(vehicleServiceDefinitions_())
    .concat(monthlyCommitteeDefinitions_());
  for (let i = 0; i < services.length; i++) {
    if (services[i].key !== serviceKey) continue;
    const item = services[i].items.find(function (entry) { return entry.key === roleKey; });
    if (item) return { service: services[i], item: item };
  }
  return null;
}

function worshipRoleKeys_() {
  const result = {};
  worshipServiceDefinitions_().forEach(function (service) {
    service.items.forEach(function (item) { result[canonicalAssignmentKey_(item.role)] = true; });
  });
  return result;
}

function hasWorshipAssignments_(items) {
  const keys = worshipRoleKeys_();
  return (items || []).some(function (item) { return !!keys[canonicalAssignmentKey_(item.role)]; });
}

function collectWorshipRecordsForWeek_(weekDate, events) {
  const weekStart = startOfDay_(sundayOf_(weekDate));
  const weekEnd = endOfDay_(addDays_(weekStart, 6));
  const records = [];
  (events || []).forEach(function (event) {
    const eventDate = parseLocalDateTime_(event.start);
    if (!eventDate || eventDate < weekStart || eventDate > weekEnd) return;
    const assignments = event.assignments || [];
    let hasSundayEveningHost = false;
    assignments.forEach(function (assignment) {
      if (!assignment) return;
      if (canonicalAssignmentKey_(assignment.role) === canonicalAssignmentKey_('주일저녁예배 주관')) {
        hasSundayEveningHost = true;
      }
      records.push({
        eventId: event.id,
        displayDate: formatDate_(eventDate),
        role: cleanText_(assignment.role, 80),
        name: cleanText_(assignment.name, 300),
        note: cleanText_(assignment.note, 160)
      });
    });
    // 이전 버전에서 가져온 연간 예배담당표는 '주일밤' 값이 설명에만 저장되어 있습니다.
    // 명시적인 주관 값이 없을 때만 설명의 값을 보완하여 수동 수정값을 우선합니다.
    if (!hasSundayEveningHost) {
      const sundayNightHost = sundayNightHostFromDescription_(event.description);
      if (sundayNightHost) {
        records.push({
          eventId: event.id,
          displayDate: formatDate_(eventDate),
          role: '주일저녁예배 주관',
          name: sundayNightHost,
          note: '2026년도 예배담당표 주일밤'
        });
      }
    }
  });
  return records;
}

function sundayNightHostFromDescription_(description) {
  const match = String(description || '').match(/주일\s*(?:저녁|밤)\s*[:：]\s*([^\/|\n]+)/);
  return cleanText_(match ? match[1] : '', 300);
}

function updateSundayNightHostDescription_(description, value) {
  let text = String(description || '')
    .replace(/\s*\/\s*주일\s*(?:저녁|밤)\s*[:：]\s*[^\/|\n]*/g, '')
    .replace(/주일\s*(?:저녁|밤)\s*[:：]\s*[^\/|\n]*/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const host = cleanText_(value, 300);
  if (host) text += (text ? ' / ' : '') + '주일저녁: ' + host;
  return cleanText_(text, 2000);
}

/**
 * 초기 연간표에서는 금요 주관이 '금요기도회 기도' 역할의 값으로 저장되어 있었습니다.
 * 기도자를 수정하기 전에 그 값을 별도의 주관 항목으로 복사하여 주관이 사라지지 않게 합니다.
 */
function preserveLegacyFridayHost_(assignments) {
  const prayerKey = canonicalAssignmentKey_('금요기도회 기도');
  const hostKey = canonicalAssignmentKey_('금요기도회 주관');
  const hasExplicitHost = (assignments || []).some(function (item) {
    return canonicalAssignmentKey_(item.role) === hostKey && cleanText_(item.name, 300);
  });
  if (hasExplicitHost) return assignments;
  const legacyHosts = (assignments || []).filter(function (item) {
    return canonicalAssignmentKey_(item.role) === prayerKey && /주관/.test(String(item.name || ''));
  }).map(function (item) { return cleanText_(item.name, 300); }).filter(Boolean);
  if (legacyHosts.length) {
    assignments.push({
      role: '금요기도회 주관',
      name: legacyHosts.filter(function (name, index, list) { return list.indexOf(name) === index; }).join(' · '),
      note: '기존 연간 예배담당표 주관 값 보존'
    });
  }
  return assignments;
}

function assignmentMatchByRole_(records, role, seniorPastorName, targetDate) {
  const key = canonicalAssignmentKey_(role);
  const targetDateKey = normalizeDateCell_(targetDate);
  const dateSpecificAssignment = isDateSpecificAssignmentRole_(role) && !!targetDateKey;
  const names = [];
  const notes = [];
  let eventId = '';
  let isDefault = false;
  (records || []).forEach(function (record) {
    if (canonicalAssignmentKey_(record.role) !== key || !record.name) return;
    if (dateSpecificAssignment && record.displayDate && record.displayDate !== targetDateKey) return;
    if (key === canonicalAssignmentKey_('금요기도회 기도') && /주관/.test(record.name)) return;
    if (!eventId) eventId = record.eventId || '';
    if (names.indexOf(record.name) === -1) names.push(record.name);
    if (dateSpecificAssignment && record.note && !/^월간\s*사회[·ㆍ\s]*설교담당표/.test(record.note) && notes.indexOf(record.note) === -1) {
      notes.push(record.note);
    }
  });
  // 이전 버전에서 차량 담당을 해당 주의 주일 자료에 저장한 경우도 그대로 보여줍니다.
  const vehicleRole = /^(?:수요예배|금요기도회)\s*차량운행$/.test(String(role || ''));
  if (!names.length && vehicleRole && targetDateKey) {
    const target = parseDateOnly_(targetDateKey);
    const legacySundayKey = target ? formatDate_(sundayOf_(target)) : '';
    (records || []).forEach(function (record) {
      if (canonicalAssignmentKey_(record.role) !== key || !record.name || record.displayDate !== legacySundayKey) return;
      if (!eventId) eventId = record.eventId || '';
      if (names.indexOf(record.name) === -1) names.push(record.name);
    });
  }
  if (!names.length && key === canonicalAssignmentKey_('금요기도회 주관')) {
    (records || []).forEach(function (record) {
      if (canonicalAssignmentKey_(record.role) !== canonicalAssignmentKey_('금요기도회 기도') || !/주관/.test(record.name || '')) return;
      if (!eventId) eventId = record.eventId || '';
      if (names.indexOf(record.name) === -1) names.push(record.name);
    });
  }
  const pastorName = cleanText_(seniorPastorName, 120);
  if (!names.length && pastorName && isSeniorPastorDefaultRole_(key)) {
    names.push(pastorName);
    isDefault = true;
  }
  return { value: names.join(' · '), note: notes.join(' · '), eventId: eventId, isDefault: isDefault };
}

function isSeniorPastorDefaultRole_(roleKey) {
  return [
    canonicalAssignmentKey_('주일 1부 설교'),
    canonicalAssignmentKey_('주일 2부 설교'),
    canonicalAssignmentKey_('수요예배 설교')
  ].indexOf(roleKey) >= 0;
}

function appendAssignmentHistory_(item) {
  getSheet_(APP.SHEETS.HISTORY).appendRow([
    Utilities.getUuid(), item.eventId || '', item.weekDate, item.displayDate,
    item.service, item.role, item.beforeValue || '', item.afterValue || '', nowIso_(), item.reason || '',
    item.beforeSnapshot ? JSON.stringify(item.beforeSnapshot) : '',
    item.afterSnapshot ? JSON.stringify(item.afterSnapshot) : ''
  ]);
}

function getAssignmentHistories_() {
  const values = getSheet_(APP.SHEETS.HISTORY).getDataRange().getDisplayValues();
  return values.slice(1).filter(function (row) { return row[0]; }).map(function (row) {
    return {
      id: row[0], eventId: row[1], weekDate: normalizeDateCell_(row[2]),
      displayDate: normalizeDateCell_(row[3]), service: row[4], role: row[5],
      beforeValue: row[6], afterValue: row[7], modifiedAt: row[8], reason: row[9] || '',
      beforeSnapshot: safeJsonObject_(row[10]), afterSnapshot: safeJsonObject_(row[11])
    };
  }).sort(function (a, b) { return String(b.modifiedAt).localeCompare(String(a.modifiedAt)); });
}

/** 이전 버전에서 저장한 사람이 읽는 이력 문구도 되돌릴 수 있게 현재 일정에 수정 전 필드만 덮어씁니다. */
function restoreEventFromHistorySummary_(current, summary) {
  const restored = Object.assign({}, current, {
    assignments: (current.assignments || []).map(function (item) {
      return { role: item.role, name: item.name, note: item.note || '' };
    })
  });
  String(summary || '').split(/\r?\n/).forEach(function (line) {
    const separator = line.indexOf(':');
    if (separator < 0) return;
    const label = line.slice(0, separator).trim();
    const rawValue = line.slice(separator + 1).trim();
    const value = rawValue === '없음' ? '' : rawValue;
    if (label === '일정명') restored.title = value;
    else if (label === '분류') restored.category = value;
    else if (label === '장소') restored.location = value;
    else if (label === '내부 메모') restored.description = value;
    else if (label === '주보 문구') restored.bulletinText = value;
    else if (label === '공지 시작') restored.noticeLeadWeeks = Number((value.match(/\d+/) || [2])[0]);
    else if (label === '주보 포함') restored.includeBulletin = value !== '제외';
    else if (label === '일시') applyEventHistoryDateTime_(restored, value);
    else if (label === '임사자') restored.assignments = parseAssignmentHistoryLabel_(value);
  });
  return restored;
}

function applyEventHistoryDateTime_(event, value) {
  const text = String(value || '');
  const dates = text.match(/\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?/g) || [];
  if (!dates.length) return;
  event.allDay = /종일/.test(text);
  const startTimeMatch = text.match(/시작\s+(\d{2}:\d{2})/);
  const endTimeMatch = text.match(/종료\s+(\d{2}:\d{2})/);
  const usesNewTimeLabel = !!(startTimeMatch || endTimeMatch);
  event.startTimeEnabled = event.allDay ? false : (usesNewTimeLabel ? !!startTimeMatch : true);
  event.endTimeEnabled = event.allDay ? false : (usesNewTimeLabel ? !!endTimeMatch : true);
  const startDate = dates[0].slice(0, 10);
  const endDate = (dates[1] || dates[0]).slice(0, 10);
  const legacyStartTime = String(dates[0]).match(/\s+(\d{2}:\d{2})$/);
  const legacyEndTime = String(dates[1] || dates[0]).match(/\s+(\d{2}:\d{2})$/);
  event.start = startDate + (event.allDay ? '' : 'T' + (startTimeMatch ? startTimeMatch[1] : (legacyStartTime ? legacyStartTime[1] : '00:00')));
  event.end = endDate + (event.allDay ? '' : 'T' + (endTimeMatch ? endTimeMatch[1] : (legacyEndTime ? legacyEndTime[1] : '23:59')));
}

function parseAssignmentHistoryLabel_(value) {
  if (!value || value === '없음') return [];
  return String(value).split(/\s+·\s+/).map(function (part) {
    const separator = part.indexOf(':');
    if (separator < 0) return null;
    const role = part.slice(0, separator).trim();
    let name = part.slice(separator + 1).trim();
    let note = '';
    const noteMatch = name.match(/\s+\(([^()]*)\)$/);
    if (noteMatch) {
      note = noteMatch[1];
      name = name.slice(0, noteMatch.index).trim();
    }
    return { role: role, name: name === '미정' ? '' : name, note: note };
  }).filter(Boolean);
}

function normalizeMonth_(value) {
  const text = String(value && value.month ? value.month : value || '').trim();
  const match = text.match(/^(20\d{2})-(1[0-2]|0?[1-9])/);
  const base = match ? new Date(Number(match[1]), Number(match[2]) - 1, 1) : new Date();
  return {
    year: base.getFullYear(),
    month: base.getMonth() + 1,
    key: base.getFullYear() + '-' + pad2_(base.getMonth() + 1)
  };
}

function syncWorshipCalendarMonth_(month, events, seniorPastorName) {
  const firstDay = new Date(month.year, month.month - 1, 1);
  const lastDay = new Date(month.year, month.month, 0);
  const gridStart = sundayOf_(firstDay);
  const gridEnd = sundayOf_(lastDay);
  for (let week = gridStart; week <= gridEnd; week = addDays_(week, 7)) {
    const records = collectWorshipRecordsForWeek_(week, events);
    if (cleanText_(seniorPastorName, 120) || records.some(function (record) { return !!worshipRoleKeys_()[canonicalAssignmentKey_(record.role)]; })) {
      syncWorshipWeekCalendar_(week, events, seniorPastorName);
    }
  }
}

function syncWorshipWeeksForEvents_(savedEvents) {
  const weekKeys = {};
  (savedEvents || []).forEach(function (event) {
    if (!hasWorshipAssignments_(event.assignments)) return;
    const date = parseLocalDateTime_(event.start);
    if (date) weekKeys[formatDate_(sundayOf_(date))] = true;
  });
  if (!Object.keys(weekKeys).length) return;
  const allEvents = getAllEvents_();
  const seniorPastorName = getSetting_('seniorPastorName');
  Object.keys(weekKeys).sort().forEach(function (weekKey) {
    syncWorshipWeekCalendar_(parseDateOnly_(weekKey), allEvents, seniorPastorName);
  });
}

function syncWorshipWeekCalendar_(weekDate, events, seniorPastorName) {
  const weekStart = sundayOf_(weekDate);
  const weekKey = formatDate_(weekStart);
  const records = collectWorshipRecordsForWeek_(weekStart, events);
  const pastorDefault = seniorPastorName === undefined ? getSetting_('seniorPastorName') : seniorPastorName;
  const definitions = worshipServiceDefinitions_();
  const dayKeys = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI'];
  const dayGroups = dayKeys.map(function (key, offset) {
    return { key: key, offset: offset, services: definitions.filter(function (service) { return service.day === offset; }) };
  }).filter(function (group) { return group.services.length; });
  const linkRows = getWorshipLinkRows_();

  dayGroups.forEach(function (group) {
    const linkKey = weekKey + '|' + group.key;
    const existingLink = linkRows[linkKey] || null;
    const displayDate = addDays_(weekStart, group.offset);
    const displayDateKey = formatDate_(displayDate);
    const hasValue = group.services.some(function (service) {
      return service.items.some(function (item) { return !!assignmentMatchByRole_(records, item.role, pastorDefault, displayDateKey).value; });
    });
    if (!hasValue && !existingLink) return;

    const lines = group.services.map(function (service) {
      return service.name + (service.name.indexOf('주일') === 0 ? ' - ' : ': ') + service.items.map(function (item) {
        return item.label + ':' + (assignmentMatchByRole_(records, item.role, pastorDefault, displayDateKey).value || '미정');
      }).join(', ');
    });
    const summary = lines.join(' / ');
    const description = lines.join('\n') + '\n\n[주보도우미 주간: ' + weekKey + ']';
    const sourceEvent = findWorshipSourceEvent_(displayDate, events);
    const payload = worshipCalendarPayload_(displayDate, summary, description, sourceEvent);
    const hash = sha256Text_(JSON.stringify(payload));
    let calendarEventId = existingLink && existingLink.calendarEventId
      ? existingLink.calendarEventId
      : (sourceEvent && sourceEvent.calendarEventId ? sourceEvent.calendarEventId : '');

    if (!calendarEventId || !existingLink || existingLink.hash !== hash) {
      let calendarEvent;
      if (calendarEventId) {
        try {
          calendarEvent = calEventUpdate_(calendarEventId, payload);
        } catch (error) {
          console.warn('예배 캘린더 업데이트 실패, 새 일정 생성: ' + error.message);
          calendarEvent = calEventInsert_(payload);
        }
      } else {
        calendarEvent = calEventInsert_(payload);
      }
      calendarEventId = calendarEvent.id;
    }
    upsertWorshipLink_({
      key: linkKey,
      weekDate: weekKey,
      displayDate: formatDate_(displayDate),
      dayKey: group.key,
      calendarEventId: calendarEventId,
      hash: hash
    });
  });
}

function findWorshipSourceEvent_(displayDate, events) {
  const dateKey = formatDate_(displayDate);
  return (events || []).find(function (event) {
    return String(event.start || '').slice(0, 10) === dateKey && hasWorshipAssignments_(event.assignments);
  }) || null;
}

function worshipCalendarPayload_(displayDate, summary, description, sourceEvent) {
  const payload = { summary: summary, description: description };
  if (sourceEvent) {
    payload.location = sourceEvent.location || '';
    if (sourceEvent.allDay || !eventTimeFlags_(sourceEvent).start || !eventTimeFlags_(sourceEvent).end) {
      payload.start = { date: formatDate_(displayDate) };
      payload.end = { date: formatDate_(addDays_(displayDate, 1)) };
    } else {
      const startTime = timeTextFromValue_(sourceEvent.start) || '09:00';
      const endTime = timeTextFromValue_(sourceEvent.end) || '12:30';
      payload.start = { dateTime: toRfc3339_(formatDate_(displayDate) + 'T' + startTime), timeZone: APP.TIME_ZONE };
      payload.end = { dateTime: toRfc3339_(formatDate_(displayDate) + 'T' + endTime), timeZone: APP.TIME_ZONE };
    }
  } else {
    payload.start = { date: formatDate_(displayDate) };
    payload.end = { date: formatDate_(addDays_(displayDate, 1)) };
  }
  return payload;
}

function getWorshipLinkRows_() {
  const sheet = getSheet_(APP.SHEETS.WORSHIP_LINKS);
  const values = sheet.getDataRange().getDisplayValues();
  const result = {};
  values.slice(1).forEach(function (row, index) {
    if (!row[0]) return;
    result[row[0]] = {
      rowNumber: index + 2,
      key: row[0],
      weekDate: normalizeDateCell_(row[1]),
      displayDate: normalizeDateCell_(row[2]),
      dayKey: row[3],
      calendarEventId: row[4],
      hash: row[5]
    };
  });
  return result;
}

function upsertWorshipLink_(item) {
  const sheet = getSheet_(APP.SHEETS.WORSHIP_LINKS);
  const existing = getWorshipLinkRows_()[item.key];
  const row = [item.key, item.weekDate, item.displayDate, item.dayKey, item.calendarEventId, item.hash, nowIso_()];
  if (existing) sheet.getRange(existing.rowNumber, 1, 1, row.length).setValues([row]);
  else sheet.appendRow(row);
}

function sha256Text_(value) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value || ''), Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/g, '');
}

/** 날짜 범위와 검색어로 과거·현재 자료를 찾습니다. */
function searchArchive(input) {
  ensureSetup_();
  const today = startOfDay_(new Date());
  const end = parseDateOnly_(input && input.endDate) || currentWeekSunday_(today);
  const start = parseDateOnly_(input && input.startDate) || addDays_(end, -90);
  if (end < start) throw new Error('검색 종료일은 시작일보다 빠를 수 없습니다.');
  if ((end.getTime() - start.getTime()) / 86400000 > 1095) throw new Error('한 번에 검색할 수 있는 기간은 최대 3년입니다.');
  const query = cleanText_(input && input.query, 120).toLowerCase();
  const items = getAllEvents_().filter(function (event) {
    const date = parseLocalDateTime_(event.start);
    if (!date || date < startOfDay_(start) || date > endOfDay_(end)) return false;
    if (!query) return true;
    const haystack = [event.title, event.category, event.location, event.description, event.bulletinText]
      .concat((event.assignments || []).map(function (item) { return [item.role, item.name, item.note].join(' '); }))
      .join(' ').toLowerCase();
    return haystack.indexOf(query) !== -1;
  }).sort(sortEvents_);
  return {
    ok: true,
    startDate: formatDate_(start),
    endDate: formatDate_(end),
    query: query,
    events: items.slice(0, 300),
    count: items.length,
    message: items.length + '건의 자료를 찾았습니다.'
  };
}

/** 선택한 한 해의 행사와 월간 캘린더 임사자를 한 번에 찾습니다. */
function searchCalendarYear(input) {
  ensureSetup_();
  const year = Math.floor(Number(input && input.year));
  if (!year || year < 2000 || year > 2099) throw new Error('검색할 연도를 확인해 주세요.');
  const query = cleanText_(input && input.query, 120).toLowerCase().trim();
  if (!query) throw new Error('찾을 내용을 입력해 주세요.');
  const terms = query.split(/\s+/).filter(String);
  const startKey = year + '-01-01';
  const endKey = year + '-12-31';
  const events = getAllEvents_();
  const seniorPastorName = getSetting_('seniorPastorName');
  const eventResults = [];
  const assignmentResults = [];
  const vehicleResults = [];

  function matches_(value) {
    const haystack = String(value || '').toLowerCase();
    return terms.every(function (term) { return haystack.indexOf(term) !== -1; });
  }

  events.forEach(function (event) {
    const dateKey = String(event.start || '').slice(0, 10);
    if (dateKey < startKey || dateKey > endKey) return;
    const compactTitle = String(event.title || '').replace(/\s+/g, '');
    const generatedWorshipEvent = /^MONTH-(?:WORSHIP|FIRST-DAWN|VEHICLE)-/.test(String(event.id || '')) || /^(?:주일)?예배임사자$/.test(compactTitle);
    if (generatedWorshipEvent) return;
    const haystack = [event.title, event.category, event.location, event.description, event.bulletinText].join(' ');
    if (!matches_(haystack)) return;
    eventResults.push({
      type: 'event',
      date: dateKey,
      id: event.id,
      title: event.title,
      start: event.start,
      end: event.end,
      allDay: event.allDay,
      startTimeEnabled: event.startTimeEnabled,
      endTimeEnabled: event.endTimeEnabled,
      category: event.category || '',
      location: event.location || '',
      detail: event.bulletinText || event.description || ''
    });
  });

  function addAssignmentMatches_(displayDate, service, records, resultType) {
    const dateKey = formatDate_(displayDate);
    service.items.forEach(function (item) {
      const matched = assignmentMatchByRole_(records, item.role, seniorPastorName, dateKey);
      if (!matched.value) return;
      const haystack = [service.name, item.label, item.role, matched.value].join(' ');
      if (!matches_(haystack)) return;
      const matchedResult = {
        type: resultType || 'assignment',
        date: dateKey,
        service: service.name,
        role: item.label,
        roleName: item.role,
        value: matched.value,
        eventId: matched.eventId || '',
        isDefault: !!matched.isDefault
      };
      if (matchedResult.type === 'vehicle') vehicleResults.push(matchedResult);
      else assignmentResults.push(matchedResult);
    });
  }

  const yearStart = new Date(year, 0, 1);
  const yearEnd = new Date(year, 11, 31);
  for (let week = sundayOf_(yearStart); week <= yearEnd; week = addDays_(week, 7)) {
    const records = collectWorshipRecordsForWeek_(week, events);
    worshipServiceDefinitions_().forEach(function (service) {
      const displayDate = addDays_(week, service.day);
      if (displayDate.getFullYear() === year) addAssignmentMatches_(displayDate, service, records);
    });
    for (let cursor = startOfDay_(week); cursor <= endOfDay_(addDays_(week, 6)); cursor = addDays_(cursor, 1)) {
      if (cursor.getFullYear() === year && isMonthlyFirstDawnDate_(cursor)) {
        addAssignmentMatches_(cursor, monthlyFirstDawnServiceDefinition_(), records, 'assignment');
      }
    }
    vehicleServiceDefinitions_().forEach(function (service) {
      const displayDate = addDays_(week, service.day);
      if (displayDate.getFullYear() === year) addAssignmentMatches_(displayDate, service, records, 'vehicle');
    });
    if (week.getFullYear() === year && week.getDate() <= 7) {
      monthlyCommitteeDefinitions_().forEach(function (service) {
        addAssignmentMatches_(week, service, records);
      });
    }
  }

  const results = eventResults.concat(assignmentResults, vehicleResults).sort(function (a, b) {
    return a.date.localeCompare(b.date) || a.type.localeCompare(b.type) || String(a.title || a.service || '').localeCompare(String(b.title || b.service || ''), 'ko');
  });
  return {
    ok: true,
    year: year,
    query: query,
    eventCount: eventResults.length,
    assignmentCount: assignmentResults.length,
    vehicleCount: vehicleResults.length,
    count: results.length,
    truncated: results.length > 500,
    results: results.slice(0, 500),
    message: year + '년에서 행사 ' + eventResults.length + '건, 임사자 ' + assignmentResults.length + '건, 차량운행 ' + vehicleResults.length + '건을 찾았습니다.'
  };
}

function saveBulletinManager(input) {
  const week = sundayOf_(parseDateOnly_(input && input.weekDate));
  if (!week) throw new Error('주보 발행 주일을 선택해 주세요.');
  const manager = cleanText_(input.manager, 80);
  if (!manager) throw new Error('담당자 이름을 입력해 주세요.');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = getSheet_(APP.SHEETS.MANAGERS);
    const key = formatDate_(week);
    const rows = sheet.getDataRange().getDisplayValues();
    const row = [
      key,
      manager,
      cleanText_(input.assistant, 80),
      cleanText_(input.note, 300),
      nowIso_()
    ];
    let rowNumber = 0;
    for (let i = 1; i < rows.length; i++) {
      if (normalizeDateCell_(rows[i][0]) === key) {
        rowNumber = i + 1;
        break;
      }
    }
    if (rowNumber) sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    SpreadsheetApp.flush();
    return { ok: true, managers: getManagers_(), message: '주보 담당자가 저장되었습니다.' };
  } finally {
    lock.releaseLock();
  }
}

function deleteBulletinManager(weekDate) {
  const key = formatDate_(sundayOf_(parseDateOnly_(weekDate)));
  const sheet = getSheet_(APP.SHEETS.MANAGERS);
  const rows = sheet.getDataRange().getDisplayValues();
  for (let i = 1; i < rows.length; i++) {
    if (normalizeDateCell_(rows[i][0]) === key) {
      sheet.deleteRow(i + 1);
      return { ok: true, managers: getManagers_(), message: '담당자 일정이 삭제되었습니다.' };
    }
  }
  throw new Error('삭제할 담당자 일정을 찾지 못했습니다.');
}

// -----------------------------------------------------------------------------
// 연간 반복 준비 알림
// -----------------------------------------------------------------------------

function saveAnnualReminder(input) {
  ensureSetup_();
  const rule = normalizeAnnualReminderInput_(input || {});
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = getSheet_(APP.SHEETS.ANNUAL_REMINDERS);
    const rows = sheet.getDataRange().getDisplayValues();
    let rowNumber = 0;
    let createdAt = nowIso_();
    if (rule.id) {
      for (let i = 1; i < rows.length; i++) {
        if (rows[i][0] === rule.id) {
          rowNumber = i + 1;
          createdAt = rows[i][17] || createdAt;
          break;
        }
      }
    }
    if (!rule.id) rule.id = Utilities.getUuid();
    const row = annualReminderToRow_(rule, createdAt, nowIso_());
    if (rowNumber) sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);

    const year = new Date().getFullYear();
    const rebuildYears = [year - 1, year, year + 1, year + 2];
    invalidateAnnualReminderEnsureCache_(rebuildYears);
    rebuildAnnualRuleEventsUnlocked_(rule.id, rebuildYears);
    markAnnualReminderYearsEnsured_(rebuildYears);
    SpreadsheetApp.flush();
    return {
      ok: true,
      annualReminders: getAnnualReminderRulesPublic_(),
      message: '연간 알림 규칙을 저장하고 앞으로의 일정에 반영했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteAnnualReminder(ruleId) {
  ensureSetup_();
  const id = cleanText_(ruleId, 80);
  if (!id) throw new Error('삭제할 연간 알림을 찾지 못했습니다.');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = getSheet_(APP.SHEETS.ANNUAL_REMINDERS);
    const rows = sheet.getDataRange().getDisplayValues();
    let deleted = false;
    for (let i = rows.length - 1; i >= 1; i--) {
      if (rows[i][0] === id) {
        sheet.deleteRow(i + 1);
        deleted = true;
      }
    }
    if (!deleted) throw new Error('삭제할 연간 알림 규칙이 없습니다.');
    deleteAnnualGeneratedEventsUnlocked_(id);
    invalidateAnnualReminderEnsureCache_();
    SpreadsheetApp.flush();
    return {
      ok: true,
      annualReminders: getAnnualReminderRulesPublic_(),
      message: '연간 알림 규칙과 자동 생성 일정을 삭제했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

function syncAnnualReminders() {
  ensureSetup_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const rebuildYears = currentAnnualReminderYears_();
    invalidateAnnualReminderEnsureCache_(rebuildYears);
    deleteAnnualGeneratedEventsUnlocked_('');
    const saved = ensureAnnualReminderEventsForYearsUnlocked_(rebuildYears);
    markAnnualReminderYearsEnsured_(rebuildYears);
    SpreadsheetApp.flush();
    return {
      ok: true,
      count: saved.length,
      annualReminders: getAnnualReminderRulesPublic_(),
      message: '연간 알림 일정을 다시 계산하여 Google 캘린더에 반영했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

function getAnnualReminderRules_() {
  const values = getSheet_(APP.SHEETS.ANNUAL_REMINDERS).getDataRange().getDisplayValues();
  return values.slice(1).filter(function (row) { return row[0]; }).map(annualReminderFromRow_);
}

function getAnnualReminderRulesPublic_() {
  const today = startOfDay_(new Date());
  const thisYear = today.getFullYear();
  return getAnnualReminderRules_().map(function (rule) {
    let next = null;
    let resolutionError = '';
    try {
      for (let year = thisYear - 1; year <= thisYear + 2 && !next; year++) {
        const items = buildAnnualReminderOccurrencesForRule_(rule, year);
        next = items.find(function (item) { return item.date >= formatDate_(today); }) || null;
      }
    } catch (error) {
      resolutionError = error.message;
    }
    return Object.assign({}, rule, {
      nextReminderDate: next ? next.date : '',
      nextAnchorDate: next ? next.anchorDate : '',
      resolutionError: resolutionError
    });
  });
}

function annualReminderFromRow_(row) {
  return {
    id: row[0],
    title: row[1],
    anchorName: row[2],
    anchorType: row[3] || 'fixed',
    month: Number(row[4]) || 1,
    day: Number(row[5]) || 1,
    week: Number(row[6]) || 1,
    weekday: row[7] === '' ? 0 : Number(row[7]),
    easterOffsetDays: Number(row[8]) || 0,
    manualAnchorDate: normalizeDateCell_(row[9]),
    leadValue: Math.max(0, Number(row[10]) || 0),
    leadUnit: row[11] === 'days' ? 'days' : 'weeks',
    reminderWeekday: row[12] === '' ? '' : Number(row[12]),
    repeatIntervalDays: Math.max(0, Number(row[13]) || 0),
    reminderTime: normalizeTime_(row[14]) || '09:00',
    enabled: toBoolean_(row[15]),
    note: row[16] || '',
    createdAt: row[17] || '',
    modifiedAt: row[18] || ''
  };
}

function annualReminderToRow_(rule, createdAt, modifiedAt) {
  return [
    rule.id, rule.title, rule.anchorName, rule.anchorType, rule.month, rule.day,
    rule.week, rule.weekday, rule.easterOffsetDays, rule.manualAnchorDate,
    rule.leadValue, rule.leadUnit, rule.reminderWeekday, rule.repeatIntervalDays,
    rule.reminderTime, rule.enabled, rule.note, createdAt, modifiedAt
  ];
}

function normalizeAnnualReminderInput_(input) {
  const title = cleanText_(input.title, 120);
  if (!title) throw new Error('알림 내용을 입력해 주세요.');
  const anchorName = cleanText_(input.anchorName, 120);
  if (!anchorName) throw new Error('기준 행사명을 입력해 주세요.');
  const allowedTypes = ['fixed', 'nth_weekday', 'easter_offset', 'korean_holiday', 'manual'];
  const anchorType = allowedTypes.indexOf(input.anchorType) >= 0 ? input.anchorType : 'fixed';
  const month = clamp_(Number(input.month) || 1, 1, 12);
  const day = clamp_(Number(input.day) || 1, 1, 31);
  const week = clamp_(Number(input.week) || 1, 1, 5);
  const weekday = clamp_(Number(input.weekday) || 0, 0, 6);
  const manualAnchorDate = normalizeDateCell_(input.manualAnchorDate);
  if (anchorType === 'manual' && !/^\d{4}-\d{2}-\d{2}$/.test(manualAnchorDate)) {
    throw new Error('직접 지정할 기준 날짜를 선택해 주세요.');
  }
  const leadUnit = input.leadUnit === 'days' ? 'days' : 'weeks';
  const leadValue = clamp_(Number(input.leadValue) || 0, 0, leadUnit === 'weeks' ? 52 : 365);
  const rawReminderWeekday = input.reminderWeekday;
  const reminderWeekday = rawReminderWeekday === '' || rawReminderWeekday == null
    ? ''
    : clamp_(Number(rawReminderWeekday), 0, 6);
  const repeatIntervalDays = clamp_(Number(input.repeatIntervalDays) || 0, 0, 365);
  const reminderTime = normalizeTime_(input.reminderTime) || '09:00';
  return {
    id: cleanText_(input.id, 80),
    title: title,
    anchorName: anchorName,
    anchorType: anchorType,
    month: month,
    day: day,
    week: week,
    weekday: weekday,
    easterOffsetDays: clamp_(Number(input.easterOffsetDays) || 0, -365, 365),
    manualAnchorDate: manualAnchorDate,
    leadValue: leadValue,
    leadUnit: leadUnit,
    reminderWeekday: reminderWeekday,
    repeatIntervalDays: repeatIntervalDays,
    reminderTime: reminderTime,
    enabled: input.enabled === undefined ? true : toBoolean_(input.enabled),
    note: cleanText_(input.note, 500)
  };
}

const ANNUAL_REMINDER_ENSURE_CACHE_TTL_SEC = 21600; // 6시간

function annualReminderEnsureCacheKey_(year) {
  return 'cah_annual_reminder_ok_v1_' + String(year);
}

function currentAnnualReminderYears_() {
  const year = new Date().getFullYear();
  return [year - 1, year, year + 1, year + 2];
}

/** 규칙이 바뀌면 다음 요청에서 다시 시트를 검사하도록 연도 캐시를 지웁니다. */
function invalidateAnnualReminderEnsureCache_(years) {
  const list = Array.isArray(years) && years.length ? years : currentAnnualReminderYears_();
  try {
    const keys = list.map(function (year) { return annualReminderEnsureCacheKey_(Number(year)); });
    if (keys.length) CacheService.getScriptCache().removeAll(keys);
  } catch (error) { /* 캐시를 못 쓰면 다음 호출이 다시 검사합니다. */ }
}

function markAnnualReminderYearsEnsured_(years) {
  try {
    const cache = CacheService.getScriptCache();
    (years || []).map(Number).forEach(function (year) {
      if (year >= 2000 && year <= 2099) cache.put(annualReminderEnsureCacheKey_(year), '1', ANNUAL_REMINDER_ENSURE_CACHE_TTL_SEC);
    });
  } catch (error) { /* 캐시를 못 쓰면 다음 호출이 다시 검사합니다. */ }
}

function pendingAnnualReminderYears_(validYears) {
  try {
    const cache = CacheService.getScriptCache();
    return validYears.filter(function (year) { return !cache.get(annualReminderEnsureCacheKey_(year)); });
  } catch (error) {
    return validYears;
  }
}

function ensureAnnualReminderEventsForYears_(years) {
  const validYears = (years || []).map(Number).filter(function (year, index, list) {
    return year >= 2000 && year <= 2099 && list.indexOf(year) === index;
  });
  if (!validYears.length) return [];
  // 최근 6시간 안에 이미 확인한 연도는 시트를 다시 읽지 않고 건너뜁니다.
  if (!pendingAnnualReminderYears_(validYears).length) return [];
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return [];
  try {
    const pendingYears = pendingAnnualReminderYears_(validYears);
    if (!pendingYears.length) return [];
    const saved = ensureAnnualReminderEventsForYearsUnlocked_(pendingYears);
    markAnnualReminderYearsEnsured_(pendingYears);
    return saved;
  } finally {
    lock.releaseLock();
  }
}

function ensureAnnualReminderEventsForYearsUnlocked_(years) {
  const validYears = (years || []).map(Number).filter(function (year, index, list) {
    return year >= 2000 && year <= 2099 && list.indexOf(year) === index;
  });
  const existing = {};
  getAllEvents_().forEach(function (event) { existing[event.id] = event; });
  const saved = [];
  getAnnualReminderRules_().filter(function (rule) { return rule.enabled; }).forEach(function (rule) {
    validYears.forEach(function (year) {
      let occurrences = [];
      try {
        occurrences = buildAnnualReminderOccurrencesForRule_(rule, year);
      } catch (error) {
        console.warn(year + '년 “' + rule.anchorName + '” 반복 알림 생성 생략: ' + error.message);
        return;
      }
      occurrences.forEach(function (occurrence, index) {
        const eventId = annualReminderEventId_(rule.id, year, index);
        if (existing[eventId]) return;
        const event = saveEventUnlocked_({
          id: eventId,
          title: rule.title,
          startDate: occurrence.date,
          startTime: rule.reminderTime,
          endDate: occurrence.date,
          endTime: addHourText_(rule.reminderTime),
          startTimeEnabled: true,
          endTimeEnabled: true,
          allDay: false,
          category: '준비알림',
          location: '',
          description: '연간 준비 알림 · 기준 행사: ' + rule.anchorName + ' (' + occurrence.anchorDate + ')\n[연간알림규칙:' + rule.id + ']',
          bulletinText: rule.title,
          noticeLeadWeeks: 1,
          includeBulletin: false,
          assignments: []
        });
        existing[eventId] = event;
        saved.push(event);
      });
    });
  });
  if (saved.length) invalidateMonthCalendarCacheForEvents_(saved);
  return saved;
}

function rebuildAnnualRuleEventsUnlocked_(ruleId, years) {
  deleteAnnualGeneratedEventsUnlocked_(ruleId);
  return ensureAnnualReminderEventsForYearsUnlocked_(years);
}

function deleteAnnualGeneratedEventsUnlocked_(ruleId) {
  const prefix = ruleId ? 'ANNUAL-' + ruleId + '-' : 'ANNUAL-';
  const sheet = getSheet_(APP.SHEETS.EVENTS);
  const values = sheet.getDataRange().getDisplayValues();
  const deleted = [];
  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0] || '').indexOf(prefix) !== 0) continue;
    const event = eventFromRow_(values[i]);
    if (event.calendarEventId) {
      try { calEventRemove_(event.calendarEventId); }
      catch (error) { console.warn('기존 반복 알림 캘린더 삭제 생략: ' + error.message); }
    }
    sheet.deleteRow(i + 1);
    deleted.push(event);
  }
  if (deleted.length) invalidateMonthCalendarCacheForEvents_(deleted);
  return deleted;
}

function annualReminderEventId_(ruleId, year, index) {
  return 'ANNUAL-' + cleanText_(ruleId, 60) + '-' + year + '-' + pad2_(index + 1);
}

function buildAnnualReminderOccurrencesForRule_(rule, year) {
  if (!rule.enabled) return [];
  const anchor = resolveAnnualAnchorDate_(rule, year);
  if (!anchor) throw new Error(year + '년 ' + rule.anchorName + ' 기준일을 확인하지 못했습니다. 직접 날짜를 지정해 주세요.');
  const leadDays = rule.leadUnit === 'days' ? rule.leadValue : rule.leadValue * 7;
  let reminderDate = addDays_(anchor, -leadDays);
  if (rule.reminderWeekday !== '') {
    reminderDate = addDays_(reminderDate, Number(rule.reminderWeekday) - reminderDate.getDay());
    if (reminderDate >= anchor) reminderDate = addDays_(reminderDate, -7);
  }
  const result = [];
  const interval = Math.max(0, Number(rule.repeatIntervalDays) || 0);
  let date = startOfDay_(reminderDate);
  let guard = 0;
  if (date.getTime() === anchor.getTime()) {
    return [{ date: formatDate_(date), anchorDate: formatDate_(anchor), repeatIndex: 0 }];
  }
  while (date < anchor && guard < 60) {
    result.push({ date: formatDate_(date), anchorDate: formatDate_(anchor), repeatIndex: guard });
    if (!interval) break;
    date = addDays_(date, interval);
    guard++;
  }
  return result;
}

function resolveAnnualAnchorDate_(rule, year) {
  if (rule.anchorType === 'fixed') return validatedDate_(year, rule.month, rule.day);
  if (rule.anchorType === 'nth_weekday') return nthWeekdayOfMonth_(year, rule.month, rule.week, rule.weekday);
  if (rule.anchorType === 'easter_offset') return addDays_(easterSunday_(year), rule.easterOffsetDays);
  if (rule.anchorType === 'korean_holiday') return lookupKoreanHolidayDate_(rule.anchorName, year);
  if (rule.anchorType === 'manual') {
    const manual = parseDateOnly_(rule.manualAnchorDate);
    return manual ? validatedDate_(year, manual.getMonth() + 1, manual.getDate()) : null;
  }
  return null;
}

function validatedDate_(year, month, day) {
  const date = new Date(year, Number(month) - 1, Number(day));
  return date.getFullYear() === year && date.getMonth() === Number(month) - 1 && date.getDate() === Number(day)
    ? startOfDay_(date)
    : null;
}

function nthWeekdayOfMonth_(year, month, week, weekday) {
  if (Number(week) === 5) {
    const last = new Date(year, Number(month), 0);
    return addDays_(startOfDay_(last), -((last.getDay() - Number(weekday) + 7) % 7));
  }
  const first = new Date(year, Number(month) - 1, 1);
  const day = 1 + ((Number(weekday) - first.getDay() + 7) % 7) + (Number(week) - 1) * 7;
  return validatedDate_(year, month, day);
}

function easterSunday_(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

function lookupKoreanHolidayDate_(keyword, year) {
  const cache = CacheService.getScriptCache();
  const cacheKey = 'kr-holiday-v1-' + year + '-' + String(keyword || '').replace(/\s+/g, '');
  const cached = cache.get(cacheKey);
  if (cached) return cached === 'NONE' ? null : parseDateOnly_(cached);
  const calendarIds = [
    'ko.south_korea#holiday@group.v.calendar.google.com',
    'ko.south_korea.official#holiday@group.v.calendar.google.com'
  ];
  const normalizedKeyword = String(keyword || '').replace(/\s+/g, '');
  let candidates = [];
  calendarIds.some(function (calendarId) {
    try {
      const response = calEventList_(calendarId, {
        timeMin: year + '-01-01T00:00:00+09:00',
        timeMax: (year + 1) + '-01-01T00:00:00+09:00',
        singleEvents: true,
        maxResults: 250
      });
      candidates = (response.items || []).map(function (item) {
        return {
          summary: String(item.summary || ''),
          date: String(item.start && (item.start.date || item.start.dateTime) || '').slice(0, 10)
        };
      }).filter(function (item) {
        return item.date && item.summary.replace(/\s+/g, '').indexOf(normalizedKeyword) >= 0;
      });
      return candidates.length > 0;
    } catch (error) {
      console.warn('대한민국 공휴일 조회 생략: ' + error.message);
      return false;
    }
  });
  let selected = candidates.find(function (item) {
    return item.summary.replace(/\s+/g, '') === normalizedKeyword;
  });
  if (!selected && candidates.length) {
    candidates.sort(function (a, b) { return a.date.localeCompare(b.date); });
    selected = candidates[Math.floor(candidates.length / 2)];
  }
  cache.put(cacheKey, selected ? selected.date : 'NONE', 21600);
  return selected ? parseDateOnly_(selected.date) : null;
}

function saveSettings(input) {
  ensureSetup_();
  const churchName = cleanText_(input && input.churchName, 100) || '우리교회';
  const calendarName = cleanText_(input && input.calendarName, 100) || churchName + ' 통합 일정';
  const seniorPastorName = cleanText_(input && input.seniorPastorName, 120);
  const defaultLeadWeeks = clamp_(Number(input && input.defaultLeadWeeks) || 2, 1, 8);

  setSetting_('churchName', churchName, '화면과 출력물에 표시할 교회 이름');
  setSetting_('calendarName', calendarName, '공유 Google 캘린더 이름');
  setSetting_('seniorPastorName', seniorPastorName, '주일 1·2부와 수요예배 설교자 기본값');
  setSetting_('defaultLeadWeeks', String(defaultLeadWeeks), '새 일정의 기본 공지 시작 주수');

  const calendar = CalendarApp.getOwnedCalendarById(getCalendarId_());
  if (calendar && calendar.getName() !== calendarName) calendar.setName(calendarName);
  try {
    syncWorshipCalendarMonth_(normalizeMonth_(formatDate_(new Date()).slice(0, 7)), getAllEvents_(), seniorPastorName);
  } catch (error) {
    console.warn('담임목사 기본값 캘린더 반영 생략: ' + error.message);
  }
  return { ok: true, settings: getPublicSettings_(), message: '기본 설정과 담임목사 설교자 기본값이 저장되었습니다.' };
}

/** 기본설정 화면에서 내려받을 수 있는 전체 자료 백업을 만듭니다. */
function exportAppBackup() {
  ensureSetup_();
  const settings = getPublicSettings_();
  const backup = {
    format: 'church-calendar-bulletin-backup',
    version: 2,
    exportedAt: nowIso_(),
    churchName: settings.churchName,
    data: {
      events: getAllEvents_(),
      managers: getManagers_(),
      managerRoster: getManagerRoster_(),
      histories: getAssignmentHistories_(),
      annualReminders: getAnnualReminderRules_(),
      settings: {
        churchName: settings.churchName,
        calendarName: settings.calendarName,
        seniorPastorName: settings.seniorPastorName,
        defaultLeadWeeks: settings.defaultLeadWeeks
      }
    }
  };
  return {
    ok: true,
    fileName: safeBackupFileName_(settings.churchName) + '_주보도우미_백업_' + formatDate_(new Date()).replace(/-/g, '') + '.json',
    content: JSON.stringify(backup, null, 2),
    counts: {
      events: backup.data.events.length,
      histories: backup.data.histories.length,
      managers: backup.data.managerRoster.length,
      annualReminders: backup.data.annualReminders.length
    },
    message: '현재 일정과 수정 이력을 백업 파일로 준비했습니다.'
  };
}

/** 백업 파일의 같은 ID 자료만 갱신합니다. 백업에 없는 현재 자료는 삭제하지 않습니다. */
function restoreAppBackup(payload) {
  ensureSetup_();
  let backup = payload;
  if (typeof payload === 'string') {
    try { backup = JSON.parse(payload); }
    catch (error) { throw new Error('백업 파일 내용을 읽을 수 없습니다. JSON 백업 파일인지 확인해 주세요.'); }
  }
  if (!backup || backup.format !== 'church-calendar-bulletin-backup' || !backup.data) {
    throw new Error('교회 일정·주보 도우미에서 저장한 백업 파일이 아닙니다.');
  }

  const backupEvents = Array.isArray(backup.data.events) ? backup.data.events : [];
  const backupHistories = Array.isArray(backup.data.histories) ? backup.data.histories : [];
  const backupManagers = Array.isArray(backup.data.managers) ? backup.data.managers : [];
  const backupRoster = Array.isArray(backup.data.managerRoster) ? backup.data.managerRoster : [];
  const backupAnnualReminders = Array.isArray(backup.data.annualReminders) ? backup.data.annualReminders : [];
  if (backupEvents.length > 500) throw new Error('백업 일정은 한 번에 최대 500건까지 불러올 수 있습니다.');
  if (backupHistories.length > 10000) throw new Error('백업 수정 이력은 한 번에 최대 10,000건까지 불러올 수 있습니다.');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const currentEvents = getAllEvents_();
    const currentMap = {};
    currentEvents.forEach(function (event) { currentMap[event.id] = event; });
    const changedEvents = [];

    backupEvents.forEach(function (item) {
      const normalized = normalizeEventInput_(item || {});
      const current = normalized.id ? currentMap[normalized.id] : null;
      if (current && !describeEventChanges_(current, normalized)) return;
      const saved = saveEventUnlocked_(item || {});
      changedEvents.push(saved);
      currentMap[saved.id] = saved;
    });

    const managerCount = restoreBackupManagers_(backupManagers);
    const rosterCount = restoreBackupRoster_(backupRoster);
    const historyCount = restoreBackupHistories_(backupHistories);
    const annualReminderCount = restoreBackupAnnualReminders_(backupAnnualReminders);
    restoreBackupSettings_(backup.data.settings || {});
    if (annualReminderCount) {
      const rebuildYears = currentAnnualReminderYears_();
      invalidateAnnualReminderEnsureCache_(rebuildYears);
      deleteAnnualGeneratedEventsUnlocked_('');
      ensureAnnualReminderEventsForYearsUnlocked_(rebuildYears);
      markAnnualReminderYearsEnsured_(rebuildYears);
    }
    SpreadsheetApp.flush();
    invalidateMonthCalendarCacheForEvents_(changedEvents);
    if (changedEvents.length) syncWorshipWeeksForEvents_(changedEvents);

    return {
      ok: true,
      changedEvents: changedEvents.length,
      histories: historyCount,
      managers: managerCount + rosterCount,
      annualReminders: annualReminderCount,
      message: '백업을 불러왔습니다. 일정 ' + changedEvents.length + '건, 새 이력 ' + historyCount + '건, 연간 알림 ' + annualReminderCount + '건을 반영했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

function restoreBackupAnnualReminders_(items) {
  if (!items.length) return 0;
  const sheet = getSheet_(APP.SHEETS.ANNUAL_REMINDERS);
  const rows = sheet.getDataRange().getDisplayValues();
  let count = 0;
  items.forEach(function (item) {
    let rule;
    try { rule = normalizeAnnualReminderInput_(item || {}); }
    catch (error) { return; }
    if (!rule.id) rule.id = Utilities.getUuid();
    let rowIndex = -1;
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][0] === rule.id) { rowIndex = i; break; }
    }
    const createdAt = rowIndex >= 0 ? (rows[rowIndex][17] || nowIso_()) : nowIso_();
    const row = annualReminderToRow_(rule, createdAt, nowIso_());
    if (rowIndex >= 0) {
      sheet.getRange(rowIndex + 1, 1, 1, row.length).setValues([row]);
      rows[rowIndex] = row;
    } else {
      sheet.appendRow(row);
      rows.push(row);
    }
    count++;
  });
  return count;
}

function restoreBackupManagers_(items) {
  if (!items.length) return 0;
  const sheet = getSheet_(APP.SHEETS.MANAGERS);
  const rows = sheet.getDataRange().getDisplayValues();
  let count = 0;
  items.forEach(function (item) {
    item = item || {};
    const weekDate = normalizeDateCell_(item && item.weekDate);
    if (!weekDate) return;
    const row = [
      weekDate, cleanText_(item.manager, 80), cleanText_(item.assistant, 80),
      cleanText_(item.note, 300), nowIso_()
    ];
    const index = rows.findIndex(function (current, rowIndex) {
      return rowIndex > 0 && normalizeDateCell_(current[0]) === weekDate;
    });
    if (index >= 0) sheet.getRange(index + 1, 1, 1, row.length).setValues([row]);
    else {
      sheet.appendRow(row);
      rows.push(row);
    }
    count++;
  });
  return count;
}

function restoreBackupRoster_(items) {
  if (!items.length) return 0;
  const sheet = getSheet_(APP.SHEETS.MANAGER_ROSTER);
  const rows = sheet.getDataRange().getDisplayValues();
  let count = 0;
  items.forEach(function (item, fallbackIndex) {
    item = item || {};
    const order = Number(item && item.order) || fallbackIndex + 1;
    const manager = cleanText_(item && item.manager, 80);
    if (!manager) return;
    const row = [
      order, manager, cleanText_(item.assistant, 80), cleanText_(item.note, 300),
      normalizeDateCell_(item.startWeek) || formatDate_(currentWeekSunday_(new Date())), true, nowIso_()
    ];
    const index = rows.findIndex(function (current, rowIndex) {
      return rowIndex > 0 && Number(current[0]) === order;
    });
    if (index >= 0) sheet.getRange(index + 1, 1, 1, row.length).setValues([row]);
    else {
      sheet.appendRow(row);
      rows.push(row);
    }
    count++;
  });
  return count;
}

function restoreBackupHistories_(items) {
  if (!items.length) return 0;
  const sheet = getSheet_(APP.SHEETS.HISTORY);
  const rows = sheet.getDataRange().getDisplayValues();
  const known = {};
  rows.slice(1).forEach(function (row) { if (row[0]) known[row[0]] = true; });
  const newRows = [];
  items.forEach(function (item) {
    item = item || {};
    const id = cleanText_(item && item.id, 100);
    if (!id || known[id]) return;
    newRows.push([
      id, cleanText_(item.eventId, 80), normalizeDateCell_(item.weekDate), normalizeDateCell_(item.displayDate),
      cleanText_(item.service, 100), cleanText_(item.role, 300), cleanText_(item.beforeValue, 5000),
      cleanText_(item.afterValue, 5000), cleanText_(item.modifiedAt, 80) || nowIso_(), cleanText_(item.reason, 500),
      item.beforeSnapshot ? JSON.stringify(item.beforeSnapshot) : '',
      item.afterSnapshot ? JSON.stringify(item.afterSnapshot) : ''
    ]);
    known[id] = true;
  });
  if (newRows.length) sheet.getRange(sheet.getLastRow() + 1, 1, newRows.length, APP.HISTORY_HEADERS.length).setValues(newRows);
  return newRows.length;
}

function restoreBackupSettings_(settings) {
  if (!settings || typeof settings !== 'object') return;
  const churchName = cleanText_(settings.churchName, 100);
  const calendarName = cleanText_(settings.calendarName, 100);
  const seniorPastorName = cleanText_(settings.seniorPastorName, 120);
  const leadWeeks = clamp_(Number(settings.defaultLeadWeeks) || 2, 1, 8);
  if (churchName) setSetting_('churchName', churchName, '화면과 출력물에 표시할 교회 이름');
  if (calendarName) {
    setSetting_('calendarName', calendarName, '공유 Google 캘린더 이름');
    const calendar = CalendarApp.getOwnedCalendarById(getCalendarId_());
    if (calendar && calendar.getName() !== calendarName) calendar.setName(calendarName);
  }
  setSetting_('seniorPastorName', seniorPastorName, '주일 1·2부와 수요예배 설교자 기본값');
  setSetting_('defaultLeadWeeks', String(leadWeeks), '새 일정의 기본 공지 시작 주수');
}

function safeBackupFileName_(value) {
  return String(value || '우리교회').replace(/[\\/:*?\"<>|]/g, '').replace(/\s+/g, '_').slice(0, 50) || '우리교회';
}

function shareCalendar(input) {
  ensureSetup_();
  const email = String(input && input.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('올바른 Google 계정 이메일을 입력해 주세요.');
  const role = input && input.role === 'writer' ? 'writer' : 'reader';
  const calendarId = getCalendarId_();
  const sheet = getSheet_(APP.SHEETS.SHARES);
  const rows = sheet.getDataRange().getDisplayValues();
  let rowNumber = 0;
  let existingRuleId = '';
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).toLowerCase() === email) {
      rowNumber = i + 1;
      existingRuleId = rows[i][2];
      break;
    }
  }
  const resource = { role: role, scope: { type: 'user', value: email } };
  const rule = existingRuleId
    ? calAclUpdate_(existingRuleId, resource)
    : calAclInsert_(resource);
  const row = [email, role, rule.id || '', nowIso_()];
  if (rowNumber) sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
  else sheet.appendRow(row);

  return { ok: true, shares: getShares_(), message: email + ' 계정에 캘린더가 공유되었습니다.' };
}

function removeCalendarShare(email) {
  const normalized = String(email || '').trim().toLowerCase();
  const sheet = getSheet_(APP.SHEETS.SHARES);
  const rows = sheet.getDataRange().getDisplayValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).toLowerCase() === normalized) {
      if (rows[i][2]) {
        try {
          calAclRemove_(rows[i][2]);
        } catch (error) {
          console.warn('ACL 삭제 생략: ' + error.message);
        }
      }
      sheet.deleteRow(i + 1);
      return { ok: true, shares: getShares_(), message: '캘린더 공유가 해제되었습니다.' };
    }
  }
  throw new Error('공유 목록에서 계정을 찾지 못했습니다.');
}

function parsePdfUpload(file) {
  ensureSetup_();
  if (!file || !file.base64) throw new Error('PDF 파일을 선택해 주세요.');
  const filename = cleanText_(file.name, 160) || '교회일정.pdf';
  const targetMonthMatch = String(file.targetMonth || '').match(/^(20\d{2})-(0[1-9]|1[0-2])$/);
  const targetMonth = targetMonthMatch ? targetMonthMatch[0] : '';
  if (!/\.pdf$/i.test(filename)) throw new Error('PDF 파일만 가져올 수 있습니다.');

  const bytes = Utilities.base64Decode(String(file.base64).replace(/^data:application\/pdf;base64,/, ''));
  if (bytes.length > APP.PDF_MAX_BYTES) throw new Error('PDF는 8MB 이하로 올려 주세요.');

  const browserText = String(file.browserText || '').slice(0, 120000);
  if (browserText.trim()) {
    const browserCandidates = extractTextImportCandidates_(browserText, filename, targetMonth);
    if (browserCandidates.length) {
      return {
        ok: true,
        fileName: filename,
        text: browserText.slice(0, 30000),
        candidates: browserCandidates,
        extractionMode: 'browser-layout',
        message: importReviewMessage_(browserCandidates)
      };
    }
  }

  let convertedId = '';
  try {
    convertedId = convertPdfToDocument_(bytes, '일정추출_' + new Date().getTime() + '_' + filename.replace(/\.pdf$/i, ''));
    Utilities.sleep(300);
    const driveText = extractDocumentImportText_(DocumentApp.openById(convertedId).getBody());
    const text = browserText.trim()
      ? browserText + '\n\n[Google 문서 변환 결과]\n' + driveText
      : driveText;
    const candidates = extractTextImportCandidates_(text, filename, targetMonth);
    return {
      ok: true,
      fileName: filename,
      text: text.slice(0, 20000),
      candidates: candidates,
      message: candidates.length
        ? importReviewMessage_(candidates)
        : '텍스트는 읽었지만 날짜가 있는 일정이나 예배 자료를 자동으로 찾지 못했습니다. 추출된 내용을 확인해 주세요.'
    };
  } finally {
    if (convertedId) trashTemporaryDocument_(convertedId);
  }
}

/**
 * Google 문서 변환 결과에 표가 있으면 셀 경계를 탭으로 보존합니다.
 * 일반 본문도 함께 남겨 표로 변환되지 않은 PDF까지 기존 방식으로 분석합니다.
 */
function extractDocumentImportText_(body) {
  const plainText = body.getText();
  const tableLines = [];
  try {
    const tables = body.getTables();
    tables.forEach(function (table) {
      for (let rowIndex = 0; rowIndex < table.getNumRows(); rowIndex++) {
        const row = table.getRow(rowIndex);
        const cells = [];
        for (let cellIndex = 0; cellIndex < row.getNumCells(); cellIndex++) {
          cells.push(String(row.getCell(cellIndex).getText() || '').replace(/\r/g, '').replace(/\n/g, ' ⏎ ').trim());
        }
        if (cells.some(function (cell) { return !!cell; })) tableLines.push(cells.join('\t'));
      }
    });
  } catch (error) {
    console.warn('PDF 표 구조 읽기 생략: ' + error.message);
  }
  return tableLines.length
    ? plainText + '\n\n[PDF 표 구조]\n' + tableLines.join('\n')
    : plainText;
}

/** UTF-8 텍스트 파일에서 일정과 임사자를 찾아 검토용 후보를 만듭니다. */
function parseTextUpload(file) {
  ensureSetup_();
  if (!file || typeof file.text !== 'string') throw new Error('텍스트 파일을 선택해 주세요.');
  const filename = cleanText_(file.name, 160) || '교회일정.txt';
  if (!/\.txt$/i.test(filename)) throw new Error('TXT 파일만 가져올 수 있습니다.');
  const text = String(file.text || '').replace(/^\uFEFF/, '');
  const byteLength = Utilities.newBlob(text).getBytes().length;
  if (byteLength > APP.TEXT_MAX_BYTES) throw new Error('텍스트 파일은 2MB 이하로 올려 주세요.');
  if (!text.trim()) throw new Error('텍스트 파일에 읽을 내용이 없습니다.');

  const targetMonthMatch = String(file.targetMonth || '').match(/^(20\d{2})-(0[1-9]|1[0-2])$/);
  const candidates = extractTextImportCandidates_(text, filename, targetMonthMatch ? targetMonthMatch[0] : '');
  return {
    ok: true,
    fileName: filename,
    text: text.slice(0, 30000),
    candidates: candidates,
    message: candidates.length
      ? importReviewMessage_(candidates)
      : '텍스트는 읽었지만 날짜가 있는 일정이나 임사자를 찾지 못했습니다. 원문 형식을 확인해 주세요.'
  };
}

function importReviewMessage_(candidates) {
  const rosterCount = (candidates || []).filter(function (item) {
    return item.importMode === 'sermon_roster_assignments';
  }).length;
  const otherCount = Math.max(0, (candidates || []).length - rosterCount);
  if (rosterCount) {
    return rosterCount + '일의 예배 담당자' +
      (otherCount ? '와 ' + otherCount + '개의 주일 행사 일정' : '') +
      '을 찾았습니다. 날짜별 담당자를 확인한 뒤 업데이트해 주세요.';
  }
  return (candidates || []).length + '개의 일정·예배 담당자 후보를 찾았습니다. 확인 후 업데이트해 주세요.';
}

// -----------------------------------------------------------------------------
// 저장·조회
// -----------------------------------------------------------------------------

/**
 * 파일에서 다시 읽은 자료는 같은 날짜·일정(또는 같은 임사자 역할)을 찾아 갱신합니다.
 * 임사자 파일은 기존 일정의 제목·시간·교회소식은 보존하고, 파일에 있는 역할만 교체합니다.
 */
function prepareImportedEvent_(input, knownEvents) {
  const incoming = Object.assign({}, input || {});
  const startDate = normalizeDateCell_(incoming.startDate || String(incoming.start || '').slice(0, 10));
  const incomingAssignments = Array.isArray(incoming.assignments) ? incoming.assignments : [];
  const assignmentMode = incoming.importMode === 'assignments' ||
    (incoming.importMode !== 'schedule' && incomingAssignments.length > 0);
  let existing = null;

  if (incoming.id) {
    existing = knownEvents.find(function (event) { return event.id === incoming.id; }) || null;
  }

  if (!existing && startDate) {
    const sameDate = knownEvents.filter(function (event) {
      return String(event.start || '').slice(0, 10) === startDate;
    });
    if (assignmentMode) {
      const incomingKeys = incomingAssignments.map(function (item) { return canonicalAssignmentKey_(item.role); }).filter(String);
      let bestScore = -1;
      sameDate.forEach(function (event) {
        const existingKeys = (event.assignments || []).map(function (item) { return canonicalAssignmentKey_(item.role); });
        const overlap = incomingKeys.filter(function (key) { return existingKeys.indexOf(key) >= 0; }).length;
        const worshipBonus = /예배|기도회/.test(String(event.title || '')) ? 1 : 0;
        const score = overlap * 10 + worshipBonus;
        if (score > bestScore && (overlap > 0 || worshipBonus)) {
          bestScore = score;
          existing = event;
        }
      });
    } else {
      const titleKey = normalizedImportTitle_(incoming.title);
      existing = sameDate.find(function (event) {
        return normalizedImportTitle_(event.title) === titleKey;
      }) || null;
    }
  }

  if (existing && assignmentMode) {
    const baseAssignments = incoming.importMode === 'sermon_roster_assignments'
      ? removeMonthlySermonRosterAssignments_(existing.assignments || [])
      : (existing.assignments || []);
    return {
      id: existing.id,
      title: existing.title,
      start: existing.start,
      end: existing.end,
      allDay: existing.allDay,
      startTimeEnabled: existing.startTimeEnabled,
      endTimeEnabled: existing.endTimeEnabled,
      category: existing.category,
      location: existing.location,
      description: existing.description || incoming.description,
      bulletinText: existing.bulletinText || existing.title,
      noticeLeadWeeks: existing.noticeLeadWeeks,
      includeBulletin: existing.includeBulletin,
      assignments: mergeImportedAssignments_(baseAssignments, incomingAssignments)
    };
  }

  if (existing) incoming.id = existing.id;
  if (!incoming.id && startDate) {
    incoming.id = stableImportedId_(startDate, assignmentMode ? '임사자' : incoming.title);
  }
  return incoming;
}

function removeMonthlySermonRosterAssignments_(items) {
  const controlledRoles = [
    '2부 사회',
    '주일저녁예배 주제',
    '주일저녁예배 인도',
    '주일저녁예배 사회',
    '주일저녁예배 기도',
    '주일저녁예배 설교',
    '새벽기도회 설교',
    '금요기도회 설교',
    '주일저녁예배 주관',
    '수요예배 차량운행',
    '금요기도회 차량운행'
  ];
  const controlledKeys = {};
  controlledRoles.forEach(function (role) { controlledKeys[canonicalAssignmentKey_(role)] = true; });
  return (items || []).filter(function (item) {
    return !controlledKeys[canonicalAssignmentKey_(item && item.role)];
  });
}

function mergeImportedAssignments_(existingItems, incomingItems) {
  const result = (existingItems || []).map(function (item) {
    return { role: item.role, name: item.name, note: item.note || '' };
  });
  (incomingItems || []).forEach(function (item) {
    const key = canonicalAssignmentKey_(item.role);
    if (!key || !cleanText_(item.name, 300)) return;
    const index = result.findIndex(function (current) { return canonicalAssignmentKey_(current.role) === key; });
    const normalized = {
      role: cleanText_(item.role, 60),
      name: cleanText_(item.name, 300),
      note: cleanText_(item.note, 120) || '텍스트 파일에서 갱신'
    };
    if (index >= 0) result[index] = normalized;
    else result.push(normalized);
  });
  return result;
}

function stableImportedId_(dateText, title) {
  const raw = String(dateText || '') + '|' + normalizedImportTitle_(title);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return 'FILE-' + Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '').slice(0, 18);
}

function normalizedImportTitle_(value) {
  return String(value || '').toLowerCase().replace(/[\s·ㆍ:：()\[\]{}\-–—_]/g, '');
}

function saveEventUnlocked_(input, saveContext) {
  const event = normalizeEventInput_(input);
  const sheet = getSheet_(APP.SHEETS.EVENTS);
  const rows = sheet.getDataRange().getDisplayValues();
  let rowNumber = 0;
  let existingCalendarEventId = '';

  if (event.id) {
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][0] === event.id) {
        rowNumber = i + 1;
        existingCalendarEventId = rows[i][12];
        break;
      }
    }
  }
  if (!event.id) event.id = Utilities.getUuid();

  if (rowNumber && saveContext && saveContext.trackHistory) {
    const previous = eventFromRow_(rows[rowNumber - 1]);
    const change = describeEventChanges_(previous, event);
    saveContext.previous = previous;
    saveContext.change = change;
  }

  const payload = calendarPayload_(event);
  let calendarEvent;
  if (existingCalendarEventId) {
    try {
      calendarEvent = calEventUpdate_(existingCalendarEventId, payload);
    } catch (error) {
      console.warn('기존 캘린더 일정 업데이트 실패, 새로 등록: ' + error.message);
      calendarEvent = calEventInsert_(payload);
    }
  } else {
    calendarEvent = calEventInsert_(payload);
  }

  event.calendarEventId = calendarEvent.id;
  const now = nowIso_();
  const createdAt = rowNumber ? rows[rowNumber - 1][13] : now;
  const keepStatus = rowNumber
    ? (String(rows[rowNumber - 1][17] == null ? '' : rows[rowNumber - 1][17]).trim() || '활성')
    : '활성';
  const keepDeletedAt = rowNumber ? String(rows[rowNumber - 1][18] == null ? '' : rows[rowNumber - 1][18]).trim() : '';
  const row = [
    event.id, event.title, event.start, event.end, event.allDay, event.category,
    event.location, event.description, event.bulletinText, event.noticeLeadWeeks,
    event.includeBulletin, JSON.stringify(event.assignments), event.calendarEventId,
    createdAt, now, event.startTimeEnabled, event.endTimeEnabled,
    event.status || keepStatus, event.deletedAt == null ? keepDeletedAt : event.deletedAt
  ];

  if (rowNumber) sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
  else sheet.appendRow(row);
  return event;
}

function getAllEvents_() {
  const sheet = getSheet_(APP.SHEETS.EVENTS);
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];
  return values.slice(1)
    .filter(function (row) { return row[0]; })
    .map(eventFromRow_)
    .filter(function (event) { return event.status !== '삭제'; });
}

function eventFromRow_(row) {
  const allDay = toBoolean_(row[4]);
  const startFlagCell = row[15] == null ? '' : row[15];
  const endFlagCell = row[16] == null ? '' : row[16];
  const hasStoredTimeFlags = row.length > 16 && (String(startFlagCell) !== '' || String(endFlagCell) !== '');
  return {
    id: row[0],
    title: row[1],
    start: row[2],
    end: row[3],
    allDay: allDay,
    startTimeEnabled: hasStoredTimeFlags ? toBoolean_(startFlagCell) : !allDay,
    endTimeEnabled: hasStoredTimeFlags ? toBoolean_(endFlagCell) : !allDay,
    category: row[5],
    location: row[6],
    description: row[7],
    bulletinText: row[8],
    noticeLeadWeeks: Number(row[9]) || 2,
    includeBulletin: toBoolean_(row[10]),
    assignments: safeJsonArray_(row[11]),
    calendarEventId: row[12],
    status: String(row[17] == null ? '' : row[17]).trim() || '활성',
    deletedAt: String(row[18] == null ? '' : row[18]).trim()
  };
}

function describeEventChanges_(before, after) {
  const fields = [
    ['일정명', before.title, after.title],
    ['일시', eventDateTimeLabel_(before), eventDateTimeLabel_(after)],
    ['분류', before.category, after.category],
    ['장소', before.location, after.location],
    ['내부 메모', before.description, after.description],
    ['주보 문구', before.bulletinText, after.bulletinText],
    ['공지 시작', (before.noticeLeadWeeks || 2) + '주 전', (after.noticeLeadWeeks || 2) + '주 전'],
    ['주보 포함', before.includeBulletin ? '포함' : '제외', after.includeBulletin ? '포함' : '제외'],
    ['임사자', assignmentHistoryLabel_(before.assignments), assignmentHistoryLabel_(after.assignments)]
  ].filter(function (item) {
    return String(item[1] == null ? '' : item[1]) !== String(item[2] == null ? '' : item[2]);
  });
  if (!fields.length) return null;
  return {
    fields: fields.map(function (item) { return item[0]; }),
    beforeValue: fields.map(function (item) { return item[0] + ': ' + (item[1] || '없음'); }).join('\n'),
    afterValue: fields.map(function (item) { return item[0] + ': ' + (item[2] || '없음'); }).join('\n')
  };
}

function eventDateTimeLabel_(event) {
  if (!event) return '';
  const start = String(event.start || '');
  const end = String(event.end || '');
  const startDate = start.slice(0, 10);
  const endDate = end.slice(0, 10);
  const dateRange = startDate + (endDate && endDate !== startDate ? ' ~ ' + endDate : '');
  const flags = eventTimeFlags_(event);
  const times = [];
  const startTime = timeTextFromValue_(start);
  const endTime = timeTextFromValue_(end);
  if (flags.start && startTime) times.push('시작 ' + startTime);
  if (flags.end && endTime) times.push('종료 ' + endTime);
  return dateRange + (times.length ? ' · ' + times.join(' · ') : ' 종일');
}

/** 예전 자료에는 별도 시간 선택 열이 없으므로 종일 여부로 안전하게 호환합니다. */
function eventTimeFlags_(event) {
  const hasStart = event && event.startTimeEnabled !== undefined && event.startTimeEnabled !== '';
  const hasEnd = event && event.endTimeEnabled !== undefined && event.endTimeEnabled !== '';
  return {
    start: hasStart ? toBoolean_(event.startTimeEnabled) : !(event && event.allDay),
    end: hasEnd ? toBoolean_(event.endTimeEnabled) : !(event && event.allDay)
  };
}

function eventVisibleTimeLabel_(event) {
  const flags = eventTimeFlags_(event);
  const parts = [];
  const startTime = formatTimeFromIso_(event.start);
  const endTime = formatTimeFromIso_(event.end);
  if (flags.start && startTime) parts.push('시작 ' + startTime);
  if (flags.end && endTime) parts.push('종료 ' + endTime);
  return parts.join(' · ');
}

function assignmentHistoryLabel_(items) {
  return (items || []).map(function (item) {
    return (item.role || '담당') + ': ' + (item.name || '미정') + (item.note ? ' (' + item.note + ')' : '');
  }).join(' · ');
}

function getManagers_() {
  const values = getSheet_(APP.SHEETS.MANAGERS).getDataRange().getDisplayValues();
  return values.slice(1).filter(function (row) { return row[0]; }).map(function (row) {
    return {
      weekDate: normalizeDateCell_(row[0]),
      manager: row[1],
      assistant: row[2],
      note: row[3]
    };
  }).sort(function (a, b) { return a.weekDate.localeCompare(b.weekDate); });
}

function getManagerRoster_() {
  const values = getSheet_(APP.SHEETS.MANAGER_ROSTER).getDataRange().getDisplayValues();
  return values.slice(1).filter(function (row) {
    return row[1] && toBoolean_(row[5]);
  }).map(function (row) {
    return {
      order: Number(row[0]) || 1,
      manager: row[1],
      assistant: row[2],
      note: row[3],
      startWeek: normalizeDateCell_(row[4])
    };
  }).sort(function (a, b) { return a.order - b.order; });
}

function getManagerForWeek_(weekDate) {
  const week = sundayOf_(parseDateOnly_(weekDate));
  const key = formatDate_(week);
  const override = getManagers_().find(function (item) { return item.weekDate === key; });
  if (override) return override;

  const roster = getManagerRoster_();
  if (!roster.length) return { weekDate: key, manager: '미정', assistant: '', note: '' };
  const start = sundayOf_(parseDateOnly_(roster[0].startWeek) || week);
  const weekDifference = Math.floor((startOfDay_(week).getTime() - startOfDay_(start).getTime()) / (7 * 24 * 60 * 60 * 1000));
  const index = ((weekDifference % roster.length) + roster.length) % roster.length;
  const selected = roster[index];
  return {
    weekDate: key,
    manager: selected.manager,
    assistant: selected.assistant,
    note: selected.note
  };
}

function getComputedManagers_(startWeek, count) {
  const start = sundayOf_(startWeek || currentWeekSunday_(new Date()));
  const result = [];
  for (let i = 0; i < clamp_(Number(count) || 16, 1, 104); i++) {
    result.push(getManagerForWeek_(addDays_(start, i * 7)));
  }
  return result;
}

function getShares_() {
  const values = getSheet_(APP.SHEETS.SHARES).getDataRange().getDisplayValues();
  return values.slice(1).filter(function (row) { return row[0]; }).map(function (row) {
    return { email: row[0], role: row[1], createdAt: row[3] };
  });
}

function buildBulletinPackage_(issueSundayValue, suppliedEvents) {
  const parsed = parseDateOnly_(issueSundayValue) || nextSunday_(new Date());
  const issueSunday = sundayOf_(parsed);
  const issueEnd = endOfDay_(issueSunday);
  const assignmentEnd = endOfDay_(addDays_(issueSunday, 14));
  const events = (Array.isArray(suppliedEvents) ? suppliedEvents.slice() : getAllEvents_()).sort(sortEvents_);

  const notices = events.filter(function (event) {
    if (!event.includeBulletin) return false;
    const eventDate = parseLocalDateTime_(event.start);
    if (!eventDate) return false;
    const noticeStart = startOfDay_(addDays_(eventDate, -(event.noticeLeadWeeks || 2) * 7));
    return issueEnd >= noticeStart && startOfDay_(issueSunday) <= endOfDay_(eventDate);
  });

  const assignments = [];
  events.forEach(function (event) {
    const eventDate = parseLocalDateTime_(event.start);
    if (!eventDate || eventDate < startOfDay_(issueSunday) || eventDate > assignmentEnd) return;
    (event.assignments || []).forEach(function (assignment) {
      if (assignment.role || assignment.name) {
        if (/차량\s*운행/.test(String(assignment.role || ''))) return;
        assignments.push({
          eventId: event.id,
          eventTitle: event.title,
          eventStart: event.start,
          role: assignment.role || '담당',
          name: assignment.name || '미정',
          note: assignment.note || ''
        });
      }
    });
  });

  const result = {
    churchName: getSetting_('churchName') || '우리교회',
    issueSunday: formatDate_(issueSunday),
    issueLabel: formatKoreanDate_(issueSunday),
    assignmentRangeLabel: formatMonthDay_(issueSunday) + ' ~ ' + formatMonthDay_(assignmentEnd),
    notices: notices,
    assignments: assignments,
    assignmentWeeks: buildAssignmentWeeks_(issueSunday, assignmentEnd, events)
  };
  result.plainText = buildPlainText_(result);
  return result;
}

function buildPlainText_(report) {
  const lines = [];
  lines.push(report.churchName + ' 주보 준비 자료');
  lines.push(report.issueLabel + ' 주보');
  lines.push('');
  lines.push('[교회 소식]');
  if (!report.notices.length) lines.push('- 이번 주에 새로 넣을 일정이 없습니다.');
  report.notices.forEach(function (event) {
    const date = parseLocalDateTime_(event.start);
    let line = '- ' + formatMonthDayWeekday_(date);
    const timeLabel = eventVisibleTimeLabel_(event);
    if (timeLabel) line += ' (' + timeLabel + ')';
    line += '  ' + (event.bulletinText || event.title);
    if (event.location) line += ' (' + event.location + ')';
    lines.push(line);
  });
  lines.push('');
  lines.push('[임사자 미리보기: ' + report.assignmentRangeLabel + ']');
  if (!report.assignmentWeeks.length) lines.push('- 등록된 임사자가 없습니다.');
  report.assignmentWeeks.forEach(function (week) {
    lines.push('');
    lines.push('■ ' + week.label);
    week.services.forEach(function (service) {
      lines.push('- ' + service.name + ' | ' + service.items.map(function (item) {
        return item.label + ': ' + (item.value || '—');
      }).join(' / '));
    });
  });
  return lines.join('\n');
}

function buildAssignmentWeeks_(issueSunday, assignmentEnd, events) {
  const result = [];
  const seniorPastorName = getSetting_('seniorPastorName');
  for (let weekStart = startOfDay_(issueSunday); weekStart <= assignmentEnd; weekStart = addDays_(weekStart, 7)) {
    const weekEnd = endOfDay_(addDays_(weekStart, 6));
    const records = [];
    events.forEach(function (event) {
      const eventDate = parseLocalDateTime_(event.start);
      if (!eventDate || eventDate < weekStart || eventDate > weekEnd) return;
      (event.assignments || []).forEach(function (assignment) {
        if (!assignment || /차량\s*운행/.test(String(assignment.role || ''))) return;
        records.push({
          role: cleanText_(assignment.role, 80),
          name: cleanText_(assignment.name, 300),
          note: cleanText_(assignment.note, 160)
        });
      });
    });

    const fridayPrayer = assignmentValue_(records, [/금요(?:성령)?기도회\s*기도/], /주관/);
    const fridayHost = assignmentValue_(records, [/금요(?:성령)?기도회\s*주관/]);
    const fridayHostFromPrayer = assignmentValue_(records, [/금요(?:성령)?기도회\s*기도/], null, /주관/);
    const services = [
      {
        name: '주일 1부',
        items: [
          { label: '인도', value: assignmentValue_(records, [/^1부\s*인도$/, /주일\s*1부\s*인도/]) },
          { label: '성경봉독', value: assignmentValue_(records, [/성경봉독\s*1부/, /1부\s*성경봉독/]) },
          { label: '설교', value: assignmentValue_(records, [/주일\s*1부\s*설교/, /1부\s*설교/]) || seniorPastorName }
        ]
      },
      {
        name: '주일 2부',
        items: [
          { label: '인도', value: assignmentValue_(records, [/^2부\s*(?:인도|사회)$/, /주일\s*2부\s*(?:인도|사회)/]) },
          { label: '성경봉독', value: assignmentValue_(records, [/성경봉독\s*2부/, /2부\s*성경봉독/]) },
          { label: '설교', value: assignmentValue_(records, [/주일\s*2부\s*설교/, /2부\s*설교/]) || seniorPastorName }
        ]
      },
      {
        name: '주일 저녁',
        items: [
          { label: '인도', value: assignmentValue_(records, [/주일(?:저녁|밤)예배\s*(?:인도|사회)/]) },
          { label: '기도', value: assignmentValue_(records, [/주일(?:저녁|밤)예배\s*기도/]) },
          { label: '성경봉독', value: assignmentValue_(records, [/주일(?:저녁|밤)예배\s*성경봉독/]) },
          { label: '설교', value: assignmentValue_(records, [/주일(?:저녁|밤)예배\s*설교/]) },
          { label: '주관', value: assignmentValue_(records, [/주일(?:저녁|밤)예배\s*주관/]) }
        ]
      },
      {
        name: '수요예배',
        items: [
          { label: '기도', value: assignmentValue_(records, [/수요(?:예배)?\s*기도/]) },
          { label: '설교자', value: assignmentValue_(records, [/수요(?:예배)?\s*설교/]) || seniorPastorName }
        ]
      },
      {
        name: '금요기도회',
        items: [
          { label: '설교자', value: assignmentValue_(records, [/금요(?:성령)?기도회\s*설교/]) },
          { label: '기도', value: fridayPrayer },
          { label: '주관', value: fridayHost || fridayHostFromPrayer }
        ]
      },
      {
        name: '새벽기도회',
        items: [
          { label: '설교자', value: assignmentValue_(records, [/새벽기도회\s*설교/]) },
          { label: '기도', value: assignmentValue_(records, [/^(?:주일)?새벽(?:기도회)?\s*기도$/]) }
        ]
      }
    ];
    let monthlyDawnDate = null;
    for (let cursor = startOfDay_(weekStart); cursor <= weekEnd; cursor = addDays_(cursor, 1)) {
      if (isMonthlyFirstDawnDate_(cursor)) {
        monthlyDawnDate = new Date(cursor.getTime());
        break;
      }
    }
    if (monthlyDawnDate) {
      services.unshift({
        name: '월삭새벽기도회 (' + formatMonthDayWeekday_(monthlyDawnDate) + ')',
        items: [
          { label: '주관', value: assignmentValue_(records, [/월삭새벽기도회\s*주관/]) },
          { label: '기도', value: assignmentValue_(records, [/월삭새벽기도회\s*기도/]) }
        ]
      });
    }
    result.push({
      weekDate: formatDate_(weekStart),
      label: formatMonthDayWeekLabel_(weekStart),
      services: services
    });
  }
  return result;
}

function assignmentValue_(records, rolePatterns, rejectValuePattern, requireValuePattern) {
  const names = [];
  records.forEach(function (item) {
    const roleMatched = rolePatterns.some(function (pattern) { return pattern.test(item.role); });
    if (!roleMatched || !item.name) return;
    if (rejectValuePattern && rejectValuePattern.test(item.name)) return;
    if (requireValuePattern && !requireValuePattern.test(item.name)) return;
    if (names.indexOf(item.name) === -1) names.push(item.name);
  });
  return names.join(' · ');
}

function formatMonthDayWeekLabel_(date) {
  const weekNumber = Math.ceil(date.getDate() / 7);
  return (date.getMonth() + 1) + '월 ' + weekNumber + '주 · ' + formatMonthDayWeekday_(date);
}

// -----------------------------------------------------------------------------
// PDF·텍스트 일정 추출
// -----------------------------------------------------------------------------

function extractTextImportCandidates_(text, filename, forcedTargetMonth) {
  const sermonRoster = extractMonthlySermonRosterCandidates_(text, filename, forcedTargetMonth);
  if (sermonRoster.recognized) return sermonRoster.candidates.slice(0, 366);
  const assignmentCandidates = extractTextAssignmentCandidates_(text, filename);
  const hasTabularFormat = /[\t|]/.test(String(text || ''));
  const assignmentDates = {};
  assignmentCandidates.forEach(function (item) { assignmentDates[item.startDate] = true; });
  const scheduleCandidates = extractScheduleCandidates_(text).filter(function (item) {
    if (!assignmentDates[item.startDate]) return true;
    const source = (item.description || '') + ' ' + (item.title || '');
    return !hasTabularFormat && !looksLikeAssignmentText_(source);
  }).map(function (item) {
    item.description = '텍스트 파일에서 가져옴: ' + filename;
    item.importMode = 'schedule';
    return item;
  });
  return dedupeCandidates_(assignmentCandidates.concat(scheduleCandidates)).slice(0, 366);
}

/**
 * 인천성산교회 월간 '사회 및 설교담당표' 전용 분석기.
 * 낮예배 사회 / 주일저녁 오른쪽 열 설교 / 일~금 새벽설교 / 금요설교 / 차량운행을
 * 표의 실제 열과 날짜에 맞춰 후보로 만듭니다. 주일저녁 왼쪽 열은 사용하지 않습니다.
 */
function extractMonthlySermonRosterCandidates_(text, filename, forcedTargetMonth) {
  const source = normalizeSermonRosterSource_(text);
  const compactSource = source.replace(/\s+/g, '');
  const compactFilename = String(filename || '').replace(/\s+/g, '');
  // 이 표 전용 규칙은 다른 PDF·TXT에 영향을 주지 않도록
  // 파일명에 '설교표' 또는 '설교담당표'가 들어간 경우에만 사용합니다.
  const rosterFilename = /설교(?:담당)?표/.test(compactFilename);
  const recognized = rosterFilename;
  if (!recognized) return { recognized: false, candidates: [] };

  const forcedMonthMatch = String(forcedTargetMonth || '').match(/^(20\d{2})-(0[1-9]|1[0-2])$/);
  const yearMatch = forcedMonthMatch || source.match(/(20\d{2})\s*년/) || String(filename || '').match(/(20\d{2})\s*년/);
  const year = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();
  const yearHints = buildSermonRosterYearHints_(source, filename, forcedTargetMonth);
  const fileMonthMatch = String(filename || '').match(/(?:20\d{2})\s*년\s*(1[0-2]|0?[1-9])\s*월/);
  const targetMonth = forcedMonthMatch ? Number(forcedMonthMatch[2]) : (fileMonthMatch ? Number(fileMonthMatch[1]) : 0);
  const rowCandidates = [
    extractSermonRosterPositionRows_(source, year, yearHints),
    extractSermonRosterTsvRows_(source, year, yearHints),
    extractSermonRosterOcrRows_(source, year, yearHints),
    extractSermonRosterLayoutRows_(source, year, yearHints),
    extractSermonRosterSequentialRows_(source, year, yearHints)
  ];
  let rows = chooseBestSermonRosterRows_(rowCandidates);
  if (targetMonth) rows = rows.filter(function (row) { return row.month === targetMonth; });
  if (!rows.length) return { recognized: true, candidates: [] };

  const assignmentsByDate = {};
  const note = '월간 사회·설교담당표: ' + filename;

  function addAssignment(date, role, name, assignmentNote) {
    const dateKey = formatDate_(date);
    let cleanedName = cleanRosterCell_(name);
    if (role === '주일저녁예배 주관') cleanedName = cleanedName.replace(/\s+/g, '');
    else if (/설교$/.test(role)) cleanedName = cleanedName.replace(/\s*\(\s*/g, '(').replace(/\s*\)\s*/g, ')').replace(/\s+$/, '');
    if (!dateKey || !role || !cleanedName) return;
    if (!assignmentsByDate[dateKey]) assignmentsByDate[dateKey] = [];
    assignmentsByDate[dateKey].push({
      role: role,
      name: cleanedName,
      note: cleanText_(assignmentNote, 120) || note
    });
  }

  rows.forEach(function (row) {
    const rowYear = row.year || (yearHints.byMonth && yearHints.byMonth[row.month]) || year;
    let sunday = validatedDate_(rowYear, row.month, row.day);
    if (!sunday || sunday.getDay() !== 0) {
      sunday = resolveRosterSundayDate_(row.month, row.day, rowYear, yearHints);
    }
    if (!sunday || sunday.getDay() !== 0) return;

    addAssignment(sunday, '2부 사회', row.dayServiceLeader);

    // 주일저녁예배 왼쪽 칸은 행사·주관(예: 선교부 헌신예배)으로, 오른쪽 칸은 설교자로 저장합니다.
    if (row.eveningLeft && !/^헌신\s*예배$/.test(String(row.eveningLeft).trim())) {
      addAssignment(sunday, '주일저녁예배 주관', row.eveningLeft);
    }
    addAssignment(sunday, '주일저녁예배 설교', row.eveningPreacher);

    const dawn = parseDawnRosterCell_(row.dawnPreacher);
    for (let offset = 0; offset <= 5; offset++) {
      const date = addDays_(sunday, offset);
      // 새벽기도회 세로 칸의 첫 이름만 주일~금요일 담당자로 사용합니다.
      // 아래에 적힌 날짜·이름·설명은 담당자를 바꾸지 않고 주일 자료의 비고로만 보존합니다.
      addAssignment(
        date,
        '새벽기도회 설교',
        dawn.defaultName,
        offset === 0 && dawn.remarks ? dawn.remarks : note
      );
    }

    addAssignment(addDays_(sunday, 5), '금요기도회 설교', row.fridayPreacher);

  });

  extractVehicleAssignments_(source, year, yearHints).forEach(function (item) {
    if (targetMonth && item.tableMonth && item.tableMonth !== targetMonth) return;
    if (targetMonth && !item.tableMonth && item.date.getMonth() + 1 !== targetMonth) return;
    addAssignment(item.date, item.role, item.name);
  });

  const assignmentCandidates = Object.keys(assignmentsByDate).sort().map(function (dateKey) {
    const date = parseDateOnly_(dateKey);
    const candidate = makeTextAssignmentCandidate_({
      year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate()
    }, dedupeAssignments_(assignmentsByDate[dateKey]), filename);
    candidate.importMode = 'sermon_roster_assignments';
    return candidate;
  });

  return {
    recognized: true,
    candidates: dedupeCandidates_(assignmentCandidates)
  };
}

/** OCR이 한글 표제와 열 이름 사이에 공백을 넣어도 같은 표로 인식합니다. */
function normalizeSermonRosterSource_(value) {
  return String(value || '')
    .replace(/\r/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/사\s*회\s*및\s*설\s*교\s*담\s*당\s*표/g, '사회 및 설교담당표')
    .replace(/낮\s*예\s*배\s*사\s*회/g, '낮예배 사회')
    .replace(/주\s*일\s*저\s*녁\s*예\s*배/g, '주일저녁예배')
    .replace(/새\s*벽\s*기\s*도\s*회/g, '새벽기도회')
    .replace(/금\s*요\s*기\s*도\s*회/g, '금요기도회')
    .replace(/차\s*량\s*운\s*행\s*담\s*당\s*자/g, '차량 운행 담당자');
}

/** 좌표 표 → 변환된 표 → 고정폭 문자 → 순차 문자 순으로 먼저 성공한 결과를 사용합니다. */
function chooseBestSermonRosterRows_(candidates) {
  const lists = (candidates || []).map(function (rows) {
    const list = Array.isArray(rows) ? rows : [];
    return list.filter(function (row) {
      return row && row.month && row.day;
    });
  });
  for (let index = 0; index < lists.length; index++) {
    if (lists[index].length) return lists[index];
  }
  return [];
}

/** 브라우저 PDF 추출이 보낸 x·y 좌표로 표의 열과 행을 직접 복원합니다. */
function extractSermonRosterPositionRows_(source, year, yearHints) {
  const markerIndex = source.indexOf('[PDF 위치 구조]');
  if (markerIndex < 0) return [];
  const items = source.slice(markerIndex + '[PDF 위치 구조]'.length).split('\n').map(function (line) {
    const parts = line.split('\t');
    if (parts.length < 4) return null;
    const page = Number(parts[0]);
    const x = Number(parts[1]);
    const y = Number(parts[2]);
    const text = parts.slice(3).join('\t').trim();
    return page > 0 && isFinite(x) && isFinite(y) && text
      ? { page: page, x: x, y: y, text: text }
      : null;
  }).filter(Boolean);
  if (!items.length) return [];

  const pages = {};
  items.forEach(function (item) {
    if (!pages[item.page]) pages[item.page] = [];
    pages[item.page].push(item);
  });

  const rows = [];
  Object.keys(pages).forEach(function (pageKey) {
    const pageItems = pages[pageKey];
    function findHeader(pattern) {
      return pageItems.find(function (item) {
        return pattern.test(String(item.text || '').replace(/\s+/g, ''));
      });
    }
    const dayHeader = findHeader(/^낮예배사회$/);
    const eveningHeader = findHeader(/^주일저녁예배$/);
    const dawnHeader = findHeader(/^새벽기도회$/);
    const fridayHeader = findHeader(/^금요기도회$/);
    if (!dayHeader || !eveningHeader || !dawnHeader || !fridayHeader) return;

    const dateEntries = pageItems.map(function (item) {
      return { item: item, found: parseRosterSundayDate_(item.text, year, yearHints) };
    }).filter(function (entry) {
      return entry.found && entry.item.x < dayHeader.x;
    }).sort(function (a, b) { return b.item.y - a.item.y; });
    if (!dateEntries.length) return;

    const dateX = dateEntries.reduce(function (sum, entry) { return sum + entry.item.x; }, 0) / dateEntries.length;
    const boundaries = {
      dateDay: (dateX + dayHeader.x) / 2,
      dayEveningLeft: (dayHeader.x + eveningHeader.x) / 2,
      eveningLeftPreacher: eveningHeader.x + (dawnHeader.x - eveningHeader.x) * 0.28,
      eveningPreacherDawn: eveningHeader.x + (dawnHeader.x - eveningHeader.x) * 0.78,
      dawnFriday: (dawnHeader.x + fridayHeader.x) / 2
    };
    const vehicleMarker = pageItems.find(function (item) { return /차량\s*운행\s*담당자/.test(item.text); });

    dateEntries.forEach(function (entry, index) {
      const currentY = entry.item.y;
      const upperY = index === 0
        ? (Math.min(dayHeader.y, eveningHeader.y, dawnHeader.y, fridayHeader.y) + currentY) / 2
        : (dateEntries[index - 1].item.y + currentY) / 2;
      const lowerY = index < dateEntries.length - 1
        ? (currentY + dateEntries[index + 1].item.y) / 2
        : (currentY + (vehicleMarker ? vehicleMarker.y : currentY - 70)) / 2;
      const band = pageItems.filter(function (item) {
        return item.y < upperY && item.y > lowerY && item !== entry.item;
      });
      function cell(minX, maxX) {
        return positionCellText_(band.filter(function (item) {
          return item.x >= minX && item.x < maxX;
        }));
      }
      rows.push({
        year: entry.found.year,
        month: entry.found.month,
        day: entry.found.day,
        sundayLabel: cell(-Infinity, boundaries.dateDay),
        dayServiceLeader: cell(boundaries.dateDay, boundaries.dayEveningLeft),
        eveningLeft: cell(boundaries.dayEveningLeft, boundaries.eveningLeftPreacher),
        eveningPreacher: cell(boundaries.eveningLeftPreacher, boundaries.eveningPreacherDawn),
        dawnPreacher: cell(boundaries.eveningPreacherDawn, boundaries.dawnFriday),
        fridayPreacher: cell(boundaries.dawnFriday, Infinity)
      });
    });
  });
  return rows;
}

function positionCellText_(items) {
  return (items || []).slice().sort(function (a, b) {
    if (Math.abs(a.y - b.y) > 2.5) return b.y - a.y;
    return a.x - b.x;
  }).map(function (item) { return item.text; }).join('\n');
}

/** Google 문서가 표를 보존했을 때 추가된 탭 구분 행을 우선 사용합니다. */
function extractSermonRosterTsvRows_(source, year, yearHints) {
  const markerIndex = source.indexOf('[PDF 표 구조]');
  if (markerIndex < 0) return [];
  const rows = [];
  source.slice(markerIndex).split('\n').forEach(function (line) {
    if (line.indexOf('\t') < 0) return;
    const cells = line.split('\t');
    if (cells.length < 6) return;
    const found = parseRosterSundayDate_(cells[0], year, yearHints);
    if (!found) return;
    rows.push({
      year: found.year,
      month: found.month,
      day: found.day,
      sundayLabel: String(cells[0] || '').replace(found.raw, ''),
      dayServiceLeader: cells[1] || '',
      eveningLeft: cells[2] || '',
      eveningPreacher: cells[3] || '',
      dawnPreacher: cells[4] || '',
      fridayPreacher: cells[5] || ''
    });
  });
  return rows;
}

/**
 * Google Docs PDF 변환(OCR) 결과처럼 표의 열이 뒤섞여 나온 경우를 복원합니다.
 * · [PDF 표 구조] 표에서 낮예배 사회 / 주일저녁(행사·주관, 설교자) / 새벽기도회 열을 읽고
 * · 본문에 섞여 있는 주일 날짜와 금요기도회 열을 순서대로 맞춥니다.
 * · 표에서 빠진 마지막 주일 행의 조각은 금요기도회 구역에 남은 글자에서 복원합니다.
 */
function extractSermonRosterOcrRows_(source, year, yearHints) {
  const markerIndex = source.indexOf('[PDF 표 구조]');
  if (markerIndex < 0) return [];
  const plain = source.slice(0, markerIndex);
  const tableText = source.slice(markerIndex + '[PDF 표 구조]'.length);
  const vehicleMarker = plain.search(/차량\s*운행\s*담당자/);
  const headerEnd = vehicleMarker >= 0 ? vehicleMarker : plain.length;

  const dateMatches = [];
  const datePattern = /(1[0-2]|0?[1-9])\s*월\s*([0-3]?\d)\s*일/g;
  let dateMatch;
  while ((dateMatch = datePattern.exec(plain)) !== null) {
    const month = Number(dateMatch[1]);
    const day = Number(dateMatch[2]);
    if (dateMatches.length && dateMatches[dateMatches.length - 1].month === month && dateMatches[dateMatches.length - 1].day === day) continue;
    const found = parseRosterSundayDate_(dateMatch[0], year, yearHints);
    if (!found) continue;
    dateMatches.push({
      year: found.year, month: found.month, day: found.day, raw: dateMatch[0],
      index: dateMatch.index, end: dateMatch.index + dateMatch[0].length
    });
  }
  if (dateMatches.length < 2) return [];

  function cleanOcrRosterCell_(value) {
    let text = String(value || '').replace(/\s*⏎\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    text = text.replace(/(?:낮\s*예\s*배\s*사\s*회|주\s*일\s*저\s*녁\s*예\s*배|새\s*벽\s*기\s*도\s*회|금\s*요\s*기\s*도\s*회)/g, ' ');
    text = text.replace(/(?:^|\s)(?:주\s*일|주\s*중)(?=\s|$)/g, ' ');
    text = text.replace(/(1[0-2]|0?[1-9])\s*월\s*([0-3]?\d)\s*일/g, ' ');
    return text.replace(/\s+/g, ' ').trim();
  }

  function splitEveningPair_(first, second) {
    const a = cleanOcrRosterCell_(first);
    const b = cleanOcrRosterCell_(second);
    if (a && b) {
      if (looksLikeRosterPreacherName_(a) && !looksLikeRosterPreacherName_(b)) return { host: b, preacher: a };
      return { host: a, preacher: b };
    }
    const one = a || b;
    if (!one) return { host: '', preacher: '' };
    return looksLikeRosterPreacherName_(one) ? { host: '', preacher: one } : { host: one, preacher: '' };
  }

  const tableRows = [];
  const tableLines = tableText.split('\n');
  for (let lineIndex = 0; lineIndex < tableLines.length; lineIndex++) {
    const line = String(tableLines[lineIndex] || '');
    if (line.indexOf('\t') < 0) continue;
    const cells = line.split('\t').map(function (cell) { return String(cell || ''); });
    const compactFirst = cleanOcrRosterCell_(cells[0]).replace(/\s+/g, '');
    if (/^(?:1[0-2]|0?[1-9])월$/.test(compactFirst) && cells.length >= 2 && /^[수금]$/.test(cleanOcrRosterCell_(cells[1]))) break;
    if (/^\d+주$/.test(compactFirst)) break;
    if (cells.length < 3) continue;
    let rowMonth = 0;
    let rowDay = 0;
    let columnCells = cells;
    const firstDate = cleanOcrRosterCell_(cells[0]).match(/^(1[0-2]|0?[1-9])\s*월\s*([0-3]?\d)\s*일$/);
    if (firstDate) {
      rowMonth = Number(firstDate[1]);
      rowDay = Number(firstDate[2]);
      columnCells = cells.slice(1);
    }
    const cleaned = columnCells.map(cleanOcrRosterCell_);
    let dayLeader = '';
    let host = '';
    let preacher = '';
    let dawn = '';
    if (cleaned.length >= 4) {
      dayLeader = cleaned[0];
      const evening = splitEveningPair_(cleaned[1], cleaned[2]);
      host = evening.host;
      preacher = evening.preacher;
      dawn = cleaned[3];
    } else if (cleaned.length === 3) {
      dayLeader = cleaned[0];
      if (looksLikeRosterPreacherName_(cleaned[2]) || !cleaned[1]) {
        const evening = splitEveningPair_('', cleaned[1]);
        host = evening.host;
        preacher = evening.preacher;
        dawn = cleaned[2] || '';
      } else {
        const evening = splitEveningPair_(cleaned[1], '');
        host = evening.host;
        preacher = evening.preacher;
      }
    } else {
      continue;
    }
    if (!dayLeader && !host && !preacher && !dawn) continue;
    if (!dayLeader && !looksLikeRosterPreacherName_(dawn) && !preacher) continue;
    tableRows.push({
      month: rowMonth, day: rowDay,
      sundayLabel: '',
      dayServiceLeader: dayLeader,
      eveningLeft: host,
      eveningPreacher: preacher,
      dawnPreacher: dawn,
      fridayPreacher: ''
    });
  }
  if (!tableRows.length) return [];

  function tokensOf_(value) {
    return String(value || '').split(/\s+/).map(function (token) {
      return token.replace(/^[,.;:·ㆍ|]+|[,.;:·ㆍ|]+$/g, '').trim();
    }).filter(Boolean);
  }
  function segmentAfter_(index) {
    const start = dateMatches[index].end;
    const end = index + 1 < dateMatches.length ? dateMatches[index + 1].index : headerEnd;
    return plain.slice(start, Math.max(start, end));
  }
  function looksLikeFridayValue_(token) {
    const text = String(token || '').trim();
    if (!text) return false;
    if (/^(?:수|금|\d+주|\d{1,2}월)$/.test(text)) return false;
    if (/\([^)]*\)$/.test(text) && /[가-힣A-Za-z]/.test(text)) return true;
    return looksLikeRosterPreacherName_(text);
  }
  function looksLikeEventText_(token) {
    const text = String(token || '');
    return /(?:예배|헌신|임명|음악|주관|행사|선교|교육|찬양|부$|위원회|학교|교회)/.test(text) && !looksLikeRosterPreacherName_(text);
  }

  const dateRows = dateMatches.map(function (match) {
    return { year: match.year, month: match.month, day: match.day };
  });
  const rows = tableRows.slice(0, dateRows.length).map(function (row, index) {
    const copy = Object.assign({}, row);
    copy.year = dateRows[index].year;
    copy.month = dateRows[index].month;
    copy.day = dateRows[index].day;
    return copy;
  });

  const segments = dateMatches.map(function (match, index) { return tokensOf_(segmentAfter_(index)); });
  // 표에 있는 행의 금요기도회 값은 각 날짜 바로 뒤의 첫 사람 이름입니다.
  for (let index = 0; index < rows.length && index < segments.length; index++) {
    const tokens = segments[index];
    if (tokens.length && looksLikeFridayValue_(tokens[0])) {
      rows[index].fridayPreacher = tokens[0];
      segments[index] = tokens.slice(1);
    }
  }

  // 표에서 빠진 뒤쪽 주일 행은 금요기도회 구역에 흩어진 조각(행사·주관, 설교자, 새벽, 금요)으로 복원합니다.
  for (let index = rows.length; index < dateRows.length; index++) {
    const ownTokens = segments[index] ? segments[index].slice() : [];
    const previousLeftovers = index > 0 && segments[index - 1] ? segments[index - 1].slice() : [];
    let friday = '';
    let fridayIndex = -1;
    for (let i = previousLeftovers.length - 1; i >= 0; i--) {
      if (/\([^)]*\)$/.test(previousLeftovers[i]) && looksLikeFridayValue_(previousLeftovers[i])) {
        friday = previousLeftovers[i];
        fridayIndex = i;
        break;
      }
    }
    let leftoverCore = previousLeftovers.slice();
    if (fridayIndex >= 0) leftoverCore.splice(fridayIndex, 1);
    else if (previousLeftovers.length && looksLikeFridayValue_(previousLeftovers[previousLeftovers.length - 1])) {
      friday = previousLeftovers[previousLeftovers.length - 1];
      leftoverCore = previousLeftovers.slice(0, -1);
    }
    let dawn = '';
    let preacher = '';
    if (leftoverCore.length && looksLikeRosterPreacherName_(leftoverCore[leftoverCore.length - 1])) {
      dawn = leftoverCore.pop();
    }
    if (leftoverCore.length && looksLikeRosterPreacherName_(leftoverCore[leftoverCore.length - 1])) {
      preacher = leftoverCore.pop();
    }
    const hostResidual = leftoverCore.filter(looksLikeEventText_);
    let dayLeader = '';
    let hostOwn = '';
    if (ownTokens.length && looksLikeRosterPreacherName_(ownTokens[0])) {
      dayLeader = ownTokens.shift();
    }
    ownTokens.forEach(function (token) {
      if (looksLikeEventText_(token) || hostOwn === '') hostOwn += token;
    });
    const host = (hostOwn + hostResidual.join('')).replace(/\s+/g, '');
    rows.push({
      year: dateRows[index].year,
      month: dateRows[index].month,
      day: dateRows[index].day,
      sundayLabel: '',
      dayServiceLeader: dayLeader,
      eveningLeft: host,
      eveningPreacher: preacher,
      dawnPreacher: dawn,
      fridayPreacher: friday
    });
  }
  return rows;
}

/** 표가 일반 텍스트로 변환된 경우 열의 시작 위치를 이용해 행을 복원합니다. */
function extractSermonRosterLayoutRows_(source, year, yearHints) {
  const lines = source.split('\n');
  let columns = null;
  let current = null;
  let pendingNextDawn = '';
  let pendingNextEveningLeft = '';
  const rows = [];

  function finishCurrent() {
    if (current) rows.push(current);
    current = null;
  }

  for (let index = 0; index < lines.length; index++) {
    const rawLine = lines[index].replace(/\t/g, '    ');
    const trimmed = rawLine.trim();
    if (/차량\s*운행\s*담당자/.test(trimmed)) {
      finishCurrent();
      break;
    }
    if (/낮예배\s*사회/.test(rawLine) && /주일저녁예배/.test(rawLine) && /새벽기도회/.test(rawLine) && /금요기도회/.test(rawLine)) {
      finishCurrent();
      const dayStart = rawLine.indexOf('낮예배');
      const eveningHeaderStart = rawLine.indexOf('주일저녁예배');
      const dawnStart = rawLine.indexOf('새벽기도회');
      const fridayStart = rawLine.indexOf('금요기도회');
      columns = {
        day: dayStart,
        eveningLeft: dayStart + Math.max(8, Math.round((eveningHeaderStart - dayStart) * 0.62)),
        eveningPreacher: eveningHeaderStart + Math.max(5, Math.round((dawnStart - eveningHeaderStart) * 0.4)),
        dawn: Math.max(0, dawnStart - 1),
        friday: fridayStart
      };
      continue;
    }
    if (!columns || !trimmed || /^주\s*(?:일|중)$/.test(trimmed) || /주\s*일[\s\S]*주\s*중/.test(trimmed)) continue;

    const found = parseRosterSundayDate_(rawLine, year, yearHints);
    if (found) {
      finishCurrent();
      current = {
        year: found.year,
        month: found.month,
        day: found.day,
        sundayLabel: '',
        dayServiceLeader: '',
        eveningLeft: '',
        eveningPreacher: '',
        dawnPreacher: pendingNextDawn,
        fridayPreacher: ''
      };
      current.eveningLeft = pendingNextEveningLeft;
      pendingNextEveningLeft = '';
      pendingNextDawn = '';
      appendRosterLayoutLine_(current, rawLine, columns, found.raw);
      continue;
    }
    if (!current) continue;

    const nextLine = nextNonemptyLine_(lines, index + 1);
    const nextDate = parseRosterSundayDate_(nextLine, year, yearHints);
    const parts = rosterLayoutParts_(rawLine, columns);
    if (nextDate && parts.dawn && !parts.label && !parts.day && !parts.eveningLeft && !parts.eveningPreacher && !parts.friday) {
      pendingNextDawn = appendRosterCell_(pendingNextDawn, parts.dawn);
      continue;
    }
    if (nextDate && parts.eveningLeft && !/^헌신\s*예배$/.test(parts.eveningLeft) && !parts.label && !parts.day && !parts.eveningPreacher && !parts.dawn && !parts.friday) {
      pendingNextEveningLeft = appendRosterCell_(pendingNextEveningLeft, parts.eveningLeft);
      continue;
    }
    appendRosterLayoutParts_(current, parts);
  }
  finishCurrent();
  return rows;
}

/**
 * Google PDF 변환이 표를 제거하고 셀 내용을 한 줄씩 나열해도
 * 각 주일 날짜 사이의 순서를 이용해 원래 행을 복원합니다.
 */
function extractSermonRosterSequentialRows_(source, year, yearHints) {
  const markerIndexes = ['[PDF 표 구조]', '[PDF 위치 구조]'].map(function (marker) {
    return source.indexOf(marker);
  }).filter(function (index) { return index >= 0; });
  const markerIndex = markerIndexes.length ? Math.min.apply(null, markerIndexes) : -1;
  const plainSource = markerIndex >= 0 ? source.slice(0, markerIndex) : source;
  const lines = plainSource
    .replace(/\s*⏎\s*/g, '\n')
    .replace(/\t/g, '\n')
    .replace(/[ ]{3,}/g, '\n')
    .replace(/(^|[^\d])(\d{1,2}\s*일\s*[:：])/g, '$1\n$2')
    .split('\n')
    .map(function (line) { return String(line || '').trim(); })
    .filter(Boolean);

  const chunks = [];
  let current = null;

  function finishCurrent() {
    if (current) chunks.push(current);
    current = null;
  }

  lines.forEach(function (line) {
    if (/차량\s*운행\s*담당자/.test(line)) {
      finishCurrent();
      return;
    }
    const found = parseRosterSundayDate_(line, year, yearHints);
    if (found) {
      finishCurrent();
      current = { year: found.year, month: found.month, day: found.day, lines: [] };
      const remainder = line.replace(found.raw, ' ').replace(/^[*|·ㆍ・•\s-]+|[*|·ㆍ・•\s-]+$/g, '').trim();
      if (remainder && !isSermonRosterHeaderLine_(remainder)) current.lines.push(remainder);
      return;
    }
    if (!current || isSermonRosterHeaderLine_(line)) return;
    current.lines.push(line);
  });
  finishCurrent();

  return chunks.map(function (chunk) {
    return buildSequentialSermonRosterRow_(chunk);
  }).filter(Boolean);
}

function isSermonRosterHeaderLine_(value) {
  const compact = String(value || '').replace(/[\s*]+/g, '');
  if (!compact) return true;
  if (/^(?:주일|주중|낮예배사회|주일저녁예배|새벽기도회|금요기도회)$/.test(compact)) return true;
  if (/사회및설교담당표/.test(compact)) return true;
  if (/낮예배사회/.test(compact) && /주일저녁예배/.test(compact)) return true;
  return false;
}

function looksLikeRosterPersonLine_(value) {
  const text = cleanRosterCell_(value);
  if (!text || /^\d{1,2}\s*일\s*[:：]/.test(text)) return false;
  return /(?:목사|전도사|장로|권사|집사|성도)$/.test(text.replace(/\s+/g, ''));
}

function buildSequentialSermonRosterRow_(chunk) {
  const lines = (chunk.lines || []).map(cleanRosterCell_).filter(function (line) {
    return line && !isSermonRosterHeaderLine_(line);
  });
  const firstPersonIndex = lines.findIndex(looksLikeRosterPersonLine_);
  if (firstPersonIndex < 0) return null;

  const sundayLabel = lines.slice(0, firstPersonIndex).join(' ');
  const dayServiceLeader = lines[firstPersonIndex];
  const tail = lines.slice(firstPersonIndex + 1);
  let fridayIndex = -1;
  for (let index = tail.length - 1; index >= 0; index--) {
    if (looksLikeRosterPersonLine_(tail[index])) {
      fridayIndex = index;
      break;
    }
  }
  if (fridayIndex < 0) return null;

  const fridayPreacher = tail[fridayIndex];
  const middle = tail.slice(0, fridayIndex);
  const eveningPreacherIndex = middle.findIndex(looksLikeRosterPersonLine_);
  if (eveningPreacherIndex < 0) return null;

  return {
    year: chunk.year,
    month: chunk.month,
    day: chunk.day,
    sundayLabel: sundayLabel,
    dayServiceLeader: dayServiceLeader,
    eveningLeft: middle.slice(0, eveningPreacherIndex).join(' '),
    eveningPreacher: middle[eveningPreacherIndex],
    dawnPreacher: middle.slice(eveningPreacherIndex + 1).join('\n'),
    fridayPreacher: fridayPreacher
  };
}

function rosterLayoutParts_(rawLine, columns) {
  function slice(start, end) { return String(rawLine || '').slice(start, end).trim(); }
  return {
    label: slice(0, columns.day),
    day: slice(columns.day, columns.eveningLeft),
    eveningLeft: slice(columns.eveningLeft, columns.eveningPreacher),
    eveningPreacher: slice(columns.eveningPreacher, columns.dawn),
    dawn: slice(columns.dawn, columns.friday),
    friday: slice(columns.friday)
  };
}

function appendRosterLayoutLine_(row, rawLine, columns, dateRaw) {
  const parts = rosterLayoutParts_(rawLine, columns);
  parts.label = String(parts.label || '').replace(dateRaw || '', '').trim();
  appendRosterLayoutParts_(row, parts);
}

function appendRosterLayoutParts_(row, parts) {
  if (!row || !parts) return;
  row.sundayLabel = appendRosterCell_(row.sundayLabel, parts.label);
  row.dayServiceLeader = appendRosterCell_(row.dayServiceLeader, parts.day);
  row.eveningLeft = appendRosterCell_(row.eveningLeft, parts.eveningLeft);
  row.eveningPreacher = appendRosterCell_(row.eveningPreacher, parts.eveningPreacher);
  row.dawnPreacher = appendRosterCell_(row.dawnPreacher, parts.dawn);
  row.fridayPreacher = appendRosterCell_(row.fridayPreacher, parts.friday);
}

function appendRosterCell_(current, value) {
  const text = String(value || '').trim();
  return text ? (current ? current + '\n' + text : text) : current;
}

function nextNonemptyLine_(lines, startIndex) {
  for (let index = startIndex; index < lines.length; index++) {
    if (String(lines[index] || '').trim()) return lines[index];
  }
  return '';
}

/**
 * 설교담당표의 연도 단서를 모읍니다.
 * 예: "*2026년 12월, 2027년 1월 사회 및 설교담당표*", 파일명 "설교담당표(2027년 1월).pdf"
 * 처럼 한 파일에 연도 경계를 넘는 달이 함께 들어 있을 수 있어 달별 연도를 먼저 읽습니다.
 */
function buildSermonRosterYearHints_(source, filename, forcedTargetMonth) {
  const hints = { byMonth: {}, defaultYear: 0 };
  function addMonth(month, year) {
    month = Number(month); year = Number(year);
    if (month >= 1 && month <= 12 && year >= 2020 && year <= 2100 && !hints.byMonth[month]) hints.byMonth[month] = year;
  }
  function scan(text, allowDefault) {
    const re = /(20\d{2})\s*년(?:\s*(1[0-2]|0?[1-9])\s*월)?/g;
    let match;
    const value = String(text || '');
    while ((match = re.exec(value)) !== null) {
      const y = Number(match[1]);
      if (match[2]) addMonth(Number(match[2]), y);
      else if (allowDefault && !hints.defaultYear) hints.defaultYear = y;
    }
  }
  const forced = String(forcedTargetMonth || '').match(/^(20\d{2})-(0[1-9]|1[0-2])$/);
  if (forced) addMonth(Number(forced[2]), Number(forced[1]));
  scan(source.slice(0, 800), true);
  scan(filename, true);
  return hints;
}

/** 달·일과 연도 단서로 그 날이 실제 주일인 연도를 고릅니다. (연도 경계 12월→1월 처리) */
function resolveRosterSundayDate_(month, day, baseYear, yearHints) {
  const candidates = [];
  function push(value) {
    const y = Number(value);
    if (y >= 2020 && y <= 2100 && candidates.indexOf(y) < 0) candidates.push(y);
  }
  if (yearHints && yearHints.byMonth && yearHints.byMonth[month]) push(yearHints.byMonth[month]);
  push(baseYear);
  push(Number(baseYear) + 1);
  push(Number(baseYear) - 1);
  for (let index = 0; index < candidates.length; index++) {
    const date = validatedDate_(candidates[index], month, day);
    if (date && date.getDay() === 0) return date;
  }
  return null;
}

function parseRosterSundayDate_(value, year, yearHints) {
  const match = String(value || '').match(/(1[0-2]|0?[1-9])\s*월\s*([0-3]?\d)\s*일/);
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const date = resolveRosterSundayDate_(month, day, year, yearHints);
  if (!date) return null;
  return { year: date.getFullYear(), month: month, day: day, raw: match[0], date: date };
}

function looksLikeRosterPreacherName_(value) {
  const compact = String(value || '').replace(/\s+/g, '');
  if (!compact || compact.length > 16) return false;
  if (/예배|헌신|찬양대|위원회|교회|학교|선교회|부$/.test(compact)) return false;
  return /(?:목사|전도사|장로|권사|집사|성도|강사)(?:\([^)]*\))?$/.test(compact);
}

function cleanRosterCell_(value) {
  return cleanText_(String(value || '')
    .replace(/\r/g, '')
    .replace(/\s*⏎\s*/g, '\n')
    .split('\n')
    .map(function (line) { return line.trim(); })
    .filter(function (line) {
      return line && !/^(?:주\s*일|주\s*중|낮예배\s*사회|주일저녁예배|새벽기도회|금요기도회)$/.test(line);
    })
    .join(' ')
    .replace(/\s+/g, ' '), 300);
}

function splitEveningLeaderAndPrayer_(value) {
  const parts = String(value || '').split('/').map(cleanRosterCell_).filter(Boolean);
  if (parts.length !== 2 || !looksLikeRosterPersonalName_(parts[0]) || !looksLikeRosterPersonalName_(parts[1])) return null;
  return { leader: parts[0], prayer: parts[1] };
}

/** 주일저녁 왼쪽 칸에서 실제 '이름/이름' 형식만 사회·기도로 분리합니다. */
function looksLikeRosterPersonalName_(value) {
  const compact = String(value || '').replace(/\s+/g, '');
  if (!compact || /\d|예배|교회|교구|찬양|선교|주일|부서|기관/.test(compact)) return false;
  const titled = compact.match(/^([가-힣]{2,8})(목사|전도사|장로|권사|집사|성도)$/);
  if (titled) return true;
  return /^[김이박최정강조윤장임한오서신권황안송전홍유고문양손배백허남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어은편용][가-힣]{1,3}$/.test(compact);
}

function parseDawnRosterCell_(value) {
  const source = String(value || '')
    .replace(/\r/g, '\n')
    .replace(/\s*⏎\s*/g, '\n')
    .replace(/\s+(?=\d{1,2}\s*일\s*[:：])/g, '\n');
  const lines = source.split('\n').map(function (line) {
    return String(line || '').trim();
  }).filter(Boolean);
  if (!lines.length) return { defaultName: '', remarks: '' };

  const firstLine = lines[0];
  const personMatch = firstLine.match(/[가-힣]{2,20}?(?:목사|전도사|장로|권사|집사|성도)/);
  const defaultName = cleanRosterCell_(personMatch ? personMatch[0] : firstLine.split(/\s{2,}|[,;|]/)[0]);
  const firstRemainder = personMatch
    ? firstLine.slice((personMatch.index || 0) + personMatch[0].length).trim()
    : '';
  const remarks = [firstRemainder].concat(lines.slice(1)).map(cleanRosterCell_).filter(Boolean).join(' · ');
  return { defaultName: defaultName, remarks: cleanText_(remarks, 120) };
}

function cleanSundayRosterLabel_(value) {
  const label = cleanRosterCell_(value);
  if (!label || /^(?:주일|날짜|일자)$/.test(label)) return '';
  return label;
}

function makeRosterSundayScheduleCandidate_(date, title, filename) {
  const dateText = formatDate_(date);
  return {
    id: stableImportedId_(dateText, '월간설교표-주일특별일정'),
    selected: true,
    title: title,
    startDate: dateText,
    startTime: '',
    endDate: dateText,
    endTime: '',
    allDay: true,
    category: '예배',
    location: '',
    description: '월간 사회·설교담당표에서 분석: ' + filename,
    bulletinText: title,
    noticeLeadWeeks: 2,
    includeBulletin: false,
    importMode: 'schedule',
    assignments: []
  };
}

function extractVehicleAssignments_(source, year, yearHints) {
  const marker = source.search(/차량\s*운행\s*담당자/);
  if (marker < 0) return [];
  const positionMarker = source.indexOf('[PDF 위치 구조]');
  const tableMarker = source.indexOf('[PDF 표 구조]');
  const plainEnd = positionMarker >= 0 ? positionMarker : (tableMarker >= 0 ? tableMarker : source.length);
  const plainSection = source.slice(marker, plainEnd);
  const tableSection = tableMarker >= 0 ? source.slice(tableMarker + '[PDF 표 구조]'.length) : '';
  const assignments = [];
  const vehicleCellPattern = /([가-힣A-Za-z]{2,24}(?:목사|전도사|장로|권사|집사|성도)?)\s*\(\s*([0-3]?\d)\s*\)/g;

  function vehicleMatches_(text) {
    const out = [];
    const pattern = new RegExp(vehicleCellPattern.source, 'g');
    let match;
    while ((match = pattern.exec(String(text || ''))) !== null) out.push({ name: match[1], day: Number(match[2]) });
    return out;
  }

  function useYearForMonth_(month) {
    if (yearHints && yearHints.byMonth && yearHints.byMonth[month]) return yearHints.byMonth[month];
    if (yearHints && yearHints.byMonth) {
      const keys = Object.keys(yearHints.byMonth).map(Number);
      if (keys.length === 1) {
        let y = yearHints.byMonth[keys[0]];
        let m = keys[0];
        let guard = 0;
        while (m !== month && guard < 24) { m++; if (m > 12) { m = 1; y++; } guard++; }
        return y;
      }
    }
    return year;
  }

  /** 한 달 차량표의 이름·날짜를 일자 순서로 읽어 월 경계(예: 1월 5주 → 2월 3·5일)까지 계산합니다. */
  function finalizeVehicleEntries_(tableMonth, entries) {
    const month = Number(tableMonth);
    if (!(month >= 1 && month <= 12)) return;
    const startYear = useYearForMonth_(month);
    const state = {};
    state['수요예배 차량운행'] = { year: startYear, month: month, prevDay: 0, weekday: 3 };
    state['금요기도회 차량운행'] = { year: startYear, month: month, prevDay: 0, weekday: 5 };
    entries.forEach(function (entry) {
      if (!entry || !entry.name || !entry.day) return;
      const st = state[entry.role];
      if (!st) return;
      const day = Number(entry.day);
      if (!(day >= 1 && day <= 31)) return;
      if (st.prevDay && day <= st.prevDay) {
        st.month++;
        if (st.month > 12) { st.month = 1; st.year++; }
      }
      st.prevDay = day;
      const years = [st.year, st.year + 1, st.year - 1];
      let date = null;
      for (let i = 0; i < years.length; i++) {
        const candidate = validatedDate_(years[i], st.month, day);
        if (candidate && candidate.getDay() === st.weekday) { date = candidate; break; }
      }
      if (!date) date = validatedDate_(st.year, st.month, day);
      if (!date) return;
      st.year = date.getFullYear();
      st.month = date.getMonth() + 1;
      const name = cleanRosterCell_(entry.name);
      if (!name) return;
      assignments.push({ date: date, role: entry.role, name: name, tableMonth: month });
    });
  }

  // 1) PDF 좌표가 있으면 실제 요일을 다시 계산하지 않고 표의 '수'/'금' 열 위치로 구분합니다.
  if (positionMarker >= 0) {
    const items = source.slice(positionMarker + '[PDF 위치 구조]'.length).split('\n').map(function (line) {
      const parts = line.split('\t');
      if (parts.length < 4) return null;
      const page = Number(parts[0]);
      const x = Number(parts[1]);
      const y = Number(parts[2]);
      const text = parts.slice(3).join('\t').trim();
      return page > 0 && isFinite(x) && isFinite(y) && text ? { page: page, x: x, y: y, text: text } : null;
    }).filter(Boolean);
    const vehicleTitle = items.find(function (item) { return /차량\s*운행\s*담당자/.test(item.text); });
    if (vehicleTitle) {
      const pageItems = items.filter(function (item) { return item.page === vehicleTitle.page; });
      const wednesdayHeader = pageItems.find(function (item) { return item.text.replace(/\s+/g, '') === '수'; });
      const fridayHeader = pageItems.find(function (item) { return item.text.replace(/\s+/g, '') === '금'; });
      const monthMatch = plainSection.match(/(1[0-2]|0?[1-9])\s*월/);
      if (wednesdayHeader && fridayHeader && monthMatch) {
        const boundary = (wednesdayHeader.x + fridayHeader.x) / 2;
        const entries = [];
        pageItems.filter(function (item) {
          return item.y < vehicleTitle.y && /^\s*[가-힣A-Za-z]{2,24}(?:목사|전도사|장로|권사|집사|성도)?\s*\(\s*[0-3]?\d\s*\)\s*$/.test(item.text);
        }).sort(function (a, b) { return (Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.x - b.x); }).forEach(function (item) {
          const found = vehicleMatches_(item.text);
          if (!found.length) return;
          entries.push({ name: found[0].name, day: found[0].day, role: item.x < boundary ? '수요예배 차량운행' : '금요기도회 차량운행' });
        });
        finalizeVehicleEntries_(monthMatch[1], entries);
        if (assignments.length) return assignments;
      }
    }
  }

  // 2) Google 문서 변환의 [PDF 표 구조]에 차량표가 있으면 주차 행 그대로 읽습니다.
  if (tableSection) {
    const tables = [];
    let current = null;
    tableSection.split('\n').forEach(function (line) {
      if (line.indexOf('\t') < 0) return;
      const cells = line.split('\t').map(function (cell) { return String(cell || '').trim(); });
      const first = String(cells[0] || '').replace(/\s+/g, '');
      const monthHeader = first.match(/^(1[0-2]|0?[1-9])월$/);
      if (monthHeader && cells.some(function (cell) { return cell.replace(/\s+/g, '') === '수'; }) && cells.some(function (cell) { return cell.replace(/\s+/g, '') === '금'; })) {
        current = { month: Number(monthHeader[1]), rows: [] };
        tables.push(current);
        return;
      }
      if (/^\d+주$/.test(first)) {
        if (!current) return;
        const wed = vehicleMatches_(cells[1] || '');
        const fri = vehicleMatches_(cells[2] || '');
        current.rows.push({ wed: wed[0] || null, fri: fri[0] || null });
      }
    });
    tables.forEach(function (table) {
      if (!table.rows.length) return;
      const entries = [];
      table.rows.forEach(function (row) {
        if (row.wed) entries.push({ name: row.wed.name, day: row.wed.day, role: '수요예배 차량운행' });
        if (row.fri) entries.push({ name: row.fri.name, day: row.fri.day, role: '금요기도회 차량운행' });
      });
      finalizeVehicleEntries_(table.month, entries);
    });
    if (assignments.length) return assignments;
  }

  // 3) 일반 텍스트로만 읽힌 경우에는 각 행의 첫 번째 이름을 '수', 두 번째를 '금' 열로 해석합니다.
  const sectionLines = plainSection.split('\n');
  const firstMonthMatch = plainSection.match(/(1[0-2]|0?[1-9])\s*월/);
  let currentMonth = firstMonthMatch ? Number(firstMonthMatch[1]) : 0;
  if (!currentMonth) return [];
  const directEntries = [];
  const looseEntries = [];
  sectionLines.forEach(function (line) {
    const standaloneMonth = String(line || '').trim().match(/^(?:[-*]\s*)?(1[0-2]|0?[1-9])\s*월(?:\s*수\s*금)?\s*$/);
    if (standaloneMonth) {
      currentMonth = Number(standaloneMonth[1]);
      return;
    }
    const rowMatches = vehicleMatches_(line);
    if (rowMatches.length >= 2) {
      directEntries.push({ month: currentMonth, name: rowMatches[0].name, day: rowMatches[0].day, role: '수요예배 차량운행' });
      directEntries.push({ month: currentMonth, name: rowMatches[1].name, day: rowMatches[1].day, role: '금요기도회 차량운행' });
    } else if (rowMatches.length === 1) {
      looseEntries.push({ month: currentMonth, name: rowMatches[0].name, day: rowMatches[0].day });
    }
  });
  const byTableMonth = {};
  function pushEntry_(month, role, item) {
    if (!byTableMonth[month]) byTableMonth[month] = [];
    byTableMonth[month].push({ name: item.name, day: item.day, role: role });
  }
  directEntries.forEach(function (item) { pushEntry_(item.month, item.role, item); });
  const looseCounts = {};
  looseEntries.forEach(function (item) {
    const index = looseCounts[item.month] || 0;
    looseCounts[item.month] = index + 1;
    pushEntry_(item.month, index % 2 === 0 ? '수요예배 차량운행' : '금요기도회 차량운행', item);
  });
  Object.keys(byTableMonth).forEach(function (monthKey) {
    finalizeVehicleEntries_(Number(monthKey), byTableMonth[monthKey]);
  });
  return assignments;
}

function extractTextAssignmentCandidates_(text, filename) {
  const tableItems = extractTabularAssignments_(text, filename);
  const lineItems = extractLabeledAssignments_(text, filename);
  const altarColorItems = extractAltarColorCandidates_(text, filename);
  const grouped = {};
  tableItems.concat(lineItems, altarColorItems).forEach(function (item) {
    const key = item.startDate;
    if (!key) return;
    if (!grouped[key]) grouped[key] = item;
    else grouped[key].assignments = mergeImportedAssignments_(grouped[key].assignments, item.assignments);
  });
  return Object.keys(grouped).sort().map(function (key) {
    const item = grouped[key];
    item.assignments = dedupeAssignments_(item.assignments);
    return item;
  }).filter(function (item) { return item.assignments.length; });
}

/** 연간 예배담당표의 월·일과 마지막 '제단색' 열을 읽습니다. */
function extractAltarColorCandidates_(text, filename) {
  const source = String(text || '').replace(/\r/g, '');
  if (!/제단\s*색|예전\s*색/.test(source)) return [];
  const yearMatch = source.match(/(20\d{2})\s*년/);
  const year = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();
  const result = [];
  let currentMonth = 1;
  let lastDay = 0;
  let pendingDate = null;

  source.split('\n').forEach(function (rawLine) {
    const line = rawLine.replace(/[\t ]+/g, ' ').trim();
    if (!line) return;

    let month = 0;
    let day = 0;
    const koreanDate = line.match(/(1[0-2]|0?[1-9])\s*월\s*([0-3]?\d)\s*일/);
    if (koreanDate) {
      month = Number(koreanDate[1]);
      day = Number(koreanDate[2]);
    } else {
      const combined = rawLine.match(/^(1[0-2]|[1-9])\s+([0-3]?\d)\b/);
      const indentedDay = rawLine.match(/^\s+([0-3]?\d)\b/);
      if (combined) {
        month = Number(combined[1]);
        day = Number(combined[2]);
      } else if (indentedDay) {
        day = Number(indentedDay[1]);
        if (lastDay && day < lastDay && currentMonth < 12) currentMonth++;
        month = currentMonth;
      }
    }

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const date = new Date(year, month - 1, day);
      if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day && date.getDay() === 0) {
        currentMonth = month;
        lastDay = day;
        pendingDate = { year: year, month: month, day: day };
      }
    }

    const colorMatch = line.match(/(흰색|백색|녹색|초록색?|보라색|자색|적색|빨간색?|홍색)\s*$/);
    const color = normalizeAltarColor_(colorMatch ? colorMatch[1] : '');
    if (!color || !pendingDate) return;
    result.push(makeTextAssignmentCandidate_(pendingDate, [{
      role: '제단색',
      name: color,
      note: '예배담당표 제단색: ' + filename
    }], filename));
    pendingDate = null;
  });
  return result;
}

/** 탭 또는 | 로 구분한 표: 날짜 / 주일 1부 인도 / 수요 기도 ... */
function extractTabularAssignments_(text, filename) {
  const rawLines = String(text || '').replace(/\r/g, '').split('\n');
  const result = [];
  let headers = null;
  let delimiter = '';
  let dateColumn = -1;
  let serviceColumn = -1;

  rawLines.forEach(function (rawLine) {
    const line = rawLine.trim();
    if (!line) return;
    if (!headers) {
      const candidateDelimiter = (line.match(/\t/g) || []).length >= 1 ? '\t' : ((line.match(/\|/g) || []).length >= 1 ? '|' : '');
      if (!candidateDelimiter) return;
      const cells = line.split(candidateDelimiter).map(function (cell) { return cell.trim(); });
      const possibleDateColumn = cells.findIndex(function (cell) { return /날짜|일자|주일|date/i.test(cell); });
      const possibleServiceColumn = cells.findIndex(function (cell) { return /^(?:예배|집회|구분|service)$/i.test(cell); });
      const roleCount = cells.filter(function (cell) {
        return !!canonicalAssignmentRole_(cell) || /^(?:인도|사회|성경\s*봉독|안내(?:\s*위원)?|대표\s*기도|기도|설교자?|주관)$/.test(cell);
      }).length;
      if (possibleDateColumn < 0 || roleCount < 1) return;
      headers = cells;
      delimiter = candidateDelimiter;
      dateColumn = possibleDateColumn;
      serviceColumn = possibleServiceColumn;
      return;
    }

    if (line.indexOf(delimiter) < 0) return;
    const cells = line.split(delimiter).map(function (cell) { return cell.trim(); });
    const found = parseDateFromLine_(cells[dateColumn] || '', new Date());
    if (!found) return;
    const assignments = [];
    const rowService = serviceColumn >= 0 ? detectServiceName_(cells[serviceColumn] || '') : '';
    headers.forEach(function (header, index) {
      if (index === dateColumn || index === serviceColumn || !cells[index]) return;
      const role = canonicalAssignmentRole_(header) || canonicalRoleForService_(rowService, header);
      if (role) assignments.push({ role: role, name: cleanupAssignmentName_(cells[index]), note: '텍스트 표: ' + filename });
    });
    const cleanAssignments = assignments.filter(function (item) { return item.name; });
    if (cleanAssignments.length) result.push(makeTextAssignmentCandidate_(found, cleanAssignments, filename));
  });
  return result;
}

/** 날짜·예배 제목 아래의 '역할: 담당자' 문장 형식 */
function extractLabeledAssignments_(text, filename) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const result = [];
  let currentDate = null;
  let currentService = '';

  lines.forEach(function (rawLine) {
    const line = rawLine.replace(/[\t ]+/g, ' ').trim();
    if (!line) return;
    const found = parseDateFromLine_(line, new Date());
    if (found) currentDate = found;

    const serviceParts = splitServiceSegments_(line);
    if (serviceParts.length) {
      serviceParts.forEach(function (part) {
        currentService = part.service || currentService;
        const pairs = extractRoleNamePairs_(part.text, currentService);
        if (currentDate && pairs.length) result.push(makeTextAssignmentCandidate_(currentDate, pairs, filename));
      });
      return;
    }

    const detectedService = detectServiceName_(line);
    if (detectedService) currentService = detectedService;
    const pairs = extractRoleNamePairs_(line, currentService);
    if (currentDate && pairs.length) result.push(makeTextAssignmentCandidate_(currentDate, pairs, filename));
  });
  return result;
}

function splitServiceSegments_(line) {
  const pattern = /(주일\s*(?:오전\s*)?(?:1부|2부)|(?:주일\s*)?(?:저녁|밤)\s*(?:예배)?|수요(?:\s*예배|(?=\s*[-–—>:：]))|금요(?:\s*(?:성령\s*)?(?:기도회|예배)|(?=\s*[-–—>:：]))|새벽(?:\s*(?:기도회|예배)|(?=\s*[-–—>:：])))/g;
  const matches = [];
  let match;
  while ((match = pattern.exec(line)) !== null) matches.push({ index: match.index, text: match[0] });
  if (!matches.length) return [];
  return matches.map(function (item, index) {
    const end = index + 1 < matches.length ? matches[index + 1].index : line.length;
    return { service: detectServiceName_(item.text), text: line.slice(item.index, end) };
  });
}

function extractRoleNamePairs_(line, service) {
  const marker = '(?:제단\\s*색|예전\\s*색|성경\\s*봉독|안내\\s*위원|안내|대표\\s*기도|기도|인도|사회|설교자|설교|주관)';
  const pattern = new RegExp('(' + marker + ')\\s*[:：=\\-–—]\\s*(.*?)(?=(?:\\s*[,|;/]\\s*)?' + marker + '\\s*[:：=\\-–—]|$)', 'g');
  const result = [];
  let match;
  while ((match = pattern.exec(String(line || ''))) !== null) {
    const role = canonicalRoleForService_(service, match[1]);
    const name = cleanupAssignmentName_(match[2]);
    if (role && name) result.push({ role: role, name: name, note: '텍스트 파일에서 갱신' });
  }
  return result;
}

function detectServiceName_(value) {
  const text = String(value || '').replace(/\s+/g, '');
  if (/주일(?:오전)?1부|^1부/.test(text)) return '주일 1부';
  if (/주일(?:오전)?2부|^2부/.test(text)) return '주일 2부';
  if (/주일(?:저녁|밤)|^(?:저녁|밤)예배/.test(text)) return '주일 저녁';
  if (/수요/.test(text)) return '수요예배';
  if (/금요/.test(text)) return '금요기도회';
  if (/새벽/.test(text)) return '새벽기도회';
  return '';
}

function canonicalRoleForService_(service, roleLabel) {
  const role = String(roleLabel || '').replace(/\s+/g, '');
  if (/제단색|예전색/.test(role)) return '제단색';
  if (service === '주일 1부') {
    if (/인도|사회/.test(role)) return '1부 인도';
    if (/성경봉독/.test(role)) return '성경봉독 1부';
    if (/안내/.test(role)) return '안내위원 1부';
    if (/설교/.test(role)) return '주일 1부 설교';
  }
  if (service === '주일 2부') {
    if (/인도/.test(role)) return '2부 인도';
    if (/사회/.test(role)) return '2부 사회';
    if (/성경봉독/.test(role)) return '성경봉독 2부';
    if (/안내/.test(role)) return '안내위원 2부';
    if (/설교/.test(role)) return '주일 2부 설교';
  }
  if (service === '주일 저녁') {
    if (/인도|사회/.test(role)) return '주일저녁예배 ' + (/사회/.test(role) ? '사회' : '인도');
    if (/기도/.test(role)) return '주일저녁예배 기도';
    if (/성경봉독/.test(role)) return '주일저녁예배 성경봉독';
    if (/설교/.test(role)) return '주일저녁예배 설교';
    if (/주관/.test(role)) return '주일저녁예배 주관';
  }
  if (service === '수요예배') {
    if (/차량/.test(role)) return '수요예배 차량운행';
    if (/기도/.test(role)) return '수요예배 기도';
    if (/설교/.test(role)) return '수요예배 설교';
  }
  if (service === '금요기도회') {
    if (/차량/.test(role)) return '금요기도회 차량운행';
    if (/기도/.test(role)) return '금요기도회 기도';
    if (/설교/.test(role)) return '금요기도회 설교';
    if (/주관/.test(role)) return '금요기도회 주관';
  }
  if (service === '새벽기도회') {
    if (/기도/.test(role)) return '새벽기도회 기도';
    if (/설교/.test(role)) return '새벽기도회 설교';
  }
  return canonicalAssignmentRole_(roleLabel);
}

function canonicalAssignmentRole_(label) {
  const text = String(label || '').replace(/[>＞]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/제단\s*색|예전\s*색/.test(text)) return '제단색';
  const service = detectServiceName_(text);
  const roleText = text
    .replace(/주일\s*(?:오전\s*)?(?:1부|2부)/g, ' ')
    .replace(/(?:주일\s*)?(?:저녁|밤)\s*(?:예배)?/g, ' ')
    .replace(/수요\s*(?:예배)?/g, ' ')
    .replace(/금요\s*(?:성령\s*)?(?:기도회|예배)?/g, ' ')
    .replace(/새벽\s*(?:기도회|예배)?/g, ' ');
  const roleMatch = roleText.match(/차량\s*운행|차량|성경\s*봉독|안내\s*위원|안내|대표\s*기도|기도|인도|사회|설교자|설교|주관/);
  if (service && roleMatch) return canonicalRoleForService_(service, roleMatch[0]);
  const compact = text.replace(/\s+/g, '');
  if (/성경봉독1부|1부성경봉독/.test(compact)) return '성경봉독 1부';
  if (/성경봉독2부|2부성경봉독/.test(compact)) return '성경봉독 2부';
  if (/안내위원?1부|1부안내/.test(compact)) return '안내위원 1부';
  if (/안내위원?2부|2부안내/.test(compact)) return '안내위원 2부';
  if (/^1부(?:인도|사회)$/.test(compact)) return '1부 인도';
  if (/^2부인도$/.test(compact)) return '2부 인도';
  if (/^2부사회$/.test(compact)) return '2부 사회';
  return '';
}

function canonicalAssignmentKey_(role) {
  const canonical = canonicalAssignmentRole_(role);
  return String(canonical || role || '').replace(/\s+/g, '').replace(/설교자/g, '설교').replace(/사회/g, '인도');
}

function cleanupAssignmentName_(value) {
  return cleanText_(String(value || '')
    .replace(/^[\s,:：;|/·ㆍ\-–—]+|[\s,:：;|/\-–—]+$/g, '')
    .replace(/\s+/g, ' '), 300);
}

function makeTextAssignmentCandidate_(found, assignments, filename) {
  const dateText = [found.year, pad2_(found.month), pad2_(found.day)].join('-');
  return {
    id: stableImportedId_(dateText, '임사자'),
    selected: true,
    title: '예배 임사자',
    startDate: dateText,
    startTime: '09:00',
    endDate: dateText,
    endTime: '10:00',
    allDay: false,
    category: '예배',
    location: '',
    description: '텍스트 파일에서 분석: ' + filename,
    bulletinText: '예배 임사자',
    noticeLeadWeeks: 2,
    includeBulletin: false,
    importMode: 'assignments',
    assignments: assignments
  };
}

function dedupeAssignments_(items) {
  const map = {};
  (items || []).forEach(function (item) {
    const key = canonicalAssignmentKey_(item.role);
    if (key && item.name) map[key] = item;
  });
  return Object.keys(map).map(function (key) { return map[key]; });
}

function looksLikeAssignmentText_(value) {
  return /(?:제단\s*색|예전\s*색|인도|사회|성경\s*봉독|안내\s*위원|대표\s*기도|기도|설교자?|주관)\s*[:：=\-–—]/.test(String(value || ''));
}

function extractScheduleCandidates_(text) {
  const settings = getPublicSettings_();
  const defaultWeeks = Number(settings.defaultLeadWeeks) || 2;
  const rawLines = String(text || '').replace(/\r/g, '\n').split('\n');
  const lines = rawLines.map(function (line) {
    return line.replace(/[\t ]+/g, ' ').trim();
  }).filter(function (line) { return line && !/^\d{1,3}$/.test(line); });

  const candidates = [];
  const now = new Date();
  for (let i = 0; i < lines.length && candidates.length < 50; i++) {
    const line = lines[i];
    const found = parseDateFromLine_(line, now);
    if (!found) continue;

    let title = cleanupScheduleTitle_(line, found.raw);
    if (!title && lines[i + 1] && !parseDateFromLine_(lines[i + 1], now)) {
      title = cleanupScheduleTitle_(lines[i + 1], '');
    }
    if (!title) title = '일정 제목 확인 필요';

    const time = parseTimeFromLine_(line);
    const location = parseLocationFromLine_(line);
    const dateText = [found.year, pad2_(found.month), pad2_(found.day)].join('-');
    candidates.push({
      selected: true,
      title: title,
      startDate: dateText,
      startTime: time || '',
      endDate: dateText,
      endTime: time ? addHourText_(time) : '',
      allDay: !time,
      category: guessCategory_(title),
      location: location,
      description: 'PDF에서 가져옴: ' + line,
      bulletinText: title,
      noticeLeadWeeks: defaultWeeks,
      includeBulletin: true,
      assignments: []
    });
  }
  return dedupeCandidates_(candidates);
}

function parseDateFromLine_(line, now) {
  const patterns = [
    /(?:(20\d{2})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/,
    /(?:(20\d{2})\s*[.\/-]\s*)?(\d{1,2})\s*[.\/-]\s*(\d{1,2})(?:\s*일)?(?:\s|\(|$)/
  ];
  for (let i = 0; i < patterns.length; i++) {
    const match = line.match(patterns[i]);
    if (!match) continue;
    let year = match[1] ? Number(match[1]) : now.getFullYear();
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!match[1] && month < now.getMonth() + 1 - 6) year += 1;
    const test = new Date(year, month - 1, day);
    if (test.getFullYear() !== year || test.getMonth() !== month - 1 || test.getDate() !== day) continue;
    return { year: year, month: month, day: day, raw: match[0] };
  }
  return null;
}

function parseTimeFromLine_(line) {
  let match = line.match(/(오전|오후)\s*(\d{1,2})(?:\s*시|\s*:\s*(\d{1,2}))?(?:\s*(\d{1,2})\s*분)?/);
  if (match) {
    let hour = Number(match[2]);
    const minute = Number(match[3] || match[4] || 0);
    if (match[1] === '오후' && hour < 12) hour += 12;
    if (match[1] === '오전' && hour === 12) hour = 0;
    if (hour < 24 && minute < 60) return pad2_(hour) + ':' + pad2_(minute);
  }
  match = line.match(/(?:^|\s)([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?:\s|$)/);
  return match ? pad2_(Number(match[1])) + ':' + match[2] : '';
}

function parseLocationFromLine_(line) {
  const match = line.match(/(?:장소|곳)\s*[:：]\s*([^|,/]+)/);
  return match ? cleanText_(match[1], 100) : '';
}

function cleanupScheduleTitle_(line, dateRaw) {
  return cleanText_(String(line || '')
    .replace(dateRaw || '__NO_DATE__', ' ')
    .replace(/\([월화수목금토일]\)/g, ' ')
    .replace(/(오전|오후)\s*\d{1,2}(?:\s*시|\s*:\s*\d{1,2})?(?:\s*\d{1,2}\s*분)?/g, ' ')
    .replace(/(?:^|\s)([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?:\s|$)/g, ' ')
    .replace(/(?:장소|곳)\s*[:：]\s*[^|,/]+/g, ' ')
    .replace(/^[\s|,:·\-]+|[\s|,:·\-]+$/g, '')
    .replace(/\s+/g, ' '), 160);
}

function dedupeCandidates_(items) {
  const seen = {};
  return items.filter(function (item) {
    const key = item.startDate + '|' + item.startTime + '|' + item.title;
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  });
}

function defaultAnnualReminderRules_() {
  return [
    { id: 'annual-chuseok-relief', title: '구호비 조사', anchorName: '추석', anchorType: 'korean_holiday', month: 9, day: 15, week: 1, weekday: 0, easterOffsetDays: 0, manualAnchorDate: '', leadValue: 2, leadUnit: 'weeks', reminderWeekday: 6, repeatIntervalDays: 0, reminderTime: '09:00', enabled: true, note: '추석 2주 전 주간의 토요일' },
    { id: 'annual-christmas-gift', title: '성탄 선물비', anchorName: '성탄절', anchorType: 'fixed', month: 12, day: 25, week: 1, weekday: 0, easterOffsetDays: 0, manualAnchorDate: '', leadValue: 2, leadUnit: 'weeks', reminderWeekday: '', repeatIntervalDays: 0, reminderTime: '09:00', enabled: true, note: '' },
    { id: 'annual-lent-banner-ride', title: '현수막 및 차량 탑승조사', anchorName: '사순절 시작', anchorType: 'easter_offset', month: 2, day: 1, week: 1, weekday: 3, easterOffsetDays: -46, manualAnchorDate: '', leadValue: 3, leadUnit: 'weeks', reminderWeekday: '', repeatIntervalDays: 0, reminderTime: '09:00', enabled: true, note: '부활절 46일 전을 사순절 시작일로 계산' },
    { id: 'annual-barley-banner', title: '현수막', anchorName: '맥추감사절', anchorType: 'nth_weekday', month: 7, day: 1, week: 1, weekday: 0, easterOffsetDays: 0, manualAnchorDate: '', leadValue: 4, leadUnit: 'weeks', reminderWeekday: '', repeatIntervalDays: 0, reminderTime: '09:00', enabled: true, note: '7월 첫째 주일 기준' },
    { id: 'annual-thanksgiving-banner', title: '현수막', anchorName: '추수감사절', anchorType: 'nth_weekday', month: 11, day: 1, week: 3, weekday: 0, easterOffsetDays: 0, manualAnchorDate: '', leadValue: 4, leadUnit: 'weeks', reminderWeekday: '', repeatIntervalDays: 0, reminderTime: '09:00', enabled: true, note: '11월 셋째 주일 기준' },
    { id: 'annual-christmas-banner', title: '현수막', anchorName: '성탄절', anchorType: 'fixed', month: 12, day: 25, week: 1, weekday: 0, easterOffsetDays: 0, manualAnchorDate: '', leadValue: 4, leadUnit: 'weeks', reminderWeekday: '', repeatIntervalDays: 0, reminderTime: '09:00', enabled: true, note: '' },
    { id: 'annual-anniversary-banner', title: '현수막', anchorName: '창립기념주일', anchorType: 'nth_weekday', month: 10, day: 1, week: 1, weekday: 0, easterOffsetDays: 0, manualAnchorDate: '', leadValue: 5, leadUnit: 'weeks', reminderWeekday: '', repeatIntervalDays: 0, reminderTime: '09:00', enabled: true, note: '10월 첫째 주일 기준' }
  ];
}

function ensureAnnualReminderDefaultsInDb_(ss) {
  const propertyKey = 'ANNUAL_REMINDER_DEFAULTS_SEEDED';
  const props = PropertiesService.getScriptProperties();
  const sheet = ss.getSheetByName(APP.SHEETS.ANNUAL_REMINDERS);
  if (!sheet || props.getProperty(propertyKey) === 'true') return false;
  if (sheet.getLastRow() > 1) {
    props.setProperty(propertyKey, 'true');
    return false;
  }
  const now = nowIso_();
  const rows = defaultAnnualReminderRules_().map(function (rule) {
    return annualReminderToRow_(rule, now, now);
  });
  if (rows.length) sheet.getRange(2, 1, rows.length, APP.ANNUAL_REMINDER_HEADERS.length).setValues(rows);
  props.setProperty(propertyKey, 'true');
  return rows.length > 0;
}

// -----------------------------------------------------------------------------
// 초기화·설정
// -----------------------------------------------------------------------------

function setupVerifiedCacheKey_(dbId) {
  return 'cah_setup_ok_v1_' + dbId;
}

function isSetupVerified_(dbId) {
  if (!dbId) return false;
  try { return !!CacheService.getScriptCache().get(setupVerifiedCacheKey_(dbId)); } catch (error) { return false; }
}

/** 짧은 동안 시트 구성을 다시 검사하지 않도록 표시해 둡니다. */
function markSetupVerified_(dbId) {
  if (!dbId) return;
  try { CacheService.getScriptCache().put(setupVerifiedCacheKey_(dbId), '1', 300); } catch (error) { /* ignore */ }
}

function ensureSetup_() {
  const props = PropertiesService.getScriptProperties();
  const dbId = propertyValue_(APP.DB_PROPERTY, APP.DB_PROPERTY_LEGACY);
  if (dbId) {
    if (isSetupVerified_(dbId)) return;
    let existingDb;
    try {
      existingDb = SpreadsheetApp.openById(dbId);
    } catch (error) {
      // 저장된 문서를 못 열었다고 새 문서를 만들어 버리면 기존 자료가 사라진 것처럼 보입니다.
      // 그래서 새 DB를 자동으로 만들지 않고, 원인을 알 수 있는 오류로 멈춥니다.
      throw new Error('저장된 스프레드시트를 열 수 없습니다. ScriptProperties의 ' + APP.DB_PROPERTY
        + ' 값과 교회 계정 권한을 확인해 주세요. (새 문서를 자동으로 만들지 않았습니다)');
    }
    if (props.getProperty(APP.DB_PROPERTY) !== dbId) props.setProperty(APP.DB_PROPERTY, dbId);
    ensureSchema_(existingDb);
    ensureSetupExtras_(existingDb);
    markSetupVerified_(dbId);
    return;
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (propertyValue_(APP.DB_PROPERTY, APP.DB_PROPERTY_LEGACY)) return;
    const ss = SpreadsheetApp.create('교회 행정 도우미 DB');
    ss.setSpreadsheetTimeZone(APP.TIME_ZONE);
    const first = ss.getSheets()[0];
    first.setName(APP.SHEETS.EVENTS);
    first.getRange(1, 1, 1, APP.EVENT_HEADERS.length).setValues([APP.EVENT_HEADERS]);
    createSheet_(ss, APP.SHEETS.MANAGERS, APP.MANAGER_HEADERS);
    createSheet_(ss, APP.SHEETS.MANAGER_ROSTER, APP.MANAGER_ROSTER_HEADERS);
    createSheet_(ss, APP.SHEETS.SHARES, APP.SHARE_HEADERS);
    createSheet_(ss, APP.SHEETS.SETTINGS, APP.SETTING_HEADERS);
    createSheet_(ss, APP.SHEETS.HISTORY, APP.HISTORY_HEADERS);
    createSheet_(ss, APP.SHEETS.WORSHIP_LINKS, APP.WORSHIP_LINK_HEADERS);
    createSheet_(ss, APP.SHEETS.ANNUAL_REMINDERS, APP.ANNUAL_REMINDER_HEADERS);
    createSheet_(ss, APP.SHEETS.INBOX_LOG, APP.INBOX_LOG_HEADERS);
    ensureAnnualReminderDefaultsInDb_(ss);
    styleDatabase_(ss);
    props.setProperty(APP.DB_PROPERTY, ss.getId());

    const settings = ss.getSheetByName(APP.SHEETS.SETTINGS);
    settings.getRange(2, 1, 6, 3).setValues([
      ['churchName', '우리교회', '화면과 출력물에 표시할 교회 이름'],
      ['calendarName', '우리교회 통합 일정', '공유 Google 캘린더 이름'],
      ['seniorPastorName', '', '주일 1·2부와 수요예배 설교자 기본값'],
      ['defaultLeadWeeks', '2', '새 일정의 기본 공지 시작 주수'],
      ['timeZone', APP.TIME_ZONE, '날짜와 시간 기준'],
      ['databaseUrl', ss.getUrl(), '원본 데이터 스프레드시트']
    ]);
    SpreadsheetApp.flush();
    markSetupVerified_(ss.getId());
  } finally {
    lock.releaseLock();
  }
  const created = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty(APP.DB_PROPERTY));
  ensureSetupExtras_(created);
  markSetupVerified_(created.getId());
}

/**
 * DB는 그대로 두고 빠진 것(캘린더·일정관리 폴더·관리자 토큰·기본 설정)만 채웁니다.
 * firstSetup()을 다시 돌리지 않아도 되도록 매 요청에서 이 함수만 조용히 확인합니다.
 */
function ensureSetupExtras_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (!propertyValue_(APP.CALENDAR_PROPERTY, APP.CALENDAR_PROPERTY_LEGACY)) {
    const calendar = CalendarApp.createCalendar('교회 행정 도우미 캘린더', {
      description: '교회 행사와 예배 일정을 함께 관리하는 공유 캘린더',
      timeZone: APP.TIME_ZONE,
      color: CalendarApp.Color.BLUE
    });
    props.setProperty(APP.CALENDAR_PROPERTY, calendar.getId());
  }
  ensureInboxFolder_();
  if (!props.getProperty(APP.TOKEN_PROPERTY)) props.setProperty(APP.TOKEN_PROPERTY, generateAdminToken_());
  if (ss) {
    try {
      const settings = getSettingsMap_();
      if (!settings.databaseUrl) setSetting_('databaseUrl', ss.getUrl(), '원본 데이터 스프레드시트');
      if (!settings.timeZone) setSetting_('timeZone', APP.TIME_ZONE, '날짜와 시간 기준');
    } catch (error) {
      console.warn('기본 설정 보완 생략: ' + error.message);
    }
  }
}

/**
 * 필요한 시트를 만들고, 이미 있는 시트의 머리글 순서가 다르면 열 이름을 기준으로 옮겨 맞춥니다.
 * (예전 CAH 화면이 만든 9열 수정이력 시트도 v1.32의 12열 구성으로 옮겨집니다.)
 */
function ensureSchema_(ss) {
  const required = [
    [APP.SHEETS.EVENTS, APP.EVENT_HEADERS],
    [APP.SHEETS.MANAGERS, APP.MANAGER_HEADERS],
    [APP.SHEETS.MANAGER_ROSTER, APP.MANAGER_ROSTER_HEADERS],
    [APP.SHEETS.SHARES, APP.SHARE_HEADERS],
    [APP.SHEETS.SETTINGS, APP.SETTING_HEADERS],
    [APP.SHEETS.HISTORY, APP.HISTORY_HEADERS],
    [APP.SHEETS.WORSHIP_LINKS, APP.WORSHIP_LINK_HEADERS],
    [APP.SHEETS.ANNUAL_REMINDERS, APP.ANNUAL_REMINDER_HEADERS],
    [APP.SHEETS.INBOX_LOG, APP.INBOX_LOG_HEADERS]
  ];
  let changed = false;
  required.forEach(function (item) {
    const name = item[0];
    const headers = item[1];
    let sheet = ss.getSheetByName(name);
    if (!sheet) {
      createSheet_(ss, name, headers);
      changed = true;
      return;
    }
    const lastRow = sheet.getLastRow();
    if (lastRow === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
      changed = true;
      return;
    }
    const width = Math.max(sheet.getLastColumn(), 1);
    const headerRow = sheet.getRange(1, 1, 1, width).getValues()[0].map(function (cell) {
      return String(cell == null ? '' : cell).trim();
    });
    const sameOrder = headers.every(function (header, index) { return headerRow[index] === header; });
    if (sameOrder) return;

    const indexByName = {};
    headerRow.forEach(function (header, index) {
      if (header && indexByName[header] == null) indexByName[header] = index;
    });
    const rows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, width).getValues() : [];
    const remapped = rows.map(function (row) {
      return headers.map(function (header) {
        const index = indexByName[header];
        return index == null ? '' : row[index];
      });
    });
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (remapped.length) sheet.getRange(2, 1, remapped.length, headers.length).setValues(remapped);
    if (width > headers.length) {
      sheet.getRange(1, headers.length + 1, Math.max(lastRow, 1), width - headers.length).clearContent();
    }
    changed = true;
  });
  if (ensureAnnualReminderDefaultsInDb_(ss)) changed = true;
  if (changed) styleDatabase_(ss);
}

function createSheet_(ss, name, headers) {
  const sheet = ss.insertSheet(name);
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.setFrozenRows(1);
  return sheet;
}

function styleDatabase_(ss) {
  ss.getSheets().forEach(function (sheet) {
    const lastColumn = Math.max(sheet.getLastColumn(), 1);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, lastColumn)
      .setBackground('#0B2B45')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold');
    sheet.autoResizeColumns(1, lastColumn);
  });
}

let __dbMemoId_ = '';
let __dbMemoSs_ = null;

function getDb_() {
  const id = propertyValue_(APP.DB_PROPERTY, APP.DB_PROPERTY_LEGACY);
  if (!id) throw new Error('아직 초기 설정이 끝나지 않았습니다. Apps Script 편집기에서 firstSetup()을 먼저 실행하세요.');
  if (__dbMemoId_ === id && __dbMemoSs_) return __dbMemoSs_;
  const ss = SpreadsheetApp.openById(id);
  __dbMemoId_ = id;
  __dbMemoSs_ = ss;
  return ss;
}

function getSheet_(name) {
  const sheet = getDb_().getSheetByName(name);
  if (!sheet) throw new Error(name + ' 시트를 찾지 못했습니다. firstSetup()을 다시 실행해 주세요.');
  return sheet;
}

function getCalendarId_() {
  const id = propertyValue_(APP.CALENDAR_PROPERTY, APP.CALENDAR_PROPERTY_LEGACY);
  if (!id) throw new Error('공유 캘린더가 설정되지 않았습니다. firstSetup()을 다시 실행해 주세요.');
  return id;
}

function getPublicSettings_() {
  const all = getSettingsMap_();
  return {
    churchName: all.churchName || '우리교회',
    calendarName: all.calendarName || '우리교회 통합 일정',
    seniorPastorName: all.seniorPastorName || '',
    defaultLeadWeeks: Number(all.defaultLeadWeeks) || 2,
    timeZone: all.timeZone || APP.TIME_ZONE,
    databaseUrl: all.databaseUrl || getDb_().getUrl(),
    calendarUrl: 'https://calendar.google.com/calendar/u/0/r?cid=' + encodeURIComponent(getCalendarId_())
  };
}

function getSettingsMap_() {
  const rows = getSheet_(APP.SHEETS.SETTINGS).getDataRange().getDisplayValues();
  const result = {};
  rows.slice(1).forEach(function (row) {
    if (row[0]) result[row[0]] = row[1];
  });
  return result;
}

function getSetting_(key) {
  return getSettingsMap_()[key] || '';
}

function setSetting_(key, value, description) {
  const sheet = getSheet_(APP.SHEETS.SETTINGS);
  const rows = sheet.getDataRange().getDisplayValues();
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0] === key) {
      sheet.getRange(i + 1, 1, 1, 3).setValues([[key, value, description || rows[i][2]]]);
      return;
    }
  }
  sheet.appendRow([key, value, description || '']);
}

// -----------------------------------------------------------------------------
// 형식·검증 도우미
// -----------------------------------------------------------------------------

function normalizeEventInput_(input) {
  const title = cleanText_(input.title, 160);
  if (!title) throw new Error('일정명을 입력해 주세요.');
  const startDate = normalizeDateCell_(input.startDate || String(input.start || '').slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error('시작 날짜를 확인해 주세요.');
  const legacyAllDay = toBoolean_(input.allDay);
  const hasStartTimeFlag = Object.prototype.hasOwnProperty.call(input, 'startTimeEnabled') && input.startTimeEnabled !== '';
  const hasEndTimeFlag = Object.prototype.hasOwnProperty.call(input, 'endTimeEnabled') && input.endTimeEnabled !== '';
  const startTimeEnabled = hasStartTimeFlag ? toBoolean_(input.startTimeEnabled) : !legacyAllDay;
  const endTimeEnabled = hasEndTimeFlag ? toBoolean_(input.endTimeEnabled) : !legacyAllDay;
  const allDay = !startTimeEnabled && !endTimeEnabled;
  const startTime = startTimeEnabled ? normalizeTime_(input.startTime || timeTextFromValue_(input.start)) : '';
  if (startTimeEnabled && !startTime) throw new Error('시작 시간을 입력하거나 시작 시간 사용을 해제해 주세요.');
  const endDate = normalizeDateCell_(input.endDate || String(input.end || '').slice(0, 10) || startDate) || startDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) throw new Error('종료 날짜를 확인해 주세요.');
  if (endDate < startDate) throw new Error('종료 날짜는 시작 날짜보다 빠를 수 없습니다.');
  const endTime = endTimeEnabled ? normalizeTime_(input.endTime || timeTextFromValue_(input.end)) : '';
  if (endTimeEnabled && !endTime) throw new Error('종료 시간을 입력하거나 종료 시간 사용을 해제해 주세요.');

  const storedStartTime = startTimeEnabled ? startTime : '00:00';
  const storedEndTime = endTimeEnabled ? endTime : '23:59';
  const start = startDate + (allDay ? '' : 'T' + storedStartTime);
  let end = endDate + (allDay ? '' : 'T' + storedEndTime);
  if (startTimeEnabled && endTimeEnabled && parseLocalDateTime_(end) <= parseLocalDateTime_(start)) {
    end = formatDate_(addDays_(parseDateOnly_(startDate), 1)) + 'T' + endTime;
  }

  const assignments = Array.isArray(input.assignments) ? input.assignments.map(function (item) {
    return {
      role: cleanText_(item.role, 60),
      name: cleanText_(item.name, 300),
      note: cleanText_(item.note, 120)
    };
  }).filter(function (item) { return item.role || item.name || item.note; }) : [];
  const sundayNightHost = sundayNightHostFromDescription_(input.description);
  const hasSundayEveningHost = assignments.some(function (item) {
    return canonicalAssignmentKey_(item.role) === canonicalAssignmentKey_('주일저녁예배 주관');
  });
  if (sundayNightHost && !hasSundayEveningHost) {
    assignments.push({
      role: '주일저녁예배 주관',
      name: sundayNightHost,
      note: '2026년도 예배담당표 주일밤'
    });
  }

  return {
    id: cleanText_(input.id, 80),
    title: title,
    start: start,
    end: end,
    allDay: allDay,
    startTimeEnabled: startTimeEnabled,
    endTimeEnabled: endTimeEnabled,
    category: cleanText_(input.category, 60) || '교회행사',
    location: cleanText_(input.location, 120),
    description: cleanText_(input.description, 2000),
    bulletinText: cleanText_(input.bulletinText, 500) || title,
    noticeLeadWeeks: clamp_(Number(input.noticeLeadWeeks) || 2, 1, 8),
    includeBulletin: input.includeBulletin === undefined ? true : toBoolean_(input.includeBulletin),
    assignments: assignments,
    calendarEventId: ''
  };
}

function calendarPayload_(event) {
  const worshipRecords = (event.assignments || []).map(function (item) {
    return { eventId: event.id, role: item.role, name: item.name, note: item.note || '' };
  });
  const hasWorshipRole = hasWorshipAssignments_(event.assignments);
  const seniorPastorName = hasWorshipRole ? getSetting_('seniorPastorName') : '';
  const eventDate = parseLocalDateTime_(event.start);
  const eventDateKey = eventDate ? formatDate_(eventDate) : '';
  const eventDay = eventDate ? eventDate.getDay() : 0;
  const dayServices = worshipServiceDefinitions_().filter(function (service) { return service.day === eventDay; });
  const dayHasValue = hasWorshipRole && dayServices.some(function (service) {
    return service.items.some(function (item) { return !!assignmentMatchByRole_(worshipRecords, item.role, seniorPastorName, eventDateKey).value; });
  });
  const worshipSummary = dayHasValue ? dayServices.map(function (service) {
    return service.name + (service.name.indexOf('주일') === 0 ? ' - ' : ': ') + service.items.map(function (item) {
      return item.label + ':' + (assignmentMatchByRole_(worshipRecords, item.role, seniorPastorName, eventDateKey).value || '미정');
    }).join(', ');
  }).join(' / ') : '';
  const vehicleOnly = event.assignments.length && event.assignments.every(function (item) {
    return /차량\s*운행/.test(String(item.role || ''));
  });
  const assignmentText = event.assignments.length
    ? '\n\n' + (vehicleOnly ? '차량운행 담당' : '임사자') + '\n' + event.assignments.map(function (item) {
      return '- ' + (item.role || '담당') + ': ' + (item.name || '미정') + (item.note ? ' (' + item.note + ')' : '');
    }).join('\n')
    : '';
  const timeFlags = eventTimeFlags_(event);
  const visibleTimeLabel = eventVisibleTimeLabel_(event);
  const completeTimedEvent = timeFlags.start && timeFlags.end;
  const selectedTimeText = visibleTimeLabel ? '\n\n선택한 시간\n- ' + visibleTimeLabel : '';
  const payload = {
    summary: worshipSummary || event.title,
    location: event.location,
    description: (event.description || '') + selectedTimeText + assignmentText + '\n\n[주보도우미 ID: ' + event.id + ']'
  };
  if (event.category === '준비알림') {
    payload.colorId = '6';
    payload.reminders = {
      useDefault: false,
      overrides: [{ method: 'popup', minutes: 0 }]
    };
  }
  if (event.allDay || !completeTimedEvent) {
    const nextDay = addDays_(parseDateOnly_(event.end || event.start), 1);
    payload.start = { date: event.start.slice(0, 10) };
    payload.end = { date: formatDate_(nextDay) };
  } else {
    payload.start = { dateTime: toRfc3339_(event.start), timeZone: APP.TIME_ZONE };
    payload.end = { dateTime: toRfc3339_(event.end), timeZone: APP.TIME_ZONE };
  }
  return payload;
}

function sortEvents_(a, b) {
  const aDate = parseLocalDateTime_(a && a.start);
  const bDate = parseLocalDateTime_(b && b.start);
  if (aDate && bDate && aDate.getTime() !== bDate.getTime()) return aDate.getTime() - bDate.getTime();
  return String((a && a.start) || '').localeCompare(String((b && b.start) || ''));
}

function parseLocalDateTime_(value) {
  const text = String(value == null ? '' : value).trim();
  // 시트 표시값은 "2026-12-21 9:00"처럼 공백과 한 자리 시로도 들어옵니다.
  const match = text.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] || 0), Number(match[5] || 0), Number(match[6] || 0), 0);
}

/** "2026-12-21 9:00", "2026-12-21T09:00" 모두에서 HH:MM을 꺼냅니다. */
function timeTextFromValue_(value) {
  const match = String(value == null ? '' : value).trim().match(/(?:^|[T\s]+)(\d{1,2}):(\d{2})/);
  if (!match) return '';
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return '';
  return pad2_(hour) + ':' + pad2_(minute);
}

function parseDateOnly_(value) {
  if (value instanceof Date && !isNaN(value)) return startOfDay_(value);
  return parseLocalDateTime_(normalizeDateCell_(value));
}

function normalizeDateCell_(value) {
  if (value instanceof Date && !isNaN(value)) return formatDate_(value);
  const text = String(value || '').trim();
  const iso = text.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (iso) return iso[1] + '-' + pad2_(iso[2]) + '-' + pad2_(iso[3]);
  const korean = text.match(/^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (korean) return korean[1] + '-' + pad2_(korean[2]) + '-' + pad2_(korean[3]);
  return '';
}

function normalizeTime_(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '';
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return '';
  return pad2_(hour) + ':' + pad2_(minute);
}

function toRfc3339_(localIso) {
  const date = parseLocalDateTime_(localIso);
  return Utilities.formatDate(date, APP.TIME_ZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function sundayOf_(date) {
  if (!date) return null;
  const result = startOfDay_(date);
  result.setDate(result.getDate() - result.getDay());
  return result;
}

function nextSunday_(date) {
  const result = startOfDay_(date);
  const diff = (7 - result.getDay()) % 7;
  result.setDate(result.getDate() + diff);
  return result;
}

// 월요일~토요일에는 다가오는 주일, 주일에는 오늘을 그 주의 주보일로 봅니다.
function currentWeekSunday_(date) {
  return nextSunday_(date);
}

function startOfDay_(date) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

function endOfDay_(date) {
  const result = new Date(date);
  result.setHours(23, 59, 59, 999);
  return result;
}

function addDays_(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + Number(days || 0));
  return result;
}

function addHourText_(time) {
  const parts = normalizeTime_(time).split(':');
  if (parts.length !== 2) return '';
  const hour = (Number(parts[0]) + 1) % 24;
  return pad2_(hour) + ':' + parts[1];
}

function formatDate_(date) {
  return Utilities.formatDate(date, APP.TIME_ZONE, 'yyyy-MM-dd');
}

function formatKoreanDate_(date) {
  return Utilities.formatDate(date, APP.TIME_ZONE, 'yyyy년 M월 d일') + '(' + '일월화수목금토'.charAt(date.getDay()) + ')';
}

function formatMonthDay_(date) {
  return Utilities.formatDate(date, APP.TIME_ZONE, 'M월 d일');
}

function formatMonthDayWeekday_(date) {
  return formatMonthDay_(date) + '(' + '일월화수목금토'.charAt(date.getDay()) + ')';
}

function formatTimeFromIso_(value) {
  const text = String(value == null ? '' : value).trim();
  const match = text.match(/(?:^|[T\s]+)(\d{1,2}):(\d{2})/);
  if (!match) return '';
  const hour = Number(match[1]);
  const minute = match[2];
  const period = hour < 12 ? '오전' : '오후';
  const displayHour = hour % 12 || 12;
  return period + ' ' + displayHour + ':' + minute;
}

function nowIso_() {
  return Utilities.formatDate(new Date(), APP.TIME_ZONE, "yyyy-MM-dd'T'HH:mm:ss");
}

function safeJsonArray_(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (ignore) {
    return [];
  }
}

function safeJsonObject_(value) {
  try {
    const parsed = JSON.parse(value || 'null');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (ignore) {
    return null;
  }
}

function toBoolean_(value) {
  if (typeof value === 'boolean') return value;
  return /^(true|1|yes|y|예|네)$/i.test(String(value || '').trim());
}

function cleanText_(value, maxLength) {
  return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLength || 1000);
}

function clamp_(number, min, max) {
  return Math.max(min, Math.min(max, number));
}

function pad2_(number) {
  return ('0' + Number(number)).slice(-2);
}

function guessCategory_(title) {
  if (/예배|기도회|성찬/.test(title)) return '예배';
  if (/회의|위원회|당회|구역회/.test(title)) return '회의';
  if (/교육|세미나|수련회|성경/.test(title)) return '교육';
  if (/봉사|구제|나눔/.test(title)) return '봉사';
  return '교회행사';
}

/* ============================================================================
 * 3. 설정값 · 폴더 · 토큰 도우미
 * ========================================================================== */

/** 새 이름(CAH_*)을 먼저 보고, 없으면 예전 이름(CHURCH_BULLETIN_*)을 봅니다. */
function propertyValue_(key, legacyKey) {
  const props = PropertiesService.getScriptProperties();
  const value = props.getProperty(key);
  if (value) return value;
  if (legacyKey) {
    const legacy = props.getProperty(legacyKey);
    if (legacy) {
      props.setProperty(key, legacy);
      return legacy;
    }
  }
  return '';
}

function currentDbId_() {
  try {
    return propertyValue_(APP.DB_PROPERTY, APP.DB_PROPERTY_LEGACY);
  } catch (error) {
    return '';
  }
}

function extractSpreadsheetId_(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  const fromUrl = text.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/);
  if (fromUrl) return fromUrl[1];
  const bare = text.match(/^([A-Za-z0-9_-]{20,})$/);
  return bare ? bare[1] : '';
}

function generateAdminToken_() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  for (let group = 0; group < 4; group++) {
    if (group) out += '-';
    for (let index = 0; index < 4; index++) {
      out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
  }
  return out;
}

function setupSummary_() {
  const props = PropertiesService.getScriptProperties();
  const dbId = props.getProperty(APP.DB_PROPERTY) || '';
  let spreadsheetUrl = '';
  let sheets = [];
  if (dbId) {
    try {
      const ss = SpreadsheetApp.openById(dbId);
      spreadsheetUrl = ss.getUrl();
      sheets = ss.getSheets().map(function (sheet) { return sheet.getName(); });
    } catch (error) { /* 열 수 없으면 비워 둡니다. */ }
  }
  let folderName = '';
  try {
    const folder = getInboxFolder_();
    folderName = folder ? folder.getName() : '';
  } catch (error) { /* ignore */ }
  return {
    spreadsheetUrl: spreadsheetUrl,
    sheets: sheets,
    calendarId: props.getProperty(APP.CALENDAR_PROPERTY) || '',
    inboxFolderId: props.getProperty(APP.INBOX_PROPERTY) || '',
    inboxFolderName: folderName,
    adminToken: props.getProperty(APP.TOKEN_PROPERTY) || '',
    note: 'adminToken은 화면 잠금에 입력하는 관리자 비밀번호입니다. 이 로그를 다른 사람과 공유하지 마세요.'
  };
}

/** 일정관리 폴더를 찾거나(없으면) 만듭니다. */
function ensureInboxFolder_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty(APP.INBOX_PROPERTY);
  if (saved) {
    try {
      const folder = DriveApp.getFolderById(saved);
      if (folder) return folder.getId();
    } catch (error) { /* 폴더가 지워졌으면 다시 찾습니다. */ }
  }
  const found = DriveApp.getFoldersByName(APP.INBOX_FOLDER_NAME);
  const folder = found.hasNext() ? found.next() : DriveApp.createFolder(APP.INBOX_FOLDER_NAME);
  props.setProperty(APP.INBOX_PROPERTY, folder.getId());
  return folder.getId();
}

function getInboxFolder_() {
  const id = PropertiesService.getScriptProperties().getProperty(APP.INBOX_PROPERTY);
  if (!id) return null;
  try { return DriveApp.getFolderById(id); } catch (error) { return null; }
}

/* ============================================================================
 * 4. Google 캘린더 REST 도우미
 *    (원본 v1.32는 '고급 캘린더 서비스'를 켜야 했지만, 이 판은 REST를 직접 부릅니다.
 *     앱스 스크립트 프로젝트에서 고급 서비스를 따로 켤 필요가 없습니다.)
 * ========================================================================== */

function calendarApiFetch_(path, method, bodyObj) {
  const calendarId = getCalendarId_();
  const url = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendarId) + path;
  const options = {
    method: method || 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  };
  if (bodyObj) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(bodyObj);
  }
  const response = UrlFetchApp.fetch(url, options);
  const code = response.getResponseCode();
  const text = response.getContentText();
  if (code === 404 || code === 410) {
    const gone = new Error('캘린더 일정을 찾을 수 없습니다 (이미 지워졌을 수 있습니다).');
    gone.calendarGone = true;
    throw gone;
  }
  if (code >= 300) throw new Error('캘린더 요청 실패 (' + code + '): ' + safeApiErrorText_(text));
  if (!text) return {};
  try { return JSON.parse(text); } catch (error) { return {}; }
}

function calEventInsert_(payload) {
  return calendarApiFetch_('/events', 'post', payload);
}

function calEventUpdate_(eventId, payload) {
  if (!eventId) return calEventInsert_(payload);
  return calendarApiFetch_('/events/' + encodeURIComponent(eventId), 'patch', payload);
}

function calEventRemove_(eventId) {
  if (!eventId) return { ok: true };
  try {
    calendarApiFetch_('/events/' + encodeURIComponent(eventId), 'delete');
    return { ok: true };
  } catch (error) {
    if (error && error.calendarGone) return { ok: true, gone: true };
    console.warn('캘린더 일정 삭제 생략: ' + error.message);
    return { ok: false, message: error.message };
  }
}

function calEventList_(calendarId, params) {
  const url = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendarId) + '/events'
    + buildQueryString_(params || {});
  const response = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  const code = response.getResponseCode();
  const text = response.getContentText();
  if (code >= 300) throw new Error('캘린더 목록 조회 실패 (' + code + '): ' + safeApiErrorText_(text));
  try { return JSON.parse(text); } catch (error) { return { items: [] }; }
}

function calAclInsert_(resource) {
  return calendarApiFetch_('/acl', 'post', resource);
}

function calAclUpdate_(ruleId, resource) {
  return calendarApiFetch_('/acl/' + encodeURIComponent(ruleId), 'patch', resource);
}

function calAclRemove_(ruleId) {
  return calendarApiFetch_('/acl/' + encodeURIComponent(ruleId), 'delete');
}

function buildQueryString_(params) {
  const parts = Object.keys(params || {}).filter(function (key) {
    return params[key] !== '' && params[key] != null;
  }).map(function (key) {
    return encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]));
  });
  return parts.length ? '?' + parts.join('&') : '';
}

function safeApiErrorText_(text) {
  try {
    const parsed = JSON.parse(text);
    return (parsed.error && (parsed.error.message || parsed.error.status)) || String(text).slice(0, 200);
  } catch (error) {
    return String(text || '').slice(0, 200);
  }
}

/* ============================================================================
 * 5. 일정관리 폴더 자동 처리 (TXT·CSV·JSON·MD·PDF·HWPX·Google 문서/시트)
 * ========================================================================== */

function inboxSummary_() {
  let folderId = '';
  let folderName = '';
  try {
    const folder = getInboxFolder_();
    if (folder) {
      folderId = folder.getId();
      folderName = folder.getName();
    }
  } catch (error) { /* ignore */ }
  return {
    folderId: folderId,
    folderName: folderName,
    recent: recentInboxLog_(20),
    note: '드라이브 「' + APP.INBOX_FOLDER_NAME + '」 폴더에 파일을 넣으면 10분마다(트리거 등록 시) 자동으로 읽습니다.'
  };
}

const INBOX_RETRY_LIMIT = 3;
const INBOX_RETRY_BASE_MINUTES = 360;
const INBOX_RETRY_MAX_MINUTES = 1440;

/** 처리이력의 처리일시 글자를 밀리초로 읽습니다. (시트가 날짜로 바꾼 값도 포함) */
function inboxLogTimestamp_(value) {
  if (value instanceof Date) return value.getTime();
  const match = String(value || '').match(/(20\d{2})[-./](\d{1,2})[-./](\d{1,2})[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6] || 0)).getTime();
  const parsed = new Date(value);
  return isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

/** 같은 파일(파일ID)의 처리이력을 최신부터 읽어 연속 실패 횟수와 마지막 실패 시각을 셉니다. */
function inboxRetryState_(fileName, fileId) {
  let consecutiveFailures = 0;
  let lastFailureAt = 0;
  try {
    const rows = getSheet_(APP.SHEETS.INBOX_LOG).getDataRange().getDisplayValues();
    for (let i = rows.length - 1; i >= 1; i--) {
      const row = rows[i];
      if (!row || !row[0]) continue;
      const sameFile = fileId ? String(row[2] || '') === String(fileId) : String(row[1] || '') === String(fileName || '');
      if (!sameFile) continue;
      const result = String(row[3] || '').trim();
      if (result === '성공') break;
      if (result === '실패') {
        consecutiveFailures++;
        if (!lastFailureAt) lastFailureAt = inboxLogTimestamp_(row[0]);
      }
    }
  } catch (error) { /* 처리이력을 못 읽으면 기존처럼 한 번 시도합니다. */ }
  return { consecutiveFailures: consecutiveFailures, lastFailureAt: lastFailureAt };
}

/**
 * 자동 실행용 재시도 제한: 연속 3회 실패하면 6시간→12시간→24시간 간격으로만 다시 시도합니다.
 * 새 파일은 이력이 없어 바로 처리되고, 화면의 수동 「지금 처리」는 force로 항상 재시도합니다.
 */
function inboxRetryDecision_(fileName, fileId, now) {
  const state = inboxRetryState_(fileName, fileId);
  if (state.consecutiveFailures < INBOX_RETRY_LIMIT) {
    return { allow: true, consecutiveFailures: state.consecutiveFailures };
  }
  const extra = Math.min(Math.max(0, state.consecutiveFailures - INBOX_RETRY_LIMIT), 2);
  const cooldownMinutes = Math.min(INBOX_RETRY_MAX_MINUTES, INBOX_RETRY_BASE_MINUTES * Math.pow(2, extra));
  const nowMs = (now || new Date()).getTime();
  const nextAllowedAt = state.lastFailureAt + cooldownMinutes * 60 * 1000;
  if (state.lastFailureAt && nowMs < nextAllowedAt) {
    const nextTime = Utilities.formatDate(new Date(nextAllowedAt), APP.TIME_ZONE, 'MM-dd HH:mm');
    return {
      allow: false,
      consecutiveFailures: state.consecutiveFailures,
      nextAllowedAt: nextAllowedAt,
      message: '같은 파일이 연속 ' + state.consecutiveFailures + '회 실패해 자동 재시도를 잠시 멈췄습니다(다음 자동 시도 ' + nextTime + ', 지금은 건너뜀). 새 파일을 넣거나 「지금 처리」로 다시 시도할 수 있습니다.'
    };
  }
  return { allow: true, consecutiveFailures: state.consecutiveFailures };
}

/** 임시 PDF 변환 문서를 휴지통으로 보내고, 실패하면 한 번 더 시도합니다. */
function trashTemporaryDocument_(id) {
  if (!id) return true;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      DriveApp.getFileById(id).setTrashed(true);
      return true;
    } catch (error) {
      console.warn('임시 문서 정리 실패: ' + ((error && error.message) || error));
    }
  }
  return false;
}

/**
 * 변환 도중 실행이 끊겨 남은 임시 Google 문서(일정관리_·일정추출_ 접두어)를 찾아 정리합니다.
 * 한 시간에 한 번만 돌고, 방금 만든 문서(30분 이내)는 건드리지 않습니다.
 */
function cleanupStaleInboxTempDocuments_() {
  try {
    const cache = CacheService.getScriptCache();
    if (cache.get('cah_temp_cleanup_v1')) return 0;
    cache.put('cah_temp_cleanup_v1', '1', 3600);
  } catch (error) { /* 캐시를 못 쓰면 계속 진행 */ }
  let trashed = 0;
  const now = new Date().getTime();
  ['일정관리_', '일정추출_'].forEach(function (prefix) {
    try {
      if (typeof DriveApp.searchFiles !== 'function') return;
      const files = DriveApp.searchFiles("trashed = false and title contains '" + prefix + "'");
      while (files.hasNext()) {
        const file = files.next();
        let updatedAt = now;
        try { updatedAt = file.getLastUpdated().getTime(); } catch (error) { updatedAt = now; }
        if (updatedAt && now - updatedAt < 30 * 60 * 1000) continue;
        try { file.setTrashed(true); trashed++; } catch (error) { /* ignore */ }
      }
    } catch (error) {
      console.warn('임시 문서 일괄 정리 생략: ' + ((error && error.message) || error));
    }
  });
  return trashed;
}

/**
 * 일정관리 폴더의 모든 파일을 차례로 처리합니다.
 *  · 일정으로 반영된 파일만 휴지통으로 보냅니다.
 *  · 해석에 실패한 파일은 그대로 보존하고 처리이력 시트에 이유를 남깁니다.
 *  · 같은 파일이 연속 실패하면 자동 실행은 백오프로 건너뛰어 OCR 한도를 태우지 않습니다.
 */
function processScheduleInboxFolder(options) {
  const force = !!(options && options.force === true);
  ensureSetup_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    console.log('processScheduleInboxFolder: 다른 처리 작업이 실행 중이라 건너뜁니다.');
    return { ok: false, busy: true, total: 0, processed: 0, failed: 0, skipped: 0, trashed: 0, items: [] };
  }
  try {
    const folder = getInboxFolder_();
    if (!folder) throw new Error('일정관리 폴더를 찾을 수 없습니다. 설정에서 폴더 ID를 확인하세요.');
    const output = { ok: true, time: nowIso_(), total: 0, processed: 0, failed: 0, skipped: 0, trashed: 0, items: [] };
    try { cleanupStaleInboxTempDocuments_(); } catch (error) { /* 정리 실패는 본 처리에 영향 없음 */ }
    const files = folder.getFiles();
    while (files.hasNext() && output.total < APP.MAX_INBOX_FILES) {
      const file = files.next();
      output.total++;
      let item;
      try { item = processOneInboxFile_(file, { force: force }); }
      catch (error) { item = { ok: false, file: file.getName(), fileId: file.getId(), error: String((error && error.message) || error) }; }
      if (item.ok) output.processed++;
      else if (item.skipped) output.skipped++;
      else output.failed++;
      if (item.trashed) output.trashed++;
      output.items.push(item);
    }
    console.log('일정관리 폴더 처리: ' + JSON.stringify({ total: output.total, processed: output.processed, failed: output.failed, skipped: output.skipped, trashed: output.trashed }));
    return output;
  } finally {
    lock.releaseLock();
  }
}

function apiProcessInbox_(options) {
  // 화면의 「지금 처리」는 사용자가 직접 요청한 수동 재시도이므로 실패 대기(백오프)를 건너뜁니다.
  const force = !options || options.force !== false;
  return processScheduleInboxFolder({ force: force });
}

function apiUploadInboxFile_(request) {
  ensureSetup_();
  const fileName = sanitizeInboxFileName_(request && request.fileName);
  const base64 = String((request && request.base64) || '');
  if (!fileName) throw new Error('파일 이름이 없습니다.');
  if (!base64) throw new Error('파일 내용이 비어 있습니다.');
  if (!/\.(txt|csv|json|md|pdf|hwpx)$/i.test(fileName)) {
    throw new Error('TXT·CSV·JSON·MD·PDF·HWPX 파일만 올릴 수 있습니다.');
  }
  let bytes;
  try { bytes = Utilities.base64Decode(String(base64).replace(/^data:[^;]+;base64,/, '')); }
  catch (error) { throw new Error('파일 내용을 읽지 못했습니다.'); }
  if (bytes.length > APP.PDF_MAX_BYTES) throw new Error('파일은 8MB 이하만 올릴 수 있습니다.');
  const folder = getInboxFolder_();
  if (!folder) throw new Error('일정관리 폴더를 찾을 수 없습니다. 설정에서 폴더를 확인하세요.');
  const blob = Utilities.newBlob(bytes, mimeForInboxName_(fileName), fileName);
  const file = folder.createFile(blob);
  let item;
  try { item = processOneInboxFile_(file, { force: true }); }
  catch (error) { item = { ok: false, file: fileName, fileId: file.getId(), error: String((error && error.message) || error) }; }
  return { upload: { fileName: fileName, fileId: file.getId() }, item: item, summary: inboxSummary_() };
}

function sanitizeInboxFileName_(name) {
  return String(name || '').replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 120);
}

function mimeForInboxName_(name) {
  const lower = String(name).toLowerCase();
  if (/\.txt$/.test(lower)) return 'text/plain';
  if (/\.csv$/.test(lower)) return 'text/csv';
  if (/\.json$/.test(lower)) return 'application/json';
  if (/\.md$/.test(lower)) return 'text/markdown';
  if (/\.pdf$/.test(lower)) return 'application/pdf';
  if (/\.hwpx$/.test(lower)) return 'application/haansofthwpx';
  return 'application/octet-stream';
}

function processOneInboxFile_(file, options) {
  const name = file.getName();
  const id = file.getId();
  const mime = file.getMimeType();
  const now = nowIso_();
  if (!(options && options.force)) {
    const decision = inboxRetryDecision_(name, id, new Date());
    if (!decision.allow) {
      return { ok: false, skipped: true, file: name, fileId: id, error: decision.message };
    }
  }
  try {
    const text = extractInboxText_(file, mime);
    if (!text || !String(text).trim()) throw new Error('파일에서 글자를 추출하지 못했습니다.');
    const candidates = extractTextImportCandidates_(text, name, '').map(function (item) {
      item.selected = true;
      if (!item.importMode) item.importMode = (item.assignments && item.assignments.length) ? 'assignments' : 'schedule';
      return item;
    });
    if (!candidates.length) throw new Error('일정이나 예배 담당자를 해석하지 못했습니다. 원문 형식을 확인해 주세요.');
    const before = getAllEvents_().length;
    const result = saveImportedEvents(candidates);
    const after = getAllEvents_().length;
    const createdCount = Math.max(0, after - before);
    const updatedCount = Math.max(0, (result.count || 0) - createdCount);
    let trashNote = '삭제됨(휴지통)';
    let trashed = true;
    try { file.setTrashed(true); }
    catch (error) { trashed = false; trashNote = '휴지통 이동 실패: ' + ((error && error.message) || error); }
    logInbox_(now, name, id, '성공', createdCount, updatedCount, '후보 ' + candidates.length + '건 처리', '', trashNote);
    return { ok: true, file: name, fileId: id, created: createdCount, updated: updatedCount, candidates: candidates.length, trashed: trashed };
  } catch (error) {
    const message = String((error && error.message) || error);
    logInbox_(now, name, id, '실패', 0, 0, '', message, '보존됨');
    return { ok: false, file: name, fileId: id, error: message };
  }
}

/** 폴더 파일에서 글자를 뽑습니다. 신형 한글 문서(.hwpx)는 압축을 풀어 본문·표 글자를 읽습니다. */
function extractInboxText_(file, mime) {
  const name = file.getName();
  const id = file.getId();
  if (mime === 'application/vnd.google-apps.document') {
    return extractDocumentImportText_(DocumentApp.openById(id).getBody());
  }
  if (mime === 'application/vnd.google-apps.spreadsheet') {
    const spreadsheet = SpreadsheetApp.openById(id);
    return spreadsheet.getSheets().map(function (sheet) {
      return sheet.getDataRange().getDisplayValues().map(function (row) {
        return row.map(function (cell) { return String(cell == null ? '' : cell); }).join('\t');
      }).join('\n');
    }).join('\n');
  }
  if (/\.hwpx$/i.test(name) || /haansofthwpx/i.test(String(mime || ''))) {
    return hwpxToText_(file);
  }
  if (/\.hwp$/i.test(name) || /haansofthwp/i.test(String(mime || ''))) {
    throw new Error('구형 한글 문서(.hwp)는 글자를 읽을 수 없습니다. 한글에서 «다른 이름으로 저장 → PDF»로 저장해 올려 주세요.');
  }
  if (/^text\//.test(String(mime || '')) || /\.(txt|csv|json|md)$/i.test(name)) {
    const blob = file.getBlob();
    let text = blob.getDataAsString('UTF-8');
    if (text.indexOf('\uFFFD') >= 0) {
      try { text = blob.getDataAsString('EUC-KR'); } catch (error) { /* UTF-8 결과를 그대로 씁니다. */ }
    }
    return String(text).replace(/^\uFEFF/, '');
  }
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) {
    const convertedId = convertPdfToDocument_(file.getBlob().getBytes(), '일정관리_' + new Date().getTime() + '_' + name.replace(/\.pdf$/i, ''));
    try {
      return extractDocumentImportText_(DocumentApp.openById(convertedId).getBody());
    } finally {
      trashTemporaryDocument_(convertedId);
    }
  }
  throw new Error('지원하지 않는 파일 형식입니다 (' + mime + '). TXT·CSV·JSON·MD·PDF·HWPX·Google 문서/시트만 처리합니다.');
}

/**
 * 신형 한글 문서(.hwpx)는 ZIP 묶음입니다. Contents/section*.xml 안의 <hp:t> 글자를
 * 문단·표 칸 경계를 살려 텍스트로 바꿉니다.
 */
function hwpxToText_(file) {
  const blobs = Utilities.unzip(file.getBlob());
  const sections = (blobs || []).filter(function (entry) {
    const entryName = String(entry.getName() || '');
    return /(?:^|\/)section\d*\.xml$/i.test(entryName) || /(?:^|\/)content\.hml$/i.test(entryName);
  }).sort(function (a, b) { return String(a.getName()).localeCompare(String(b.getName())); });
  if (!sections.length) throw new Error('한글 문서(.hwpx) 안에서 본문(section xml)을 찾지 못했습니다.');
  const parts = sections.map(function (entry) {
    let xml = '';
    try { xml = entry.getDataAsString('UTF-8'); }
    catch (error) { xml = String(entry.getDataAsString()); }
    return hwpxXmlToText_(xml);
  });
  return parts.join('\n');
}

function hwpxXmlToText_(value) {
  let text = String(value || '');
  text = text.replace(/<hp:lineBreak\s*\/>/g, '\n');
  text = text.replace(/<hp:tab\s*\/>/g, '\t');
  text = text.replace(/<\/hp:p>/g, '\n');
  text = text.replace(/<\/hp:tr>/g, '\n');
  text = text.replace(/<\/hp:tc>/g, '\t');
  text = text.replace(/<[^>]+>/g, '');
  text = text.replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-fA-F]+);/g, function (match, hex) {
      try { return String.fromCharCode(parseInt(hex, 16)); } catch (error) { return match; }
    });
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** PDF를 Google 문서로 변환해 글자를 얻습니다 (Drive v2 변환 업로드). 임시 문서는 부른 쪽에서 지웁니다. */
function convertPdfToDocument_(bytes, title) {
  const url = 'https://www.googleapis.com/upload/drive/v2/files?uploadType=media&convert=true&ocr=true';
  const response = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/pdf',
    payload: bytes,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error('PDF를 문서로 변환하지 못했습니다 (' + code + '): ' + safeApiErrorText_(response.getContentText()));
  }
  const parsed = JSON.parse(response.getContentText() || '{}');
  if (!parsed.id) throw new Error('PDF 변환 결과에서 문서 ID를 받지 못했습니다.');
  try {
    DriveApp.getFileById(parsed.id).setName(String(title || 'PDF 변환').slice(0, 120));
  } catch (error) { /* 이름 변경은 실패해도 괜찮습니다. */ }
  return parsed.id;
}

function logInbox_(time, fileName, fileId, result, created, updated, detail, error, fileAction) {
  getSheet_(APP.SHEETS.INBOX_LOG).appendRow([
    time, fileName, fileId, result, created, updated, detail || '', error || '', fileAction || ''
  ]);
}

function recentInboxLog_(limit) {
  const values = getSheet_(APP.SHEETS.INBOX_LOG).getDataRange().getDisplayValues();
  return values.slice(1).filter(function (row) { return row[0]; }).slice(-limit).reverse().map(function (row) {
    return {
      time: row[0], fileName: row[1], fileId: row[2], result: row[3],
      created: Number(row[4]) || 0, updated: Number(row[5]) || 0,
      detail: row[6] || '', error: row[7] || '', fileAction: row[8] || ''
    };
  });
}

/* ============================================================================
 * 6. 화면 설정 탭에서 쓰는 API
 * ========================================================================== */

function apiSetInboxFolder_(folderId) {
  ensureSetup_();
  const id = String(folderId || '').trim();
  if (!id) throw new Error('폴더 ID를 입력하세요.');
  let folder;
  try { folder = DriveApp.getFolderById(id); }
  catch (error) { throw new Error('해당 ID의 폴더를 찾을 수 없습니다. 폴더 주소의 마지막 부분(예: 1AbC…)을 붙여넣으세요.'); }
  PropertiesService.getScriptProperties().setProperty(APP.INBOX_PROPERTY, id);
  setSetting_('inboxFolderId', id, '일정관리 폴더 ID');
  return { inboxFolderId: id, inboxFolderName: folder.getName(), message: '일정관리 폴더를 「' + folder.getName() + '」로 바꿨습니다.' };
}

function apiSetDatabase_(urlOrId) {
  const id = extractSpreadsheetId_(urlOrId);
  if (!id) throw new Error('스프레드시트 주소나 ID를 확인하세요.');
  let ss;
  try { ss = SpreadsheetApp.openById(id); }
  catch (error) { throw new Error('그 스프레드시트를 열 수 없습니다. 교회 Workspace 계정에 권한이 있는지 확인하세요.'); }
  PropertiesService.getScriptProperties().setProperty(APP.DB_PROPERTY, id);
  ensureSchema_(ss);
  ensureSetupExtras_(ss);
  markSetupVerified_(id);
  return {
    spreadsheetUrl: ss.getUrl(),
    sheets: ss.getSheets().map(function (sheet) { return sheet.getName(); }),
    message: '데이터 스프레드시트를 연결했습니다. 화면을 새로 동기화하면 저장된 일정이 보입니다.'
  };
}

function apiServerInfo_() {
  ensureSetup_();
  const ss = getDb_();
  const props = PropertiesService.getScriptProperties();
  let folderName = '';
  try {
    const folder = getInboxFolder_();
    folderName = folder ? folder.getName() : '';
  } catch (error) { /* ignore */ }
  return {
    app: APP.NAME,
    version: APP.VERSION,
    time: nowIso_(),
    timezone: APP.TIME_ZONE,
    spreadsheetUrl: ss.getUrl(),
    sheets: ss.getSheets().map(function (sheet) { return sheet.getName(); }),
    calendarId: props.getProperty(APP.CALENDAR_PROPERTY) || '',
    inboxFolderId: props.getProperty(APP.INBOX_PROPERTY) || '',
    inboxFolderName: folderName,
    events: getAllEvents_().length,
    histories: getAssignmentHistories_().length
  };
}
