/**
 * 식사캠 배달관리 사이트 (서버)
 *
 * - 별도 Apps Script 프로젝트(독립형)로 만들고, 식사캠 시트를 ID로 열어 씁니다.
 * - 「대상자」 탭은 「배달담당」 열(담당 배달인력 이름)에만 씁니다.
 *   (식사캠 「대상자 가져오기」가 이 값을 이름으로 지켜 줍니다)
 * - 나머지 기존 탭(배달인력, 배달기록, 제공내역(식사캠), 설정)은 읽기만 합니다. (배달 현황은 「배달기록」을 읽음)
 * - 이 사이트가 쓰는 탭은 새로 만듭니다:
 *     주소위치     : 주소로 찾은 어림 위치 (대상자 탭 위도·경도가 비었을 때만 지도에 씀)
 *     배송순서     : 담당자별 배달 순서
 *     도시락취소   : 전화로 받은 취소
 *     배시간       : 진도항 ↔ 조도(창유) 배 시간 (동절기/하절기)
 *     배달관리설정 : 출발지, 조도 개수, 관리자 PIN 등
 * - 배달인력은 자기가 맡은 대상자만 받습니다. 전체 명단은 관리자만 봅니다.
 */

var SHEET_ID = 'SHEET_ID_HERE'; // 식사캠 시트
var TZ = 'Asia/Seoul';
var SESSION_SEC = 6 * 60 * 60;   // 로그인 유지 6시간
var PORT_KEY = '#진도항';        // 배송순서에서 「진도항 배 싣기」 자리

var TABS = {
  order:  { name: '배송순서', head: ['담당자', '순서', '이름', '생년월일', '수정일시'] },
  cancel: { name: '도시락취소', head: ['ID', '배달날짜', '이름', '생년월일', '개수', '사유', '메모', '받은사람', '등록일시', '상태', '처리자'] },
  ferry:  { name: '배시간', head: ['계절', '방향', '출항시각', '배이름', '비고'] },
  geo:    { name: '주소위치', head: ['이름', '생년월일', '위도', '경도', '찾은주소', '수정일시'] },
  cfg:    { name: '배달관리설정', head: ['항목', '값', '설명'] }
};

var CFG_DEFAULT = [
  ['기관명', '서경노인복지관', '화면 위와 서명지에 나옵니다'],
  ['관리자PIN', '', '관리자 로그인 PIN. 꼭 넣어 주세요 (숫자 4~8자리)'],
  ['출발지이름', '복지관', '도시락을 싣고 출발하는 곳'],
  ['출발지위도', '', '예: 34.4868'],
  ['출발지경도', '', '예: 126.2635'],
  ['선적담당자', '', '진도항에서 조도 도시락을 배에 싣는 배달인력 이름 (그 사람 경로에 「진도항 배에 싣기」가 들어감)'],
  ['선적항이름', '진도항(팽목)', '조도 도시락을 배에 싣는 항구'],
  ['선적항위도', '34.3765', ''],
  ['선적항경도', '126.1085', ''],
  ['조도출발지이름', '창유항', '조도 배달인력이 도시락을 받아 출발하는 곳'],
  ['조도출발지위도', '34.2990', ''],
  ['조도출발지경도', '126.0560', ''],
  ['조도읍면', '조도면', '대상자 탭 읍면 값이 이 글자를 포함하면 조도로 봅니다'],
  ['조도화개수', '1', '조도 화요일 도시락 개수'],
  ['조도목개수', '2', '조도 목요일 도시락 개수 (금요일분 포함)'],
  ['하절기시작', '03-01', '월-일'],
  ['동절기시작', '11-01', '월-일'],
  ['배연락처', '새섬두레호(서진도농협) 팽목 061-544-5353 · 한림페리(H/L해운) 팽목 061-544-0833', ''],
  ['서명지제목', '도시락 배달 확인서', ''],
  ['네이버지도ClientID', '', '네이버 클라우드 Maps의 Client ID. 비우면 OpenStreetMap 지도']
];

