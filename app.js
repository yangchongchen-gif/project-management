'use strict';
/* =====================================================================
   Label Tool Web — project manager / rack elevation (web version).
   Data store, Drive file and rules are IDENTICAL to the desktop tool
   (see core.js, ported from desktop app.js + drive-core.js).
   ===================================================================== */

/* ==================== CONFIG — set the web OAuth client ID here ====================
   Create a "Web application" OAuth client in the SAME Google Cloud project as the
   desktop app, add this site's origin under "Authorized JavaScript origins", and
   paste its Client ID below. The web sign-in flow uses ONLY this public Client ID
   (no client secret is used or needed in the browser). */
var WEB_APP_VERSION = '2.0.0-split-v3181';
var WEB_GOOGLE_CLIENT_ID = '415609395129-a66nrfs5eqfnk9ckkcdvv1d9ulbc5buq.apps.googleusercontent.com';

var C = window.LTCore;
var DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive openid email';
var LS_STORE = 'labelTool.projects.v1';            // same key as desktop
var LS_BACKUPS = 'labelTool.projects.backups.v1';  // same key as desktop
var LS_LANG = 'labelTool.lang';                    // same key as desktop
var LS_META = 'labelTool.web.meta.v1';
var SS_TOKEN = 'labelTool.web.token';
var LANGS = ['zh', 'en', 'ar', 'ko', 'ja', 'es'];

/* ---------------- i18n ---------------- */
var DICTS = {};
LANGS.forEach(function (lg) {
  DICTS[lg] = Object.assign({}, (window.I18N_SUBSET || {})[lg] || {}, (window.WEB_I18N || {})[lg] || {});
});
var uiLang = 'zh';
try { var sl = localStorage.getItem(LS_LANG); if (sl && DICTS[sl]) uiLang = sl; } catch (e) { /* ignore */ }
function dictFor(lg) { return DICTS[lg] || DICTS.zh; }
function t(key, params) {
  var s = dictFor(uiLang)[key];
  if (s == null) s = dictFor('zh')[key];
  if (s == null) return key;
  s = String(s);
  if (params) Object.keys(params).forEach(function (k) { s = s.split('{' + k + '}').join(String(params[k])); });
  return s;
}
var pqLang = 'en';
try { pqLang = localStorage.getItem('labelTool.web.pqLang') || 'en'; if (!DICTS[pqLang]) pqLang = 'en'; } catch (e) { /* ignore */ }
function pqT(key, params) {
  var s = dictFor(pqLang)[key];
  if (s == null) s = dictFor('zh')[key];
  if (s == null) return key;
  s = String(s);
  if (params) Object.keys(params).forEach(function (k) { s = s.split('{' + k + '}').join(String(params[k])); });
  return s;
}
function setLang(lg) {
  if (!DICTS[lg]) return;
  uiLang = lg;
  try { localStorage.setItem(LS_LANG, lg); } catch (e) { /* ignore */ }
  applyLangChrome();
  rerender();
}
function applyLangChrome() {
  document.documentElement.lang = uiLang === 'zh' ? 'zh-CN' : uiLang;
  document.documentElement.dir = uiLang === 'ar' ? 'rtl' : 'ltr';
  ['loginLangSel', 'setLangSel'].forEach(function (id) {
    var s2 = document.getElementById(id); if (s2) s2.value = uiLang;
  });
  var ll = document.getElementById('langLabel'); if (ll) ll.textContent = t('langLabel');
  var sw = document.getElementById('switchDsBtn'); if (sw) sw.textContent = t('webSwitchDataset');
  var so = document.getElementById('signOutBtn'); if (so) so.textContent = t('webSignOut');
  var bt = document.getElementById('brandTitle'); if (bt) bt.textContent = t('appTitle');
  applyRailLabels();
  updateRailSync();
}
function langOptionsHtml() {
  var names = { zh: '中文', en: 'English', ar: 'العربية', ko: '한국어', ja: '日本語', es: 'Español' };
  return LANGS.map(function (lg) {
    return '<option value="' + lg + '"' + (lg === uiLang ? ' selected' : '') + '>' + names[lg] + '</option>';
  }).join('');
}

/* ---------------- tiny DOM helpers ---------------- */
function $(id) { return document.getElementById(id); }
function esc(s) { return C.esc(s); }
var toastTimer = null;
function fmtSettled(stamp) {
  var v = String(stamp || '');
  if (v.length >= 16) return v.slice(5, 7) + '/' + v.slice(8, 10) + ' ' + v.slice(11, 16);
  return v;
}
function localDateTimeStr() {
  var d = new Date(), p2 = function (n) { return (n < 10 ? '0' : '') + n; };
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + 'T' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
}
function toast(msg, isErr) {
  var box = $('toast');
  box.textContent = msg;
  box.className = 'toast' + (isErr ? ' err' : '');
  box.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { box.hidden = true; }, 3400);
}
function openModal(html, wide) {
  var back = $('modalBack'), box = $('modalBox');
  box.className = 'modal' + (wide ? ' wide' : '');
  box.innerHTML = html;
  back.hidden = false;
  return box;
}
function closeModal() { $('modalBack').hidden = true; $('modalBox').innerHTML = ''; }
function modalHead(title) {
  return '<button type="button" class="btn ghost sm mclose" data-close="1">✕</button><h2>' + esc(title) + '</h2>';
}
function downloadBlob(name, blob) {
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
}
function downloadText(name, text, mime) {
  downloadBlob(name, new Blob([text], { type: mime || 'application/json;charset=utf-8' }));
}
function safeFileName(s) { return String(s || '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'export'; }

/* ---------------- app state ---------------- */
var S = {
  readOnly: false,
  localMode: /[?&]local=1(&|$)/.test(location.search),
  store: null,            // { activeId, projects: [{id,name,data,boardStatus}] }
  meta: loadMeta(),
  syncStatus: 'not-connected',
  email: '',
  accessToken: '',
  tokenClient: null,
  screen: { name: 'boot' },   // current screen descriptor
  roomSel: {},                // room screen: rackName -> true
  fpView: 'plan',             // room screen: 'plan' (floor plan, default) | 'racks'
  fpSel: {},                  // floor plan: cellName -> true
  fpAnchor: null,             // floor plan: anchor cell for Shift-range select
  pq: null,                   // port query state
  pushTimer: null, retryTimer: null, retryAttempt: 0,
  selectedCardId: null,
  boardMonth: 'all',
  selectedRoomCardId: null
};
function loadMeta() {
  try { return JSON.parse(localStorage.getItem(LS_META) || '{}') || {}; } catch (e) { return {}; }
}
function saveMeta() { try { localStorage.setItem(LS_META, JSON.stringify(S.meta)); } catch (e) { /* ignore */ } }
function proj() {
  if (!S.store) return null;
  for (var i = 0; i < S.store.projects.length; i++) if (S.store.projects[i].id === S.store.activeId) return S.store.projects[i];
  return S.store.projects[0] || null;
}
function data() { var p = proj(); return p ? p.data : null; }
function defaultStore() {
  var d = C.normalizeData(C.emptyData(), t('elevDefaultSite'));
  return { activeId: 'proj-main', projects: [{ id: 'proj-main', name: t('projDefaultName'), data: d, boardStatus: 'backlog' }] };
}
function loadLocalMirror() {
  try {
    var raw = localStorage.getItem(LS_STORE);
    if (raw) {
      var s = C.normalizeStore(JSON.parse(raw), t('projDefaultName'), t('elevDefaultSite'));
      if (s) return s;
    }
  } catch (e) { /* ignore */ }
  return null;
}
function writeLocalMirror() {
  try { localStorage.setItem(LS_STORE, JSON.stringify(S.store)); } catch (e) { /* ignore */ }
}
function backupNow(reason) {
  if (!S.store) return;
  var list = [];
  try { list = JSON.parse(localStorage.getItem(LS_BACKUPS) || '[]'); if (!Array.isArray(list)) list = []; } catch (e) { list = []; }
  list.unshift({ ts: Date.now(), reason: reason || '', store: C.clone(S.store) });
  list = list.slice(0, 5);
  try { localStorage.setItem(LS_BACKUPS, JSON.stringify(list)); } catch (e) { /* ignore */ }
}
function listBackups() {
  try { var l = JSON.parse(localStorage.getItem(LS_BACKUPS) || '[]'); return Array.isArray(l) ? l : []; } catch (e) { return []; }
}
function isRO() { return !!S.readOnly; }
function applyRoBadge() {
  var b = $('roBadge');
  if (b) { b.hidden = !isRO(); b.textContent = isRO() ? t('webReadOnly') : ''; }
  updateRailSync();
}
/* Dataset-level read-only detection: the LabelTool folder's
   capabilities.canEdit is the signal. Re-checked on every dataset open. */
function checkReadOnly() {
  if (S.localMode || !S.meta.folderId) { S.readOnly = !!S.meta.readOnly; applyRoBadge(); return Promise.resolve(); }
  return driveGetMeta(S.meta.folderId).then(function (fm) {
    S.readOnly = !!(fm && fm.capabilities && fm.capabilities.canEdit === false);
    S.meta.readOnly = S.readOnly; saveMeta(); applyRoBadge();
  }).catch(function () { S.readOnly = !!S.meta.readOnly; applyRoBadge(); });
}
/* Every data mutation funnels through here: persist locally + schedule a Drive push. */
function saveStore() {
  writeLocalMirror();
  /* No-op saves (auto backfills, re-renders) must not bump localModifiedAt:
     it decides sync conflicts, and a trivial save made the stale side win
     over the other app's dragged board status / floor plan. */
  var h = C.hashContent(JSON.stringify(S.store));
  if (h === S.meta.lastLocalHash) return;
  S.meta.lastLocalHash = h;
  S.meta.localModifiedAt = Date.now();
  saveMeta();
  schedulePush();
}

/* ---------------- sync status UI ---------------- */
var SYNC_TEXT_KEY = {
  'not-connected': 'driveNotConnected', 'synced': 'driveStatusSynced', 'syncing': 'driveStatusSyncing',
  'offline-pending': 'driveStatusOffline', 'reauth-needed': 'driveStatusReauth', 'error': 'driveStatusError'
};
function setSyncStatus(st) {
  S.syncStatus = st;
  var dot = $('syncDot'), txt = $('syncText');
  if (dot) dot.className = 'dot ' + st;
  if (txt) txt.textContent = S.localMode ? t('webSyncLocal') : t(SYNC_TEXT_KEY[st] || 'driveNotConnected');
  var acct = $('acctBox');
  if (acct) acct.textContent = S.email ? t('webSignedInAs', { email: S.email }) : '';
  updateRailSync();
}

/* ---------------- left icon rail (main screens) ----------------
   Slim fixed rail on the left edge: board / project overview / port query /
   summary / settlement / sync status, with Settings pinned to the bottom.
   The language switcher lives in the Settings panel (and on the login
   screen pre-login) — there is no standalone header selector anymore. */
var RAIL_ACTIVE = { board: 'railBoard', project: 'railProject', room: 'railProject', pq: 'railPq', summary: 'railSummary', settle: 'railSettle' };
function applyRailLabels() {
  var map = { railBoard: 'boardTitle', railProject: 'webProjectOverview', railPq: 'webPortQuery', railSummary: 'webSummary', railSettle: 'webSettle', railSignOut: 'webSignOut', railSettings: 'webSettings' };
  Object.keys(map).forEach(function (id) {
    var b = $(id); if (!b) return;
    var s = t(map[id]);
    b.title = s;
    b.setAttribute('aria-label', s);
  });
}
function railSyncLabel() {
  if (isRO()) return t('webReadOnly');
  return S.localMode ? t('webSyncLocal') : t(SYNC_TEXT_KEY[S.syncStatus] || 'driveNotConnected');
}
function updateRailSync() {
  var btn = $('railSync'); if (!btn) return;
  var label = railSyncLabel();
  btn.title = label;
  btn.setAttribute('aria-label', label);
  var dot = $('railSyncDot');
  if (dot) dot.className = 'rdot dot ' + (isRO() ? 'ro' : S.syncStatus);
  btn.classList.toggle('spinning', !isRO() && S.syncStatus === 'syncing');
}
function syncRail() {
  var rail = $('rail'); if (!rail) return;
  var n = S.screen && S.screen.name;
  var on = !!RAIL_ACTIVE[n];
  rail.hidden = !on;
  document.body.classList.toggle('has-rail', on);
  if (!on) return;
  ['railBoard', 'railProject', 'railPq', 'railSummary', 'railSettle'].forEach(function (id) {
    var b = $(id); if (b) b.classList.toggle('active', RAIL_ACTIVE[n] === id);
  });
  var rso = $('railSignOut'); if (rso) rso.hidden = !!S.localMode;
  applyRailLabels();
  updateRailSync();
}
function railGoProject() {
  if (!S.store || !proj()) { renderBoard(); return; }
  renderProject();
}
function railGoPq() {
  if (!S.store || !proj()) { renderBoard(); return; }
  var roomId = null;
  if (S.screen.name === 'room' && S.screen.roomId) roomId = S.screen.roomId;
  else if (S.screen.name === 'pq' && S.pq && S.pq.roomId) roomId = S.pq.roomId;
  if (roomId) { enterRoomPq(S.store.activeId, roomId); return; }
  S.pq = { stage: 'site', siteId: null, roomId: null, q: '' };
  renderPortQuery();
}
function railGoSummary() {
  if (!S.store || !proj()) { renderBoard(); return; }
  S.screen = { name: 'summary' };
  renderSummary();
}
function railGoSettle() {
  if (!S.store || !proj()) { renderBoard(); return; }
  if (S.settleF) S.settleF.month = '';
  S.settleMode = 'month';
  S.screen = { name: 'settle' };
  renderSettle();
}
function railSyncClick() {
  if (isRO()) { toast(t('webReadOnly')); return; }
  if (S.localMode) { toast(t('webSyncLocal')); return; }
  pushNow();
}
function openSettingsPanel() {
  var d0 = data();
  var fmtCount = d0 && d0.maps ? Object.keys(d0.maps).length : 0;
  var html = modalHead(t('webSettings'))
    + '<div class="frow"><label>' + esc(t('langLabel')) + '</label>'
    + '<select id="setLangSel" class="langsel">' + langOptionsHtml() + '</select></div>'
    + '<div class="frow"><label>' + esc(t('webFmtLib')) + '</label>'
    + '<button type="button" class="btn ghost" id="setFmtLib">' + esc(t('webFmtLib')) + '（' + fmtCount + '）</button></div>'
    + (S.email ? '<p class="hint">' + esc(t('webSignedInAs', { email: S.email })) + '</p>' : '')
    + '<p class="hint">' + esc(railSyncLabel()) + '</p>';
  openModal(html);
  var sel = $('setLangSel');
  if (sel) sel.addEventListener('change', function () { setLang(this.value); openSettingsPanel(); });
  var fb = $('setFmtLib');
  if (fb) fb.addEventListener('click', openFormatLib);
}
/* ---- format library （格式库）: saved import mappings, view + delete ----
   Entries live in data.maps: 'fp:<fingerprint>' (header-format library)
   plus legacy sheet-name keys. Editing a mapping stays in the import
   wizard (change the columns, confirm, and it is re-saved). */
function colLetterOf(i) {
  var s = '', n = i + 1;
  while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function fmtMapSummary(m) {
  var names = { rack: t('elevFldRack'), ru: t('elevFldRu'), model: t('elevFldModel'), height: t('elevFldHeight'), room: t('elevFldRoom'), set: t('elevFldSet') };
  ['eth0', 'eth1', 'bmc'].forEach(function (ep) { names[ep + 'Rack'] = ep.toUpperCase() + '·' + t('elevFldRack'); names[ep + 'Ru'] = ep.toUpperCase() + '·' + t('elevFldRu'); names[ep + 'Port'] = ep.toUpperCase() + '·' + t('elevFldPort'); });
  ['psu1', 'psu2', 'psu3', 'psu4', 'psu5', 'psu6'].forEach(function (f) { names[f + 'Rack'] = f.toUpperCase() + '·' + t('elevFldRack'); names[f + 'Rpdu'] = f.toUpperCase() + '·RPDU'; names[f + 'Port'] = f.toUpperCase() + '·' + t('elevFldPort'); });
  var order = ['rack', 'ru', 'model', 'height', 'room', 'set', 'eth0Rack', 'eth0Ru', 'eth0Port', 'eth1Rack', 'eth1Ru', 'eth1Port', 'bmcRack', 'bmcRu', 'bmcPort', 'psu1Rack', 'psu1Rpdu', 'psu1Port', 'psu2Rack', 'psu2Rpdu', 'psu2Port', 'psu3Rack', 'psu3Rpdu', 'psu3Port', 'psu4Rack', 'psu4Rpdu', 'psu4Port', 'psu5Rack', 'psu5Rpdu', 'psu5Port', 'psu6Rack', 'psu6Rpdu', 'psu6Port'];
  return order.filter(function (k) { return m[k] >= 0; }).map(function (k) { return names[k] + '=' + colLetterOf(m[k]); }).join(' · ');
}
function fmtEntryTitle(k) {
  return k.indexOf('fp:') === 0 ? t('webFmtFp') + ' ' + k.slice(3, 11) + '…' : t('webFmtSheet') + '：' + k;
}
function openFormatLib() {
  var d = data();
  var maps = (d && d.maps) || {};
  var keys = Object.keys(maps).sort(function (a, b) {
    var fa = a.indexOf('fp:') === 0 ? 0 : 1, fb = b.indexOf('fp:') === 0 ? 0 : 1;
    return fa - fb || (a < b ? -1 : 1);
  });
  var ro = isRO();
  var rows = keys.map(function (k) {
    return '<div class="card" style="margin-bottom:8px"><span class="ttl">' + esc(fmtEntryTitle(k)) + '</span>'
      + '<div class="meta">' + esc(fmtMapSummary(maps[k])) + '</div>'
      + (ro ? '' : '<div style="margin-top:6px"><button type="button" class="btn ghost" data-fmdel="' + esc(k) + '">' + esc(t('deleteBtn')) + '</button></div>')
      + '</div>';
  }).join('');
  var box = openModal(modalHead(t('webFmtLib'))
    + (keys.length ? rows : '<p class="hint">' + esc(t('webFmtLibEmpty')) + '</p>')
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button></div>', true);
  box.querySelectorAll('[data-fmdel]').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-fmdel');
      confirmModal(t('deleteBtn'), t('webConfirmDelete', { name: fmtEntryTitle(k) }), t('deleteBtn'), function () {
        var dd = data();
        if (dd && dd.maps) delete dd.maps[k];
        saveStore();
        openFormatLib();
      });
    });
  });
}
function wireRail() {
  var on = function (id, fn) { var b = $(id); if (b) b.addEventListener('click', fn); };
  on('railBoard', function () { renderBoard(); });
  on('railProject', railGoProject);
  on('railPq', railGoPq);
  on('railSummary', railGoSummary);
  on('railSettle', railGoSettle);
  on('railSync', railSyncClick);
  on('railSignOut', signOut);
  on('railSettings', openSettingsPanel);
}

/* ---------------- Google sign-in (GIS token client) ---------------- */
function gisReady() { return !!(window.google && google.accounts && google.accounts.oauth2); }
function getStoredToken() {
  try {
    var o = JSON.parse(localStorage.getItem(SS_TOKEN) || 'null');
    if (o && o.token && o.exp > Date.now() + 30000) return o.token;
  } catch (e) { /* ignore */ }
  return '';
}
function storeToken(token, expiresInSec) {
  try { localStorage.setItem(SS_TOKEN, JSON.stringify({ token: token, exp: Date.now() + (expiresInSec || 3000) * 1000 })); } catch (e) { /* ignore */ }
}
function clearStoredToken() { try { localStorage.removeItem(SS_TOKEN); } catch (e) { /* ignore */ } }
function ensureTokenClient() {
  if (S.tokenClient || !gisReady() || !WEB_GOOGLE_CLIENT_ID) return S.tokenClient;
  S.tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: WEB_GOOGLE_CLIENT_ID,
    scope: DRIVE_SCOPE,
    callback: function (resp) {
      if (resp && resp.access_token) {
        S.accessToken = resp.access_token;
        storeToken(resp.access_token, parseInt(resp.expires_in, 10) || 3000);
        onSignedIn();
      } else {
        setSyncStatus('reauth-needed');
        renderLogin(resp && resp.error ? String(resp.error) : '');
      }
    },
    error_callback: function () { setSyncStatus('reauth-needed'); renderLogin(''); }
  });
  return S.tokenClient;
}
function requestToken(interactive) {
  var tc = ensureTokenClient();
  if (!tc) { renderLogin(''); return; }
  var opts = { prompt: '' };
  if (S.meta && S.meta.email) opts.hint = S.meta.email;
  tc.requestAccessToken(opts);
}
function signOut() {
  var tok = S.accessToken || getStoredToken();
  if (tok && gisReady() && google.accounts.oauth2.revoke) {
    try { google.accounts.oauth2.revoke(tok, function () { /* done */ }); } catch (e) { /* ignore */ }
  }
  S.accessToken = ''; S.email = '';
  clearStoredToken();
  delete S.meta.fileId; delete S.meta.folderId; delete S.meta.datasetLabel;
  delete S.meta.lastSyncHash; delete S.meta.lastSyncRemoteModifiedAt;
  saveMeta();
  setSyncStatus('not-connected');
  $('switchDsBtn').hidden = true; $('signOutBtn').hidden = true;
  renderLogin('');
  toast(t('driveDisconnectedToast'));
}

/* ---------------- Drive REST ---------------- */
function driveFetch(path, opts) {
  opts = opts || {};
  var headers = Object.assign({}, opts.headers || {}, { Authorization: 'Bearer ' + S.accessToken });
  return fetch('https://www.googleapis.com' + path, Object.assign({}, opts, { headers: headers })).then(function (res) {
    if (res.status === 401) { setSyncStatus('reauth-needed'); var e = new Error('401'); e.reauth = true; throw e; }
    if (!res.ok) return res.text().then(function (tx) { throw new Error('Drive HTTP ' + res.status + ': ' + tx.slice(0, 200)); });
    return res;
  });
}
function driveJson(path, opts) { return driveFetch(path, opts).then(function (r) { return r.json(); }); }
function driveList(q, fields) {
  var url = '/drive/v3/files?q=' + encodeURIComponent(q) + '&fields=' + encodeURIComponent(fields || 'files(id,name,mimeType,modifiedTime,shared,ownedByMe,owners(displayName,emailAddress),parents)') + '&spaces=drive&pageSize=100';
  return driveJson(url).then(function (r) { return r.files || []; });
}
function driveDownload(fileId) {
  return driveFetch('/drive/v3/files/' + encodeURIComponent(fileId) + '?alt=media').then(function (r) { return r.text(); });
}
function driveGetMeta(fileId) {
  return driveJson('/drive/v3/files/' + encodeURIComponent(fileId) + '?fields=id,name,modifiedTime,parents,shared,ownedByMe,owners(displayName,emailAddress),capabilities(canEdit)');
}
function driveUploadMultipart(metadata, contentText, existingId) {
  /* Drive forbids the parents field in update (PATCH) requests — sending it
     fails every update with HTTP 403. Strip it when updating an existing file. */
  var meta = metadata;
  if (existingId) { meta = Object.assign({}, metadata); delete meta.parents; }
  var boundary = 'ltweb' + Date.now().toString(36);
  var head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n'
    + '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n';
  var tail = '\r\n--' + boundary + '--';
  var body = new Blob([head, contentText, tail], { type: 'multipart/related; boundary=' + boundary });
  var path = existingId
    ? '/upload/drive/v3/files/' + encodeURIComponent(existingId) + '?uploadType=multipart&fields=id,modifiedTime'
    : '/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime';
  return driveFetch(path, { method: existingId ? 'PATCH' : 'POST', body: body, headers: { 'Content-Type': 'multipart/related; boundary=' + boundary } })
    .then(function (r) { return r.json(); });
}
function driveUploadBlob(metadata, blob) {
  var boundary = 'ltweb' + Date.now().toString(36);
  var head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(metadata) + '\r\n'
    + '--' + boundary + '\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n';
  var tail = '\r\n--' + boundary + '--';
  var body = new Blob([head, blob, tail], { type: 'multipart/related; boundary=' + boundary });
  return driveFetch('/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime', { method: 'POST', body: body, headers: { 'Content-Type': 'multipart/related; boundary=' + boundary } })
    .then(function (r) { return r.json(); });
}
function driveCreateFolder() {
  return driveJson('/drive/v3/files?fields=id', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: C.DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' })
  }).then(function (r) { return r.id; });
}
function fetchEmail() {
  return driveJson('/drive/v3/about?fields=user(displayName,emailAddress)').then(function (r) {
    if (r && r.user && r.user.emailAddress) { S.email = r.user.emailAddress; S.meta.email = S.email; saveMeta(); setSyncStatus(S.syncStatus); }
  }).catch(function () { /* email is display-only */ });
}

/* ---------------- dataset discovery ---------------- */
function discoverDatasets() {
  var folderQ = "name='" + C.DRIVE_FOLDER_NAME + "' and mimeType='application/vnd.google-apps.folder' and trashed=false";
  var fileQ = "name='" + C.DRIVE_FILE_NAME + "' and trashed=false";
  var fields = 'files(id,name,mimeType,modifiedTime,shared,ownedByMe,owners(displayName,emailAddress),parents)';
  return Promise.all([
    driveList(folderQ, fields), driveList(folderQ + ' and sharedWithMe=true', fields),
    driveList(fileQ, fields), driveList(fileQ + ' and sharedWithMe=true', fields)
  ]).then(function (rs) {
    var folders = {}, files = {};
    rs[0].concat(rs[1]).forEach(function (f) { folders[f.id] = f; });
    rs[2].concat(rs[3]).forEach(function (f) { files[f.id] = f; });
    // files inside discovered folders that the by-name search may have missed
    var extra = Object.keys(folders).map(function (fid) {
      return driveList("'" + fid + "' in parents and name='" + C.DRIVE_FILE_NAME + "' and trashed=false", fields)
        .then(function (list) { list.forEach(function (f) { files[f.id] = f; }); })
        .catch(function () { /* ignore */ });
    });
    return Promise.all(extra).then(function () { return { folders: folders, files: Object.keys(files).map(function (k) { return files[k]; }) }; });
  }).then(function (found) {
    // verify each candidate file's content really is a project store
    return Promise.all(found.files.map(function (f) {
      return driveDownload(f.id).then(function (text) {
        if (!C.isStoreJson(text)) return null;
        var store = null;
        try { store = C.normalizeStore(JSON.parse(text), t('projDefaultName'), t('elevDefaultSite')); } catch (e) { /* ignore */ }
        if (!store) return null;
        var owner = (f.owners && f.owners[0]) ? (f.owners[0].displayName || f.owners[0].emailAddress || '') : '';
        return {
          fileId: f.id, folderId: (f.parents && f.parents[0]) || '',
          own: !!f.ownedByMe, shared: !f.ownedByMe, owner: owner,
          modifiedTime: f.modifiedTime || '', projects: store.projects.length, store: store
        };
      }).catch(function () { return null; });
    })).then(function (cands) {
      return cands.filter(Boolean).sort(function (a, b) {
        if (a.own !== b.own) return a.own ? -1 : 1;
        return a.modifiedTime < b.modifiedTime ? 1 : -1;
      });
    });
  });
}
function createDataset() {
  var store = defaultStore();
  return driveCreateFolder().then(function (folderId) {
    S.meta.folderId = folderId; S.meta.splitManifest = {}; S.meta.splitMode = false;
    S.store = store; saveMeta();
    return uploadSplitTree(store).then(function (manifest) {
      S.meta.splitMode = true; S.meta.splitManifest = manifest;
      S.meta.fileId = manifest[C.SPLIT_ROOT_NAME] ? manifest[C.SPLIT_ROOT_NAME].fileId : '';
      S.meta.lastSyncHash = C.hashContent(JSON.stringify(store));
      S.meta.localModifiedAt = Date.now();
      S.meta.datasetLabel = t('webPickOwn');
      saveMeta();
      writeLocalMirror();
      return store;
    });
  });
}
/* Open a chosen dataset: reconcile local mirror vs remote with the desktop sync rules. */
function openDataset(cand) {
  if (cand.split) return openSplitDataset(cand);
  S.meta.fileId = cand.fileId; S.meta.folderId = cand.folderId || S.meta.folderId || '';
  S.meta.datasetLabel = cand.own ? t('webPickOwn') : cand.owner;
  S.meta.splitMode = false; saveMeta();
  return checkReadOnly().then(function () { return reconcileWithRemote(cand.store); }).then(function () { return migrateSplitIfNeeded(); }).then(function () { enterBoard(); });
}
function reconcileWithRemote(remoteStore) {
  var remoteText = JSON.stringify(remoteStore);
  return driveGetMeta(S.meta.fileId).then(function (fm) {
    var remoteModifiedAt = Date.parse(fm.modifiedTime) || null;
    var local = loadLocalMirror();
    var localText = local ? JSON.stringify(local) : '';
    var decision = C.decideSync({
      connected: true,
      localHash: C.hashContent(localText),
      lastSyncHash: S.meta.lastSyncHash != null ? S.meta.lastSyncHash : null,
      localModifiedAt: S.meta.localModifiedAt || 0,
      remoteModifiedAt: remoteModifiedAt,
      lastSyncRemoteModifiedAt: S.meta.lastSyncRemoteModifiedAt != null ? S.meta.lastSyncRemoteModifiedAt : null
    });
    if (isRO()) { backupNow('pull'); adopt(remoteStore, remoteText); return null; }
    function adopt(store, hashText) {
      S.store = store;
      writeLocalMirror();
      S.meta.lastSyncHash = C.hashContent(hashText);
      S.meta.lastSyncRemoteModifiedAt = remoteModifiedAt;
      S.meta.localModifiedAt = Date.now();
      saveMeta();
      setSyncStatus('synced');
    }
    if (decision.action === 'pull') {
      backupNow('pull');
      adopt(remoteStore, remoteText);
      toast(t('drivePulledToast'));
      return null;
    }
    if (decision.action === 'push' && local) {
      return driveUploadMultipart({ name: C.DRIVE_FILE_NAME }, localText, S.meta.fileId).then(function (up) {
        S.store = local;
        writeLocalMirror();
        S.meta.lastSyncHash = C.hashContent(localText);
        S.meta.lastSyncRemoteModifiedAt = Date.parse(up.modifiedTime) || remoteModifiedAt;
        saveMeta(); setSyncStatus('synced');
      });
    }
    if (decision.action === 'conflict') {
      var localWins = decision.winner === 'local' && !!local;
      var winnerText = localWins ? localText : remoteText;
      var loserText = localWins ? remoteText : localText;
      var loserDate = localWins ? (remoteModifiedAt || Date.now()) : (S.meta.localModifiedAt || Date.now());
      var copyName = C.conflictCopyName(C.DRIVE_FILE_NAME, new Date(loserDate));
      var folderId = S.meta.folderId;
      var uploadLoser = (loserText && folderId)
        ? driveUploadMultipart({ name: copyName, parents: [folderId] }, loserText, null).catch(function () { /* copy is best-effort */ })
        : Promise.resolve();
      return uploadLoser.then(function () {
        if (localWins) {
          return driveUploadMultipart({ name: C.DRIVE_FILE_NAME }, winnerText, S.meta.fileId).then(function (up) {
            remoteModifiedAt = Date.parse(up.modifiedTime) || remoteModifiedAt;
            backupNow('conflict');
            adopt(local, winnerText);
            toast(t('driveConflictToast'));
          });
        }
        backupNow('conflict');
        adopt(remoteStore, winnerText);
        toast(t('driveConflictToast'));
        return null;
      });
    }
    // 'none': prefer the remote snapshot if we have no local mirror yet
    if (!local) { adopt(remoteStore, remoteText); return null; }
    S.store = local;
    S.meta.lastSyncHash = C.hashContent(localText);
    S.meta.lastSyncRemoteModifiedAt = remoteModifiedAt;
    saveMeta(); setSyncStatus('synced');
    return null;
  });
}

/* ---------------- split storage Drive layer (shared spec v1) ----------------
   Layout inside the LabelTool folder: root index + per-project main doc +
   per-site doc + per-room-month files. The LEGACY combined file
   `LabelTool 项目数据.json` is never modified or deleted; split wins. */
