/* ============================================================
 * 0. 연결 계층 — GitHub Pages 화면 ↔ 교회 Apps Script JSON API
 *    · 웹앱 주소와 관리자 토큰은 이 브라우저에만 저장합니다.
 *    · 화면 코드는 원본 v1.32와 같게 두고, 서버 호출(gas)만 이 계층을 거칩니다.
 * ============================================================ */
const CAH_LS_URL = 'cah.apiUrl';
const CAH_LS_TOKEN = 'cah.token';
const CAH_LS_CACHE = 'cah.cache.v132';
const CAH_LS_MONTH_CACHE = 'cah_month_cache_v1';
const CAH_SS_TOKEN = 'cah.sessionToken';
const CAH = { url: '', token: '', keep: true };
const CAH_LOOKS_LIKE_URL = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/(?:exec|dev)$/;
/* 교회 Workspace 계정의 「교회 행정 도우미 API」 웹앱 주소(공개 엔드포인트).
 * 관리자 토큰이 없으므로 이 주소 하나만으로는 데이터에 접근할 수 없습니다. */
const CAH_DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbyeeKgAZzTBekV98KKcdLhlWPUu9bZoFHxPHvEw_xj3AXkalcZJ57Q4AbK50OkWJpexxA/exec';

function cahLoadConfig() {
  try {
    CAH.url = localStorage.getItem(CAH_LS_URL) || CAH_DEFAULT_URL;
    const savedToken = localStorage.getItem(CAH_LS_TOKEN);
    CAH.token = savedToken || sessionStorage.getItem(CAH_SS_TOKEN) || '';
    CAH.keep = !!savedToken;
  } catch (error) { /* 저장소를 못 쓰면 잠금 화면부터 시작합니다. */ }
}
function cahPersistConfig() {
  try {
    localStorage.setItem(CAH_LS_URL, CAH.url || '');
    if (CAH.keep) {
      localStorage.setItem(CAH_LS_TOKEN, CAH.token || '');
      sessionStorage.removeItem(CAH_SS_TOKEN);
    } else {
      sessionStorage.setItem(CAH_SS_TOKEN, CAH.token || '');
      localStorage.removeItem(CAH_LS_TOKEN);
    }
  } catch (error) { /* ignore */ }
}
function cahClearToken() {
  try {
    localStorage.removeItem(CAH_LS_TOKEN);
    sessionStorage.removeItem(CAH_SS_TOKEN);
  } catch (error) { /* ignore */ }
  CAH.token = '';
}
function cahReadCache() {
  try {
    const raw = localStorage.getItem(CAH_LS_CACHE);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved || !saved.data) return null;
    if (saved.url && CAH.url && saved.url !== CAH.url) return null;
    return saved.data;
  } catch (error) { return null; }
}
function cahWriteCache(data) {
  try {
    localStorage.setItem(CAH_LS_CACHE, JSON.stringify({ url: CAH.url, at: Date.now(), data: data }));
  } catch (error) { /* 저장 공간 부족은 무시합니다. */ }
}

/* 월간 캘린더 캐시 — 주소+월 키로 저장하고 최근 몇 달만 남깁니다. */
function cahMonthCacheKey(month) {
  return String(CAH.url || '') + '|' + String(month || '');
}
function cahReadMonthCache(month) {
  try {
    const raw = localStorage.getItem(CAH_LS_MONTH_CACHE);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    const entry = saved && saved.entries && saved.entries[cahMonthCacheKey(month)];
    if (!entry || !entry.data || !Array.isArray(entry.data.days) || !entry.data.days.length) return null;
    return entry.data;
  } catch (error) { return null; }
}
function cahWriteMonthCache(month, data) {
  try {
    if (!data || !Array.isArray(data.days) || !data.days.length) return;
    let saved = {};
    const raw = localStorage.getItem(CAH_LS_MONTH_CACHE);
    if (raw) { try { saved = JSON.parse(raw) || {}; } catch (error) { saved = {}; } }
    if (!saved.entries || typeof saved.entries !== 'object') saved.entries = {};
    const prefix = String(CAH.url || '') + '|';
    Object.keys(saved.entries).forEach(function (key) {
      if (key.indexOf(prefix) !== 0) delete saved.entries[key];
    });
    saved.entries[cahMonthCacheKey(month)] = { at: Date.now(), data: data };
    const keys = Object.keys(saved.entries);
    if (keys.length > 4) {
      keys.sort(function (a, b) { return (saved.entries[a].at || 0) - (saved.entries[b].at || 0); });
      keys.slice(0, keys.length - 4).forEach(function (key) { delete saved.entries[key]; });
    }
    localStorage.setItem(CAH_LS_MONTH_CACHE, JSON.stringify(saved));
  } catch (error) { /* 저장 공간 부족은 무시합니다. */ }
}
function cahRemoveMonthCache(month) {
  try {
    const raw = localStorage.getItem(CAH_LS_MONTH_CACHE);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && saved.entries) {
      delete saved.entries[cahMonthCacheKey(month)];
      localStorage.setItem(CAH_LS_MONTH_CACHE, JSON.stringify(saved));
    }
  } catch (error) { /* ignore */ }
}
function cahClearMonthCache() {
  try { localStorage.removeItem(CAH_LS_MONTH_CACHE); } catch (error) { /* ignore */ }
}

function cahFetch(url, body, timeoutMs) {
  if (!url) return Promise.reject(new Error('Apps Script 웹앱 주소가 없습니다.'));
  const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const timer = controller ? setTimeout(function () { try { controller.abort(); } catch (error) { /* ignore */ } }, timeoutMs || 60000) : null;
  const options = {
    method: 'POST', redirect: 'follow', cache: 'no-store',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body || {})
  };
  if (controller) options.signal = controller.signal;
  return fetch(url, options).then(function (response) {
    if (timer) clearTimeout(timer);
    if (!response.ok) throw new Error('서버 응답 오류 (' + response.status + ')');
    return response.text();
  }, function (error) {
    if (timer) clearTimeout(timer);
    if (error && error.name === 'AbortError') throw new Error('서버 응답이 늦어 시간이 초과되었습니다. 잠시 후 다시 시도하세요.');
    throw new Error('서버에 연결하지 못했습니다. 인터넷 연결과 웹앱 주소를 확인하세요.');
  }).then(function (text) {
    let parsed;
    try { parsed = JSON.parse(text); }
    catch (error) {
      throw new Error('서버 응답을 해석하지 못했습니다. 웹앱을 "모든 사용자" 액세스로 배포했는지 확인하세요.');
    }
    if (!parsed.ok) {
      const failure = new Error(parsed.error || '요청을 처리하지 못했습니다.');
      failure.code = parsed.code || '';
      throw failure;
    }
    return parsed.data;
  });
}

/** 원본 v1.32가 부르던 서버 함수 이름을 그대로 API action으로 보냅니다. */
function cahApi(action, args, timeoutMs) {
  if (!CAH.url) return Promise.reject(new Error('먼저 웹앱 주소와 관리자 토큰을 입력해 연결하세요.'));
  return cahFetch(CAH.url, { action: action, token: CAH.token, args: args || [] }, timeoutMs || 90000);
}

function cahShowLock(message) {
  const lock = document.getElementById('cahLock');
  const app = document.getElementById('cahApp');
  if (app) app.classList.add('hidden');
  const loading = document.getElementById('loading');
  if (loading) loading.classList.add('hidden');
  const mobileNav = document.getElementById('cahMobileNav');
  if (mobileNav) mobileNav.classList.add('hidden');
  if (!lock) return;
  lock.classList.remove('hidden');
  document.getElementById('cahLockUrl').value = CAH.url || CAH_DEFAULT_URL;
  document.getElementById('cahLockToken').value = '';
  const errorBox = document.getElementById('cahLockError');
  if (message) {
    errorBox.textContent = message;
    errorBox.classList.remove('hidden');
  } else {
    errorBox.classList.add('hidden');
  }
  document.getElementById('cahLockDesc').textContent = '관리자 토큰을 입력하면 잠금이 풀립니다.';
}
function cahShowApp() {
  const lock = document.getElementById('cahLock');
  const app = document.getElementById('cahApp');
  if (lock) lock.classList.add('hidden');
  if (app) app.classList.remove('hidden');
  const mobileNav = document.getElementById('cahMobileNav');
  if (mobileNav) mobileNav.classList.remove('hidden');
}
async function cahSubmitLock(event) {
  event.preventDefault();
  const url = String(value('cahLockUrl') || '').trim() || CAH_DEFAULT_URL;
  const token = String(value('cahLockToken') || '').trim();
  const keep = !!document.getElementById('cahLockKeep').checked;
  const errorBox = document.getElementById('cahLockError');
  const button = document.getElementById('cahLockButton');
  errorBox.classList.add('hidden');
  if (!CAH_LOOKS_LIKE_URL.test(url)) {
    errorBox.textContent = 'Apps Script 웹앱 주소(https://script.google.com/macros/s/…/exec)를 입력하세요.';
    errorBox.classList.remove('hidden');
    return;
  }
  if (!token) {
    errorBox.textContent = '관리자 토큰을 입력하세요.';
    errorBox.classList.remove('hidden');
    return;
  }
  button.disabled = true;
  button.textContent = '연결 중…';
  try {
    const info = await cahFetch(url, { action: 'ping' }, 20000);
    if (info && info.setupDone === false) {
      throw new Error('서버 초기 설정이 필요합니다. Apps Script 편집기에서 firstSetup()을 먼저 실행하세요.');
    }
    const data = await cahFetch(url, { action: 'getBootstrapData', token: token, args: [] }, 90000);
    CAH.url = url;
    CAH.token = token;
    CAH.keep = keep;
    cahPersistConfig();
    state.data = data;
    cahWriteCache(data);
    applyServerInfoFromBootstrap(data, info);
    state.dashboardWindow = buildLocalDashboardWindow(value('dashboardWeekDate') || data.nextIssueSunday);
    cahShowApp();
    renderAll();
    showToast('교회 행정 도우미에 연결되었습니다.');
  } catch (error) {
    errorBox.textContent = error.message || '연결하지 못했습니다.';
    errorBox.classList.remove('hidden');
  } finally {
    button.disabled = false;
    button.textContent = '잠금 해제';
  }
}

/* ---------- 초대 링크(#token=…&api=…) 자동 로그인 ----------
 * 교역자에게는 https://…/church-admin-helper/#token=<토큰> 링크 하나만 나눠 주면
 * 한 번 누르는 것으로 연결·저장까지 끝납니다. 토큰은 주소창에서 즉시 지웁니다. */