// 진도군청 누리집 여객선 운항시간표(진도항 ↔ 창유항) 기준. 바뀌면 배시간 탭이나 관리 화면에서 고칩니다.
var FERRY_DEFAULT = [
  ['동절기', '진도항→조도', '07:30', '한림페리11호', ''], ['동절기', '진도항→조도', '08:20', '새섬두레호', ''],
  ['동절기', '진도항→조도', '09:30', '한림페리11호', ''], ['동절기', '진도항→조도', '10:30', '새섬두레호', ''],
  ['동절기', '진도항→조도', '14:00', '새섬두레호', ''], ['동절기', '진도항→조도', '16:00', '한림페리11호', ''],
  ['동절기', '진도항→조도', '17:00', '새섬두레호', ''],
  ['하절기', '진도항→조도', '07:30', '한림페리11호', ''], ['하절기', '진도항→조도', '08:20', '새섬두레호', ''],
  ['하절기', '진도항→조도', '09:50', '한림페리11호', '관매 경유'], ['하절기', '진도항→조도', '10:30', '새섬두레호', ''],
  ['하절기', '진도항→조도', '12:10', '새섬두레호', '관매 경유'], ['하절기', '진도항→조도', '15:20', '새섬두레호', ''],
  ['하절기', '진도항→조도', '17:00', '한림페리11호', ''], ['하절기', '진도항→조도', '18:00', '새섬두레호', '']
];

/* ================= 화면 ================= */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('배달관리')
    .setTitle('식사캠 배달관리')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/** GitHub Pages 화면에서 오는 요청 (fetch POST: {fn, args}) */