function driveCreateFolderIn(parentId, name) {
  return driveJson('/drive/v3/files', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name, mimeType: 'application/vnd.google-apps.folder', parents: parentId ? [parentId] : [] })
  }).then(function (r) { return r.id; });
}
function driveTrash(fileId) {
  return driveFetch('/drive/v3/files/' + encodeURIComponent(fileId), {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true })
  }).then(function (r) { return r.json().catch(function () { return {}; }); });
}
var SPLIT_FIELDS = 'files(id,name,mimeType,modifiedTime,parents)';
function listTree(folderId, prefix, out) {
  return driveList("'" + folderId + "' in parents and trashed=false", SPLIT_FIELDS).then(function (list) {
    var subs = [];
    list.forEach(function (f) {
      var path = prefix ? prefix + '/' + f.name : f.name;
      if (f.mimeType === 'application/vnd.google-apps.folder') subs.push(listTree(f.id, path, out));
      else out.push({ path: path, id: f.id, name: f.name, modifiedTime: f.modifiedTime || '', folderId: folderId });
    });
    return Promise.all(subs);
  }).then(function () { return out; });
}
function ensureFolder(parentId, name, cache) {
  var key = parentId + '|' + name;
  if (cache[key]) return Promise.resolve(cache[key]);
  return driveList("'" + parentId + "' in parents and name='" + name.replace(/'/g, "\\'") + "' and mimeType='application/vnd.google-apps.folder' and trashed=false", SPLIT_FIELDS)
    .then(function (list) {
      if (list.length) { cache[key] = list[0].id; return list[0].id; }
      return driveCreateFolderIn(parentId, name).then(function (id) { cache[key] = id; return id; });
    });
}
function ensurePath(folderId, parts, cache) {
  var p = Promise.resolve(folderId);
  parts.forEach(function (part) { p = p.then(function (pid) { return ensureFolder(pid, part, cache); }); });
  return p;
}
/* Upload every split file of `store`; returns the new manifest. */
function uploadSplitTree(store) {
  var files = C.splitStore(store);
  var cache = {};
  var manifest = {};
  var chain = Promise.resolve();
  files.forEach(function (f) {
    var man0 = (S.meta.splitManifest || {})[f.path];
    if (man0 && man0.fileId && man0.hash === C.splitHash(f.json)) { manifest[f.path] = man0; return; }
    chain = chain.then(function () {
      var parts = f.path.split('/');
      var fileName = parts.pop();
      return ensurePath(S.meta.folderId, parts, cache).then(function (parentId) {
        var text = JSON.stringify(f.json);
        var existing = (S.meta.splitManifest || {})[f.path];
        return driveUploadMultipart({ name: fileName, parents: [parentId] }, text, existing ? existing.fileId : null).then(function (up) {
          manifest[f.path] = { fileId: up.id, remoteModifiedTime: Date.parse(up.modifiedTime) || Date.now(), hash: C.splitHash(f.json) };
        });
      });
    });
  });
  return chain.then(function () { return manifest; });
}
function finishSplitAdopt(store, manifest) {
  backupNow('split');
  S.store = store;
  writeLocalMirror();
  S.meta.splitMode = true;
  S.meta.splitManifest = manifest;
  S.meta.fileId = manifest[C.SPLIT_ROOT_NAME] ? manifest[C.SPLIT_ROOT_NAME].fileId : S.meta.fileId;
  S.meta.localModifiedAt = Date.now();
  saveMeta();
  setSyncStatus('synced');
}
/* Migration: legacy dataset -> split tree. Legacy file left byte-identical. */
function migrateSplitIfNeeded() {
  if (S.localMode || S.meta.splitMode || !S.meta.folderId || !S.store || isRO()) return Promise.resolve();
  return listTree(S.meta.folderId, '', []).then(function (tree) {
    if (tree.some(function (f) { return f.path === C.SPLIT_ROOT_NAME; })) return null; // split exists -> split wins
    return uploadSplitTree(S.store).then(function (manifest) {
      S.meta.splitMode = true; S.meta.splitManifest = manifest;
      S.meta.fileId = manifest[C.SPLIT_ROOT_NAME].fileId;
      saveMeta();
    });
  }).catch(function () { /* migration retries next start */ });
}
function discoverSplitDatasets() {
  var q = "name='" + C.SPLIT_ROOT_NAME + "' and trashed=false";
  return Promise.all([driveList(q, 'files(id,name,modifiedTime,ownedByMe,owners(displayName,emailAddress),parents)'),
    driveList(q + ' and sharedWithMe=true', 'files(id,name,modifiedTime,ownedByMe,owners(displayName,emailAddress),parents)')])
    .then(function (rs) {
      var roots = {};
      rs[0].concat(rs[1]).forEach(function (f) { roots[f.id] = f; });
      return Promise.all(Object.keys(roots).map(function (id) {
        var f = roots[id];
        return driveDownload(id).then(function (text) {
          var root = JSON.parse(text);
          if (!root || root.kind !== 'lt-split-root' || !Array.isArray(root.projects)) return null;
          // verify one main doc
          var first = root.projects[0];
          if (!first) return null;
          return listTree(f.parents[0], '', []).then(function (tree) {
            var mainPath = first.folder + '/' + C.sanitizeSplitName(first.name) + '.json';
            var mainFile = tree.filter(function (x) { return x.path === mainPath; })[0];
            if (!mainFile) return null;
            return driveDownload(mainFile.id).then(function (mt) {
              var main = JSON.parse(mt);
              if (!main || main.kind !== 'lt-split-main') return null;
              var owner = (f.owners && f.owners[0]) ? (f.owners[0].displayName || f.owners[0].emailAddress || '') : '';
              return { split: true, fileId: id, folderId: f.parents[0], own: !!f.ownedByMe, shared: !f.ownedByMe,
                owner: owner, modifiedTime: f.modifiedTime || '', projects: root.projects.length,
                label: root.projects.map(function (p) { return p.name; }).join('、'), tree: tree };
            });
          });
        }).catch(function () { return null; });
      })).then(function (c) { return c.filter(Boolean); });
    }).catch(function () { return []; });
}
function openSplitDataset(cand) {
  S.meta.folderId = cand.folderId; S.meta.fileId = cand.fileId;
  return checkReadOnly().then(function () { return openSplitDatasetInner(cand); });
}
function openSplitDatasetInner(cand) {
  S.meta.datasetLabel = cand.own ? t('webPickOwn') : cand.owner;
  saveMeta();
  var treeP = cand.tree ? Promise.resolve(cand.tree) : listTree(cand.folderId, '', []);
  return treeP.then(function (tree) {
    var jsonFiles = tree.filter(function (f) { return /\.json$/.test(f.name); });
    return Promise.all(jsonFiles.map(function (f) {
      return driveDownload(f.id).then(function (text) {
        var json = null; try { json = JSON.parse(text); } catch (e) { /* ignore */ }
        return json ? { path: f.path, json: json, id: f.id, modifiedTime: f.modifiedTime } : null;
      }).catch(function () { return null; });
    })).then(function (loaded) {
      var files = loaded.filter(Boolean);
      var store = C.mergeSplitFiles(files);
      if (!store) throw new Error('split merge failed');
      var manifest = {};
      files.forEach(function (f) {
        manifest[f.path] = { fileId: f.id, remoteModifiedTime: Date.parse(f.modifiedTime) || 0, hash: C.splitHash(f.json) };
      });
      finishSplitAdopt(store, manifest);
      enterBoard();
    });
  });
}
/* Split fast open: metadata-only tree listing; download only changed files. */
function trySplitFastOpen() {
  var local = loadLocalMirror();
  if (!S.meta.splitMode || !S.meta.folderId || !local || !S.meta.splitManifest) return Promise.resolve(false);
  return listTree(S.meta.folderId, '', []).then(function (tree) {
    var manifest = S.meta.splitManifest;
    var localFiles = C.splitStore(local);
    var localByPath = {};
    localFiles.forEach(function (f) { localByPath[f.path] = f; });
    var remoteByPath = {};
    tree.forEach(function (f) { remoteByPath[f.path] = f; });
    var toPull = [], toPush = [], conflicts = [];
    Object.keys(remoteByPath).forEach(function (path) {
      var man = manifest[path], rem = remoteByPath[path];
      var remoteChanged = !man || (Date.parse(rem.modifiedTime) || 0) !== man.remoteModifiedTime;
      var lf = localByPath[path];
      var localChanged = !lf || !man || C.splitHash(lf.json) !== man.hash;
      if (remoteChanged && localChanged && lf) conflicts.push(path);
      else if (remoteChanged) toPull.push(path);
    });
    Object.keys(localByPath).forEach(function (path) {
      var man = manifest[path];
      if (!remoteByPath[path]) { toPush.push(path); return; }
      if (man && C.splitHash(localByPath[path].json) !== man.hash && toPull.indexOf(path) < 0 && conflicts.indexOf(path) < 0) toPush.push(path);
    });
    if (isRO()) toPush = [];
    if (!toPull.length && !toPush.length && !conflicts.length) {
      S.store = local; setSyncStatus('synced'); enterBoard(); return true;
    }
    var work = Promise.resolve();
    var pulledFiles = null;
    if (toPull.length || conflicts.length) {
      work = work.then(function () {
        return Promise.all(tree.map(function (f) {
          var keep = manifest[f.path] && toPull.indexOf(f.path) < 0 && conflicts.indexOf(f.path) < 0;
          if (keep) {
            var lf = localByPath[f.path];
            return Promise.resolve(lf ? { path: f.path, json: lf.json, id: f.id, modifiedTime: f.modifiedTime } : null);
          }
          return driveDownload(f.id).then(function (text) {
            var json = null; try { json = JSON.parse(text); } catch (e) { /* ignore */ }
            if (conflicts.indexOf(f.path) >= 0 && json) {
              var localJson = localByPath[f.path].json;
              /* Identical content (e.g. manifest hash from before splitHash):
                 not a real conflict — adopt remote, push nothing. */
              if (C.splitHash(localJson) === C.splitHash(json)) {
                return { path: f.path, json: json, id: f.id, modifiedTime: f.modifiedTime };
              }
              var localSaved = S.meta.localModifiedAt || 0;
              var winner = (!isRO() && localSaved >= (Date.parse(f.modifiedTime) || 0)) ? 'local' : 'remote';
              /* Room files merge field-wise so board status / floor plan from
                 the losing side survives instead of reverting to backlog. */
              var mergedRoom = C.mergeRoomDocJson(localJson, json, winner);
              if (mergedRoom) {
                if (!isRO() && C.splitHash(mergedRoom) !== C.splitHash(json)) toPush.push(f.path);
                return { path: f.path, json: mergedRoom, id: f.id, modifiedTime: f.modifiedTime };
              }
              if (winner === 'local') {
                toPush.push(f.path);
                return { path: f.path, json: localJson, id: f.id, modifiedTime: f.modifiedTime };
              }
              var loserText = JSON.stringify(localJson);
              var base = f.path.split('/').pop();
              driveUploadMultipart({ name: C.conflictCopyName(base, new Date()), parents: [f.folderId] }, loserText, null).catch(function () { /* best-effort */ });
            }
            return json ? { path: f.path, json: json, id: f.id, modifiedTime: f.modifiedTime } : null;
          }).catch(function () { return null; });
        })).then(function (loaded) { pulledFiles = loaded.filter(Boolean); });
      });
    }
    return work.then(function () {
      var store = local;
      if (pulledFiles) {
        var merged = C.mergeSplitFiles(pulledFiles);
        if (merged) { backupNow('split-pull'); store = merged; }
      }
      S.store = store; writeLocalMirror();
      if (toPush.length) {
        return uploadSplitTree(store).then(function (man) {
          S.meta.splitManifest = man; saveMeta(); setSyncStatus('synced'); enterBoard(); return true;
        });
      }
      var man2 = {};
      tree.forEach(function (f) { man2[f.path] = { fileId: f.id, remoteModifiedTime: Date.parse(f.modifiedTime) || 0, hash: manifest[f.path] ? manifest[f.path].hash : '' }; });
      (pulledFiles || []).forEach(function (f) { if (man2[f.path]) man2[f.path].hash = C.splitHash(f.json); });
      S.meta.splitManifest = man2; saveMeta(); setSyncStatus('synced'); enterBoard(); return true;
    });
  }).catch(function (err) { if (err && err.reauth) throw err; return false; });
}

/* Adopt merged room status/floor plan into the live store after a push-merge. */
function applyMergedRoom(merged) {
  if (!S.store || !merged) return;
  S.store.projects.forEach(function (p) {
    if (p.id !== merged.projectId) return;
    (p.data.rooms || []).forEach(function (room) {
      if (room.id !== merged.roomId) return;
      room.batchStatus = merged.batchStatus || {};
      room.batchInstaller = merged.batchInstaller || {};
      room.settledAt = merged.settledAt || {};
      room.batchTeamNote = merged.batchTeamNote || {};
      if (merged.room && merged.room.floorPlan) room.floorPlan = merged.room.floorPlan;
    });
  });
  writeLocalMirror();
  S.meta.lastLocalHash = C.hashContent(JSON.stringify(S.store));
  if (S.screen && S.screen.name === 'board') renderBoard();
}
function pushSplit() {
  if (isRO()) return Promise.resolve();
  if (!S.store || !S.meta.folderId) return Promise.resolve();
  var files = C.splitStore(S.store);
  var manifest = S.meta.splitManifest || {};
  var byPath = {};
  files.forEach(function (f) { byPath[f.path] = f; });
  var changed = files.filter(function (f) {
    var man = manifest[f.path];
    return !man || man.hash !== C.splitHash(f.json);
  });
  var removed = Object.keys(manifest).filter(function (path) { return !byPath[path]; });
  if (!changed.length && !removed.length) { setSyncStatus('synced'); return Promise.resolve(); }
  setSyncStatus('syncing');
  var cache = {};
  var chain = Promise.resolve();
  var newManifest = JSON.parse(JSON.stringify(manifest));
  changed.forEach(function (f) {
    chain = chain.then(function () {
      var parts = f.path.split('/'); var fileName = parts.pop();
      var man = newManifest[f.path];
      /* Never blind-overwrite: if the remote file moved since our manifest
         (other app dragged a card / edited the floor plan), merge room
         docs field-wise first so their status/plan is not clobbered by
         our stale copy, and adopt the merged status/plan locally. */
      var pre = Promise.resolve(f.json);
      if (man && man.fileId) {
        pre = driveGetMeta(man.fileId).then(function (fm) {
          var remoteMt = Date.parse(fm.modifiedTime) || 0;
          if (!remoteMt || remoteMt === man.remoteModifiedTime) return f.json;
          return driveDownload(man.fileId).then(function (text) {
            var remote = null; try { remote = JSON.parse(text); } catch (e) { /* ignore */ }
            if (!remote) return f.json;
            if (C.splitHash(remote) === C.splitHash(f.json)) return null; /* already same */
            var mergedRoom = C.mergeRoomDocJson(f.json, remote, 'local');
            if (mergedRoom) { applyMergedRoom(mergedRoom); return mergedRoom; }
            return f.json;
          }).catch(function () { return f.json; });
        }).catch(function () { return f.json; });
      }
      return pre.then(function (jsonToPush) {
        if (!jsonToPush) {
          newManifest[f.path] = { fileId: man.fileId, remoteModifiedTime: man.remoteModifiedTime, hash: C.splitHash(f.json) };
          return null;
        }
        return ensurePath(S.meta.folderId, parts, cache).then(function (parentId) {
          var text = JSON.stringify(jsonToPush);
          return driveUploadMultipart({ name: fileName, parents: [parentId] }, text, man ? man.fileId : null).then(function (up) {
            newManifest[f.path] = { fileId: up.id, remoteModifiedTime: Date.parse(up.modifiedTime) || Date.now(), hash: C.splitHash(jsonToPush) };
          });
        });
      });
    });
  });
  removed.forEach(function (path) {
    chain = chain.then(function () {
      var man = newManifest[path];
      delete newManifest[path];
      return man ? driveTrash(man.fileId).catch(function () { /* ignore */ }) : null;
    });
  });
  return chain.then(function () {
    S.meta.splitManifest = newManifest;
    S.meta.fileId = newManifest[C.SPLIT_ROOT_NAME] ? newManifest[C.SPLIT_ROOT_NAME].fileId : S.meta.fileId;
    S.retryAttempt = 0; saveMeta(); setSyncStatus('synced');
  }).catch(function (err) {
    if (err && err.reauth) { setSyncStatus('reauth-needed'); toast(t('driveReauthToast'), true); return; }
    setSyncStatus('offline-pending');
    console.error('sync push failed:', err);
    toast(t('driveStatusOffline') + ': ' + String((err && err.message) || err).slice(0, 140), true);
    var delay = C.nextRetryDelay(S.retryAttempt++);
    if (S.retryTimer) clearTimeout(S.retryTimer);
    S.retryTimer = setTimeout(pushNow, delay);
  });
}

/* ---------------- push (debounced, offline queue) ---------------- */
function schedulePush() {
  if (isRO()) return;
  if (S.localMode || !S.meta.fileId || !S.accessToken) return;
  if (S.pushTimer) clearTimeout(S.pushTimer);
  S.pushTimer = setTimeout(pushNow, 3000);
}
function pushNow() {
  if (isRO()) return Promise.resolve();
  if (S.localMode || !S.accessToken || !S.store) return Promise.resolve();
  if (S.meta.splitMode) return pushSplit();
  if (!S.meta.fileId) return Promise.resolve();
  var content = JSON.stringify(S.store);
  if (S.meta.lastSyncHash === C.hashContent(content)) { setSyncStatus('synced'); return Promise.resolve(); }
  setSyncStatus('syncing');
  return driveUploadMultipart({ name: C.DRIVE_FILE_NAME }, content, S.meta.fileId).then(function (up) {
    S.meta.lastSyncHash = C.hashContent(content);
    S.meta.lastSyncRemoteModifiedAt = Date.parse(up.modifiedTime) || Date.now();
    S.retryAttempt = 0;
    saveMeta();
    setSyncStatus('synced');
  }).catch(function (err) {
    if (err && err.reauth) { setSyncStatus('reauth-needed'); toast(t('driveReauthToast'), true); return; }
    setSyncStatus('offline-pending');
    console.error('sync push failed:', err);
    toast(t('driveStatusOffline') + ': ' + String((err && err.message) || err).slice(0, 140), true);
    var delay = C.nextRetryDelay(S.retryAttempt++);
    if (S.retryTimer) clearTimeout(S.retryTimer);
    S.retryTimer = setTimeout(pushNow, delay);
  });
}
window.addEventListener('online', function () { if (S.syncStatus === 'offline-pending') pushNow(); });

/* ---------------- login / picker screens ---------------- */
function renderLogin(errMsg) {
  S.screen = { name: 'login' };
  syncRail();
  $('topbar').hidden = false;
  $('switchDsBtn').hidden = true; $('signOutBtn').hidden = true;
  setSyncStatus(S.localMode ? 'synced' : 'not-connected');
  var configured = !!WEB_GOOGLE_CLIENT_ID;
  $('screen').innerHTML =
    '<div class="login-wrap"><h2>' + esc(t('webLoginTitle')) + '</h2>'
    + '<p class="hint">' + esc(t('webLoginHint')) + '</p>'
    + (errMsg ? '<p class="hint" style="color:var(--danger)">' + esc(errMsg) + '</p>' : '')
    + (configured
      ? '<button type="button" class="btn" id="loginBtn">' + esc(t('webLoginBtn')) + '</button>'
      : '<p class="hint" style="color:var(--danger)">' + esc(t('webNotConfigured')) + '</p>')
    + (S.localMode ? '<p class="hint">' + esc(t('webLocalMode')) + '</p>' : '')
    + '<div style="margin-top:16px"><label class="langwrap" style="justify-content:center"><span id="langLabel">' + esc(t('langLabel')) + '</span>'
    + '<select id="loginLangSel" class="langsel">' + langOptionsHtml() + '</select></label></div>'
    + '</div>';
  var btn = $('loginBtn');
  if (btn) btn.addEventListener('click', function () { requestToken(true); });
  var lsel = $('loginLangSel');
  if (lsel) lsel.addEventListener('change', function () { setLang(this.value); });
}
/* Bandwidth-saving startup path: when a dataset is already chosen and a local
   copy exists, fetch ONLY the Drive file metadata (modifiedTime). If the remote
   file has not changed since the last sync, skip downloading its content
   entirely; if only the local side changed, push instead. Any doubt (remote
   changed, file gone, first run) falls back to full discovery + reconcile. */
function tryFastOpen() {
  if (S.meta.splitMode) return trySplitFastOpen();
  var local = loadLocalMirror();
  if (!S.meta.fileId || !local || S.meta.lastSyncRemoteModifiedAt == null) return Promise.resolve(false);
  return driveGetMeta(S.meta.fileId).then(function (fm) {
    var remoteModifiedAt = Date.parse(fm.modifiedTime) || null;
    if (!remoteModifiedAt || remoteModifiedAt !== S.meta.lastSyncRemoteModifiedAt) return false;
    if (fm.parents && fm.parents[0]) S.meta.folderId = fm.parents[0];
    var localText = JSON.stringify(local);
    if (S.meta.lastSyncHash != null && C.hashContent(localText) === S.meta.lastSyncHash) {
      S.store = local;
      saveMeta();
      setSyncStatus('synced');
      enterBoard();
      return true;
    }
    // remote untouched, local has offline changes -> push, still no download
    return driveUploadMultipart({ name: C.DRIVE_FILE_NAME }, localText, S.meta.fileId).then(function (up) {
      S.store = local;
      writeLocalMirror();
      S.meta.lastSyncHash = C.hashContent(localText);
      S.meta.lastSyncRemoteModifiedAt = Date.parse(up.modifiedTime) || remoteModifiedAt;
      S.meta.localModifiedAt = Date.now();
      saveMeta();
      setSyncStatus('synced');
      enterBoard();
      return true;
    });
  }).catch(function (err) {
    if (err && err.reauth) throw err;
    return false;
  });
}
function onSignedIn() {
  $('signOutBtn').hidden = false;
  fetchEmail();
  setSyncStatus('syncing');
  $('screen').innerHTML = '<div class="login-wrap"><p class="hint">' + esc(t('webSearching')) + '</p></div>';
  checkReadOnly().then(function () { return tryFastOpen(); }).then(function (handled) {
    if (handled) return null;
    return Promise.all([discoverDatasets(), discoverSplitDatasets()]).then(function (rs) { return rs[1].concat(rs[0]); });
  }).then(function (cands) {
    if (!cands) return; // fast path already entered the board
    setSyncStatus('synced');
    if (S.meta.fileId) {
      var mine = cands.filter(function (c) { return c.fileId === S.meta.fileId; })[0];
      if (mine) { openDataset(mine).catch(function () { renderPicker(cands); }); return; }
    }
    renderPicker(cands);
  }).catch(function (err) {
    if (err && err.reauth) { renderLogin(''); return; }
    setSyncStatus('offline-pending');
    // offline at sign-in: fall back to the local mirror if we have one
    var local = loadLocalMirror();
    if (local) { S.store = local; toast(t('driveStatusOffline'), true); enterBoard(); }
    else renderPicker([]);
  });
}
function renderPicker(cands) {
  S.screen = { name: 'picker' };
  syncRail();
  $('switchDsBtn').hidden = true;
  var html = '<div class="login-wrap" style="max-width:560px;text-align:start"><h2>' + esc(t('webPickTitle')) + '</h2>'
    + '<p class="hint">' + esc(cands.length ? t('webPickHint') : t('webNoDataset')) + '</p><div class="pick-list">';
  cands.forEach(function (c, i) {
    html += '<div class="card pick-card' + (i === 0 ? ' sel' : '') + '" data-pick="' + esc(c.fileId) + '">'
      + '<span class="badge' + (c.shared ? ' shared' : '') + '">' + esc(c.shared ? t('webPickShared') : t('webPickOwn')) + '</span> '
      + '<span class="ttl">' + esc(c.label || C.DRIVE_FILE_NAME) + '</span>'
      + '<div class="meta">' + (c.shared && c.owner ? esc(t('webPickOwner', { name: c.owner })) + ' · ' : '')
      + esc(t('webPickProjects', { n: c.projects })) + ' · ' + esc(String(c.modifiedTime).slice(0, 16).replace('T', ' ')) + '</div>'
      + '<div class="toolbar"><button type="button" class="btn sm" data-open="' + esc(c.fileId) + '">' + esc(t('webPickOpen')) + '</button></div></div>';
  });
  html += '<div class="card pick-card" data-create="1"><span class="ttl">' + esc(t('webCreateNew')) + '</span>'
    + '<div class="meta">' + esc(t('webCreateNewHint')) + '</div>'
    + '<div class="toolbar"><button type="button" class="btn sm" id="createDsBtn">' + esc(t('webCreateNew')) + '</button></div></div>';
  html += '</div></div>';
  $('screen').innerHTML = html;
  $('screen').querySelectorAll('[data-open]').forEach(function (b) {
    b.addEventListener('click', function () {
      var cand = cands.filter(function (c) { return c.fileId === b.getAttribute('data-open'); })[0];
      if (cand) { setSyncStatus('syncing'); openDataset(cand).catch(function () { setSyncStatus('error'); toast(t('unknownErr'), true); }); }
    });
  });
  $('screen').querySelectorAll('[data-pick]').forEach(function (card) {
    card.addEventListener('click', function () {
      $('screen').querySelectorAll('[data-pick]').forEach(function (x) { x.classList.remove('sel'); });
      card.classList.add('sel');
    });
    card.addEventListener('dblclick', function () {
      var cand = cands.filter(function (c) { return c.fileId === card.getAttribute('data-pick'); })[0];
      if (cand) openDataset(cand);
    });
  });
  var cb = $('createDsBtn');
  if (cb) cb.addEventListener('click', function () {
    cb.disabled = true;
    createDataset().then(function () { toast(t('driveConnectedToast')); enterBoard(); })
      .catch(function () { cb.disabled = false; toast(t('unknownErr'), true); });
  });
}
function enterBoard() {
  if (S.localMode) { try { if (localStorage.getItem('labelTool.forceReadOnly') === '1') S.readOnly = true; } catch (e) { /* ignore */ } }
  applyRoBadge();
  if (!S.store) S.store = loadLocalMirror() || defaultStore();
  $('switchDsBtn').hidden = S.localMode;
  $('signOutBtn').hidden = S.localMode;
  renderBoard();
}
function rerender() {
  var n = S.screen && S.screen.name;
  if (n === 'board') renderBoard();
  else if (n === 'project') renderProject();
  else if (n === 'room') renderRoom(S.screen.roomId);
  else if (n === 'pq') renderPortQuery();
  else if (n === 'summary') renderSummary();
  else if (n === 'settle') renderSettle();
  else if (n === 'login') renderLogin('');
  else if (S.store) renderBoard();
}

/* ---------------- boot ---------------- */
document.addEventListener('DOMContentLoaded', function () {
  applyLangChrome();
  wireRail();
  $('signOutBtn').addEventListener('click', signOut);
  $('switchDsBtn').addEventListener('click', function () {
    if (!S.accessToken) { renderLogin(''); return; }
    setSyncStatus('syncing');
    Promise.all([discoverDatasets(), discoverSplitDatasets()]).then(function (rs) { setSyncStatus('synced'); renderPicker(rs[1].concat(rs[0])); })
      .catch(function () { setSyncStatus('offline-pending'); toast(t('driveStatusOffline'), true); });
  });
  $('modalBack').addEventListener('click', function (e) { if (e.target === this) closeModal(); });
  document.addEventListener('click', function (e) {
    var c = e.target.closest ? e.target.closest('[data-close]') : null;
    if (c) closeModal();
  });

  if (S.localMode) {
    S.store = loadLocalMirror() || defaultStore();
    writeLocalMirror();
    setSyncStatus('synced');
    enterBoard();
    return;
  }
  var tok = getStoredToken();
  if (tok && WEB_GOOGLE_CLIENT_ID) {
    S.accessToken = tok;
    // wait briefly for the GIS script, then go straight in with the still-valid token
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      if (gisReady() || tries > 20) {
        clearInterval(iv);
        ensureTokenClient();
        onSignedIn();
      }
    }, 150);
    return;
  }
  renderLogin('');
  var iv2 = setInterval(function () {
    if (gisReady()) {
      clearInterval(iv2); ensureTokenClient();
      if (S.meta && S.meta.email) requestToken(false);
    }
  }, 300);
  setTimeout(function () { clearInterval(iv2); }, 8000);
});

/* ==================== Kanban board (homepage) ==================== */
var BOARD_COLS = [
  { id: 'backlog', key: 'boardBacklog' }, { id: 'ready', key: 'boardReady' },
  { id: 'progress', key: 'boardProgress' }, { id: 'review', key: 'boardReview' }, { id: 'done', key: 'boardDoneCol' }
];
function boardStatusOf(p) {
  return BOARD_COLS.some(function (c) { return c.id === p.boardStatus; }) ? p.boardStatus : 'backlog';
}
/* ==================== Kanban board: room day-batch cards ==================== */
function allBatchCards() {
  var out = [];
  (S.store ? S.store.projects : []).forEach(function (p) {
    (p.data.rooms || []).forEach(function (room) {
      C.roomBatches(p, room).forEach(function (b) { out.push(b); });
    });
  });
  return out;
}
function enterRoom(pid, roomId) {
  if (!S.store.projects.some(function (p) { return p.id === pid; })) return;
  S.store.activeId = pid;
  S.roomSel = {};
  S.fpView = 'plan';
  S.fpSel = {};
  S.fpAnchor = null;
  saveStore();
  renderRoom(roomId);
}
function enterRoomPq(pid, roomId) {
  if (!S.store.projects.some(function (p) { return p.id === pid; })) return;
  S.store.activeId = pid;
  saveStore();
  var d = data();
  var room = d ? C.roomById(d, roomId) : null;
  S.pq = { stage: 'table', siteId: room ? room.siteId : null, roomId: roomId, q: '', filter: null, autoNum: false };
  renderPortQuery();
}
function closeCardMenu() { var m = $('cardMenu'); if (m) m.remove(); }
function closeSetPop() { var m = $('setPop'); if (m) m.remove(); }
function rackRuns(members) {
  var ms = (members || []).map(function (m) { var mm = String(m).match(/^([A-Za-z]+)(\d+)$/); return mm ? { p: mm[1], n: parseInt(mm[2], 10), raw: String(m) } : { p: String(m), n: -1, raw: String(m) }; });
  ms.sort(function (a, b) { return a.p < b.p ? -1 : a.p > b.p ? 1 : a.n - b.n; });
  var runs = [], cur = null;
  ms.forEach(function (m) {
    if (cur && m.n >= 0 && cur.p === m.p && m.n === cur.last + 1) { cur.last = m.n; cur.end = m.raw; }
    else { cur = { p: m.p, last: m.n, start: m.raw, end: m.raw }; runs.push(cur); }
  });
  return runs.map(function (r) { return r.start === r.end ? r.start : r.start + '-' + r.end; }).join('、');
}
function showInfoPop(anchor, title, lines) {
  showInfoPopHtml(anchor, title, lines.map(function (ln) { return esc(ln); }));
}
/* Rack-list popover: each rack name is a chip; a rack whose devices are ALL
   completed gets a green frame （绿框 = 整柜已完成）. */
function rackPopData(projectId, roomId) {
  var p = S.store.projects.filter(function (x) { return x.id === projectId; })[0];
  var room = p && C.roomById(p.data, roomId);
  var done = {}, rus = {};
  if (room) room.racks.forEach(function (rk) {
    if (rk.devices.length && rk.devices.every(function (dv) { return !!dv.doneAt; })) done[rk.name] = true;
    rus[rk.name] = rk.devices.slice().sort(function (a, b) { return a.ru - b.ru; }).map(function (dv) {
      return String(dv.ru);
    }).join('，');
  });
  return { done: done, rus: rus };
}
/* Rack order: single-letter rows first (A, B, C…), then two-letter (AA, AB…),
   numbers ascending inside a row. */
function rackNameCmp(a, b) {
  var ma = String(a).match(/^([A-Za-z]+)(\d+)$/), mb = String(b).match(/^([A-Za-z]+)(\d+)$/);
  if (ma && mb) {
    if (ma[1].length !== mb[1].length) return ma[1].length - mb[1].length;
    if (ma[1] !== mb[1]) return ma[1] < mb[1] ? -1 : 1;
    return parseInt(ma[2], 10) - parseInt(mb[2], 10);
  }
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}
function rackChips(names, doneSet) {
  return names.map(function (n) { return '<span class="sp-rack' + (doneSet[n] ? ' done' : '') + '">' + esc(n) + '</span>'; }).join('');
}
/* Rack popover with a + toggle: compact name list, or a detail view with each
   rack's RU list (rack name black, RU line gray and smaller). */
function showRackPop(anchor, title, projectId, roomId, nameGroups) {
  var info = rackPopData(projectId, roomId);
  nameGroups = nameGroups.map(function (g) { return g.slice().sort(rackNameCmp); });
  var allNames = [];
  nameGroups.forEach(function (g) { g.forEach(function (n) { allNames.push(n); }); });
  var anyDone = allNames.some(function (n) { return info.done[n]; });
  var legend = anyDone ? '<div class="sp-line"><span class="sp-legend">' + esc(t('webPopDoneLegend')) + '</span></div>' : '';
  closeSetPop(); closeCardMenu();
  var pop = document.createElement('div');
  pop.className = 'set-pop'; pop.id = 'setPop';
  var detail = false;
  function bodyHtml() {
    if (!detail) {
      var lines = [];
      nameGroups.forEach(function (names) {
        for (var i = 0; i < names.length; i += 8) lines.push('<div class="sp-line">' + rackChips(names.slice(i, i + 8), info.done) + '</div>');
      });
      return lines.join('') + legend;
    }
    var cells = allNames.map(function (n) {
      return '<div class="sp-cell"><span class="sp-rack' + (info.done[n] ? ' done' : '') + '">' + esc(n) + '</span><div class="sp-rus">RU: ' + esc(info.rus[n] || '—') + '</div></div>';
    });
    return '<div class="sp-detail">' + cells.join('') + '</div>' + legend;
  }
  function place() {
    var r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - pop.offsetHeight - 8)) + 'px';
  }
  function render() {
    pop.classList.toggle('detail', detail);
    pop.innerHTML = '<div class="sp-title">' + esc(title) + '</div><button type="button" class="sp-toggle">' + (detail ? '−' : '+') + '</button>' + bodyHtml();
    pop.querySelector('.sp-toggle').addEventListener('click', function (e) { e.stopPropagation(); detail = !detail; render(); place(); });
  }
  render();
  document.body.appendChild(pop);
  place();
  setTimeout(function () {
    document.addEventListener('pointerdown', function h(ev) {
      if (!pop.contains(ev.target)) { closeSetPop(); document.removeEventListener('pointerdown', h); }
    });
  }, 0);
}
function showInfoPopHtml(anchor, title, htmlLines) {
  closeSetPop(); closeCardMenu();
  var pop = document.createElement('div');
  pop.className = 'set-pop'; pop.id = 'setPop';
  pop.innerHTML = '<div class="sp-title">' + esc(title) + '</div>' + htmlLines.map(function (ln) { return '<div class="sp-line">' + ln + '</div>'; }).join('');
  document.body.appendChild(pop);
  var r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - pop.offsetHeight - 8)) + 'px';
  setTimeout(function () {
    document.addEventListener('pointerdown', function h(ev) {
      if (!pop.contains(ev.target)) { closeSetPop(); document.removeEventListener('pointerdown', h); }
    });
  }, 0);
}
function openDotsMenu(anchor, items) {
  closeCardMenu();
  var menu = document.createElement('div');
  menu.className = 'card-menu';
  menu.id = 'cardMenu';
  var rect = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 190)) + 'px';
  menu.style.top = (rect.bottom + 4) + 'px';
  menu.innerHTML = items.map(function (it, i) {
    return '<button type="button" data-ditem="' + esc(it.act) + '" data-didx="' + i + '">' + esc(it.label) + '</button>';
  }).join('');
  document.body.appendChild(menu);
  menu.querySelectorAll('[data-ditem]').forEach(function (b) {
    b.addEventListener('click', function () {
      var it = items[parseInt(b.getAttribute('data-didx'), 10)];
      closeCardMenu();
      if (it && it.fn) it.fn();
    });
  });
  setTimeout(function () {
    document.addEventListener('click', function h(e) {
      if (!menu.contains(e.target)) { closeCardMenu(); document.removeEventListener('click', h); }
    });
  }, 0);
}
function openCardMenu(anchor, info) {
  closeCardMenu();
  var menu = document.createElement('div');
  menu.className = 'card-menu';
  menu.id = 'cardMenu';
  var rect = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, rect.right - 170) + 'px';
  menu.style.top = (rect.bottom + 4) + 'px';
  menu.innerHTML = '<button type="button" data-mact="open">' + esc(t('boardOpen')) + '</button>'
    + '<button type="button" data-mact="pq">' + esc(t('webPortQuery')) + '</button>'
    + '<button type="button" data-mact="elev">' + esc(t('elevName')) + '</button>'
    + (isRO() ? ''
      : '<button type="button" data-mact="rename">' + esc(t('rename')) + '</button>'
      + '<button type="button" data-mact="export">' + esc(t('exportBtn')) + '</button>'
      + '<button type="button" data-mact="delete">' + esc(t('deleteBtn')) + '</button>');
  document.body.appendChild(menu);
  menu.querySelectorAll('[data-mact]').forEach(function (b) {
    b.addEventListener('click', function () {
      var act = b.getAttribute('data-mact');
      closeCardMenu();
      if (act === 'open') enterRoom(info.projectId, info.roomId);
      else if (act === 'pq') enterRoomPq(info.projectId, info.roomId);
      else if (act === 'elev') {
        enterRoom(info.projectId, info.roomId);
        var rm2 = C.roomById(data(), info.roomId);
        if (rm2 && rm2.racks.length) {
          var names2 = rm2.racks.map(function (r) { return r.name; });
          var bt2 = (C.roomBatches(proj(), rm2) || []).filter(function (x) { return x.date === info.date; })[0];
          if (bt2 && bt2.records && bt2.records.length) {
            var seen2 = {}; bt2.records.forEach(function (r) { seen2[r.rack.name] = 1; });
            var scoped = names2.filter(function (n) { return seen2[n]; });
            if (scoped.length) names2 = scoped;
          }
          openFloatWin(rm2, names2);
        }
      }
      else if (act === 'rename') boardRenameProject(info.projectId);
      else if (act === 'export') boardExportProject(info.projectId);
      else if (act === 'delete') boardDeleteProject(info.projectId);
    });
  });
  setTimeout(function () {
    document.addEventListener('click', function h(e) {
      if (!menu.contains(e.target)) { closeCardMenu(); document.removeEventListener('click', h); }
    });
  }, 0);
}
/* Month-card menu: 月结 (monthly settlement for the card's room+month) and
   团队结算 (team settlement on a weekly/biweekly period). */
