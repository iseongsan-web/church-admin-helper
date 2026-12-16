/* 교회 행정 도우미 — 화면 앱 (GitHub Pages 정적 호스팅용)
 * · 공개 저장소에 시트 ID·캘린더 ID·폴더 ID·토큰·교인 실명 같은 값을 하드코딩하지 않습니다.
 * · 연결 정보(웹앱 URL·관리자 토큰)는 이 브라우저의 localStorage(또는 sessionStorage)에만 저장합니다.
 * · 저장된 캐시로 재방문 시 즉시 화면을 그리고, 백그라운드에서 최신 데이터를 동기화합니다.
 */
(function () {
  'use strict';

  var APP_VERSION = '1.0.0';
  var REPO_URL = 'https://github.com/iseongsan-web/church-admin-helper';
  var LS_URL = 'cah.apiUrl';
  var LS_TOKEN = 'cah.token';
  var LS_CACHE = 'cah.cache.v1';
  var SS_TOKEN = 'cah.sessionToken';

  var CATS = ['예배', '회의', '교육', '봉사', '교회행사', '연간알림', '기타'];
  var ROLE_KEYS = ['설교자', '기도', '찬양', '봉헌', '안내', '특송', '기타'];
  var WDAY = ['일', '월', '화', '수', '목', '금', '토'];
  var WDAY_FULL = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

  var TABS = [
    { id: 'dashboard', icon: '🏠', label: '대시보드' },
    { id: 'events', icon: '📅', label: '일정 관리' },
    { id: 'worship', icon: '✝️', label: '월간 예배' },
    { id: 'bulletin', icon: '📖', label: '주보 담당자' },
    { id: 'reminders', icon: '🔔', label: '연간 반복 알림' },
    { id: 'files', icon: '📂', label: '파일·폴더' },
    { id: 'settings', icon: '⚙️', label: '설정' }
  ];

  var state = {
    config: { apiUrl: '', token: '' },
    data: null,
    syncedAt: 0,
    tab: 'dashboard',
    ui: {
      ev: { q: '', cat: '', period: 'all', trash: false },
      cal: { y: new Date().getFullYear(), m: new Date().getMonth(), showAll: true },
      remYear: new Date().getFullYear()
    }
  };

  /* ============================================================
   * 0. 작은 도구들
   * ============================================================ */
  function byId(id) { return document.getElementById(id); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function toKey(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function parseDT(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(v || ''));
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), m[4] ? Number(m[4]) : 0, m[5] ? Number(m[5]) : 0);
  }
  function keyOf(v) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? m[0] : ''; }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function today() { return startOfDay(new Date()); }
  function sundayOf(d) { var x = startOfDay(d); x.setDate(x.getDate() - x.getDay()); return x; }
  function fmtMD(d) { return (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; }
  function fmtMDW(d) { return (d.getMonth() + 1) + '.' + d.getDate() + '(' + WDAY[d.getDay()] + ')'; }
  function fmtHM(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function fmtKeyLong(k) {
    var d = parseDT(k); if (!d) return String(k || '');
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + WDAY[d.getDay()] + ')';
  }
  function fmtKeyShort(k) { var d = parseDT(k); return d ? (d.getMonth() + 1) + '.' + d.getDate() : String(k || ''); }
  function fmtStamp(iso) {
    if (!iso) return '';
    var s = String(iso).replace('T', ' ');
    return s.slice(0, 16);
  }
  function catClass(c) { return CATS.indexOf(c) >= 0 ? c : '기타'; }
  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  /* ============================================================
   * 1. 일정 도우미
   * ============================================================ */
  function evStart(ev) { return parseDT(ev && ev.start); }
  function evEnd(ev) {
    var s = parseDT(ev && ev.start); var e = parseDT(ev && (ev.end || ev.start));
    if (!s) return null; if (!e) e = s; if (e < s) e = s; return e;
  }
  function evDayRange(ev) {
    var s = evStart(ev); if (!s) return null; var e = evEnd(ev);
    return { s: startOfDay(s), e: startOfDay(e) };
  }
  function evOverlaps(ev, rangeStart, rangeEndExcl) {
    var r = evDayRange(ev); if (!r) return false;
    return r.e >= startOfDay(rangeStart) && r.s < startOfDay(rangeEndExcl);
  }
  function activeEvents() {
    return ((state.data && state.data.events) || []).filter(function (e) { return e.status !== '삭제'; });
  }
  function deletedEvents() {
    return ((state.data && state.data.events) || []).filter(function (e) { return e.status === '삭제'; });
  }
  function sortByStart(list) {
    return list.slice().sort(function (a, b) {
      if (a.start === b.start) {
        if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
        return a.title < b.title ? -1 : (a.title > b.title ? 1 : 0);
      }
      return a.start < b.start ? -1 : 1;
    });
  }
  function fmtTimeRange(ev) {
    if (ev.allDay) {
      var s = keyOf(ev.start), e = keyOf(ev.end || ev.start);
      return s === e ? '종일' : '종일 · ' + fmtKeyShort(s) + ' ~ ' + fmtKeyShort(e);
    }
    var sdt = parseDT(ev.start), edt = parseDT(ev.end || ev.start);
    if (!sdt) return '';
    var out = fmtHM(sdt);
    if (edt && edt > sdt) out += ' ~ ' + (toKey(edt) === toKey(sdt) ? fmtHM(edt) : fmtMDW(edt) + ' ' + fmtHM(edt));
    return out;
  }
  function rolesSummary(ev) {
    var r = (ev && ev.roles) || {};
    return Object.keys(r).filter(function (k) { return r[k]; }).map(function (k) { return k + ' ' + r[k]; }).join(' · ');
  }
  function findEvent(id) {
    return ((state.data && state.data.events) || []).filter(function (e) { return e.id === id; })[0] || null;
  }
  function findReminder(id) {
    return ((state.data && state.data.reminders) || []).filter(function (r) { return r.id === id; })[0] || null;
  }

  /* ============================================================
   * 2. 서버 통신
   * ============================================================ */
  function postApi(url, bodyObj, timeoutMs) {
    timeoutMs = timeoutMs || 40000;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs) : null;
    var opts = {
      method: 'POST', redirect: 'follow', cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(bodyObj)
    };
    if (ctrl) opts.signal = ctrl.signal;
    return fetch(url, opts).then(function (res) {
      if (timer) clearTimeout(timer);
      if (!res.ok) throw new Error('서버 응답 오류 (' + res.status + ')');
      return res.text();
    }, function (err) {
      if (timer) clearTimeout(timer);
      if (err && err.name === 'AbortError') throw new Error('서버 응답이 늦어 시간이 초과되었습니다. 잠시 후 다시 시도하세요.');
      throw new Error('서버에 연결하지 못했습니다. 인터넷 연결과 웹앱 URL을 확인하세요.');
    }).then(function (txt) {
      var j;
      try { j = JSON.parse(txt); } catch (e) {
        throw new Error('서버 응답을 해석하지 못했습니다. 웹앱을 "모든 사용자" 액세스로 배포했는지 확인하세요.');
      }
      if (!j.ok) {
        var err2 = new Error(j.error || '요청에 실패했습니다.');
        err2.code = j.code || '';
        throw err2;
      }
      return j.data;
    });
  }
  function api(action, payload, timeoutMs) {
    var body = { action: action, token: state.config.token };
    if (payload) Object.keys(payload).forEach(function (k) { body[k] = payload[k]; });
    return postApi(state.config.apiUrl, body, timeoutMs);
  }

  /* ============================================================
   * 3. 설정/캐시/동기화
   * ============================================================ */
  function loadConfig() {
    try {
      state.config.apiUrl = localStorage.getItem(LS_URL) || '';
      state.config.token = localStorage.getItem(LS_TOKEN) || sessionStorage.getItem(SS_TOKEN) || '';
    } catch (e) { /* ignore */ }
  }
  function persistConfig(keep) {
    try {
      localStorage.setItem(LS_URL, state.config.apiUrl);
      if (keep) { localStorage.setItem(LS_TOKEN, state.config.token); sessionStorage.removeItem(SS_TOKEN); }
      else { sessionStorage.setItem(SS_TOKEN, state.config.token); localStorage.removeItem(LS_TOKEN); }
    } catch (e) { /* ignore */ }
  }
  function loadCache() {
    try {
      var raw = localStorage.getItem(LS_CACHE); if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !o.data) return null;
      if (o.url && state.config.apiUrl && o.url !== state.config.apiUrl) return null;
      return o;
    } catch (e) { return null; }
  }
  function saveCache() {
    try {
      if (!state.data) return;
      localStorage.setItem(LS_CACHE, JSON.stringify({ url: state.config.apiUrl, at: Date.now(), data: state.data }));
    } catch (e) { /* 저장 공간 부족 등은 조용히 넘어감 */ }
  }
  function applyData(data) {
    state.data = {
      events: data.events || [], managers: data.managers || [], roster: data.roster || [],
      reminders: data.reminders || [], shares: data.shares || [], settings: data.settings || {},
      history: data.history || [], inboxLog: data.inboxLog || [], meta: data.meta || {}
    };
  }
  function setStatus(kind, text) {
    var el = byId('syncStatus'); if (!el) return;
    el.className = 'sync-status ' + kind; el.textContent = text;
  }
  function sync(silent) {
    if (!state.config.apiUrl || !state.config.token) return Promise.resolve();
    setStatus('syncing', '동기화 중…');
    return api('bootstrap').then(function (data) {
      applyData(data);
      saveCache();
      state.syncedAt = Date.now();
      var t = new Date();
      setStatus('ok', '동기화됨 ' + pad2(t.getHours()) + ':' + pad2(t.getMinutes()));
      render();
    }).catch(function (err) {
      if (err.code === 'AUTH' || err.code === 'AUTH_LIMIT') { handleAuthLost(err.message); return; }
      setStatus('err', state.data ? '오프라인 · 저장된 데이터' : '연결 실패');
      if (!silent) toast(err.message, 'err');
      if (!state.data) render();
    });
  }
  function handleAuthLost(message) {
    try { localStorage.removeItem(LS_TOKEN); sessionStorage.removeItem(SS_TOKEN); } catch (e) {}
    state.config.token = '';
    state.data = null;
    showLock(message || '관리자 토큰이 만료되었거나 올바르지 않습니다. 다시 입력하세요.');
  }

  /* ============================================================
   * 4. 잠금 화면
   * ============================================================ */
  function showLock(message) {
    byId('app').classList.add('hidden');
    byId('lock').classList.remove('hidden');
    byId('lockUrl').value = state.config.apiUrl || '';
    byId('lockToken').value = '';
    var errEl = byId('lockError');
    if (message) { errEl.textContent = message; errEl.classList.remove('hidden'); }
    else errEl.classList.add('hidden');
    var btn = byId('lockBtn');
    btn.disabled = false;
    btn.textContent = state.config.apiUrl ? '잠금 해제' : '연결하기';
    byId('lockDesc').textContent = state.config.apiUrl
      ? '관리자 토큰을 입력하면 잠금이 풀립니다.'
      : 'Apps Script 웹앱 URL과 관리자 토큰을 입력해 연결하세요.';
    setTimeout(function () { var f = state.config.apiUrl ? byId('lockToken') : byId('lockUrl'); try { f.focus(); } catch (e) {} }, 60);
  }
  function showLockError(msg) {
    var el = byId('lockError'); el.textContent = msg; el.classList.remove('hidden');
  }
  function showApp() {
    byId('lock').classList.add('hidden');
    byId('app').classList.remove('hidden');
    renderTabbar();
  }
  function onLockSubmit(e) {
    e.preventDefault();
    var url = byId('lockUrl').value.trim();
    var token = byId('lockToken').value.trim();
    var keep = byId('lockKeep').checked;
    byId('lockError').classList.add('hidden');
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)) {
      showLockError('Apps Script 웹앱 URL(https://script.google.com/macros/s/…/exec)을 입력하세요.');
      return;
    }
    if (!token) { showLockError('관리자 토큰을 입력하세요.'); return; }
    var btn = byId('lockBtn');
    btn.disabled = true; btn.textContent = '연결 중…';
    postApi(url, { action: 'ping' }, 20000).then(function (info) {
      if (info && info.setupDone === false) {
        var e1 = new Error('서버 초기 설정이 필요합니다. Apps Script 편집기에서 firstSetup()을 먼저 실행하세요.');
        e1.code = 'SETUP_REQUIRED'; throw e1;
      }
      return postApi(url, { action: 'bootstrap', token: token }, 40000);
    }).then(function (data) {
      state.config.apiUrl = url; state.config.token = token;
      persistConfig(keep);
      applyData(data); saveCache();
      state.syncedAt = Date.now();
      var t = new Date();
      setStatus('ok', '동기화됨 ' + pad2(t.getHours()) + ':' + pad2(t.getMinutes()));
      showApp(); render();
      toast('연결되었습니다.', 'ok');
    }).catch(function (err) {
      btn.disabled = false;
      btn.textContent = state.config.apiUrl ? '잠금 해제' : '연결하기';
      showLockError(err.message || '연결하지 못했습니다.');
    });
  }
  function doLock() {
    try { localStorage.removeItem(LS_TOKEN); sessionStorage.removeItem(SS_TOKEN); } catch (e) {}
    state.config.token = '';
    state.data = null;
    showLock('');
  }

  /* ============================================================
   * 5. 토스트 / 모달
   * ============================================================ */
  var toastTimer = null;
  function toast(msg, kind) {
    var el = byId('toast');
    el.textContent = msg;
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add('hidden'); }, kind === 'err' ? 4200 : 2600);
  }
  function openModal(html, wide) {
    var m = byId('modal');
    m.innerHTML = '<div class="modal-box' + (wide ? ' wide' : '') + '">' + html + '</div>';
    m.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeModal() {
    var m = byId('modal');
    m.classList.add('hidden'); m.innerHTML = '';
    document.body.style.overflow = '';
  }
  function modalHead(title) {
    return '<div class="modal-head"><h2>' + esc(title) + '</h2><button type="button" class="modal-close" data-act="close-modal" aria-label="닫기">×</button></div>';
  }

  /* ============================================================
   * 6. 렌더링 진입점
   * ============================================================ */
  function renderTabbar() {
    var el = byId('tabbar'); if (!el) return;
    el.innerHTML = TABS.map(function (t) {
      return '<button class="tab' + (t.id === state.tab ? ' active' : '') + '" data-act="go-tab" data-tab="' + t.id + '" type="button">' + t.icon + ' ' + esc(t.label) + '</button>';
    }).join('');
  }
  function render() {
    var view = byId('view'); if (!view) return;
    if (!state.data) {
      view.innerHTML = '<div class="card"><div class="card-body"><div class="ev-empty">데이터를 불러오는 중입니다…<br><span class="small-text">잠시만 기다려 주세요. 문제가 계속되면 상단의 ⟳ 동기화를 눌러 보세요.</span></div></div></div>';
      return;
    }
    var html = '';
    switch (state.tab) {
      case 'dashboard': html = tplDashboard(); break;
      case 'events': html = tplEvents(); break;
      case 'worship': html = tplWorship(); break;
      case 'bulletin': html = tplBulletin(); break;
      case 'reminders': html = tplReminders(); break;
      case 'files': html = tplFiles(); break;
      case 'settings': html = tplSettings(); break;
      default: html = tplDashboard();
    }
    view.innerHTML = html;
    afterRender();
  }
  function afterRender() {
    if (state.tab === 'events') {
      var qEl = byId('evQ');
      if (qEl) qEl.addEventListener('input', function () {
        state.ui.ev.q = this.value;
        var wrap = byId('evListWrap'); if (wrap) wrap.innerHTML = tplEventList();
      });
      var catEl = byId('evCat'); if (catEl) catEl.addEventListener('change', function () { state.ui.ev.cat = this.value; render(); });
      var perEl = byId('evPeriod'); if (perEl) perEl.addEventListener('change', function () { state.ui.ev.period = this.value; render(); });
    }
    if (state.tab === 'worship') {
      var sw = byId('calShowAll');
      if (sw) sw.addEventListener('change', function () { state.ui.cal.showAll = this.checked; render(); });
    }
  }

  /* ============================================================
   * 7. 대시보드
   * ============================================================ */
  function evItemHtml(ev, opts) {
    opts = opts || {};
    var s = evStart(ev);
    var dateHtml = '';
    if (opts.showDate && s) {
      dateHtml = '<div class="ev-date"><b>' + s.getDate() + '</b><span>' + (s.getMonth() + 1) + '월 ' + WDAY[s.getDay()] + '</span></div>';
    }
    var roles = rolesSummary(ev);
    var acts = '';
    if (opts.actions !== false) {
      acts = '<div class="ev-actions">' + (opts.trash
        ? '<button type="button" class="btn small" data-act="restore-event" data-id="' + esc(ev.id) + '">복원</button>'
        : '<button type="button" class="btn small" data-act="edit-event" data-id="' + esc(ev.id) + '">수정</button><button type="button" class="btn small danger" data-act="delete-event" data-id="' + esc(ev.id) + '">삭제</button>') + '</div>';
    }
    return '<div class="ev-item' + (opts.clickable ? ' clickable' : '') + '"' + (opts.clickable ? ' data-act="edit-event" data-id="' + esc(ev.id) + '"' : '') + '>' +
      dateHtml +
      '<div class="ev-main">' +
      '<div class="ev-title">' + esc(ev.title) + ' <span class="chip cat-' + esc(catClass(ev.category)) + '">' + esc(ev.category || '기타') + '</span>' +
      (ev.bulletinInclude ? ' <span class="badge ok">주보</span>' : '') +
      (!ev.calendarEventId ? ' <span class="badge muted">캘린더 미연동</span>' : '') + '</div>' +
      '<div class="ev-meta">' + esc(fmtTimeRange(ev)) + (ev.location ? ' · ' + esc(ev.location) : '') + '</div>' +
      (ev.description ? '<div class="ev-desc">' + esc(ev.description) + '</div>' : '') +
      (roles ? '<div class="ev-roles">' + esc(roles) + '</div>' : '') +
      '</div>' + acts + '</div>';
  }

  function suggestRoster(sundayKey) {
    var roster = ((state.data && state.data.roster) || []).filter(function (r) { return r.active !== false && r.active !== 'N' && r.primary; }).sort(function (a, b) { return a.seq - b.seq; });
    if (!roster.length) return null;
    var target = parseDT(sundayKey); if (!target) return null;
    var anchors = roster.map(function (r) { return r.startSunday; }).filter(function (k) { return !!parseDT(k); });
    if (!anchors.length) return null;
    anchors.sort();
    var anchor = parseDT(anchors[0]);
    var weeks = Math.round((startOfDay(target) - startOfDay(anchor)) / (7 * 86400000));
    if (weeks < 0) return null;
    var idx = ((weeks % roster.length) + roster.length) % roster.length;
    return roster[idx];
  }
  function managerInfo(sundayKey) {
    var saved = ((state.data && state.data.managers) || []).filter(function (m) { return m.sunday === sundayKey; })[0];
    if (saved && (saved.primary || saved.assistant)) return { saved: true, primary: saved.primary, assistant: saved.assistant, memo: saved.memo };
    var sug = suggestRoster(sundayKey);
    if (sug) return { saved: false, primary: sug.primary, assistant: sug.assistant || '', memo: sug.memo || '' };
    return null;
  }
  function managerCardBody(sundayKey, label) {
    var mi = managerInfo(sundayKey);
    if (!mi) {
      return '<div class="ev-empty">' + esc(label) + ' 담당자가 아직 지정되지 않았습니다.<br><span class="small-text">주보 담당자 탭에서 순번 명단을 먼저 등록해 주세요.</span></div>';
    }
    return '<div class="mgr-box">' +
      '<div class="ev-title" style="font-size:18px">' + esc(mi.primary || '-') +
      (mi.saved ? ' <span class="badge ok">저장됨</span>' : ' <span class="badge warn">순번 자동 추천</span>') + '</div>' +
      (mi.assistant ? '<div class="ev-meta">보조: ' + esc(mi.assistant) + '</div>' : '') +
      (mi.memo ? '<div class="ev-desc">' + esc(mi.memo) + '</div>' : '') +
      '<div style="margin-top:8px"><button type="button" class="btn small" data-act="go-tab" data-tab="bulletin">주보 담당자 관리 →</button></div>' +
      '</div>';
  }

  function tplDashboard() {
    var d = state.data;
    var now = today();
    var wk = sundayOf(now);
    var wkEnd = addDays(wk, 7);
    var nwStart = addDays(wk, 7), nwEnd = addDays(wk, 14);
    var act = activeEvents();
    var thisWeek = sortByStart(act.filter(function (ev) { return evOverlaps(ev, wk, wkEnd); }));
    var nextWeek = sortByStart(act.filter(function (ev) { return evOverlaps(ev, nwStart, nwEnd); }));
    var worshipWeek = thisWeek.filter(function (ev) { return ev.category === '예배'; });
    var upcoming = sortByStart(act.filter(function (ev) {
      var r = evDayRange(ev); return r && r.e >= now && r.s < addDays(now, 30);
    }));
    var thisSunKey = toKey(wk), nextSunKey = toKey(nwStart);
    var mi = managerInfo(thisSunKey);
    var nmi = managerInfo(nextSunKey);

    var stats =
      '<div class="stat-row">' +
      '<div class="stat"><div class="label">이번 주 일정</div><div class="value">' + thisWeek.length + '<small>건</small></div></div>' +
      '<div class="stat"><div class="label">다음 주 일정</div><div class="value">' + nextWeek.length + '<small>건</small></div></div>' +
      '<div class="stat"><div class="label">이번 주 예배</div><div class="value">' + worshipWeek.length + '<small>건</small></div></div>' +
      '<div class="stat"><div class="label">이번 주 주보 담당</div><div class="value" style="font-size:17px">' + esc(mi ? mi.primary : '-') + '</div></div>' +
      '</div>';

    var thisWeekHtml = thisWeek.length
      ? '<div class="ev-list">' + thisWeek.map(function (ev) { return evItemHtml(ev, { showDate: true, clickable: true, actions: false }); }).join('') + '</div>'
      : '<div class="ev-empty">이번 주에 등록된 일정이 없습니다.</div>';
    var nextWeekHtml = nextWeek.length
      ? '<div class="ev-list">' + nextWeek.map(function (ev) { return evItemHtml(ev, { showDate: true, clickable: true, actions: false }); }).join('') + '</div>'
      : '<div class="ev-empty">다음 주에 등록된 일정이 없습니다.</div>';

    var upcomingHtml = '';
    if (upcoming.length) {
      upcomingHtml = '<div class="ev-list">' + upcoming.slice(0, 9).map(function (ev) {
        var s = evStart(ev);
        return '<div class="ev-item clickable" data-act="edit-event" data-id="' + esc(ev.id) + '" style="padding:9px 14px">' +
          '<div class="ev-date"><b>' + (s ? s.getDate() : '?') + '</b><span>' + (s ? ((s.getMonth() + 1) + '월 ' + WDAY[s.getDay()]) : '') + '</span></div>' +
          '<div class="ev-main"><div class="ev-title">' + esc(ev.title) + ' <span class="chip cat-' + esc(catClass(ev.category)) + '">' + esc(ev.category || '기타') + '</span></div>' +
          '<div class="ev-meta">' + esc(fmtTimeRange(ev)) + (ev.location ? ' · ' + esc(ev.location) : '') + '</div></div></div>';
      }).join('') + '</div>';
    } else {
      upcomingHtml = '<div class="ev-empty">앞으로 30일 안에 예정된 일정이 없습니다.</div>';
    }

    return '<div class="view-head"><div><h1 class="view-title">대시보드</h1>' +
      '<p class="view-sub">' + fmtKeyLong(toKey(now)) + ' · 이번 주 ' + fmtMD(wk) + ' ~ ' + fmtMD(addDays(wk, 6)) + '</p></div>' +
      '<button type="button" class="btn primary" data-act="new-event">＋ 일정 등록</button></div>' +
      stats +
      '<div class="grid-2">' +
        '<div>' +
          '<div class="card"><div class="card-head"><h3 class="card-title">📅 이번 주 <span class="sub">' + fmtMD(wk) + ' ~ ' + fmtMD(addDays(wk, 6)) + '</span></h3></div>' + thisWeekHtml + '</div>' +
          '<div class="card"><div class="card-head"><h3 class="card-title">🗓 다음 주 <span class="sub">' + fmtMD(nwStart) + ' ~ ' + fmtMD(addDays(nwStart, 6)) + '</span></h3></div>' + nextWeekHtml + '</div>' +
        '</div>' +
        '<div>' +
          '<div class="card"><div class="card-head"><h3 class="card-title">📖 이번 주 주보 담당자 <span class="sub">' + fmtKeyShort(thisSunKey) + ' 주일</span></h3></div>' +
            '<div class="card-body">' + managerCardBody(thisSunKey, fmtMD(wk) + ' 주일') +
            '<div class="ev-meta" style="margin-top:10px;border-top:1px solid var(--line);padding-top:8px">다음 주(' + fmtKeyShort(nextSunKey) + '): ' +
            (nmi ? esc(nmi.primary || '-') + (nmi.assistant ? ' / 보조 ' + esc(nmi.assistant) : '') : '미지정') + '</div></div></div>' +
          '<div class="card"><div class="card-head"><h3 class="card-title">⏳ 다가오는 일정 <span class="sub">30일 이내</span></h3></div>' + upcomingHtml + '</div>' +
        '</div>' +
      '</div>';
  }

  /* ============================================================
   * 8. 일정 관리
   * ============================================================ */
  function eventListHtml() {
    var ui = state.ui.ev;
    var list = ui.trash ? deletedEvents() : activeEvents();
    var q = (ui.q || '').trim().toLowerCase();
    if (q) {
      list = list.filter(function (ev) {
        var hay = [ev.title, ev.location, ev.description, ev.bulletinText, ev.category, rolesSummary(ev)].join(' ').toLowerCase();
        return hay.indexOf(q) >= 0;
      });
    }
    if (ui.cat) list = list.filter(function (ev) { return ev.category === ui.cat; });
    if (!ui.trash && ui.period !== 'all') {
      var t = today();
      if (ui.period === 'upcoming') list = list.filter(function (ev) { var r = evDayRange(ev); return r && r.e >= t; });
      if (ui.period === 'past') list = list.filter(function (ev) { var r = evDayRange(ev); return r && r.e < t; });
      if (ui.period === 'month') {
        var ms = new Date(t.getFullYear(), t.getMonth(), 1), me = new Date(t.getFullYear(), t.getMonth() + 1, 1);
        list = list.filter(function (ev) { return evOverlaps(ev, ms, me); });
      }
    }
    if (ui.trash) {
      list = list.slice().sort(function (a, b) { return String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')); });
    } else {
      list = sortByStart(list);
      if (ui.period === 'past') list.reverse();
    }
    if (!list.length) {
      return '<div class="card"><div class="ev-empty">' + (ui.trash ? '휴지통이 비어 있습니다.' : '조건에 맞는 일정이 없습니다.') + '</div></div>';
    }
    // 월별 묶음
    var groups = [], map = {};
    if (ui.trash) {
      groups.push({ title: '삭제된 일정 ' + list.length + '건', items: list });
    } else {
      list.forEach(function (ev) {
        var k = keyOf(ev.start).slice(0, 7);
        var g = map[k];
        if (!g) { g = { title: k ? (k.slice(0, 4) + '년 ' + Number(k.slice(5, 7)) + '월') : '날짜 없음', items: [] }; map[k] = g; groups.push(g); }
        g.items.push(ev);
      });
    }
    return groups.map(function (g) {
      return '<div class="month-title">' + esc(g.title) + '</div><div class="month-group">' +
        g.items.map(function (ev) { return evItemHtml(ev, { showDate: true, actions: true, trash: ui.trash }); }).join('') + '</div>';
    }).join('');
  }
  function tplEventList() {
    return '<div id="evListWrap">' + eventListHtml() + '</div>';
  }
  function tplEvents() {
    var ui = state.ui.ev;
    var trashCount = deletedEvents().length;
    var catOpts = '<option value="">모든 분류</option>' + CATS.map(function (c) {
      return '<option value="' + esc(c) + '"' + (ui.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    return '<div class="view-head"><div><h1 class="view-title">일정 관리</h1>' +
      '<p class="view-sub">일정 등록·수정·삭제와 구글 캘린더 연동. 삭제한 일정은 휴지통에서 복원할 수 있습니다.</p></div>' +
      '<button type="button" class="btn primary" data-act="new-event">＋ 일정 등록</button></div>' +
      '<div class="toolbar">' +
        '<div class="grow"><input type="text" id="evQ" placeholder="🔎 일정명·장소·설명·임사자 검색" value="' + esc(ui.q) + '"></div>' +
        '<select id="evCat" aria-label="분류">' + catOpts + '</select>' +
        '<select id="evPeriod" aria-label="기간"' + (ui.trash ? ' disabled' : '') + '>' +
          '<option value="all"' + (ui.period === 'all' ? ' selected' : '') + '>전체 기간</option>' +
          '<option value="upcoming"' + (ui.period === 'upcoming' ? ' selected' : '') + '>다가오는 일정</option>' +
          '<option value="month"' + (ui.period === 'month' ? ' selected' : '') + '>이번 달</option>' +
          '<option value="past"' + (ui.period === 'past' ? ' selected' : '') + '>지난 일정</option>' +
        '</select>' +
        '<button type="button" class="btn' + (ui.trash ? ' primary' : '') + '" data-act="toggle-trash">🗑 휴지통' + (trashCount ? ' (' + trashCount + ')' : '') + '</button>' +
      '</div>' +
      (ui.trash ? '<p class="hint">삭제된 일정입니다. <b>복원</b>을 누르면 일정과 캘린더 연결이 다시 살아납니다.</p>' : '') +
      tplEventList();
  }

  function roleInputsHtml(roles) {
    var keys = ROLE_KEYS.slice();
    Object.keys(roles || {}).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    return keys.map(function (k) {
      return '<label class="field"><span>' + esc(k) + '</span><input type="text" data-role-input="' + esc(k) + '" value="' + esc((roles && roles[k]) || '') + '" placeholder="' + esc(k) + '"></label>';
    }).join('');
  }
  function openEventModal(ev, preset) {
    preset = preset || {};
    var isNew = !ev;
    var d = ev ? clone(ev) : {
      id: '', title: '', allDay: !!preset.allDay, start: preset.date || toKey(today()), end: '',
      category: preset.category || '교회행사', location: '', description: '',
      bulletinText: '', bulletinStartWeek: '', bulletinInclude: false, roles: {}
    };
    var allDay = !!d.allDay;
    var sDate = keyOf(d.start) || toKey(today());
    var sTime = (!allDay && /T\d{2}:\d{2}/.test(d.start || '')) ? String(d.start).slice(11, 16) : '09:00';
    var eDate = keyOf(d.end) || sDate;
    var eTime = (!allDay && /T\d{2}:\d{2}/.test(d.end || '')) ? String(d.end).slice(11, 16) : '10:00';
    var catOpts = CATS.map(function (c) { return '<option value="' + esc(c) + '"' + (d.category === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('');

    var html = modalHead(isNew ? (preset.category === '예배' ? '예배 일정 추가' : '일정 등록') : '일정 수정') +
      '<form id="eventForm" data-id="' + esc(d.id || '') + '" novalidate>' +
      '<div class="modal-body">' +
        '<div class="form-grid">' +
          '<label class="field span2"><span>일정명 *</span><input id="evTitle" type="text" required value="' + esc(d.title) + '" placeholder="예: 성탄감사예배"></label>' +
          '<div class="field span2"><label class="check"><input id="evAllDay" type="checkbox"' + (allDay ? ' checked' : '') + '> 종일 일정</label></div>' +
          '<label class="field"><span>시작 날짜 *</span><input id="evStartDate" type="date" required value="' + esc(sDate) + '"></label>' +
          '<label class="field"><span>시작 시간</span><input id="evStartTime" type="time" value="' + esc(sTime) + '"' + (allDay ? ' disabled' : '') + '></label>' +
          '<label class="field"><span>종료 날짜</span><input id="evEndDate" type="date" value="' + esc(eDate) + '"></label>' +
          '<label class="field"><span>종료 시간</span><input id="evEndTime" type="time" value="' + esc(eTime) + '"' + (allDay ? ' disabled' : '') + '></label>' +
          '<label class="field"><span>분류</span><select id="evCategory">' + catOpts + '</select></label>' +
          '<label class="field"><span>장소</span><input id="evLocation" type="text" value="' + esc(d.location || '') + '" placeholder="예: 본당"></label>' +
          '<label class="field span2"><span>설명</span><textarea id="evDescription" placeholder="내용·준비사항·담당 등">' + esc(d.description || '') + '</textarea></label>' +
          '<div class="span2" style="margin-top:4px"><div class="field"><span>임사자 (예배 섬김 · 설교자/기도/찬양 등)</span></div><div class="role-grid">' + roleInputsHtml(d.roles || {}) + '</div></div>' +
          '<div class="span2" style="margin-top:8px;border-top:1px solid var(--line);padding-top:10px"><div class="field"><span>주보</span></div>' +
            '<div class="form-row-3">' +
              '<label class="field"><span>주보 문구</span><input id="evBulletinText" type="text" value="' + esc(d.bulletinText || '') + '"></label>' +
              '<label class="field"><span>공지 시작 주수</span><input id="evBulletinStartWeek" type="number" min="0" max="12" value="' + esc(d.bulletinStartWeek == null ? '' : d.bulletinStartWeek) + '"></label>' +
              '<div class="field" style="display:flex;align-items:flex-end"><label class="check" style="padding-bottom:9px"><input id="evBulletinInclude" type="checkbox"' + (d.bulletinInclude ? ' checked' : '') + '> 주보에 포함</label></div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="modal-foot">' +
        (!isNew ? '<button type="button" class="btn danger" data-act="delete-event" data-id="' + esc(d.id) + '">삭제</button>' : '') +
        '<button type="button" class="btn" data-act="close-modal">취소</button>' +
        '<button type="submit" class="btn primary" id="eventSaveBtn">저장</button>' +
      '</div>' +
      '</form>';
    openModal(html, true);
    var allDayEl = byId('evAllDay');
    if (allDayEl) allDayEl.addEventListener('change', function () {
      byId('evStartTime').disabled = this.checked;
      byId('evEndTime').disabled = this.checked;
    });
    try { byId('evTitle').focus(); } catch (e) {}
  }
  function onEventSubmit(e) {
    var form = e.target;
    if (!form || form.id !== 'eventForm') return;
    e.preventDefault();
    var id = form.getAttribute('data-id') || '';
    var allDay = byId('evAllDay').checked;
    var title = byId('evTitle').value.trim();
    if (!title) { toast('일정명을 입력하세요.', 'err'); byId('evTitle').focus(); return; }
    var sd = byId('evStartDate').value;
    if (!sd) { toast('시작 날짜를 입력하세요.', 'err'); return; }
    var edRaw = byId('evEndDate').value;
    var ed = edRaw || sd;
    if (ed < sd) { toast('종료 날짜가 시작 날짜보다 빠릅니다.', 'err'); return; }
    var st = allDay ? '' : (byId('evStartTime').value || '09:00');
    var et = allDay ? '' : (byId('evEndTime').value || '');
    if (!allDay && et && (ed + 'T' + et) < (sd + 'T' + st)) {
      // 종료가 시작보다 이른 경우 다음 날로 자동 조정한다는 것을 알려준다
      toast('종료 시각이 시작보다 빨라 다음 날로 조정합니다.', '');
    }
    var roles = {};
    $all('[data-role-input]', form).forEach(function (inp) {
      var k = inp.getAttribute('data-role-input'); var v = inp.value.trim();
      if (k && v) roles[k] = v;
    });
    var payload = {
      id: id, title: title, allDay: allDay,
      start: allDay ? sd : sd + 'T' + st,
      end: allDay ? ed : (ed + 'T' + (et || st)),
      category: byId('evCategory').value,
      location: byId('evLocation').value.trim(),
      description: byId('evDescription').value.trim(),
      bulletinText: byId('evBulletinText').value.trim(),
      bulletinStartWeek: byId('evBulletinStartWeek').value.trim(),
      bulletinInclude: byId('evBulletinInclude').checked,
      roles: roles
    };
    var btn = byId('eventSaveBtn');
    if (btn) { btn.disabled = true; btn.textContent = '저장 중…'; }
    api('event.save', { event: payload }).then(function (res) {
      closeModal();
      if (res && res.warning) toast('저장했습니다. 다만 ' + res.warning, 'ok');
      else toast(id ? '일정을 수정했습니다.' : '일정을 등록했습니다.', 'ok');
      return sync(true);
    }).catch(function (err) {
      if (btn) { btn.disabled = false; btn.textContent = '저장'; }
      toast(err.message, 'err');
    });
  }
  function deleteEvent(id) {
    var ev = findEvent(id);
    if (!ev) return;
    if (!window.confirm('「' + ev.title + '」 일정을 삭제할까요?\n삭제한 일정은 휴지통에서 복원할 수 있습니다.')) return;
    closeModal();
    api('event.delete', { id: id }).then(function () {
      toast('일정을 삭제했습니다. 휴지통에서 복원할 수 있습니다.', 'ok');
      return sync(true);
    }).catch(function (err) { toast(err.message, 'err'); });
  }
  function restoreEvent(id) {
    api('event.restore', { id: id }).then(function (res) {
      if (res && res.warning) toast('복원했습니다. 다만 ' + res.warning, 'ok');
      else toast('일정을 복원했습니다.', 'ok');
      return sync(true);
    }).catch(function (err) { toast(err.message, 'err'); });
  }

  /* ============================================================
   * 9. 월간 예배 캘린더
   * ============================================================ */
  function tplWorship() {
    var ui = state.ui.cal;
    var y = ui.y, m = ui.m;
    var first = new Date(y, m, 1), last = new Date(y, m + 1, 0);
    var gridStart = addDays(first, -first.getDay());
    var numRows = Math.ceil((first.getDay() + last.getDate()) / 7);
    var total = numRows * 7;
    var act = activeEvents();
    var monthEvents = act.filter(function (ev) { return evOverlaps(ev, first, new Date(y, m + 1, 1)); });
    if (!ui.showAll) monthEvents = monthEvents.filter(function (ev) { return ev.category === '예배'; });
    var nowKey = toKey(today());

    var cellsHtml = '';
    for (var i = 0; i < total; i++) {
      var cd = addDays(gridStart, i);
      var dk = toKey(cd);
      var inMonth = cd.getMonth() === m;
      var cls = 'cal-cell' + (inMonth ? '' : ' other') + (cd.getDay() === 0 ? ' sun' : '') + (cd.getDay() === 6 ? ' sat' : '') + (dk === nowKey ? ' today' : '');
      var dayEvs = sortByStart(monthEvents.filter(function (ev) { return evOverlaps(ev, cd, addDays(cd, 1)); }));
      var evHtml = dayEvs.map(function (ev) {
        var s = evStart(ev);
        var rs = rolesSummary(ev);
        return '<button type="button" class="cal-ev cat-' + esc(catClass(ev.category)) + '" data-act="edit-event" data-id="' + esc(ev.id) + '" title="' + esc(ev.title + ' · ' + fmtTimeRange(ev)) + '">' +
          (ev.allDay ? '' : '<span class="t">' + (s ? fmtHM(s) : '') + '</span> ') + esc(ev.title) +
          (rs ? '<span class="cal-roles">' + esc(rs) + '</span>' : '') + '</button>';
      }).join('');
      cellsHtml += '<div class="' + cls + '" data-date="' + dk + '">' +
        '<div class="cal-day"><span>' + cd.getDate() + '</span>' +
        (inMonth && ui.showAll ? '<button type="button" class="go" data-act="new-event-date" data-date="' + dk + '" title="이 날 일정 추가">＋</button>' : '') +
        '</div><div class="cal-events">' + evHtml + '</div></div>';
    }

    // 예배(임사자) 요약표
    var worship = sortByStart(act.filter(function (ev) { return ev.category === '예배' && evOverlaps(ev, first, new Date(y, m + 1, 1)); }));
    var roleCols = [];
    worship.forEach(function (ev) { Object.keys(ev.roles || {}).forEach(function (k) { if (roleCols.indexOf(k) < 0) roleCols.push(k); }); });
    var worshipTable = '';
    if (worship.length) {
      worshipTable = '<div class="table-wrap"><table class="table"><thead><tr><th>날짜</th><th>예배</th><th>시간</th>' +
        roleCols.map(function (k) { return '<th>' + esc(k) + '</th>'; }).join('') + '<th></th></tr></thead><tbody>' +
        worship.map(function (ev) {
          var d = evStart(ev);
          return '<tr><td class="nowrap"><b>' + (d ? (d.getMonth() + 1) + '.' + d.getDate() + '(' + WDAY[d.getDay()] + ')' : '') + '</b></td>' +
            '<td>' + esc(ev.title) + '</td><td class="nowrap">' + esc(fmtTimeRange(ev)) + '</td>' +
            roleCols.map(function (k) { return '<td>' + esc((ev.roles && ev.roles[k]) || '') + '</td>'; }).join('') +
            '<td class="right nowrap"><button type="button" class="btn small" data-act="edit-event" data-id="' + esc(ev.id) + '">임사자 편집</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    } else {
      worshipTable = '<div class="ev-empty">이 달에 <b>예배</b> 분류 일정이 없습니다.<br><span class="small-text">[＋ 예배 일정]으로 추가하면 여기에 설교자·기도·찬양 등 임사자를 한눈에 정리할 수 있습니다.</span></div>';
    }

    return '<div class="view-head"><div><h1 class="view-title">월간 예배 캘린더</h1>' +
      '<p class="view-sub">예배 일정을 달력에서 보고, 설교자·기도·찬양 등 임사자를 바로 고칩니다.</p></div>' +
      '<button type="button" class="btn primary" data-act="new-worship">＋ 예배 일정</button></div>' +
      '<div class="cal-toolbar">' +
        '<div class="cal-nav">' +
          '<button type="button" class="btn small" data-act="cal-prev" aria-label="이전 달">◀</button>' +
          '<div class="cal-month">' + y + '년 ' + (m + 1) + '월</div>' +
          '<button type="button" class="btn small" data-act="cal-next" aria-label="다음 달">▶</button>' +
          '<button type="button" class="btn small" data-act="cal-today">오늘</button>' +
        '</div>' +
        '<label class="check"><input type="checkbox" id="calShowAll"' + (ui.showAll ? ' checked' : '') + '> 예배 외 일정도 표시</label>' +
      '</div>' +
      '<div class="cal-grid-wrap">' +
        '<div class="cal-wdays">' + ['일', '월', '화', '수', '목', '금', '토'].map(function (w, idx) { return '<div class="' + (idx === 0 ? 'sun' : idx === 6 ? 'sat' : '') + '">' + w + '</div>'; }).join('') + '</div>' +
        '<div class="cal-grid">' + cellsHtml + '</div>' +
      '</div>' +
      '<div class="card" style="margin-top:14px"><div class="card-head"><h3 class="card-title">✝️ 이번 달 예배 임사자</h3><span class="sub">' + worship.length + '건</span></div>' +
      '<div class="card-body tight">' + worshipTable + '</div></div>';
  }

  /* ============================================================
   * 10. 주보 담당자
   * ============================================================ */
  function tplBulletin() {
    var wk = sundayOf(today());
    var rows = '';
    for (var i = 0; i < 8; i++) {
      var sun = addDays(wk, i * 7);
      var key = toKey(sun);
      var mi = managerInfo(key);
      var saved = mi && mi.saved;
      var badge = mi ? (saved ? '<span class="badge ok">저장됨</span>' : '<span class="badge warn">순번 추천</span>') : '<span class="badge muted">미지정</span>';
      rows += '<tr data-sunday="' + key + '">' +
        '<td class="nowrap"><b>' + fmtMDW(sun) + '</b><br><span class="muted small-text">' + key + '</span><br>' + badge + '</td>' +
        '<td><input class="inline-input" data-mfield="primary" type="text" value="' + esc(mi ? mi.primary : '') + '" placeholder="담당자"></td>' +
        '<td><input class="inline-input" data-mfield="assistant" type="text" value="' + esc(mi ? mi.assistant : '') + '" placeholder="보조담당자"></td>' +
        '<td><input class="inline-input" data-mfield="memo" type="text" value="' + esc(mi ? mi.memo : '') + '" placeholder="메모"></td>' +
        '<td class="right nowrap"><button type="button" class="btn small primary" data-act="save-manager" data-sunday="' + key + '">저장</button></td>' +
        '</tr>';
    }
    var roster = ((state.data && state.data.roster) || []).slice().sort(function (a, b) { return a.seq - b.seq; });
    var rosterHtml = roster.length ? roster.map(function (r) {
      return '<div class="roster-row">' +
        '<div class="roster-seq">' + esc(r.seq) + '</div>' +
        '<div class="roster-main"><div class="roster-name">' + esc(r.primary) + (r.active === false || r.active === 'N' ? ' <span class="badge muted">미사용</span>' : '') + '</div>' +
        '<div class="roster-meta">' + (r.assistant ? '보조: ' + esc(r.assistant) + ' · ' : '') + (r.startSunday ? '시작 주일: ' + esc(r.startSunday) + ' · ' : '') + (r.memo ? esc(r.memo) : '') + '</div></div>' +
        '<div class="row-actions"><button type="button" class="btn small" data-act="roster-edit" data-seq="' + esc(r.seq) + '">수정</button>' +
        '<button type="button" class="btn small danger" data-act="roster-delete" data-seq="' + esc(r.seq) + '">삭제</button></div></div>';
    }).join('') : '<div class="ev-empty">등록된 순번이 없습니다. [＋ 순번 추가]로 주보 담당자 명단을 등록하세요.</div>';

    return '<div class="view-head"><div><h1 class="view-title">주보 담당자</h1>' +
      '<p class="view-sub">주보 발행 주일별 담당자와 순번 명단을 관리합니다. 저장하지 않은 주일은 순번 순서대로 자동 추천됩니다.</p></div></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">📅 주보 발행 주일 담당자 <span class="sub">다음 8주</span></h3></div>' +
        '<div class="card-body tight"><div class="table-wrap"><table class="table"><thead><tr><th>주일</th><th>담당자</th><th>보조담당자</th><th>메모</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div></div></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">🔁 주보 담당자 순번</h3><button type="button" class="btn small primary" data-act="roster-add">＋ 순번 추가</button></div>' +
        '<div class="card-body tight">' + rosterHtml + '</div>' +
        '<div class="card-body"><p class="hint" style="margin:0">· <b>시작 주일</b>이 가장 이른 사람부터 <b>순번</b> 순서대로 주일마다 한 명씩 돌아가며 주보 담당을 맡습니다.<br>· 위 표에서 특정 주일의 담당자를 직접 고쳐 저장하면 그 주일은 저장된 값이 우선합니다.</p></div></div>';
  }
  function saveManager(sunday) {
    var tr = $('tr[data-sunday="' + sunday + '"]');
    if (!tr) return;
    var get = function (f) { var el = $('[data-mfield="' + f + '"]', tr); return el ? el.value.trim() : ''; };
    var payload = { sunday: sunday, primary: get('primary'), assistant: get('assistant'), memo: get('memo') };
    if (!payload.primary && !payload.assistant) { toast('담당자 이름을 입력하세요.', 'err'); return; }
    api('manager.save', { manager: payload }).then(function () {
      toast(sunday + ' 주보 담당자를 저장했습니다.', 'ok');
      return sync(true);
    }).catch(function (err) { toast(err.message, 'err'); });
  }
  function openRosterModal(r) {
    var isNew = !r;
    var d = r ? clone(r) : { seq: '', primary: '', assistant: '', memo: '', startSunday: toKey(sundayOf(today())), active: true };
    var html = modalHead(isNew ? '주보 담당자 순번 추가' : '주보 담당자 순번 수정') +
      '<form id="rosterForm" data-seq="' + esc(d.seq || '') + '">' +
      '<div class="modal-body"><div class="form-grid">' +
        '<label class="field"><span>담당자 *</span><input id="rsPrimary" type="text" required value="' + esc(d.primary) + '"></label>' +
        '<label class="field"><span>보조담당자</span><input id="rsAssistant" type="text" value="' + esc(d.assistant || '') + '"></label>' +
        '<label class="field"><span>시작 주일</span><input id="rsStart" type="date" value="' + esc(d.startSunday || '') + '"></label>' +
        '<div class="field" style="display:flex;align-items:flex-end"><label class="check" style="padding-bottom:9px"><input id="rsActive" type="checkbox"' + (d.active !== false && d.active !== 'N' ? ' checked' : '') + '> 사용 (순번에 포함)</label></div>' +
        '<label class="field span2"><span>메모</span><input id="rsMemo" type="text" value="' + esc(d.memo || '') + '"></label>' +
      '</div><p class="hint" style="margin:6px 0 0">순번은 저장할 때 자동으로 부여됩니다(기존 순번 유지).</p></div>' +
      '<div class="modal-foot">' +
        (!isNew ? '<button type="button" class="btn danger" data-act="roster-delete" data-seq="' + esc(d.seq) + '">삭제</button>' : '') +
        '<button type="button" class="btn" data-act="close-modal">취소</button>' +
        '<button type="submit" class="btn primary">저장</button>' +
      '</div></form>';
    openModal(html, false);
    try { byId('rsPrimary').focus(); } catch (e) {}
  }
  function onRosterSubmit(e) {
    var form = e.target;
    if (!form || form.id !== 'rosterForm') return;
    e.preventDefault();
    var primary = byId('rsPrimary').value.trim();
    if (!primary) { toast('담당자 이름을 입력하세요.', 'err'); return; }
    var payload = {
      seq: form.getAttribute('data-seq') ? Number(form.getAttribute('data-seq')) : '',
      primary: primary, assistant: byId('rsAssistant').value.trim(), memo: byId('rsMemo').value.trim(),
      startSunday: byId('rsStart').value, active: byId('rsActive').checked
    };
    api('roster.save', { roster: payload }).then(function () {
      closeModal(); toast('순번을 저장했습니다.', 'ok'); return sync(true);
    }).catch(function (err) { toast(err.message, 'err'); });
  }
  function deleteRoster(seq) {
    if (!window.confirm('이 순번을 삭제할까요?')) return;
    closeModal();
    api('roster.delete', { seq: Number(seq) }).then(function () {
      toast('순번을 삭제했습니다.', 'ok'); return sync(true);
    }).catch(function (err) { toast(err.message, 'err'); });
  }

  /* ============================================================
   * 11. 연간 반복 알림
   * ============================================================ */
  function easterSunday(year) {
    var a = year % 19, b = Math.floor(year / 100), c = year % 100;
    var d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4), k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451);
    var month = Math.floor((h + l - 7 * m + 114) / 31);
    var day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(year, month - 1, day);
  }
  function computeReminderDate(r, year) {
    var baseType = r.baseType || 'MONTH_DAY';
    var dt = null;
    if (baseType === 'MONTH_DAY') {
      var mo = Number(r.month), d = Number(r.day);
      if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return '';
      dt = new Date(year, mo - 1, d);
      if (dt.getMonth() !== mo - 1) return '';
    } else if (baseType === 'EASTER') {
      var off = Number(r.easterOffset || 0);
      dt = new Date(easterSunday(year).getTime() + off * 86400000);
    } else if (baseType === 'NTH_WEEKDAY') {
      var mo2 = Number(r.month), wk = Number(r.week), wd = Number(r.weekday);
      if (!(mo2 >= 1 && mo2 <= 12) || !((wk >= 1 && wk <= 5) || wk === -1) || !(wd >= 0 && wd <= 6)) return '';
      if (wk === -1) {
        var last = new Date(year, mo2, 0);
        var diff = (last.getDay() - wd + 7) % 7;
        dt = new Date(year, mo2 - 1, last.getDate() - diff);
      } else {
        var first = new Date(year, mo2 - 1, 1);
        var diff2 = (wd - first.getDay() + 7) % 7;
        var day = 1 + diff2 + (wk - 1) * 7;
        var lastDay = new Date(year, mo2, 0).getDate();
        if (day > lastDay) return '';
        dt = new Date(year, mo2 - 1, day);
      }
    } else if (baseType === 'FIXED') {
      var fm = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(r.fixedDate || ''));
      if (!fm) return '';
      dt = new Date(year, Number(fm[2]) - 1, Number(fm[3]));
      if (dt.getMonth() !== Number(fm[2]) - 1) return '';
    } else return '';
    return toKey(dt);
  }
  function reminderRuleText(r) {
    switch (r.baseType) {
      case 'MONTH_DAY': return '매년 ' + r.month + '월 ' + r.day + '일';
      case 'EASTER': var off = Number(r.easterOffset || 0); return '부활절 ' + (off >= 0 ? '+' : '') + off + '일';
      case 'NTH_WEEKDAY': return '매년 ' + r.month + '월 ' + (Number(r.week) === -1 ? '마지막 주' : r.week + '째 주') + ' ' + WDAY[Number(r.weekday)] + '요일';
      case 'FIXED': return '매년 ' + String(r.fixedDate || '').slice(5, 7) + '월 ' + String(r.fixedDate || '').slice(8, 10) + '일 (기준일 ' + (r.fixedDate || '') + ')';
    }
    return '';
  }
  function reminderAdvanceText(r) {
    var v = Number(r.advanceValue || 0);
    var unit = r.advanceUnit === '주' ? '주' : '일';
    return v > 0 ? ('사전 알림 ' + v + unit + ' 전 · ' + (r.notifyTime || '09:00')) : ('알림 시간 ' + (r.notifyTime || '09:00'));
  }
  function tplReminders() {
    var y = new Date().getFullYear();
    var list = (state.data.reminders || []).slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    var cards = list.length ? list.map(function (r) {
      var dThis = computeReminderDate(r, y);
      var dNext = computeReminderDate(r, y + 1);
      return '<div class="card" style="margin-bottom:10px"><div class="card-body">' +
        '<div class="ev-title" style="font-size:16px">' + esc(r.name) + ' <span class="chip soft">' + esc(reminderRuleText(r)) + '</span>' +
        (r.active ? ' <span class="badge ok">사용</span>' : ' <span class="badge muted">중지</span>') + '</div>' +
        '<div class="ev-meta" style="margin-top:4px">' +
          '<b>' + y + '년</b> ' + (dThis ? fmtKeyLong(dThis) : '계산 불가') + ' &nbsp;·&nbsp; <b>' + (y + 1) + '년</b> ' + (dNext ? fmtKeyLong(dNext) : '계산 불가') +
        '</div>' +
        '<div class="ev-meta">' + esc(reminderAdvanceText(r)) + (r.memo ? ' · ' + esc(r.memo) : '') + '</div>' +
        '<div class="ev-actions" style="margin-top:8px">' +
          '<button type="button" class="btn small" data-act="reminder-edit" data-id="' + esc(r.id) + '">수정</button>' +
          '<button type="button" class="btn small danger" data-act="reminder-delete" data-id="' + esc(r.id) + '">삭제</button>' +
        '</div></div></div>';
    }).join('') : '<div class="card"><div class="ev-empty">등록된 연간 반복 알림이 없습니다. [＋ 알림 규칙 추가]로 교회 기념일·절기 등을 등록하세요.</div></div>';

    var yearOpts = '';
    for (var yy = y - 1; yy <= y + 3; yy++) {
      yearOpts += '<option value="' + yy + '"' + (yy === state.ui.remYear ? ' selected' : '') + '>' + yy + '년</option>';
    }
    return '<div class="view-head"><div><h1 class="view-title">연간 반복 알림</h1>' +
      '<p class="view-sub">매년 반복되는 기념일·절기를 규칙으로 등록해 두고, 일정과 캘린더에 한 번에 반영합니다.</p></div>' +
      '<button type="button" class="btn primary" data-act="reminder-add">＋ 알림 규칙 추가</button></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">📌 일정·캘린더에 반영</h3></div><div class="card-body">' +
        '<div class="inline-form">' +
          '<label class="field" style="flex:0 0 130px"><span>반영할 해</span><select id="remYear">' + yearOpts + '</select></label>' +
          '<button type="button" class="btn primary" data-act="reminder-sync">선택한 해 일정으로 반영</button>' +
        '</div>' +
        '<p class="hint" style="margin-top:8px">· 규칙마다 그 해의 날짜를 계산해 「연간알림」 분류의 종일 일정으로 등록합니다(이미 있으면 갱신).<br>· 두 해 이상 미리 반영해 두려면 해를 바꿔 한 번 더 눌러 주세요.</p>' +
        '<div id="remSyncResult"></div>' +
      '</div></div>' +
      '<div class="month-title">등록된 규칙 ' + list.length + '개</div>' + cards;
  }
  function openReminderModal(r) {
    var isNew = !r;
    var d = r ? clone(r) : {
      id: '', name: '', baseEventName: '', baseType: 'MONTH_DAY', month: '', day: '', week: 1, weekday: 0,
      easterOffset: 0, fixedDate: '', advanceValue: 0, advanceUnit: '일', notifyTime: '09:00', active: true, memo: ''
    };
    var bt = d.baseType || 'MONTH_DAY';
    var weekdayOpts = WDAY.map(function (w, i) { return '<option value="' + i + '"' + (Number(d.weekday) === i ? ' selected' : '') + '>' + WDAY_FULL[i] + '</option>'; }).join('');
    var weekOpts = [1, 2, 3, 4, 5].map(function (n) { return '<option value="' + n + '"' + (Number(d.week) === n ? ' selected' : '') + '>' + n + '째 주</option>'; }).join('') +
      '<option value="-1"' + (Number(d.week) === -1 ? ' selected' : '') + '>마지막 주</option>';
    var monthOpts = '';
    for (var mm = 1; mm <= 12; mm++) monthOpts += '<option value="' + mm + '"' + (Number(d.month) === mm ? ' selected' : '') + '>' + mm + '월</option>';

    var html = modalHead(isNew ? '연간 반복 알림 추가' : '연간 반복 알림 수정') +
      '<form id="reminderForm" data-id="' + esc(d.id || '') + '">' +
      '<div class="modal-body">' +
        '<label class="field"><span>알림 이름 *</span><input id="rmName" type="text" required value="' + esc(d.name) + '" placeholder="예: 교회 창립기념일 / 추수감사주일"></label>' +
        '<label class="field"><span>기준 방식</span><select id="rmBaseType">' +
          '<option value="MONTH_DAY"' + (bt === 'MONTH_DAY' ? ' selected' : '') + '>매년 특정 월·일</option>' +
          '<option value="EASTER"' + (bt === 'EASTER' ? ' selected' : '') + '>부활절 기준 (이동 절기)</option>' +
          '<option value="NTH_WEEKDAY"' + (bt === 'NTH_WEEKDAY' ? ' selected' : '') + '>매년 몇째 주 무슨 요일</option>' +
          '<option value="FIXED"' + (bt === 'FIXED' ? ' selected' : '') + '>직접 기준일의 월·일을 매년 반복</option>' +
        '</select></label>' +
        '<div id="rmGroupMonthDay" class="form-row-3 rm-group">' +
          '<label class="field"><span>월</span><select id="rmMonth">' + monthOpts + '</select></label>' +
          '<label class="field"><span>일</span><input id="rmDay" type="number" min="1" max="31" value="' + esc(d.day === '' ? '' : d.day) + '"></label>' +
        '</div>' +
        '<div id="rmGroupEaster" class="rm-group" style="display:none">' +
          '<label class="field"><span>부활절 이동 일수</span><input id="rmEasterOffset" type="number" min="-120" max="120" value="' + esc(d.easterOffset === '' ? 0 : d.easterOffset) + '"></label>' +
          '<p class="hint">부활절 당일 = 0 · 사순절 시작(재의 수요일) = -46 · 승천일 = +39 · 성령강림(오순절) = +49</p>' +
        '</div>' +
        '<div id="rmGroupNth" class="form-row-3 rm-group" style="display:none">' +
          '<label class="field"><span>월</span><select id="rmNthMonth">' + monthOpts + '</select></label>' +
          '<label class="field"><span>주차</span><select id="rmWeek">' + weekOpts + '</select></label>' +
          '<label class="field"><span>요일</span><select id="rmWeekday">' + weekdayOpts + '</select></label>' +
        '</div>' +
        '<div id="rmGroupFixed" class="rm-group" style="display:none">' +
          '<label class="field"><span>기준일 (이 날짜의 월·일을 매년 반복)</span><input id="rmFixedDate" type="date" value="' + esc(d.fixedDate || '') + '"></label>' +
        '</div>' +
        '<div class="form-row-3">' +
          '<label class="field"><span>사전 알림 값</span><input id="rmAdvanceValue" type="number" min="0" max="365" value="' + esc(d.advanceValue === '' ? 0 : d.advanceValue) + '"></label>' +
          '<label class="field"><span>사전 알림 단위</span><select id="rmAdvanceUnit"><option value="일"' + (d.advanceUnit !== '주' ? ' selected' : '') + '>일 전</option><option value="주"' + (d.advanceUnit === '주' ? ' selected' : '') + '>주 전</option></select></label>' +
          '<label class="field"><span>알림 시간</span><input id="rmNotifyTime" type="time" value="' + esc(d.notifyTime || '09:00') + '"></label>' +
        '</div>' +
        '<div class="field"><label class="check"><input id="rmActive" type="checkbox"' + (d.active !== false && d.active !== 'N' ? ' checked' : '') + '> 사용 (일정 반영 대상에 포함)</label></div>' +
        '<label class="field"><span>메모</span><textarea id="rmMemo" placeholder="설명">' + esc(d.memo || '') + '</textarea></label>' +
        '<p class="hint">사전 알림 값과 시간은 일정 설명에 적힙니다. 캘린더 알림은 Google 캘린더에서 이 캘린더용 알림을 한 번 설정해 두면 모든 일정에 똑같이 적용됩니다.</p>' +
      '</div>' +
      '<div class="modal-foot"><button type="button" class="btn" data-act="close-modal">취소</button><button type="submit" class="btn primary">저장</button></div>' +
      '</form>';
    openModal(html, true);
    var sel = byId('rmBaseType');
    var syncGroups = function () {
      var v = sel.value;
      byId('rmGroupMonthDay').style.display = v === 'MONTH_DAY' ? '' : 'none';
      byId('rmGroupEaster').style.display = v === 'EASTER' ? '' : 'none';
      byId('rmGroupNth').style.display = v === 'NTH_WEEKDAY' ? '' : 'none';
      byId('rmGroupFixed').style.display = v === 'FIXED' ? '' : 'none';
    };
    sel.addEventListener('change', syncGroups);
    syncGroups();
    try { byId('rmName').focus(); } catch (e) {}
  }
  function onReminderSubmit(e) {
    var form = e.target;
    if (!form || form.id !== 'reminderForm') return;
    e.preventDefault();
    var baseType = byId('rmBaseType').value;
    var name = byId('rmName').value.trim();
    if (!name) { toast('알림 이름을 입력하세요.', 'err'); return; }
    var payload = {
      id: form.getAttribute('data-id') || '',
      name: name, baseType: baseType,
      month: baseType === 'MONTH_DAY' ? byId('rmMonth').value : (baseType === 'NTH_WEEKDAY' ? byId('rmNthMonth').value : ''),
      day: baseType === 'MONTH_DAY' ? byId('rmDay').value : '',
      week: baseType === 'NTH_WEEKDAY' ? byId('rmWeek').value : '',
      weekday: baseType === 'NTH_WEEKDAY' ? byId('rmWeekday').value : '',
      easterOffset: baseType === 'EASTER' ? byId('rmEasterOffset').value : '',
      fixedDate: baseType === 'FIXED' ? byId('rmFixedDate').value : '',
      advanceValue: byId('rmAdvanceValue').value, advanceUnit: byId('rmAdvanceUnit').value,
      notifyTime: byId('rmNotifyTime').value || '09:00',
      active: byId('rmActive').checked, memo: byId('rmMemo').value.trim()
    };
    if (baseType === 'MONTH_DAY' && !payload.day) { toast('일(날짜)을 입력하세요.', 'err'); return; }
    if (baseType === 'FIXED' && !payload.fixedDate) { toast('기준일을 선택하세요.', 'err'); return; }
    api('reminder.save', { reminder: payload }).then(function () {
      closeModal(); toast('알림 규칙을 저장했습니다.', 'ok'); return sync(true);
    }).catch(function (err) { toast(err.message, 'err'); });
  }
  function deleteReminder(id) {
    if (!window.confirm('이 알림 규칙을 삭제할까요? (이미 등록된 일정은 그대로 남습니다)')) return;
    api('reminder.delete', { id: id }).then(function () {
      toast('알림 규칙을 삭제했습니다.', 'ok'); return sync(true);
    }).catch(function (err) { toast(err.message, 'err'); });
  }
  function syncReminders() {
    var sel = byId('remYear'); var year = sel ? Number(sel.value) : new Date().getFullYear();
    state.ui.remYear = year;
    var btn = $('[data-act="reminder-sync"]'); if (btn) { btn.disabled = true; btn.textContent = '반영 중…'; }
    api('reminder.sync', { year: year }).then(function (res) {
      var box = byId('remSyncResult');
      var html = '<div class="result-box ok"><b>' + res.year + '년</b> 반영 완료 — 새로 등록 ' + res.created.length + '건, 갱신 ' + res.updated.length + '건' +
        (res.skipped.length ? ', 건너뜀 ' + res.skipped.length + '건' : '') + (res.failed.length ? ', 실패 ' + res.failed.length + '건' : '') +
        '<ul>' + res.created.concat(res.updated).slice(0, 20).map(function (x) { return '<li>' + esc(x.name) + ' — ' + esc(fmtKeyLong(x.date)) + '</li>'; }).join('') + '</ul></div>';
      toast(res.year + '년 연간 알림을 일정에 반영했습니다.', 'ok');
      return sync(true).then(function () {
        if (byId('remSyncResult')) byId('remSyncResult').innerHTML = html;
        else { var r = $('[data-act="reminder-sync"]'); if (r) {} toast('반영 완료: 등록 ' + res.created.length + ' · 갱신 ' + res.updated.length, 'ok'); }
      });
    }).catch(function (err) { toast(err.message, 'err'); })
      .then(function () { var b = $('[data-act="reminder-sync"]'); if (b) { b.disabled = false; b.textContent = '선택한 해 일정으로 반영'; } });
  }

  /* ============================================================
   * 12. 파일·폴더
   * ============================================================ */
  function tplFiles() {
    var meta = (state.data && state.data.meta) || {};
    var log = (state.data && state.data.inboxLog) || [];
    var logRows = log.slice(0, 25).map(function (l) {
      var ok = l.result === '성공';
      return '<tr><td class="nowrap">' + esc(fmtStamp(l.time)) + '</td><td>' + esc(l.fileName) + '</td>' +
        '<td><span class="badge ' + (ok ? 'ok' : 'danger') + '">' + esc(l.result || '') + '</span></td>' +
        '<td class="nowrap">' + (l.created || 0) + ' / ' + (l.updated || 0) + '</td>' +
        '<td>' + esc((l.error || l.detail || '')) + '</td><td class="nowrap">' + esc(l.fileAction || '') + '</td></tr>';
    }).join('');

    return '<div class="view-head"><div><h1 class="view-title">파일 · 일정관리 폴더</h1>' +
      '<p class="view-sub">PDF·TXT 등을 올려 일정으로 등록하거나, 드라이브 「일정관리」 폴더를 지금 처리합니다.</p></div></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">📤 파일로 일정 등록 <span class="sub">TXT · CSV · JSON · MD · PDF (4MB 이하)</span></h3></div>' +
        '<div class="card-body">' +
          '<div class="upload-box">' +
            '<input type="file" id="uploadFile" accept=".txt,.csv,.json,.md,.pdf,text/plain,text/csv,application/json,application/pdf">' +
            '<div class="muted small-text" style="margin-top:8px">파일을 고른 뒤 [올리고 일정 반영]을 누르면 일정관리 폴더에 저장되고, 내용을 해석해 일정으로 등록합니다. 등록이 끝난 파일은 휴지통으로 갑니다.</div>' +
            '<div style="margin-top:10px"><button type="button" class="btn primary" data-act="do-upload">올리고 일정 반영</button></div>' +
          '</div>' +
          '<div id="uploadResult"></div>' +
          '<details class="help"><summary>파일 형식 도움말과 예시</summary>' +
            '<p><b>TXT / CSV (파이프(|)·탭·쉼표 구분, 한 줄에 일정 하나)</b></p>' +
            '<pre>날짜 | 일정명 | 시작시간 | 종료시간 | 분류 | 장소 | 설명\n2026-12-25 | 성탄감사예배 | 10:30 | 12:00 | 예배 | 본당 | 성탄 감사 예배\n2026-12-31 | 송구영신예배 | 23:00 | 24:00 | 예배 | 본당\n2027-01-04 | 신년하례회 | | | 회의 | 친교실 | 종일 일정은 시간을 비웁니다</pre>' +
            '<p>머리글 줄이 있으면 열 이름(일정명·날짜·시작·종료·분류·장소·설명 등)을 보고 맞춰 읽습니다. 머리글에 <code>설교자</code>, <code>기도</code>, <code>찬양</code> 같은 열을 두면 임사자도 함께 등록됩니다.</p>' +
            '<p><b>JSON</b></p>' +
            '<pre>[{"title":"성탄감사예배","start":"2026-12-25T10:30","end":"2026-12-25T12:00","category":"예배","location":"본당","description":"","roles":{"설교자":"","기도":""}}]</pre>' +
            '<p>PDF·Google 문서는 문서에서 글자를 추출해 같은 형식으로 읽습니다. 스캔 그림만 있는 PDF는 글자를 못 얻을 수 있습니다.</p>' +
          '</details>' +
        '</div></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">📁 일정관리 폴더</h3></div><div class="card-body">' +
        '<p class="muted small-text" style="margin-top:0">드라이브 폴더에 넣어 둔 파일을 읽어 일정으로 반영합니다. <b>정상 반영된 파일만 휴지통으로 이동</b>하고, 해석에 실패한 파일은 그대로 보존하며 아래 처리이력에 남깁니다.</p>' +
        '<dl class="kv">' +
          '<dt>폴더 이름</dt><dd>' + esc(meta.inboxFolderName || '-') + '</dd>' +
          '<dt>폴더 ID</dt><dd>' + (meta.inboxFolderId ? '<code>' + esc(meta.inboxFolderId) + '</code> <a href="https://drive.google.com/drive/folders/' + encodeURIComponent(meta.inboxFolderId) + '" target="_blank" rel="noopener">드라이브에서 열기 ↗</a>' : '-') + '</dd>' +
        '</dl>' +
        '<div class="inline-form" style="margin-top:12px">' +
          '<label class="field"><span>일정관리 폴더 ID 변경 (비워 두면 그대로)</span><input id="inboxFolderInput" type="text" placeholder="드라이브 폴더 ID" autocomplete="off"></label>' +
          '<button type="button" class="btn" data-act="save-folder">폴더 변경</button>' +
          '<button type="button" class="btn primary" data-act="inbox-process">▶ 폴더 지금 처리</button>' +
        '</div>' +
        '<div id="inboxResult"></div>' +
        '<p class="hint" style="margin-top:10px">자동 처리: Apps Script 편집기에서 <code>installInboxTrigger()</code>를 한 번 실행하면 <b>10분마다</b> 자동으로 이 폴더를 처리합니다.</p>' +
      '</div></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">🧾 처리이력 <span class="sub">최근 ' + Math.min(log.length, 25) + '건</span></h3></div>' +
        '<div class="card-body tight">' + (logRows
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>처리 시각</th><th>파일</th><th>결과</th><th>등록/수정</th><th>상세·오류</th><th>파일</th></tr></thead><tbody>' + logRows + '</tbody></table></div>'
          : '<div class="ev-empty">아직 처리한 파일이 없습니다.</div>') + '</div></div>';
  }
  function renderUploadResult(res) {
    var box = byId('uploadResult'); if (!box) return;
    var it = res.item || null;
    var html;
    if (it && it.ok) {
      html = '<div class="result-box ok"><b>✅ 「' + esc(it.file) + '」 반영 완료</b> — 새 일정 ' + it.created + '건, 갱신 ' + it.updated + '건' +
        (it.warnings && it.warnings.length ? '<ul>' + it.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
    } else if (it) {
      html = '<div class="result-box err"><b>⚠️ 「' + esc(it.file) + '」 반영 실패 — 파일은 폴더에 보존했습니다.</b><br>' + esc(it.error || '') + '</div>';
    } else {
      html = '<div class="result-box">파일을 처리했지만 결과 항목을 찾지 못했습니다. 처리이력을 확인하세요.</div>';
    }
    box.innerHTML = html;
  }
  function renderInboxSummary(summary) {
    var box = byId('inboxResult'); if (!box) return;
    if (!summary.items || !summary.items.length) {
      box.innerHTML = '<div class="result-box">폴더에 처리할 파일이 없습니다.</div>'; return;
    }
    var rows = summary.items.map(function (it) {
      return '<li>' + (it.ok ? '✅' : '⚠️') + ' <b>' + esc(it.file) + '</b> — ' + (it.ok
        ? ('등록 ' + it.created + ' · 갱신 ' + it.updated + ' (파일 삭제됨)' + (it.warnings && it.warnings.length ? ' · ' + esc(it.warnings.join(' / ')) : ''))
        : ('실패: ' + esc(it.error) + ' (보존됨)')) + '</li>';
    }).join('');
    box.innerHTML = '<div class="result-box ' + (summary.failed ? '' : 'ok') + '"><b>처리 결과</b> — 전체 ' + summary.total + '건, 성공 ' + summary.processed + '건, 실패 ' + summary.failed + '건, 삭제 ' + summary.trashed + '건<ul>' + rows + '</ul></div>';
  }
  function doUpload() {
    var input = byId('uploadFile');
    var f = input && input.files && input.files[0];
    if (!f) { toast('파일을 먼저 선택하세요.', 'err'); return; }
    if (f.size > 4 * 1024 * 1024) { toast('4MB 이하 파일만 올릴 수 있습니다.', 'err'); return; }
    var btn = $('[data-act="do-upload"]'); if (btn) { btn.disabled = true; btn.textContent = '처리 중…'; }
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || '');
      var idx = dataUrl.indexOf(',');
      var b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
      api('inbox.upload', { fileName: f.name, base64: b64 }, 120000).then(function (res) {
        renderUploadResult(res);
        var ok = res.item && res.item.ok;
        if (ok) toast('「' + f.name + '」 반영 완료 (' + res.item.created + '건 등록, ' + res.item.updated + '건 갱신)', 'ok');
        else toast('파일을 반영하지 못했습니다. 파일은 폴더에 보존되었습니다.', 'err');
        return sync(true).then(function () { renderUploadResult(res); });
      }).catch(function (err) {
        byId('uploadResult').innerHTML = '<div class="result-box err">' + esc(err.message) + '</div>';
      }).then(function () { var b2 = $('[data-act="do-upload"]'); if (b2) { b2.disabled = false; b2.textContent = '올리고 일정 반영'; } });
    };
    reader.onerror = function () { var b3 = $('[data-act="do-upload"]'); if (b3) { b3.disabled = false; b3.textContent = '올리고 일정 반영'; } toast('파일을 읽지 못했습니다.', 'err'); };
    reader.readAsDataURL(f);
  }
  function inboxProcess() {
    var btn = $('[data-act="inbox-process"]'); if (btn) { btn.disabled = true; btn.textContent = '처리 중…'; }
    api('inbox.process', null, 120000).then(function (summary) {
      renderInboxSummary(summary);
      toast(summary.total ? ('폴더 처리 완료: 성공 ' + summary.processed + ' · 실패 ' + summary.failed) : '처리할 파일이 없습니다.', 'ok');
      return sync(true).then(function () { renderInboxSummary(summary); });
    }).catch(function (err) { toast(err.message, 'err'); })
      .then(function () { var b = $('[data-act="inbox-process"]'); if (b) { b.disabled = false; b.textContent = '▶ 폴더 지금 처리'; } });
  }
  function saveFolder() {
    var inp = byId('inboxFolderInput'); if (!inp) return;
    var id = inp.value.trim();
    if (!id) { toast('폴더 ID를 입력하세요.', 'err'); return; }
    api('settings.setFolder', { folderId: id }).then(function (res) {
      toast('일정관리 폴더를 변경했습니다: ' + res.inboxFolderName, 'ok');
      return sync(true);
    }).catch(function (err) { toast(err.message, 'err'); });
  }

  /* ============================================================
   * 13. 설정
   * ============================================================ */
  function tplSettings() {
    var meta = (state.data && state.data.meta) || {};
    var shares = (state.data && state.data.shares) || [];
    var shareRows = shares.length ? shares.map(function (s) {
      return '<div class="share-row"><span class="share-email">' + esc(s.email) + '</span><span class="badge ' + (s.role === '편집' ? 'warn' : 'muted') + '">' + esc(s.role) + '</span>' +
        '<span class="muted small-text">' + esc(fmtStamp(s.createdAt)) + '</span>' +
        '<button type="button" class="btn small danger" data-act="share-remove" data-email="' + esc(s.email) + '">해제</button></div>';
    }).join('') : '<div class="ev-empty" style="padding:14px">공유된 사람이 없습니다.</div>';

    return '<div class="view-head"><div><h1 class="view-title">설정</h1>' +
      '<p class="view-sub">서버 연결, 백업·복원, 캘린더 공유, 화면 잠금을 관리합니다.</p></div></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">🔌 서버 연결</h3></div><div class="card-body">' +
        '<form id="settingsConnForm">' +
          '<label class="field"><span>Apps Script 웹앱 URL</span><input id="setUrl" type="url" value="' + esc(state.config.apiUrl) + '" required></label>' +
          '<label class="field"><span>관리자 토큰</span><input id="setToken" type="password" value="' + esc(state.config.token) + '" required></label>' +
          '<div class="inline-form">' +
            '<button type="button" class="btn" data-act="test-conn">연결 테스트</button>' +
            '<button type="submit" class="btn primary">저장하고 다시 동기화</button>' +
          '</div>' +
        '</form>' +
        '<div id="connTestResult"></div>' +
      '</div></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">🗂 서버 정보 <span class="sub">로그인한 화면에만 표시</span></h3></div><div class="card-body">' +
        '<dl class="kv">' +
          '<dt>API 버전</dt><dd>' + esc(meta.version || '-') + '</dd>' +
          '<dt>서버 시각</dt><dd>' + esc(fmtStamp(meta.serverTime)) + '</dd>' +
          '<dt>스프레드시트</dt><dd>' + (meta.spreadsheetUrl ? '<a href="' + esc(meta.spreadsheetUrl) + '" target="_blank" rel="noopener">시트 열기 ↗</a>' : '-') + '</dd>' +
          '<dt>캘린더 ID</dt><dd>' + (meta.calendarId ? '<code>' + esc(meta.calendarId) + '</code>' : '-') + '</dd>' +
          '<dt>일정관리 폴더</dt><dd>' + (meta.inboxFolderId ? '<code>' + esc(meta.inboxFolderId) + '</code>' : '-') + '</dd>' +
          '<dt>시트 목록</dt><dd>' + esc((meta.sheets || []).join(', ')) + '</dd>' +
        '</dl>' +
      '</div></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">💾 백업 / 복원</h3></div><div class="card-body">' +
        '<p class="muted small-text" style="margin-top:0">일정·주보 담당자·순번·연간 알림·공유 목록을 JSON 파일 하나로 내려받거나 되돌립니다. 파일에는 교회 정보가 들어 있으니 안전하게 보관하세요.</p>' +
        '<div class="inline-form">' +
          '<button type="button" class="btn primary" data-act="backup-download">⬇ JSON 백업 다운로드</button>' +
          '<label class="field"><span>복원 방식</span><select id="restoreMode"><option value="merge">병합 (기존 유지 + 없는 것 추가/갱신)</option><option value="replace">전체 교체 (기존 일정·순번 등을 지우고 복원)</option></select></label>' +
          '<button type="button" class="btn" data-act="backup-restore">⬆ 백업 파일로 복원</button>' +
          '<input type="file" id="restoreFile" accept=".json,application/json" style="display:none">' +
        '</div>' +
        '<div id="restoreResult"></div>' +
      '</div></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">👥 캘린더 공유</h3></div><div class="card-body">' +
        '<p class="muted small-text" style="margin-top:0">연동 캘린더(교회 행정 도우미 캘린더)를 다른 사람의 Google 계정과 공유합니다.</p>' +
        '<div class="share-list">' + shareRows + '</div>' +
        '<form id="shareForm" class="inline-form" style="margin-top:10px">' +
          '<label class="field"><span>이메일</span><input id="shareEmail" type="email" placeholder="name@example.com" required></label>' +
          '<label class="field" style="flex:0 0 110px"><span>권한</span><select id="shareRole"><option value="보기">보기</option><option value="편집">편집</option></select></label>' +
          '<button type="submit" class="btn primary">공유 추가</button>' +
        '</form>' +
      '</div></div>' +
      '<div class="card"><div class="card-head"><h3 class="card-title">🔒 보안 · 세션</h3></div><div class="card-body">' +
        '<p class="muted small-text" style="margin-top:0">연결 정보(웹앱 URL·토큰)와 캐시는 이 브라우저에만 저장됩니다. 공개 저장소에는 어떤 비밀 값도 들어 있지 않습니다.</p>' +
        '<div class="inline-form">' +
          '<button type="button" class="btn" data-act="do-lock">🔒 지금 잠금</button>' +
          '<button type="button" class="btn" data-act="cache-clear">캐시 비우기</button>' +
        '</div>' +
      '</div></div>' +
      '<div class="card"><div class="card-body muted small-text">' +
        '교회 행정 도우미 v' + APP_VERSION + ' · <a href="' + esc(REPO_URL) + '" target="_blank" rel="noopener">GitHub 저장소</a> · GitHub Pages 정적 화면 + 교회 Workspace Apps Script 백엔드' +
      '</div></div>';
  }
  function testConnection() {
    var url = byId('setUrl').value.trim(); var token = byId('setToken').value.trim();
    var box = byId('connTestResult');
    box.innerHTML = '<div class="result-box">확인 중…</div>';
    postApi(url, { action: 'ping' }, 20000).then(function (info) {
      return postApi(url, { action: 'bootstrap', token: token }, 30000).then(function (data) {
        box.innerHTML = '<div class="result-box ok">✅ 연결 성공 — 서버 ' + esc(info.app || '') + ' v' + esc(info.version || '') + ', 시각 ' + esc(fmtStamp(info.time)) +
          '<br>일정 ' + (data.events || []).length + '건 · 순번 ' + (data.roster || []).length + '명 · 알림 ' + (data.reminders || []).length + '개</div>';
      });
    }).catch(function (err) {
      box.innerHTML = '<div class="result-box err">❌ ' + esc(err.message) + '</div>';
    });
  }
  function onSettingsSubmit(e) {
    var form = e.target; if (!form || form.id !== 'settingsConnForm') return;
    e.preventDefault();
    var url = byId('setUrl').value.trim(); var token = byId('setToken').value.trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)) { toast('웹앱 URL을 확인하세요.', 'err'); return; }
    if (!token) { toast('관리자 토큰을 입력하세요.', 'err'); return; }
    state.config.apiUrl = url; state.config.token = token;
    var keep = true;
    try { keep = !!localStorage.getItem(LS_TOKEN) || !sessionStorage.getItem(SS_TOKEN); } catch (err) {}
    persistConfig(keep);
    sync(false).then(function () { toast('연결 정보를 저장했습니다.', 'ok'); });
  }
  function downloadBackup() {
    var d = state.data || {};
    var payload = { app: 'church-admin-helper', version: APP_VERSION, exportedAt: new Date().toISOString(), data: { events: d.events || [], managers: d.managers || [], roster: d.roster || [], reminders: d.reminders || [], shares: d.shares || [] } };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    var now = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = 'church-admin-backup-' + now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate()) + '-' + pad2(now.getHours()) + pad2(now.getMinutes()) + '.json';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); document.body.removeChild(a); }, 1000);
    toast('백업 파일을 내려받았습니다.', 'ok');
  }
  function pickRestoreFile() {
    var inp = byId('restoreFile'); if (!inp) return;
    inp.value = '';
    inp.onchange = function () {
      var f = inp.files && inp.files[0]; if (!f) return;
      var mode = byId('restoreMode') ? byId('restoreMode').value : 'merge';
      if (!window.confirm(mode === 'replace' ? '전체 교체 복원입니다.\n현재 일정·주보 담당자·순번·연간 알림이 백업 내용으로 바뀝니다. 계속할까요?' : '백업 내용을 현재 데이터에 병합 복원할까요?')) return;
      var reader = new FileReader();
      reader.onload = function () {
        var data;
        try {
          var parsed = JSON.parse(String(reader.result || '{}'));
          data = parsed && parsed.data ? parsed.data : parsed;
        } catch (err) { byId('restoreResult').innerHTML = '<div class="result-box err">JSON 파일을 해석하지 못했습니다.</div>'; return; }
        api('backup.restore', { data: data, mode: mode }, 120000).then(function (res) {
          var s = res.stats || {};
          byId('restoreResult').innerHTML = '<div class="result-box ok">✅ 복원 완료 (' + esc(res.mode) + ') — 일정 ' + (s.events || 0) + '건, 담당자 ' + (s.managers || 0) + '건, 순번 ' + (s.roster || 0) + '건, 알림 ' + (s.reminders || 0) + '건</div>';
          toast('백업을 복원했습니다.', 'ok');
          return sync(true);
        }).catch(function (err) { byId('restoreResult').innerHTML = '<div class="result-box err">' + esc(err.message) + '</div>'; });
      };
      reader.readAsText(f);
    };
    inp.click();
  }
  function onShareSubmit(e) {
    var form = e.target; if (!form || form.id !== 'shareForm') return;
    e.preventDefault();
    var email = byId('shareEmail').value.trim(); var role = byId('shareRole').value;
    if (!email) return;
    api('share.add', { email: email, role: role }).then(function () {
      toast(email + ' 님에게 캘린더를 공유했습니다.', 'ok'); return sync(true);
    }).catch(function (err) { toast(err.message, 'err'); });
  }
  function shareRemove(email) {
    if (!window.confirm(email + ' 님의 캘린더 공유를 해제할까요?')) return;
    api('share.remove', { email: email }).then(function (res) {
      if (res && res.warning) toast('목록에서는 지웠지만 ' + res.warning, 'err');
      else toast('캘린더 공유를 해제했습니다.', 'ok');
      return sync(true);
    }).catch(function (err) { toast(err.message, 'err'); });
  }

  /* ============================================================
   * 14. 공통 클릭 처리
   * ============================================================ */
  function onDocumentClick(e) {
    var t = e.target;
    var el = t && t.closest ? t.closest('[data-act]') : null;
    if (!el) return;
    var act = el.getAttribute('data-act');
    var id = el.getAttribute('data-id');
    switch (act) {
      case 'go-tab': state.tab = el.getAttribute('data-tab'); renderTabbar(); render(); window.scrollTo(0, 0); break;
      case 'close-modal': closeModal(); break;
      case 'new-event': openEventModal(null, {}); break;
      case 'new-event-date': openEventModal(null, { date: el.getAttribute('data-date') }); break;
      case 'new-worship': openEventModal(null, { category: '예배', date: el.getAttribute('data-date') || toKey(today()) }); break;
      case 'edit-event': { var ev = findEvent(id); if (ev) openEventModal(ev, {}); break; }
      case 'delete-event': deleteEvent(id); break;
      case 'restore-event': restoreEvent(id); break;
      case 'toggle-trash': state.ui.ev.trash = !state.ui.ev.trash; state.ui.ev.q = ''; state.ui.ev.cat = ''; if (state.ui.ev.trash) state.ui.ev.period = 'all'; render(); break;
      case 'save-manager': saveManager(el.getAttribute('data-sunday')); break;
      case 'roster-add': openRosterModal(null); break;
      case 'roster-edit': {
        var seq = Number(el.getAttribute('data-seq'));
        var rr = ((state.data && state.data.roster) || []).filter(function (x) { return Number(x.seq) === seq; })[0];
        if (rr) openRosterModal(rr);
        break;
      }
      case 'roster-delete': deleteRoster(el.getAttribute('data-seq')); break;
      case 'reminder-add': openReminderModal(null); break;
      case 'reminder-edit': { var rem = findReminder(id); if (rem) openReminderModal(rem); break; }
      case 'reminder-delete': deleteReminder(id); break;
      case 'reminder-sync': syncReminders(); break;
      case 'cal-prev': {
        var c1 = state.ui.cal; if (c1.m === 0) { c1.m = 11; c1.y--; } else c1.m--; render(); break;
      }
      case 'cal-next': {
        var c2 = state.ui.cal; if (c2.m === 11) { c2.m = 0; c2.y++; } else c2.m++; render(); break;
      }
      case 'cal-today': { var n = new Date(); state.ui.cal.y = n.getFullYear(); state.ui.cal.m = n.getMonth(); render(); break; }
      case 'inbox-process': inboxProcess(); break;
      case 'do-upload': doUpload(); break;
      case 'save-folder': saveFolder(); break;
      case 'test-conn': testConnection(); break;
      case 'do-lock': doLock(); break;
      case 'cache-clear': try { localStorage.removeItem(LS_CACHE); toast('캐시를 비웠습니다.', 'ok'); } catch (err2) {} break;
      case 'backup-download': downloadBackup(); break;
      case 'backup-restore': pickRestoreFile(); break;
      case 'share-remove': shareRemove(el.getAttribute('data-email')); break;
      default: break;
    }
  }
  function onDocumentSubmit(e) {
    var form = e.target;
    if (!form || !form.id) return;
    if (form.id === 'lockForm') onLockSubmit(e);
    else if (form.id === 'eventForm') onEventSubmit(e);
    else if (form.id === 'rosterForm') onRosterSubmit(e);
    else if (form.id === 'reminderForm') onReminderSubmit(e);
    else if (form.id === 'settingsConnForm') onSettingsSubmit(e);
    else if (form.id === 'shareForm') onShareSubmit(e);
  }
  function onDocumentChange(e) {
    // (필요한 change 처리는 각 화면 렌더 뒤에 직접 연결한다)
    void e;
  }

  /* ============================================================
   * 15. 시작
   * ============================================================ */
  function boot() {
    loadConfig();
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('submit', onDocumentSubmit);
    document.addEventListener('change', onDocumentChange);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });
    var modal = byId('modal');
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    var btnSync = byId('btnSync'); if (btnSync) btnSync.addEventListener('click', function () { sync(false); });
    var btnLock = byId('btnLock'); if (btnLock) btnLock.addEventListener('click', function () { doLock(); });

    if (state.config.token && state.config.apiUrl) {
      // 저장된 토큰이 있으면 캐시로 즉시 화면을 그린 뒤 백그라운드 동기화
      var cached = loadCache();
      showApp();
      if (cached) {
        state.data = cached.data;
        state.syncedAt = cached.at || 0;
        var ct = new Date(state.syncedAt || Date.now());
        setStatus('syncing', '저장된 데이터 · 동기화 중…');
        render();
        void ct;
      } else {
        render();
      }
      sync(true);
    } else {
      showLock('');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // 테스트용으로 일부 내부 함수를 노출하지 않음(전역 오염 방지)
})();