function doPost(e) {
  var out;
  try {
    var q = JSON.parse(e.postData.contents);
    var F = { '이름목록': 이름목록, '로그인': 로그인, '로그아웃': 로그아웃, '불러오기': 불러오기, '순서저장': 순서저장, '취소등록': 취소등록,
      '취소되돌리기': 취소되돌리기, '배정저장': 배정저장, '주소좌표': 주소좌표, '위치채우기': 위치채우기, '배시간저장': 배시간저장, '설정저장': 설정저장, '배달현황': 배달현황 };
    if (!F[q.fn]) throw new Error('알 수 없는 요청입니다.');
    out = { r: F[q.fn].apply(null, q.args || []) };
  } catch (err) {
    out = { error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** 처음 한 번 편집기에서 실행: 새 탭을 만들고 기본값을 넣습니다. (기존 탭은 건드리지 않음) */
function 처음설정() {
  var ss = book_();
  Object.keys(TABS).forEach(function (k) { tab_(k); });
  var c = tab_('cfg');
  if (c.getLastRow() < 2) c.getRange(2, 1, CFG_DEFAULT.length, 3).setValues(CFG_DEFAULT);
  var f = tab_('ferry');
  if (f.getLastRow() < 2) f.getRange(2, 1, FERRY_DEFAULT.length, 5).setValues(FERRY_DEFAULT);
  // 기존 식사캠 기관명을 가져옴
  var old = readOldCfg_(ss);
  if (old['기관명']) setCfg_({ '기관명': old['기관명'] });
  Logger.log('완료. 「배달관리설정」 탭에 관리자PIN과 출발지 위도·경도를 넣어 주세요.');
}

/* ================= 로그인 ================= */
function 이름목록() {
  return { workers: workers_().map(function (w) { return w.name; }) };
}

function 로그인(name, pin) {
  name = String(name || '').trim(); pin = String(pin || '').trim();
  var cache = CacheService.getScriptCache(), fk = 'fail_' + name;
  var fails = +(cache.get(fk) || 0);
  if (fails >= 10) throw new Error('PIN을 여러 번 틀려 15분 동안 막혔습니다. 잠시 뒤 다시 해 주세요.');
  var ok = false, role = '배달';
  if (name === '관리자') {
    var ap = String(cfg_()['관리자PIN'] || '').trim();
    if (!ap) throw new Error('관리자 PIN이 아직 없습니다. 식사캠 시트 「배달관리설정」 탭에 관리자PIN을 넣어 주세요.');
    ok = (pin === ap); role = '관리자';
  } else {
    workers_().forEach(function (w) { if (w.name === name && w.pin && w.pin === pin) ok = true; });
  }
  if (!ok) {
    cache.put(fk, String(fails + 1), 15 * 60);
    throw new Error('이름이나 PIN이 맞지 않습니다.');
  }
  cache.remove(fk);
  var token = Utilities.getUuid();
  cache.put('tk_' + token, JSON.stringify({ name: name, role: role }), SESSION_SEC);
  return { token: token };
}

function 로그아웃(token) {
  CacheService.getScriptCache().remove('tk_' + token);
  return true;
}

function who_(token, adminOnly) {
  var s = token && CacheService.getScriptCache().get('tk_' + token);
  if (!s) throw new Error('로그인이 끝났습니다. 다시 로그인해 주세요.');
  var me = JSON.parse(s);
  if (adminOnly && me.role !== '관리자') throw new Error('관리자만 할 수 있습니다.');
  return me;
}

/* ================= 불러오기 ================= */
function 불러오기(token) {
  var me = who_(token);
  var all = targets_();
  var mine = me.role === '관리자' ? all : all.filter(function (t) { return t.worker === me.name; });
  var names = {}; mine.forEach(function (t) { names[t.name] = 1; });
  var orders = orders_();
  if (me.role !== '관리자') { var o = {}; o[me.name] = orders[me.name] || []; orders = o; }
  var c = cfg_(); delete c['관리자PIN'];
  // 진도항에서 배에 싣는 담당자에게는 조도 대상자의 이름·요일만 보냄 (주소·위치 제외)
  var jkey = String(c['조도읍면'] || '조도').replace('면', '');
  var jodoLoad = (me.role === '관리자' || me.name === c['선적담당자']) ? all.filter(function (t) { return t.eup.indexOf(jkey) >= 0; })
    .map(function (t) { return { name: t.name, eup: t.eup, days: t.days }; }) : [];
  var jn = {}; jodoLoad.forEach(function (t) { jn[t.name] = 1; });
  return {
    me: me,
    jodoLoad: jodoLoad,
    workers: me.role === '관리자' ? workers_().map(function (w) { return w.name; }) : [me.name],
    targets: mine,
    cancels: cancels_().filter(function (x) { return me.role === '관리자' || names[x.name] || jn[x.name]; }),
    ferry: ferry_(),
    cfg: c,
    orders: orders
  };
}

/* ================= 배달 현황 (식사캠 「배달기록」 탭 읽기) ================= */
function 배달현황(token, date) {
  var me = who_(token);
  date = String(date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜를 골라 주세요.');
  var sh = book_().getSheetByName('배달기록'), out = [];
  if (sh && sh.getLastRow() > 1) {
    var v = sh.getDataRange().getValues(), h = headIdx_(v[0]);
    var col = function (r, n) { return h[n] == null ? '' : r[h[n]]; };
    var mine = null;
    if (me.role !== '관리자') { mine = {}; targets_().forEach(function (t) { if (t.worker === me.name) mine[t.name] = 1; }); }
    for (var i = 1; i < v.length; i++) {
      var r = v[i], at = dstr_(col(r, '촬영일시'), 'yyyy-MM-dd HH:mm');
      var d = dstr_(col(r, '날짜')) || at.slice(0, 10);
      if (d !== date) continue;
      var name = String(col(r, '대상자')).trim(), w = String(col(r, '배달인력')).trim();
      if (!name) continue;
      if (mine && w !== me.name && !mine[name]) continue;
      var tm = at.length >= 16 ? at.slice(11, 16) : (col(r, '시간') instanceof Date ? '' : String(col(r, '시간')).trim());
      out.push({ name: name, worker: w, time: tm, lat: +col(r, '위도') || null, lng: +col(r, '경도') || null,
        acc: String(col(r, 'GPS정확도(m)')), mode: String(col(r, '선택방식')), photo: String(col(r, '사진')) });
    }
  }
  out.sort(function (a, b) { return a.time < b.time ? -1 : a.time > b.time ? 1 : 0; });
  return { date: date, records: out };
}

/* ================= 순서 ================= */
function 순서저장(token, worker, keys) {
  var me = who_(token);
  if (me.role !== '관리자' && me.name !== worker) throw new Error('자기 순서만 바꿀 수 있습니다.');
  if (!worker) throw new Error('담당자를 골라 주세요.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = tab_('order'), now = nowStr_();
    var birth = {}; targets_().forEach(function (t) { birth[t.name] = t.birth; });
    var rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues() : [];
    var keep = rows.filter(function (r) { return String(r[0]) !== worker; });
    var seen = {};
    (keys || []).forEach(function (k, i) {
      k = String(k); if (seen[k]) return; seen[k] = 1;
      keep.push([worker, i + 1, k, k === PORT_KEY ? '' : (birth[k] || ''), now]);
    });
    sh.getRange(2, 1, Math.max(rows.length, 1), 5).clearContent();
    if (keep.length) sh.getRange(2, 1, keep.length, 5).setValues(keep);
  } finally { lock.releaseLock(); }
  return { order: orders_()[worker] || [] };
}

/* ================= 취소 ================= */
function 취소등록(token, c) {
  var me = who_(token);
  var t = null; targets_().forEach(function (x) { if (x.name === c.name) t = x; });
  if (!t) throw new Error('대상자를 찾지 못했습니다: ' + c.name);
  if (me.role !== '관리자' && t.worker !== me.name) throw new Error('맡은 대상자만 취소할 수 있습니다.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date)) throw new Error('날짜가 올바르지 않습니다.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var id = 'C' + Utilities.formatDate(new Date(), TZ, 'yyMMddHHmmss') + Math.floor(Math.random() * 90 + 10);
    tab_('cancel').appendRow([id, c.date, t.name, t.birth, Math.max(1, +c.count || 1), c.reason || '', c.memo || '',
      c.by || (me.role === '관리자' ? '관리자' : me.name), nowStr_(), '취소', me.name]);
  } finally { lock.releaseLock(); }
  return { cancels: 불러오기(token).cancels };
}

function 취소되돌리기(token, id) {
  var me = who_(token);
  var sh = tab_('cancel'), n = sh.getLastRow() - 1;
  if (n < 1) throw new Error('취소 기록이 없습니다.');
  var ids = sh.getRange(2, 1, n, 1).getValues();
  for (var i = 0; i < n; i++) if (String(ids[i][0]) === String(id)) {
    sh.getRange(i + 2, 10, 1, 2).setValues([['복구', me.name + ' ' + nowStr_()]]);
    return { cancels: 불러오기(token).cancels };
  }
  throw new Error('취소 기록을 찾지 못했습니다.');
}

/* ================= 관리 ================= */
function 배정저장(token, map) {
  who_(token, true);
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = book_().getSheetByName('대상자'), h = targetHead_(sh, true);
    var v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
    for (var i = 1; i < v.length; i++) {
      var name = String(v[i][h['이름']]).trim();
      if (name && Object.prototype.hasOwnProperty.call(map || {}, name)) sh.getRange(i + 1, h['배달담당'] + 1).setValue(map[name]);
    }
  } finally { lock.releaseLock(); }
  return { targets: targets_() };
}

/**
 * 위도·경도가 빈 대상자를 주소로 찾아 「주소위치」 탭에 적습니다.
 * 대상자 탭의 위도·경도는 비워 둡니다: 식사캠 앱이 그 집에서 처음 사진을 찍을 때 실제 위치를 채우기 때문입니다.
 */
function 위치채우기(token) {
  who_(token, true);
  var all = targets_(), need = all.filter(function (t) { return !t.lat || !t.lng; });
  var geo = Maps.newGeocoder().setRegion('kr').setLanguage('ko');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  var filled = 0, failed = [];
  try {
    var sh = tab_('geo'), rows = geoRows_(sh), now = nowStr_();
    need.forEach(function (t) {
      var addr = String(t.addr || '').trim();
      if (!addr) { failed.push(t.name); return; }
      if (addr.indexOf('진도') < 0) addr = '전라남도 진도군 ' + addr;
      var g = null;
      try { g = geo.geocode(addr); } catch (e) { g = null; }
      var loc = g && g.status === 'OK' && g.results[0] && g.results[0].geometry.location;
      // 진도군(조도 포함) 범위 밖이면 잘못 찾은 것으로 봄
      if (!loc || loc.lat < 34.1 || loc.lat > 34.7 || loc.lng < 125.8 || loc.lng > 126.5) { failed.push(t.name); return; }
      var r = findGeo_(rows, t);
      if (!r) { r = { v: [t.name, t.birth, '', '', '', ''] }; rows.push(r); }
      r.v[2] = loc.lat; r.v[3] = loc.lng; r.v[4] = addr; r.v[5] = now;
      filled++;
      Utilities.sleep(150);
    });
    var n = sh.getLastRow() - 1;
    if (n > 0) sh.getRange(2, 1, n, 6).clearContent();
    if (rows.length) {
      sh.getRange(2, 2, rows.length, 1).setNumberFormat('@');
      sh.getRange(2, 1, rows.length, 6).setValues(rows.map(function (r) { return r.v; }));
    }
  } finally { lock.releaseLock(); }
  return { targets: targets_(), filled: filled, failed: failed };
}

function geoRows_(sh) {
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 6).getValues().map(function (v) { v[1] = dstr_(v[1]); return { v: v }; });
}

/** 이름이 「이름(읍면)」으로 바뀌어도 생년월일과 앞 이름으로 다시 찾습니다. */
function findGeo_(rows, t) {
  var base = t.name.replace(/\(.*\)$/, '');
  for (var i = 0; i < rows.length; i++) if (String(rows[i].v[0]) === t.name) return rows[i];
  if (t.birth) for (var j = 0; j < rows.length; j++) {
    if (rows[j].v[1] === t.birth && String(rows[j].v[0]).replace(/\(.*\)$/, '') === base) return rows[j];
  }
  return null;
}

/** 주소 하나를 위도·경도로 바꿉니다 (설정의 출발지 찾기용). */
function 주소좌표(token, addr) {
  who_(token, true);
  addr = String(addr || '').trim();
  if (!addr) throw new Error('주소를 넣어 주세요.');
  if (addr.indexOf('진도') < 0) addr = '전라남도 진도군 ' + addr;
  var g = Maps.newGeocoder().setRegion('kr').setLanguage('ko').geocode(addr);
  var r = g && g.status === 'OK' && g.results[0];
  if (!r) throw new Error('주소로 위치를 찾지 못했습니다: ' + addr);
  return { lat: r.geometry.location.lat, lng: r.geometry.location.lng, found: r.formatted_address };
}

function 배시간저장(token, list) {
  who_(token, true);
  var sh = tab_('ferry'), n = sh.getLastRow() - 1;
  if (n > 0) sh.getRange(2, 1, n, 5).clearContent();
  var rows = (list || []).filter(function (f) { return /^\d{1,2}:\d{2}$/.test(f.time); }).map(function (f) {
    return [f.season === '하절기' ? '하절기' : '동절기', f.dir === '조도→진도항' ? '조도→진도항' : '진도항→조도', f.time, f.ship || '', f.note || ''];
  });
  sh.getRange('C:C').setNumberFormat('@');
  if (rows.length) sh.getRange(2, 1, rows.length, 5).setValues(rows);
  return { ferry: ferry_() };
}

function 설정저장(token, o) {
  who_(token, true);
  if (o && o['관리자PIN'] && !/^\d{4,8}$/.test(o['관리자PIN'])) throw new Error('관리자 PIN은 숫자 4~8자리로 넣어 주세요.');
  setCfg_(o || {});
  var c = cfg_(); delete c['관리자PIN'];
  return { cfg: c };
}

/* ================= 읽기 도우미 ================= */
function book_() { return SpreadsheetApp.openById(SHEET_ID); }

function tab_(k) {
  var ss = book_(), def = TABS[k], sh = ss.getSheetByName(def.name);
  if (!sh) {
    sh = ss.insertSheet(def.name);
    sh.getRange(1, 1, 1, def.head.length).setValues([def.head]).setFontWeight('bold').setBackground('#dbe5ec');
    sh.setFrozenRows(1);
    if (k === 'ferry') sh.getRange('C:C').setNumberFormat('@');
    if (k === 'cancel') sh.getRange('B:B').setNumberFormat('@');
  }
  return sh;
}

function headIdx_(head) { var m = {}; head.forEach(function (h, i) { m[String(h).trim()] = i; }); return m; }

function dstr_(v, fmt) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, fmt || 'yyyy-MM-dd');
  return String(v == null ? '' : v).trim();
}