function openMonthCardMenu(anchor, info) {
  closeCardMenu();
  var items = [
    { act: 'settle', label: t('webMonthSettle') },
    { act: 'teamsettle', label: t('webTeamSettle') }
  ];
  var menu = document.createElement('div');
  menu.className = 'card-menu';
  menu.id = 'cardMenu';
  var rect = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, rect.right - 170) + 'px';
  menu.style.top = (rect.bottom + 4) + 'px';
  menu.innerHTML = items.map(function (it) {
    return '<button type="button" data-mitem="' + it.act + '">' + esc(it.label) + '</button>';
  }).join('');
  document.body.appendChild(menu);
  menu.querySelectorAll('[data-mitem]').forEach(function (b) {
    b.addEventListener('click', function () {
      var act = b.getAttribute('data-mitem');
      closeCardMenu();
      if (act === 'settle') openMonthSettlement(info);
      else if (act === 'teamsettle') openTeamSettlement(info);
    });
  });
  setTimeout(function () {
    document.addEventListener('click', function h(e) {
      if (!menu.contains(e.target)) { closeCardMenu(); document.removeEventListener('click', h); }
    });
  }, 0);
}
function openMonthSettlement(info) {
  var p = S.store.projects.filter(function (x) { return x.id === info.projectId; })[0];
  if (!p) return;
  S.store.activeId = p.id;
  var room = C.roomById(p.data, info.roomId);
  if (!room) return;
  saveStore();
  S.settleF = { kind: '', u: '', model: '', room: room.name, month: info.month };
  S.settleMode = 'month';
  renderSettle();
}
function openTeamSettlement(info) {
  var p = S.store.projects.filter(function (x) { return x.id === info.projectId; })[0];
  if (!p) return;
  S.store.activeId = p.id;
  var room = C.roomById(p.data, info.roomId);
  if (!room) return;
  saveStore();
  S.settleF = { kind: '', u: '', model: '', room: room.name, month: '' };
  S.settleMode = 'team';
  S.teamCycle = 'week';
  S.teamStart = C.periodStart('week', C.today());
  renderSettle();
}
function knownInstallers() {
  var seen = {}, out = [];
  (S.store ? S.store.projects : []).forEach(function (p) {
    (p.data.rooms || []).forEach(function (room) {
      Object.keys(room.batchInstaller || {}).forEach(function (k) {
        var v = room.batchInstaller[k];
        if (v && !seen[v]) { seen[v] = 1; out.push(v); }
      });
    });
  });
  return out;
}
function installerDialog(info, onOk) {
  var d = data();
  var p = S.store.projects.filter(function (x) { return x.id === info.projectId; })[0];
  var room = p ? C.roomById(p.data, info.roomId) : null;
  var cur = (room && room.batchInstaller && room.batchInstaller[info.date]) || '';
  var chips = knownInstallers().map(function (n) {
    return '<button type="button" class="btn ghost sm" data-chip="' + esc(n) + '">' + esc(n) + '</button>';
  }).join(' ');
  var box = openModal(modalHead(t('webInstallerTitle'))
    + '<div class="frow"><label>' + esc(t('webInstallerTitle')) + '</label><input type="text" id="instName" value="' + esc(cur) + '" placeholder="' + esc(t('webInstallerPh')) + '"></div>'
    + (chips ? '<div class="frow"><label>' + esc(t('webInstallerQuick')) + '</label><span>' + chips + '</span></div>' : '')
    + '<div class="mfoot"><button type="button" class="btn ghost" id="instCancel">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="instOk">' + esc(t('ok')) + '</button></div>');
  var inp = box.querySelector('#instName');
  inp.focus();
  box.querySelectorAll('[data-chip]').forEach(function (c) {
    c.addEventListener('click', function () { inp.value = c.getAttribute('data-chip'); inp.focus(); });
  });
  box.querySelector('#instCancel').addEventListener('click', function () { closeModal(); onOk(null); });
  box.querySelector('#instOk').addEventListener('click', function () { var v = inp.value.trim(); closeModal(); onOk(v); });
}
function setBatchStatus(info, col, installerName) {
  if (isRO()) return;
  var p = S.store.projects.filter(function (x) { return x.id === info.projectId; })[0];
  if (!p) return;
  var room = C.roomById(p.data, info.roomId);
  if (!room) return;
  if (!room.batchStatus) room.batchStatus = {};
  if (info.month) {
    C.roomBatches(p, room).filter(function (b) { return b.month === info.month; }).forEach(function (b) {
      room.batchStatus[b.date] = col;
    });
  } else {
    room.batchStatus[info.date] = col;
    if (col === 'done') C.stampBatchDone(room, info.date, C.today());
    if (installerName != null) {
      if (!room.batchInstaller) room.batchInstaller = {};
      if (installerName) room.batchInstaller[info.date] = installerName; else delete room.batchInstaller[info.date];
    }
  }
  saveStore();
}
function renderBoard() {
  S.screen = { name: 'board' };
  syncRail();
  function cardOpen(key, colCount) {
    if (S.closedCards && S.closedCards[key]) return false;
    if (S.openCards && S.openCards[key]) return true;
    return colCount <= 1; /* a lone card in its column: nothing follows it, show the details */
  }
  var batches = allBatchCards();
  var months = [];
  batches.forEach(function (b) { if (months.indexOf(b.month) < 0) months.push(b.month); });
  months.sort();
  if (S.boardMonth && S.boardMonth !== 'all' && months.indexOf(S.boardMonth) < 0) S.boardMonth = 'all';
  var mf = S.boardMonth || 'all';
  var shown = batches.filter(function (b) { return mf === 'all' || b.month === mf; });
  var monthOpts = '<option value="all"' + (mf === 'all' ? ' selected' : '') + '>' + esc(t('settleFilterAll')) + '</option>'
    + months.map(function (m) { return '<option value="' + m + '"' + (mf === m ? ' selected' : '') + '>' + m + '</option>'; }).join('');
  var html = '<div class="toolbar"><h2 style="margin:0">' + esc(t('boardTitle')) + '</h2><div class="spacer"></div>'
    + '<label class="small">' + esc(t('webBoardShow')) + ' <select class="inp" id="boardMonthSel">' + monthOpts + '</select></label>'
    + '<button type="button" class="btn ghost" id="boardRestoreBtn">' + esc(t('boardRestore')) + '</button>'
    + '<button type="button" class="btn ghost" id="boardImportBtn">' + esc(t('boardImport')) + '</button>'
    + (isRO() ? '' : '<button type="button" class="btn" id="boardNewBtn">' + esc(t('webNewBtn')) + '</button>')
    + '<input type="file" id="boardImportFile" accept=".json,application/json" hidden></div>';
  html += '<div class="board" id="boardEl">';
  var doneCards = C.monthCards(shown);
  BOARD_COLS.forEach(function (col) {
    var cardsHtml = '';
    var count = 0;
    if (col.id === 'done') {
      count = doneCards.length;
      doneCards.forEach(function (c) {
        var key = c.projectId + '|' + c.roomId + '|' + c.month;
        cardsHtml += '<article class="pcard' + (S.selectedCardId === key ? ' sel' : '') + (cardOpen(key, doneCards.length) ? ' open' : '') + '" data-mcard="' + esc(key) + '">'
          + (isRO() ? '' : '<button type="button" class="card-dots" data-mdots="' + esc(key) + '">···</button>')
          + '<span class="card-chev">▸</span>'
          + '<div class="pname">' + esc(c.projectName) + '</div>'
          + '<div class="pmeta">' + esc(c.siteName) + '-' + esc(c.roomName) + '</div>'
          + '<div class="pmeta med">' + esc(c.roomName) + ' - ' + esc(t('webMonthLabel', { m: parseInt(c.month.slice(5), 10) })) + ' '
          + (c.settledAt ? esc(t('webSettled')) + ' ' + esc(fmtSettled(c.settledAt)) : esc(t('webUnsettled'))) + '</div>'
          + '<div class="pdetails">'
          + c.modelList.map(function (mm) { return '<div class="pmeta dark">' + esc(mm.model) + ' ' + mm.u + 'U ' + mm.count + esc(t('webUnitTai')) + '</div>'; }).join('')
          + (c.setLines || []).map(function (sl) { return '<button type="button" class="pmeta set-line" data-setbtn="' + esc(key) + '|' + sl.size + '">RS' + sl.size + ' - ' + sl.count + ' set</button>'; }).join('')
          + (c.rackRange ? '<button type="button" class="pmeta set-line" data-rackbtn="' + esc(key) + '">' + esc(c.rackRange) + '</button>' : '')
          + '</div>'
          + '<div class="pmeta">' + c.count + esc(t('webUnitTai')) + '</div>'
          + '</article>';
      });
    } else {
      var colBatches = shown.filter(function (b) { return b.status === col.id; });
      count = colBatches.length;
      colBatches.forEach(function (b) {
        var key = b.projectId + '|' + b.roomId + '|' + b.date;
        var md = parseInt(b.date.slice(5, 7), 10) + '/' + parseInt(b.date.slice(8), 10);
        cardsHtml += '<article class="pcard' + (S.selectedCardId === key ? ' sel' : '') + (cardOpen(key, colBatches.length) ? ' open' : '') + '" data-bcard="' + esc(key) + '">'
          + '<button type="button" class="card-dots" data-dots="' + esc(key) + '">···</button>'
          + '<span class="card-chev">▸</span>'
          + '<div class="pname">' + esc(b.projectName) + '</div>'
          + '<div class="pmeta">' + esc(b.siteName) + ' · ' + esc(b.roomName) + '</div>'
          + '<div class="pmeta">' + md + '：+' + b.count + esc(t('webUnitTai')) + '</div>'
          + (b.rackRange ? '<button type="button" class="pmeta set-line" data-brackbtn="' + esc(key) + '">' + esc(b.rackRange) + '</button>' : '')
          + '<div class="pdetails">'
          + b.models.map(function (mm) { return '<div class="pmeta">' + mm.u + 'U ' + esc(mm.model) + ' ' + mm.count + esc(t('webUnitTai')) + '</div>'; }).join('')
          + '</div>'
          + (b.installer ? '<div class="pmeta">' + esc(t('webInstallerLabel')) + esc(b.installer) + '</div>' : '')
          + (b.teamNote ? '<div class="pmeta team-note">' + esc(b.teamNote) + '</div>' : '')
          + '</article>';
      });
    }
    html += '<section class="bcol" data-col="' + col.id + '"><div class="bcol-head"><span>' + esc(t(col.key)) + '</span><span class="cnt">' + count + '</span></div><div class="bcol-body">'
      + (cardsHtml || '<div class="empty-note">' + esc(t('boardEmpty')) + '</div>') + '</div></section>';
  });
  html += '</div>';
  $('screen').innerHTML = html;

  var bnb = $('boardNewBtn'); if (bnb) bnb.addEventListener('click', boardNewProject);
  $('boardImportBtn').addEventListener('click', function () { $('boardImportFile').click(); });
  $('boardImportFile').addEventListener('change', function () {
    if (this.files && this.files[0]) importRackJsonFile(this.files[0]);
    this.value = '';
  });
  $('boardRestoreBtn').addEventListener('click', boardRestoreModal);
  var ms = $('boardMonthSel');
  if (ms) ms.addEventListener('change', function () { S.boardMonth = this.value; renderBoard(); });
  function infoOf(key, isMonth) {
    var parts = key.split('|');
    return { projectId: parts[0], roomId: parts[1], date: isMonth ? null : parts[2], month: isMonth ? parts[2] : null };
  }
  $('screen').querySelectorAll('[data-bcard],[data-mcard]').forEach(function (card) {
    var isMonth = card.hasAttribute('data-mcard');
    var key = card.getAttribute(isMonth ? 'data-mcard' : 'data-bcard');
    var info = infoOf(key, isMonth);
    if (!isMonth) { var bb = batches.filter(function (x) { return x.projectId === info.projectId && x.roomId === info.roomId && x.date === info.date; })[0]; if (bb) info.status = bb.status; }
    card.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      S.selectedCardId = key;
      $('screen').querySelectorAll('.pcard').forEach(function (x) { x.classList.toggle('sel', x === card); });
      if (card._dragged) { card._dragged = false; return; }
      S.openCards = S.openCards || {}; S.closedCards = S.closedCards || {};
      var nowOpen = card.classList.contains('open');
      if (nowOpen) { delete S.openCards[key]; S.closedCards[key] = 1; } else { delete S.closedCards[key]; S.openCards[key] = 1; }
      card.classList.toggle('open', !nowOpen);
    });
    card.addEventListener('dblclick', function (e) {
      if (e.target.closest('button')) return;
      enterRoom(info.projectId, info.roomId);
    });
    attachBatchDrag(card, info);
  });
  var monthByKey = {};
  doneCards.forEach(function (c) { monthByKey[c.projectId + '|' + c.roomId + '|' + c.month] = c; });
  $('screen').querySelectorAll('[data-setbtn]').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var parts = btn.getAttribute('data-setbtn').split('|');
      var c = monthByKey[parts.slice(0, 3).join('|')];
      var sl = c && (c.setLines || []).filter(function (x) { return x.size === +parts[3]; })[0];
      if (!sl) return;
      showRackPop(btn, 'RS' + sl.size, c.projectId, c.roomId, sl.groups || []);
    });
  });
  $('screen').querySelectorAll('[data-rackbtn]').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var c = monthByKey[btn.getAttribute('data-rackbtn')];
      if (!c) return;
      showRackPop(btn, c.roomName + ' · ' + (c.rackNames || []).length + ' 柜', c.projectId, c.roomId, [c.rackNames || []]);
    });
  });
  var batchByKey = {};
  batches.forEach(function (b) { batchByKey[b.projectId + '|' + b.roomId + '|' + b.date] = b; });
  $('screen').querySelectorAll('[data-brackbtn]').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var b = batchByKey[btn.getAttribute('data-brackbtn')];
      if (!b) return;
      showRackPop(btn, b.roomName + ' · ' + (b.rackNames || []).length + ' 柜', b.projectId, b.roomId, [b.rackNames || []]);
    });
  });
  $('screen').querySelectorAll('[data-dots]').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      openCardMenu(btn, infoOf(btn.getAttribute('data-dots'), false));
    });
  });
  $('screen').querySelectorAll('[data-mdots]').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      openMonthCardMenu(btn, infoOf(btn.getAttribute('data-mdots'), true));
    });
  });
}
/* Pointer-based drag (mouse + touch) for batch / month cards.
   The card itself is moved with a transform built from pointer DELTAS
   (clientX/Y differences only) — no absolute positioning, so scrolling,
   zoom or offset parents can never make it drift from the cursor. */
function attachBatchDrag(card, info) {
  card.addEventListener('pointerdown', function (e) {
    if (isRO()) return; /* read-only: no dragging at all */
    if (e.target.closest('button') || e.button > 0) return;
    var startX = e.clientX, startY = e.clientY, dragging = false;
    function colAt(x, y) {
      var el = document.elementFromPoint(x, y);
      return el && el.closest ? el.closest('.bcol') : null;
    }
    function move(ev) {
      var dx = ev.clientX - startX, dy = ev.clientY - startY;
      if (!dragging && Math.hypot(dx, dy) > 7) {
        dragging = true;
        card.classList.add('dragging');
        card.style.pointerEvents = 'none'; /* elementFromPoint sees through to the column */
      }
      if (dragging) {
        card.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
        $('screen').querySelectorAll('.bcol').forEach(function (c) { c.classList.remove('dragover'); });
        var col = colAt(ev.clientX, ev.clientY);
        if (col) col.classList.add('dragover');
      }
    }
    function cleanup() {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      card.classList.remove('dragging');
      card.style.transform = '';
      card.style.pointerEvents = '';
      $('screen').querySelectorAll('.bcol').forEach(function (c) { c.classList.remove('dragover'); });
    }
    function cancel() {
      var was = dragging;
      cleanup();
      if (was) { card._dragged = true; renderBoard(); }
    }
    function up(ev) {
      var col = dragging ? colAt(ev.clientX, ev.clientY) : null;
      var was = dragging;
      cleanup();
      if (!was) return;
      card._dragged = true;
      if (!col) { renderBoard(); return; }
      var target = col.getAttribute('data-col');
      var cur = info.month ? 'done' : (info.status || null);
      if (!info.month && target === 'progress' && cur !== 'progress') {
        installerDialog(info, function (name) {
          if (name === null) { renderBoard(); return; } // cancel: revert, nothing persisted
          info.status = 'progress';
          setBatchStatus(info, 'progress', name);
          renderBoard();
        });
        return;
      }
      if (cur !== target) {
        if (target === 'backlog' && cur) {
          /* Moving a card BACK to 未开始 needs a confirmation first. */
          confirmModal(t('boardBacklog'), t('webConfirmBacklog'), t('ok'), function () {
            if (info.month) setBatchStatus(info, 'backlog', null);
            else { info.status = 'backlog'; setBatchStatus(info, 'backlog', undefined); }
            renderBoard();
          });
          return;
        }
        if (info.month) setBatchStatus(info, target, null);
        else { info.status = target; setBatchStatus(info, target, undefined); }
      }
      renderBoard();
    }
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
  });
}

function openProject(id) {
  if (!S.store.projects.some(function (p) { return p.id === id; })) return;
  S.store.activeId = id;
  saveStore();
  renderProject();
}
/* 添加机柜两步：输范围 -> 下一步选类型 -> 按类型添加（平面图格子同步类型） */
/* Known install teams (from devices + batch installers) for autocomplete. */
function knownTeams() {
  var d = data(); if (!d) return [];
  var seen = {}, out = [];
  function add(v) { v = String(v || '').trim(); if (v && !seen[v]) { seen[v] = 1; out.push(v); } }
  (d.rooms || []).forEach(function (room) {
    Object.keys(room.batchInstaller || {}).forEach(function (k) { add(room.batchInstaller[k]); });
    (room.racks || []).forEach(function (rk) { (rk.devices || []).forEach(function (dev) { add(dev.team); }); });
  });
  return out.sort();
}
function teamDatalist(id) {
  return '<datalist id="' + id + '">' + knownTeams().map(function (tm) { return '<option value="' + esc(tm) + '">'; }).join('') + '</datalist>';
}
function openAddRackModal(room) {
  var box = openModal(modalHead(t('elevAddRackTitle'))
    + '<div class="frow"><label>' + esc(t('elevFldRack')) + '</label>'
    + '<input type="text" id="arInput" placeholder="' + esc(t('webRackRangeHint')) + '"></div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="arNext">' + esc(t('webNext')) + '</button></div>');
  var inp = box.querySelector('#arInput'); inp.focus();
  function next() {
    var parsed = C.parseRackInput(inp.value.trim());
    if (parsed.error) { toast(t('webRackRangeErr'), true); return; }
    var types = ['rack', 'shikra', 'switch', 'idf', 'empty', 'none'];
    box.innerHTML = modalHead(t('elevAddRackTitle'))
      + '<p>' + esc(t('webRackTypeAsk', { list: parsed.names.join(', ') })) + '</p>'
      + '<div class="fp-batch" style="display:flex">' + types.map(function (ty) {
          return '<button type="button" class="btn ghost sm" data-artype="' + ty + '">' + esc(t(FP_TYPE_KEY[ty])) + '</button>';
        }).join('') + '</div>'
      + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button></div>';
    box.querySelectorAll('[data-artype]').forEach(function (b) {
      b.addEventListener('click', function () {
        var ty = b.getAttribute('data-artype');
        var added = 0, skipped = 0;
        parsed.names.forEach(function (nm) {
          if (C.findRack(room, nm)) skipped++;
          else { C.addRack(room, nm); added++; }
          if (room.floorPlan) {
            room.floorPlan.cells = room.floorPlan.cells || {};
            room.floorPlan.cells[nm] = ty;
          }
        });
        closeModal();
        saveStore(); renderRoom(room.id);
        toast(t('webRackAdded', { n: added, s: skipped }), !added);
      });
    });
  }
  box.querySelector('#arNext').addEventListener('click', next);
  inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') next(); });
}
function textPromptModal(title, label, initial, onOk, placeholder) {
  var box = openModal(modalHead(title)
    + '<div class="frow"><label>' + esc(label) + '</label><input type="text" id="tpInput" placeholder="' + esc(placeholder || '') + '" value="' + esc(initial || '') + '"></div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="tpOk">' + esc(t('ok')) + '</button></div>');
  var inp = box.querySelector('#tpInput');
  inp.focus(); inp.select();
  box.querySelector('#tpOk').addEventListener('click', function () {
    var v = inp.value.trim();
    closeModal();
    onOk(v);
  });
  inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') box.querySelector('#tpOk').click(); });
}
function confirmModal(title, msg, okLabel, onOk) {
  var box = openModal(modalHead(title) + '<p>' + esc(msg) + '</p>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn danger" id="cfOk">' + esc(okLabel) + '</button></div>');
  box.querySelector('#cfOk').addEventListener('click', function () { closeModal(); onOk(); });
}
function boardNewProject() {
  // 新建：先选方式 —「导入文件」先选 项目组 + 机房，再选文件（房间按文件的
  // Room 列自动分，不再预先锁定某个房间）；「手动输入」逐级选/建
  // 项目组 -> 机房 -> 房间，然后进房间手动加设备。
  function projOpts() {
    return S.store.projects.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('')
      + '<option value="__new__">' + esc(t('webNewLevel')) + '</option>';
  }
  function showChoice() {
    var box = openModal(modalHead(t('webNewBtn'))
      + '<div class="grid" style="grid-template-columns:1fr 1fr 1fr;gap:10px">'
      + '<div class="card" id="nwChoiceImport"><span class="ttl">' + esc(t('webImportFileBtn')) + '</span><div class="meta">' + esc(t('webNewImportHint')) + '</div></div>'
      + '<div class="card" id="nwChoiceManual"><span class="ttl">' + esc(t('webNewManual')) + '</span><div class="meta">' + esc(t('webNewManualHint')) + '</div></div>'
      + '<div class="card" id="nwChoiceShikra"><span class="ttl">' + esc(t('webNewShikra')) + '</span><div class="meta">' + esc(t('webNewShikraHint')) + '</div></div>'
      + '</div>'
      + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button></div>');
    box.querySelector('#nwChoiceImport').addEventListener('click', showImport);
    box.querySelector('#nwChoiceManual').addEventListener('click', showManual);
    box.querySelector('#nwChoiceShikra').addEventListener('click', showShikra);
  }
  function wireProjSite(box, afterSite) {
    function curProj() {
      var sel = box.querySelector('#nwProjSel');
      return S.store.projects.filter(function (p) { return p.id === sel.value; })[0] || null;
    }
    function fillSites() {
      var p = curProj();
      var sel = box.querySelector('#nwSiteSel');
      sel.innerHTML = (p ? p.data.sites.map(function (st) { return '<option value="' + esc(st.id) + '">' + esc(st.name) + '</option>'; }).join('') : '')
        + '<option value="__new__">' + esc(t('webNewLevel')) + '</option>';
      box.querySelector('#nwSiteName').style.display = sel.value === '__new__' ? '' : 'none';
      if (afterSite) afterSite();
    }
    box.querySelector('#nwProjSel').addEventListener('change', function () {
      box.querySelector('#nwProjName').style.display = this.value === '__new__' ? '' : 'none';
      fillSites();
    });
    box.querySelector('#nwSiteSel').addEventListener('change', function () {
      box.querySelector('#nwSiteName').style.display = this.value === '__new__' ? '' : 'none';
      if (afterSite) afterSite();
    });
    fillSites();
    return curProj;
  }
  function resolveProjSite(box, curProj) {
    var projSel = box.querySelector('#nwProjSel');
    var p;
    if (projSel.value === '__new__') {
      var nm = box.querySelector('#nwProjName').value.trim();
      if (!nm) return null;
      p = { id: C.uid(), name: nm, data: C.normalizeData(C.emptyData(), t('elevDefaultSite')), boardStatus: 'backlog' };
      S.store.projects.push(p);
    } else p = curProj();
    if (!p) return null;
    S.store.activeId = p.id;
    var d = p.data;
    var siteSel = box.querySelector('#nwSiteSel');
    var site;
    if (siteSel.value === '__new__') {
      var sn = box.querySelector('#nwSiteName').value.trim();
      if (!sn) return null;
      site = { id: C.uid(), name: sn };
      d.sites.push(site);
    } else site = C.siteById(d, siteSel.value) || d.sites[0];
    if (!site) return null;
    return { project: p, site: site };
  }
  function projSiteRows() {
    return '<div class="frow"><label>' + esc(t('webLevelProject')) + '</label><select class="inp" id="nwProjSel">' + projOpts() + '</select>'
      + '<input type="text" id="nwProjName" placeholder="' + esc(t('webNewLevel')) + '" style="display:none"></div>'
      + '<div class="frow"><label>' + esc(t('webLevelSite')) + '</label><select class="inp" id="nwSiteSel"></select>'
      + '<input type="text" id="nwSiteName" placeholder="' + esc(t('webNewLevel')) + '" style="display:none"></div>';
  }
  function showImport() {
    var box = openModal(modalHead(t('webNewBtn') + ' · ' + t('webImportFileBtn'))
      + projSiteRows()
      + '<div class="mfoot"><button type="button" class="btn ghost" id="nwBack">' + esc(t('back')) + '</button>'
      + '<button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
      + '<span class="spacer"></span>'
      + '<button type="button" class="btn" id="nwPick">' + esc(t('webPickFile')) + '</button>'
      + '<input type="file" id="nwFile" accept=".xlsx,.xls,.csv" hidden></div>');
    var curProj = wireProjSite(box, null);
    box.querySelector('#nwBack').addEventListener('click', showChoice);
    box.querySelector('#nwPick').addEventListener('click', function () { box.querySelector('#nwFile').click(); });
    box.querySelector('#nwFile').addEventListener('change', function () {
      var file = this.files && this.files[0];
      this.value = '';
      if (!file) return;
      var chain = resolveProjSite(box, curProj);
      if (!chain) { toast(t('webNewLevel'), true); return; }
      saveStore();
      var installDate = C.parseFilenameDate(file.name) || null; /* else file date in wizard */
      closeModal();
      openImportWizard(null, { file: file, installDate: installDate, siteId: chain.site.id });
    });
  }
  function showManual() {
    var box = openModal(modalHead(t('webNewBtn') + ' · ' + t('webNewManual'))
      + projSiteRows()
      + '<div class="frow"><label>' + esc(t('webLevelRoom')) + '</label><select class="inp" id="nwRoomSel"></select>'
      + '<input type="text" id="nwRoomName" placeholder="' + esc(t('webNewLevel')) + '" style="display:none"></div>'
      + '<div class="mfoot"><button type="button" class="btn ghost" id="nwBack">' + esc(t('back')) + '</button>'
      + '<button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
      + '<span class="spacer"></span>'
      + '<button type="button" class="btn" id="nwOk">' + esc(t('ok')) + '</button></div>');
    function fillRooms() {
      var p = S.store.projects.filter(function (x) { return x.id === box.querySelector('#nwProjSel').value; })[0] || null;
      var siteSel = box.querySelector('#nwSiteSel');
      var sel = box.querySelector('#nwRoomSel');
      var rooms = p ? p.data.rooms.filter(function (r) { return r.siteId === siteSel.value; }) : [];
      sel.innerHTML = rooms.map(function (r) { return '<option value="' + esc(r.id) + '">' + esc(r.name) + '</option>'; }).join('')
        + '<option value="__new__">' + esc(t('webNewLevel')) + '</option>';
      box.querySelector('#nwRoomName').style.display = sel.value === '__new__' ? '' : 'none';
    }
    var curProj = wireProjSite(box, fillRooms);
    box.querySelector('#nwRoomSel').addEventListener('change', function () {
      box.querySelector('#nwRoomName').style.display = this.value === '__new__' ? '' : 'none';
    });
    box.querySelector('#nwBack').addEventListener('click', showChoice);
    box.querySelector('#nwOk').addEventListener('click', function () {
      var chain = resolveProjSite(box, curProj);
      if (!chain) { toast(t('webNewLevel'), true); return; }
      var d = chain.project.data;
      var roomSel = box.querySelector('#nwRoomSel');
      var room;
      if (roomSel.value === '__new__') {
        var rn = box.querySelector('#nwRoomName').value.trim();
        if (!rn) { toast(t('webNewLevel'), true); return; }
        room = d.rooms.filter(function (r) { return r.name === rn && r.siteId === chain.site.id; })[0] || C.addRoom(d, rn, '', 48, '', chain.site.id);
      } else room = C.roomById(d, roomSel.value);
      if (!room) { toast(t('webNewLevel'), true); return; }
      saveStore();
      openManualForm(chain.project, chain.site, room);
    });
  }
  /* Shikra: step 1 — project/site chain + total count, then the group form. */
  function showShikra() {
    var box = openModal(modalHead(t('webNewBtn') + ' · ' + t('webNewShikra'))
      + projSiteRows()
      + '<div class="frow"><label>' + esc(t('shkTotal')) + '</label><input type="number" min="1" value="20" class="inp" id="nwShkTotal"></div>'
      + '<div class="mfoot"><button type="button" class="btn ghost" id="nwBack">' + esc(t('back')) + '</button>'
      + '<button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
      + '<span class="spacer"></span>'
      + '<button type="button" class="btn" id="nwOk">' + esc(t('ok')) + '</button></div>');
    var curProj = wireProjSite(box, null);
    box.querySelector('#nwBack').addEventListener('click', showChoice);
    box.querySelector('#nwOk').addEventListener('click', function () {
      var chain = resolveProjSite(box, curProj);
      if (!chain) { toast(t('webNewLevel'), true); return; }
      var total = Math.max(1, parseInt(box.querySelector('#nwShkTotal').value, 10) || 0);
      saveStore();
      openShikraForm(chain.project, chain.site, total);
    });
  }
  showChoice();
}
/* ==================== manual input （手动输入） ==================== */
var MAN = null; // live manual-editor state
function openManualForm(project, site, room) {
  var d = project.data;
  var rooms = d.rooms.filter(function (r) { return r.siteId === site.id; });
  var box = openModal(modalHead(t('webNewBtn') + ' · ' + t('webNewManual'))
    + '<div class="frow"><label>' + esc(t('manStart')) + '</label><input type="text" class="inp" id="manStart" placeholder="A01"></div>'
    + '<div class="frow"><label>' + esc(t('webLevelRoom')) + '</label><select class="inp" id="manRoomSel">'
    + rooms.map(function (r) { return '<option value="' + esc(r.id) + '"' + (r.id === room.id ? ' selected' : '') + '>' + esc(r.name) + '</option>'; }).join('')
    + '<option value="__new__">' + esc(t('webNewLevel')) + '</option></select>'
    + '<input type="text" id="manRoomName" placeholder="' + esc(t('webNewLevel')) + '" style="display:none"></div>'
    + '<div class="frow"><label>' + esc(t('manTotal')) + '</label><input type="number" min="1" value="5" class="inp" id="manTotal"></div>'
    + '<div class="frow"><label>' + esc(t('manDate')) + '</label><input type="date" class="inp" id="manDate" value="' + esc(C.today()) + '"></div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<span class="spacer"></span>'
    + '<button type="button" class="btn" id="manGen">' + esc(t('manGenList')) + '</button></div>');
  box.querySelector('#manRoomSel').addEventListener('change', function () {
    box.querySelector('#manRoomName').style.display = this.value === '__new__' ? '' : 'none';
  });
  box.querySelector('#manGen').addEventListener('click', function () {
    var roomSel = box.querySelector('#manRoomSel');
    var rm;
    if (roomSel.value === '__new__') {
      var rn = box.querySelector('#manRoomName').value.trim();
      if (!rn) { toast(t('webNewLevel'), true); return; }
      rm = d.rooms.filter(function (r) { return r.name === rn && r.siteId === site.id; })[0] || C.addRoom(d, rn, '', 48, '', site.id);
    } else rm = C.roomById(d, roomSel.value);
    if (!rm) { toast(t('webNewLevel'), true); return; }
    var start = box.querySelector('#manStart').value.trim() || 'A01';
    var total = Math.max(1, parseInt(box.querySelector('#manTotal').value, 10) || 1);
    var date = box.querySelector('#manDate').value || C.today();
    saveStore();
    var firstModel = (d.lib[0] && d.lib[0].model) || '';
    var rows = [];
    for (var i = 0; i < total; i++) rows.push({ rack: C.rackNameAt(start, i), ru: '1', model: firstModel });
    openManualEditor({ project: project, site: site, room: rm, d: d, total: total, date: date, rows: rows, openDrop: null, libAddOpen: false, exceedPrompted: 0, detailRow: -1 });
  });
}
function manItems() {
  var items = [];
  MAN.rows.forEach(function (row, ri) {
    C.parseRuList(row.ru).forEach(function (ru) {
      items.push({ rack: row.rack, ru: ru, u: C.libU(MAN.d, row.model) || 1, model: row.model, row: ri });
    });
  });
  return items;
}
function manConflicts() { return C.checkManualConflicts(MAN.room, manItems()); }
function manModelLabel(model) {
  var u = C.libU(MAN.d, model) || 1, ty = C.libType(MAN.d, model);
  return esc(model) + ' <span class="muted-sm">' + esc(C.modelDisplay(u, ty)) + '</span>';
}
function manLibGroups() {
  var order = ['GPU', 'CPU', 'Switch', 'BMC', '其他'];
  var groups = {};
  (MAN.d.lib || []).forEach(function (e) {
    var ty = e.type || '其他';
    (groups[ty] = groups[ty] || []).push(e);
  });
  return order.concat(Object.keys(groups).filter(function (k) { return order.indexOf(k) < 0; }))
    .filter(function (k) { return groups[k]; }).map(function (k) { return { type: k, items: groups[k] }; });
}
function renderManEditor() {
  var conflicts = manConflicts();
  var items = manItems();
  var count = items.length;
  var byRow = {};
  conflicts.forEach(function (cf) { (byRow[cf.row] = byRow[cf.row] || []).push(cf); });
  var html = modalHead(t('webNewBtn') + ' · ' + t('webNewManual'))
    + '<div class="man-top"><span id="manCount">' + esc(t('manEntered', { n: count, total: MAN.total })) + '</span>'
    + '<span id="manBadge" class="man-badge' + (conflicts.length ? ' bad' : ' ok') + '">' + esc(t('manConflict', { n: conflicts.length })) + '</span>'
    + '<span class="small">' + esc(MAN.room.name) + ' · ' + esc(MAN.date) + '</span></div>'
    + '<div class="man-scroll"><table class="tbl man-tbl"><thead><tr><th>' + esc(t('manStart')) + '</th><th>' + esc(t('manRu')) + '</th><th>' + esc(t('manModel')) + '</th></tr></thead><tbody id="manBody">';
  MAN.rows.forEach(function (row, i) {
    var bad = !!byRow[i];
    var drop = '';
    if (MAN.openDrop === i) {
      drop = '<div class="man-drop">';
      manLibGroups().forEach(function (g) {
        drop += '<div class="man-drop-type">' + esc(g.type) + '</div>';
        g.items.forEach(function (e) {
          drop += '<button type="button" class="man-drop-opt" data-model="' + esc(e.model) + '">' + esc(e.model) + ' <span class="muted-sm">' + esc(C.modelDisplay(e.u, e.type || '')) + '</span></button>';
        });
      });
      drop += '</div>';
    }
    html += '<tr data-row="' + i + '"' + (bad ? ' class="conflict"' : '') + '>'
      + '<td><input type="text" class="inp man-rack" data-i="' + i + '" value="' + esc(row.rack) + '"></td>'
      + '<td><input type="text" class="inp man-ru' + (bad ? ' conflict' : '') + '" data-i="' + i + '" value="' + esc(row.ru) + '"></td>'
      + '<td><div class="man-model-wrap"><button type="button" class="btn ghost sm man-model-btn" data-i="' + i + '">' + (row.model ? manModelLabel(row.model) : esc(t('manNoModel'))) + ' ▾</button>' + drop + '</div>'
      + (bad ? ' <span class="man-conflict-tag">⚠ ' + esc(t('manConflict', { n: byRow[i].length })) + '</span>' : '') + '</td></tr>';
  });
  html += '</tbody></table></div>'
    + (MAN.openDrop !== null ? '<div class="man-dropback" id="manDropback"></div>' : '')
    + '<div id="manDetail" class="man-detail"' + (MAN.detailRow < 0 ? ' hidden' : '') + '></div>'
    + '<h3 class="man-lib-head">' + esc(t('manLib')) + '<button type="button" class="btn ghost sm" id="manAddModelBtn" style="float:right">' + esc(t('manAddModel')) + '</button></h3>'
    + '<div id="manAddForm" class="man-addform"' + (MAN.libAddOpen ? '' : ' hidden') + '>'
    + '<div class="frow"><label>' + esc(t('manFullModel')) + '</label><input type="text" class="inp" id="manNewModel"></div>'
    + '<div class="frow"><label>' + esc(t('manU')) + '</label><input type="number" min="1" value="2" class="inp" id="manNewU"></div>'
    + '<div class="frow"><label>' + esc(t('manType')) + '</label><select class="inp" id="manNewType">'
    + C.MODEL_TYPES.map(function (ty) { return '<option value="' + esc(ty) + '">' + esc(ty) + '</option>'; }).join('')
    + '<option value="其他">' + esc(t('manTypeOther')) + '</option></select></div>'
    + '<button type="button" class="btn sm" id="manSaveModelBtn">' + esc(t('manAddModel')) + '</button></div>'
    + '<div class="man-lib">' + manLibGroups().map(function (g) {
      return '<div class="man-lib-type">' + esc(g.type) + '</div>' + g.items.map(function (e) {
        return '<div class="man-lib-item">' + esc(e.model) + ' <span class="muted-sm">' + esc(C.modelDisplay(e.u, e.type || '')) + '</span></div>';
      }).join('');
    }).join('') + '</div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<span class="spacer"></span>'
    + '<button type="button" class="btn" id="manSave">' + esc(t('saveBtn')) + '</button></div>';
  var box = openModal(html, true);
  if (MAN.detailRow >= 0) manShowDetail();
  wireManEditor(box);
}
function manLiveUpdate() {
  /* Live count + conflict badge + row highlighting, WITHOUT rebuilding the
     table — the cursor stays where the user is typing. */
  var conflicts = manConflicts();
  var count = manItems().length;
  var cEl = document.querySelector('#manCount');
  if (cEl) cEl.textContent = t('manEntered', { n: count, total: MAN.total });
  var bEl = document.querySelector('#manBadge');
  if (bEl) {
    bEl.textContent = t('manConflict', { n: conflicts.length });
    bEl.className = 'man-badge' + (conflicts.length ? ' bad' : ' ok');
  }
  var byRow = {};
  conflicts.forEach(function (cf) { (byRow[cf.row] = byRow[cf.row] || []).push(cf); });
  document.querySelectorAll('#manBody tr[data-row]').forEach(function (tr) {
    var i = parseInt(tr.getAttribute('data-row'), 10);
    var bad = !!byRow[i];
    tr.classList.toggle('conflict', bad);
    var ru = tr.querySelector('.man-ru');
    if (ru) ru.classList.toggle('conflict', bad);
  });
  if (count > MAN.total && MAN.exceedPrompted !== count) {
    MAN.exceedPrompted = count;
    manExceedPrompt(count);
  } else if (count <= MAN.total) {
    MAN.exceedPrompted = 0;
  }
}
function manExceedPrompt(count) {
  var excess = count - MAN.total;
  var box = openModal(modalHead(t('manTotal'))
    + '<p>' + esc(t('manTotalAsk', { n: count, total: MAN.total })) + '</p>'
    + '<div class="mfoot"><button type="button" class="btn ghost" id="manKeep">' + esc(t('manKeepTotal')) + '</button>'
    + '<button type="button" class="btn" id="manChange">' + esc(t('manChangeTotal', { n: count })) + '</button></div>');
  box.querySelector('#manChange').addEventListener('click', function () {
    MAN.total = count;
    renderManEditor();
  });
  box.querySelector('#manKeep').addEventListener('click', function () {
    var box2 = openModal(modalHead(t('manTotal'))
      + '<p>' + esc(t('manDeleteExcess', { n: excess, total: MAN.total })) + '</p>'
      + '<div class="mfoot"><button type="button" class="btn ghost" id="manSelfDel">' + esc(t('manSelfDelete')) + '</button>'
      + '<button type="button" class="btn" id="manDelEx">' + esc(t('manDeleteExcessBtn', { n: excess })) + '</button></div>');
    box2.querySelector('#manSelfDel').addEventListener('click', function () { renderManEditor(); });
    box2.querySelector('#manDelEx').addEventListener('click', function () {
      var left = excess;
      for (var i = MAN.rows.length - 1; i >= 0 && left > 0; i--) {
        var parts = C.parseRuList(MAN.rows[i].ru);
        while (parts.length && left > 0) { parts.pop(); left--; }
        MAN.rows[i].ru = parts.join(' ');
      }
      renderManEditor();
    });
  });
}
function manShowDetail() {
  var host = document.querySelector('#manDetail');
  if (!host || MAN.detailRow < 0) return;
  var row = MAN.rows[MAN.detailRow];
  var conflicts = manConflicts().filter(function (cf) { return cf.row === MAN.detailRow; });
  if (!conflicts.length || !row) { host.hidden = true; return; }
  var cf = conflicts[0];
  var html;
  if (cf.kind === 'saved' && cf.existing) {
    var ex = cf.existing;
    html = '<b>' + esc(t('manOrigTitle')) + '</b> — ' + esc(MAN.room.name) + ' · ' + esc(row.rack) + ' · RU' + ex.ru + '–' + (ex.ru + ex.u - 1)
      + '<br>' + esc(ex.model) + ' (' + ex.u + 'U) · ' + esc(t('manDate')) + ' ' + esc(ex.installDate || '')
      + '<br>Eth0: ' + esc(ex.eth0 || '—') + ' · Eth1: ' + esc(ex.eth1 || '—') + ' · BMC: ' + esc(ex.bmc || '—')
      + '<br>PSU1: ' + esc(ex.psu1 || '—') + ' · PSU2: ' + esc(ex.psu2 || '—');
    if (cf.sameModel) html += '<br><span style="color:var(--accent-dark);font-weight:700">' + esc(t('manSameOverwrite')) + '</span>';
    else html += '<br><span style="color:var(--danger);font-weight:700">' + esc(t('manBlocked')) + '</span>';
  } else {
    html = '<b>' + esc(t('manOrigNone')) + '</b><br>' + esc(row.rack) + ' · RU' + cf.from + '–' + cf.to + ' — ' + esc(t('manBlocked'));
  }
  host.innerHTML = html;
  host.hidden = false;
}
function wireManEditor(box) {
  box.querySelectorAll('.man-rack').forEach(function (inp) {
    inp.addEventListener('change', function () {
      var i = parseInt(inp.getAttribute('data-i'), 10);
      var names = MAN.rows.map(function (r) { return r.rack; });
      var res = C.resequenceRackNames(names, i, inp.value);
      res.forEach(function (nm, j) { MAN.rows[j].rack = nm; });
      MAN.openDrop = null;
      renderManEditor();
    });
  });
  box.querySelectorAll('.man-ru').forEach(function (inp) {
    inp.addEventListener('input', function () {
      var i = parseInt(inp.getAttribute('data-i'), 10);
      MAN.rows[i].ru = inp.value;
      manLiveUpdate();
    });
  });
  box.querySelectorAll('.man-model-btn').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var i = parseInt(btn.getAttribute('data-i'), 10);
      MAN.openDrop = MAN.openDrop === i ? null : i;
      renderManEditor();
    });
  });
  box.querySelectorAll('.man-drop-opt').forEach(function (opt) {
    opt.addEventListener('click', function () {
      var row = opt.closest('tr');
      var i = parseInt(row.getAttribute('data-row'), 10);
      MAN.rows[i].model = opt.getAttribute('data-model');
      MAN.openDrop = null;
      renderManEditor();
    });
  });
  var back = box.querySelector('#manDropback');
  if (back) back.addEventListener('click', function () { MAN.openDrop = null; renderManEditor(); });
  box.querySelectorAll('#manBody tr[data-row]').forEach(function (tr) {
    tr.addEventListener('click', function (e) {
      if (e.target.closest('input') || e.target.closest('button')) return;
      var i = parseInt(tr.getAttribute('data-row'), 10);
      if (!tr.classList.contains('conflict')) return;
      MAN.detailRow = i;
      manShowDetail();
    });
  });
  box.querySelector('#manAddModelBtn').addEventListener('click', function () {
    MAN.libAddOpen = !MAN.libAddOpen;
    renderManEditor();
  });
  var saveModelBtn = box.querySelector('#manSaveModelBtn');
  if (saveModelBtn) saveModelBtn.addEventListener('click', function () {
    var model = box.querySelector('#manNewModel').value.trim();
    var u = Math.max(1, parseInt(box.querySelector('#manNewU').value, 10) || 1);
    var ty = box.querySelector('#manNewType').value;
    if (!model) { toast(t('manFullModel'), true); return; }
    C.libRemember(MAN.d, model, u, 'manual', ty);
    saveStore();
    MAN.libAddOpen = false;
    renderManEditor();
  });
  box.querySelector('#manSave').addEventListener('click', manSave);
}
function manSave() {
  var items = manItems();
  var missing = items.filter(function (it) { return !it.model; });
  if (missing.length) { toast(t('manNoModel'), true); return; }
  var conflicts = manConflicts();
  var blocked = conflicts.filter(function (cf) { return cf.kind === 'within' || (cf.kind === 'saved' && !cf.sameModel); });
  if (blocked.length) {
    var first = blocked[0];
    MAN.detailRow = first.row;
    toast(t('manBlocked'), true);
    renderManEditor();
    return;
  }
  var d = MAN.d, room = MAN.room;
  var batch = ++d.batchSeq;
  items.forEach(function (it) {
    var rack = C.findRack(room, it.rack) || C.addRack(room, it.rack);
    /* Same model overlapping the saved device: overwrite it with the new
       time, keeping the saved ports. (Blocked earlier if a different model
       occupies the range, so any overlap left here is same-model.) */
    var existing = C.overlap(rack, it.ru, it.u);
    if (existing && existing.model === it.model) {
      Object.assign(existing, C.normalizeDevice({
        id: existing.id, model: it.model, ru: it.ru, u: it.u, installDate: MAN.date,
        doneAt: existing.doneAt, team: existing.team || '', port: existing.port || '',
        batch: batch, eth0: existing.eth0, eth1: existing.eth1, bmc: existing.bmc,
        psu1: existing.psu1, psu2: existing.psu2, extra: existing.extra || {}
      }));
      return;
    }
    if (existing) return; /* safety net: different model — never add over it */
    var ndv = C.addDevice(d, rack, { model: it.model, ru: it.ru, u: it.u }, batch);
    ndv.installDate = MAN.date;
    C.libRemember(d, it.model, it.u, 'manual', C.libType(d, it.model));
  });
  syncFloorPlanAfterImport(room);
  saveStore();
  closeModal();
  MAN = null;
  toast(t('manSaved', { n: items.length }));
  rerender();
}
function openManualEditor(M) { MAN = M; renderManEditor(); }