function cahParseInviteHash(hash) {
  const source = (hash === undefined || hash === null)
    ? ((typeof location !== 'undefined' && location.hash) ? location.hash : '')
    : String(hash);
  const raw = source.replace(/^#/, '');
  if (!raw) return null;
  const params = {};
  raw.split('&').forEach(function (part) {
    if (!part) return;
    const index = part.indexOf('=');
    const key = index >= 0 ? part.slice(0, index) : part;
    const val = index >= 0 ? part.slice(index + 1) : '';
    try { params[decodeURIComponent(key)] = decodeURIComponent(val.replace(/\+/g, ' ')); }
    catch (error) { params[key] = val; }
  });
  const token = String(params.token || '').trim();
  if (!token) return null;
  const api = String(params.api || '').trim();
  return { token: token, api: api };
}
function cahClearInviteHash() {
  try {
    if (typeof location === 'undefined' || typeof history === 'undefined' || !history.replaceState) return;
    if (!location.hash) return;
    history.replaceState(null, '', location.pathname + location.search);
  } catch (error) { /* 주소창을 못 바꾸면 저장은 그대로 진행합니다. */ }
}
async function cahAutoLoginFromHash() {
  const invite = cahParseInviteHash();
  if (!invite) return false;
  const url = CAH_LOOKS_LIKE_URL.test(invite.api) ? invite.api : CAH_DEFAULT_URL;
  const token = invite.token;
  // 해시의 토큰은 검증을 기다리지 않고 주소창에서 바로 지웁니다.
  cahClearInviteHash();
  cahShowLock('');
  const desc = document.getElementById('cahLockDesc');
  if (desc) desc.textContent = '초대 링크로 연결을 확인하는 중입니다…';
  const button = document.getElementById('cahLockButton');
  if (button) { button.disabled = true; button.textContent = '연결 중…'; }
  try {
    const info = await cahFetch(url, { action: 'ping' }, 20000);
    if (info && info.setupDone === false) {
      throw new Error('서버 초기 설정이 필요합니다. Apps Script 편집기에서 firstSetup()을 먼저 실행하세요.');
    }
    const data = await cahFetch(url, { action: 'getBootstrapData', token: token, args: [] }, 90000);
    CAH.url = url;
    CAH.token = token;
    CAH.keep = true;
    cahPersistConfig();
    state.data = data;
    cahWriteCache(data);
    applyServerInfoFromBootstrap(data, info);
    state.dashboardWindow = buildLocalDashboardWindow(value('dashboardWeekDate') || data.nextIssueSunday);
    cahShowApp();
    renderAll();
    showToast('초대 링크로 연결되었습니다.');
    return true;
  } catch (error) {
    cahShowLock('초대 링크로 연결하지 못했습니다. ' + (error.message || '토큰을 확인하세요.'));
    return false;
  } finally {
    if (button) { button.disabled = false; button.textContent = '잠금 해제'; }
  }
}

/* 설정 탭의 접속 · 보안 카드 */
async function cahTestConnection() {
  const url = String(value('connUrl') || '').trim();
  const token = String(value('connToken') || '').trim();
  const box = document.getElementById('connTestResult');
  box.innerHTML = '<div class="notice-box">확인 중…</div>';
  try {
    const info = await cahFetch(url, { action: 'ping' }, 20000);
    const data = await cahFetch(url, { action: 'getBootstrapData', token: token, args: [] }, 90000);
    box.innerHTML = '<div class="notice-box">연결 성공 · 서버 v' + escapeHtml(info.version || '')
      + ' · 일정 ' + (data.events || []).length + '건 · 주보 담당자 ' + ((data.managers || []).length) + '건</div>';
  } catch (error) {
    box.innerHTML = '<div class="notice-box">연결 실패: ' + escapeHtml(error.message) + '</div>';
  }
}
async function cahSaveConnection() {
  const url = String(value('connUrl') || '').trim();
  const token = String(value('connToken') || '').trim();
  if (!CAH_LOOKS_LIKE_URL.test(url)) { showToast('웹앱 주소(…/exec)를 확인하세요.', true); return; }
  if (!token) { showToast('관리자 토큰을 입력하세요.', true); return; }
  CAH.url = url;
  CAH.token = token;
  CAH.keep = true;
  cahPersistConfig();
  try {
    await refreshData('접속 정보를 저장하고 최신 자료로 동기화했습니다.');
  } catch (error) {
    showToast(error.message, true);
  }
}
function cahLockNow() {
  cahClearToken();
  state.data = null;
  cahShowLock('');
}
function cahClearCache() {
  try {
    localStorage.removeItem(CAH_LS_CACHE);
    localStorage.removeItem(CAH_LS_MONTH_CACHE);
  } catch (error) { /* ignore */ }
  showToast('저장된 화면 캐시를 비웠습니다.');
}
async function cahAttachDatabase() {
  const target = String(value('connDatabase') || '').trim();
  if (!target) { showToast('스프레드시트 주소나 ID를 입력하세요.', true); return; }
  if (!confirm('이 스프레드시트를 교회 행정 도우미 데이터로 연결할까요?\n기존 문서는 그대로 두고 이어서 읽고 씁니다.')) return;
  setLoading(true, '스프레드시트를 확인하고 시트 구성을 맞추는 중입니다.');
  try {
    const result = await gas('settings.setDatabase', target);
    document.getElementById('connDatabase').value = '';
    await refreshData(result.message);
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setLoading(false);
  }
}
function cahRenderConnection() {
  const urlInput = document.getElementById('connUrl');
  if (!urlInput) return;
  urlInput.value = CAH.url || '';
  document.getElementById('connToken').value = CAH.token || '';
  const info = state.serverInfo || {};
  const inbox = (state.data && state.data.inbox) || {};
  const settings = (state.data && state.data.settings) || {};
  text('connServerInfo', info.app
    ? ['서버 ' + info.app, info.version ? 'v' + info.version : '', info.timezone || '', info.time || ''].filter(Boolean).join(' · ')
    : (state.syncing ? '서버 정보를 동기화하는 중입니다.' : '서버 정보를 불러오지 못했습니다.'));
  text('connInboxInfo', inbox.folderName
    ? ('일정관리 폴더: ' + inbox.folderName + (inbox.folderId ? ' (' + inbox.folderId + ')' : ''))
    : '일정관리 폴더 정보가 없습니다.');
  const link = document.getElementById('connDatabaseLink');
  if (link) {
    link.href = settings.databaseUrl || '#';
    link.textContent = settings.databaseUrl ? '데이터 스프레드시트 열기' : '데이터 스프레드시트 주소 없음';
  }
}

/* 자료 탭의 일정관리 폴더 카드 */
async function processInboxNow() {
  setLoading(true, '일정관리 폴더의 파일을 읽고 있습니다.');
  try {
    const summary = await gas('inbox.process');
    const box = document.getElementById('inboxResult');
    if (box) {
      if (!summary.total) {
        box.innerHTML = '<div class="notice-box">폴더에 처리할 파일이 없습니다.</div>';
      } else {
        const rows = (summary.items || []).map(function (item) {
          return '<li>' + (item.ok ? '✅' : '⚠️') + ' <b>' + escapeHtml(item.file) + '</b> — '
            + (item.ok ? ('등록 ' + item.created + ' · 갱신 ' + item.updated + ' (파일은 휴지통으로)') : ('실패: ' + escapeHtml(item.error) + ' (보존됨)'))
            + '</li>';
        }).join('');
        box.innerHTML = '<div class="notice-box">전체 ' + summary.total + '건 · 성공 ' + summary.processed
          + '건 · 실패 ' + summary.failed + '건<ul style="margin:8px 0 0 18px">' + rows + '</ul></div>';
      }
    }
    await refreshData(summary.total ? '폴더 처리 결과를 반영했습니다.' : '');
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setLoading(false);
  }
}
function cahRenderInbox() {
  const target = document.getElementById('inboxLog');
  if (!target) return;
  const inbox = (state.data && state.data.inbox) || {};
  text('inboxFolderInfo', inbox.folderName
    ? ('드라이브 「' + inbox.folderName + '」 폴더를 읽습니다. TXT·CSV·JSON·MD·PDF·HWPX·Google 문서를 처리하고, 반영된 파일만 휴지통으로 보냅니다.')
    : '드라이브 「일정관리」 폴더에 넣어 둔 파일을 읽어 일정으로 반영합니다.');
  const log = inbox.recent || [];
  if (!log.length) {
    target.innerHTML = '<div class="help">아직 처리한 파일이 없습니다.</div>';
    return;
  }
  target.innerHTML = '<table class="inbox-log-table"><thead><tr><th>처리 시각</th><th>파일</th><th>결과</th><th>등록/갱신</th><th>상세</th></tr></thead><tbody>'
    + log.map(function (item) {
      const ok = item.result === '성공';
      return '<tr><td>' + escapeHtml(item.time) + '</td><td>' + escapeHtml(item.fileName) + '</td>'
        + '<td class="' + (ok ? 'ok' : 'fail') + '">' + escapeHtml(item.result) + '</td>'
        + '<td>' + item.created + ' / ' + item.updated + '</td>'
        + '<td>' + escapeHtml(item.error || item.detail || item.fileAction || '') + '</td></tr>';
    }).join('') + '</tbody></table>';
}

    const state = { data: null, serverInfo: null, pdfCandidates: [], bulletin: null, dashboardWindow: null, monthCalendar: null, calendarMonthKey: '', editTarget: null, quickAddDate: null, quickEditEvent: null, openCalendarPanels: {}, monthLoadRequest: 0, installPrompt: null, syncing: false };

    window.addEventListener('beforeinstallprompt', function (event) {
      event.preventDefault();
      state.installPrompt = event;
    });

    window.addEventListener('appinstalled', function () {
      state.installPrompt = null;
      const button = document.getElementById('installAppButton');
      if (button) button.classList.add('hidden');
      showToast('홈 화면 설치가 완료되었습니다.');
    });

    document.addEventListener('DOMContentLoaded', function () {
      bindNavigation();
      moveAnnualReminderSectionToSettings();
      bindDropzone();
      setFormDefaults();
      resetAnnualReminderForm();
      setupInstallExperience();
      boot();
    });

    /* 주소의 #token=… 이 바뀌어 들어오면(같은 탭에서 초대 링크를 붙여넣은 경우)에도 자동 로그인합니다. */
    window.addEventListener('hashchange', function () {
      if (cahParseInviteHash()) cahAutoLoginFromHash();
    });

    function moveAnnualReminderSectionToSettings() {
      const section = document.querySelector('.annual-reminder-section');
      const settingsView = document.getElementById('view-settings');
      if (section && settingsView) settingsView.appendChild(section);
    }

    function gas(functionName, ...args) {
      return cahApi(functionName, args).catch(function (error) {
        if (error && (error.code === 'AUTH' || error.code === 'AUTH_LIMIT')) cahShowLock(error.message);
        throw error;
      });
    }

    function applyServerInfoFromBootstrap(data, fallback) {
      const info = fallback || {};
      const source = data || {};
      const version = source.appVersion || source.version || info.version || '';
      const appName = source.appName || info.app || '';
      const timezone = source.timezone || info.timezone || '';
      const time = source.serverTime || source.time || info.time || '';
      if (!appName && !version && !time && !timezone) { state.serverInfo = null; return; }
      state.serverInfo = {
        app: appName,
        version: version,
        appVersion: source.appVersion || version,
        timezone: timezone,
        time: time,
        setupDone: source.setupDone === undefined ? info.setupDone : source.setupDone
      };
    }

    let syncStatusTimer;
    function setSyncStatus(message, phase, keep) {
      const status = document.getElementById('cahSyncStatus');
      if (!status) return;
      clearTimeout(syncStatusTimer);
      if (!message) {
        status.textContent = '';
        status.className = 'cah-sync-status hidden';
        return;
      }
      status.textContent = message;
      status.className = 'cah-sync-status' + (phase ? ' ' + phase : '');
      if (phase === 'ok' && !keep) {
        syncStatusTimer = setTimeout(function () { status.classList.add('hidden'); }, 4000);
      }
    }

    async function boot() {
      cahLoadConfig();
      if (cahParseInviteHash()) {
        await cahAutoLoginFromHash();
        return;
      }
      if (!CAH.url || !CAH.token) {
        cahShowLock('');
        return;
      }
      cahShowApp();
      const cached = cahReadCache();
      let paintedFromCache = false;
      if (cached) {
        try {
          state.data = cached;
          applyServerInfoFromBootstrap(cached);
          state.dashboardWindow = buildLocalDashboardWindow(value('dashboardWeekDate') || cached.nextIssueSunday);
          renderAll();
          paintedFromCache = true;
        } catch (error) {
          /* 캐시가 오래된 형식이면 버리고 새로 받습니다. */
          state.data = null;
          state.dashboardWindow = null;
          paintedFromCache = false;
        }
      }
      // 캐시가 있으면 화면을 바로 쓸 수 있게 두고, 뒤에서 조용히 최신화합니다.
      if (!paintedFromCache) setLoading(true, '처음 사용할 자료를 준비하고 있습니다.');
      else setSyncStatus('동기화 중…', 'syncing', true);
      state.syncing = true;
      try {
        const fresh = await gas('getBootstrapData');
        state.data = fresh;
        cahWriteCache(fresh);
        applyServerInfoFromBootstrap(fresh);
        state.dashboardWindow = buildLocalDashboardWindow(value('dashboardWeekDate') || fresh.nextIssueSunday);
        renderAll();
        if (paintedFromCache) setSyncStatus('최신 상태', 'ok');
      } catch (error) {
        if (error && (error.code === 'AUTH' || error.code === 'AUTH_LIMIT')) {
          cahShowLock(error.message);
          return;
        }
        if (paintedFromCache) setSyncStatus('저장된 화면 표시 중', 'error', true);
        else showToast(error.message, true);
      } finally {
        state.syncing = false;
        if (!paintedFromCache) setLoading(false);
      }
    }

    async function refreshData(message) {
      state.data = await gas('getBootstrapData');
      cahWriteCache(state.data);
      applyServerInfoFromBootstrap(state.data);
      state.dashboardWindow = buildLocalDashboardWindow(value('dashboardWeekDate') || state.data.nextIssueSunday);
      renderAll();
      if (message) showToast(message);
    }

    function renderAll() {
      const data = state.data;
      if (!data) return;
      const settings = data.settings;
      text('churchNameTop', settings.churchName);
      document.getElementById('calendarLink').href = settings.calendarUrl;
      document.getElementById('databaseLink').href = settings.databaseUrl;
      document.getElementById('settingsCalendarLink').href = settings.calendarUrl;
      document.getElementById('bulletinDate').value = data.nextIssueSunday;
      if (!document.getElementById('dashboardWeekDate').value) document.getElementById('dashboardWeekDate').value = data.nextIssueSunday;
      if (!document.getElementById('sermonRosterMonth').value) document.getElementById('sermonRosterMonth').value = data.nextIssueSunday.slice(0, 7);
      if (!state.calendarMonthKey) state.calendarMonthKey = data.nextIssueSunday.slice(0, 7);
      setCalendarPickerMonth(state.calendarMonthKey);
      if (!document.getElementById('archiveEndDate').value) {
        document.getElementById('archiveEndDate').value = data.nextIssueSunday;
        const archiveStart = localDate(data.nextIssueSunday);
        archiveStart.setDate(archiveStart.getDate() - 90);
        document.getElementById('archiveStartDate').value = dateToInput(archiveStart);
      }
      document.getElementById('noticeLeadWeeks').value = String(settings.defaultLeadWeeks || 2);
      document.getElementById('settingsChurchName').value = settings.churchName;
      document.getElementById('settingsSeniorPastorName').value = settings.seniorPastorName || '';
      document.getElementById('settingsCalendarName').value = settings.calendarName;
      document.getElementById('settingsLeadWeeks').value = String(settings.defaultLeadWeeks || 2);

      text('metricNotices', data.dashboard.noticeCount);
      text('metricAssignments', data.dashboard.assignmentCount);
      text('metricShares', data.dashboard.shareCount || 0);
      text('dashBulletinTitle', formatKoreanDate(data.nextIssueSunday) + ' 주보');
      text('dashShareStatus', (data.dashboard.shareCount || 0) + '개 계정과 공유 중');
      text('dashNoticeCount', data.dashboard.noticeCount);
      text('dashAssignmentCount', data.dashboard.assignmentCount);

      if (state.dashboardWindow) renderDashboardWindow(state.dashboardWindow);
      renderEventList('allEvents', data.events, false);
      renderShares(data.shares);
      renderAnnualReminders(data.annualReminders || []);
      cahRenderConnection();
      cahRenderInbox();
    }

    function renderDashboardWindow(result) {
      const events = (result && result.events || []).filter(function (event) {
        return !isDashboardSundayWorshipEvent(event);
      });
      const startDate = result && result.startDate ? result.startDate : value('dashboardWeekDate');
      const endDate = result && result.endDate ? result.endDate : startDate;
      if (startDate) document.getElementById('dashboardWeekDate').value = startDate;
      const rangeLabel = startDate && endDate ? formatMonthDayWeekday(startDate) + ' ~ ' + formatMonthDayWeekday(endDate) : '기준 주일부터 14일';
      text('metricUpcoming', events.length);
      text('metricUpcomingRange', rangeLabel);
      text('dashboardRangeTitle', '다가오는 2주 일정');
      text('dashboardRangeText', rangeLabel + ' · 등록된 일정을 모두 표시합니다.');
      renderEventList('dashboardEvents', events, true);
    }

    function parseLocalDateTime(value) {
      const text = String(value == null ? '' : value).trim();
      const match = text.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
      if (!match) return null;
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] || 0), Number(match[5] || 0), Number(match[6] || 0), 0);
      return isNaN(date.getTime()) ? null : date;
    }

    /** 서버 getDashboardWindow와 같은 규칙으로 state.data.events에서 14일 창을 만듭니다. */
    function buildLocalDashboardWindow(weekDateValue) {
      const events = (state.data && Array.isArray(state.data.events)) ? state.data.events : [];
      const base = parseLocalDateTime(weekDateValue) || parseLocalDateTime(state.data && state.data.nextIssueSunday) || new Date();
      const start = new Date(base.getFullYear(), base.getMonth(), base.getDate());
      start.setDate(start.getDate() - start.getDay());
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 13, 23, 59, 59, 999);
      const matched = events.filter(function (event) {
        const eventStart = parseLocalDateTime(event && event.start);
        const eventEnd = parseLocalDateTime(event && (event.end || event.start)) || eventStart;
        return eventStart && eventEnd && eventStart <= end && eventEnd >= start;
      }).sort(function (a, b) {
        const aTime = parseLocalDateTime(a && a.start);
        const bTime = parseLocalDateTime(b && b.start);
        if (aTime && bTime && aTime.getTime() !== bTime.getTime()) return aTime.getTime() - bTime.getTime();
        return String((a && a.start) || '').localeCompare(String((b && b.start) || ''));
      });
      return {
        ok: true,
        startDate: dateToInput(start),
        endDate: dateToInput(end),
        events: matched,
        count: matched.length
      };
    }

    async function loadDashboardWindow(showLoader) {
      const weekDate = value('dashboardWeekDate') || (state.data && state.data.nextIssueSunday);
      if (!weekDate) return;
      // 전체 일정을 이미 state.data.events로 받아 두었으므로 서버에 다시 묻지 않고 바로 거릅니다.
      if (state.data && Array.isArray(state.data.events)) {
        state.dashboardWindow = buildLocalDashboardWindow(weekDate);
        renderDashboardWindow(state.dashboardWindow);
        return;
      }
      if (showLoader) setLoading(true, '선택한 주부터 2주 일정을 불러오고 있습니다.');
      try {
        state.dashboardWindow = await gas('getDashboardWindow', weekDate);
        renderDashboardWindow(state.dashboardWindow);
      } catch (error) {
        showToast(error.message, true);
      } finally {
        if (showLoader) setLoading(false);
      }
    }

    function isDashboardSundayWorshipEvent(event) {
      return /^주일\s*(?:(?:1|2)\s*부|저녁|밤)?\s*예배(?:$|[\s·ㆍ:：|/–—\-(])/.test(String(event && event.title || '').trim());
    }

    function isStandaloneApp() {
      return !!((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true);
    }

    function setupInstallExperience() {
      const button = document.getElementById('installAppButton');
      if (button) button.classList.toggle('hidden', isStandaloneApp());
    }

    function installStepsHtml(steps) {
      return steps.map(function (step, index) {
        return '<div class="install-step"><span class="install-step-number">' + (index + 1) + '</span><span>' + step + '</span></div>';
      }).join('');
    }

    function openInstallGuide() {
      const userAgent = String(navigator.userAgent || '').toLowerCase();
      const iOS = /iphone|ipad|ipod/.test(userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const android = /android/.test(userAgent);
      const samsung = /samsungbrowser/.test(userAgent);
      const nativeButton = document.getElementById('nativeInstallButton');
      let title = '휴대폰 홈 화면에 설치';
      let note = '브라우저 메뉴에서 이 웹앱을 홈 화면에 추가할 수 있습니다.';
      let tip = '카카오톡·네이버 앱 안에서 열었다면 먼저 외부 브라우저로 열어 주세요.';
      let steps = [];

      if (isStandaloneApp()) {
        title = '이미 홈 화면에서 실행 중입니다';
        note = '행정 도우미가 일반 앱처럼 실행되고 있습니다.';
        tip = '별도로 다시 설치할 필요가 없습니다.';
        steps = ['휴대폰 홈 화면에서 행정 도우미 아이콘을 눌러 실행하세요.'];
      } else if (iOS) {
        title = 'iPhone·iPad 설치 방법';
        note = 'Safari에서 설치하면 홈 화면 아이콘으로 바로 열 수 있습니다.';
        steps = ['이 주소를 <strong>Safari</strong>에서 엽니다.', '화면 아래의 <strong>공유 버튼(□↑)</strong>을 누릅니다.', '<strong>홈 화면에 추가</strong>를 선택합니다.', '오른쪽 위의 <strong>추가</strong>를 누릅니다.'];
      } else if (samsung) {
        title = '삼성 인터넷 설치 방법';
        note = '삼성 인터넷에서 홈 화면 바로가기를 만들 수 있습니다.';
        steps = ['오른쪽 아래의 <strong>☰ 메뉴</strong>를 누릅니다.', '<strong>현재 페이지 추가</strong>를 선택합니다.', '<strong>홈 화면</strong>을 선택하고 추가합니다.'];
      } else if (android) {
        title = 'Android·Chrome 설치 방법';
        note = 'Chrome에서 홈 화면 아이콘으로 설치할 수 있습니다.';
        steps = ['오른쪽 위의 <strong>⋮ 메뉴</strong>를 누릅니다.', '<strong>홈 화면에 추가</strong> 또는 <strong>앱 설치</strong>를 선택합니다.', '이름을 확인하고 <strong>설치</strong> 또는 <strong>추가</strong>를 누릅니다.'];
      } else {
        note = '휴대폰에서 이 웹앱 주소를 연 뒤 브라우저 메뉴를 사용하세요.';
        steps = ['Android는 Chrome의 <strong>⋮ 메뉴</strong>를 엽니다.', 'iPhone은 Safari의 <strong>공유 버튼(□↑)</strong>을 누릅니다.', '<strong>홈 화면에 추가</strong>를 선택합니다.'];
      }

      text('installPlatformTitle', title);
      text('installPlatformNote', note);
      document.getElementById('installGuideSteps').innerHTML = installStepsHtml(steps);
      document.getElementById('installGuideTip').innerHTML = tip;
      nativeButton.classList.toggle('hidden', !state.installPrompt || isStandaloneApp());
      document.getElementById('installGuideModal').classList.remove('hidden');
    }

    function closeInstallGuide() {
      document.getElementById('installGuideModal').classList.add('hidden');
    }

    async function triggerNativeInstall() {
      if (!state.installPrompt) {
        openInstallGuide();
        return;
      }
      const promptEvent = state.installPrompt;
      state.installPrompt = null;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === 'accepted') {
          closeInstallGuide();
          showToast('홈 화면 설치를 진행합니다.');
        } else {
          showToast('설치가 취소되었습니다.');
        }
      } catch (error) {
        showToast('브라우저 메뉴에서 홈 화면에 추가해 주세요.', true);
      }
    }

    function bindNavigation() {
      document.querySelectorAll('[data-view]').forEach(function (button) {
        button.addEventListener('click', function () { showView(button.dataset.view); });
      });
      document.querySelectorAll('[data-go]').forEach(function (button) {
        button.addEventListener('click', function () { showView(button.dataset.go); });
      });
    }

    function showView(name) {
      document.querySelectorAll('.view').forEach(function (view) { view.classList.toggle('active', view.id === 'view-' + name); });
      document.querySelectorAll('[data-view]').forEach(function (button) { button.classList.toggle('active', button.dataset.view === name); });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (name === 'bulletin') {
        if (!state.bulletin) loadBulletin(false);
        if (!state.monthCalendar) loadMonthCalendar(false);
      }
    }

    function renderEventList(targetId, events, compact) {
      const target = document.getElementById(targetId);
      if (!events.length) {
        target.innerHTML = '<div class="empty">등록된 일정이 없습니다.<br>첫 일정을 입력해 보세요.</div>';
        return;
      }
      target.innerHTML = events.map(function (event) {
        const d = localDate(event.start);
        const meta = [formatEventTimeLabel(event), event.location, event.category].filter(Boolean).join(' · ');
        const badge = event.includeBulletin ? '<span class="badge">' + event.noticeLeadWeeks + '주 전 공지</span>' : '<span class="badge navy">캘린더만</span>';
        return '<div class="event-row">' +
          '<div class="date-tile"><strong>' + d.getDate() + '</strong><span>' + (d.getMonth() + 1) + '월 ' + weekday(d) + '</span></div>' +
          '<div class="event-main"><div class="event-title">' + escapeHtml(event.title) + '</div><div class="event-meta">' + escapeHtml(meta) + ' &nbsp;' + badge + '</div></div>' +
          '<div class="event-actions"><button class="button small secondary" onclick="editEvent(\'' + event.id + '\')">수정</button>' +
          (compact ? '' : '<button class="button small danger" onclick="removeEvent(\'' + event.id + '\')">삭제</button>') + '</div></div>';
      }).join('');
    }

    function setFormDefaults() {
      const today = dateToInput(new Date());
      document.getElementById('startDate').value = today;
      document.getElementById('endDate').value = today;
      if (!document.querySelector('#assignmentList .assignment-row')) addAssignmentRow('', '', '');
    }

    function toggleEventTimeFields() {
      const startEnabled = document.getElementById('startTimeEnabled').checked;
      const endEnabled = document.getElementById('endTimeEnabled').checked;
      document.getElementById('startTime').disabled = !startEnabled;
      document.getElementById('endTime').disabled = !endEnabled;
    }

    function addAssignmentRow(role, name, note) {
      const row = document.createElement('div');
      row.className = 'assignment-row';
      row.innerHTML = '<input class="assignment-role" placeholder="역할 (예: 대표기도)" value="' + escapeAttr(role || '') + '">' +
        '<input class="assignment-name" placeholder="이름" value="' + escapeAttr(name || '') + '">' +
        '<input class="assignment-note" placeholder="비고 (선택)" value="' + escapeAttr(note || '') + '">' +
        '<button type="button" class="icon-button" aria-label="담당 삭제" onclick="this.parentElement.remove()">×</button>';
      document.getElementById('assignmentList').appendChild(row);
    }

    function collectAssignments() {
      return Array.from(document.querySelectorAll('#assignmentList .assignment-row')).map(function (row) {
        return { role: row.querySelector('.assignment-role').value, name: row.querySelector('.assignment-name').value, note: row.querySelector('.assignment-note').value };
      }).filter(function (item) { return item.role.trim() || item.name.trim() || item.note.trim(); });
    }

    async function submitEvent(event) {
      event.preventDefault();
      const startTimeEnabled = document.getElementById('startTimeEnabled').checked;
      const endTimeEnabled = document.getElementById('endTimeEnabled').checked;
      const payload = {
        id: value('eventId'), title: value('eventTitle'), category: value('eventCategory'),
        startDate: value('startDate'), startTime: startTimeEnabled ? value('startTime') : '', endDate: value('endDate'), endTime: endTimeEnabled ? value('endTime') : '',
        startTimeEnabled: startTimeEnabled, endTimeEnabled: endTimeEnabled, allDay: !startTimeEnabled && !endTimeEnabled,
        location: value('eventLocation'), description: value('eventDescription'), bulletinText: value('bulletinText'),
        noticeLeadWeeks: Number(value('noticeLeadWeeks')), includeBulletin: document.getElementById('includeBulletin').checked,
        assignments: collectAssignments(), changeReason: value('eventChangeReason')
      };
      setLoading(true, '일정과 Google 캘린더를 저장하고 있습니다.');
      try {
        const result = await gas('saveEvent', payload);
        cahClearMonthCache();
        state.monthCalendar = null;
        resetEventForm();
        await refreshData(result.message);
        showView('dashboard');
        await loadBulletin(false);
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    function editEvent(id) {
      const event = state.data.events.find(function (item) { return item.id === id; });
      if (!event) return showToast('수정할 일정을 찾지 못했습니다.', true);
      document.getElementById('eventId').value = event.id;
      document.getElementById('eventTitle').value = event.title;
      document.getElementById('eventCategory').value = event.category;
      document.getElementById('startDate').value = event.start.slice(0, 10);
      const timeFlags = normalizedEventTimeFlags(event);
      document.getElementById('startTime').value = timeFlags.start ? (timeInputValue(event.start) || '10:00') : '10:00';
      document.getElementById('endDate').value = event.end.slice(0, 10);
      document.getElementById('endTime').value = timeFlags.end ? (timeInputValue(event.end) || '11:00') : '11:00';
      document.getElementById('startTimeEnabled').checked = timeFlags.start;
      document.getElementById('endTimeEnabled').checked = timeFlags.end;
      document.getElementById('eventLocation').value = event.location || '';
      document.getElementById('eventDescription').value = event.description || '';
      document.getElementById('bulletinText').value = event.bulletinText || '';
      document.getElementById('noticeLeadWeeks').value = String(event.noticeLeadWeeks || 2);
      document.getElementById('includeBulletin').checked = event.includeBulletin;
      document.getElementById('assignmentList').innerHTML = '';
      (event.assignments.length ? event.assignments : [{role:'',name:'',note:''}]).forEach(function (item) { addAssignmentRow(item.role, item.name, item.note); });
      document.getElementById('eventChangeReason').value = '';
      document.getElementById('eventChangeReasonSection').classList.remove('hidden');
      toggleEventTimeFields();
      text('eventPageTitle', '일정 수정');
      text('eventSaveButton', '수정 내용 저장');
      showView('event');
    }

    function resetEventForm() {
      document.getElementById('eventForm').reset();
      document.getElementById('eventId').value = '';
      document.getElementById('eventChangeReason').value = '';
      document.getElementById('eventChangeReasonSection').classList.add('hidden');
      document.getElementById('assignmentList').innerHTML = '';
      addAssignmentRow('', '', '');
      setFormDefaults();
      document.getElementById('noticeLeadWeeks').value = String(state.data ? state.data.settings.defaultLeadWeeks : 2);
      document.getElementById('includeBulletin').checked = true;
      document.getElementById('startTime').value = '10:00';
      document.getElementById('endTime').value = '11:00';
      document.getElementById('startTimeEnabled').checked = true;
      document.getElementById('endTimeEnabled').checked = true;
      toggleEventTimeFields();
      text('eventPageTitle', '새 일정 입력');
      text('eventSaveButton', '일정 저장');
    }

    async function removeEvent(id) {
      const event = state.data.events.find(function (item) { return item.id === id; });
      if (!event || !confirm('“' + event.title + '” 일정을 삭제할까요?\nGoogle 캘린더에서도 함께 삭제됩니다.')) return;
      setLoading(true, '일정을 삭제하고 있습니다.');
      try {
        const result = await gas('deleteEvent', id);
        cahClearMonthCache();
        state.monthCalendar = null;
        await refreshData(result.message);
        await loadBulletin(false);
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    function bindDropzone() {
      const zone = document.getElementById('dropzone');
      ['dragenter','dragover'].forEach(function (name) { zone.addEventListener(name, function (e) { e.preventDefault(); zone.classList.add('drag'); }); });
      ['dragleave','drop'].forEach(function (name) { zone.addEventListener(name, function (e) { e.preventDefault(); zone.classList.remove('drag'); }); });
      zone.addEventListener('drop', function (event) {
        const file = event.dataTransfer.files[0];
        if (!file) return;
        const input = document.getElementById('pdfFile');
        const transfer = new DataTransfer();
        transfer.items.add(file);
        input.files = transfer.files;
        showPdfName();
      });
    }

    function showPdfName() {
      const file = document.getElementById('pdfFile').files[0];
      text('pdfFileName', file ? file.name + ' · ' + formatBytes(file.size) : '');
      document.getElementById('pdfParseButton').disabled = !file;
      if (file) {
        const found = file.name.match(/(20\d{2})\s*년\s*(1[0-2]|0?[1-9])\s*월/);
        if (found) document.getElementById('sermonRosterMonth').value = found[1] + '-' + String(Number(found[2])).padStart(2, '0');
      }
    }

    function pdfBytesToLatin1(bytes) {
      let result = '';
      for (let index = 0; index < bytes.length; index += 32768) {
        result += String.fromCharCode.apply(null, bytes.subarray(index, index + 32768));
      }
      return result;
    }

    function pdfLatin1ToBytes(value) {
      const bytes = new Uint8Array(value.length);
      for (let index = 0; index < value.length; index++) bytes[index] = value.charCodeAt(index) & 255;
      return bytes;
    }

    async function inflatePdfBytes(bytes) {
      if (typeof DecompressionStream === 'undefined') throw new Error('내장 PDF 압축 해제를 지원하지 않는 브라우저입니다.');
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }

    function parsePdfObjects(bytes) {
      const raw = pdfBytesToLatin1(bytes);
      const objects = {};
      const pattern = /(\d+)\s+(\d+)\s+obj\b/g;
      let match;
      while ((match = pattern.exec(raw)) !== null) {
        const end = raw.indexOf('endobj', pattern.lastIndex);
        if (end < 0) break;
        objects[Number(match[1])] = { id: Number(match[1]), body: raw.slice(pattern.lastIndex, end) };
        pattern.lastIndex = end + 6;
      }
      return objects;
    }

    async function readPdfObjectStream(object) {
      if (!object) return '';
      const streamMatch = /stream\r?\n/.exec(object.body);
      const end = object.body.lastIndexOf('endstream');
      if (!streamMatch || end < 0) return '';
      let rawStream = object.body.slice(streamMatch.index + streamMatch[0].length, end).replace(/\r?\n$/, '');
      let bytes = pdfLatin1ToBytes(rawStream);
      if (/\/FlateDecode/.test(object.body)) bytes = await inflatePdfBytes(bytes);
      return pdfBytesToLatin1(bytes);
    }

    function decodePdfUnicodeHex(value) {
      let result = '';
      for (let index = 0; index + 3 < value.length; index += 4) {
        result += String.fromCharCode(parseInt(value.slice(index, index + 4), 16));
      }
      return result;
    }

    function parsePdfUnicodeMap(text) {
      const map = {};
      String(text || '').split(/\r?\n/).forEach(function (line) {
        const values = Array.from(line.matchAll(/<([0-9A-Fa-f]+)>/g)).map(function (match) { return match[1]; });
        if (values.length === 2) {
          map[parseInt(values[0], 16)] = decodePdfUnicodeHex(values[1]);
        } else if (values.length === 3) {
          const start = parseInt(values[0], 16);
          const end = parseInt(values[1], 16);
          const first = parseInt(values[2], 16);
          for (let code = start; code <= end; code++) map[code] = String.fromCharCode(first + code - start);
        }
      });
      return map;
    }

    function decodePdfHexText(value, unicodeMap) {
      let result = '';
      for (let index = 0; index + 3 < value.length; index += 4) {
        result += unicodeMap[parseInt(value.slice(index, index + 4), 16)] || '';
      }
      return result;
    }

    function multiplyPdfMatrix(left, right) {
      return [
        left[0] * right[0] + left[2] * right[1],
        left[1] * right[0] + left[3] * right[1],
        left[0] * right[2] + left[2] * right[3],
        left[1] * right[2] + left[3] * right[3],
        left[0] * right[4] + left[2] * right[5] + left[4],
        left[1] * right[4] + left[3] * right[5] + left[5]
      ];
    }

    function estimatedPdfTextWidth(value, height) {
      return Array.from(String(value || '')).reduce(function (sum, character) {
        if (/\s/.test(character)) return sum + height * 0.3;
        if (/[가-힣一-龥]/.test(character)) return sum + height * 0.92;
        return sum + height * 0.56;
      }, 0);
    }

    function mergePdfTextRuns(items) {
      const rows = [];
      (items || []).forEach(function (item) {
        let row = rows.find(function (candidate) {
          return candidate.page === item.page && Math.abs(candidate.y - item.y) <= Math.max(2.5, Math.min(5, item.height * 0.38));
        });
        if (!row) {
          row = { page: item.page, y: item.y, items: [] };
          rows.push(row);
        }
        row.items.push(item);
      });
      const merged = [];
      rows.forEach(function (row) {
        row.items.sort(function (a, b) { return a.x - b.x; });
        let current = null;
        row.items.forEach(function (item) {
          const width = estimatedPdfTextWidth(item.value, item.height);
          if (!current) {
            current = { page: item.page, x: item.x, y: item.y, height: item.height, width: width, value: item.value };
            return;
          }
          const cursor = current.x + current.width;
          const gap = item.x - cursor;
          const joinLimit = Math.max(5, Math.max(current.height, item.height) * 1.18);
          if (gap <= joinLimit) {
            current.value += gap > Math.max(current.height, item.height) * 0.42 ? ' ' + item.value : item.value;
            current.width = Math.max(current.width, item.x + width - current.x);
            current.height = Math.max(current.height, item.height);
          } else {
            merged.push(current);
            current = { page: item.page, x: item.x, y: item.y, height: item.height, width: width, value: item.value };
          }
        });
        if (current) merged.push(current);
      });
      return merged;
    }

    function pdfItemsToLayout(items) {
      const pages = {};
      (items || []).forEach(function (item) {
        if (!pages[item.page]) pages[item.page] = [];
        pages[item.page].push(item);
      });
      const pageTexts = [];
      const positionLines = [];
      Object.keys(pages).map(Number).sort(function (a, b) { return a - b; }).forEach(function (pageNumber) {
        const rows = [];
        pages[pageNumber].forEach(function (item) {
          positionLines.push([pageNumber, item.x.toFixed(2), item.y.toFixed(2), item.value.replace(/[\t\r\n]+/g, ' ')].join('\t'));
          let row = rows.find(function (candidate) {
            return Math.abs(candidate.y - item.y) <= Math.max(2.5, Math.min(5, item.height * 0.38));
          });
          if (!row) {
            row = { y: item.y, items: [] };
            rows.push(row);
          }
          row.items.push(item);
        });
        rows.sort(function (a, b) { return b.y - a.y; });
        pageTexts.push(rows.map(function (row) {
          row.items.sort(function (a, b) { return a.x - b.x; });
          let line = '';
          let cursor = null;
          row.items.forEach(function (item) {
            if (cursor !== null) {
              const gap = item.x - cursor;
              const spaces = gap > 1 ? Math.max(1, Math.min(28, Math.round(gap / Math.max(3, item.height * 0.52)))) : 0;
              if (spaces) line += ' '.repeat(spaces);
            }
            line += item.value;
            cursor = item.x + Math.max(item.width || 0, estimatedPdfTextWidth(item.value, item.height));
          });
          return line.trimEnd();
        }).filter(Boolean).join('\n'));
      });
      return (pageTexts.join('\n\n') + '\n\n[PDF 위치 구조]\n' + positionLines.join('\n')).slice(0, 120000);
    }

    async function extractHancomPdfLayout(bytes) {
      const objects = parsePdfObjects(bytes);
      const objectList = Object.keys(objects).map(function (id) { return objects[id]; });
      const unicodeMaps = {};
      for (let index = 0; index < objectList.length; index++) {
        const object = objectList[index];
        if (!/\/Type\s*\/Font\b/.test(object.body)) continue;
        const reference = object.body.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
        if (reference && objects[Number(reference[1])]) {
          unicodeMaps[object.id] = parsePdfUnicodeMap(await readPdfObjectStream(objects[Number(reference[1])]));
        }
      }

      const pages = objectList.filter(function (object) {
        return /\/Type\s*\/Page\b/.test(object.body);
      }).sort(function (a, b) { return a.id - b.id; });
      const extracted = [];
      for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
        const page = pages[pageIndex];
        const resourceMatch = page.body.match(/\/Resources\s+(\d+)\s+\d+\s+R/);
        const resourceBody = resourceMatch && objects[Number(resourceMatch[1])] ? objects[Number(resourceMatch[1])].body : page.body;
        const fonts = {};
        Array.from(resourceBody.matchAll(/\/(F\d+)\s+(\d+)\s+\d+\s+R/g)).forEach(function (match) {
          fonts[match[1]] = unicodeMaps[Number(match[2])] || {};
        });
        const contentRefs = [];
        const contentArray = page.body.match(/\/Contents\s*\[([^\]]+)\]/);
        if (contentArray) {
          Array.from(contentArray[1].matchAll(/(\d+)\s+\d+\s+R/g)).forEach(function (match) { contentRefs.push(Number(match[1])); });
        } else {
          const singleContent = page.body.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
          if (singleContent) contentRefs.push(Number(singleContent[1]));
        }

        for (let contentIndex = 0; contentIndex < contentRefs.length; contentIndex++) {
          const content = await readPdfObjectStream(objects[contentRefs[contentIndex]]);
          let matrix = [1, 0, 0, 1, 0, 0];
          let textMatrix = [1, 0, 0, 1, 0, 0];
          let fontName = 'F1';
          let fontSize = 10;
          const stack = [];
          String(content || '').split(/\r?\n/).forEach(function (rawLine) {
            const line = rawLine.trim();
            if (line === 'q') { stack.push(matrix.slice()); return; }
            if (line === 'Q') { matrix = stack.pop() || [1, 0, 0, 1, 0, 0]; return; }
            let match = line.match(/^([-+\d.]+)\s+([-+\d.]+)\s+([-+\d.]+)\s+([-+\d.]+)\s+([-+\d.]+)\s+([-+\d.]+)\s+cm$/);
            if (match) { matrix = multiplyPdfMatrix(matrix, match.slice(1).map(Number)); return; }
            match = line.match(/^\/(F\d+)\s+([-+\d.]+)\s+Tf$/);
            if (match) { fontName = match[1]; fontSize = Number(match[2]); return; }
            match = line.match(/^([-+\d.]+)\s+([-+\d.]+)\s+([-+\d.]+)\s+([-+\d.]+)\s+([-+\d.]+)\s+([-+\d.]+)\s+Tm$/);
            if (match) { textMatrix = match.slice(1).map(Number); return; }
            if (!/T[Jj]$/.test(line)) return;
            let value = '';
            Array.from(line.matchAll(/<([0-9A-Fa-f]+)>/g)).forEach(function (textMatch) {
              value += decodePdfHexText(textMatch[1], fonts[fontName] || {});
            });
            value = value.trim();
            if (!value) return;
            const x = matrix[0] * textMatrix[4] + matrix[2] * textMatrix[5] + matrix[4];
            const y = matrix[1] * textMatrix[4] + matrix[3] * textMatrix[5] + matrix[5];
            const height = Math.max(4, Math.abs(fontSize * matrix[3]));
            extracted.push({ page: pageIndex + 1, x: x, y: y, height: height, value: value });
          });
        }
      }
      if (!extracted.length) return '';
      return pdfItemsToLayout(mergePdfTextRuns(extracted));
    }

    async function extractPdfBrowserLayout(file) {
      if (!file || typeof file.arrayBuffer !== 'function') return '';
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        const embedded = await extractHancomPdfLayout(bytes);
        if (embedded) return embedded;
      } catch (embeddedError) {
        console.warn('내장 PDF 표 추출 생략:', embeddedError && embeddedError.message ? embeddedError.message : embeddedError);
      }
      if (!window.pdfjsLib) return '';
      try {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        const documentTask = window.pdfjsLib.getDocument({ data: bytes });
        const pdf = await documentTask.promise;
        const pages = [];
        const positionLines = [];
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
          const page = await pdf.getPage(pageNumber);
          const content = await page.getTextContent();
          const rows = [];
          (content.items || []).forEach(function (item) {
            const value = String(item.str || '').trim();
            if (!value || !item.transform) return;
            const x = Number(item.transform[4]) || 0;
            const y = Number(item.transform[5]) || 0;
            const height = Math.max(4, Math.abs(Number(item.transform[3]) || Number(item.height) || 8));
            positionLines.push([
              pageNumber,
              x.toFixed(2),
              y.toFixed(2),
              value.replace(/[\t\r\n]+/g, ' ')
            ].join('\t'));
            let row = rows.find(function (candidate) {
              return Math.abs(candidate.y - y) <= Math.max(2.5, Math.min(5, height * 0.38));
            });
            if (!row) {
              row = { y: y, items: [] };
              rows.push(row);
            }
            row.items.push({ x: x, width: Math.max(0, Number(item.width) || 0), height: height, value: value });
          });
          rows.sort(function (a, b) { return b.y - a.y; });
          const lines = rows.map(function (row) {
            row.items.sort(function (a, b) { return a.x - b.x; });
            let line = '';
            let cursor = null;
            row.items.forEach(function (item) {
              const unit = Math.max(3, item.height * 0.52);
              if (cursor !== null) {
                const gap = item.x - cursor;
                const spaces = gap > 1 ? Math.max(1, Math.min(28, Math.round(gap / unit))) : 0;
                if (spaces) line += ' '.repeat(spaces);
              }
              line += item.value;
              cursor = item.x + Math.max(item.width, item.value.length * unit);
            });
            return line.trimEnd();
          }).filter(Boolean);
          pages.push(lines.join('\n'));
        }
        if (typeof pdf.destroy === 'function') await pdf.destroy();
        return (pages.join('\n\n') + '\n\n[PDF 위치 구조]\n' + positionLines.join('\n')).slice(0, 120000);
      } catch (error) {
        console.warn('브라우저 PDF 표 추출 생략:', error && error.message ? error.message : error);
        return '';
      }
    }

    async function parseImportFile() {
      const file = document.getElementById('pdfFile').files[0];
      if (!file) return showToast('PDF 또는 TXT 파일을 선택해 주세요.', true);
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      const isText = file.type === 'text/plain' || /\.txt$/i.test(file.name);
      if (!isPdf && !isText) return showToast('PDF 또는 TXT 파일만 선택할 수 있습니다.', true);
      if (isPdf && file.size > 8 * 1024 * 1024) return showToast('PDF 파일은 8MB 이하로 올려 주세요.', true);
      if (isText && file.size > 2 * 1024 * 1024) return showToast('텍스트 파일은 2MB 이하로 올려 주세요.', true);
      setLoading(true, (isPdf ? 'PDF' : '텍스트') + ' 내용을 읽고 일정과 임사자를 찾고 있습니다.');
      try {
        let result;
        if (isPdf) {
          const pdfParts = await Promise.all([readFile(file), extractPdfBrowserLayout(file)]);
          result = await gas('parsePdfUpload', { name: file.name, base64: pdfParts[0], browserText: pdfParts[1], targetMonth: value('sermonRosterMonth') });
        } else {
          result = await gas('parseTextUpload', { name: file.name, size: file.size, text: await readTextFile(file), targetMonth: value('sermonRosterMonth') });
        }
        state.pdfCandidates = result.candidates || [];
        renderPdfCandidates(result.text || '');
        showToast(result.message, !state.pdfCandidates.length);
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    async function parseDirectImportText() {
      const directText = value('directImportText');
      if (!directText.trim()) return showToast('분석할 일정 내용을 입력해 주세요.', true);
      const byteLength = new Blob([directText]).size;
      if (byteLength > 2 * 1024 * 1024) return showToast('직접 입력한 텍스트는 2MB 이하로 넣어 주세요.', true);
      setLoading(true, '입력한 내용을 읽고 일정과 임사자를 찾고 있습니다.');
      try {
        const result = await gas('parseTextUpload', {
          name: '직접입력.txt',
          size: byteLength,
          text: directText,
          targetMonth: value('sermonRosterMonth')
        });
        state.pdfCandidates = result.candidates || [];
        renderPdfCandidates(result.text || directText);
        showToast(result.message, !state.pdfCandidates.length);
        document.getElementById('pdfReviewCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    function renderPdfCandidates(rawText) {
      const card = document.getElementById('pdfReviewCard');
      card.classList.remove('hidden');
      text('pdfRawText', rawText || '읽은 텍스트가 없습니다.');
      const target = document.getElementById('pdfCandidateList');
      if (!state.pdfCandidates.length) {
        target.innerHTML = '<div class="empty">날짜가 있는 일정·임사자 후보를 찾지 못했습니다.<br>원문의 날짜와 역할 표기를 확인하거나 일정 입력 화면에서 직접 등록해 주세요.</div>';
        return;
      }
      target.innerHTML = state.pdfCandidates.map(function (item, index) {
        const assignmentHtml = function (assignment) {
          const isDawnRemark = assignment.role === '새벽기도회 설교' && assignment.note && !/^월간\s*사회[·ㆍ\s]*설교담당표/.test(assignment.note);
          return '<span><strong>' + escapeHtml(assignment.role || '담당') + '</strong> ' + escapeHtml(assignment.name || '미정') + '</span>' +
            (isDawnRemark ? '<small class="review-assignment-note">비고: ' + escapeHtml(assignment.note) + '</small>' : '');
        };
        const worshipAssignments = (item.assignments || []).filter(function (assignment) {
          return !/차량\s*운행/.test(String(assignment.role || ''));
        }).map(assignmentHtml).join(' · ');
        const vehicleAssignments = (item.assignments || []).filter(function (assignment) {
          return /차량\s*운행/.test(String(assignment.role || ''));
        }).map(assignmentHtml).join(' · ');
        const assignments = [worshipAssignments, vehicleAssignments].filter(Boolean).join(' · ');
        if (item.importMode === 'sermon_roster_assignments') {
          const reviewSections =
            (worshipAssignments ? '<div class="review-assignments"><strong>날짜별 예배 담당자</strong><br>' + worshipAssignments + '</div>' : '') +
            (vehicleAssignments ? '<div class="review-assignments" style="background:#FFF9EF"><strong>차량운행 담당</strong><br>' + vehicleAssignments + '</div>' : '');
          return '<div class="review-row" data-index="' + index + '" data-roster="true"><div class="review-top">' +
            '<input class="pdf-selected" type="checkbox" ' + (item.selected ? 'checked' : '') + ' aria-label="가져오기 선택">' +
            '<div style="grid-column:span 4;font-weight:900;color:var(--navy-900)">' + escapeHtml(item.startDate) + ' 담당자</div></div>' +
            '<input class="pdf-title" type="hidden" value="' + escapeAttr(item.title || '예배 임사자') + '">' +
            '<input class="pdf-date" type="hidden" value="' + escapeAttr(item.startDate) + '">' +
            '<input class="pdf-time" type="hidden" value="' + escapeAttr(item.startTime || '09:00') + '">' +
            '<select class="pdf-weeks hidden"><option value="2" selected>2주 전</option></select>' +
            '<input class="pdf-location" type="hidden" value=""><input class="pdf-bulletin" type="hidden" value="예배 임사자">' +
            '<select class="pdf-category hidden"><option selected>예배</option></select>' +
            (reviewSections || '<div class="review-assignments">담당자 없음</div>') + '</div>';
        }
        return '<div class="review-row" data-index="' + index + '"><div class="review-top">' +
          '<input class="pdf-selected" type="checkbox" ' + (item.selected ? 'checked' : '') + ' aria-label="가져오기 선택">' +
          '<input class="pdf-title" value="' + escapeAttr(item.title) + '" aria-label="일정명">' +
          '<input class="pdf-date" type="date" value="' + escapeAttr(item.startDate) + '" aria-label="날짜">' +
          '<input class="pdf-time" type="time" value="' + escapeAttr(item.startTime) + '" aria-label="시간">' +
          '<select class="pdf-weeks" aria-label="공지 시작"><option value="1" ' + selected(item.noticeLeadWeeks,1) + '>1주 전</option><option value="2" ' + selected(item.noticeLeadWeeks,2) + '>2주 전</option><option value="3" ' + selected(item.noticeLeadWeeks,3) + '>3주 전</option><option value="4" ' + selected(item.noticeLeadWeeks,4) + '>4주 전</option><option value="5" ' + selected(item.noticeLeadWeeks,5) + '>5주 전</option><option value="6" ' + selected(item.noticeLeadWeeks,6) + '>6주 전</option><option value="7" ' + selected(item.noticeLeadWeeks,7) + '>7주 전</option><option value="8" ' + selected(item.noticeLeadWeeks,8) + '>8주 전</option></select></div>' +
          '<div class="review-meta"><input class="pdf-location" value="' + escapeAttr(item.location || '') + '" placeholder="장소"><input class="pdf-bulletin" value="' + escapeAttr(item.bulletinText || item.title) + '" placeholder="주보 문구"><select class="pdf-category"><option ' + option(item.category,'예배') + '>예배</option><option ' + option(item.category,'교회행사') + '>교회행사</option><option ' + option(item.category,'회의') + '>회의</option><option ' + option(item.category,'교육') + '>교육</option><option ' + option(item.category,'봉사') + '>봉사</option></select></div>' +
          (assignments ? '<div class="review-assignments"><strong>분석된 임사자</strong><br>' + assignments + '</div>' : '') + '</div>';
      }).join('');
    }

    function collectPdfCandidates() {
      return Array.from(document.querySelectorAll('#pdfCandidateList .review-row')).filter(function (row) {
        return row.querySelector('.pdf-selected').checked;
      }).map(function (row) {
        const original = state.pdfCandidates[Number(row.getAttribute('data-index'))] || {};
        const time = row.querySelector('.pdf-time').value;
        const date = row.querySelector('.pdf-date').value;
        return {
          id: original.id || '', importMode: original.importMode || '',
          title: row.querySelector('.pdf-title').value, startDate: date, startTime: time,
          endDate: date, endTime: time ? addOneHour(time) : '', allDay: !time,
          category: row.querySelector('.pdf-category').value, location: row.querySelector('.pdf-location').value,
          bulletinText: row.querySelector('.pdf-bulletin').value, description: original.description || '파일에서 가져온 일정',
          noticeLeadWeeks: Number(row.querySelector('.pdf-weeks').value),
          includeBulletin: original.includeBulletin === undefined ? true : original.includeBulletin,
          assignments: original.assignments || []
        };
      });
    }

    async function savePdfCandidates() {
      const items = collectPdfCandidates();
      if (!items.length) return showToast('저장할 일정을 한 개 이상 선택해 주세요.', true);
      setLoading(true, items.length + '개 일정을 저장하고 있습니다.');
      try {
        const result = await gas('saveImportedEvents', items);
        cahClearMonthCache();
        state.monthCalendar = null;
        document.getElementById('pdfReviewCard').classList.add('hidden');
        state.pdfCandidates = [];
        await refreshData(result.message);
        showView('dashboard');
        await loadBulletin(false);
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    async function loadMonthCalendar(showLoader = true, requestedMonth) {
      const month = normalizeMonthKey(requestedMonth || state.calendarMonthKey || (state.monthCalendar && state.monthCalendar.month) || value('calendarMonth') || dateToInput(new Date()).slice(0, 7));
      const requestId = ++state.monthLoadRequest;
      state.calendarMonthKey = month;
      setCalendarPickerMonth(month);
      const emptyCalendar = buildEmptyMonthCalendar(month);
      const cachedCalendar = cahReadMonthCache(month);
      let loaderShown = false;
      if (cachedCalendar) {
        // 캐시가 있으면 먼저 바로 그리고, 로딩 모달 없이 뒤에서 최신화합니다.
        state.monthCalendar = cachedCalendar;
        renderMonthCalendar(cachedCalendar);
      } else {
        state.monthCalendar = emptyCalendar;
        renderMonthCalendar(emptyCalendar);
        if (showLoader) {
          setLoading(true, '월간 일정과 임사자를 불러오고 있습니다.');
          loaderShown = true;
        }
      }
      try {
        const loaded = await gas('getMonthlyWorshipCalendar', month);
        if (requestId !== state.monthLoadRequest) return;
        state.monthCalendar = loaded && Array.isArray(loaded.days) && loaded.days.length ? loaded : emptyCalendar;
        if (loaded && Array.isArray(loaded.days) && loaded.days.length) cahWriteMonthCache(month, state.monthCalendar);
        renderMonthCalendar(state.monthCalendar);
        if (state.monthCalendar.syncWarning) showToast(state.monthCalendar.syncWarning, true);
      } catch (error) {
        if (requestId !== state.monthLoadRequest) return;
        if (!cachedCalendar) {
          state.monthCalendar = emptyCalendar;
          renderMonthCalendar(emptyCalendar);
          showToast('빈 달력은 열었습니다. 기존 자료를 불러오지 못했습니다: ' + error.message, true);
        } else {
          showToast('저장된 달력을 표시했습니다. 최신 자료 동기화는 나중에 다시 시도합니다.', true);
        }
      } finally {
        if (loaderShown && requestId === state.monthLoadRequest) setLoading(false);
      }
    }

    function normalizeMonthKey(month) {
      const match = String(month || '').match(/^(\d{4})-(\d{1,2})/);
      if (!match) return dateToInput(new Date()).slice(0, 7);
      const year = Number(match[1]);
      const monthNumber = Math.max(1, Math.min(12, Number(match[2])));
      return year + '-' + String(monthNumber).padStart(2, '0');
    }

     function selectedCalendarMonthKey() {
      const year = Number(value('calendarYear'));
      const monthNumber = Number(value('calendarMonthNumber'));
      if (!Number.isInteger(year) || year < 2000 || year > 2099 || monthNumber < 1 || monthNumber > 12) return '';
      return year + '-' + String(monthNumber).padStart(2, '0');
    }

    function setCalendarPickerMonth(month) {
      const key = normalizeMonthKey(month);
      const parts = key.split('-');
      document.getElementById('calendarMonth').value = key;
      document.getElementById('calendarYear').value = parts[0];
      document.getElementById('calendarMonthNumber').value = String(Number(parts[1]));
    }

    function shiftMonthKey(month, offset) {
      const parts = normalizeMonthKey(month).split('-');
      const total = Number(parts[0]) * 12 + Number(parts[1]) - 1 + Number(offset || 0);
      const year = Math.floor(total / 12);
      const monthNumber = ((total % 12) + 12) % 12 + 1;
      return year + '-' + String(monthNumber).padStart(2, '0');
    }

    function buildEmptyMonthCalendar(month) {
      const parts = normalizeMonthKey(month).split('-');
      const year = Number(parts[0]);
      const monthNumber = Number(parts[1]);
      const first = new Date(year, monthNumber - 1, 1);
      const last = new Date(year, monthNumber, 0);
      const start = new Date(first);
      start.setDate(start.getDate() - start.getDay());
      const end = new Date(last);
      end.setDate(end.getDate() + (6 - end.getDay()));
      const today = dateToInput(new Date());
      const days = [];
      for (let cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
        const date = dateToInput(cursor);
        days.push({
          date: date,
          day: cursor.getDate(),
          weekday: cursor.getDay(),
          inMonth: cursor.getMonth() === monthNumber - 1,
          today: date === today,
          altarColor: '',
          services: emptyWorshipServicesForDate(cursor),
          vehicles: emptyVehicleServicesForDay(cursor.getDay()),
          committees: [],
          nextMonthCommittees: [],
          nextMonthLabel: '',
          events: []
        });
      }
      return { ok: true, month: normalizeMonthKey(month), title: year + '년 ' + monthNumber + '월', days: days, updatedCount: 0, emptyPreview: true };
    }

    function monthlyFirstDawnDateValue(year, monthNumber) {
      const date = new Date(year, monthNumber - 1, 1);
      if (date.getDay() === 6) date.setDate(2);
      return dateToInput(date);
    }

    function emptyWorshipServicesForDate(dateValue) {
      const day = dateValue.getDay();
      const definitions = [
        { key:'sunday-dawn', day:0, name:'새벽기도회', items:[['preacher','설교자'],['prayer','기도']] },
        { key:'monday-dawn', day:1, name:'새벽기도회', items:[['preacher','설교자']] },
        { key:'tuesday-dawn', day:2, name:'새벽기도회', items:[['preacher','설교자']] },
        { key:'wednesday-dawn', day:3, name:'새벽기도회', items:[['preacher','설교자']] },
        { key:'thursday-dawn', day:4, name:'새벽기도회', items:[['preacher','설교자']] },
        { key:'friday-dawn', day:5, name:'새벽기도회', items:[['preacher','설교자']] },
        { key:'sunday-first', day:0, name:'주일 1부', items:[['leader','인도'],['scripture','성경봉독'],['preacher','설교']] },
        { key:'sunday-second', day:0, name:'주일 2부', items:[['leader','사회'],['scripture','성경봉독'],['preacher','설교']] },
        { key:'sunday-evening', day:0, name:'주일저녁', items:[['theme','주제'],['leader','사회'],['prayer','기도'],['scripture','성경봉독'],['preacher','설교'],['host','주관']] },
        { key:'wednesday', day:3, name:'수요예배', items:[['preacher','설교자'],['prayer','기도']] },
        { key:'friday', day:5, name:'금요기도회', items:[['preacher','설교자'],['prayer','기도'],['host','주관']] }
      ];
      if (dateToInput(dateValue) === monthlyFirstDawnDateValue(dateValue.getFullYear(), dateValue.getMonth() + 1)) {
        definitions.push({ key:'monthly-first-dawn', day:day, name:'월삭새벽기도회', items:[['host','주관'],['prayer','기도']] });
      }
      return definitions.filter(function (service) { return service.day === day; }).map(function (service) {
        return {
          key: service.key,
          name: service.name,
          items: service.items.map(function (item) {
            return { key:item[0], label:item[1], value:'', eventId:'', isDefault:false, edited:false, historyCount:0, history:[] };
          })
        };
      });
    }

    function emptyVehicleServicesForDay(day) {
      const definitions = [
        { key:'vehicle-wednesday', day:3, name:'수요예배 차량운행', items:[['driver','담당자']] },
        { key:'vehicle-friday', day:5, name:'금요기도회 차량운행', items:[['driver','담당자']] }
      ];
      return definitions.filter(function (service) { return service.day === day; }).map(function (service) {
        return {
          key: service.key,
          name: service.name,
          items: service.items.map(function (item) {
            return { key:item[0], label:item[1], value:'', eventId:'', isDefault:false, edited:false, historyCount:0, history:[] };
          })
        };
      });
    }

    function renderMonthCalendar(calendar) {
      if (!calendar || !calendar.days) return;
      state.calendarMonthKey = normalizeMonthKey(calendar.month);
      setCalendarPickerMonth(state.calendarMonthKey);
      text('monthUpdatedCount', '직접 수정 ' + (calendar.updatedCount || 0) + '건');
      const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
      const weekdayHtml = weekdays.map(function (day) { return '<div class="calendar-weekday">' + day + '</div>'; }).join('');
      const multiDayLayout = buildMultiDayEventLayout(calendar.days);
      const dayHtml = calendar.days.map(function (day) {
        const classes = ['calendar-day'];
        if (!day.inMonth) classes.push('outside');
        if (day.today) classes.push('today');
        const altarColorKey = altarColorClass(day.altarColor);
        if (altarColorKey) classes.push('altar-' + altarColorKey);
        const visibleEvents = (day.events || []).filter(function (event) {
          return !/예배\s*임사자/.test(String(event.title || '')) &&
            !/^(?:MONTH-FIRST-DAWN|MONTH-VEHICLE)-/.test(String(event.id || ''));
        });
        const eventHtml = visibleEvents.filter(function (event) {
          return !event.multiDay;
        }).map(function (event) {
          const displayTitle = monthCalendarEventTitle(day, event);
          if (!displayTitle) return '';
          const reminderClass = event.category === '준비알림' ? ' reminder' : '';
          return '<button type="button" class="calendar-event-chip' + reminderClass + (event.edited ? ' edited' : '') + '" onclick="openQuickEventEditor(\'' + event.id + '\')" title="클릭하여 일정 수정과 이력 확인">' + escapeHtml(displayTitle) + '</button>';
        }).filter(Boolean).join('');
        const multiDayLanes = multiDayLayout[day.date] || [];
        const multiDayHtml = multiDayLanes.length ? '<div class="calendar-multiday-stack">' + multiDayLanes.map(function (segment) {
          if (!segment || !segment.event) return '<div class="calendar-multiday-placeholder" aria-hidden="true"></div>';
          const event = segment.event;
          const displayTitle = monthCalendarEventTitle(day, event) || String(event.title || '이어지는 일정');
          const segmentClasses = [
            'calendar-multiday-chip',
            segment.start ? 'segment-start' : '',
            segment.end ? 'segment-end' : '',
            event.edited ? 'edited' : ''
          ].filter(Boolean).join(' ');
          const label = segment.showLabel
            ? escapeHtml(displayTitle)
            : '<span class="continuation-mark" aria-hidden="true">↔</span>';
          const rangeLabel = formatKoreanDate(event.multiDayStartDate) + ' ~ ' + formatKoreanDate(event.multiDayEndDate);
          const timeLabel = formatEventTimeLabel(event);
          return '<button type="button" class="' + segmentClasses + '" onclick="openQuickEventEditor(\'' + event.id + '\')" aria-label="' + escapeAttr(displayTitle + ' · ' + rangeLabel + ' · ' + timeLabel + ' · 일정 수정') + '" title="' + escapeAttr(displayTitle + ' · ' + rangeLabel + ' · ' + timeLabel + ' · 클릭하여 수정') + '">' + label + '</button>';
        }).join('') + '</div>' : '';
        const serviceBlocks = (day.services || []).map(function (service) {
          const items = service.items.map(function (item) {
            const hasValue = !!String(item.value || '').trim();
            return '<button type="button" class="calendar-assignment' + (item.edited ? ' edited' : '') + '" onclick="openAssignmentEditor(\'' + day.date + '\',\'' + service.key + '\',\'' + item.key + '\')" title="클릭하여 수정하고 이전 내용을 확인하세요">' +
              '<span class="assignment-label">' + escapeHtml(item.label) + ':</span>' +
              '<span class="assignment-value' + (hasValue ? '' : ' calendar-empty-value') + '">' + escapeHtml(hasValue ? item.value : '미정') + '</span>' +
              (item.note ? '<span class="assignment-note-text">비고: ' + escapeHtml(item.note) + '</span>' : '') +
              (item.isDefault ? '<span class="default-mark">기본</span>' : '') +
              (item.edited ? '<span class="changed-mark">수정됨</span>' : '') + '</button>';
          }).join('');
          return '<div class="worship-block"><div class="worship-block-title">' + escapeHtml(service.name) + '</div>' + items + '</div>';
        }).join('');
        const worshipPanelId = 'worship-' + day.date;
        const worshipOpen = !!state.openCalendarPanels[worshipPanelId];
        const filledAssignmentCount = (day.services || []).reduce(function (count, service) {
          return count + service.items.filter(function (item) { return !!String(item.value || '').trim(); }).length;
        }, 0);
        let worshipDayName = day.weekday === 0 ? '주일 예배' :
          (day.weekday === 3 ? '새벽·수요예배' :
          (day.weekday === 5 ? '새벽·금요기도회' : '새벽기도회'));
        if ((day.services || []).some(function (service) { return service.key === 'monthly-first-dawn'; })) {
          worshipDayName = '월삭새벽기도회·' + worshipDayName;
        }
        const worshipDayClass = day.weekday === 0 ? 'sunday' : (day.weekday === 3 ? 'wednesday' : (day.weekday === 5 ? 'friday' : 'sunday'));
        const worshipLabel = filledAssignmentCount ? worshipDayName + ' 임사자 보기 (' + filledAssignmentCount + ')' : worshipDayName + ' 임사자 보기';
        const serviceHtml = serviceBlocks ? '<div class="worship-section"><button type="button" class="worship-toggle ' + worshipDayClass + '" data-label="' + escapeAttr(worshipLabel) + '" aria-expanded="' + (worshipOpen ? 'true' : 'false') + '" aria-controls="' + worshipPanelId + '" onclick="toggleDailyWorship(this,\'' + worshipPanelId + '\')">' + escapeHtml(worshipLabel) + (worshipOpen ? ' 접기 ▴' : ' ▾') + '</button><div id="' + worshipPanelId + '" class="worship-panel' + (worshipOpen ? '' : ' hidden') + '">' + serviceBlocks + '</div></div>' : '';
        const vehicleHtml = (day.vehicles || []).map(function (service) {
          const items = service.items.map(function (item) {
            const hasValue = !!String(item.value || '').trim();
            return '<button type="button" class="vehicle-assignment' + (item.edited ? ' edited' : '') + '" onclick="openAssignmentEditor(\'' + day.date + '\',\'' + service.key + '\',\'' + item.key + '\')" title="차량운행 담당자를 수정하고 이전 내용을 확인하세요">' +
              '<span class="assignment-label">' + escapeHtml(item.label) + ':</span>' +
              '<span class="assignment-value' + (hasValue ? '' : ' calendar-empty-value') + '">' + escapeHtml(hasValue ? item.value : '미정') + '</span>' +
              (item.edited ? '<span class="changed-mark">수정됨</span>' : '') + '</button>';
          }).join('');
          return '<div class="vehicle-section"><div class="vehicle-title">차량운행 · ' + escapeHtml(service.name.replace(/\s*차량운행$/, '')) + '</div>' + items + '</div>';
        }).join('');
        const committeeHtml = monthlyCommitteeSectionHtml(day.committees || [], 'committee-' + day.date, '안내·헌금위원 명단 보기', false);
        const nextMonthCommitteeHtml = monthlyCommitteeSectionHtml(day.nextMonthCommittees || [], 'committee-next-' + day.date, (day.nextMonthLabel || '다음 달') + ' 안내·헌금위원 보기', true);
        const quickAddHtml = '<button type="button" class="quick-event-add" onclick="openQuickEventModal(\'' + day.date + '\')" aria-label="' + escapeAttr(formatKoreanDate(day.date)) + ' 일정 추가">＋ 일정 추가</button>';
        const altarColorHtml = altarColorKey ? '<span class="altar-color-badge ' + altarColorKey + '" title="예배담당표 제단색">제단색 ' + escapeHtml(day.altarColor) + '</span>' : '';
        const dateMetaHtml = (day.today ? '<span class="today-label">오늘</span>' : '') + altarColorHtml;
        return '<div class="' + classes.join(' ') + '"><div class="calendar-date"><span>' + day.day + '일(' + weekdays[day.weekday] + ')</span><span class="calendar-date-meta">' + dateMetaHtml + '</span></div><div class="worship-slot">' + serviceHtml + '</div>' + vehicleHtml + multiDayHtml + eventHtml + committeeHtml + nextMonthCommitteeHtml + quickAddHtml + '</div>';
      }).join('');
      document.getElementById('monthCalendar').innerHTML =
  '<div class="month-calendar">' +
  '<div class="calendar-month-title">' + escapeHtml(calendar.title) + '</div>' +   // ← 이 줄 추가
  '<div class="calendar-weekdays">' + weekdayHtml + '</div>' +
  '<div class="calendar-days">' + dayHtml + '</div></div>';
    }

    function isSundayWorshipCalendarEvent(day, event) {
      if (!day || day.weekday !== 0) return false;
      return String(event && event.category || '') === '예배' || /주일\s*(?:1부|2부|저녁|밤)?\s*예배|새벽\s*기도회/.test(String(event && event.title || ''));
    }

    function monthCalendarEventTitle(day, event) {
      let title = String(event && event.title || '').trim();
      if (day && day.weekday === 0) {
        title = title.replace(/^주일\s*예배(?:\s*[·ㆍ:：|/–—-]\s*|\s+)?/, '').trim();
      }
      return title;
    }

    /** 한 주 안에서 겹치는 여러 날 일정을 서로 다른 줄에 배치합니다. */
    function buildMultiDayEventLayout(days) {
      const layout = {};
      const sourceDays = Array.isArray(days) ? days : [];
      for (let weekIndex = 0; weekIndex < sourceDays.length; weekIndex += 7) {
        const week = sourceDays.slice(weekIndex, weekIndex + 7);
        if (!week.length) continue;
        const weekStart = week[0].date;
        const weekEnd = week[week.length - 1].date;
        const eventMap = {};
        week.forEach(function (day) {
          (day.events || []).forEach(function (event) {
            if (!event.multiDay || !event.id || /예배\s*임사자/.test(String(event.title || ''))) return;
            eventMap[event.id] = event;
          });
        });

        const spans = Object.keys(eventMap).map(function (eventId) {
          const event = eventMap[eventId];
          const startDate = String(event.multiDayStartDate || event.start || '').slice(0, 10);
          const endDate = String(event.multiDayEndDate || event.end || '').slice(0, 10);
          const visibleStart = startDate > weekStart ? startDate : weekStart;
          const visibleEnd = endDate < weekEnd ? endDate : weekEnd;
          const startColumn = week.findIndex(function (day) { return day.date === visibleStart; });
          const endColumn = week.findIndex(function (day) { return day.date === visibleEnd; });
          return { event: event, startColumn: startColumn, endColumn: endColumn, lane: 0 };
        }).filter(function (span) {
          return span.startColumn >= 0 && span.endColumn >= span.startColumn;
        }).sort(function (a, b) {
          return a.startColumn - b.startColumn || b.endColumn - a.endColumn || String(a.event.title || '').localeCompare(String(b.event.title || ''), 'ko');
        });

        const laneRanges = [];
        spans.forEach(function (span) {
          let lane = laneRanges.findIndex(function (ranges) {
            return !ranges.some(function (range) {
              return span.startColumn <= range.end && span.endColumn >= range.start;
            });
          });
          if (lane < 0) {
            lane = laneRanges.length;
            laneRanges.push([]);
          }
          span.lane = lane;
          laneRanges[lane].push({ start: span.startColumn, end: span.endColumn });
        });

        week.forEach(function (day) {
          layout[day.date] = Array(laneRanges.length).fill(null);
        });
        spans.forEach(function (span) {
          for (let column = span.startColumn; column <= span.endColumn; column++) {
            layout[week[column].date][span.lane] = {
              event: span.event,
              start: column === span.startColumn,
              end: column === span.endColumn,
              showLabel: column === span.startColumn
            };
          }
        });
      }
      return layout;
    }

    function altarColorClass(value) {
      const color = String(value || '').replace(/\s+/g, '');
      if (/흰색|백색|white/i.test(color)) return 'white';
      if (/녹색|초록|green/i.test(color)) return 'green';
      if (/보라색|자색|purple|violet/i.test(color)) return 'purple';
      if (/적색|빨강|홍색|red/i.test(color)) return 'red';
      return '';
    }

    function monthlyCommitteeSectionHtml(groups, panelId, label, nextMonth) {
      if (!groups.length) return '';
      return '<div class="committee-section"><button type="button" class="committee-toggle' + (nextMonth ? ' next-month' : '') + '" aria-expanded="false" aria-controls="' + panelId + '" onclick="toggleMonthlyCommittees(this,\'' + panelId + '\',\'' + escapeAttr(label) + '\')">' + escapeHtml(label) + ' ▾</button><div id="' + panelId + '" class="committee-panel hidden">' + groups.map(function (group) {
        return '<div class="committee-group"><div class="committee-group-title">' + escapeHtml(group.name) + '</div>' + group.items.map(function (item) {
          return '<button type="button" class="committee-assignment' + (item.edited ? ' edited' : '') + '" onclick="openAssignmentEditor(\'' + (item.editDate || group.editDate) + '\',\'' + group.key + '\',\'' + item.key + '\')" title="클릭하여 명단을 수정하고 이전 내용을 확인하세요"><strong>' + escapeHtml(item.label) + ':</strong> ' + escapeHtml(item.value || '미정') + (item.edited ? '<span class="changed-mark">수정됨</span>' : '') + '</button>';
        }).join('') + '</div>';
      }).join('') + '</div></div>';
    }

    function openQuickEventModal(date) {
      state.quickAddDate = date;
      state.quickEditEvent = null;
      document.getElementById('quickEventForm').reset();
      document.getElementById('quickEventCategory').value = '교회행사';
      document.getElementById('quickEventStartDate').value = date;
      document.getElementById('quickEventEndDate').value = date;
      document.getElementById('quickEventStartTimeEnabled').checked = false;
      document.getElementById('quickEventEndTimeEnabled').checked = false;
      document.getElementById('quickEventStartTime').value = '10:00';
      document.getElementById('quickEventEndTime').value = '11:00';
      document.getElementById('quickEventIncludeBulletin').checked = true;
      document.getElementById('quickEventChangeReason').value = '';
      document.getElementById('quickEventChangeReasonSection').classList.add('hidden');
      document.getElementById('quickEventHistoryPanel').classList.add('hidden');
      document.getElementById('quickEventHistory').innerHTML = '';
      document.getElementById('quickEventDeleteButton').classList.add('hidden');
      document.getElementById('quickEventNoticeLeadWeeks').value = String(state.data && state.data.settings ? state.data.settings.defaultLeadWeeks || 2 : 2);
      text('quickEventModalTitle', formatKoreanDate(date) + ' 일정 추가');
      text('quickEventModalMeta', '일정 정보를 입력하면 저장과 동시에 캘린더에 반영됩니다.');
      text('quickEventDateLabel', formatKoreanDate(date));
      text('quickEventSaveButton', '저장하고 바로 반영');
      toggleQuickEventTime();
      document.getElementById('quickEventModal').classList.remove('hidden');
      setTimeout(function () { document.getElementById('quickEventTitle').focus(); }, 40);
    }

    function openQuickEventEditor(eventId) {
      if (!state.monthCalendar) return;
      let selected = null;
      state.monthCalendar.days.some(function (day) {
        selected = (day.events || []).find(function (event) { return event.id === eventId; }) || null;
        return !!selected;
      });
      if (!selected) return showToast('수정할 일정을 찾지 못했습니다. 달력을 다시 불러와 주세요.', true);
      state.quickAddDate = String(selected.start || '').slice(0, 10);
      state.quickEditEvent = selected;
      document.getElementById('quickEventForm').reset();
      document.getElementById('quickEventTitle').value = selected.title || '';
      document.getElementById('quickEventCategory').value = selected.category || '교회행사';
      document.getElementById('quickEventStartDate').value = String(selected.start || '').slice(0, 10);
      document.getElementById('quickEventEndDate').value = String(selected.end || selected.start || '').slice(0, 10);
      const timeFlags = normalizedEventTimeFlags(selected);
      document.getElementById('quickEventStartTimeEnabled').checked = timeFlags.start;
      document.getElementById('quickEventEndTimeEnabled').checked = timeFlags.end;
      document.getElementById('quickEventStartTime').value = timeFlags.start ? (timeInputValue(selected.start) || '10:00') : '10:00';
      document.getElementById('quickEventEndTime').value = timeFlags.end ? (timeInputValue(selected.end) || '11:00') : '11:00';
      document.getElementById('quickEventLocation').value = selected.location || '';
      document.getElementById('quickEventNoticeLeadWeeks').value = String(selected.noticeLeadWeeks || 2);
      document.getElementById('quickEventBulletinText').value = selected.bulletinText || '';
      document.getElementById('quickEventIncludeBulletin').checked = !!selected.includeBulletin;
      document.getElementById('quickEventChangeReason').value = '';
      document.getElementById('quickEventChangeReasonSection').classList.remove('hidden');
      document.getElementById('quickEventHistoryPanel').classList.remove('hidden');
      document.getElementById('quickEventDeleteButton').classList.remove('hidden');
      renderEventHistory(selected.history || []);
      text('quickEventModalTitle', '일정 바로 수정');
      text('quickEventModalMeta', '일정 내용을 바꾸면 기존 자료와 Google 캘린더가 함께 갱신됩니다.');
      text('quickEventDateLabel', formatKoreanDate(state.quickAddDate));
      text('quickEventSaveButton', '수정하고 바로 반영');
      toggleQuickEventTime();
      document.getElementById('quickEventModal').classList.remove('hidden');
      setTimeout(function () { document.getElementById('quickEventTitle').focus(); }, 40);
    }

    function toggleQuickEventTime() {
      const startEnabled = document.getElementById('quickEventStartTimeEnabled').checked;
      const endEnabled = document.getElementById('quickEventEndTimeEnabled').checked;
      document.getElementById('quickEventStartTime').disabled = !startEnabled;
      document.getElementById('quickEventEndTime').disabled = !endEnabled;
    }

    function closeQuickEventModal() {
      state.quickAddDate = null;
      state.quickEditEvent = null;
      document.getElementById('quickEventDeleteButton').classList.add('hidden');
      document.getElementById('quickEventModal').classList.add('hidden');
    }

    async function deleteQuickEvent() {
      const original = state.quickEditEvent;
      if (!original || !original.id) return showToast('삭제할 일정을 다시 선택해 주세요.', true);
      const title = String(original.title || '선택한 일정');
      if (!confirm('“' + title + '” 일정을 삭제할까요?\n\n교회 일정 자료와 공유 Google 캘린더에서 함께 삭제됩니다. 삭제한 일정은 수정 이력의 되돌리기로 복구되지 않습니다.')) return;

      const viewedMonth = state.calendarMonthKey || value('calendarMonth');
      setLoading(true, '일정과 Google 캘린더 자료를 삭제하고 있습니다.');
      try {
        const result = await gas('deleteEvent', { eventId: original.id });
        closeQuickEventModal();
        if (viewedMonth) {
          state.calendarMonthKey = viewedMonth;
          setCalendarPickerMonth(viewedMonth);
        }
        cahRemoveMonthCache(viewedMonth);
        state.monthCalendar = null;
        await loadMonthCalendar(false, viewedMonth);
        state.bulletin = null;
        refreshData().catch(function () {});
        showToast(result.message);
      } catch (error) {
        showToast(error.message, true);
      } finally {
        setLoading(false);
      }
    }

    async function submitQuickEvent(event) {
      event.preventDefault();
      if (!state.quickAddDate) return showToast('일정을 추가할 날짜를 다시 선택해 주세요.', true);
      const original = state.quickEditEvent;
      const selectedDate = value('quickEventStartDate');
      const viewedMonth = state.calendarMonthKey || value('calendarMonth');
      const startTimeEnabled = document.getElementById('quickEventStartTimeEnabled').checked;
      const endTimeEnabled = document.getElementById('quickEventEndTimeEnabled').checked;
      const payload = {
        id: original ? original.id : '',
        title: value('quickEventTitle'),
        category: value('quickEventCategory'),
        startDate: selectedDate,
        startTime: startTimeEnabled ? value('quickEventStartTime') : '',
        endDate: value('quickEventEndDate') || selectedDate,
        endTime: endTimeEnabled ? value('quickEventEndTime') : '',
        startTimeEnabled: startTimeEnabled,
        endTimeEnabled: endTimeEnabled,
        allDay: !startTimeEnabled && !endTimeEnabled,
        location: value('quickEventLocation'),
        description: original ? original.description || '' : '월간 캘린더에서 바로 추가',
        bulletinText: value('quickEventBulletinText'),
        noticeLeadWeeks: Number(value('quickEventNoticeLeadWeeks')),
        includeBulletin: document.getElementById('quickEventIncludeBulletin').checked,
        assignments: original ? original.assignments || [] : [],
        changeReason: value('quickEventChangeReason')
      };
      setLoading(true, original ? '일정을 수정하고 Google 캘린더에 반영하고 있습니다.' : '일정을 저장하고 Google 캘린더에 바로 반영하고 있습니다.');
      try {
        const result = await gas('saveEvent', payload);
        closeQuickEventModal();
        if (viewedMonth) {
          state.calendarMonthKey = viewedMonth;
          setCalendarPickerMonth(viewedMonth);
        }
        cahRemoveMonthCache(viewedMonth);
        state.monthCalendar = null;
        await loadMonthCalendar(false, viewedMonth);
        state.bulletin = null;
        refreshData().catch(function () {});
        showToast(result.message);
      } catch (error) {
        showToast(error.message, true);
      } finally {
        setLoading(false);
      }
    }

    function toggleMonthlyCommittees(button, panelId, label) {
      const panel = document.getElementById(panelId);
      if (!panel) return;
      const willOpen = panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !willOpen);
      button.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      button.textContent = willOpen ? label + ' 접기 ▴' : label + ' ▾';
    }

    function toggleDailyWorship(button, panelId) {
      const panel = document.getElementById(panelId);
      if (!panel) return;
      const willOpen = panel.classList.contains('hidden');
      const label = button.dataset.label || '예배 임사자 보기';
      panel.classList.toggle('hidden', !willOpen);
      button.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      button.textContent = willOpen ? label + ' 접기 ▴' : label + ' ▾';
      state.openCalendarPanels[panelId] = willOpen;
    }

    function moveCalendarMonth(offset) {
      const current = state.calendarMonthKey || (state.monthCalendar && state.monthCalendar.month) || value('calendarMonth') || dateToInput(new Date()).slice(0, 7);
      const nextMonth = shiftMonthKey(current, offset);
      state.calendarMonthKey = nextMonth;
      setCalendarPickerMonth(nextMonth);
      state.monthCalendar = null;
      state.openCalendarPanels = {};
      loadMonthCalendar(true, nextMonth);
    }

    function applyCalendarMonthSelection() {
      const selectedMonth = selectedCalendarMonthKey();
      if (!selectedMonth) return showToast('확인할 연도와 월을 선택해 주세요.', true);
      state.calendarMonthKey = selectedMonth;
      state.monthCalendar = null;
      state.openCalendarPanels = {};
      loadMonthCalendar(true, selectedMonth);
    }

    function goCurrentMonth() {
      const currentMonth = dateToInput(new Date()).slice(0, 7);
      state.calendarMonthKey = currentMonth;
      setCalendarPickerMonth(currentMonth);
      state.monthCalendar = null;
      state.openCalendarPanels = {};
      loadMonthCalendar(true, currentMonth);
    }

    function openAssignmentEditor(date, serviceKey, itemKey) {
      if (!state.monthCalendar) return;
      let service = null;
      let item = null;
      state.monthCalendar.days.some(function (day) {
        const groups = (day.services || []).concat(day.vehicles || [], day.committees || [], day.nextMonthCommittees || []);
        const found = groups.find(function (entry) {
          return entry.key === serviceKey && (entry.editDate || day.date) === date;
        });
        if (!found) return false;
        const foundItem = found.items.find(function (entry) {
          return entry.key === itemKey && (entry.editDate || found.editDate || day.date) === date;
        });
        if (!foundItem) return false;
        service = found;
        item = foundItem;
        return true;
      });
      if (!service || !item) return showToast('수정할 담당 항목을 찾지 못했습니다.', true);
      const vehicleItem = /^vehicle-/.test(service.key);
      state.editTarget = { date: date, serviceKey: serviceKey, roleKey: itemKey, eventId: item.eventId || '', currentValue: item.value || '', history: item.history || [] };
      text('assignmentModalTitle', service.name + ' · ' + item.label);
      text('assignmentModalMeta', formatKoreanDate(date) + ' · ' + (vehicleItem ? '예배 임사자와 분리된 차량운행 담당입니다.' : '이름을 수정하면 Google 캘린더에도 즉시 반영됩니다.'));
      text('assignmentValueLabel', vehicleItem ? '차량운행 담당자' : item.label + ' 담당');
      document.getElementById('assignmentEditValue').value = item.value || '';
      document.getElementById('assignmentChangeReason').value = '';
      renderAssignmentHistory(item.history || []);
      document.getElementById('assignmentModal').classList.remove('hidden');
      setTimeout(function () { document.getElementById('assignmentEditValue').focus(); }, 40);
    }

    function renderAssignmentHistory(items) {
      const target = document.getElementById('assignmentHistory');
      if (!items.length) {
        target.innerHTML = '<div class="empty" style="padding:15px">아직 직접 수정한 이력이 없습니다.</div>';
        return;
      }
      target.innerHTML = items.map(function (item) {
        return '<div class="history-item"><time>' + escapeHtml(formatHistoryTime(item.modifiedAt)) + '</time><div class="history-change"><span class="history-before">' + escapeHtml(item.beforeValue || '미정') + '</span><span>→</span><span class="history-after">' + escapeHtml(item.afterValue || '미정') + '</span></div>' + historyReasonHtml(item.reason) + '<div class="history-actions"><button class="button small secondary" type="button" onclick="revertAssignmentHistory(\'' + escapeAttr(item.id) + '\')">수정 전으로 되돌리기</button></div></div>';
      }).join('');
    }

    function renderEventHistory(items) {
      const target = document.getElementById('quickEventHistory');
      if (!items.length) {
        target.innerHTML = '<div class="empty" style="padding:15px">아직 수정한 이력이 없습니다.</div>';
        return;
      }
      target.innerHTML = items.map(function (item) {
        return '<div class="history-item"><time>' + escapeHtml(formatHistoryTime(item.modifiedAt)) + (item.role ? ' · ' + escapeHtml(item.role) : '') + '</time><div class="event-history-grid"><div class="event-history-side before"><strong>수정 전</strong>' + escapeHtml(item.beforeValue || '없음') + '</div><div class="event-history-side after"><strong>수정 후</strong>' + escapeHtml(item.afterValue || '없음') + '</div></div>' + historyReasonHtml(item.reason) + '<div class="history-actions"><button class="button small secondary" type="button" onclick="revertEventHistory(\'' + escapeAttr(item.id) + '\')">수정 전으로 되돌리기</button></div></div>';
      }).join('');
    }

    async function revertEventHistory(historyId) {
      if (!state.quickEditEvent) return;
      const history = (state.quickEditEvent.history || []).find(function (item) { return item.id === historyId; });
      if (!history) return showToast('되돌릴 일정 이력을 찾지 못했습니다.', true);
      if (!confirm('이 일정 전체를 선택한 기록의 수정 전 내용으로 되돌릴까요?\n\n되돌린 내용도 새 수정 이력으로 남고 Google 캘린더에 바로 반영됩니다.')) return;
      const viewedMonth = state.calendarMonthKey || value('calendarMonth');
      setLoading(true, '일정을 수정 전 내용으로 되돌리고 있습니다.');
      try {
        const result = await gas('revertEventHistory', historyId);
        closeQuickEventModal();
        cahRemoveMonthCache(viewedMonth);
        state.monthCalendar = null;
        await loadMonthCalendar(false, viewedMonth);
        state.bulletin = null;
        refreshData().catch(function () {});
        showToast(result.message);
      } catch (error) {
        showToast(error.message, true);
      } finally {
        setLoading(false);
      }
    }

    async function revertAssignmentHistory(historyId) {
      if (!state.editTarget) return;
      const history = (state.editTarget.history || []).find(function (item) { return item.id === historyId; });
      if (!history) return showToast('되돌릴 임사자 이력을 찾지 못했습니다.', true);
      if (!confirm('담당자를 “' + (history.beforeValue || '미정') + '” 내용으로 되돌릴까요?\n\n되돌린 내용도 새 수정 이력으로 남고 Google 캘린더에 바로 반영됩니다.')) return;
      const viewedMonth = state.calendarMonthKey || value('calendarMonth');
      const payload = Object.assign({}, state.editTarget, { historyId: historyId });
      delete payload.history;
      setLoading(true, '임사자를 수정 전 내용으로 되돌리고 있습니다.');
      try {
        const result = await gas('revertMonthlyAssignmentHistory', payload);
        closeAssignmentEditor();
        if (result.calendar && result.calendar.month === viewedMonth) {
          state.monthCalendar = result.calendar;
          cahWriteMonthCache(viewedMonth, state.monthCalendar);
          renderMonthCalendar(state.monthCalendar);
        } else {
          cahRemoveMonthCache(viewedMonth);
          state.monthCalendar = null;
          await loadMonthCalendar(false, viewedMonth);
        }
        state.bulletin = null;
        showToast(result.message);
      } catch (error) {
        showToast(error.message, true);
      } finally {
        setLoading(false);
      }
    }

    function historyReasonHtml(reason) {
      return reason ? '<div class="history-reason"><strong>변경 이유</strong>' + escapeHtml(reason) + '</div>' : '<div class="history-reason"><strong>변경 이유</strong>입력하지 않음</div>';
    }

    function formatHistoryTime(value) {
      return String(value || '').replace('T', ' ').replace(/\.\d{3}Z$/, '');
    }

    function closeAssignmentEditor() {
      state.editTarget = null;
      document.getElementById('assignmentModal').classList.add('hidden');
    }

    async function saveAssignmentEdit() {
      if (!state.editTarget) return;
      const viewedMonth = state.calendarMonthKey || value('calendarMonth');
      const nextValue = value('assignmentEditValue').trim();
      const reason = value('assignmentChangeReason').trim();
      const payload = Object.assign({}, state.editTarget, { value: nextValue, changeReason: reason });
      setLoading(true, '수정 내용과 이전 기록을 저장하고 Google 캘린더를 갱신하고 있습니다.');
      try {
        const result = await gas('saveMonthlyAssignment', payload);
        closeAssignmentEditor();
        if (result.calendar && result.calendar.month === viewedMonth) {
          state.monthCalendar = result.calendar;
          cahWriteMonthCache(viewedMonth, state.monthCalendar);
          renderMonthCalendar(state.monthCalendar);
        } else {
          state.calendarMonthKey = viewedMonth;
          setCalendarPickerMonth(viewedMonth);
          cahRemoveMonthCache(viewedMonth);
          state.monthCalendar = null;
          await loadMonthCalendar(false, viewedMonth);
        }
        state.bulletin = null;
        showToast(result.message);
      } catch (error) {
        showToast(error.message, true);
      } finally {
        setLoading(false);
      }
    }

    async function loadBulletin(showLoader = true) {
      const date = value('bulletinDate') || (state.data && state.data.nextIssueSunday);
      if (!date) return;
      if (showLoader) setLoading(true, '주보 자료를 정리하고 있습니다.');
      try {
        state.bulletin = await gas('getBulletinPackage', date);
        renderBulletin(state.bulletin);
      } catch (error) { showToast(error.message, true); }
      finally { if (showLoader) setLoading(false); }
    }

    function renderBulletin(report) {
      const notices = report.notices.length ? report.notices.map(function (event) {
        const timeLabel = formatEventTimeLabel(event);
        return '<div class="report-item"><div class="report-date">' + formatMonthDayWeekday(event.start) + (timeLabel === '종일' ? '' : '<br>' + escapeHtml(timeLabel)) + '</div><div><strong>' + escapeHtml(event.bulletinText || event.title) + '</strong>' + (event.location ? '<div class="event-meta">장소 ' + escapeHtml(event.location) + ' · ' + event.noticeLeadWeeks + '주 전부터 공지</div>' : '') + '</div></div>';
      }).join('') : '<div class="empty">이번 주에 넣을 교회소식이 없습니다.</div>';
      const assignments = assignmentTableHtml(report.assignmentWeeks || []);

      const reportTarget = document.getElementById('bulletinReport');
      if (reportTarget) reportTarget.innerHTML = '<div class="report-title"><div><h3>' + escapeHtml(report.churchName) + ' 주보 준비 자료</h3><p>' + escapeHtml(report.issueLabel) + ' 발행</p></div></div>' +
        '<div class="report-section"><h4>교회 소식</h4>' + notices + '</div>' +
        '<div class="report-section"><h4>임사자 미리보기 <span class="badge navy">' + escapeHtml(report.assignmentRangeLabel) + '</span></h4>' + assignments + '</div>';
      buildPrintSheet(report);
    }

    function buildPrintSheet(report) {
      const notices = report.notices.map(function (event) {
        const timeLabel = formatEventTimeLabel(event);
        return '<li><strong>' + formatMonthDayWeekday(event.start) + (timeLabel === '종일' ? '' : ' · ' + escapeHtml(timeLabel)) + '</strong> — ' + escapeHtml(event.bulletinText || event.title) + (event.location ? ' (' + escapeHtml(event.location) + ')' : '') + '</li>';
      }).join('') || '<li>이번 주에 넣을 교회소식이 없습니다.</li>';
      const assignments = assignmentTableHtml(report.assignmentWeeks || []);
      document.getElementById('printSheet').innerHTML = '<h1>' + escapeHtml(report.churchName) + ' 주보 준비 자료</h1><div class="print-meta">' + escapeHtml(report.issueLabel) + ' 발행</div><h2>교회 소식</h2><ul>' + notices + '</ul><h2>임사자 미리보기 (' + escapeHtml(report.assignmentRangeLabel) + ')</h2>' + assignments;
    }

    function assignmentTableHtml(weeks) {
      if (!weeks.length) return '<div class="empty">앞으로 2주 안에 등록된 임사자가 없습니다.</div>';
      return '<div class="assignment-weeks">' + weeks.map(function (week) {
        const rows = week.services.map(function (service) {
          const roles = service.items.map(function (item) {
            const hasValue = !!String(item.value || '').trim();
            return '<div class="assignment-role"><span>' + escapeHtml(item.label) + '</span><strong' + (hasValue ? '' : ' class="empty-value"') + '>' + escapeHtml(hasValue ? item.value : '—') + '</strong></div>';
          }).join('');
          return '<tr><th scope="row">' + escapeHtml(service.name) + '</th><td><div class="assignment-role-grid">' + roles + '</div></td></tr>';
        }).join('');
        return '<section class="assignment-week"><h5 class="assignment-week-title">' + escapeHtml(week.label) + '</h5><table class="assignment-table"><tbody>' + rows + '</tbody></table></section>';
      }).join('') + '</div>';
    }

    async function copyBulletin() {
      if (!state.bulletin) await loadBulletin();
      if (!state.bulletin || !state.bulletin.plainText) return showToast('복사할 주보 자료가 없습니다.', true);
      const copied = await copyTextToClipboard(state.bulletin.plainText);
      openCopyPreview(state.bulletin.plainText, copied);
      showToast(copied ? '주보 자료를 복사했습니다.' : '자동 복사는 되지 않았지만 내용을 확인할 수 있습니다.', !copied);
    }

    async function copyTextToClipboard(content) {
      try {
        await navigator.clipboard.writeText(content);
        return true;
      } catch (error) {
        try {
          const area = document.createElement('textarea');
          area.value = content;
          area.setAttribute('readonly', '');
          area.style.position = 'fixed';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          const result = document.execCommand('copy');
          area.remove();
          return !!result;
        } catch (ignore) {
          return false;
        }
      }
    }

    function openCopyPreview(content, copied) {
      text('copyPreviewText', content || '');
      const status = document.getElementById('copyPreviewStatus');
      status.innerHTML = copied
        ? '<span class="copy-success-mark">✓</span><span>복사가 완료되었습니다. 한글이나 워드에 바로 붙여 넣을 수 있습니다.</span>'
        : '<span class="copy-success-mark">!</span><span>브라우저가 자동 복사를 막았습니다. 아래 내용을 확인한 뒤 다시 복사를 눌러 주세요.</span>';
      status.style.color = copied ? '#08756C' : '#A85B18';
      document.getElementById('copyPreviewModal').classList.remove('hidden');
    }

    function closeCopyPreview() {
      document.getElementById('copyPreviewModal').classList.add('hidden');
    }

    function openYearSearch() {
      const currentYear = Number(value('calendarYear')) || Number(String(state.calendarMonthKey || '').slice(0, 4)) || new Date().getFullYear();
      document.getElementById('yearSearchYear').value = String(currentYear);
      document.getElementById('yearSearchQuery').value = '';
      text('yearSearchModalTitle', currentYear + '년 일정·임사자 찾기');
      document.getElementById('yearSearchResult').innerHTML = '<div class="empty">행사명, 임사자 이름 또는 역할을 입력해 주세요.</div>';
      document.getElementById('yearSearchModal').classList.remove('hidden');
      setTimeout(function () { document.getElementById('yearSearchQuery').focus(); }, 50);
    }

    function closeYearSearch() {
      document.getElementById('yearSearchModal').classList.add('hidden');
    }

    async function searchCalendarYear(event) {
      event.preventDefault();
      const year = Number(value('yearSearchYear'));
      const query = value('yearSearchQuery').trim();
      if (!Number.isInteger(year) || year < 2000 || year > 2099) return showToast('검색할 연도를 확인해 주세요.', true);
      if (!query) return showToast('찾을 내용을 입력해 주세요.', true);
      setLoading(true, year + '년 행사와 임사자를 찾고 있습니다.');
      try {
        const result = await gas('searchCalendarYear', { year: year, query: query });
        text('yearSearchModalTitle', result.year + '년 일정·임사자 찾기');
        renderYearSearchResults(result);
        showToast(result.message, !result.results.length);
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    function renderYearSearchResults(result) {
      const target = document.getElementById('yearSearchResult');
      if (!result.results.length) {
        target.innerHTML = '<div class="empty">' + escapeHtml(result.year + '년에 “' + result.query + '”와 일치하는 행사나 임사자가 없습니다.') + '</div>';
        return;
      }
      const summary = '<div class="year-search-summary"><span class="year-search-count">전체 ' + result.count + '건</span><span class="year-search-count">행사 ' + result.eventCount + '건</span><span class="year-search-count">임사자 ' + result.assignmentCount + '건</span><span class="year-search-count">차량운행 ' + (result.vehicleCount || 0) + '건</span>' + (result.truncated ? '<span class="year-search-count">최대 500건 표시</span>' : '') + '</div>';
      const rows = result.results.map(function (item) {
        const date = localDate(item.date);
        const assignment = item.type === 'assignment';
        const vehicle = item.type === 'vehicle';
        const responsibility = assignment || vehicle;
        const title = responsibility ? item.service : item.title;
        const meta = responsibility
          ? item.role + ': ' + item.value
          : [formatEventTimeLabel(item), item.category, item.location, item.detail].filter(Boolean).join(' · ');
        const typeClass = vehicle ? ' vehicle' : (assignment ? ' assignment' : '');
        const typeLabel = vehicle ? '차량운행' : (assignment ? '임사자' : '행사');
        return '<div class="year-search-result' + typeClass + '"><div class="date-tile"><strong>' + date.getDate() + '</strong><span>' + (date.getMonth() + 1) + '월 ' + weekday(date) + '</span></div><div><div class="year-search-result-title"><span class="year-search-type' + typeClass + '">' + typeLabel + '</span>' + escapeHtml(title) + '</div><div class="year-search-result-meta">' + escapeHtml(meta) + '</div></div><button class="button small secondary" type="button" onclick="goToCalendarSearchDate(\'' + item.date + '\')">해당 달 보기</button></div>';
      }).join('');
      target.innerHTML = summary + '<div class="year-search-list">' + rows + '</div>';
    }

    function goToCalendarSearchDate(date) {
      const month = String(date || '').slice(0, 7);
      if (!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month)) return;
      closeYearSearch();
      state.calendarMonthKey = month;
      setCalendarPickerMonth(month);
      loadMonthCalendar(true, month);
    }

    async function copyPreviewAgain() {
      const content = document.getElementById('copyPreviewText').textContent || '';
      const copied = await copyTextToClipboard(content);
      openCopyPreview(content, copied);
      showToast(copied ? '다시 복사했습니다.' : '브라우저에서 복사를 허용해 주세요.', !copied);
    }

    function printBulletin() {
      if (!state.monthCalendar) return showToast('먼저 월간 캘린더를 불러와 주세요.', true);
      buildMonthPrintSheet(state.monthCalendar);
      window.print();
    }

    function buildMonthPrintSheet(calendar) {
      const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
      const weeks = [];
      for (let i = 0; i < calendar.days.length; i += 7) weeks.push(calendar.days.slice(i, i + 7));
      const rows = weeks.map(function (week) {
        return '<tr>' + week.map(function (day) {
          const services = (day.services || []).map(function (service) {
            return '<div class="print-service"><strong>' + escapeHtml(service.name) + '</strong><br>' + service.items.map(function (item) {
              return escapeHtml(item.label + ':' + (item.value || '미정'));
            }).join(' · ') + '</div>';
          }).join('');
          const vehicles = (day.vehicles || []).map(function (service) {
            return '<div class="print-service"><strong>차량운행 · ' + escapeHtml(service.name.replace(/\s*차량운행$/, '')) + '</strong><br>' + service.items.map(function (item) {
              return escapeHtml(item.label + ':' + (item.value || '미정'));
            }).join(' · ') + '</div>';
          }).join('');
          const events = (day.events || []).slice(0, 3).map(function (event) {
            return '<div>' + escapeHtml(event.title) + '</div>';
          }).join('');
          const altarColor = day.altarColor ? '<div class="print-altar-color">제단색 ' + escapeHtml(day.altarColor) + '</div>' : '';
          return '<td' + (day.inMonth ? '' : ' style="color:#aaa;background:#f7f7f7"') + '><div class="print-day-number">' + day.day + '일(' + weekdays[day.weekday] + ')</div>' + altarColor + events + services + vehicles + '</td>';
        }).join('') + '</tr>';
      }).join('');
      document.getElementById('printSheet').innerHTML = '<h1>' + escapeHtml((state.data && state.data.settings.churchName) || '우리교회') + ' ' + escapeHtml(calendar.title) + ' 일정·예배 임사자</h1><div class="print-meta">화면에서 주황색은 수정한 일정, 보라색은 수정한 임사자를 뜻합니다.</div><table class="print-month-grid"><thead><tr>' + weekdays.map(function (day) { return '<th>' + day + '</th>'; }).join('') + '</tr></thead><tbody>' + rows + '</tbody></table>';
    }

    async function searchArchive() {
      setLoading(true, '이전 자료를 찾고 있습니다.');
      try {
        const result = await gas('searchArchive', {
          startDate: value('archiveStartDate'),
          endDate: value('archiveEndDate'),
          query: value('archiveQuery')
        });
        const target = document.getElementById('archiveResult');
        if (!result.events.length) {
          target.innerHTML = '<div class="empty">선택한 기간에 해당하는 자료가 없습니다.</div>';
        } else {
          target.innerHTML = '<div class="notice-box" style="margin-bottom:12px">' + escapeHtml(result.startDate) + ' ~ ' + escapeHtml(result.endDate) + ' · ' + result.count + '건</div>' +
            result.events.map(function (event) {
              const assignmentText = (event.assignments || []).map(function (item) {
                return escapeHtml(item.role + ' ' + item.name);
              }).join(' · ');
              return '<div class="event-row"><div class="date-tile"><strong>' + localDate(event.start).getDate() + '</strong><span>' + (localDate(event.start).getMonth() + 1) + '월 ' + weekday(localDate(event.start)) + '</span></div><div class="event-main"><div class="event-title">' + escapeHtml(event.title) + '</div><div class="event-meta">' + (assignmentText || escapeHtml(event.bulletinText || event.category || '등록 자료')) + '</div></div></div>';
            }).join('');
        }
        showToast(result.message);
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    async function submitShare(event) {
      event.preventDefault();
      setLoading(true, 'Google 캘린더를 공유하고 있습니다.');
      try {
        const result = await gas('shareCalendar', { email: value('shareEmail'), role: value('shareRole') });
        document.getElementById('shareEmail').value = '';
        await refreshData(result.message);
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    function renderShares(items) {
      const target = document.getElementById('shareList');
      if (!items.length) { target.innerHTML = '<div class="empty">아직 공유한 계정이 없습니다.</div>'; return; }
      target.innerHTML = items.map(function (item) {
        return '<div class="simple-row"><div><strong>' + escapeHtml(item.email) + '</strong><span>' + (item.role === 'writer' ? '일정 수정 가능' : '보기만 가능') + '</span></div><button class="button small danger" onclick="removeShare(\'' + escapeAttr(item.email) + '\')">공유 해제</button></div>';
      }).join('');
    }

    async function removeShare(email) {
      if (!confirm(email + ' 계정의 캘린더 공유를 해제할까요?')) return;
      setLoading(true, '공유를 해제하고 있습니다.');
      try { const result = await gas('removeCalendarShare', email); await refreshData(result.message); }
      catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    function toggleAnnualAnchorFields() {
      const type = value('annualAnchorType');
      document.getElementById('annualAnchorFixedMonth').classList.toggle('hidden', type !== 'fixed' && type !== 'nth_weekday');
      document.getElementById('annualAnchorFixedDay').classList.toggle('hidden', type !== 'fixed');
      document.getElementById('annualAnchorNthWeek').classList.toggle('hidden', type !== 'nth_weekday');
      document.getElementById('annualAnchorNthWeekday').classList.toggle('hidden', type !== 'nth_weekday');
      document.getElementById('annualAnchorEasterOffset').classList.toggle('hidden', type !== 'easter_offset');
      document.getElementById('annualAnchorManualDate').classList.toggle('hidden', type !== 'manual');
      document.getElementById('annualAnchorHolidayHelp').classList.toggle('hidden', type !== 'korean_holiday');
    }

    function resetAnnualReminderForm() {
      const form = document.getElementById('annualReminderForm');
      if (!form) return;
      form.reset();
      document.getElementById('annualReminderId').value = '';
      document.getElementById('annualAnchorType').value = 'fixed';
      document.getElementById('annualMonth').value = '12';
      document.getElementById('annualDay').value = '25';
      document.getElementById('annualWeek').value = '1';
      document.getElementById('annualWeekday').value = '0';
      document.getElementById('annualEasterOffsetDays').value = '-46';
      document.getElementById('annualLeadValue').value = '2';
      document.getElementById('annualLeadUnit').value = 'weeks';
      document.getElementById('annualReminderWeekday').value = '';
      document.getElementById('annualRepeatIntervalDays').value = '0';
      document.getElementById('annualReminderTime').value = '09:00';
      document.getElementById('annualReminderEnabled').checked = true;
      toggleAnnualAnchorFields();
    }

    function annualReminderAnchorLabel(rule) {
      const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
      if (rule.anchorType === 'fixed') return rule.month + '월 ' + rule.day + '일';
      if (rule.anchorType === 'nth_weekday') return rule.month + '월 ' + (Number(rule.week) === 5 ? '마지막' : rule.week + '째') + ' ' + dayNames[Number(rule.weekday) || 0] + '요일';
      if (rule.anchorType === 'easter_offset') return '부활절 ' + (Number(rule.easterOffsetDays) >= 0 ? '+' : '') + Number(rule.easterOffsetDays) + '일';
      if (rule.anchorType === 'korean_holiday') return '대한민국 공휴일 자동 조회';
      if (rule.anchorType === 'manual' && rule.manualAnchorDate) return '매년 ' + Number(rule.manualAnchorDate.slice(5, 7)) + '월 ' + Number(rule.manualAnchorDate.slice(8, 10)) + '일';
      return '기준 날짜 미정';
    }

    function renderAnnualReminders(items) {
      const target = document.getElementById('annualReminderList');
      if (!target) return;
      if (!items.length) {
        target.innerHTML = '<div class="empty">등록된 연간 알림이 없습니다.<br>왼쪽에서 새 규칙을 만들어 보세요.</div>';
        return;
      }
      const dayNames = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
      target.innerHTML = items.map(function (rule) {
        const lead = rule.leadValue + (rule.leadUnit === 'days' ? '일 전' : '주 전');
        const weekdayText = rule.reminderWeekday === '' ? '' : ' · ' + dayNames[Number(rule.reminderWeekday) || 0] + '에 맞춤';
        const repeatText = Number(rule.repeatIntervalDays) > 0 ? ' · 기준일까지 ' + rule.repeatIntervalDays + '일마다 반복' : ' · 1회 알림';
        const dateHtml = rule.resolutionError
          ? '<div class="annual-reminder-date error">날짜 확인 필요: ' + escapeHtml(rule.resolutionError) + '</div>'
          : (rule.nextReminderDate
            ? '<div class="annual-reminder-date">다음 알림 ' + escapeHtml(formatKoreanDate(rule.nextReminderDate)) + ' → ' + escapeHtml(rule.anchorName) + ' ' + escapeHtml(formatKoreanDate(rule.nextAnchorDate)) + '</div>'
            : '<div class="annual-reminder-date">앞으로 계산된 알림이 없습니다.</div>');
        return '<div class="annual-reminder-card' + (rule.enabled ? '' : ' disabled') + '">' +
          '<div class="annual-reminder-head"><div><div class="annual-reminder-title">' + escapeHtml(rule.title) + ' <span class="badge ' + (rule.enabled ? '' : 'navy') + '">' + (rule.enabled ? '사용 중' : '사용 안 함') + '</span></div>' +
          '<div class="annual-reminder-meta">기준: ' + escapeHtml(rule.anchorName) + ' · ' + escapeHtml(annualReminderAnchorLabel(rule)) + '<br>알림: ' + escapeHtml(lead + weekdayText + repeatText + ' · ' + (rule.reminderTime || '09:00')) + (rule.note ? '<br>메모: ' + escapeHtml(rule.note) : '') + '</div></div></div>' +
          dateHtml +
          '<div class="annual-reminder-actions"><button class="button small secondary" type="button" data-id="' + escapeAttr(rule.id) + '" onclick="editAnnualReminder(this.dataset.id)">수정</button><button class="button small danger" type="button" data-id="' + escapeAttr(rule.id) + '" onclick="removeAnnualReminder(this.dataset.id)">삭제</button></div></div>';
      }).join('');
    }

    function editAnnualReminder(id) {
      const rule = (state.data && state.data.annualReminders || []).find(function (item) { return item.id === id; });
      if (!rule) return showToast('연간 알림 규칙을 찾지 못했습니다.', true);
      document.getElementById('annualReminderId').value = rule.id || '';
      document.getElementById('annualReminderTitle').value = rule.title || '';
      document.getElementById('annualAnchorName').value = rule.anchorName || '';
      document.getElementById('annualAnchorType').value = rule.anchorType || 'fixed';
      document.getElementById('annualMonth').value = rule.month || 1;
      document.getElementById('annualDay').value = rule.day || 1;
      document.getElementById('annualWeek').value = rule.week || 1;
      document.getElementById('annualWeekday').value = String(rule.weekday == null ? 0 : rule.weekday);
      document.getElementById('annualEasterOffsetDays').value = Number(rule.easterOffsetDays) || 0;
      document.getElementById('annualManualAnchorDate').value = rule.manualAnchorDate || '';
      document.getElementById('annualLeadValue').value = Number(rule.leadValue) || 0;
      document.getElementById('annualLeadUnit').value = rule.leadUnit || 'weeks';
      document.getElementById('annualReminderWeekday').value = rule.reminderWeekday === '' ? '' : String(rule.reminderWeekday);
      document.getElementById('annualRepeatIntervalDays').value = Number(rule.repeatIntervalDays) || 0;
      document.getElementById('annualReminderTime').value = rule.reminderTime || '09:00';
      document.getElementById('annualReminderEnabled').checked = !!rule.enabled;
      document.getElementById('annualReminderNote').value = rule.note || '';
      toggleAnnualAnchorFields();
      document.getElementById('annualReminderForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    async function submitAnnualReminder(event) {
      event.preventDefault();
      const payload = {
        id: value('annualReminderId'),
        title: value('annualReminderTitle'),
        anchorName: value('annualAnchorName'),
        anchorType: value('annualAnchorType'),
        month: Number(value('annualMonth')),
        day: Number(value('annualDay')),
        week: Number(value('annualWeek')),
        weekday: Number(value('annualWeekday')),
        easterOffsetDays: Number(value('annualEasterOffsetDays')),
        manualAnchorDate: value('annualManualAnchorDate'),
        leadValue: Number(value('annualLeadValue')),
        leadUnit: value('annualLeadUnit'),
        reminderWeekday: value('annualReminderWeekday'),
        repeatIntervalDays: Number(value('annualRepeatIntervalDays')),
        reminderTime: value('annualReminderTime'),
        enabled: document.getElementById('annualReminderEnabled').checked,
        note: value('annualReminderNote')
      };
      setLoading(true, '연간 알림 규칙과 일정을 저장하고 있습니다.');
      try {
        const result = await gas('saveAnnualReminder', payload);
        cahClearMonthCache();
        state.monthCalendar = null;
        resetAnnualReminderForm();
        await refreshData(result.message);
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    async function removeAnnualReminder(id) {
      const rule = (state.data && state.data.annualReminders || []).find(function (item) { return item.id === id; });
      if (!confirm('“' + (rule ? rule.title + ' · ' + rule.anchorName : '선택한 규칙') + '” 연간 알림과 자동 생성 일정을 삭제할까요?')) return;
      setLoading(true, '연간 알림을 삭제하고 있습니다.');
      try {
        const result = await gas('deleteAnnualReminder', id);
        cahClearMonthCache();
        state.monthCalendar = null;
        resetAnnualReminderForm();
        await refreshData(result.message);
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    async function recalculateAnnualReminders() {
      if (!confirm('사용 중인 모든 연간 알림 일정을 다시 계산할까요?\n직접 수정한 자동 알림 일정도 규칙 기준으로 다시 만들어집니다.')) return;
      setLoading(true, '연간 알림 일정을 다시 계산하고 있습니다.');
      try {
        const result = await gas('syncAnnualReminders');
        cahClearMonthCache();
        state.monthCalendar = null;
        await refreshData(result.message);
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    async function submitSettings(event) {
      event.preventDefault();
      setLoading(true, '기본 설정을 저장하고 있습니다.');
      try {
        const result = await gas('saveSettings', { churchName: value('settingsChurchName'), seniorPastorName: value('settingsSeniorPastorName'), calendarName: value('settingsCalendarName'), defaultLeadWeeks: Number(value('settingsLeadWeeks')) });
        await refreshData(result.message);
        resetEventForm();
      } catch (error) { showToast(error.message, true); }
      finally { setLoading(false); }
    }

    /* 2026 자료 일괄 가져오기는 이 판에서 화면에서 뺐습니다.
     * 이미 저장된 자료는 그대로 남아 있고, 새 자료는 [자료 가져오기]로 넣습니다. */

    async function downloadAppBackup() {
      setLoading(true, '현재 일정과 수정 이력을 백업하고 있습니다.');
      try {
        const result = await gas('exportAppBackup');
        const blob = new Blob([result.content], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = result.fileName || '교회_일정_행정_도우미_백업.json';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        showToast(result.message + ' 일정 ' + result.counts.events + '건 · 이력 ' + result.counts.histories + '건 · 연간 알림 ' + (result.counts.annualReminders || 0) + '건');
      } catch (error) {
        showToast(error.message, true);
      } finally {
        setLoading(false);
      }
    }

    async function restoreAppBackupFile() {
      const input = document.getElementById('backupFile');
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        const content = await readTextFile(file);
        const backup = JSON.parse(content);
        const data = backup && backup.data ? backup.data : {};
        const eventCount = Array.isArray(data.events) ? data.events.length : 0;
        const historyCount = Array.isArray(data.histories) ? data.histories.length : 0;
        const reminderCount = Array.isArray(data.annualReminders) ? data.annualReminders.length : 0;
        if (!confirm('백업 자료를 불러올까요?\n\n일정 ' + eventCount + '건 · 수정 이력 ' + historyCount + '건 · 연간 알림 ' + reminderCount + '건\n같은 ID의 자료는 백업 내용으로 갱신되며, 백업에 없는 현재 자료는 삭제되지 않습니다.')) return;
        setLoading(true, '백업 자료를 확인하고 변경된 내용만 반영하고 있습니다.');
        const result = await gas('restoreAppBackup', backup);
        cahClearMonthCache();
        state.monthCalendar = null;
        state.bulletin = null;
        await refreshData();
        if (state.calendarMonthKey || value('calendarMonth')) await loadMonthCalendar(false, state.calendarMonthKey || value('calendarMonth'));
        showToast(result.message);
      } catch (error) {
        showToast(error.message || '백업 파일을 읽지 못했습니다.', true);
      } finally {
        input.value = '';
        setLoading(false);
      }
    }

    function setLoading(show, message) {
      document.getElementById('loading').classList.toggle('hidden', !show);
      if (message) text('loadingText', message);
    }

    let toastTimer;
    function showToast(message, error) {
      const toast = document.getElementById('toast');
      toast.textContent = message;
      toast.classList.toggle('error', !!error);
      toast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { toast.classList.remove('show'); }, error ? 5500 : 3200);
    }

    function readFile(file) { return new Promise(function (resolve, reject) { const reader = new FileReader(); reader.onload = function () { resolve(reader.result); }; reader.onerror = reject; reader.readAsDataURL(file); }); }
    function readTextFile(file) { return new Promise(function (resolve, reject) { const reader = new FileReader(); reader.onload = function () { resolve(String(reader.result || '')); }; reader.onerror = reject; reader.readAsText(file, 'UTF-8'); }); }
    function value(id) { return document.getElementById(id).value; }
    function text(id, content) { document.getElementById(id).textContent = content == null ? '' : content; }
    function localDate(value) { return new Date(String(value).slice(0,10) + 'T00:00:00'); }
    function weekday(date) { return ['일','월','화','수','목','금','토'][date.getDay()]; }
    function formatKoreanDate(value) { const d = localDate(value); return (d.getMonth()+1) + '월 ' + d.getDate() + '일(' + weekday(d) + ')'; }
    function formatMonthDayWeekday(value) { return formatKoreanDate(value); }
    function timeMatch(value) { return String(value == null ? '' : value).trim().match(/(?:^|[T\s]+)(\d{1,2}):(\d{2})/); }
    function formatTime(value) {
      const match = timeMatch(value);
      if (!match) return '';
      const h = Number(match[1]);
      if (h > 23) return '';
      return (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + ':' + match[2];
    }
    /** <input type="time"> 값(HH:MM)으로 바꿉니다. "2026-12-21 9:00" 같은 시트 표시값도 처리합니다. */
    function timeInputValue(value) {
      const match = timeMatch(value);
      if (!match) return '';
      const h = Number(match[1]);
      const m = Number(match[2]);
      if (h > 23 || m > 59) return '';
      return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    }
    function normalizedEventTimeFlags(event) {
      const hasStart = event && event.startTimeEnabled !== undefined && event.startTimeEnabled !== '';
      const hasEnd = event && event.endTimeEnabled !== undefined && event.endTimeEnabled !== '';
      return { start: hasStart ? !!event.startTimeEnabled : !(event && event.allDay), end: hasEnd ? !!event.endTimeEnabled : !(event && event.allDay) };
    }
    function formatEventTimeLabel(event) {
      const flags = normalizedEventTimeFlags(event);
      const parts = [];
      const startTime = formatTime(event.start);
      const endTime = formatTime(event.end);
      if (flags.start && startTime) parts.push('시작 ' + startTime);
      if (flags.end && endTime) parts.push('종료 ' + endTime);
      return parts.join(' · ') || '종일';
    }
    function dateToInput(date) { const y = date.getFullYear(); const m = String(date.getMonth()+1).padStart(2,'0'); const d = String(date.getDate()).padStart(2,'0'); return y + '-' + m + '-' + d; }
    function addOneHour(time) { const parts = time.split(':'); return String((Number(parts[0]) + 1) % 24).padStart(2,'0') + ':' + parts[1]; }
    function formatBytes(bytes) { return bytes < 1024*1024 ? Math.round(bytes/1024) + 'KB' : (bytes/(1024*1024)).toFixed(1) + 'MB'; }
    function selected(actual, expected) { return Number(actual) === expected ? 'selected' : ''; }
    function option(actual, expected) { return actual === expected ? 'selected' : ''; }
    function escapeHtml(value) { return String(value == null ? '' : value).replace(/[&<>'"]/g, function (char) { return ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'})[char]; }); }
    function escapeAttr(value) { return escapeHtml(value).replace(/`/g, '&#96;'); }