/** 「대상자」 탭 머리글 위치. make=true면 「배달담당」 열이 없을 때 맨 끝에 만듭니다. */
function targetHead_(sh, make) {
  if (!sh) throw new Error('대상자 탭이 없습니다.');
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], h = headIdx_(head);
  if (h['이름'] == null) throw new Error('대상자 탭 1행에 「이름」 열이 없습니다.');
  if (make && h['배달담당'] == null) {
    var c = head.length + 1;
    sh.getRange(1, c).setValue('배달담당').setFontWeight('bold');
    h['배달담당'] = c - 1;
  }
  return h;
}

/** 식사캠 「대상자」 탭을 읽어 대상자 목록을 만듭니다. 담당은 「배달담당」 열. */
function targets_() {
  var ss = book_(), sh = ss.getSheetByName('대상자');
  if (!sh || sh.getLastRow() < 2) return [];
  var v = sh.getDataRange().getValues(), h = headIdx_(v[0]);
  function col(r, name) { return h[name] == null ? '' : r[h[name]]; }
  var geoRows = geoRows_(tab_('geo'));
  var out = [];
  for (var i = 1; i < v.length; i++) {
    var r = v[i], name = String(col(r, '이름')).trim();
    if (!name) continue;
    var dayTxt = String(col(r, '제공요일'));
    out.push({
      name: name,
      birth: dstr_(col(r, '생년월일')),
      eup: String(col(r, '읍면')).trim(),
      addr: String(col(r, '주소')).trim(),
      lat: +col(r, '위도') || null,
      lng: +col(r, '경도') || null,
      days: { '화': dayTxt.indexOf('화') >= 0 ? 1 : 0, '목': dayTxt.indexOf('목') >= 0 ? 1 : 0, '금': dayTxt.indexOf('금') >= 0 ? 1 : 0 },
      worker: String(col(r, '배달담당')).trim(),
      pos: '사진'
    });
    var t = out[out.length - 1];
    if (!t.lat || !t.lng) {
      var gr = findGeo_(geoRows, t);
      if (gr && +gr.v[2] && +gr.v[3]) { t.lat = +gr.v[2]; t.lng = +gr.v[3]; t.pos = '주소'; } else t.pos = '';
    }
  }
  return out;
}