/* ==================== Shikra Rack ==================== */
var SHK = null; // live Shikra state
function openShikraForm(project, site, total) {
  var d = project.data;
  var rooms = d.rooms.filter(function (r) { return r.siteId === site.id; });
  var box = openModal(modalHead(t('webNewBtn') + ' · ' + t('webNewShikra'))
    + '<div class="frow"><label>' + esc(t('shkStart')) + '</label><input type="text" class="inp" id="shkStart" placeholder="M2"></div>'
    + '<div class="frow"><label>' + esc(t('webLevelRoom')) + '</label><select class="inp" id="shkRoomSel">'
    + rooms.map(function (r) { return '<option value="' + esc(r.id) + '">' + esc(r.name) + '</option>'; }).join('')
    + '<option value="__new__">' + esc(t('webNewLevel')) + '</option></select>'
    + '<input type="text" id="shkRoomName" placeholder="' + esc(t('webNewLevel')) + '" style="display:none"></div>'
    + '<div class="frow"><label>' + esc(t('shkSetSize')) + '</label><input type="number" min="1" value="5" class="inp" id="shkSize"></div>'
    + '<div class="frow"><label>' + esc(t('elevFldInstallDate')) + '</label><input type="date" class="inp" id="shkDate" value="' + esc(C.today()) + '"></div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<span class="spacer"></span>'
    + '<button type="button" class="btn" id="shkGen">' + esc(t('shkGenGroups')) + '</button></div>');
  box.querySelector('#shkRoomSel').addEventListener('change', function () {
    box.querySelector('#shkRoomName').style.display = this.value === '__new__' ? '' : 'none';
  });
  box.querySelector('#shkGen').addEventListener('click', function () {
    var roomSel = box.querySelector('#shkRoomSel');
    var rm;
    if (roomSel.value === '__new__') {
      var rn = box.querySelector('#shkRoomName').value.trim();
      if (!rn) { toast(t('webNewLevel'), true); return; }
      rm = d.rooms.filter(function (r) { return r.name === rn && r.siteId === site.id; })[0] || C.addRoom(d, rn, '', 48, '', site.id);
    } else rm = C.roomById(d, roomSel.value);
    if (!rm) { toast(t('webNewLevel'), true); return; }
    var start = box.querySelector('#shkStart').value.trim() || 'M2';
    var size = Math.max(1, parseInt(box.querySelector('#shkSize').value, 10) || 5);
    saveStore();
    var groups = C.shikraGroups(total, start, size).map(function (g) {
      return { start: g.start, size: g.size, roomId: rm.id, marks: {} };
    });
    openShikraGroups({ project: project, site: site, room: rm, d: d, total: total, groups: groups, sel: {}, date: box.querySelector('#shkDate').value || C.today() });
  });
}
function shkRoomsOptions(selId) {
  var d = SHK.d;
  return d.rooms.filter(function (r) { return r.siteId === SHK.site.id; })
    .map(function (r) { return '<option value="' + esc(r.id) + '"' + (r.id === selId ? ' selected' : '') + '>' + esc(r.name) + '</option>'; }).join('');
}
function renderShikraGroups() {
  var html = modalHead(t('webNewBtn') + ' · ' + t('webNewShikra'))
    + '<p class="hint">' + esc(t('shkTotalText', { n: SHK.total })) + '</p>'
    + '<div id="shkGroups">';
  SHK.groups.forEach(function (g, gi) {
    html += '<div class="shk-group" data-gi="' + gi + '">'
      + '<span class="shk-idx">' + (gi + 1) + '</span>'
      + '<label>' + esc(t('shkStart')) + ' <input type="text" class="inp shk-start" data-gi="' + gi + '" value="' + esc(g.start) + '"></label>'
      + '<label>' + esc(t('webLevelRoom')) + ' <select class="inp shk-room" data-gi="' + gi + '">' + shkRoomsOptions(g.roomId) + '</select></label>'
      + '<label>' + esc(t('shkSetSize')) + ' <input type="number" min="1" class="inp shk-size" data-gi="' + gi + '" value="' + g.size + '"></label>'
      + '<span class="shk-members"><span class="small">' + esc(t('shkMembers')) + '</span> '
      + C.shikraRacks(g.start, g.size).map(function (nm) {
        var mk = g.marks[nm] || {};
        var tags = (mk.aoc ? ' AOC' : '') + (mk.bmc ? ' BMC' : '');
        return '<button type="button" class="chip' + (SHK.sel[nm] ? ' sel' : '') + (tags ? ' marked' : '') + '" data-chip="' + esc(nm) + '" data-gi="' + gi + '">' + esc(nm) + (tags ? ' ·' + esc(tags) : '') + '</button>';
      }).join('') + '</span></div>';
  });
  html += '</div>';
  var selNames = Object.keys(SHK.sel).filter(function (k) { return SHK.sel[k]; });
  if (selNames.length) {
    var first = null;
    SHK.groups.forEach(function (g) {
      selNames.forEach(function (nm) { if (!first && g.marks[nm]) first = g.marks[nm]; });
    });
    first = first || {};
    html += '<div class="shk-mark"><span class="small">' + esc(selNames.join('、')) + '</span> '
      + '<button type="button" class="btn sm' + (first.aoc ? '' : ' ghost') + '" id="shkAocTgl">AOC' + (first.aoc ? ' ✓' : '') + '</button>'
      + '<label class="small">RU <input type="number" min="1" class="inp shk-ru" id="shkAocRu" value="' + (first.aocRu || 47) + '"></label>'
      + '<button type="button" class="btn sm' + (first.bmc ? '' : ' ghost') + '" id="shkBmcTgl">BMC' + (first.bmc ? ' ✓' : '') + '</button>'
      + '<label class="small">RU <input type="number" min="1" class="inp shk-ru" id="shkBmcRu" value="' + (first.bmcRu || 45) + '"></label></div>';
  }
  html += '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<span class="spacer"></span>'
    + '<button type="button" class="btn" id="shkSave">' + esc(t('saveBtn')) + '</button></div>';
  var box = openModal(html, true);
  box.querySelectorAll('.shk-start').forEach(function (inp) {
    inp.addEventListener('change', function () {
      var gi = parseInt(inp.getAttribute('data-gi'), 10);
      SHK.groups[gi].start = inp.value.trim() || SHK.groups[gi].start;
      shkRebalance(gi);
      renderShikraGroups();
    });
  });
  box.querySelectorAll('.shk-size').forEach(function (inp) {
    inp.addEventListener('change', function () {
      var gi = parseInt(inp.getAttribute('data-gi'), 10);
      SHK.groups[gi].size = Math.max(1, parseInt(inp.value, 10) || 1);
      shkRebalance(gi);
      renderShikraGroups();
    });
  });
  box.querySelectorAll('.shk-room').forEach(function (sel) {
    sel.addEventListener('change', function () {
      SHK.groups[parseInt(sel.getAttribute('data-gi'), 10)].roomId = sel.value;
    });
  });
  box.querySelectorAll('[data-chip]').forEach(function (chip) {
    chip.addEventListener('click', function () {
      var nm = chip.getAttribute('data-chip');
      if (SHK.sel[nm]) delete SHK.sel[nm]; else SHK.sel[nm] = true;
      renderShikraGroups();
    });
  });
  var aocTgl = box.querySelector('#shkAocTgl');
  if (aocTgl) aocTgl.addEventListener('click', function () {
    var on = !(SHK.groups.some(function (g) { return Object.keys(SHK.sel).some(function (nm) { return SHK.sel[nm] && g.marks[nm] && g.marks[nm].aoc; }); }));
    var ru = parseInt(box.querySelector('#shkAocRu').value, 10) || 47;
    shkSetMark('aoc', on, ru);
  });
  var bmcTgl = box.querySelector('#shkBmcTgl');
  if (bmcTgl) bmcTgl.addEventListener('click', function () {
    var on = !(SHK.groups.some(function (g) { return Object.keys(SHK.sel).some(function (nm) { return SHK.sel[nm] && g.marks[nm] && g.marks[nm].bmc; }); }));
    var ru = parseInt(box.querySelector('#shkBmcRu').value, 10) || 45;
    shkSetMark('bmc', on, ru);
  });
  ['shkAocRu', 'shkBmcRu'].forEach(function (id) {
    var inp = box.querySelector('#' + id);
    if (inp) inp.addEventListener('change', function () {
      var key = id === 'shkAocRu' ? 'aoc' : 'bmc';
      var ru = Math.max(1, parseInt(inp.value, 10) || (key === 'aoc' ? 47 : 45));
      SHK.groups.forEach(function (g) {
        Object.keys(SHK.sel).forEach(function (nm) {
          if (SHK.sel[nm] && g.marks[nm] && g.marks[nm][key]) g.marks[nm][key + 'Ru'] = ru;
        });
      });
      renderShikraGroups();
    });
  });
  box.querySelector('#shkSave').addEventListener('click', shkSave);
}
/* Rebalance after editing group `gi`, keeping AOC/BMC marks by rack name
   (a mark follows its rack when the group shifts) and rooms by start. */
function shkRebalance(gi) {
  var allMarks = {};
  SHK.groups.forEach(function (g) {
    Object.keys(g.marks || {}).forEach(function (nm) { allMarks[nm] = g.marks[nm]; });
  });
  var roomsByStart = {};
  SHK.groups.forEach(function (g) { roomsByStart[g.start] = g.roomId; });
  SHK.groups = C.rebalanceShikraGroups(SHK.groups, SHK.total, gi);
  SHK.groups.forEach(function (g) {
    g.marks = {};
    C.shikraRacks(g.start, g.size).forEach(function (nm) { if (allMarks[nm]) g.marks[nm] = allMarks[nm]; });
    g.roomId = roomsByStart[g.start] || SHK.room.id;
  });
}
function shkSetMark(kind, on, ru) {
  SHK.groups.forEach(function (g) {
    C.shikraRacks(g.start, g.size).forEach(function (nm) {
      if (!SHK.sel[nm]) return;
      g.marks[nm] = g.marks[nm] || {};
      g.marks[nm][kind] = on;
      g.marks[nm][kind + 'Ru'] = ru;
      if (!on) delete g.marks[nm][kind + 'Ru'];
    });
  });
  renderShikraGroups();
}
function shkSave() {
  var d = SHK.d, totalRacks = 0;
  SHK.groups.forEach(function (g) {
    var room = C.roomById(d, g.roomId) || SHK.room;
    var members = C.shikraRacks(g.start, g.size);
    members.forEach(function (nm) {
      if (!C.findRack(room, nm)) C.addRack(room, nm);
      room.setHints[nm] = g.size + 'RS';
      if (room.floorPlan && room.floorPlan.cells && (nm in room.floorPlan.cells)) room.floorPlan.cells[nm] = 'shikra';
    });
    var aoc = [], bmc = [];
    members.forEach(function (nm) {
      var mk = g.marks[nm] || {};
      if (mk.aoc) aoc.push({ rack: nm, ru: mk.aocRu || 47 });
      if (mk.bmc) bmc.push({ rack: nm, ru: mk.bmcRu || 45 });
    });
    room.sets.push({ id: C.uid(), label: g.size + 'RS', size: g.size, members: members, aoc: aoc, bmc: bmc, installDate: SHK.date || C.today() });
    totalRacks += members.length;
  });
  saveStore();
  closeModal();
  toast(t('shkSaved', { n: totalRacks, m: SHK.groups.length }));
  SHK = null;
  rerender();
}
function openShikraGroups(S) { SHK = S; renderShikraGroups(); }

function boardRenameProject(id) {
  var p = S.store.projects.filter(function (x) { return x.id === id; })[0];
  if (!p) return;
  textPromptModal(t('rename'), t('projNameLabel'), p.name, function (name) {
    if (!name) return;
    p.name = name;
    saveStore();
    rerender();
  });
}
function serializeProject(p) {
  return JSON.stringify({ kind: 'label-tool-elevation', version: 1, exportedAt: new Date().toISOString(), data: p.data }, null, 2);
}
function boardExportProject(id) {
  var p = S.store.projects.filter(function (x) { return x.id === id; })[0];
  if (!p) return;
  var base = p.data.rooms && p.data.rooms.length ? p.data.rooms[0].name : 'rack-elevation';
  downloadText(C.datedName(safeFileName(base) + '.rack.json'), serializeProject(p));
  toast(t('elevJsonSaved'));
}
function boardDeleteProject(id) {
  var p = S.store.projects.filter(function (x) { return x.id === id; })[0];
  if (!p) return;
  confirmModal(t('deleteBtn'), t('webConfirmDelete', { name: p.name }), t('deleteBtn'), function () {
    backupNow('delete-project');
    S.store.projects = S.store.projects.filter(function (x) { return x.id !== id; });
    if (!S.store.projects.length) {
      var np = { id: C.uid(), name: t('projDefaultName'), data: C.normalizeData(C.emptyData(), t('elevDefaultSite')), boardStatus: 'backlog' };
      S.store.projects.push(np);
    }
    if (S.store.activeId === id) S.store.activeId = S.store.projects[0].id;
    saveStore();
    renderBoard();
  });
}
function importRackJsonFile(file) {
  var reader = new FileReader();
  reader.onload = function () {
    var parsed = null, storeParsed = null;
    try {
      var o = JSON.parse(String(reader.result || ''));
      if (o && o.kind === 'label-tool-elevation' && o.data && Array.isArray(o.data.rooms)) parsed = o.data;
      else if (o && Array.isArray(o.projects)) storeParsed = o;
    } catch (e) { /* fallthrough */ }
    if (!parsed && !storeParsed) { toast(t('elevJsonBad'), true); return; }
    backupNow('import');
    if (storeParsed) {
      var ns = C.normalizeStore(storeParsed, t('projDefaultName'), t('elevDefaultSite'));
      if (!ns) { toast(t('elevJsonBad'), true); return; }
      ns.projects.forEach(function (p) { p.id = C.uid(); S.store.projects.push(p); });
      S.store.activeId = S.store.projects[S.store.projects.length - 1].id;
    } else {
      var nd = C.normalizeData(parsed, t('elevDefaultSite'));
      var nm = (nd.rooms[0] && nd.rooms[0].name) || file.name.replace(/\.rack\.json$/i, '').replace(/\.json$/i, '');
      var np = { id: C.uid(), name: nm, data: nd, boardStatus: 'backlog' };
      S.store.projects.push(np);
      S.store.activeId = np.id;
    }
    saveStore();
    toast(t('projImportedAsNew', { name: proj().name }));
    renderBoard();
  };
  reader.readAsText(file);
}
function boardRestoreModal() {
  var list = listBackups();
  var html = modalHead(t('boardRestore'));
  if (!list.length) html += '<p class="hint">' + esc(t('noDataYet')) + '</p>';
  list.forEach(function (b, i) {
    var d = new Date(b.ts);
    var cnt = b.store && b.store.projects ? b.store.projects.length : 0;
    html += '<div class="card" style="margin:8px 0"><span class="ttl">' + esc(d.toLocaleString()) + '</span>'
      + '<div class="meta">' + esc(b.reason || '') + ' · ' + esc(t('webPickProjects', { n: cnt })) + '</div>'
      + '<div class="toolbar"><button type="button" class="btn sm" data-restore="' + i + '">' + esc(t('boardRestore')) + '</button></div></div>';
  });
  html += '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button></div>';
  var box = openModal(html);
  box.querySelectorAll('[data-restore]').forEach(function (b) {
    b.addEventListener('click', function () {
      var item = list[parseInt(b.getAttribute('data-restore'), 10)];
      if (!item) return;
      backupNow('before-restore');
      var ns = C.normalizeStore(C.clone(item.store), t('projDefaultName'), t('elevDefaultSite'));
      if (ns) { S.store = ns; saveStore(); }
      closeModal();
      renderBoard();
    });
  });
}

/* ==================== project overview （机房总览） ==================== */
function renderProject() {
  S.screen = { name: 'project' };
  syncRail();
  var p = proj(), d = data();
  if (!p || !d) { renderBoard(); return; }
  C.ensureSites(d);
  var sum = C.projectSummary(d);
  var html = '<div class="crumbs"><span data-nav="board" style="cursor:pointer">' + esc(t('boardTitle')) + '</span> › <b>' + esc(p.name) + '</b></div>'
    + '<div class="toolbar"><h2 style="margin:0">' + esc(p.name) + '</h2>'
    + '<button type="button" class="btn ghost sm" id="pjDots" aria-label="···">···</button></div>'
    + '<div class="stat-cards">'
    + statCard(sum.sites, t('webStatSites')) + statCard(sum.rooms, t('webStatRooms')) + statCard(sum.racks, t('elevStatRacks'))
    + statCard(sum.devices, t('elevStatDevices')) + statCard(sum.done, t('elevDone'))
    + '</div>';
  d.sites.forEach(function (site) {
    var rooms = d.rooms.filter(function (r) { return r.siteId === site.id; });
    html += '<section class="site-block"><div class="site-head"><span class="sname">' + esc(site.name) + '</span>'
      + '<span class="small">' + esc(t('elevSiteRoomCount', { n: rooms.length })) + '</span>'
      + (isRO() ? '' : '<button type="button" class="btn ghost sm" data-sdots="' + esc(site.id) + '" aria-label="···">···</button>') + '</div>'
      + '<div class="room-grid">';
    if (!rooms.length) html += '<p class="hint">' + esc(t('elevSiteEmpty')) + '</p>';
    rooms.forEach(function (room) {
      var st = C.roomStats(room);
      var cc = C.roomConflictCount(d, room);
      html += '<div class="card' + (S.selectedRoomCardId === room.id ? ' sel' : '') + '" data-roomcard="' + esc(room.id) + '">'
        + '<div class="ttl">' + esc(room.name) + '</div>'
        + '<div class="meta">' + st.racks + ' ' + esc(t('elevStatRacks')) + ' · ' + st.devices + ' ' + esc(t('elevStatDevices')) + ' · ' + st.pct + '%</div>'
        + (cc ? '<div class="meta" style="color:var(--danger)">' + esc(t('elevConflictTitle', { n: cc })) + '</div>' : '')
        + '<div class="pbar"><i style="width:' + st.pct + '%"></i></div>'
        + '<button type="button" class="card-dots" data-rdots="' + esc(room.id) + '">···</button></div>';
    });
    html += '</div></section>';
  });
  $('screen').innerHTML = html;
  $('screen').querySelector('[data-nav="board"]').addEventListener('click', renderBoard);
  function pjAddSiteFlow() {
    textPromptModal(t('elevAddSiteTitle'), t('elevSiteNameLabel'), '', function (name) {
      if (!name) return;
      d.sites.push({ id: C.uid(), name: name });
      saveStore(); renderProject();
    });
  }
  var pjActs = {
    rename: function () { boardRenameProject(p.id); },
    import: function () { openImportWizard(null); },
    exportDev: exportDevicesExcel,
    extract: openExtractModal,
    pq: function () { S.pq = { stage: 'site', siteId: null, roomId: null, q: '' }; renderPortQuery(); },
    summary: function () { S.screen = { name: 'summary' }; renderSummary(); },
    settle: function () { if (S.settleF) S.settleF.month = ''; S.settleMode = 'month'; S.screen = { name: 'settle' }; renderSettle(); },
    saveJson: function () { boardExportProject(p.id); },
    addSite: pjAddSiteFlow
  };
  $('pjDots').addEventListener('click', function () {
    /* BD menu keep-set (user, 2026-11-30): 导入 Excel / 总结 / 结算 / 添加机房.
       导出设备表 is KEPT as a 5th item only because it has no other entry point
       in the app — removing it would strand the feature (open question). */
    var items = isRO()
      ? [
        { act: 'summary', label: t('webSummary'), fn: pjActs.summary },
        { act: 'exportDev', label: t('webExportDevices'), fn: pjActs.exportDev }
      ]
      : [
        { act: 'import', label: t('webImportExcel'), fn: pjActs.import },
        { act: 'summary', label: t('webSummary'), fn: pjActs.summary },
        { act: 'settle', label: t('webSettle'), fn: pjActs.settle },
        { act: 'addSite', label: t('webAddSite'), fn: pjActs.addSite },
        { act: 'exportDev', label: t('webExportDevices'), fn: pjActs.exportDev }
      ];
    openDotsMenu(this, items);
  });
  $('screen').querySelectorAll('[data-sdots]').forEach(function (b) {
    b.addEventListener('click', function () {
      var site = C.siteById(d, b.getAttribute('data-sdots'));
      if (!site) return;
      openDotsMenu(b, [
        { act: 'renameSite', label: t('rename'), fn: function () {
          textPromptModal(t('rename'), t('elevSiteNameLabel'), site.name, function (name) {
            if (!name) return;
            site.name = name; saveStore(); renderProject();
          });
        } },
        { act: 'addRoom', label: t('webAddRoom'), fn: function () { addRoomModal(site.id); } }
      ]);
    });
  });
  $('screen').querySelectorAll('[data-roomcard]').forEach(function (card) {
    var rid = card.getAttribute('data-roomcard');
    card.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      S.selectedRoomCardId = rid;
      $('screen').querySelectorAll('[data-roomcard]').forEach(function (x) { x.classList.toggle('sel', x.getAttribute('data-roomcard') === rid); });
    });
    card.addEventListener('dblclick', function (e) {
      if (e.target.closest('button')) return;
      S.roomSel = {};
      renderRoom(rid);
    });
  });
  $('screen').querySelectorAll('[data-rdots]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      openRoomCardMenu(b, b.getAttribute('data-rdots'));
    });
  });
}
function deleteRoomById(roomId) {
  var d = data();
  var room = d ? C.roomById(d, roomId) : null;
  if (!room) return;
  confirmModal(t('deleteBtn'), t('webConfirmDelete', { name: room.name }), t('deleteBtn'), function () {
    backupNow('delete-room');
    d.rooms = d.rooms.filter(function (r) { return r.id !== room.id; });
    saveStore(); renderProject();
  });
}
/* Room-card 「···」 menu (same component/classes as the board card menus):
   进入 / 删除 — all card-face functions live here now. */
function openRoomCardMenu(anchor, roomId) {
  closeCardMenu();
  var items = [
    { act: 'enter', label: t('webEnterRoom') },
    { act: 'elev', label: t('elevName') }
  ];
  if (!isRO()) items.push({ act: 'delete', label: t('deleteBtn') });
  var menu = document.createElement('div');
  menu.className = 'card-menu';
  menu.id = 'cardMenu';
  var rect = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, rect.right - 170) + 'px';
  menu.style.top = (rect.bottom + 4) + 'px';
  menu.innerHTML = items.map(function (it) {
    return '<button type="button" data-ritem="' + it.act + '">' + esc(it.label) + '</button>';
  }).join('');
  document.body.appendChild(menu);
  menu.querySelectorAll('[data-ritem]').forEach(function (b) {
    b.addEventListener('click', function () {
      var act = b.getAttribute('data-ritem');
      closeCardMenu();
      if (act === 'enter') { S.roomSel = {}; renderRoom(roomId); }
      else if (act === 'elev') {
        S.roomSel = {};
        renderRoom(roomId);
        var rm = C.roomById(data(), roomId);
        if (rm && rm.racks.length) openFloatWin(rm, rm.racks.map(function (r) { return r.name; }));
      }
      else if (act === 'delete') deleteRoomById(roomId);
    });
  });
  setTimeout(function () {
    document.addEventListener('click', function h(e) {
      if (!menu.contains(e.target)) { closeCardMenu(); document.removeEventListener('click', h); }
    });
  }, 0);
}
function statCard(v, k) { return '<div class="stat-card"><div class="v">' + esc(v) + '</div><div class="k">' + esc(k) + '</div></div>'; }
function addRoomModal(siteId) {
  var d = data();
  var box = openModal(modalHead(t('elevAddRoom2Title'))
    + '<div class="frow"><label>' + esc(t('elevRoom2NameLabel')) + '</label><input type="text" id="arName" placeholder="' + esc(t('elevRoom2NamePh')) + '"></div>'
    + '<div class="frow"><label>' + esc(t('elevFldHeight')) + ' (U)</label><input type="number" id="arU" value="48" min="1"></div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="arOk">' + esc(t('ok')) + '</button></div>');
  box.querySelector('#arOk').addEventListener('click', function () {
    var name = box.querySelector('#arName').value.trim();
    if (!name) return;
    C.addRoom(d, name, '', parseInt(box.querySelector('#arU').value, 10) || 48, '', siteId);
    saveStore(); closeModal(); renderProject();
  });
}
function exportDevicesExcel() {
  var d = data();
  var recs = C.allRecords(d).slice().sort(function (a, b) {
    if (a.room.name !== b.room.name) return a.room.name < b.room.name ? -1 : 1;
    if (a.rack.name !== b.rack.name) return a.rack.name < b.rack.name ? -1 : 1;
    return a.dev.ru - b.dev.ru;
  });
  var aoa = [C.DEV_HEADERS.slice()];
  recs.forEach(function (r) {
    var dv = r.dev;
    aoa.push([r.room.name, r.rack.name, dv.ru, dv.u, dv.model, dv.eth0 || '', dv.eth1 || '', dv.bmc || '', dv.psu1 || '', dv.psu2 || '', dv.installDate || '', dv.doneAt || '', dv.id]);
  });
  ensureXLSX().then(function () {
    var ws = XLSX.utils.aoa_to_sheet(aoa);
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Devices');
    XLSX.writeFile(wb, C.datedName('rack-devices.xlsx'));
    toast(t('elevExcelSaved'));
  }).catch(libFail);
}

/* ==================== room screen: rack selector + floating elevation ==================== */
var PAPERS = [
  { id: 'A4P', key: 'elevPaperA4P', css: 'A4 portrait', w: '210mm' },
  { id: 'A4L', key: 'elevPaperA4L', css: 'A4 landscape', w: '297mm' },
  { id: 'A3L', key: 'elevPaperA3L', css: 'A3 landscape', w: '420mm' },
  { id: 'LetterL', key: 'elevPaperLetterL', css: 'Letter landscape', w: '279mm' }
];
function paperById(id) { return PAPERS.filter(function (p) { return p.id === id; })[0] || PAPERS[0]; }
function tooltipText(room, rack, dev) {
  var top = dev.ru + dev.u - 1;
  var lines = [dev.model, t('elevFldRu') + ': ' + t('elevRuRange', { from: dev.ru, to: top }) + ' · ' + dev.u + 'U'];
  if (dev.port) lines.push(t('elevFldPort') + ': ' + dev.port);
  if (dev.eth0) lines.push(t('elevFldEth0') + ': ' + dev.eth0);
  if (dev.eth1) lines.push(t('elevFldEth1') + ': ' + dev.eth1);
  if (dev.bmc) lines.push(t('elevFldBmc') + ': ' + dev.bmc);
  C.devPsuFields(dev).forEach(function (f, i) {
    if (dev[f]) lines.push(t(i === 0 ? 'elevFldPsu1' : 'elevFldPsu2') + ': ' + dev[f]);
  });
  lines.push(t('elevFldInstallDate') + ': ' + dev.installDate);
  if (dev.doneAt) lines.push(t('elevDone') + ' · ' + t('elevFldDoneAt') + ': ' + dev.doneAt);
  else lines.push(t('elevNotDone'));
  if (dev.team) lines.push(t('elevFldTeam') + ': ' + dev.team);
  return lines.join('\n');
}
function renderRoom(roomId) {
  var d = data();
  var room = d ? C.roomById(d, roomId) : null;
  if (!room) { renderProject(); return; }
  S.screen = { name: 'room', roomId: roomId };
  syncRail();
  closeFloatWin();
  var cmap = C.conflictMap(d);
  var groups = C.conflictGroups(d).filter(function (g) { return g.some(function (e) { return e.rec.room.id === room.id; }); });
  var cc = groups.length;
  var site = C.siteById(d, room.siteId);
  var html = '<div class="crumbs"><span data-nav="board" style="cursor:pointer">' + esc(t('boardTitle')) + '</span> › '
    + '<span data-nav="project" style="cursor:pointer">' + esc(proj().name) + '</span> › <b>' + esc(room.name) + '</b></div>'
    + '<div class="toolbar"><h2 style="margin:0">' + esc(room.name) + '</h2>'
    + (site ? '<span class="small">' + esc(site.name) + '</span>' : '') + '<div class="spacer"></div>'
    + '<button type="button" class="btn ghost" id="rmImport">' + esc(t('webImportExcel')) + '</button>'
    + '<button type="button" class="btn ghost" id="rmExtract">' + esc(t('webExtractPorts')) + '</button>'
    + '<button type="button" class="btn ghost" id="rmSets">' + esc(t('webSetsEdit')) + '</button>'
    + '<button type="button" class="btn" id="rmAddRack">' + esc(t('webAddRack')) + '</button></div>'
    + '<div class="conflict-line">' + esc(t('elevConflictCountLine', { n: cc })).replace(esc(String(cc)), '<span class="n" id="conflictN">' + esc(String(cc)) + '</span>') + '</div>'
    + '<div class="fp-tabs"><button type="button" class="btn sm" id="fpTabPlan">' + esc(t('fpPlan')) + '</button>'
    + '<button type="button" class="btn ghost sm" id="fpTabRacks">' + esc(t('fpRacks')) + '</button></div>'
    + '<div id="fpSection"></div>'
    + '<div id="rackSection" hidden><h3>' + esc(t('webSelRacks')) + '</h3><div class="rack-grid">';
  var emittedSets = {};
  var RACK_ST_KEY = { new: 'webRackStNew', undone: 'webRackStUndone', done: 'webRackStDone' };
  var RACK_ST_BG = { new: '#5fb878', undone: '#d9f2e0', done: '#eceff1' };
  function rackCell(rk) {
    var hasConf = rk.devices.some(function (dv) { return !!cmap[dv.id]; });
    var st = C.rackStatus(d, rk);
    return '<div class="rack-cell' + (S.roomSel[rk.name] ? ' sel' : '') + (hasConf ? ' has-conflict' : '') + '" data-rackcell="' + esc(rk.name) + '"'
      + (st ? ' style="background:' + RACK_ST_BG[st] + '"' : '') + '>'
      + '<div class="rname">' + esc(C.normalizeRackName(rk.name)) + (hasConf ? ' <span style="color:var(--danger)">●</span>' : '') + '</div>'
      + '<div class="rmeta">' + rk.devices.length + ' ' + esc(t('elevStatDevices')) + (st ? ' · ' + esc(t(RACK_ST_KEY[st])) : '') + '</div>'
      + '<div class="toolbar" style="margin:6px 0 0"><button type="button" class="btn ghost sm" data-modify="' + esc(rk.name) + '">' + esc(t('webModifyRack')) + '</button></div></div>';
  }
  room.racks.forEach(function (rk) {
    var st = C.setOfRack(room, rk.name);
    if (st) {
      if (emittedSets[st.id]) return;
      emittedSets[st.id] = true;
      var members = room.racks.filter(function (x) { return st.members.indexOf(x.name) >= 0; });
      var setConf = members.some(function (m) { return m.devices.some(function (dv) { return !!cmap[dv.id]; }); });
      html += '<div class="setframe' + (setConf ? ' conflict' : '') + '"><div class="setlabel">' + esc(st.label) + ' · ' + members.length + '</div><div class="members">'
        + members.map(rackCell).join('') + '</div></div>';
    } else {
      html += rackCell(rk);
    }
  });
  if (!room.racks.length) html += '<p class="hint">' + esc(t('elevRoomEmpty')) + '</p>';
  var selCount0 = room.racks.filter(function (r) { return S.roomSel[r.name]; }).length;
  var devOpts = C.deviceOptions(room).map(function (o) { return '<option value="' + esc(o.label) + '">' + esc(o.label) + '</option>'; }).join('');
  html += '</div><div class="selbar taskbar">'
    + '<span class="small" id="rmSelInfo">' + esc(t('webSelectedRacks', { n: selCount0 })) + ' · ' + esc(t('webUndoneDevices', { n: C.roomUndoneCount(room) })) + '</span>'
    + '<label class="small">' + esc(t('webSelectByDevice')) + ' <select class="inp" id="rmDevSel"><option value="">—</option>' + devOpts + '</select></label>'
    + '<button type="button" class="btn ghost" id="rmModifySel">' + esc(t('webModifyRack')) + '</button>'
    + '<button type="button" class="btn ghost" id="rmDoneAll">' + esc(t('webDoneAllRoom')) + '</button>'
    + '<button type="button" class="btn ghost" id="rmDoneSel">' + esc(t('webDoneSelected')) + '</button>'
    + '<button type="button" class="btn ghost" id="rmCancelSel">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn fixed-accent" id="rmApply">' + esc(t('webApply')) + '</button></div></div>';
  $('screen').innerHTML = html;

  /* Room view tabs: floor plan is the default view; the rack list stays
     as the secondary view (its rack cells + selbar keep working). */
  function showFpTab(which) {
    S.fpView = which;
    $('fpSection').hidden = which !== 'plan';
    $('rackSection').hidden = which !== 'racks';
    $('fpTabPlan').className = 'btn sm' + (which === 'plan' ? '' : ' ghost');
    $('fpTabRacks').className = 'btn sm' + (which === 'racks' ? '' : ' ghost');
  }
  $('fpTabPlan').addEventListener('click', function () { showFpTab('plan'); });
  $('fpTabRacks').addEventListener('click', function () { showFpTab('racks'); });
  renderFpSection(room);
  showFpTab(S.fpView || 'plan');

  $('screen').querySelector('[data-nav="board"]').addEventListener('click', renderBoard);
  $('screen').querySelector('[data-nav="project"]').addEventListener('click', renderProject);
  var cn = $('conflictN');
  if (cn) cn.addEventListener('click', function () { openCombinedConflictTable(room); });
  function refreshSelInfo() {
    var el = $('rmSelInfo');
    if (el) el.textContent = t('webSelectedRacks', { n: room.racks.filter(function (r) { return S.roomSel[r.name]; }).length }) + ' · ' + t('webUndoneDevices', { n: C.roomUndoneCount(room) });
  }
  var devSel = $('rmDevSel');
  if (devSel) devSel.addEventListener('change', function () {
    if (!this.value) return;
    var parts = /^(\d+)U - (.*)$/.exec(this.value);
    if (!parts) return;
    S.roomSel = {};
    C.racksWithDevice(room, parseInt(parts[1], 10), parts[2]).forEach(function (nm) { S.roomSel[nm] = true; });
    renderRoom(room.id);
  });
  $('rmModifySel').addEventListener('click', function () {
    var names = room.racks.map(function (r) { return r.name; }).filter(function (n) { return S.roomSel[n]; });
    if (!names.length) { toast(t('webSelRacks'), true); return; }
    openModifyTable(room.id, names.length === 1 ? names[0] : names, null);
  });
  $('rmDoneAll').addEventListener('click', function () {
    room.racks.forEach(function (rk) { rk.devices.forEach(function (dv) { if (!dv.doneAt) dv.doneAt = C.now(); }); });
    saveStore(); renderRoom(room.id);
  });
  $('rmDoneSel').addEventListener('click', function () {
    var names = room.racks.map(function (r) { return r.name; }).filter(function (n) { return S.roomSel[n]; });
    if (!names.length) { toast(t('webSelRacks'), true); return; }
    room.racks.forEach(function (rk) { if (S.roomSel[rk.name]) rk.devices.forEach(function (dv) { if (!dv.doneAt) dv.doneAt = C.now(); }); });
    saveStore(); renderRoom(room.id);
  });
  if (isRO()) {
    ['rmImport', 'rmExtract', 'rmSets', 'rmAddRack', 'rmModifySel', 'rmDoneAll', 'rmDoneSel'].forEach(function (id) {
      var el = $(id); if (el) el.style.display = 'none';
    });
    $('screen').querySelectorAll('[data-modify]').forEach(function (b) { b.style.display = 'none'; });
  }
  $('rmAddRack').addEventListener('click', function () { openAddRackModal(room); });
  $('rmImport').addEventListener('click', function () { openImportWizard(room.id); });
  $('rmExtract').addEventListener('click', openExtractModal);
  $('rmSets').addEventListener('click', function () { openSetsEditor(room.id); });
  $('screen').querySelectorAll('[data-rackcell]').forEach(function (cell) {
    cell.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      var nm = cell.getAttribute('data-rackcell');
      if (S.roomSel[nm]) delete S.roomSel[nm]; else S.roomSel[nm] = true;
      cell.classList.toggle('sel', !!S.roomSel[nm]);
      refreshSelInfo();
    });
    cell.addEventListener('dblclick', function () {
      var nm = cell.getAttribute('data-rackcell');
      S.roomSel = {}; S.roomSel[nm] = true;
      openFloatWin(room, [nm]);
    });
  });
  $('screen').querySelectorAll('[data-modify]').forEach(function (b) {
    b.addEventListener('click', function (e) { e.stopPropagation(); openModifyTable(room.id, b.getAttribute('data-modify'), null); });
  });
  $('rmCancelSel').addEventListener('click', function () { S.roomSel = {}; renderRoom(room.id); });
  $('rmApply').addEventListener('click', function () {
    var names = room.racks.map(function (r) { return r.name; }).filter(function (n) { return S.roomSel[n]; });
    if (!names.length) { toast(t('webSelRacks'), true); return; }
    openFloatWin(room, names);
  });
}
/* ==================== floor plan （平面图） ==================== */
var FP_TYPE_KEY = { rack: 'fpRack', shikra: 'fpShikra', switch: 'fpSwitch', mixed: 'fpMixed', idf: 'fpIdf', empty: 'fpEmpty', none: 'fpNone' };
function fpCellType(plan, name) { return (plan.cells && plan.cells[name]) || 'empty'; }
function fpDoorStyle(door) {
  var p = Math.round((door.pos || 0.28) * 100);
  if (door.wall === 'top') return 'top:0;left:' + p + '%;transform:translateX(-50%)';
  if (door.wall === 'left') return 'left:0;top:' + p + '%;transform:translateY(-50%)';
  if (door.wall === 'right') return 'right:0;top:' + p + '%;transform:translateY(-50%)';
  return 'bottom:0;left:' + p + '%;transform:translateX(-50%)';
}
function fpDoorOptsHtml(current) {
  var presets = [['fpDoorBL', 'bottom', 0.15], ['fpDoorBC', 'bottom', 0.5], ['fpDoorBR', 'bottom', 0.85], ['fpDoorLC', 'left', 0.5], ['fpDoorRC', 'right', 0.5]];
  return presets.map(function (p) {
    var cur = current && current.wall === p[1] && Math.abs((current.pos || 0) - p[2]) < 0.01;
    return '<button type="button" class="btn ghost sm fp-door-opt' + (cur ? ' cur' : '') + '" data-wall="' + p[1] + '" data-pos="' + p[2] + '">' + esc(t(p[0])) + '</button>';
  }).join('');
}
function fpEditFormHtml(plan) {
  return '<div class="fp-setup" id="fpEditForm"><h3>' + esc(t('fpEditPlan')) + '</h3>'
    + '<div class="frow"><label>' + esc(t('fpCols')) + '</label><input type="number" min="1" max="100" value="' + plan.cols + '" class="inp" id="fpEditCols"></div>'
    + '<div class="frow"><label>' + esc(t('fpRows')) + '</label><input type="number" min="1" max="100" value="' + plan.rows + '" class="inp" id="fpEditRows"></div>'
    + '<div class="frow"><label>' + esc(t('fpDoor')) + '</label><span class="fp-door-opts">' + fpDoorOptsHtml(plan.door) + '</span></div>'
    + '<div class="frow"><label></label><button type="button" class="btn ghost sm fp-flip-opt' + (plan.flipX ? ' cur' : '') + '" id="fpEditFlipX" aria-pressed="' + (plan.flipX ? 'true' : 'false') + '">' + esc(t('fpFlipX')) + '</button></div>'
    + '<button type="button" class="btn" id="fpEditSave">' + esc(t('save')) + '</button> '
    + '<button type="button" class="btn ghost" id="fpEditCancel">' + esc(t('cancel')) + '</button></div>';
}
function renderFpSection(room) {
  var host = $('fpSection');
  if (!host) return;
  var plan = room.floorPlan;
  if (!plan) {
    if (isRO()) { host.innerHTML = '<p class="hint">' + esc(t('elevRoomEmpty')) + '</p>'; return; }
    if (!S.fpCreating) {
      host.innerHTML = '<button type="button" class="btn" id="fpAddPlan">' + esc(t('fpAddPlan')) + '</button>';
      host.querySelector('#fpAddPlan').addEventListener('click', function () {
        S.fpCreating = true;
        renderFpSection(room);
      });
      return;
    }
    var doorPresets = [['fpDoorBL', 'bottom', 0.15], ['fpDoorBC', 'bottom', 0.5], ['fpDoorBR', 'bottom', 0.85], ['fpDoorLC', 'left', 0.5], ['fpDoorRC', 'right', 0.5]];
    host.innerHTML = '<div class="fp-setup"><h3>' + esc(t('fpSetupTitle')) + '</h3>'
      + '<div class="frow"><label>' + esc(t('fpCols')) + '</label><input type="number" min="1" max="100" value="12" class="inp" id="fpCols"></div>'
      + '<div class="frow"><label>' + esc(t('fpRows')) + '</label><input type="number" min="1" max="100" value="4" class="inp" id="fpRows"></div>'
      + '<div class="frow"><label>' + esc(t('fpDoor')) + '</label><span class="fp-door-opts">'
      + doorPresets.map(function (p, i) {
          return '<button type="button" class="btn ghost sm fp-door-opt' + (i === 0 ? ' cur' : '') + '" data-wall="' + p[1] + '" data-pos="' + p[2] + '">' + esc(t(p[0])) + '</button>';
        }).join('') + '</span></div>'
      + '<button type="button" class="btn" id="fpCreate">' + esc(t('fpCreate')) + '</button></div>';
    var pickedDoor = { wall: 'bottom', pos: 0.15 };
    host.querySelectorAll('.fp-door-opt').forEach(function (b) {
      b.addEventListener('click', function () {
        pickedDoor = { wall: b.getAttribute('data-wall'), pos: parseFloat(b.getAttribute('data-pos')) };
        host.querySelectorAll('.fp-door-opt').forEach(function (x) { x.classList.toggle('cur', x === b); });
      });
    });
    host.querySelector('#fpCreate').addEventListener('click', function () {
      var cols = Math.max(1, Math.min(100, parseInt(host.querySelector('#fpCols').value, 10) || 12));
      var rows = Math.max(1, Math.min(100, parseInt(host.querySelector('#fpRows').value, 10) || 4));
      room.floorPlan = C.fpCreatePlan(room, cols, rows, pickedDoor);
      S.fpCreating = false;
      saveStore();
      renderRoom(room.id);
    });
    return;
  }
  /* Back-fill empty cells from existing racks (e.g. AA/AB racks in a plan
     created before rows past Z worked). */
  if (C.fpSyncCells(plan, room) && !isRO()) saveStore();
  var linkedRows = {};
  (plan.links || []).forEach(function (pr) { linkedRows[pr[0]] = pr[1]; linkedRows[pr[1]] = pr[0]; });
  var batchHtml = '<span class="fp-batch" id="fpBatch" hidden>'
    + '<span class="small" id="fpBatchCount"></span>'
    + ['empty', 'idf', 'rack', 'shikra', 'switch', 'none'].map(function (ty) {
      return '<button type="button" class="btn ghost sm" data-fptype="' + ty + '">' + esc(t(FP_TYPE_KEY[ty])) + '</button>';
    }).join('')
    + '<button type="button" class="btn ghost sm" id="fpCancelSel">' + esc(t('fpCancelSel')) + '</button>'
    + '<button type="button" class="btn sm" id="fpGenElev">' + esc(t('fpGenElev')) + '</button></span>';
  var html = '<div class="fp-toolbar">'
    + (isRO() ? '' : '<button type="button" class="btn ghost sm" id="fpAddRow">' + esc(t('fpAddRow')) + '</button>'
    + '<button type="button" class="btn ghost sm" id="fpAddCol">' + esc(t('fpAddCol')) + '</button>'
    + '<button type="button" class="btn ghost sm" id="fpEditPlan">' + esc(t('fpEditPlan')) + '</button>')
    + batchHtml
    + '</div>'
    + (S.fpEditing && !isRO() ? fpEditFormHtml(plan) : '')
    + '<div class="fp-wrap" id="fpWrap">'
    + '<div class="fp-door" id="fpDoor" style="' + fpDoorStyle(plan.door) + '">' + esc(t('fpDoor')) + '</div>';
  for (var r = 0; r < plan.rows; r++) {
    var letter = C.fpRowLetter(r);
    var pairWith = linkedRows[letter];
    if (pairWith && C.fpRowIndex(pairWith) < r) continue; /* second row of a linked pair: rendered with the first */
    var rowsInGroup = [letter];
    if (pairWith) rowsInGroup.push(pairWith);
    var frameOpen = rowsInGroup.length === 2;
    if (frameOpen) html += '<div class="fp-linkframe"><div class="fp-linktag">' + esc(t('fpLinked', { a: rowsInGroup[0], b: rowsInGroup[1] })) + ' <button type="button" data-unlink="' + esc(rowsInGroup[0] + '|' + rowsInGroup[1]) + '">✕</button></div>';
    rowsInGroup.forEach(function (ltr) {
      var ri = C.fpRowIndex(ltr);
      html += '<div class="fp-row" data-row="' + esc(ltr) + '">'
        + '<div class="fp-rowlabel" draggable="true" data-rowlabel="' + esc(ltr) + '">' + esc(ltr) + '</div>';
      for (var ci = 0; ci < plan.cols; ci++) {
        var c = plan.flipX ? (plan.cols - 1 - ci) : ci;
        var nm = C.fpCellName(ri, c);
        var ty = fpCellType(plan, nm);
        html += '<div class="fp-cell fp-' + ty + (S.fpSel[nm] ? ' sel' : '') + '" data-cell="' + esc(nm) + '" data-type="' + ty + '">'
          + '<span class="fp-name">' + esc(nm) + '</span>' + (ty === 'none' ? '<span class="fp-x">×</span>' : '')
          + (isRO() ? '' : '<button type="button" class="fp-dots" data-fpdots="' + esc(nm) + '" aria-label="···">···</button>') + '</div>';
      }
      html += '</div>';
    });
    if (frameOpen) html += '</div>';
  }
  html += '<div class="fp-menu" id="fpMenu" hidden></div><div class="fp-info" id="fpInfo" hidden></div>'
    + '</div>';
  host.innerHTML = html;
  wireFpSection(room, plan);
}
function fpSelCount() { return Object.keys(S.fpSel).filter(function (k) { return S.fpSel[k]; }).length; }
function fpSelHasDevices(room) {
  if (!room) return false;
  return Object.keys(S.fpSel).some(function (nm) {
    if (!S.fpSel[nm]) return false;
    var rk = C.findRack(room, nm);
    return !!(rk && rk.devices && rk.devices.length);
  });
}
function fpRefreshSel(room) {
  var single = fpSelCount() === 1;
  document.querySelectorAll('#fpWrap .fp-cell').forEach(function (cell) {
    var sel = !!S.fpSel[cell.getAttribute('data-cell')];
    cell.classList.toggle('sel', sel);
    cell.classList.toggle('show-dots', sel && single);
  });
  var batch = $('fpBatch');
  if (!batch) return;
  var n = fpSelCount();
  batch.hidden = n < 1;
  var cnt = $('fpBatchCount');
  if (cnt) cnt.textContent = t('webSelectedRacks', { n: n });
  /* Racks with devices cannot change type: grey the type buttons out. */
  var lock = fpSelHasDevices(room);
  batch.querySelectorAll('[data-fptype]').forEach(function (b) { b.disabled = lock; });
}
function fpSetCellType(room, plan, name, type) {
  plan.cells[name] = type;
  saveStore();
  renderRoom(room.id);
}

/* Single-click floating box: a small elevation of the rack — devices drawn
   at their RU positions (top RU first, empty ranges compressed), each block
   showing model + ports. */
function fpShowInfo(room, plan, wrap, cell, name) {
  var box = $('fpInfo');
  if (!box) return;
  var ty = fpCellType(plan, name);
  var rack = C.findRack(room, name);
  var devs = rack ? rack.devices.slice().sort(function (a, b) { return b.ru - a.ru; }) : [];
  var done = devs.filter(function (d) { return d.doneAt; }).length;
  var html = '<div class="fp-info-head"><b>' + esc(name) + '</b> <span class="small">' + esc(t(FP_TYPE_KEY[ty])) + '</span>'
    + (devs.length ? ' <span class="small">' + esc(t('fpInfoDone', { done: done, total: devs.length })) + '</span>' : '')
    + '<button type="button" class="fp-info-x" data-fpinfoclose="1">✕</button></div>';
  if (!devs.length) {
    html += '<div class="small">' + esc(t('fpInfoNoDev')) + '</div>';
  } else {
    var totalU = room.totalU || 48;
    var cursor = totalU;
    html += '<div class="fp-mini">';
    devs.forEach(function (d) {
      var top = d.ru + (d.u || 1) - 1;
      if (cursor > top) {
        html += '<div class="fp-mini-row fp-mini-empty"><span class="fp-mini-ru">' + (top + 1) + '</span>'
          + '<div class="fp-mini-block">' + (cursor - top > 1 ? 'RU' + (top + 1) + '–' + cursor : 'RU' + cursor) + '</div></div>';
      }
      var ports = [];
      if (d.eth0) ports.push('Eth0: ' + d.eth0);
      if (d.eth1) ports.push('Eth1: ' + d.eth1);
      if (d.bmc) ports.push('BMC: ' + d.bmc);
      C.devPsuFields(d).forEach(function (f, i) { if (d[f]) ports.push('PSU' + i + ': ' + d[f]); });
      var isSw = C.detectFloorCellType([d]) === 'switch';
      html += '<div class="fp-mini-row"><span class="fp-mini-ru">' + d.ru + '</span>'
        + '<div class="fp-mini-block' + (isSw ? ' sw' : '') + (d.doneAt ? ' done' : '') + '" style="min-height:' + Math.max(40, (d.u || 1) * 20) + 'px">'
        + '<div><b>RU' + d.ru + ((d.u || 1) > 1 ? '–' + top : '') + '</b> ' + esc(d.model || '')
        + (d.doneAt ? ' <span class="fp-info-done">✓</span>' : '') + '</div>'
        + (ports.length ? '<div class="fp-info-ports">' + ports.map(esc).join('<br>') + '</div>' : '')
        + '</div></div>';
      cursor = Math.min(cursor, d.ru - 1);
    });
    if (cursor >= 1) {
      html += '<div class="fp-mini-row fp-mini-empty"><span class="fp-mini-ru">1</span>'
        + '<div class="fp-mini-block">' + (cursor > 1 ? 'RU1–' + cursor : 'RU1') + '</div></div>';
    }
    html += '</div>';
  }
  if (rack) html += '<button type="button" class="btn sm fp-info-elev" data-fpinfoelev="1">' + esc(t('fpEnterElev')) + '</button>';
  box.innerHTML = html;
  box.hidden = false;
  var wr = wrap.getBoundingClientRect(), cr = cell.getBoundingClientRect();
  box.style.left = Math.min(Math.max(0, wr.width - 360), Math.max(0, cr.left - wr.left)) + 'px';
  box.style.top = (cr.bottom - wr.top + 4) + 'px';
  box.querySelector('[data-fpinfoclose]').addEventListener('click', function () { box.hidden = true; });
  var elevBtn = box.querySelector('[data-fpinfoelev]');
  if (elevBtn) elevBtn.addEventListener('click', function () { box.hidden = true; openFloatWin(room, [name]); });
}
function fpHideInfo() { var box = $('fpInfo'); if (box) box.hidden = true; }
/* Click a row label: stats for that row — model, U height, count. */
function fpShowRowStats(room, wrap, label, rowLetter) {
  var box = $('fpInfo');
  if (!box) return;
  var groups = {}, total = 0;
  (room.racks || []).forEach(function (rk) {
    var m = /^([A-Za-z]+)\d+$/.exec(rk.name || '');
    if (!m || m[1].toUpperCase() !== rowLetter) return;
    (rk.devices || []).forEach(function (d) {
      var key = (d.model || '') + '|' + (d.u || 1);
      if (!groups[key]) groups[key] = { model: d.model || '', u: d.u || 1, n: 0 };
      groups[key].n++; total++;
    });
  });
  var list = Object.keys(groups).map(function (k) { return groups[k]; })
    .sort(function (a, b) { return b.n - a.n || a.model.localeCompare(b.model); });
  var html = '<div class="fp-info-head"><b>' + esc(rowLetter) + '</b>'
    + '<button type="button" class="fp-info-x" data-fpinfoclose="1">✕</button></div>';
  if (!list.length) {
    html += '<div class="small">' + esc(t('fpInfoNoDev')) + '</div>';
  } else {
    html += '<table class="fp-stat"><thead><tr><th>' + esc(t('fpStatModel')) + '</th><th>' + esc(t('fpStatU')) + '</th><th>' + esc(t('fpStatCount')) + '</th></tr></thead><tbody>';
    list.forEach(function (g) {
      html += '<tr><td>' + esc(g.model) + '</td><td>' + g.u + 'U</td><td>' + g.n + '</td></tr>';
    });
    html += '</tbody><tfoot><tr><td>' + esc(t('fpStatTotal')) + '</td><td></td><td>' + total + '</td></tr></tfoot></table>';
  }
  box.innerHTML = html;
  box.hidden = false;
  var wr = wrap.getBoundingClientRect(), cr = label.getBoundingClientRect();
  box.style.left = Math.min(Math.max(0, wr.width - 360), Math.max(0, cr.left - wr.left)) + 'px';
  box.style.top = (cr.bottom - wr.top + 4) + 'px';
  box.querySelector('[data-fpinfoclose]').addEventListener('click', function () { box.hidden = true; });
}

function wireFpSection(room, plan) {
  var wrap = $('fpWrap');
  if (!wrap) return;
  var ro = isRO();
  var addRowBtn = $('fpAddRow');
  if (addRowBtn) addRowBtn.addEventListener('click', function () {
    if (ro) return;
    plan.rows = Math.min(100, (plan.rows || 0) + 1);
    saveStore();
    renderRoom(room.id);
  });
  var addColBtn = $('fpAddCol');
  if (addColBtn) addColBtn.addEventListener('click', function () {
    if (ro) return;
    plan.cols = Math.min(100, (plan.cols || 0) + 1);
    saveStore();
    renderRoom(room.id);
  });
  var editBtn = $('fpEditPlan');
  if (editBtn) editBtn.addEventListener('click', function () {
    if (ro) return;
    S.fpEditing = !S.fpEditing;
    renderRoom(room.id);
  });
  var editForm = $('fpEditForm');
  if (editForm) {
    var pickedDoor = { wall: plan.door.wall, pos: plan.door.pos };
    var pickedFlipX = !!plan.flipX;
    var flipBtn = editForm.querySelector('#fpEditFlipX');
    if (flipBtn) flipBtn.addEventListener('click', function () {
      pickedFlipX = !pickedFlipX;
      flipBtn.classList.toggle('cur', pickedFlipX);
      flipBtn.setAttribute('aria-pressed', pickedFlipX ? 'true' : 'false');
    });
    editForm.querySelectorAll('.fp-door-opt').forEach(function (b) {
      b.addEventListener('click', function () {
        pickedDoor = { wall: b.getAttribute('data-wall'), pos: parseFloat(b.getAttribute('data-pos')) };
        editForm.querySelectorAll('.fp-door-opt').forEach(function (x) { x.classList.toggle('cur', x === b); });
      });
    });
    editForm.querySelector('#fpEditSave').addEventListener('click', function () {
      if (ro) return;
      plan.cols = Math.max(1, Math.min(100, parseInt(editForm.querySelector('#fpEditCols').value, 10) || plan.cols));
      plan.rows = Math.max(1, Math.min(100, parseInt(editForm.querySelector('#fpEditRows').value, 10) || plan.rows));
      var newFlip = pickedFlipX;
      if (newFlip !== !!plan.flipX) {
        /* Mirror the door so it stays at the same physical spot relative to the racks. */
        if (pickedDoor.wall === 'left') pickedDoor.wall = 'right';
        else if (pickedDoor.wall === 'right') pickedDoor.wall = 'left';
        else pickedDoor.pos = 1 - pickedDoor.pos;
      }
      plan.flipX = newFlip;
      plan.door = pickedDoor;
      plan.links = (plan.links || []).filter(function (pr) {
        return C.fpRowIndex(pr[0]) < plan.rows && C.fpRowIndex(pr[1]) < plan.rows;
      });
      S.fpEditing = false;
      saveStore();
      renderRoom(room.id);
    });
    editForm.querySelector('#fpEditCancel').addEventListener('click', function () {
      S.fpEditing = false;
      renderRoom(room.id);
    });
  }
  /* Door presets + drag (drag snaps to the nearest wall on release). */
  wrap.parentElement.querySelectorAll('.fp-door-preset').forEach(function (b) {
    b.addEventListener('click', function () {
      if (ro) return;
      plan.door = { wall: b.getAttribute('data-wall'), pos: parseFloat(b.getAttribute('data-pos')) };
      saveStore();
      renderRoom(room.id);
    });
  });
  var door = $('fpDoor');
  if (door && !ro && window.PointerEvent) {
    door.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      door.setPointerCapture(e.pointerId);
      var rect = wrap.getBoundingClientRect();
      function move(ev) {
        var x = ev.clientX - rect.left, y = ev.clientY - rect.top;
        var snapped = C.fpSnapDoor(rect.width, rect.height, x, y);
        door.style.cssText = fpDoorStyle(snapped);
      }
      function up(ev) {
        door.removeEventListener('pointermove', move);
        door.removeEventListener('pointerup', up);
        var x = ev.clientX - rect.left, y = ev.clientY - rect.top;
        plan.door = C.fpSnapDoor(rect.width, rect.height, x, y);
        saveStore();
        renderRoom(room.id);
      }
      door.addEventListener('pointermove', move);
      door.addEventListener('pointerup', up);
    });
  }
  /* Link rows: drag one row label onto an adjacent row label. */
  wrap.querySelectorAll('.fp-rowlabel').forEach(function (label) {
    var downX = 0, downY = 0, dragged = false;
    label.addEventListener('pointerdown', function (e) { downX = e.clientX; downY = e.clientY; dragged = false; });
    label.addEventListener('click', function (e) {
      if (dragged || Math.abs(e.clientX - downX) > 5 || Math.abs(e.clientY - downY) > 5) return;
      fpShowRowStats(room, wrap, label, label.getAttribute('data-rowlabel'));
    });
    label.addEventListener('dragstart', function (e) {
      dragged = true;
      e.dataTransfer.setData('text/fp-row', label.getAttribute('data-rowlabel'));
    });
    label.addEventListener('dragover', function (e) { if (!ro) e.preventDefault(); });
    label.addEventListener('drop', function (e) {
      if (ro) return;
      e.preventDefault();
      var from = e.dataTransfer.getData('text/fp-row');
      var to = label.getAttribute('data-rowlabel');
      if (!from || from === to) return;
      var fi = C.fpRowIndex(from), ti = C.fpRowIndex(to);
      if (Math.abs(fi - ti) !== 1) return;
      var used = {};
      (plan.links || []).forEach(function (pr) { used[pr[0]] = 1; used[pr[1]] = 1; });
      if (used[from] || used[to]) return;
      var pairs = C.fpAutoPairs(plan.rows, [fi, ti]);
      pairs.forEach(function (pr) {
        var a = C.fpRowLetter(pr[0]), b = C.fpRowLetter(pr[1]);
        if (!plan.links.some(function (x) { return (x[0] === a && x[1] === b) || (x[0] === b && x[1] === a); })) plan.links.push([a, b]);
      });
      saveStore();
      renderRoom(room.id);
    });
  });
  wrap.querySelectorAll('[data-unlink]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (ro) return;
      var parts = b.getAttribute('data-unlink').split('|');
      plan.links = (plan.links || []).filter(function (pr) {
        return !((pr[0] === parts[0] && pr[1] === parts[1]) || (pr[0] === parts[1] && pr[1] === parts[0]));
      });
      saveStore();
      renderRoom(room.id);
    });
  });
  /* Cell click: single / Ctrl-toggle / Shift-range (Excel-style). */
  wrap.querySelectorAll('.fp-cell').forEach(function (cell) {
    cell.addEventListener('click', function (e) {
      var name = cell.getAttribute('data-cell');
      var ty = fpCellType(plan, name);
      var isRack = C.fpIsRackCell(ty);
      if (e.ctrlKey || e.metaKey) {
        fpHideInfo();
        if (S.fpSel[name]) delete S.fpSel[name]; else S.fpSel[name] = true;
        S.fpAnchor = name;
      } else if (e.shiftKey && S.fpAnchor) {
        fpHideInfo();
        var a = S.fpAnchor, b = name;
        var am = /^([A-Za-z]+)(\d+)$/.exec(a), bm = /^([A-Za-z]+)(\d+)$/.exec(b);
        if (!am || !bm) return;
        var aR = C.fpRowIndex(am[1]), bR = C.fpRowIndex(bm[1]);
        var aC = parseInt(am[2], 10), bC = parseInt(bm[2], 10);
        var r0 = Math.min(aR, bR), r1 = Math.max(aR, bR), c0 = Math.min(aC, bC), c1 = Math.max(aC, bC);
        for (var r = r0; r <= r1; r++) for (var c = c0; c <= c1; c++) {
          var nm = C.fpCellName(r, c - 1);
          S.fpSel[nm] = true;
        }
      } else {
        S.fpSel = {};
        S.fpSel[name] = true;
        S.fpAnchor = name;
        fpShowInfo(room, plan, wrap, cell, name);
      }
      fpRefreshSel(room);
    });
    var dots = cell.querySelector('[data-fpdots]');
    if (dots) dots.addEventListener('click', function (e) {
      e.stopPropagation();
      fpHideInfo();
      if (ro) return;
      var name = cell.getAttribute('data-cell');
      var ty = fpCellType(plan, name);
      var menu = $('fpMenu');
      var rkHasDev = (function () { var rk = C.findRack(room, name); return !!(rk && rk.devices && rk.devices.length); })();
      var opts = ['empty', 'idf', 'rack', 'shikra', 'switch', 'none'].map(function (k) {
        return '<button type="button" data-fptype="' + k + '"' + (k === ty ? ' class="cur"' : '') + (rkHasDev ? ' disabled' : '') + '>' + (k === ty ? '✓ ' : '') + esc(t(FP_TYPE_KEY[k])) + '</button>';
      }).join('');
      if (C.fpIsRackCell(ty)) opts += '<button type="button" data-fpelev="1">' + esc(t('fpEnterElev')) + '</button>';
      menu.innerHTML = opts + '<button type="button" class="fp-menu-x" data-fpclose="1">✕</button>';
      menu.hidden = false;
      var wr = wrap.getBoundingClientRect(), cr = cell.getBoundingClientRect();
      menu.style.left = Math.min(wr.width - 170, Math.max(0, cr.left - wr.left)) + 'px';
      menu.style.top = (cr.bottom - wr.top + 4) + 'px';
      menu.querySelectorAll('[data-fptype]').forEach(function (b) {
        b.addEventListener('click', function () { fpSetCellType(room, plan, name, b.getAttribute('data-fptype')); });
      });
      var elevBtn = menu.querySelector('[data-fpelev]');
      if (elevBtn) elevBtn.addEventListener('click', function () {
        if (C.findRack(room, name)) openFloatWin(room, [name]);
        else toast(t('fpNoRackElev'), true);
      });
      menu.querySelector('[data-fpclose]').addEventListener('click', function () { menu.hidden = true; });
    });
  });
  /* Click elsewhere closes the type menu. */
  wrap.addEventListener('click', function (e) {
    var menu = $('fpMenu');
    if (menu && !menu.hidden && !e.target.closest('#fpMenu') && !e.target.closest('.fp-cell')) menu.hidden = true;
    var info = $('fpInfo');
    if (info && !info.hidden && !e.target.closest('#fpInfo') && !e.target.closest('.fp-cell') && !e.target.closest('.fp-rowlabel')) info.hidden = true;
  });
  /* Batch bar: set type for all selected, clear, generate elevation. */
  var batch = $('fpBatch');
  if (batch) {
    batch.querySelectorAll('[data-fptype]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (ro) return;
        var ty = b.getAttribute('data-fptype');
        Object.keys(S.fpSel).forEach(function (nm) { if (S.fpSel[nm]) plan.cells[nm] = ty; });
        saveStore();
        renderRoom(room.id);
      });
    });
    batch.querySelector('#fpCancelSel').addEventListener('click', function () {
      S.fpSel = {};
      S.fpAnchor = null;
      fpRefreshSel(room);
    });
    batch.querySelector('#fpGenElev').addEventListener('click', function () {
      var names = Object.keys(S.fpSel).filter(function (nm) { return S.fpSel[nm] && C.findRack(room, nm); });
      if (!names.length) { toast(t('fpNoRackElev'), true); return; }
      openFloatWin(room, names);
    });
  }
  fpRefreshSel(room);
}
/* After an import, refresh plan cells from the imported devices (auto-detect),
   without overwriting cells the user set to Shikra / IDF / 无柜. */
function syncFloorPlanAfterImport(room) {
  var plan = room.floorPlan;
  if (!plan) return;
  room.racks.forEach(function (rk) {
    if (!rk.devices.length) return;
    var cur = plan.cells[rk.name];
    if (cur === 'shikra' || cur === 'idf' || cur === 'none') return;
    plan.cells[rk.name] = C.detectFloorCellType(rk.devices);
  });
}

/* ---- floating elevation window ---- */
var S_fw = null; // { roomId, racks:[names], paper }
function closeFloatWin() {
  var fw = $('floatWin');
  if (fw) fw.remove();
  S_fw = null;
}
function openFloatWin(room, names) {
  closeFloatWin();
  S_fw = { roomId: room.id, racks: names.slice(), paper: 'A4P' };
  var wrap = document.createElement('div');
  wrap.className = 'floatwin';
  wrap.id = 'floatWin';
  document.body.appendChild(wrap);
  renderFloatWin();
}
function renderFloatWin() {
  var wrap = $('floatWin');
  if (!wrap || !S_fw) return;
  var d = data();
  var room = C.roomById(d, S_fw.roomId);
  if (!room) { closeFloatWin(); return; }
  var paperOpts = PAPERS.map(function (p) {
    return '<option value="' + p.id + '"' + (S_fw.paper === p.id ? ' selected' : '') + '>' + esc(t(p.key)) + '</option>';
  }).join('');
  var html = '<div class="fw-head"><span class="fw-title">' + esc(room.name) + '</span>'
    + '<label class="small">' + esc(t('webPaper')) + ' <select id="fwPaper" class="inp">' + paperOpts + '</select></label>'
    + '<button type="button" class="btn sm" id="fwPrint">' + esc(t('elevPrintBtn')) + '</button>'
    + '<div class="spacer"></div>'
    + '<button type="button" class="btn ghost sm" id="fwBack">' + esc(t('fpBackToPlan')) + '</button>'
    + '<button type="button" class="btn ghost sm" id="fwClose">✕</button></div>'
    + '<div class="fw-body" id="fwBody">' + elevBlocksHtml(room, S_fw.racks, 15) + '<div id="devDetailHost"></div></div>';
  wrap.innerHTML = html;
  wrap.querySelector('#fwBack').addEventListener('click', closeFloatWin);
  wrap.querySelector('#fwClose').addEventListener('click', closeFloatWin);
  wrap.querySelector('#fwPaper').addEventListener('change', function () { S_fw.paper = this.value; });
  wrap.querySelector('#fwPrint').addEventListener('click', function () { openElevPrint(room, S_fw.racks, S_fw.paper); });
  bindElevDevices(wrap, room);
}
function elevBlocksHtml(room, names, unit) {
  var blocks = [];
  room.racks.forEach(function (rk) {
    if (names.indexOf(rk.name) < 0) return;
    var st = C.setOfRack(room, rk.name);
    var last = blocks[blocks.length - 1];
    if (st && last && last.setId === st.id) last.racks.push(rk);
    else blocks.push({ setId: st ? st.id : null, label: st ? st.label : '', racks: [rk] });
  });
  return blocks.map(function (b) {
    var cols = b.racks.map(function (rk) { return elevRackHtml(room, rk, unit); }).join('');
    if (b.setId) return '<div class="setframe"><div class="setlabel">' + esc(b.label) + '</div><div class="members" style="display:flex;gap:12px;flex-wrap:wrap">' + cols + '</div></div>';
    return cols;
  }).join('');
}
/* 电源端口写进立面图设备块内部右侧（红字），格式与桌面版一致：
   psu1 →「PSU0 | A-P33」、psu2 →「PSU1 | B-P33」（编号从 0 起；
   RPDU1 = A 路、其余 = B 路，与电源标签的 xyz 规则一致）。
   块矮于 30px 时两路挤成一行小字，避免被块的 overflow 裁掉。 */
function elevPsuInHtml(dev, hh) {
  var tags = [];
  C.devPsuFields(dev).forEach(function (f) {
    if (!dev[f]) return;
    var p = C.psuParse(dev[f]);
    if (!p.rpdu && !p.port) return;
    var letter = p.rpdu ? (p.rpdu === '1' ? 'A' : 'B') : '';
    var pos = letter ? (p.port ? letter + '-P' + p.port : letter) : (p.port ? 'P' + p.port : '');
    if (pos) tags.push(C.psuFieldName(f) + ' | ' + pos);
  });
  if (!tags.length) return '';
  var oneLine = hh < 30;
  return '<span class="psu-in"' + (oneLine ? ' style="font-size:9px"' : '') + (dev.doneAt ? ' data-done="1"' : '')
    + '>' + tags.map(function (x) { return esc(x); }).join(oneLine ? ' · ' : '<br>') + '</span>';
}
function elevRackHtml(room, rack, unit) {
  var d = data();
  var segs = C.segments(room, rack).map(function (sg) {
    if (sg.blank) {
      var h = Math.max(10, (sg.to - sg.from + 1) * unit);
      return '<div class="seg blank" style="height:' + h + 'px">RU' + sg.from + (sg.to > sg.from ? '–' + sg.to : '') + '</div>';
    }
    var dev = sg.dev;
    var top = dev.ru + dev.u - 1;
    var hh = Math.max(16, dev.u * unit);
    var psuIn = elevPsuInHtml(dev, hh);
    return '<div class="seg dev' + (C.isNew(d, dev) ? ' new' : '') + (dev.doneAt ? ' done' : '') + '" data-devid="' + esc(dev.id) + '" title="' + esc(tooltipText(room, rack, dev)) + '" style="height:' + hh + 'px' + (psuIn ? ';padding-right:' + (dev.doneAt ? 102 : 88) + 'px' : '') + '">'
      + (dev.doneAt ? '<span class="donebadge">✓</span>' : '')
      + '<span class="m">' + esc(dev.model) + '</span><span class="r">RU' + dev.ru + '–' + top + ' · ' + dev.u + 'U</span>' + psuIn + '</div>';
  }).join('');
  return '<div class="rackcol"><div class="rc-head">' + esc(rack.name)
    + '<span class="small"><button type="button" class="btn ghost sm" data-fwmodify="' + esc(rack.name) + '">' + esc(t('webModifyRack')) + '</button> '
    + '<button type="button" class="btn ghost sm" data-fwadd="' + esc(rack.name) + '">' + esc(t('webAddDevice')) + '</button></span></div>'
    + '<div class="elevframe">' + segs + '</div></div>';
}
function bindElevDevices(scope, room) {
  scope.querySelectorAll('[data-devid]').forEach(function (elm) {
    elm.addEventListener('click', function (e) {
      e.stopPropagation();
      scope.querySelectorAll('.seg.dev').forEach(function (x) { x.classList.remove('sel'); });
      elm.classList.add('sel');
      showDevDetail(room, elm.getAttribute('data-devid'));
    });
  });
  scope.querySelectorAll('[data-fwmodify]').forEach(function (b) {
    b.addEventListener('click', function () { openModifyTable(room.id, b.getAttribute('data-fwmodify'), null); });
  });
  scope.querySelectorAll('[data-fwadd]').forEach(function (b) {
    b.addEventListener('click', function () { openAddDevice(room.id, b.getAttribute('data-fwadd')); });
  });
}
function showDevDetail(room, devId) {
  var host = $('devDetailHost');
  if (!host) return;
  var d = data();
  var found = null;
  room.racks.forEach(function (rk) { rk.devices.forEach(function (dv) { if (dv.id === devId) found = { rack: rk, dev: dv }; }); });
  if (!found) { host.innerHTML = ''; return; }
  var dev = found.dev, rack = found.rack;
  var top = dev.ru + dev.u - 1;
  var lines = '';
  function kv(k, v) { if (v) lines += '<div class="kv">' + esc(k) + ': <b>' + esc(v) + '</b></div>'; }
  kv(t('elevFldRu'), t('elevRuRange', { from: dev.ru, to: top }) + ' · ' + dev.u + 'U');
  kv(t('elevFldEth0'), dev.eth0); kv(t('elevFldEth1'), dev.eth1); kv(t('elevFldBmc'), dev.bmc);
  C.devPsuFields(dev).forEach(function (f) { kv(C.psuFieldName(f), dev[f]); });
  kv(t('elevFldTeam'), dev.team);
  kv(t('elevFldInstallDate'), dev.installDate);
  kv(t('elevFldDoneAt'), dev.doneAt);
  host.innerHTML = '<div class="devdetail"><button type="button" class="x-close" id="ddClose">✕</button>'
    + '<h3>' + esc(dev.model) + '</h3>' + lines
    + (isRO() ? '' : '<div class="dd-btns">'
    + '<button type="button" class="btn sm" id="ddPorts">' + esc(t('webEditPorts')) + '</button>'
    + '<button type="button" class="btn ghost sm" id="ddDone">' + esc(dev.doneAt ? t('webCompleted') + ' ✓' : t('webComplete')) + '</button>'
    + '<button type="button" class="btn danger sm" id="ddDel">' + esc(t('webDeleteDev')) + '</button>'
    + '</div>') + '</div>';
  host.querySelector('#ddClose').addEventListener('click', function () { host.innerHTML = ''; });
  var ddP = host.querySelector('#ddPorts');
  if (ddP) ddP.addEventListener('click', function () {
    openEditPorts(dev.id, function () { renderFloatWin(); });
  });
  var ddD = host.querySelector('#ddDone');
  if (ddD) ddD.addEventListener('click', function () {
    dev.doneAt = dev.doneAt ? '' : C.now();
    saveStore();
    toast(dev.doneAt ? t('elevCompletedToast') : t('saved'));
    renderFloatWin();
    renderRoom(room.id);
  });
  var ddX = host.querySelector('#ddDel');
  if (ddX) ddX.addEventListener('click', function () {
    confirmModal(t('deleteBtn'), t('webConfirmDelete', { name: dev.model + ' @ ' + rack.name + ' RU' + dev.ru }), t('deleteBtn'), function () {
      rack.devices = rack.devices.filter(function (x) { return x.id !== dev.id; });
      saveStore();
      renderFloatWin();
      renderRoom(room.id);
    });
  });
}
/* ---- add device ---- */
function openAddDevice(roomId, rackName) {
  var d = data();
  var room = C.roomById(d, roomId);
  var rack = room ? C.findRack(room, rackName) : null;
  if (!rack) return;
  var box = openModal(modalHead(t('elevAddDeviceTitle') + ' · ' + rackName)
    + fldRow('adModel', t('elevFldModel'), '')
    + '<div class="frow"><label>' + esc(t('elevFldRu')) + '</label><input type="number" id="adRu" min="1" value="1">'
    + '<label style="min-width:40px">U</label><input type="number" id="adU" min="1" value="1"></div>'
    + fldRow('adEth0', t('elevFldEth0'), '') + fldRow('adEth1', t('elevFldEth1'), '') + fldRow('adBmc', t('elevFldBmc'), '')
    + fldRow('adPsu1', t('elevFldPsu1'), '') + fldRow('adPsu2', t('elevFldPsu2'), '')
    + '<div class="frow"><label>' + esc(t('elevFldTeam')) + '</label><input type="text" id="adTeam" value="" list="adTeamList" autocomplete="off">' + teamDatalist('adTeamList') + '</div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="adOk">' + esc(t('ok')) + '</button></div>');
  var modelInp = box.querySelector('#adModel');
  modelInp.addEventListener('change', function () {
    var u = C.libU(d, modelInp.value.trim());
    if (u) box.querySelector('#adU').value = u;
  });
  box.querySelector('#adOk').addEventListener('click', function () {
    var model = modelInp.value.trim();
    var ru = parseInt(box.querySelector('#adRu').value, 10);
    var u = Math.max(1, parseInt(box.querySelector('#adU').value, 10) || 1);
    if (!model || !(ru >= 1)) { toast(t('pqEditBadEndpoint', { dev: rackName, field: t('elevFldModel') }), true); return; }
    if (C.exactDup(rack, ru, model)) { toast(t('elevDupMsg', { rack: rackName, ru: ru, model: model }), true); return; }
    var ov = C.overlap(rack, ru, u, null);
    if (ov) { toast(t('elevEditRuConflict', { detail: rackName + ' RU' + ov.ru + ' ' + ov.model }), true); return; }
    var beforeSnap = C.snapshotConflicts(d);
    var dev = C.addDevice(d, rack, {
      model: model, ru: ru, u: u, team: box.querySelector('#adTeam').value.trim(),
      eth0: box.querySelector('#adEth0').value.trim(), eth1: box.querySelector('#adEth1').value.trim(),
      bmc: box.querySelector('#adBmc').value.trim(), psu1: box.querySelector('#adPsu1').value.trim(),
      psu2: box.querySelector('#adPsu2').value.trim()
    }, 0);
    C.libRemember(d, model, u, 'manual');
    saveStore();
    closeModal();
    toast(t('saved'));
    renderFloatWin();
    renderRoom(room.id);
    promptNewConflicts(beforeSnap);
  });
}
function fldRow(id, label, val) {
  return '<div class="frow"><label>' + esc(label) + '</label><input type="text" id="' + id + '" value="' + esc(val || '') + '"></div>';
}
/* ---- edit ports (shared by device detail + port query) ---- */
function composeFeed(rack, rpdu, port) {
  var parts = [];
  var rk = String(rack || '').trim(), rp = String(rpdu || '').trim(), pt = String(port || '').trim();
  if (rk) parts.push(rk);
  if (rp) parts.push(/^rpdu/i.test(rp) ? rp.toUpperCase().replace(/\s+/g, '') : (/^\d+$/.test(rp) ? 'RPDU' + rp : rp));
  if (pt) parts.push(/^\d+$/.test(pt) ? 'P' + pt : pt.toUpperCase().replace(/\s+/g, ''));
  return parts.join(' · ');
}
function applyPortEdits(devId, newFields, done) {
  var d = data();
  var found = C.findDevice(d, devId);
  if (!found) return;
  var dev = found.dev;
  var before = C.conflictMap(d)[devId] || {};
  var snapshot = {};
  ['eth0', 'eth1', 'bmc'].concat(C.devPsuFields(dev)).forEach(function (f) { snapshot[f] = dev[f]; });
  Object.keys(newFields).forEach(function (f) {
    if (newFields[f] == null) delete dev[f]; else dev[f] = newFields[f];
  });
  var after = C.conflictMap(d)[devId] || {};
  var newConfField = Object.keys(after).filter(function (f) { return !before[f]; })[0];
  if (newConfField) {
    Object.keys(snapshot).forEach(function (f) { dev[f] = snapshot[f]; });
    C.devPsuFields(dev).forEach(function (f) { if (!(f in snapshot)) delete dev[f]; });
    var ep = newFields[newConfField] || dev[newConfField] || '';
    toast(t('pqEditConflict', { ep: ep, dev: found.rack.name + ' RU' + dev.ru + ' ' + dev.model }), true);
    return;
  }
  saveStore();
  toast(t('saved'));
  if (done) done();
}
function openEditPorts(devId, onSaved) {
  var d = data();
  var found = C.findDevice(d, devId);
  if (!found) return;
  var dev = found.dev;
  var feeds = C.devPsuFields(dev).map(function (f) {
    var p = C.psuParse(dev[f] || '');
    return { field: f, rack: p.feedRack, rpdu: p.rpdu ? 'RPDU' + p.rpdu : '', port: p.port ? 'P' + p.port : '' };
  });
  function feedsHtml() {
    return feeds.map(function (fd, i) {
      return '<div class="feedrow" data-feed="' + i + '"><span class="fname">' + esc(C.psuFieldName(fd.field)) + ':</span>'
        + '<input type="text" data-f="rack" value="' + esc(fd.rack) + '" placeholder="' + esc(t('webFeedRackPh')) + '">'
        + '<span>·</span><input type="text" data-f="rpdu" value="' + esc(fd.rpdu) + '" placeholder="RPDU">'
        + '<input type="text" data-f="port" value="' + esc(fd.port) + '" placeholder="' + esc(t('webPortPh')) + '" style="max-width:76px">'
        + '<button type="button" class="btn danger sm" data-delfeed="' + i + '">✕</button></div>';
    }).join('');
  }
  var box = openModal(modalHead(t('webEditPorts') + ' · ' + found.rack.name + ' RU' + dev.ru)
    + '<p class="hint">' + esc(dev.model) + '</p>'
    + fldRow('epEth0', t('elevFldEth0'), dev.eth0) + fldRow('epEth1', t('elevFldEth1'), dev.eth1) + fldRow('epBmc', t('elevFldBmc'), dev.bmc)
    + '<h3>' + esc(t('elevFldPsu')) + '</h3><div id="epFeeds">' + feedsHtml() + '</div>'
    + '<button type="button" class="btn ghost sm" id="epAddFeed">' + esc(t('webAddPsuRow')) + '</button>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="epOk">' + esc(t('save')) + '</button></div>');
  function bindFeedButtons() {
    box.querySelectorAll('[data-delfeed]').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = parseInt(b.getAttribute('data-delfeed'), 10);
        readFeeds();
        feeds.splice(i, 1);
        box.querySelector('#epFeeds').innerHTML = feedsHtml();
        bindFeedButtons();
      });
    });
  }
  function readFeeds() {
    box.querySelectorAll('[data-feed]').forEach(function (row) {
      var i = parseInt(row.getAttribute('data-feed'), 10);
      if (!feeds[i]) return;
      feeds[i].rack = row.querySelector('[data-f="rack"]').value;
      feeds[i].rpdu = row.querySelector('[data-f="rpdu"]').value;
      feeds[i].port = row.querySelector('[data-f="port"]').value;
    });
  }
  bindFeedButtons();
  box.querySelector('#epAddFeed').addEventListener('click', function () {
    readFeeds();
    var n = feeds.length + 1;
    feeds.push({ field: 'psu' + n, rack: '', rpdu: '', port: '' });
    box.querySelector('#epFeeds').innerHTML = feedsHtml();
    bindFeedButtons();
  });
  box.querySelector('#epOk').addEventListener('click', function () {
    readFeeds();
    var nf = {
      eth0: box.querySelector('#epEth0').value.trim(),
      eth1: box.querySelector('#epEth1').value.trim(),
      bmc: box.querySelector('#epBmc').value.trim()
    };
    var present = {};
    feeds.forEach(function (fd) { nf[fd.field] = composeFeed(fd.rack, fd.rpdu, fd.port); present[fd.field] = true; });
    C.devPsuFields(dev).forEach(function (f) { if (!present[f] && /^psu[3-9]/.test(f)) nf[f] = null; });
    applyPortEdits(devId, nf, function () { closeModal(); if (onSaved) onSaved(); });
  });
}
/* ---- modify table (per rack) ---- */
function openModifyTable(roomId, rackName, highlightIds) {
  var d = data();
  var mtBeforeSnap = C.snapshotConflicts(d);
  var room = C.roomById(d, roomId);
  var rackNames = Array.isArray(rackName) ? rackName : [rackName];
  var racks = rackNames.map(function (nm) { return room ? C.findRack(room, nm) : null; }).filter(Boolean);
  var rack = racks[0];
  if (!rack) return;
  var multi = racks.length > 1;
  var cmap = C.conflictMap(d);
  var rows = [];
  racks.forEach(function (rk) {
    rk.devices.slice().sort(function (a, b) { return b.ru - a.ru; }).forEach(function (dv) { rows.push(dv); });
  });
  function confCls(dev, f) { return (dev && cmap[dev.id] && cmap[dev.id][f]) ? ' class="port-conflict"' : ''; }
  function rowHtml(dev, isNew) {
    var hl = dev && ((highlightIds && highlightIds[dev.id]) || cmap[dev.id]);
    var devRack = dev ? (C.findDevice(d, dev.id) || {}).rack : null;
    return '<tr' + (hl ? ' class="hl"' : '') + ' data-devrow="' + (dev ? esc(dev.id) : '') + '" data-rackname="' + esc(devRack ? devRack.name : rack.name) + '">'
      + (multi ? '<td><input type="text" data-c="rack" value="' + esc(devRack ? devRack.name : rack.name) + '"></td>' : '')
      + '<td><input type="number" data-c="ru" value="' + (dev ? dev.ru : '') + '"></td>'
      + '<td><input type="number" data-c="u" value="' + (dev ? dev.u : 1) + '"></td>'
      + '<td><input type="text" data-c="model" value="' + (dev ? esc(dev.model) : '') + '"></td>'
      + '<td><input type="text" data-c="eth0"' + confCls(dev, 'eth0') + ' value="' + (dev ? esc(dev.eth0) : '') + '"></td>'
      + '<td><input type="text" data-c="eth1"' + confCls(dev, 'eth1') + ' value="' + (dev ? esc(dev.eth1) : '') + '"></td>'
      + '<td><input type="text" data-c="bmc"' + confCls(dev, 'bmc') + ' value="' + (dev ? esc(dev.bmc) : '') + '"></td>'
      + '<td><input type="text" data-c="psu1"' + confCls(dev, 'psu1') + ' value="' + (dev ? esc(dev.psu1) : '') + '"></td>'
      + '<td><input type="text" data-c="psu2"' + confCls(dev, 'psu2') + ' value="' + (dev ? esc(dev.psu2) : '') + '"></td>'
      + '<td><button type="button" class="btn ghost sm" data-rowdone="' + (dev ? esc(dev.id) : '') + '">' + (dev && dev.doneAt ? '✓' : esc(t('webComplete'))) + '</button></td>'
      + '<td><button type="button" class="btn danger sm" data-rowdel="1">✕</button></td></tr>';
  }
  var head = '<tr>' + (multi ? '<th>' + esc(t('elevFldRack')) + '</th>' : '') + '<th>' + esc(t('elevFldRu')) + '</th><th>U</th><th>' + esc(t('elevFldModel')) + '</th><th>Eth0</th><th>Eth1</th><th>BMC</th><th>PSU1</th><th>PSU2</th><th>' + esc(t('elevDone')) + '</th><th></th></tr>';
  var box = openModal(modalHead(t('webRackTableTitle', { rack: rackNames.join(', ') }))
    + '<div class="toolbar"><button type="button" class="btn ghost sm" id="mtAddRow">' + esc(t('webAddDevice')) + '</button>'
    + '<button type="button" class="btn ghost sm" id="mtAllDone">' + esc(t('elevBatchDoneBtn')) + '</button></div>'
    + '<div class="tbl-wrap"><table class="tbl" id="mtTable"><thead>' + head + '</thead><tbody>'
    + rows.map(function (dv) { return rowHtml(dv, false); }).join('') + '</tbody></table></div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="mtSave">' + esc(t('webSaveTable')) + '</button></div>', true);
  var tbody = box.querySelector('#mtTable tbody');
  /* Live conflict re-marking: rebuild a scratch copy of the store with the
     table's current (unsaved) values, recompute the conflict map, and toggle
     ONLY the .port-conflict classes — no re-render, so focus and in-progress
     edits are never lost. Rows deleted from the table stop counting; new
     unsaved rows join under a temporary id. */
  var MT_PORT_FIELDS = ['eth0', 'eth1', 'bmc', 'psu1', 'psu2'];
  var mtTmpSeq = 0, mtRemarkTimer = null;
  function remarkConflicts() {
    var work;
    try { work = JSON.parse(JSON.stringify(d)); } catch (e) { return; }
    var wroom = C.roomById(work, roomId);
    if (!wroom) return;
    var shown = {};
    racks.forEach(function (rk) { shown[rk.name] = true; });
    var present = {};
    tbody.querySelectorAll('tr').forEach(function (tr) { var id = tr.getAttribute('data-devrow'); if (id) present[id] = true; });
    wroom.racks.forEach(function (wrk) {
      if (shown[wrk.name]) wrk.devices = wrk.devices.filter(function (dv) { return present[dv.id]; });
    });
    tbody.querySelectorAll('tr').forEach(function (tr) {
      function v(c) { var i = tr.querySelector('[data-c="' + c + '"]'); return i ? i.value.trim() : ''; }
      var vals = { eth0: v('eth0'), eth1: v('eth1'), bmc: v('bmc'), psu1: v('psu1'), psu2: v('psu2') };
      var id = tr.getAttribute('data-devrow') || '';
      if (id) {
        var f = C.findDevice(work, id);
        if (f) Object.assign(f.dev, vals);
      } else {
        if (!v('model') && !vals.eth0 && !vals.bmc && !vals.psu1 && !vals.psu2) return;
        var tid = tr.getAttribute('data-tmpid');
        if (!tid) { tid = 'tmpmt' + (++mtTmpSeq); tr.setAttribute('data-tmpid', tid); }
        var wrk = C.findRack(wroom, (multi ? v('rack') : '') || tr.getAttribute('data-rackname') || rack.name) || wroom.racks[0];
        if (wrk) wrk.devices.push({ id: tid, model: v('model'), ru: parseInt(v('ru'), 10) || 0, u: 1, eth0: vals.eth0, eth1: vals.eth1, bmc: vals.bmc, psu1: vals.psu1, psu2: vals.psu2 });
      }
    });
    var wm = C.conflictMap(work);
    tbody.querySelectorAll('tr').forEach(function (tr) {
      var id = tr.getAttribute('data-devrow') || tr.getAttribute('data-tmpid') || '';
      var cm = id ? wm[id] : null;
      MT_PORT_FIELDS.forEach(function (f) {
        var inp = tr.querySelector('[data-c="' + f + '"]');
        if (inp) inp.classList.toggle('port-conflict', !!(cm && cm[f]));
      });
    });
  }
  function scheduleRemark() { if (mtRemarkTimer) clearTimeout(mtRemarkTimer); mtRemarkTimer = setTimeout(remarkConflicts, 250); }
  tbody.addEventListener('input', scheduleRemark);
  /* One-click editing: focusing any cell selects its whole content, so the
     user can copy it all at once or delete/retype with one keystroke. The
     listener is on focusin (focus itself does not bubble), so it covers rows
     added later too; focus fires only when a field GAINS focus, so a second
     click inside an already-focused field just places the caret — normal
     partial editing is never fought. */
  tbody.addEventListener('focusin', function (e) {
    if (e.target && e.target.tagName === 'INPUT') { try { e.target.select(); } catch (err) {} }
  });
  function bindRow(scope) {
    scope.querySelectorAll('[data-rowdel]').forEach(function (b) {
      b.addEventListener('click', function () { b.closest('tr').remove(); scheduleRemark(); });
    });
    scope.querySelectorAll('[data-rowdone]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-rowdone');
        if (!id) { b.textContent = b.textContent === '✓' ? t('webComplete') : '✓'; return; }
        var f = C.findDevice(d, id);
        if (f) { f.dev.doneAt = f.dev.doneAt ? '' : C.now(); saveStore(); b.textContent = f.dev.doneAt ? '✓' : t('webComplete'); }
      });
    });
  }
  bindRow(tbody);
  box.querySelector('#mtAddRow').addEventListener('click', function () {
    tbody.insertAdjacentHTML('beforeend', rowHtml(null, true));
    bindRow(tbody);
  });
  box.querySelector('#mtAllDone').addEventListener('click', function () {
    racks.forEach(function (rk) { rk.devices.forEach(function (dv) { if (!dv.doneAt) dv.doneAt = C.now(); }); });
    saveStore();
    openModifyTable(roomId, rackName, highlightIds);
  });
  box.querySelector('#mtSave').addEventListener('click', function () {
    var items = [];
    var bad = '';
    tbody.querySelectorAll('tr').forEach(function (tr) {
      function v(c) { var i = tr.querySelector('[data-c="' + c + '"]'); return i ? i.value.trim() : ''; }
      var ru = parseInt(v('ru'), 10), u = Math.max(1, parseInt(v('u'), 10) || 1), model = v('model');
      if (!model && !v('eth0') && !v('bmc')) return;
      if (!model || !(ru >= 1)) { bad = t('elevFldModel') + ' / ' + t('elevFldRu'); return; }
      items.push({ id: tr.getAttribute('data-devrow') || '', rackName: (multi ? v('rack') : '') || tr.getAttribute('data-rackname') || rack.name, ru: ru, u: u, model: model, eth0: v('eth0'), eth1: v('eth1'), bmc: v('bmc'), psu1: v('psu1'), psu2: v('psu2') });
    });
    if (bad) { toast(bad, true); return; }
    for (var i = 0; i < items.length && !bad; i++) {
      for (var j = i + 1; j < items.length; j++) {
        var a = items[i], b2 = items[j];
        if (a.rackName !== b2.rackName) continue;
        if (a.ru <= b2.ru + b2.u - 1 && b2.ru <= a.ru + a.u - 1) { bad = 'RU' + a.ru + ' ' + a.model + ' ↔ RU' + b2.ru + ' ' + b2.model; break; }
      }
    }
    if (bad) { toast(t('webTableRuConflict', { msg: bad }), true); return; }
    var keep = {};
    items.forEach(function (it) {
      if (it.id) {
        var f = C.findDevice(d, it.id);
        if (f) {
          Object.assign(f.dev, { ru: it.ru, u: it.u, model: it.model, eth0: it.eth0, eth1: it.eth1, bmc: it.bmc, psu1: it.psu1, psu2: it.psu2 });
          keep[it.id] = true;
        }
      } else {
        var targetRack = C.findRack(room, it.rackName) || rack;
        var nd = C.addDevice(d, targetRack, it, 0);
        keep[nd.id] = true;
      }
      C.libRemember(d, it.model, it.u, 'manual');
    });
    racks.forEach(function (rk) { rk.devices = rk.devices.filter(function (dv) { return keep[dv.id]; }); });
    saveStore();
    closeModal();
    toast(t('saved'));
    renderRoom(room.id);
    if (S_fw) renderFloatWin();
    promptNewConflicts(mtBeforeSnap);
  });
}
/* ---- rack sets editor ---- */
function openSetsEditor(roomId) {
  var d = data();
  var room = C.roomById(d, roomId);
  if (!room) return;
  if (!Array.isArray(room.sets)) room.sets = [];
  function options(cur) {
    var h = '<option value="">' + esc(t('elevSetNone')) + '</option>';
    room.sets.forEach(function (st) {
      h += '<option value="' + esc(st.id) + '"' + (cur === st.id ? ' selected' : '') + '>' + esc(st.label) + ' (' + st.members.length + ')</option>';
    });
    h += '<option value="new">' + esc(t('elevSetNew')) + '</option>';
    return h;
  }
  var rows = room.racks.map(function (rk) {
    var cur = C.setOfRack(room, rk.name);
    return '<div class="frow"><label>' + esc(rk.name) + '</label><select class="inp" data-setsel="' + esc(rk.name) + '">' + options(cur ? cur.id : '') + '</select></div>';
  }).join('');
  var box = openModal(modalHead(t('elevSetsTitle')) + '<p class="hint">' + esc(t('elevSetsHint')) + '</p>'
    + (rows || '<p class="hint">' + esc(t('elevRoomEmpty')) + '</p>')
    + '<div class="mfoot"><button type="button" class="btn ghost" id="seDetect">' + esc(t('elevSetDetectBtn')) + '</button>'
    + '<button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="seSave">' + esc(t('ok')) + '</button></div>');
  box.querySelector('#seDetect').addEventListener('click', function () {
    room.sets = [];
    C.detectRackSets(room);
    saveStore();
    openSetsEditor(roomId);
    renderRoom(room.id);
  });
  box.querySelector('#seSave').addEventListener('click', function () {
    var bySet = {}, news = [];
    box.querySelectorAll('[data-setsel]').forEach(function (sel) {
      var v = sel.value, nm = sel.getAttribute('data-setsel');
      if (!v) return;
      if (v === 'new') news.push(nm);
      else (bySet[v] = bySet[v] || []).push(nm);
    });
    var oldById = {};
    room.sets.forEach(function (st) { oldById[st.id] = st; });
    var out = [];
    Object.keys(bySet).forEach(function (id) {
      var old = oldById[id];
      if (old && bySet[id].length) out.push({ id: old.id, label: old.label, size: bySet[id].length, members: bySet[id] });
    });
    if (news.length >= 2) out.push({ id: C.uid(), label: news.length + 'RS', size: news.length, members: news });
    room.sets = out;
    saveStore();
    closeModal();
    toast(t('elevSetsSaved'));
    renderRoom(room.id);
  });
}
/* ---- elevation print preview ---- */
function setPageStyle(paper) { $('pageStyle').textContent = '@media print { @page { size: ' + paper.css + '; margin: 10mm; } }'; }
function openElevPrint(room, names, paperId) {
  var paper = paperById(paperId);
  var overlay = document.createElement('div');
  overlay.className = 'floatwin';
  overlay.style.zIndex = 95;
  overlay.innerHTML = '<div class="fw-head"><span class="fw-title">' + esc(t('elevPrintBtn')) + ' · ' + esc(room.name) + '</span>'
    + '<label class="small">' + esc(t('elevPaperLabel')) + ' <select class="inp" id="epPaper">'
    + PAPERS.map(function (p) { return '<option value="' + p.id + '"' + (p.id === paper.id ? ' selected' : '') + '>' + esc(t(p.key)) + '</option>'; }).join('') + '</select></label>'
    + '<button type="button" class="btn sm" id="epDoPrint">' + esc(t('printBtn')) + '</button>'
    + '<div class="spacer"></div><button type="button" class="btn ghost sm" id="epBack">' + esc(t('printBack')) + '</button></div>'
    + '<div class="fw-body" style="display:block;background:#e9ebee"><div class="pv-page" id="epPage" style="width:' + paper.w + '">'
    + '<div class="pv-title">' + esc(room.name) + '</div>' + elevPrintBlocksHtml(room, names) + '</div></div>';
  document.body.appendChild(overlay);
  overlay.querySelector('#epBack').addEventListener('click', function () { overlay.remove(); });
  overlay.querySelector('#epPaper').addEventListener('change', function () {
    var p2 = paperById(this.value);
    overlay.querySelector('#epPage').style.width = p2.w;
    paper = p2;
  });
  overlay.querySelector('#epDoPrint').addEventListener('click', function () {
    setPageStyle(paper);
    $('printArea').innerHTML = '<div class="pv-page" style="width:auto">' + '<div class="pv-title">' + esc(room.name) + '</div>' + elevPrintBlocksHtml(room, names) + '</div>';
    window.print();
  });
}
function elevPrintBlocksHtml(room, names) {
  var blocks = [];
  room.racks.forEach(function (rk) {
    if (names.indexOf(rk.name) < 0) return;
    var st = C.setOfRack(room, rk.name);
    var last = blocks[blocks.length - 1];
    if (st && last && last.setId === st.id) last.racks.push(rk);
    else blocks.push({ setId: st ? st.id : null, label: st ? st.label : '', racks: [rk] });
  });
  return blocks.map(function (b) {
    var cols = b.racks.map(function (rk) { return elevRackHtml(room, rk, 12); }).join('');
    if (b.setId) return '<div class="print-set"><div class="setlabel">' + esc(b.label) + '</div><div class="members">' + cols + '</div></div>';
    return '<div class="print-set"><div class="members">' + cols + '</div></div>';
  }).join('');
}

/* ==================== Excel import wizard + device-sheet re-import + extraction ==================== */
/* SheetJS is heavy (~1 MB): it is NOT loaded with the page. It is fetched from
   the CDN only the first time the user actually imports or exports Excel,
   then reused. Static assets carry no cache-busting query strings, so the
   browser HTTP cache serves repeat visits. */
var XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
var xlsxPromise = null;
function ensureXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (xlsxPromise) return xlsxPromise;
  xlsxPromise = new Promise(function (resolve, reject) {
    var sc = document.createElement('script');
    sc.src = XLSX_URL;
    sc.async = true;
    sc.onload = function () { if (window.XLSX) resolve(window.XLSX); else { xlsxPromise = null; reject(new Error('XLSX missing after load')); } };
    sc.onerror = function () { xlsxPromise = null; reject(new Error('XLSX load failed')); };
    document.head.appendChild(sc);
  });
  return xlsxPromise;
}
function libFail() { toast(t('webLibLoadFail'), true); }
function sheetAoa(ws) { return XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true }); }
var W = null; // wizard state
function openImportWizard(targetRoomId, opts) {
  opts = opts || {};
  if (opts.file) { wizProcessFile(opts.file, targetRoomId, opts.installDate, opts.siteId); return; }
  var box = openModal(modalHead(t('webWizTitle'))
    + '<div class="frow"><label>' + esc(t('excelFilter')) + '</label><input type="file" id="wzFile" accept=".xlsx,.xls,.csv"></div>'
    + '<p class="hint" id="wzMsg"></p>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button></div>');
  box.querySelector('#wzFile').addEventListener('change', function () {
    var file = this.files && this.files[0];
    if (!file) return;
    wizProcessFile(file, targetRoomId, C.parseFilenameDate(file.name) || undefined);
  });
}
function wizProcessFile(file, targetRoomId, installDate, siteId) {
  ensureXLSX().then(function () {
    var reader = new FileReader();
    reader.onload = function () {
      var wb;
      try { wb = XLSX.read(reader.result, { type: 'array' }); } catch (e) { toast(t('importReadFail', { err: String(e) }), true); return; }
      var firstAoa = sheetAoa(wb.Sheets[wb.SheetNames[0]]);
      var dm = C.devSheetMap(firstAoa);
      if (dm) {
        confirmModal(t('webWizTitle'), t('webDevSheetMsg'), t('ok'), function () { devSheetImport(dm); });
        return;
      }
      var fileDate = installDate || C.parseFilenameDate(file.name) || (file.lastModified ? (function (dt) { return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0'); })(new Date(file.lastModified)) : C.today());
      W = { wb: wb, fileName: file.name, targetRoomId: targetRoomId || null, presetSiteId: siteId || null, sheetName: wb.SheetNames[0], headerIdx: detectHeaderIdx(sheetAoa(wb.Sheets[wb.SheetNames[0]])), map: null, step: 'sheet', installDate: fileDate, sel: [wb.SheetNames[0]], saved: {}, mapIdx: 0, consts: {} };
      wizRender();
    };
    reader.readAsArrayBuffer(file);
  }).catch(libFail);
}
function wizSheetsAoa() {
  var out = {};
  W.wb.SheetNames.forEach(function (n) { out[n] = sheetAoa(W.wb.Sheets[n]); });
  return out;
}
/* Multi-sheet wizard state: W.sel = selected sheet names (workbook order);
   W.saved[name] = {headerIdx, map, fp, mapFromFp, consts} per mapped sheet.
   W.sheetName/headerIdx/map/fp/consts always describe the sheet being edited. */
function wizLoadSheet(name) {
  W.sheetName = name;
  var sv = (W.saved || {})[name];
  if (sv) { W.headerIdx = sv.headerIdx; W.map = sv.map; W.fp = sv.fp; W.mapFromFp = sv.mapFromFp; W.consts = sv.consts || {}; }
  else { W.headerIdx = detectHeaderIdx(sheetAoa(W.wb.Sheets[name])); W.map = null; W.fp = null; W.mapFromFp = false; W.consts = {}; }
  W.aoa = sheetAoa(W.wb.Sheets[name]);
}
function wizSaveSheet() {
  if (!W.saved) W.saved = {};
  W.saved[W.sheetName] = { headerIdx: W.headerIdx, map: W.map, fp: W.fp || null, mapFromFp: !!W.mapFromFp, consts: W.consts || {} };
}
function wizAnyRoom() {
  return Object.keys(W.saved || {}).some(function (n) { var sv = W.saved[n]; return sv && ((sv.map && sv.map.room >= 0) || (sv.consts && sv.consts.room)); });
}
function wizRender() {
  var d = data();
  if (W.step === 'sheet') {
    if (!W.sel) W.sel = [W.sheetName];
    var cards = W.wb.SheetNames.map(function (n) {
      return '<div class="card' + (W.sel.indexOf(n) >= 0 ? ' sel' : '') + '" data-wsheet="' + esc(n) + '"><span class="ttl">' + esc(n) + '</span>'
        + '<div class="meta">' + sheetAoa(W.wb.Sheets[n]).length + ' ' + esc(t('elevColCount')) + '</div></div>';
    }).join('');
    var box = openModal(modalHead(t('webWizTitle') + ' · ' + t('webWizSheet'))
      + (W.wb.SheetNames.length > 1 ? '<p class="hint">' + esc(t('webWizSheetsHint')) + '</p>' : '')
      + '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr))">' + cards + '</div>'
      + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
      + '<button type="button" class="btn" id="wzNext">' + esc(t('webWizNext')) + '</button></div>');
    box.querySelectorAll('[data-wsheet]').forEach(function (c) {
      c.addEventListener('click', function () {
        var n = c.getAttribute('data-wsheet');
        var i = W.sel.indexOf(n);
        if (i >= 0) W.sel.splice(i, 1); else W.sel.push(n);
        W.sel = W.wb.SheetNames.filter(function (x) { return W.sel.indexOf(x) >= 0; });
        box.querySelectorAll('[data-wsheet]').forEach(function (x) { x.classList.toggle('sel', W.sel.indexOf(x.getAttribute('data-wsheet')) >= 0); });
      });
      c.addEventListener('dblclick', function () {
        var n = c.getAttribute('data-wsheet');
        W.sel = [n]; W.saved = {}; W.mapIdx = 0;
        wizLoadSheet(n);
        W.step = 'map'; wizRender();
      });
    });
    box.querySelector('#wzNext').addEventListener('click', function () {
      if (!W.sel.length) { toast(t('webWizPickSheet'), true); return; }
      W.mapIdx = 0;
      wizLoadSheet(W.sel[0]);
      W.step = 'map'; wizRender();
    });
    return;
  }
  if (W.step === 'map') {
    var aoa = sheetAoa(W.wb.Sheets[W.sheetName]);
    W.aoa = aoa;
    var headers = (aoa[W.headerIdx] || []).map(function (v) { return String(v == null ? '' : v); });
    if (!W.map) {
      W.fp = C.mapFingerprint(headers, W.headerIdx > 0 ? aoa[W.headerIdx - 1] : null);
      var savedFp = d.maps && d.maps['fp:' + W.fp];
      var saved = savedFp || (d.maps && d.maps[W.sheetName]);
      W.mapFromFp = !!savedFp;
      W.map = saved ? C.fullEpMap(saved) : C.guessMap(headers, W.headerIdx > 0 ? aoa[W.headerIdx - 1] : null);
      /* Saved map from before PSU3-PSU6 existed: if the sheet clearly has
         PSU3+ groups, take all PSU slots from the guess (old saved PSU1/2
         pointed at the wrong groups). */
      if (saved) {
        var gm = C.guessMap(headers, W.headerIdx > 0 ? aoa[W.headerIdx - 1] : null);
        if (gm.psu3Rack >= 0) {
          ['psu1','psu2','psu3','psu4','psu5','psu6'].forEach(function (f) {
            ['Rack','Rpdu','Port'].forEach(function (p) { W.map[f + p] = gm[f + p]; });
          });
        }
      }
      // ensure all slots exist
      var full = C.emptyEpMap({ rack: -1, ru: -1, model: -1, height: -1, room: -1, set: -1 });
      Object.keys(full).forEach(function (k) { if (W.map[k] == null) W.map[k] = full[k]; });
      Object.keys(W.map).forEach(function (k) { if (full[k] === undefined && ['rack', 'ru', 'model', 'height', 'room', 'set'].indexOf(k) < 0) { /* keep ep slots */ } });
    }
    var slots = [
      ['rack', t('elevFldRack')], ['ru', t('elevFldRu')], ['model', t('elevFldModel')], ['height', t('elevFldHeight')],
      ['room', t('elevFldRoom')], ['set', t('elevFldSet')]
    ];
    ['eth0', 'eth1', 'bmc'].forEach(function (ep) {
      slots.push([ep + 'Rack', ep.toUpperCase() + ' · ' + t('elevFldRack')]);
      slots.push([ep + 'Ru', ep.toUpperCase() + ' · ' + t('elevFldRu')]);
      slots.push([ep + 'Port', ep.toUpperCase() + ' · ' + t('elevFldPort')]);
    });
    ['psu1', 'psu2', 'psu3', 'psu4', 'psu5', 'psu6'].forEach(function (f) {
      var lbl = 'PSU' + (parseInt(f.slice(3), 10) - 1);
      slots.push([f + 'Rack', lbl + ' · ' + t('elevFldRack')]);
      slots.push([f + 'Rpdu', lbl + ' · RPDU']);
      slots.push([f + 'Port', lbl + ' · ' + t('elevFldPort')]);
    });
    var BASE_SLOTS = ['rack', 'ru', 'model', 'height', 'room', 'set'];
    function colOpts(cur, slot) {
      var o = '<option value="-1">—</option>';
      headers.forEach(function (h, i) { o += '<option value="' + i + '"' + (cur === i ? ' selected' : '') + '>' + esc(colLetterOf(i)) + ': ' + esc(h) + '</option>'; });
      if (BASE_SLOTS.indexOf(slot) >= 0) o += '<option value="const"' + (W.consts && W.consts[slot] ? ' selected' : '') + '>' + esc(t('webWizConst')) + '</option>';
      return o;
    }
    var prev = '<div class="tbl-wrap" style="max-height:180px;overflow:auto"><table class="tbl"><tbody>'
      + '<tr class="colhdr">' + headers.map(function (_, ci) { return '<td>' + esc(colLetterOf(ci)) + '</td>'; }).join('') + '</tr>'
      + aoa.slice(0, 6).map(function (r, ri) {
        return '<tr' + (ri === W.headerIdx ? ' class="hl"' : '') + '>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
    var mapRows = slots.map(function (s) {
      var isBase = BASE_SLOTS.indexOf(s[0]) >= 0;
      var hasConst = isBase && W.consts && W.consts[s[0]];
      return '<div class="frow"><label>' + esc(s[1]) + '</label><select class="inp" data-slot="' + s[0] + '">' + colOpts(W.map[s[0]], s[0]) + '</select>'
        + (isBase ? '<input type="text" class="inp" data-const="' + s[0] + '" value="' + esc(hasConst || '') + '" style="display:' + (hasConst ? '' : 'none') + ';margin-top:4px">' : '')
        + '</div>';
    }).join('');
    var multi = W.sel && W.sel.length > 1;
    var box2 = openModal(modalHead(t('webWizTitle') + ' · ' + t('webWizMap'))
      + (multi ? '<p class="hint"><b>' + esc(W.sheetName) + '</b> · ' + (W.mapIdx + 1) + ' / ' + W.sel.length + '</p>' : '')
      + '<div class="frow"><label>' + esc(t('webWizHeaderRow')) + '</label><input type="number" id="wzHeader" min="1" value="' + (W.headerIdx + 1) + '"></div>'
      + (W.mapFromFp ? '<p class="hint">✓ ' + esc(t('webMapRecognized')) + '</p>' : '')
      + prev + '<div style="columns:2;column-gap:22px">' + mapRows + '</div>'
      + '<div class="mfoot"><button type="button" class="btn ghost" id="wzBack">' + esc(t('back')) + '</button>'
      + '<button type="button" class="btn" id="wzNext2">' + esc(t('webWizNext')) + '</button></div>', true);
    box2.querySelectorAll('[data-slot]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        var inp = box2.querySelector('[data-const="' + sel.getAttribute('data-slot') + '"]');
        if (inp) { inp.style.display = sel.value === 'const' ? '' : 'none'; if (sel.value === 'const') inp.focus(); }
      });
    });
    function wizReadMap() {
      if (!W.consts) W.consts = {};
      box2.querySelectorAll('[data-slot]').forEach(function (sel) {
        var slot = sel.getAttribute('data-slot');
        if (sel.value === 'const') {
          var inp = box2.querySelector('[data-const="' + slot + '"]');
          var v = inp ? inp.value.trim() : '';
          W.map[slot] = -1;
          if (v) W.consts[slot] = v; else delete W.consts[slot];
        } else {
          W.map[slot] = parseInt(sel.value, 10);
          delete W.consts[slot];
        }
      });
    }
    box2.querySelector('#wzHeader').addEventListener('change', function () {
      W.headerIdx = Math.max(0, (parseInt(this.value, 10) || 1) - 1);
      W.map = null;
      wizRender();
    });
    box2.querySelector('#wzBack').addEventListener('click', function () {
      wizReadMap(); wizSaveSheet();
      if (W.mapIdx > 0) { W.mapIdx--; wizLoadSheet(W.sel[W.mapIdx]); }
      else W.step = 'sheet';
      wizRender();
    });
    box2.querySelector('#wzNext2').addEventListener('click', function () {
      wizReadMap();
      function okSlot(s) { return W.map[s] >= 0 || (W.consts && W.consts[s]); }
      if (!(okSlot('rack') && okSlot('ru') && okSlot('model'))) { toast(t('elevFldRack') + ' / ' + t('elevFldRu') + ' / ' + t('elevFldModel'), true); return; }
      wizSaveSheet();
      if (W.sel && W.mapIdx < W.sel.length - 1) { W.mapIdx++; wizLoadSheet(W.sel[W.mapIdx]); wizRender(); return; }
      W.step = 'target';
      wizRender();
    });
    return;
  }
  if (W.step === 'target') {
    var targetRoom = W.targetRoomId ? C.roomById(d, W.targetRoomId) : null;
    // distinct values of the file's Room column — union over all selected sheets
    var fileRooms = [];
    var states = Object.keys(W.saved || {}).length ? W.saved : (function () { var o = {}; o[W.sheetName] = { headerIdx: W.headerIdx, map: W.map, consts: W.consts }; return o; })();
    Object.keys(states).forEach(function (name) {
      var sv = states[name];
      if (!sv || !sv.map) return;
      if (sv.consts && sv.consts.room) { if (fileRooms.indexOf(sv.consts.room) < 0) fileRooms.push(sv.consts.room); return; }
      if (sv.map.room >= 0) {
        sheetAoa(W.wb.Sheets[name]).slice(sv.headerIdx + 1).forEach(function (row) {
          var v = String(row[sv.map.room] == null ? '' : row[sv.map.room]).trim();
          if (v && fileRooms.indexOf(v) < 0) fileRooms.push(v);
        });
      }
    });
    W.fileRooms = fileRooms;
    var anyRoom = wizAnyRoom() || fileRooms.length > 0;
    var mismatch = !!(targetRoom && fileRooms.length && fileRooms.indexOf(targetRoom.name) < 0);
    var defMode = mismatch ? 'auto'
      : targetRoom ? 'fixed'
      : (anyRoom && fileRooms.length) ? 'auto' : 'new';
    var siteOpts = d.sites.map(function (s) { return '<option value="' + esc(s.id) + '"' + (W.presetSiteId === s.id ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('');
    var roomOpts = '';
    if (anyRoom && fileRooms.length) roomOpts += '<option value="__auto__"' + (defMode === 'auto' ? ' selected' : '') + '>' + esc(t('webWizRoomAuto')) + '（' + esc(fileRooms.join(', ')) + '）</option>';
    d.rooms.forEach(function (r) {
      var st = d.sites.filter(function (s) { return s.id === r.siteId; })[0];
      roomOpts += '<option value="' + esc(r.id) + '"' + (defMode === 'fixed' && targetRoom && r.id === targetRoom.id ? ' selected' : '') + '>' + esc((st ? st.name + ' · ' : '') + r.name) + '</option>';
    });
    roomOpts += '<option value="__new__"' + (defMode === 'new' ? ' selected' : '') + '>' + esc(t('webWizRoomNew')) + '</option>';
    var box3 = openModal(modalHead(t('webWizTitle'))
      + (mismatch ? '<p class="hint" style="color:#b3261e">' + esc(t('webWizRoomMismatch', { rooms: fileRooms.join(', '), name: targetRoom.name })) + '</p>' : '')
      + '<div class="frow"><label>' + esc(t('webWizRoomName')) + '</label><select class="inp" id="wzRoomSel">' + roomOpts + '</select></div>'
      + '<div class="frow" id="wzRoomNameRow" style="display:none"><label>' + esc(t('webWizRoomName')) + '</label><input type="text" id="wzRoomName" value="' + esc(W.sheetName) + '"></div>'
      + '<div class="frow" id="wzSiteRow"><label>' + esc(t('elevAddSiteTitle')) + '</label><select class="inp" id="wzSite">' + siteOpts + '</select></div>'
      + '<div class="frow"><label>' + esc(t('webWizTotalU')) + '</label><input type="number" id="wzTotalU" value="' + (targetRoom ? targetRoom.totalU : 48) + '" min="1"></div>'
      + '<div class="frow"><label>' + esc(t('webWizTeam')) + '</label><input type="text" id="wzTeam" value="" list="wzTeamList" autocomplete="off">' + teamDatalist('wzTeamList') + '</div>'
      + '<div class="frow"><label>' + esc(t('elevFldInstallDate')) + '</label><input type="date" id="wzDate" value="' + esc(W.installDate || C.today()) + '"></div>'
      + '<div class="mfoot"><button type="button" class="btn ghost" id="wzBack2">' + esc(t('back')) + '</button>'
      + '<button type="button" class="btn" id="wzRun">' + esc(t('webWizStart')) + '</button></div>');
    var roomSel = box3.querySelector('#wzRoomSel');
    function syncRoomRows() {
      var v = roomSel.value;
      box3.querySelector('#wzRoomNameRow').style.display = v === '__new__' ? '' : 'none';
      box3.querySelector('#wzSiteRow').style.display = (v === '__new__' || v === '__auto__') ? '' : 'none';
    }
    roomSel.addEventListener('change', syncRoomRows);
    syncRoomRows();
    box3.querySelector('#wzBack2').addEventListener('click', function () {
      if (W.sel && W.sel.length) { W.mapIdx = W.sel.length - 1; wizLoadSheet(W.sel[W.mapIdx]); }
      W.step = 'map'; wizRender();
    });
    box3.querySelector('#wzRun').addEventListener('click', function () {
      W.totalU = parseInt(box3.querySelector('#wzTotalU').value, 10) || 48;
      W.team = box3.querySelector('#wzTeam').value.trim();
      W.installDate = box3.querySelector('#wzDate').value || W.installDate || C.today();
      var v = roomSel.value;
      var siteSel = box3.querySelector('#wzSite');
      if (v === '__auto__') { W.roomMode = 'auto'; W.siteId = siteSel ? siteSel.value : null; W.roomName = ''; }
      else if (v === '__new__') { W.roomMode = 'new'; W.siteId = siteSel ? siteSel.value : null; W.roomName = box3.querySelector('#wzRoomName').value.trim() || W.sheetName; }
      else { W.roomMode = 'fixed'; W.fixedRoomId = v; W.siteId = null; W.roomName = ''; }
      wizRun();
    });
  }
}
function wizRun() {
  var d = data();
  var items = [];
  var names = (W.sel && W.sel.length) ? W.sel : [W.sheetName];
  names.forEach(function (name) {
    var sv = (W.saved || {})[name];
    if (!sv || !sv.map) return;
    items = items.concat(C.buildItems(sheetAoa(W.wb.Sheets[name]), sv.headerIdx + 1, sv.map, W.team, sv.consts || {}));
  });
  items = C.mergeItems(items);
  // resolve unknown U heights
  var unknown = {};
  items.forEach(function (it) {
    if (it.u == null) {
      var lu = C.libU(d, it.model);
      if (lu) it.u = lu; else unknown[it.model] = true;
    }
  });
  var models = Object.keys(unknown);
  if (models.length) {
    var rows = models.map(function (m) {
      return '<div class="frow"><label>' + esc(m) + '</label><input type="number" min="1" value="1" data-uu="' + esc(m) + '"></div>';
    }).join('');
    var box = openModal(modalHead(t('webWizTitle')) + '<p class="hint">' + esc(t('webWizUnknownU', { model: models[0] })) + '</p>' + rows
      + '<div class="mfoot"><button type="button" class="btn" id="wzUOk">' + esc(t('ok')) + '</button></div>');
    box.querySelector('#wzUOk').addEventListener('click', function () {
      box.querySelectorAll('[data-uu]').forEach(function (inp) {
        var u = Math.max(1, parseInt(inp.value, 10) || 1);
        C.libRemember(d, inp.getAttribute('data-uu'), u, 'import');
        items.forEach(function (it) { if (it.model === inp.getAttribute('data-uu') && it.u == null) it.u = u; });
      });
      wizDecide(items);
    });
    return;
  }
  wizDecide(items);
}
function wizRoomFor(item) {
  var d = data();
  if (W.roomMode === 'fixed') return C.roomById(d, W.fixedRoomId);
  if (W.roomMode === 'new') {
    var nm = W.roomName;
    var ex = d.rooms.filter(function (r) { return r.name === nm && (!W.siteId || r.siteId === W.siteId); })[0]
      || d.rooms.filter(function (r) { return r.name === nm; })[0];
    return ex || C.addRoom(d, nm, '', W.totalU, '', W.siteId);
  }
  // auto: split by the file's Room column (fallback: the locked target room)
  if (W.targetRoomId && !(wizAnyRoom() && item.roomVal)) return C.roomById(d, W.targetRoomId);
  var name = (wizAnyRoom() && item.roomVal) ? item.roomVal : W.roomName;
  var room = d.rooms.filter(function (r) { return r.name === name && (!W.siteId || r.siteId === W.siteId); })[0];
  if (!room) room = d.rooms.filter(function (r) { return r.name === name; })[0];
  if (!room) room = C.addRoom(d, name, '', W.totalU, '', W.siteId);
  return room;
}
function wizDecide(items) {
  var decisions = [];
  items.forEach(function (it) {
    it.rackName = C.normalizeRackName(it.rackName);
    var room = wizRoomFor(it);
    var rack = C.findRack(room, it.rackName);
    it._room = room;
    if (!rack) return;
    var exact = C.exactDup(rack, it.ru, it.model);
    if (exact) { decisions.push({ item: it, kind: 'dup', existing: exact, rack: rack, choice: 'overwrite' }); return; }
    var ov = C.overlap(rack, it.ru, it.u || 1, null);
    if (ov) decisions.push({ item: it, kind: 'occupied', existing: ov, rack: rack, choice: 'skip' });
  });
  if (!decisions.length) { wizApply(items, decisions); return; }
  var rows = decisions.map(function (dc, i) {
    return '<div class="frow"><label style="min-width:170px">' + esc(dc.rack.name) + ' RU' + dc.item.ru + ' ' + esc(dc.item.model) + '</label>'
      + '<span class="small">' + esc(dc.kind === 'dup' ? t('elevDupTitle') : t('elevPortConflict')) + ' ↔ ' + esc(dc.existing.model) + '</span>'
      + '<select class="inp" data-dec="' + i + '"><option value="overwrite"' + (dc.choice === 'overwrite' ? ' selected' : '') + '>' + esc(t('webWizOverwrite')) + '</option>'
      + '<option value="skip"' + (dc.choice === 'skip' ? ' selected' : '') + '>' + esc(t('webWizSkip')) + '</option></select></div>';
  }).join('');
  var box = openModal(modalHead(t('webWizDupTitle')) + rows
    + '<div class="frow"><label>' + esc(t('webWizApplyAll')) + '</label><select class="inp" id="wzAll"><option value="">—</option><option value="overwrite">' + esc(t('webWizOverwrite')) + '</option><option value="skip">' + esc(t('webWizSkip')) + '</option></select></div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="wzDecOk">' + esc(t('ok')) + '</button></div>', true);
  box.querySelector('#wzAll').addEventListener('change', function () {
    if (!this.value) return;
    box.querySelectorAll('[data-dec]').forEach(function (s) { s.value = this.value; }.bind(this));
  });
  box.querySelector('#wzDecOk').addEventListener('click', function () {
    box.querySelectorAll('[data-dec]').forEach(function (s) { decisions[parseInt(s.getAttribute('data-dec'), 10)].choice = s.value; });
    wizApply(items, decisions);
  });
}
function openCombinedConflictTable(room) {
  var d = data();
  var groups = C.conflictGroups(d).filter(function (g) { return g.some(function (e) { return e.rec.room.id === room.id; }); });
  if (!groups.length) { toast(t('elevConflictNone')); return; }
  var hl = {}, names = [];
  groups.forEach(function (g) { g.forEach(function (e) {
    if (e.rec.room.id !== room.id) return;
    hl[e.rec.dev.id] = true;
    if (names.indexOf(e.rec.rack.name) < 0) names.push(e.rec.rack.name);
  }); });
  names.sort(C.compareRackNames);
  openModifyTable(room.id, names, hl);
}
/* Post-add safety net: prompt ONLY for conflicts the add introduced (diff vs the
   pre-add snapshot), computed over the fully merged in-memory store — the month
   split / board month filter never limit the check. */
function promptNewConflicts(beforeSnap) {
  var d = data();
  if (!d || !beforeSnap) return false;
  var diffs = C.diffConflicts(beforeSnap, d);
  if (!diffs.length) return false;
  var total = diffs.reduce(function (a, x) { return a + x.total; }, 0);
  var lines = diffs.map(function (x, i) {
    return '<div class="frow"><label>' + esc(x.room.name) + '</label><span>' + esc(t('elevConflictCountLine', { n: x.total })) + '</span>'
      + '<button type="button" class="btn sm" data-jump="' + i + '">' + esc(t('webConflictJump')) + '</button></div>';
  }).join('');
  var box = openModal(modalHead(t('elevConflictTitle', { n: total }))
    + '<p class="hint">' + esc(t('webConflictIntro')) + '</p>' + lines
    + '<div class="mfoot"><button type="button" class="btn" data-close="1">' + esc(t('ok')) + '</button></div>');
  box.querySelectorAll('[data-jump]').forEach(function (b) {
    b.addEventListener('click', function () {
      var x = diffs[parseInt(b.getAttribute('data-jump'), 10)];
      closeModal();
      S.roomSel = {};
      renderRoom(x.room.id);
      openCombinedConflictTable(x.room);
    });
  });
  return true;
}
function mergeDuplicateRacks(room) {
  var byKey = {};
  room.racks = room.racks.filter(function (rk) {
    var k = C.rackKey(rk.name);
    if (byKey[k]) { byKey[k].devices = byKey[k].devices.concat(rk.devices); return false; }
    byKey[k] = rk; return true;
  });
}
function wizApply(items, decisions) {
  var d = data();
  var beforeSnap = C.snapshotConflicts(d);
  d.rooms.forEach(mergeDuplicateRacks);
  var installDate = (W && W.installDate) || C.today();
  var batch = ++d.batchSeq;
  var decByItem = new Map();
  decisions.forEach(function (dc) { decByItem.set(dc.item, dc); });
  var added = 0, replaced = 0, skipped = 0;
  var touchedRooms = {};
  items.forEach(function (it) {
    var room = it._room || wizRoomFor(it);
    touchedRooms[room.id] = room;
    it.rackName = C.normalizeRackName(it.rackName);
    var rack = C.findRack(room, it.rackName) || C.addRack(room, it.rackName);
    var dc = decByItem.get(it);
    if (dc && dc.choice === 'skip') { skipped++; return; }
    if (dc && dc.kind === 'dup' && dc.choice === 'overwrite') {
      var ex = dc.existing;
      var keepDone = ex.doneAt;
      Object.assign(ex, C.normalizeDevice({
        id: ex.id, model: it.model, ru: it.ru, u: it.u, installDate: installDate, doneAt: keepDone,
        team: it.team, port: it.port, batch: batch, eth0: it.eth0, eth1: it.eth1, bmc: it.bmc, psu1: it.psu1, psu2: it.psu2, psu3: it.psu3, psu4: it.psu4, psu5: it.psu5, psu6: it.psu6, extra: {}
      }));
      replaced++;
      return;
    }
    if (dc && dc.kind === 'occupied' && dc.choice === 'overwrite') {
      rack.devices = rack.devices.filter(function (x) { return x.id !== dc.existing.id; });
    }
    var ndv = C.addDevice(d, rack, it, batch);
    ndv.installDate = installDate;
    added++;
  });
  Object.keys(touchedRooms).forEach(function (rid) {
    var room = touchedRooms[rid];
    C.recordSetHints(room, items.filter(function (it) { return (it._room || {}).id === rid; }));
    C.detectRackSets(room);
    syncFloorPlanAfterImport(room);
  });
  // retain the source workbook + map for 提取端口 (desktop elevRememberSource/Map)
  d.srcFile = W.fileName;
  d.srcSheets = wizSheetsAoa();
  if (!d.maps) d.maps = {};
  Object.keys(W.saved || {}).forEach(function (name) {
    var sv = W.saved[name];
    if (!sv || !sv.map) return;
    var cleanMap = {};
    Object.keys(sv.map).forEach(function (k) { cleanMap[k] = sv.map[k] == null ? -1 : sv.map[k]; });
    d.maps[name] = cleanMap;
    if (sv.fp) d.maps['fp:' + sv.fp] = cleanMap;
  });
  saveStore();
  closeModal();
  toast(t('webDone2', { added: added, replaced: replaced, skipped: skipped }));
  W = null;
  rerender();
  promptNewConflicts(beforeSnap);
}
/* ---- device-sheet re-import (mirrors desktop elevDevImportUpdate) ---- */
function devSheetImport(dm) {
  var d = data();
  var m = dm.map, aoa = dm.aoa;
  var res = { updated: 0, added: 0, skipped: 0 };
  function cell(row, idx) { return idx >= 0 ? String(row[idx] == null ? '' : row[idx]).trim() : ''; }
  function findOrCreateRoom(name) {
    var room = d.rooms.filter(function (r) { return r.name === name; })[0];
    if (!room) room = C.addRoom(d, name, '', 48, '');
    return room;
  }
  backupNow('devsheet-import');
  var beforeSnap = C.snapshotConflicts(d);
  for (var ri = 1; ri < aoa.length; ri++) {
    var row = aoa[ri];
    var roomName = cell(row, m.room), rackName = cell(row, m.rack), model = cell(row, m.model);
    var ru = parseInt(cell(row, m.ru), 10), u = Math.max(1, parseInt(cell(row, m.u), 10) || 1);
    var id = cell(row, m.id);
    if (!roomName || !rackName || !model || !(ru >= 1)) { if (roomName || rackName || model) res.skipped++; continue; }
    var fields = {
      eth0: cell(row, m.eth0), eth1: cell(row, m.eth1), bmc: cell(row, m.bmc),
      psu1: cell(row, m.psu1), psu2: cell(row, m.psu2),
      installDate: cell(row, m.installDate), doneAt: cell(row, m.doneAt)
    };
    var existing = id ? C.findDevice(d, id) : null;
    var room = findOrCreateRoom(roomName);
    var rack = C.findRack(room, rackName) || C.addRack(room, rackName);
    if (existing) {
      var clash = C.overlap(rack, ru, u, existing.dev.id);
      if (clash) { res.skipped++; continue; }
      if (existing.rack !== rack) {
        existing.rack.devices = existing.rack.devices.filter(function (x) { return x.id !== existing.dev.id; });
        rack.devices.push(existing.dev);
      }
      Object.assign(existing.dev, { ru: ru, u: u, model: model, eth0: fields.eth0, eth1: fields.eth1, bmc: fields.bmc, psu1: fields.psu1, psu2: fields.psu2 });
      if (fields.installDate) existing.dev.installDate = fields.installDate;
      existing.dev.doneAt = fields.doneAt || '';
      res.updated++;
    } else {
      if (C.overlap(rack, ru, u, null)) { res.skipped++; continue; }
      var nd = C.addDevice(d, rack, { model: model, ru: ru, u: u, eth0: fields.eth0, eth1: fields.eth1, bmc: fields.bmc, psu1: fields.psu1, psu2: fields.psu2 }, 0);
      if (id) nd.id = id;
      if (fields.installDate) nd.installDate = fields.installDate;
      nd.doneAt = fields.doneAt || '';
      res.added++;
    }
  }
  saveStore();
  toast(t('webDevDone', res));
  rerender();
  promptNewConflicts(beforeSnap);
}
/* ---- 提取端口 (retained source sheets + saved maps) ---- */
function detectHeaderIdx(aoa) {
  for (var h = 0; h < Math.min(6, aoa.length); h++) {
    var gm = C.guessMap((aoa[h] || []).map(function (v) { return String(v == null ? '' : v); }), h > 0 ? aoa[h - 1] : null);
    if (gm.rack >= 0 && gm.ru >= 0 && gm.model >= 0) return h;
  }
  return 0;
}
function openExtractModal() {
  var d = data();
  var names = Object.keys(d.srcSheets || {});
  if (!names.length) {
    openModal(modalHead(t('webExtractTitle')) + '<p class="hint">' + esc(t('webExtractNoSrc')) + '</p>'
      + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('ok')) + '</button></div>');
    return;
  }
  var lastItems = [];
  var box = openModal(modalHead(t('webExtractTitle'))
    + '<div class="frow"><label>' + esc(t('webExtractPickSheet')) + '</label><select class="inp" id="exSheet">'
    + names.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join('') + '</select>'
    + '<button type="button" class="btn" id="exRun">' + esc(t('webExtractRun')) + '</button></div>'
    + '<div id="exResult"></div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="exExport">' + esc(t('webExtractExport')) + '</button></div>', true);
  box.querySelector('#exRun').addEventListener('click', function () {
    var sheet = box.querySelector('#exSheet').value;
    var aoa = d.srcSheets[sheet];
    var h = detectHeaderIdx(aoa);
    var fpSaved = d.maps && d.maps['fp:' + C.mapFingerprint((aoa[h] || []).map(function (v) { return String(v == null ? '' : v); }), h > 0 ? aoa[h - 1] : null)];
    var map = fpSaved ? C.fullEpMap(fpSaved) : ((d.maps && d.maps[sheet]) ? C.fullEpMap(d.maps[sheet]) : C.guessMap((aoa[h] || []).map(function (v) { return String(v == null ? '' : v); }), h > 0 ? aoa[h - 1] : null));
    var full = C.emptyEpMap({ rack: -1, ru: -1, model: -1, height: -1, room: -1, set: -1 });
    Object.keys(full).forEach(function (k) { if (map[k] == null) map[k] = full[k]; });
    lastItems = C.buildItems(aoa, h + 1, map, '');
    var rows = lastItems.map(function (it) {
      return '<tr><td>' + esc(it.rackName) + '</td><td>' + it.ru + '</td><td>' + esc(it.model) + '</td><td>' + esc(it.eth0) + '</td><td>' + esc(it.eth1) + '</td><td>' + esc(it.bmc) + '</td><td>' + esc(it.psu1) + '</td><td>' + esc(it.psu2) + '</td></tr>';
    }).join('');
    box.querySelector('#exResult').innerHTML = '<p class="hint">' + esc(t('pqCount', { n: lastItems.length })) + '</p>'
      + '<div class="tbl-wrap" style="max-height:46vh;overflow:auto"><table class="tbl"><thead><tr><th>' + esc(t('elevFldRack')) + '</th><th>' + esc(t('elevFldRu')) + '</th><th>' + esc(t('elevFldModel')) + '</th><th>Eth0</th><th>Eth1</th><th>BMC</th><th>PSU1</th><th>PSU2</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  });
  box.querySelector('#exExport').addEventListener('click', function () {
    if (!lastItems.length) { toast(t('pqEmpty'), true); return; }
    var aoa = [['Rack', 'RU', 'Model', 'Eth0', 'Eth1', 'BMC', 'PSU1', 'PSU2']];
    lastItems.forEach(function (it) { aoa.push([it.rackName, it.ru, it.model, it.eth0, it.eth1, it.bmc, it.psu1, it.psu2]); });
    ensureXLSX().then(function () {
      var wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), t('webPortsSheet'));
      XLSX.writeFile(wb, C.datedName('ports.xlsx'));
      toast(t('elevExcelSaved'));
    }).catch(libFail);
  });
}

/* ==================== port query （端口查询） + print preview ==================== */
function pqRecordsRaw() {
  var d = data();
  var rooms = S.pq.roomId ? [C.roomById(d, S.pq.roomId)].filter(Boolean)
    : d.rooms.filter(function (r) { return r.siteId === S.pq.siteId; });
  var rows = [];
  rooms.forEach(function (room) {
    room.racks.forEach(function (rk) {
      rk.devices.slice().sort(function (a, b) { return b.ru - a.ru; }).forEach(function (dev) { rows.push({ room: room, rack: rk, dev: dev }); });
    });
  });
  var q = (S.pq.q || '').trim().toLowerCase();
  if (q) {
    rows = rows.filter(function (r) {
      var dv = r.dev;
      return [r.room.name, r.rack.name, dv.model, dv.eth0, dv.eth1, dv.bmc].concat(C.devPsuFields(dv).map(function (f) { return dv[f]; }))
        .some(function (v) { return String(v || '').toLowerCase().indexOf(q) >= 0; });
    });
  }
  return rows;
}
function pqRecords() {
  var rows = pqRecordsRaw();
  if (S.pq.filter) rows = C.pqFilterRecords(rows, S.pq.filter);
  return rows;
}
function pqHeadHtml(tr, autoNum) {
  function epHead() { return '<th>' + esc(tr('pqColRackLoc')) + '</th><th>RU</th><th>' + esc(tr('pqColPort')) + '</th>'; }
  var h1 = '<tr class="pq-grouprow"><th rowspan="2">' + esc(tr('pqColRoom')) + '</th><th rowspan="2">' + esc(tr('pqColRackLoc')) + '</th><th rowspan="2">RU</th><th rowspan="2">' + esc(tr('pqColDevice')) + '</th>'
    + '<th colspan="3">Eth0</th><th colspan="3">Eth1</th><th colspan="3">BMC</th><th colspan="2">' + esc(tr('pqPowerName')) + '</th>' + (autoNum ? '<th rowspan="2">xyz</th>' : '') + '</tr>';
  var h2 = '<tr>' + epHead() + epHead() + epHead() + '<th>' + esc(tr('pqColRpduLoc')) + '</th><th>' + esc(tr('pqColRpduPort')) + '</th></tr>';
  return '<thead>' + h1 + h2 + '</thead>';
}
function pqRowHtml(r, cmap, interactive, xyz) {
  var dev = r.dev;
  var cm = cmap[dev.id] || {};
  function epCells(sv, field) {
    var e = C.parseEndpointFull(sv);
    var cls = cm[field] ? ' class="pq-conflict-cell"' : '';
    var portTd;
    if (interactive && (field === 'eth0' || field === 'bmc')) {
      portTd = '<td class="pq-editable-cell' + (cm[field] ? ' pq-conflict-cell' : '') + '" data-pqedit="' + field + '" data-devid="' + esc(dev.id) + '">' + esc(e.port) + '</td>';
    } else {
      portTd = '<td' + cls + '>' + esc(e.port) + '</td>';
    }
    return '<td' + cls + '>' + esc(e.rack) + '</td><td' + cls + '>' + esc(e.ru) + '</td>' + portTd;
  }
  var cells = '<td>' + esc(r.room.name) + '</td><td>' + esc(r.rack.name) + '</td><td>' + esc(String(dev.ru || '')) + '</td><td>' + esc(dev.model || '') + '</td>';
  cells += epCells(dev.eth0, 'eth0') + epCells(dev.eth1, 'eth1') + epCells(dev.bmc, 'bmc');
  var locLines = [], portLines = [];
  C.devPsuFields(dev).forEach(function (f) {
    var lp = C.psuLocPort(dev[f]);
    if (!lp) return;
    locLines.push(C.psuFieldName(f) + ': ' + lp.loc);
    portLines.push(lp.port);
  });
  var pConf = C.devPsuFields(dev).some(function (f) { return !!cm[f]; });
  var pCls = 'pq-multi' + (pConf ? ' pq-conflict-cell' : '') + (interactive ? ' pq-editable-cell' : '');
  var pAttr = interactive ? ' data-pqedit="psu" data-devid="' + esc(dev.id) + '"' : '';
  cells += '<td class="' + pCls + '"' + pAttr + '>' + esc(locLines.join('\n')) + '</td><td class="' + pCls + '"' + pAttr + '>' + esc(portLines.join('\n')) + '</td>';
  if (xyz != null) cells += '<td class="pq-multi pq-xyz">' + esc(xyz) + '</td>';
  return '<tr>' + cells + '</tr>';
}
function pqTableHtml(rows, cmap, interactive, tr, opts) {
  opts = opts || {};
  var labels = opts.autoNum ? C.xyzLabels(rows.map(function (r, i) { return { dev: r.dev, _i: (opts.numBase || 0) + i }; }).map(function (x, i) {
    // xyzLabels numbers by position; rebuild with numBase offset by slicing a padded list
    return x;
  })) : null;
  if (opts.autoNum && opts.numBase) {
    var padded = [];
    for (var pi = 0; pi < opts.numBase; pi++) padded.push({ dev: {} });
    rows.forEach(function (r) { padded.push({ dev: r.dev }); });
    labels = C.xyzLabels(padded).slice(opts.numBase);
  }
  var body = rows.map(function (r, i) {
    try { return pqRowHtml(r, cmap || {}, interactive, opts.autoNum ? labels[i] : null); } catch (e) {
      return '<tr><td>' + esc(r.room.name) + '</td><td>' + esc(r.rack.name) + '</td><td></td><td>' + esc(r.dev.model || '') + '</td>' + '<td></td>'.repeat(11) + '</tr>';
    }
  }).join('');
  return '<table class="pq-table' + (opts.print ? ' pq-print' : '') + '">' + pqHeadHtml(tr || t, opts.autoNum) + '<tbody>' + body + '</tbody></table>';
}
function renderPortQuery() {
  var d = data();
  if (!d) { renderBoard(); return; }
  S.screen = { name: 'pq' };
  syncRail();
  var pq = S.pq;
  var crumbs = '<div class="crumbs"><span data-nav="project" style="cursor:pointer">' + esc(proj().name) + '</span> › <b>' + esc(t('pqTitle')) + '</b></div>';
  var html = crumbs;
  if (pq.stage === 'site') {
    html += '<div class="toolbar taskbar"><h3 style="margin:0">' + esc(t('pqPickSite')) + '</h3></div><div class="pq-pick-grid">'
      + d.sites.map(function (site) {
        var n = d.rooms.filter(function (r) { return r.siteId === site.id; }).length;
        return '<div class="card" data-pqsite="' + esc(site.id) + '"><div class="ttl">' + esc(site.name) + '</div><div class="meta">' + esc(t('elevSiteRoomCount', { n: n })) + '</div>'
          + '<div class="toolbar" style="margin-bottom:0"><button type="button" class="btn sm" data-pqsitego="' + esc(site.id) + '">' + esc(t('webEnterRoom')) + '</button></div></div>';
      }).join('') + '</div>';
  } else if (pq.stage === 'room') {
    var site = C.siteById(d, pq.siteId);
    html += '<div class="toolbar"><h3 style="margin:0">' + esc(t('pqPickRoom')) + (site ? ' · ' + esc(site.name) : '') + '</h3></div>'
      + '<div class="pq-pick-grid">'
      + '<div class="card" data-pqroom="__all__"><div class="ttl">' + esc(t('settleFilterAll')) + '</div><div class="meta">' + esc(t('pqCount', { n: d.rooms.filter(function (r) { return r.siteId === pq.siteId; }).reduce(function (a, r) { return a + r.racks.reduce(function (x, rk) { return x + rk.devices.length; }, 0); }, 0) })) + '</div>'
      + '<div class="toolbar" style="margin-bottom:0"><button type="button" class="btn sm" data-pqroomgo="__all__">' + esc(t('webEnterRoom')) + '</button></div></div>'
      + d.rooms.filter(function (r) { return r.siteId === pq.siteId; }).map(function (room) {
        var st = C.roomStats(room);
        return '<div class="card" data-pqroom="' + esc(room.id) + '"><div class="ttl">' + esc(room.name) + '</div><div class="meta">' + esc(t('elevStatDevices')) + ': ' + st.devices + '</div>'
          + '<div class="toolbar" style="margin-bottom:0"><button type="button" class="btn sm" data-pqroomgo="' + esc(room.id) + '">' + esc(t('webEnterRoom')) + '</button></div></div>';
      }).join('') + '</div>';
  } else {
    var rows = pqRecords();
    var cmap = C.conflictMap(d);
    var f = pq.filter || { mode: 'all', value: '', range: '' };
    var rawRows = pqRecordsRaw();
    var rackVals = [], rackSeen = {};
    rawRows.forEach(function (r) { var k = C.rackKey(r.rack.name); if (!rackSeen[k]) { rackSeen[k] = 1; rackVals.push(C.normalizeRackName(r.rack.name)); } });
    rackVals.sort(C.compareRackNames);
    var devVals = [];
    var roomScope = {};
    rawRows.forEach(function (r) { roomScope[r.room.id] = r.room; });
    Object.keys(roomScope).forEach(function (rid) { C.deviceOptions(roomScope[rid]).forEach(function (o) { if (devVals.indexOf(o.label) < 0) devVals.push(o.label); }); });
    var valOpts = (f.mode === 'device' ? devVals : rackVals).map(function (v) { return '<option value="' + esc(v) + '"' + (f.value === v ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
    html += '<div class="toolbar taskbar">'
      + '<input type="text" id="pqSearch" placeholder="' + esc(t('webSearchPortsPh')) + '" value="' + esc(pq.q || '') + '" style="flex:1;min-width:140px">'
      + '<label class="small"><input type="checkbox" id="pqAutoNum"' + (pq.autoNum ? ' checked' : '') + '> ' + esc(t('webAutoNum')) + '</label>'
      + '<span class="small">' + esc(t('pqCount', { n: rows.length })) + '</span>'
      + '<button type="button" class="btn" id="pqPrintBtn">' + esc(t('pqPrintPreviewBtn')) + '</button>'
      + '<button type="button" class="btn" id="pqLabelBtn">' + esc(t('webExportLabelDoc')) + '</button></div>'
      + '<div class="toolbar taskbar2">'
      + '<select class="inp" id="pqFRoom"><option value="">' + esc(t('settleFilterAll')) + '</option>'
      + d.rooms.filter(function (r) { return r.siteId === pq.siteId; }).map(function (r) { return '<option value="' + esc(r.id) + '"' + (pq.roomId === r.id ? ' selected' : '') + '>' + esc(r.name) + '</option>'; }).join('') + '</select>'
      + '<select class="inp" id="pqFMode"><option value="rack"' + (f.mode !== 'device' ? ' selected' : '') + '>' + esc(t('webFilterRackPos')) + '</option><option value="device"' + (f.mode === 'device' ? ' selected' : '') + '>' + esc(t('webFilterDeviceName')) + '</option></select>'
      + '<select class="inp" id="pqFValue"><option value="">' + esc(t('settleFilterAll')) + '</option>' + valOpts + '</select>'
      + '<input type="text" id="pqFRange" placeholder="A1-A4" value="' + esc(f.range || '') + '" style="width:110px"' + (f.mode === 'device' ? ' disabled' : '') + '>'
      + '<button type="button" class="btn sm" id="pqFApply">' + esc(t('webApply')) + '</button>'
      + '<button type="button" class="btn ghost sm" id="pqFCancel">' + esc(t('cancel')) + '</button></div>'
      + '<h3 class="pq-title">' + esc(t('pqTitle')) + '</h3>'
      + '<div class="tbl-wrap" id="pqTableWrap">' + (rows.length ? pqTableHtml(rows, cmap, true, t, { autoNum: !!pq.autoNum }) : '<p class="hint" style="padding:10px">' + esc(t('pqEmpty')) + '</p>') + '</div>';
  }
  $('screen').innerHTML = html;
  $('screen').querySelector('[data-nav="project"]').addEventListener('click', renderProject);
  if (pq.stage === 'site') {
    $('screen').querySelectorAll('[data-pqsite]').forEach(function (card) {
      card.addEventListener('click', function (e) { if (!e.target.closest('button')) { pq.siteId = card.getAttribute('data-pqsite'); pq.stage = 'room'; renderPortQuery(); } });
      card.addEventListener('dblclick', function () { pq.siteId = card.getAttribute('data-pqsite'); pq.stage = 'room'; renderPortQuery(); });
    });
    $('screen').querySelectorAll('[data-pqsitego]').forEach(function (b) {
      b.addEventListener('click', function () { pq.siteId = b.getAttribute('data-pqsitego'); pq.stage = 'room'; renderPortQuery(); });
    });
  } else if (pq.stage === 'room') {
    function goRoom(v) { pq.roomId = v === '__all__' ? null : v; pq.stage = 'table'; renderPortQuery(); }
    $('screen').querySelectorAll('[data-pqroom]').forEach(function (card) {
      card.addEventListener('click', function (e) { if (!e.target.closest('button')) goRoom(card.getAttribute('data-pqroom')); });
      card.addEventListener('dblclick', function () { goRoom(card.getAttribute('data-pqroom')); });
    });
    $('screen').querySelectorAll('[data-pqroomgo]').forEach(function (b) {
      b.addEventListener('click', function () { goRoom(b.getAttribute('data-pqroomgo')); });
    });
  } else {
    var search = $('pqSearch');
    search.addEventListener('input', function () {
      pq.q = this.value;
      var rows2 = pqRecords();
      var wrap = $('pqTableWrap');
      wrap.innerHTML = rows2.length ? pqTableHtml(rows2, C.conflictMap(data()), true, t, { autoNum: !!pq.autoNum }) : '<p class="hint" style="padding:10px">' + esc(t('pqEmpty')) + '</p>';
      bindPqCells(wrap);
    });
    $('pqAutoNum').addEventListener('change', function () { pq.autoNum = this.checked; renderPortQuery(); });
    $('pqFRoom').addEventListener('change', function () { pq.roomId = this.value || null; renderPortQuery(); });
    $('pqFMode').addEventListener('change', function () {
      pq.filter = { mode: this.value, value: '', range: '' };
      renderPortQuery();
    });
    $('pqFApply').addEventListener('click', function () {
      pq.filter = { mode: $('pqFMode').value, value: $('pqFValue').value, range: $('pqFRange').value.trim() };
      if (!pq.filter.value && !pq.filter.range) pq.filter = null;
      renderPortQuery();
    });
    $('pqFCancel').addEventListener('click', function () { pq.filter = null; renderPortQuery(); });
    search.focus();
    search.setSelectionRange(search.value.length, search.value.length);
    bindPqCells($('pqTableWrap'));
    $('pqPrintBtn').addEventListener('click', function () { openPqPreview(pqRecords()); });
    $('pqLabelBtn').addEventListener('click', exportLabelDoc);
  }
}
function bindPqCells(scope) {
  scope.querySelectorAll('[data-pqedit]').forEach(function (td) {
    td.addEventListener('click', function (e) {
      e.stopPropagation();
      openPqPop(td, td.getAttribute('data-devid'), td.getAttribute('data-pqedit'));
    });
  });
}
function closePqPop() { var p = $('pqPop'); if (p) p.remove(); document.removeEventListener('click', pqPopOutside); }
function pqPopOutside(e) { var p = $('pqPop'); if (p && !p.contains(e.target)) closePqPop(); }
function openPqPop(anchor, devId, field) {
  closePqPop();
  var d = data();
  var found = C.findDevice(d, devId);
  if (!found) return;
  var dev = found.dev;
  var pop = document.createElement('div');
  pop.className = 'pop-pop';
  pop.id = 'pqPop';
  var rect = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 350)) + 'px';
  pop.style.top = Math.min(rect.bottom + 6, window.innerHeight - 320) + 'px';
  if (field === 'psu') {
    var feeds = C.devPsuFields(dev).map(function (f) {
      var p = C.psuParse(dev[f] || '');
      return { field: f, rack: p.feedRack, rpdu: p.rpdu ? 'RPDU' + p.rpdu : '', port: p.port ? 'P' + p.port : '' };
    });
    function feedsHtml() {
      return feeds.map(function (fd, i) {
        return '<div class="feedrow" data-pfeed="' + i + '"><span class="fname">' + esc(C.psuFieldName(fd.field)) + ':</span>'
          + '<input type="text" data-f="rack" value="' + esc(fd.rack) + '" placeholder="' + esc(t('webFeedRackPh')) + '">'
          + '<span>·</span><input type="text" data-f="rpdu" value="' + esc(fd.rpdu) + '" placeholder="RPDU">'
          + '<input type="text" data-f="port" value="' + esc(fd.port) + '" placeholder="' + esc(t('webPortPh')) + '" style="max-width:70px">'
          + '<button type="button" class="btn danger sm" data-pdel="' + i + '">✕</button></div>';
      }).join('');
    }
    pop.innerHTML = '<h3>' + esc(t('webEditPorts')) + ' · ' + esc(found.rack.name) + ' RU' + dev.ru + '</h3><div id="pqFeeds">' + feedsHtml() + '</div>'
      + '<button type="button" class="btn ghost sm" id="pqAddFeed">' + esc(t('pqAddPsuBtn')) + '</button>'
      + '<div class="mfoot" style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px"><button type="button" class="btn ghost sm" id="pqCancel">' + esc(t('cancel')) + '</button>'
      + '<button type="button" class="btn sm" id="pqSave">' + esc(t('save')) + '</button></div>';
    document.body.appendChild(pop);
    function readFeeds() {
      pop.querySelectorAll('[data-pfeed]').forEach(function (row) {
        var i = parseInt(row.getAttribute('data-pfeed'), 10);
        if (!feeds[i]) return;
        feeds[i].rack = row.querySelector('[data-f="rack"]').value;
        feeds[i].rpdu = row.querySelector('[data-f="rpdu"]').value;
        feeds[i].port = row.querySelector('[data-f="port"]').value;
      });
    }
    function bindDel() {
      pop.querySelectorAll('[data-pdel]').forEach(function (b) {
        b.addEventListener('click', function () { readFeeds(); feeds.splice(parseInt(b.getAttribute('data-pdel'), 10), 1); pop.querySelector('#pqFeeds').innerHTML = feedsHtml(); bindDel(); });
      });
    }
    bindDel();
    pop.querySelector('#pqAddFeed').addEventListener('click', function () {
      readFeeds();
      feeds.push({ field: 'psu' + (feeds.length + 1), rack: '', rpdu: '', port: '' });
      pop.querySelector('#pqFeeds').innerHTML = feedsHtml();
      bindDel();
    });
    pop.querySelector('#pqCancel').addEventListener('click', closePqPop);
    pop.querySelector('#pqSave').addEventListener('click', function () {
      readFeeds();
      var nf = {}, present = {};
      feeds.forEach(function (fd) { nf[fd.field] = composeFeed(fd.rack, fd.rpdu, fd.port); present[fd.field] = true; });
      C.devPsuFields(dev).forEach(function (f) { if (!present[f] && /^psu[3-9]/.test(f)) nf[f] = null; });
      applyPortEdits(devId, nf, function () { closePqPop(); renderPortQuery(); });
    });
  } else {
    var e = C.parseEndpointFull(dev[field] || '');
    var label = field === 'eth0' ? 'Eth0' : 'BMC';
    pop.innerHTML = '<h3>' + esc(label) + '：[ <input type="text" id="pqPortInp" value="' + esc(e.port) + '" style="width:90px;padding:4px 7px;border:1px solid var(--border-strong);border-radius:6px"> ]</h3>'
      + '<div class="small">' + esc(found.rack.name) + ' RU' + dev.ru + ' · ' + esc(dev.model) + (e.rack ? ' · ' + esc(e.rack) + (e.ru ? ' RU' + esc(e.ru) : '') : '') + '</div>'
      + '<div class="mfoot" style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px"><button type="button" class="btn ghost sm" id="pqCancel">' + esc(t('cancel')) + '</button>'
      + '<button type="button" class="btn sm" id="pqSave">' + esc(t('save')) + '</button></div>';
    document.body.appendChild(pop);
    var inp = pop.querySelector('#pqPortInp');
    inp.focus(); inp.select();
    pop.querySelector('#pqCancel').addEventListener('click', closePqPop);
    pop.querySelector('#pqSave').addEventListener('click', function () {
      var pv = inp.value.trim();
      var parts = [];
      if (e.rack) parts.push(e.rack);
      if (e.ru) parts.push('RU' + e.ru);
      if (pv) parts.push(/^\d+$/.test(pv) ? 'P' + pv : pv);
      var nf = {};
      nf[field] = parts.join(' · ');
      applyPortEdits(devId, nf, function () { closePqPop(); renderPortQuery(); });
    });
    inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') pop.querySelector('#pqSave').click(); });
  }
  setTimeout(function () { document.addEventListener('click', pqPopOutside); }, 0);
}
/* ---- PQ print preview (gray/white scheme, own language, rows-per-page) ---- */
var PQ_PAPERS = [
  { id: 'A4P', css: 'A4 portrait', w: '210mm', dim: [210, 297], label: 'A4 · Portrait' },
  { id: 'A4L', css: 'A4 landscape', w: '297mm', dim: [297, 210], label: 'A4 · Landscape' },
  { id: 'LetterP', css: 'Letter portrait', w: '216mm', dim: [216, 279], label: 'Letter · Portrait' }
];
/* 导出标签文档：当前查询结果 → aoc / bmc / power cord label 三张表（用户的标签格式） */
function exportLabelDoc() {
  var rows = pqRecords();
  if (!rows.length) { toast(t('pqEmpty'), true); return; }
  var ex = C.buildLabelExports(rows);
  ensureXLSX().then(function () {
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ex.aoc), 'aoc');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ex.bmc), 'bmc');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ex.power), 'power cord label');
    XLSX.writeFile(wb, C.datedName('labels.xlsx'));
    toast(t('elevExcelSaved'));
  }).catch(libFail);
}
function openPqPreview(rows) {
  if (!rows.length) { toast(t('pqEmpty'), true); return; }
  var pv = { rows: rows, rpp: 40, paper: PQ_PAPERS[0], autoNum: !!(S.pq && S.pq.autoNum) };
  var overlay = document.createElement('div');
  overlay.className = 'floatwin';
  overlay.style.zIndex = 96;
  document.body.appendChild(overlay);
  var PXMM = 96 / 25.4;
  function layout() {
    var dim = pv.paper.dim;
    var contentW = Math.floor((dim[0] - 20) * PXMM);
    var contentH = Math.floor((dim[1] - 20) * PXMM);
    var meas = document.createElement('div');
    meas.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden;width:' + contentW + 'px';
    document.body.appendChild(meas);
    function measure(fs) {
      var pad = fs >= 11 ? 5 : Math.max(1, Math.round(5 * fs / 13));
      var hpad = fs >= 11 ? 8 : Math.max(2, Math.round(8 * fs / 13));
      meas.innerHTML = pqTableHtml(pv.rows, {}, false, pqT, { autoNum: pv.autoNum, print: true });
      var table = meas.querySelector('table');
      if (table) { table.style.width = 'auto'; table.style.fontSize = fs + 'px'; }
      meas.querySelectorAll('td,th').forEach(function (c) { c.style.padding = pad + 'px ' + hpad + 'px'; });
      var headH = table && table.tHead ? table.tHead.offsetHeight : 0;
      var tableW = table ? table.offsetWidth : 0;
      var hs = [], body = table && table.tBodies[0];
      if (body) for (var i = 0; i < body.rows.length; i++) hs.push(body.rows[i].offsetHeight);
      return { pad: pad, hpad: hpad, headH: headH, hs: hs, tableW: tableW };
    }
    var L = C.pqSolveFit(measure, pv.rows.length, pv.rpp, contentW, contentH, 28);
    document.body.removeChild(meas);
    L.contentW = contentW; L.contentH = contentH;
    return L;
  }
  function render() {
    var L = layout();
    var roomName = S.pq.roomId ? (C.roomById(data(), S.pq.roomId) || {}).name || '' : '';
    var pagesHtml = L.pages.map(function (pg, pi) {
      var sub = pg.map(function (ri) { return pv.rows[ri]; });
      var numBase = pg.length ? pg[0] : 0;
      var pad = C.pqPagePad(L.pages, L.usedList, pi, L.contentH, L.m.pad);
      return '<div class="pv-page" style="width:' + pv.paper.w + '"><div class="pv-title">' + esc(pqT('pqTitle')) + (roomName ? ' · ' + esc(roomName) : '') + '</div>'
        + '<style>.pv-page .pq-table{font-size:' + L.fs + 'px}.pv-page .pq-table td,.pv-page .pq-table th{padding:' + pad + 'px ' + L.m.hpad + 'px}</style>'
        + pqTableHtml(sub, {}, false, pqT, { autoNum: pv.autoNum, numBase: numBase, print: true })
        + '<div class="pv-foot">' + (pi + 1) + ' / ' + L.pages.length + '</div></div>';
    }).join('');
    overlay.innerHTML = '<div class="fw-head"><button type="button" class="btn ghost sm" id="pvBack">' + esc(pqT('printBack')) + '</button>'
      + '<span class="fw-title">' + esc(pqT('pqTitle')) + '</span>'
      + '<label class="small">' + esc(t('webPrintLang')) + ' <select class="inp" id="pvLang">'
      + LANGS.map(function (lg) { return '<option value="' + lg + '"' + (pqLang === lg ? ' selected' : '') + '>' + esc({ zh: '中文', en: 'English', ar: 'العربية', ko: '한국어', ja: '日本語', es: 'Español' }[lg]) + '</option>'; }).join('') + '</select></label>'
      + '<label class="small">' + esc(pqT('pqRowsPerPageLabel')) + ' <select class="inp" id="pvRpp">'
      + [20, 40, 50, 60, 70].map(function (n) { return '<option value="' + n + '"' + (pv.rpp === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>'
      + '<label class="small">' + esc(t('webPaper')) + ' <select class="inp" id="pvPaper">'
      + PQ_PAPERS.map(function (pp) { return '<option value="' + pp.id + '"' + (pv.paper.id === pp.id ? ' selected' : '') + '>' + pp.label + '</option>'; }).join('') + '</select></label>'
      + '<label class="small"><input type="checkbox" id="pvAutoNum"' + (pv.autoNum ? ' checked' : '') + '> ' + esc(t('webAutoNum')) + '</label>'
      + '<button type="button" class="btn sm" id="pvPrint">' + esc(pqT('printBtn')) + '</button></div>'
      + '<div class="fw-body" style="display:block;background:#e9ebee">' + pagesHtml + '</div>';
    overlay.querySelector('#pvBack').addEventListener('click', function () { overlay.remove(); });
    overlay.querySelector('#pvLang').addEventListener('change', function () {
      pqLang = this.value;
      try { localStorage.setItem('labelTool.web.pqLang', pqLang); } catch (e) { /* ignore */ }
      render();
    });
    overlay.querySelector('#pvRpp').addEventListener('change', function () { pv.rpp = parseInt(this.value, 10); render(); });
    overlay.querySelector('#pvPaper').addEventListener('change', function () {
      pv.paper = PQ_PAPERS.filter(function (pp) { return pp.id === this.value; })[0] || PQ_PAPERS[0];
      render();
    });
    overlay.querySelector('#pvAutoNum').addEventListener('change', function () { pv.autoNum = this.checked; render(); });
    overlay.querySelector('#pvPrint').addEventListener('click', function () {
      setPageStyle(pv.paper);
      $('printArea').innerHTML = pagesHtml;
      window.print();
    });
  }
  render();
}

/* ==================== quantity summary （總結） ==================== */
function filterRange(f) {
  if (!f || f.preset === 'all') return null;
  function fmt(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  if (f.preset === 'custom') {
    if (!f.from && !f.to) return null;
    return { from: f.from || '0000-01-01', to: f.to || '9999-12-31' };
  }
  var now = new Date();
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  if (f.preset === 'week' || f.preset === 'lastWeek') {
    var dow = (now.getDay() + 6) % 7;
    var mon = addDays(now, -dow - (f.preset === 'lastWeek' ? 7 : 0));
    return { from: fmt(mon), to: fmt(addDays(mon, 6)) };
  }
  if (f.preset === 'month' || f.preset === 'lastMonth') {
    var m = now.getMonth() - (f.preset === 'lastMonth' ? 1 : 0);
    return { from: fmt(new Date(now.getFullYear(), m, 1)), to: fmt(new Date(now.getFullYear(), m + 1, 0)) };
  }
  return null;
}
function renderSummary() {
  var d = data();
  if (!d) { renderBoard(); return; }
  S.screen = { name: 'summary' };
  syncRail();
  var f = S.sumF || (S.sumF = { roomId: '', model: '', setSize: 0, preset: 'all', from: '', to: '' });
  var all = C.allRecords(d);
  var models = [], sizes = [];
  all.forEach(function (r) { if (models.indexOf(r.dev.model) < 0) models.push(r.dev.model); });
  d.rooms.forEach(function (room) { (room.sets || []).forEach(function (st) { if (sizes.indexOf(st.size) < 0) sizes.push(st.size); }); });
  sizes.sort(function (a, b) { return a - b; });
  var range = filterRange(f);
  var recs = all.filter(function (r) {
    if (f.roomId && r.room.id !== f.roomId) return false;
    if (f.model && r.dev.model !== f.model) return false;
    if (f.setSize > 0) { var st = C.setOfRack(r.room, r.rack.name); if (!st || st.size !== f.setSize) return false; }
    if (range && (r.dev.installDate < range.from || r.dev.installDate > range.to)) return false;
    return true;
  });
  var shikraList = [];
  d.rooms.forEach(function (room) {
    if (f.roomId && room.id !== f.roomId) return;
    var cells = (room.floorPlan && room.floorPlan.cells) || {};
    var shkDates = {};
    (room.sets || []).forEach(function (st) { if (st.installDate) (st.members || []).forEach(function (nm) { shkDates[nm] = st.installDate; }); });
    Object.keys(cells).forEach(function (nm) { if (cells[nm] === 'shikra') shikraList.push(room.name + ' ' + nm + (shkDates[nm] ? ' (' + shkDates[nm] + ')' : '')); });
  });
  shikraList.sort();
  var sum = C.summaryFrom(d, recs);
  // when filters are active, room/rack/capacity totals follow the filtered records (desktop filtered mode)
  var active = !!(f.roomId || f.model || f.setSize > 0 || range);
  var tot = sum.totals;
  if (active) {
    var roomSeen = {}, rackSeen = {};
    tot = Object.assign({}, tot, { rooms: 0, racks: 0, cap: 0 });
    recs.forEach(function (r) {
      if (!roomSeen[r.room.id]) { roomSeen[r.room.id] = 1; tot.rooms++; }
      var rk = r.room.id + '|' + r.rack.name;
      if (!rackSeen[rk]) { rackSeen[rk] = 1; tot.racks++; tot.cap += r.room.totalU; }
    });
  }
  var setCounts = {};
  d.rooms.forEach(function (room) {
    if (f.roomId && room.id !== f.roomId) return;
    (room.sets || []).forEach(function (st) {
      if (f.setSize > 0 && st.size !== f.setSize) return;
      setCounts[st.label] = (setCounts[st.label] || 0) + 1;
    });
  });
  var setLine = Object.keys(setCounts).sort(function (a, b) { return parseInt(b, 10) - parseInt(a, 10); })
    .map(function (k) { return k + ' × ' + setCounts[k]; }).join(' · ');
  function sel(id, val, opts) {
    return '<select class="inp" id="' + id + '">' + opts.map(function (o) {
      return '<option value="' + esc(o.v) + '"' + (String(val) === String(o.v) ? ' selected' : '') + '>' + esc(o.l) + '</option>';
    }).join('') + '</select>';
  }
  var html = '<div class="crumbs"><span data-nav="project" style="cursor:pointer">' + esc(proj().name) + '</span> › <b>' + esc(t('webSummary')) + '</b></div>'
    + '<div class="toolbar taskbar">'
    + '<label class="small">' + esc(t('elevFldRoom')) + '</label>' + sel('sumRoom', f.roomId, [{ v: '', l: t('settleFilterAll') }].concat(d.rooms.map(function (r) { return { v: r.id, l: r.name }; })))
    + '<label class="small">' + esc(t('elevFldModel')) + '</label>' + sel('sumModel', f.model, [{ v: '', l: t('settleFilterAll') }].concat(models.sort().map(function (m) { return { v: m, l: m }; })).concat([{ v: '__shikra__', l: 'Shikra Rack' }]))
    + '<label class="small">' + esc(t('webSetSizeFilter')) + '</label>' + sel('sumSet', f.setSize, [{ v: 0, l: t('webAllSizes') }].concat(sizes.map(function (s) { return { v: s, l: s + 'RS' }; })))
    + '<label class="small">' + esc(t('elevFldInstallDate')) + '</label>' + sel('sumPreset', f.preset, [
      { v: 'all', l: t('settleFilterAll') }, { v: 'week', l: t('elevFilterWeek') }, { v: 'lastWeek', l: t('elevFilterLastWeek') },
      { v: 'month', l: t('elevFilterMonth') }, { v: 'lastMonth', l: t('elevFilterLastMonth') }, { v: 'custom', l: t('elevFilterCustom') }])
    + (f.preset === 'custom' ? '<input type="date" id="sumFrom" value="' + esc(f.from) + '"><input type="date" id="sumTo" value="' + esc(f.to) + '">' : '')
    + '</div>'
    + '<div class="stat-cards">' + statCard(tot.rooms, t('elevFldRoom')) + statCard(tot.racks, t('elevStatRacks'))
    + statCard(tot.devices, t('elevStatDevices')) + statCard(tot.done, t('elevDone')) + statCard(tot.undone, t('elevNotDone'))
    + statCard(tot.used, t('elevStatUsed')) + statCard(Object.keys(setCounts).reduce(function (a, k) { return a + setCounts[k]; }, 0), t('elevStatSets')) + '</div>'
    + (setLine ? '<p class="hint">' + esc(t('elevStatSets')) + ': ' + esc(setLine) + '</p>' : '')
    + '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>' + esc(t('elevColModel')) + '</th><th>' + esc(t('elevColCount')) + '</th><th>' + esc(t('elevColDone')) + '</th><th>' + esc(t('elevColUndone')) + '</th><th>' + esc(t('elevColUeach')) + '</th><th>' + esc(t('elevColUtotal')) + '</th><th>' + esc(t('elevColWhere')) + '</th></tr></thead><tbody>'
    + sum.byModel.map(function (b) {
      return '<tr><td>' + esc(b.model) + '</td><td>' + b.n + '</td><td>' + b.done + '</td><td>' + b.undone + '</td><td>' + b.uEach + 'U</td><td>' + b.usedU + 'U</td><td>' + esc(Object.keys(b.where).join('、')) + '</td></tr>';
    }).join('')
    + ((!f.model || f.model === '__shikra__') && shikraList.length
      ? '<tr><td>Shikra Rack</td><td>' + shikraList.length + '</td><td>-</td><td>-</td><td>-</td><td>-</td><td>' + esc(shikraList.join('、')) + '</td></tr>' : '')
    + '</tbody></table></div>';
  $('screen').innerHTML = html;
  $('screen').querySelector('[data-nav="project"]').addEventListener('click', renderProject);
  function bind(id, fn) { var el = $(id); if (el) el.addEventListener('change', function () { fn(this); renderSummary(); }); }
  bind('sumRoom', function (el) { f.roomId = el.value; });
  bind('sumModel', function (el) { f.model = el.value; });
  bind('sumSet', function (el) { f.setSize = parseInt(el.value, 10) || 0; });
  bind('sumPreset', function (el) { f.preset = el.value; });
  bind('sumFrom', function (el) { f.from = el.value; });
  bind('sumTo', function (el) { f.to = el.value; });
}

/* ==================== settlement （結算） ==================== */
function settleGroupLabel(r) {
  return r.kind === 'server' ? t('settleServer') + ' ' + r.u + 'U'
    : r.kind === 'switch' ? r.u + 'U ' + t('settleSwitch') : t('settleBmc');
}
function renderSettle() {
  var d = data();
  if (!d) { renderBoard(); return; }
  S.screen = { name: 'settle' };
  syncRail();
  var f = S.settleF || (S.settleF = { kind: '', u: '', model: '', room: '', month: '' });
  var all = C.settleRows(d);
  var us = [], models = [], rooms = [];
  all.forEach(function (r) {
    if (r.u !== '' && us.indexOf(String(r.u)) < 0) us.push(String(r.u));
    if (models.indexOf(r.model) < 0) models.push(r.model);
    if (rooms.indexOf(r.room) < 0) rooms.push(r.room);
  });
  us.sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10); });
  models.sort(); rooms.sort();
  var rows = all.filter(function (r) {
    return (!f.kind || r.kind === f.kind) && (!f.u || String(r.u) === f.u) && (!f.model || r.model === f.model) && (!f.room || r.room === f.room) && (!f.month || String(r.installDate || '').slice(0, 7) === f.month);
  });
  var team = S.settleMode === 'team';
  var teamWin = null;
  if (team) {
    if (!S.teamStart) S.teamStart = C.periodStart(S.teamCycle || 'week', C.today());
    teamWin = C.periodWindow(S.teamCycle || 'week', S.teamStart);
    rows = C.filterDoneInPeriod(rows, teamWin.start, teamWin.end);
  }
  S._settleRows = rows;
  var groups = {};
  rows.forEach(function (r) { var k = settleGroupLabel(r); groups[k] = (groups[k] || 0) + 1; });
  var groupParts = Object.keys(groups).sort().map(function (k) { return k + '：' + groups[k]; });
  var setParts = C.settleSetSummary(d).map(function (x) { return x.text; });
  function sel(id, val, opts) {
    return '<select class="inp" id="' + id + '">' + opts.map(function (o) {
      return '<option value="' + esc(o.v) + '"' + (String(val) === String(o.v) ? ' selected' : '') + '>' + esc(o.l) + '</option>';
    }).join('') + '</select>';
  }
  var head = ['settleColRoom', 'settleColRack', 'settleColRu', 'settleColModel', 'settleColDoneAt', 'settleColSet', 'settleColKind', 'settleColU'];
  if (team) head.push('webColInstaller');
  var teamGroups = team ? C.teamGroups(d, rows) : [];
  var teamGroupHtml = team ? ('<p>' + teamGroups.map(function (g) {
    return '<b>' + esc(g.installer || t('webNoInstaller')) + '</b>：' + g.count + esc(t('webUnitTai'))
      + ' <span style="color:var(--muted)">' + g.modelList.map(function (mm) { return esc(mm.model) + ' ' + mm.u + 'U ×' + mm.count; }).join('；') + '</span>';
  }).join('<br>') + '</p>') : '';
  var periodHtml = '';
  if (team) {
    var periods = C.recentPeriods(S.teamCycle || 'week', C.today(), 8);
    periodHtml = '<div class="toolbar"><label class="small">' + esc(t('webPeriod')) + '</label>'
      + '<button type="button" class="btn sm' + (S.teamCycle !== 'biweek' ? ' primary' : ' ghost') + '" id="tpWeek">' + esc(t('webWeekly')) + '</button>'
      + '<button type="button" class="btn sm' + (S.teamCycle === 'biweek' ? ' primary' : ' ghost') + '" id="tpBi">' + esc(t('webBiweekly')) + '</button>'
      + sel('tpStart', S.teamStart, periods.map(function (pp) { return { v: pp.start, l: pp.label }; })) + '</div>';
  }
  var html = '<div class="crumbs"><span data-nav="project" style="cursor:pointer">' + esc(proj().name) + '</span> › <b>' + esc(team ? t('webTeamSettle') : t('settleTitle')) + '</b></div>'
    + '<p class="hint">' + esc(t('settleHint')) + '</p>'
    + (team ? '' : settleStampLine(d, f))
    + periodHtml
    + '<div class="toolbar taskbar">'
    + '<label class="small">' + esc(t('settleKindLabel')) + '</label>' + sel('stKind', f.kind, [{ v: '', l: t('settleFilterAll') }, { v: 'server', l: t('settleServer') }, { v: 'switch', l: t('settleSwitch') }, { v: 'bmc', l: t('settleBmc') }])
    + '<label class="small">' + esc(t('settleUSizeLabel')) + '</label>' + sel('stU', f.u, [{ v: '', l: t('settleFilterAll') }].concat(us.map(function (u) { return { v: u, l: u + 'U' }; })))
    + '<label class="small">' + esc(t('settleModelLabel')) + '</label>' + sel('stModel', f.model, [{ v: '', l: t('settleFilterAll') }].concat(models.map(function (m) { return { v: m, l: m }; })))
    + '<label class="small">' + esc(t('settleRoomLabel')) + '</label>' + sel('stRoom', f.room, [{ v: '', l: t('settleFilterAll') }].concat(rooms.map(function (r) { return { v: r, l: r }; })))
    + '<div class="spacer"></div>' + (isRO() ? '' : '<button type="button" class="btn" id="stExport">' + esc(t('settleExport')) + '</button>') + '</div>'
    + '<p><b>' + esc(t('settleDoneCount', { n: rows.length })) + '</b>'
    + (groupParts.length ? '<br>' + esc(groupParts.join('；')) : '')
    + (setParts.length ? '<br>' + esc(t('settleSetSummary')) + '：' + esc(setParts.join('；')) : '') + '</p>'
    + teamGroupHtml
    + '<div class="tbl-wrap"><table class="tbl"><thead><tr>' + head.map(function (k) { return '<th>' + esc(t(k)) + '</th>'; }).join('') + '</tr></thead><tbody>'
    + (rows.length ? rows.map(function (r) {
      return '<tr><td>' + esc(r.room) + '</td><td>' + esc(r.rack) + '</td><td>' + esc(r.ru) + '</td><td>' + esc(r.model) + '</td><td>' + esc(r.doneAt) + '</td><td>' + esc(r.set) + '</td><td>' + esc(r.kind === 'switch' ? t('settleSwitch') : r.kind === 'bmc' ? t('settleBmc') : t('settleServer')) + '</td><td>' + esc(r.u) + 'U</td>' + (team ? '<td>' + esc(C.rowInstaller(d, r) || t('webNoInstaller')) + '</td>' : '') + '</tr>';
    }).join('') : '<tr><td colspan="' + head.length + '" class="center" style="color:var(--muted)">' + esc(t('settleEmpty')) + '</td></tr>')
    + '</tbody></table></div>';
  $('screen').innerHTML = html;
  $('screen').querySelector('[data-nav="project"]').addEventListener('click', renderProject);
  function bind(id, fn) { var el = $(id); if (el) el.addEventListener('change', function () { fn(this); renderSettle(); }); }
  bind('stKind', function (el) { f.kind = el.value; });
  bind('stU', function (el) { f.u = el.value; });
  bind('stModel', function (el) { f.model = el.value; });
  bind('stRoom', function (el) { f.room = el.value; });
  var stEx = $('stExport'); if (stEx) stEx.addEventListener('click', exportSettleExcel);
  if (team) {
    var tw = $('tpWeek'), tb = $('tpBi'), ts = $('tpStart');
    if (tw) tw.addEventListener('click', function () { S.teamCycle = 'week'; S.teamStart = C.periodStart('week', C.today()); renderSettle(); });
    if (tb) tb.addEventListener('click', function () { S.teamCycle = 'biweek'; S.teamStart = C.periodStart('biweek', C.today()); renderSettle(); });
    if (ts) ts.addEventListener('change', function () { S.teamStart = this.value; renderSettle(); });
  }
}
function settleStampLine(d, f) {
  if (!f || !f.room || !f.month) return '';
  var room = null;
  (d.rooms || []).forEach(function (r) { if (r.name === f.room) room = r; });
  var stamp = room && room.settledAt ? room.settledAt[f.month] : '';
  if (!stamp) return '';
  return '<p class="hint settled-line">' + esc(t('webSettled')) + ' ' + esc(fmtSettled(stamp)) + '</p>';
}
/* 团队结算报表 export (approved sample layout): download + a copy saved into
   the dataset's LabelTool root folder on Drive (best-effort, non-blocking). */
function exportTeamReport(rows, teamName) {
  var d = data();
  var p = proj();
  var win = C.periodWindow(S.teamCycle || 'week', S.teamStart || C.periodStart('week', C.today()));
  var rep = C.teamReport(p, rows, { teamName: teamName, cycle: S.teamCycle || 'week', start: win.start, runDate: C.today() });
  var fileName = C.teamReportFileName(teamName);
  ensureXLSX().then(function () {
    var wb = XLSX.utils.book_new();
    var ws = XLSX.utils.aoa_to_sheet(rep.aoa);
    ws['!merges'] = rep.merges.map(function (r) { return { s: { r: r - 1, c: 0 }, e: { r: r - 1, c: 4 } }; });
    XLSX.utils.book_append_sheet(wb, ws, rep.sheetName);
    XLSX.writeFile(wb, fileName);
    var note = C.teamNoteFor(teamName, C.today());
    var annotated = C.annotateTeamBatches(d, rows, note);
    if (annotated.length || (p && p.teamName === teamName)) save();
    toast(t('elevExcelSaved'));
    /* Drive copy: same file, into the dataset root folder (S.meta.folderId). */
    var folderId = S.meta && S.meta.folderId;
    if (!folderId || !S.token) { toast(t('webDriveSaveFail'), true); return; }
    var arr = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    var blob = new Blob([arr], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    driveUploadBlob({ name: fileName, parents: [folderId] }, blob)
      .then(function () { toast(t('webDriveSaved')); })
      .catch(function () { toast(t('webDriveSaveFail'), true); });
  }).catch(libFail);
}
function exportSettleExcel() {
  if (isRO()) return;
  var d = data();
  var rows = S._settleRows || [];
  if (!rows.length) { toast(t('settleEmpty'), true); return; }
  if (S.settleMode === 'team') { openTeamNameDialog(rows); return; }
  doExportSettleExcel(rows, '');
}
/* Team settlement: prompt for the team name (prefilled with the remembered
   project.teamName, editable every run) before producing the report. */
function openTeamNameDialog(rows) {
  var cur = (proj() && proj().teamName) || '';
  openModal(t('webTeamSettle'),
    '<div class="frow"><label>' + esc(t('webTeamName')) + '</label><input type="text" id="teamNameInp" value="' + esc(cur) + '" placeholder="' + esc(t('webTeamNamePh')) + '" list="tnTeamList" autocomplete="off">' + teamDatalist('tnTeamList') + '</div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" id="tnCancel">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="tnOk">' + esc(t('ok')) + '</button></div>');
  $('tnCancel').addEventListener('click', closeModal);
  $('tnOk').addEventListener('click', function () {
    var name = $('teamNameInp').value.trim();
    if (!name) { toast(t('webTeamNamePh'), true); return; }
    if (proj()) proj().teamName = name;
    closeModal();
    doExportSettleExcel(rows, name);
  });
}
function doExportSettleExcel(rows, teamName) {
  if (S.settleMode === 'team') { exportTeamReport(rows, teamName); return; }
  var d = data();
  var teamExp = S.settleMode === 'team';
  var labelKeys = ['settleColRoom', 'settleColRack', 'settleColRu', 'settleColModel', 'settleColDoneAt', 'settleColSet', 'settleColKind', 'settleColU'];
  if (teamExp) labelKeys.push('webColInstaller');
  var labels = labelKeys.map(function (k) { return t(k); });
  var aoa = [labels];
  rows.forEach(function (r) {
    var row = [r.room, r.rack, r.ru, r.model, r.doneAt, r.set, r.kind === 'switch' ? t('settleSwitch') : r.kind === 'bmc' ? t('settleBmc') : t('settleServer'), r.u];
    if (teamExp) row.push(C.rowInstaller(d, r) || t('webNoInstaller'));
    aoa.push(row);
  });

  var groups = {};
  rows.forEach(function (r) { var k = settleGroupLabel(r); groups[k] = (groups[k] || 0) + 1; });
  var sumAoa = [[t('settleColKind'), t('elevColCount')], [t('settleDoneCount', { n: rows.length }), rows.length]];
  if (teamExp) {
    var win = C.periodWindow(S.teamCycle || 'week', S.teamStart || C.periodStart('week', C.today()));
    sumAoa.unshift([t('webTeamName'), teamName], [t('webPeriod'), win.start + ' ~ ' + C.addDays(win.end, -1)]);
  }
  Object.keys(groups).sort().forEach(function (k) { sumAoa.push([k, groups[k]]); });
  if (teamExp) C.teamGroups(d, rows).forEach(function (g) { sumAoa.push([g.installer || t('webNoInstaller'), g.count]); });
  var setAoa = [[t('settleSetSummary')]];
  C.settleSetSummary(d).forEach(function (x) { setAoa.push([x.text]); });
  ensureXLSX().then(function () {
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), t('settleSheetName'));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sumAoa), t('settleSummaryTitle'));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(setAoa), t('settleSetSummary').slice(0, 31));
    XLSX.writeFile(wb, C.datedName('settlement.xlsx'));
    if (S.settleMode !== 'team') {
      var stamped = C.stampSettledRooms(d, rows, localDateTimeStr());
      if (stamped.length) save();
    } else if (teamName) {
      /* annotate every batch covered by this team settlement; a later run overwrites */
      var note = C.teamNoteFor(teamName, C.today());
      var annotated = C.annotateTeamBatches(d, rows, note);
      if (annotated.length || (proj() && proj().teamName === teamName)) save();
    }
    toast(t('elevExcelSaved'));
  }).catch(libFail);
}