function workers_() {
  var sh = book_().getSheetByName('배달인력');
  if (!sh || sh.getLastRow() < 2) return [];
  var v = sh.getDataRange().getValues(), h = headIdx_(v[0]);
  var ni = h['이름'] != null ? h['이름'] : 0, pi = h['PIN'] != null ? h['PIN'] : 1;
  var out = [];
  for (var i = 1; i < v.length; i++) {
    var n = String(v[i][ni]).trim(); if (!n) continue;
    out.push({ name: n, pin: String(v[i][pi]).trim() });
  }
  return out;
}

function orders_() {
  var sh = tab_('order'), n = sh.getLastRow() - 1, m = {};
  if (n < 1) return m;
  var names = {}, byBirth = {};
  targets_().forEach(function (t) { names[t.name] = 1; if (t.birth) byBirth[t.birth + '|' + t.name.replace(/\(.*\)$/, '')] = t.name; });
  sh.getRange(2, 1, n, 4).getValues()
    .sort(function (a, b) { return (+a[1]) - (+b[1]); })
    .forEach(function (r) {
      var w = String(r[0]).trim(), k = String(r[2]).trim(); if (!w || !k) return;
      if (k !== PORT_KEY && !names[k]) { // 이름이 바뀐 경우
        var alt = byBirth[dstr_(r[3]) + '|' + k.replace(/\(.*\)$/, '')]; if (alt) k = alt;
      }
      (m[w] = m[w] || []).push(k);
    });
  return m;
}

function cancels_() {
  var sh = tab_('cancel'), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 11).getValues().filter(function (r) { return r[0]; }).map(function (r) {
    return { id: String(r[0]), date: dstr_(r[1]), name: String(r[2]), count: +r[4] || 1, reason: String(r[5]), memo: String(r[6]),
      by: String(r[7]), at: dstr_(r[8], 'yyyy-MM-dd HH:mm'), state: String(r[9]) === '복구' ? '복구' : '' };
  });
}

function ferry_() {
  var sh = tab_('ferry'), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 5).getValues().filter(function (r) { return r[2] !== ''; }).map(function (r) {
    var t = r[2] instanceof Date ? Utilities.formatDate(r[2], TZ, 'HH:mm') : String(r[2]).trim();
    if (/^\d:\d{2}$/.test(t)) t = '0' + t;
    return { season: String(r[0]).trim(), dir: String(r[1]).trim() || '진도항→조도', time: t, ship: String(r[3]), note: String(r[4]) };
  });
}

function cfg_() {
  var sh = tab_('cfg'), n = sh.getLastRow() - 1, c = {};
  CFG_DEFAULT.forEach(function (d) { c[d[0]] = d[1]; });
  if (n > 0) sh.getRange(2, 1, n, 2).getValues().forEach(function (r) {
    var k = String(r[0]).trim(); if (!k) return;
    c[k] = r[1] instanceof Date ? Utilities.formatDate(r[1], TZ, 'MM-dd') : String(r[1]).trim();
  });
  return c;
}

function setCfg_(o) {
  var sh = tab_('cfg'), n = sh.getLastRow() - 1;
  var rows = n > 0 ? sh.getRange(2, 1, n, 1).getValues().map(function (r) { return String(r[0]).trim(); }) : [];
  Object.keys(o).forEach(function (k) {
    var i = rows.indexOf(k);
    if (i >= 0) sh.getRange(i + 2, 2).setNumberFormat('@').setValue(String(o[k]));
    else { sh.appendRow([k, '', '']); sh.getRange(sh.getLastRow(), 2).setNumberFormat('@').setValue(String(o[k])); rows.push(k); }
  });
}

function readOldCfg_(ss) {
  var sh = ss.getSheetByName('설정'), c = {};
  if (!sh || sh.getLastRow() < 2) return c;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) { c[String(r[0]).trim()] = String(r[1]).trim(); });
  return c;
}

function nowStr_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }
