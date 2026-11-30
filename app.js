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
var WEB_GOOGLE_CLIENT_ID = '415609395129-a66nrfs5eqfnk9ckkcdvv1d9ulbc5buq.apps.googleusercontent.com';

var C = window.LTCore;
var DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file openid email';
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
  var sel = document.getElementById('langSel');
  if (sel) sel.value = uiLang;
  var ll = document.getElementById('langLabel'); if (ll) ll.textContent = t('langLabel');
  var sw = document.getElementById('switchDsBtn'); if (sw) sw.textContent = t('webSwitchDataset');
  var so = document.getElementById('signOutBtn'); if (so) so.textContent = t('webSignOut');
  var bt = document.getElementById('brandTitle'); if (bt) bt.textContent = t('appTitle');
}

/* ---------------- tiny DOM helpers ---------------- */
function $(id) { return document.getElementById(id); }
function esc(s) { return C.esc(s); }
var toastTimer = null;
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
  localMode: /[?&]local=1(&|$)/.test(location.search),
  store: null,            // { activeId, projects: [{id,name,data,boardStatus}] }
  meta: loadMeta(),
  syncStatus: 'not-connected',
  email: '',
  accessToken: '',
  tokenClient: null,
  screen: { name: 'boot' },   // current screen descriptor
  roomSel: {},                // room screen: rackName -> true
  pq: null,                   // port query state
  pushTimer: null, retryTimer: null, retryAttempt: 0,
  selectedCardId: null,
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
/* Every data mutation funnels through here: persist locally + schedule a Drive push. */
function saveStore() {
  writeLocalMirror();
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
}

/* ---------------- Google sign-in (GIS token client) ---------------- */
function gisReady() { return !!(window.google && google.accounts && google.accounts.oauth2); }
function getStoredToken() {
  try {
    var o = JSON.parse(sessionStorage.getItem(SS_TOKEN) || 'null');
    if (o && o.token && o.exp > Date.now() + 30000) return o.token;
  } catch (e) { /* ignore */ }
  return '';
}
function storeToken(token, expiresInSec) {
  try { sessionStorage.setItem(SS_TOKEN, JSON.stringify({ token: token, exp: Date.now() + (expiresInSec || 3000) * 1000 })); } catch (e) { /* ignore */ }
}
function clearStoredToken() { try { sessionStorage.removeItem(SS_TOKEN); } catch (e) { /* ignore */ } }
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
  tc.requestAccessToken({ prompt: interactive ? 'consent' : '' });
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
  return driveJson('/drive/v3/files/' + encodeURIComponent(fileId) + '?fields=id,name,modifiedTime,parents,shared,ownedByMe,owners(displayName,emailAddress)');
}
function driveUploadMultipart(metadata, contentText, existingId) {
  var boundary = 'ltweb' + Date.now().toString(36);
  var head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(metadata) + '\r\n'
    + '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n';
  var tail = '\r\n--' + boundary + '--';
  var body = new Blob([head, contentText, tail], { type: 'multipart/related; boundary=' + boundary });
  var path = existingId
    ? '/upload/drive/v3/files/' + encodeURIComponent(existingId) + '?uploadType=multipart&fields=id,modifiedTime'
    : '/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime';
  return driveFetch(path, { method: existingId ? 'PATCH' : 'POST', body: body, headers: { 'Content-Type': 'multipart/related; boundary=' + boundary } })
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
    if (r && r.user && r.user.emailAddress) { S.email = r.user.emailAddress; setSyncStatus(S.syncStatus); }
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
  var content = JSON.stringify(store);
  return driveCreateFolder().then(function (folderId) {
    return driveUploadMultipart({ name: C.DRIVE_FILE_NAME, parents: [folderId] }, content, null).then(function (up) {
      S.meta.folderId = folderId; S.meta.fileId = up.id;
      S.meta.lastSyncHash = C.hashContent(content);
      S.meta.lastSyncRemoteModifiedAt = Date.parse(up.modifiedTime) || Date.now();
      S.meta.localModifiedAt = Date.now();
      S.meta.datasetLabel = t('webPickOwn');
      saveMeta();
      S.store = store;
      writeLocalMirror();
      return store;
    });
  });
}
/* Open a chosen dataset: reconcile local mirror vs remote with the desktop sync rules. */
function openDataset(cand) {
  S.meta.fileId = cand.fileId; S.meta.folderId = cand.folderId || S.meta.folderId || '';
  S.meta.datasetLabel = cand.own ? t('webPickOwn') : cand.owner;
  saveMeta();
  return reconcileWithRemote(cand.store).then(function () { enterBoard(); });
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

/* ---------------- push (debounced, offline queue) ---------------- */
function schedulePush() {
  if (S.localMode || !S.meta.fileId || !S.accessToken) return;
  if (S.pushTimer) clearTimeout(S.pushTimer);
  S.pushTimer = setTimeout(pushNow, 3000);
}
function pushNow() {
  if (S.localMode || !S.meta.fileId || !S.accessToken || !S.store) return Promise.resolve();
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
    var delay = C.nextRetryDelay(S.retryAttempt++);
    if (S.retryTimer) clearTimeout(S.retryTimer);
    S.retryTimer = setTimeout(pushNow, delay);
  });
}
window.addEventListener('online', function () { if (S.syncStatus === 'offline-pending') pushNow(); });

/* ---------------- login / picker screens ---------------- */
function renderLogin(errMsg) {
  S.screen = { name: 'login' };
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
    + '</div>';
  var btn = $('loginBtn');
  if (btn) btn.addEventListener('click', function () { requestToken(true); });
}
/* Bandwidth-saving startup path: when a dataset is already chosen and a local
   copy exists, fetch ONLY the Drive file metadata (modifiedTime). If the remote
   file has not changed since the last sync, skip downloading its content
   entirely; if only the local side changed, push instead. Any doubt (remote
   changed, file gone, first run) falls back to full discovery + reconcile. */
function tryFastOpen() {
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
  tryFastOpen().then(function (handled) {
    if (handled) return null;
    return discoverDatasets();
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
  $('switchDsBtn').hidden = true;
  var html = '<div class="login-wrap" style="max-width:560px;text-align:start"><h2>' + esc(t('webPickTitle')) + '</h2>'
    + '<p class="hint">' + esc(cands.length ? t('webPickHint') : t('webNoDataset')) + '</p><div class="pick-list">';
  cands.forEach(function (c, i) {
    html += '<div class="card pick-card' + (i === 0 ? ' sel' : '') + '" data-pick="' + esc(c.fileId) + '">'
      + '<span class="badge' + (c.shared ? ' shared' : '') + '">' + esc(c.shared ? t('webPickShared') : t('webPickOwn')) + '</span> '
      + '<span class="ttl">' + esc(C.DRIVE_FILE_NAME) + '</span>'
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
  $('langSel').addEventListener('change', function () { setLang(this.value); });
  $('signOutBtn').addEventListener('click', signOut);
  $('switchDsBtn').addEventListener('click', function () {
    if (!S.accessToken) { renderLogin(''); return; }
    setSyncStatus('syncing');
    discoverDatasets().then(function (cands) { setSyncStatus('synced'); renderPicker(cands); })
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
  var iv2 = setInterval(function () { if (gisReady()) { clearInterval(iv2); ensureTokenClient(); } }, 300);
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
function renderBoard() {
  S.screen = { name: 'board' };
  var html = '<div class="toolbar"><h2 style="margin:0">' + esc(t('boardTitle')) + '</h2><div class="spacer"></div>'
    + '<button type="button" class="btn ghost" id="boardRestoreBtn">' + esc(t('boardRestore')) + '</button>'
    + '<button type="button" class="btn ghost" id="boardImportBtn">' + esc(t('boardImport')) + '</button>'
    + '<button type="button" class="btn" id="boardNewBtn">' + esc(t('boardNewProject')) + '</button>'
    + '<input type="file" id="boardImportFile" accept=".json,application/json" hidden></div>';
  html += '<div class="board" id="boardEl">';
  BOARD_COLS.forEach(function (col) {
    var cards = S.store.projects.filter(function (p) { return boardStatusOf(p) === col.id; });
    html += '<section class="bcol" data-col="' + col.id + '"><div class="bcol-head"><span>' + esc(t(col.key)) + '</span><span class="cnt">' + cards.length + '</span></div><div class="bcol-body">';
    if (!cards.length) html += '<div class="empty-note">' + esc(t('boardEmpty')) + '</div>';
    cards.forEach(function (p) {
      var sum = C.projectSummary(p.data);
      var pct = sum.devices ? Math.round(sum.done / sum.devices * 100) : 0;
      html += '<article class="pcard' + (S.selectedCardId === p.id ? ' sel' : '') + '" data-card="' + esc(p.id) + '">'
        + '<div class="pname">' + esc(p.name) + '</div>'
        + '<div class="pmeta">' + esc(t('boardCardRooms', { sites: sum.sites, rooms: sum.rooms })) + ' · ' + sum.racks + ' ' + esc(t('elevStatRacks')) + '</div>'
        + '<div class="pmeta">' + esc(t('boardCardDevices', { done: sum.done, total: sum.devices })) + '</div>'
        + '<div class="pbar"><i style="width:' + pct + '%"></i></div>'
        + '<div class="pactions">'
        + '<button type="button" class="btn sm" data-act="open" data-id="' + esc(p.id) + '">' + esc(t('boardOpen')) + '</button>'
        + '<button type="button" class="btn ghost sm" data-act="rename" data-id="' + esc(p.id) + '">' + esc(t('rename')) + '</button>'
        + '<button type="button" class="btn ghost sm" data-act="export" data-id="' + esc(p.id) + '">' + esc(t('exportBtn')) + '</button>'
        + '<button type="button" class="btn danger sm" data-act="delete" data-id="' + esc(p.id) + '">' + esc(t('deleteBtn')) + '</button>'
        + '</div></article>';
    });
    html += '</div></section>';
  });
  html += '</div>';
  $('screen').innerHTML = html;

  $('boardNewBtn').addEventListener('click', boardNewProject);
  $('boardImportBtn').addEventListener('click', function () { $('boardImportFile').click(); });
  $('boardImportFile').addEventListener('change', function () {
    if (this.files && this.files[0]) importRackJsonFile(this.files[0]);
    this.value = '';
  });
  $('boardRestoreBtn').addEventListener('click', boardRestoreModal);
  $('screen').querySelectorAll('.pcard').forEach(function (card) {
    var pid = card.getAttribute('data-card');
    card.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      S.selectedCardId = pid;
      $('screen').querySelectorAll('.pcard').forEach(function (x) { x.classList.toggle('sel', x.getAttribute('data-card') === pid); });
    });
    card.addEventListener('dblclick', function (e) {
      if (e.target.closest('button')) return;
      openProject(pid);
    });
    attachCardDrag(card, pid);
  });
  $('screen').querySelectorAll('[data-act]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var id = b.getAttribute('data-id'), act = b.getAttribute('data-act');
      if (act === 'open') openProject(id);
      else if (act === 'rename') boardRenameProject(id);
      else if (act === 'export') boardExportProject(id);
      else if (act === 'delete') boardDeleteProject(id);
    });
  });
}
/* Pointer-based drag (mouse + touch): drag a card to another column to change status. */
function attachCardDrag(card, pid) {
  card.addEventListener('pointerdown', function (e) {
    if (e.target.closest('button') || e.button > 0) return;
    var startX = e.clientX, startY = e.clientY, dragging = false, ghost = null;
    function move(ev) {
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 7) {
        dragging = true;
        ghost = card.cloneNode(true);
        ghost.className += ' drag-ghost';
        ghost.style.width = card.offsetWidth + 'px';
        document.body.appendChild(ghost);
        card.style.opacity = '.35';
      }
      if (dragging && ghost) {
        ghost.style.left = (ev.clientX - 30) + 'px';
        ghost.style.top = (ev.clientY - 20) + 'px';
        $('screen').querySelectorAll('.bcol').forEach(function (c) { c.classList.remove('dragover'); });
        var colEl = document.elementFromPoint(ev.clientX, ev.clientY);
        var col = colEl && colEl.closest ? colEl.closest('.bcol') : null;
        if (col) col.classList.add('dragover');
      }
    }
    function up(ev) {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      if (ghost) ghost.remove();
      card.style.opacity = '';
      $('screen').querySelectorAll('.bcol').forEach(function (c) { c.classList.remove('dragover'); });
      if (dragging) {
        var colEl = document.elementFromPoint(ev.clientX, ev.clientY);
        var col = colEl && colEl.closest ? colEl.closest('.bcol') : null;
        if (col) {
          var p = S.store.projects.filter(function (x) { return x.id === pid; })[0];
          if (p && boardStatusOf(p) !== col.getAttribute('data-col')) {
            p.boardStatus = col.getAttribute('data-col');
            saveStore();
          }
        }
        renderBoard();
      }
    }
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });
}
function openProject(id) {
  if (!S.store.projects.some(function (p) { return p.id === id; })) return;
  S.store.activeId = id;
  saveStore();
  renderProject();
}
function textPromptModal(title, label, initial, onOk) {
  var box = openModal(modalHead(title)
    + '<div class="frow"><label>' + esc(label) + '</label><input type="text" id="tpInput" value="' + esc(initial || '') + '"></div>'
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
  textPromptModal(t('boardNewProject'), t('projNameLabel'), t('projDefaultName'), function (name) {
    if (!name) return;
    var p = { id: C.uid(), name: name, data: C.normalizeData(C.emptyData(), t('elevDefaultSite')), boardStatus: 'backlog' };
    S.store.projects.push(p);
    S.store.activeId = p.id;
    saveStore();
    renderBoard();
  });
}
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
  var p = proj(), d = data();
  if (!p || !d) { renderBoard(); return; }
  C.ensureSites(d);
  var sum = C.projectSummary(d);
  var html = '<div class="crumbs"><span data-nav="board" style="cursor:pointer">' + esc(t('boardTitle')) + '</span> › <b>' + esc(p.name) + '</b></div>'
    + '<div class="toolbar"><h2 style="margin:0">' + esc(p.name) + '</h2>'
    + '<button type="button" class="btn ghost sm" id="pjRename">' + esc(t('rename')) + '</button><div class="spacer"></div>'
    + '<button type="button" class="btn ghost" id="pjImport">' + esc(t('webImportExcel')) + '</button>'
    + '<button type="button" class="btn ghost" id="pjExportDev">' + esc(t('webExportDevices')) + '</button>'
    + '<button type="button" class="btn ghost" id="pjExtract">' + esc(t('webExtractPorts')) + '</button>'
    + '<button type="button" class="btn ghost" id="pjPq">' + esc(t('webPortQuery')) + '</button>'
    + '<button type="button" class="btn ghost" id="pjSummary">' + esc(t('webSummary')) + '</button>'
    + '<button type="button" class="btn ghost" id="pjSettle">' + esc(t('webSettle')) + '</button>'
    + '<button type="button" class="btn ghost" id="pjSaveJson">' + esc(t('elevSaveJsonTitle')) + '</button>'
    + '<button type="button" class="btn" id="pjAddSite">' + esc(t('webAddSite')) + '</button></div>'
    + '<div class="stat-cards">'
    + statCard(sum.sites, t('elevAddSiteTitle')) + statCard(sum.rooms, t('elevFldRoom')) + statCard(sum.racks, t('elevStatRacks'))
    + statCard(sum.devices, t('elevStatDevices')) + statCard(sum.done, t('elevDone'))
    + '</div>';
  d.sites.forEach(function (site) {
    var rooms = d.rooms.filter(function (r) { return r.siteId === site.id; });
    html += '<section class="site-block"><div class="site-head"><span class="sname">' + esc(site.name) + '</span>'
      + '<span class="small">' + esc(t('elevSiteRoomCount', { n: rooms.length })) + '</span>'
      + '<button type="button" class="btn ghost sm" data-renamesite="' + esc(site.id) + '">' + esc(t('rename')) + '</button>'
      + '<button type="button" class="btn sm" data-addroom="' + esc(site.id) + '">' + esc(t('webAddRoom')) + '</button></div>'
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
        + '<div class="toolbar" style="margin-bottom:0"><button type="button" class="btn sm" data-enterroom="' + esc(room.id) + '">' + esc(t('webEnterRoom')) + '</button>'
        + '<button type="button" class="btn danger sm" data-delroom="' + esc(room.id) + '">' + esc(t('deleteBtn')) + '</button></div></div>';
    });
    html += '</div></section>';
  });
  $('screen').innerHTML = html;
  $('screen').querySelector('[data-nav="board"]').addEventListener('click', renderBoard);
  $('pjRename').addEventListener('click', function () { boardRenameProject(p.id); });
  $('pjAddSite').addEventListener('click', function () {
    textPromptModal(t('elevAddSiteTitle'), t('elevSiteNameLabel'), '', function (name) {
      if (!name) return;
      d.sites.push({ id: C.uid(), name: name });
      saveStore(); renderProject();
    });
  });
  $('pjImport').addEventListener('click', function () { openImportWizard(null); });
  $('pjExportDev').addEventListener('click', exportDevicesExcel);
  $('pjExtract').addEventListener('click', openExtractModal);
  $('pjPq').addEventListener('click', function () { S.pq = { stage: 'site', siteId: null, roomId: null, q: '' }; renderPortQuery(); });
  $('pjSummary').addEventListener('click', function () { S.screen = { name: 'summary' }; renderSummary(); });
  $('pjSettle').addEventListener('click', function () { S.screen = { name: 'settle' }; renderSettle(); });
  $('pjSaveJson').addEventListener('click', function () { boardExportProject(p.id); });
  $('screen').querySelectorAll('[data-renamesite]').forEach(function (b) {
    b.addEventListener('click', function () {
      var site = C.siteById(d, b.getAttribute('data-renamesite'));
      if (!site) return;
      textPromptModal(t('rename'), t('elevSiteNameLabel'), site.name, function (name) {
        if (!name) return;
        site.name = name; saveStore(); renderProject();
      });
    });
  });
  $('screen').querySelectorAll('[data-addroom]').forEach(function (b) {
    b.addEventListener('click', function () { addRoomModal(b.getAttribute('data-addroom')); });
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
  $('screen').querySelectorAll('[data-enterroom]').forEach(function (b) {
    b.addEventListener('click', function () { S.roomSel = {}; renderRoom(b.getAttribute('data-enterroom')); });
  });
  $('screen').querySelectorAll('[data-delroom]').forEach(function (b) {
    b.addEventListener('click', function () {
      var room = C.roomById(d, b.getAttribute('data-delroom'));
      if (!room) return;
      confirmModal(t('deleteBtn'), t('webConfirmDelete', { name: room.name }), t('deleteBtn'), function () {
        backupNow('delete-room');
        d.rooms = d.rooms.filter(function (r) { return r.id !== room.id; });
        saveStore(); renderProject();
      });
    });
  });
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
    + '<h3>' + esc(t('webSelRacks')) + '</h3><div class="rack-grid">';
  var emittedSets = {};
  function rackCell(rk) {
    var hasConf = rk.devices.some(function (dv) { return !!cmap[dv.id]; });
    return '<div class="rack-cell' + (S.roomSel[rk.name] ? ' sel' : '') + (hasConf ? ' has-conflict' : '') + '" data-rackcell="' + esc(rk.name) + '">'
      + '<div class="rname">' + esc(rk.name) + (hasConf ? ' <span style="color:var(--danger)">●</span>' : '') + '</div>'
      + '<div class="rmeta">' + rk.devices.length + ' ' + esc(t('elevStatDevices')) + '</div>'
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
  html += '</div><div class="selbar"><button type="button" class="btn ghost" id="rmCancelSel">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn fixed-accent" id="rmApply">' + esc(t('webApply')) + '</button></div>';
  $('screen').innerHTML = html;

  $('screen').querySelector('[data-nav="board"]').addEventListener('click', renderBoard);
  $('screen').querySelector('[data-nav="project"]').addEventListener('click', renderProject);
  var cn = $('conflictN');
  if (cn && cc > 0) cn.addEventListener('click', function () {
    var first = groups[0];
    var rackName = first[0].rec.rack.name;
    var hl = {};
    groups.forEach(function (g) { g.forEach(function (e) { if (e.rec.rack.name === rackName) hl[e.rec.dev.id] = true; }); });
    openModifyTable(room.id, rackName, hl);
  });
  $('rmAddRack').addEventListener('click', function () {
    textPromptModal(t('elevAddRackTitle'), t('elevFldRack'), '', function (name) {
      if (!name) return;
      if (C.findRack(room, name)) { toast(t('elevErrRackDup', { name: name }), true); return; }
      C.addRack(room, name);
      saveStore(); renderRoom(room.id);
    });
  });
  $('rmImport').addEventListener('click', function () { openImportWizard(room.id); });
  $('rmExtract').addEventListener('click', openExtractModal);
  $('rmSets').addEventListener('click', function () { openSetsEditor(room.id); });
  $('screen').querySelectorAll('[data-rackcell]').forEach(function (cell) {
    cell.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      var nm = cell.getAttribute('data-rackcell');
      if (S.roomSel[nm]) delete S.roomSel[nm]; else S.roomSel[nm] = true;
      cell.classList.toggle('sel', !!S.roomSel[nm]);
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
    + '<button type="button" class="btn ghost sm" id="fwClose">✕</button></div>'
    + '<div class="fw-body" id="fwBody">' + elevBlocksHtml(room, S_fw.racks, 15) + '<div id="devDetailHost"></div></div>';
  wrap.innerHTML = html;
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
    return '<div class="seg dev' + (C.isNew(d, dev) ? ' new' : '') + (dev.doneAt ? ' done' : '') + '" data-devid="' + esc(dev.id) + '" title="' + esc(tooltipText(room, rack, dev)) + '" style="height:' + hh + 'px">'
      + (dev.doneAt ? '<span class="donebadge">✓</span>' : '')
      + '<span class="m">' + esc(dev.model) + '</span><span class="r">RU' + dev.ru + '–' + top + ' · ' + dev.u + 'U</span></div>';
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
    + '<div class="dd-btns">'
    + '<button type="button" class="btn sm" id="ddPorts">' + esc(t('webEditPorts')) + '</button>'
    + '<button type="button" class="btn ghost sm" id="ddDone">' + esc(dev.doneAt ? t('webCompleted') + ' ✓' : t('webComplete')) + '</button>'
    + '<button type="button" class="btn danger sm" id="ddDel">' + esc(t('webDeleteDev')) + '</button>'
    + '</div></div>';
  host.querySelector('#ddClose').addEventListener('click', function () { host.innerHTML = ''; });
  host.querySelector('#ddPorts').addEventListener('click', function () {
    openEditPorts(dev.id, function () { renderFloatWin(); });
  });
  host.querySelector('#ddDone').addEventListener('click', function () {
    dev.doneAt = dev.doneAt ? '' : C.now();
    saveStore();
    toast(dev.doneAt ? t('elevCompletedToast') : t('saved'));
    renderFloatWin();
    renderRoom(room.id);
  });
  host.querySelector('#ddDel').addEventListener('click', function () {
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
    + fldRow('adTeam', t('elevFldTeam'), '')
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
    if (C.conflictMap(d)[dev.id]) toast(t('elevConflictTitle', { n: C.roomConflictCount(d, room) }), true);
    renderFloatWin();
    renderRoom(room.id);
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
  var room = C.roomById(d, roomId);
  var rack = room ? C.findRack(room, rackName) : null;
  if (!rack) return;
  var cmap = C.conflictMap(d);
  var rows = rack.devices.slice().sort(function (a, b) { return b.ru - a.ru; });
  function rowHtml(dev, isNew) {
    var hl = dev && ((highlightIds && highlightIds[dev.id]) || cmap[dev.id]);
    return '<tr' + (hl ? ' class="hl"' : '') + ' data-devrow="' + (dev ? esc(dev.id) : '') + '">'
      + '<td><input type="number" data-c="ru" value="' + (dev ? dev.ru : '') + '"></td>'
      + '<td><input type="number" data-c="u" value="' + (dev ? dev.u : 1) + '"></td>'
      + '<td><input type="text" data-c="model" value="' + (dev ? esc(dev.model) : '') + '"></td>'
      + '<td><input type="text" data-c="eth0" value="' + (dev ? esc(dev.eth0) : '') + '"></td>'
      + '<td><input type="text" data-c="eth1" value="' + (dev ? esc(dev.eth1) : '') + '"></td>'
      + '<td><input type="text" data-c="bmc" value="' + (dev ? esc(dev.bmc) : '') + '"></td>'
      + '<td><input type="text" data-c="psu1" value="' + (dev ? esc(dev.psu1) : '') + '"></td>'
      + '<td><input type="text" data-c="psu2" value="' + (dev ? esc(dev.psu2) : '') + '"></td>'
      + '<td><button type="button" class="btn ghost sm" data-rowdone="' + (dev ? esc(dev.id) : '') + '">' + (dev && dev.doneAt ? '✓' : esc(t('webComplete'))) + '</button></td>'
      + '<td><button type="button" class="btn danger sm" data-rowdel="1">✕</button></td></tr>';
  }
  var head = '<tr><th>' + esc(t('elevFldRu')) + '</th><th>U</th><th>' + esc(t('elevFldModel')) + '</th><th>Eth0</th><th>Eth1</th><th>BMC</th><th>PSU1</th><th>PSU2</th><th>' + esc(t('elevDone')) + '</th><th></th></tr>';
  var box = openModal(modalHead(t('webRackTableTitle', { rack: rackName }))
    + '<div class="toolbar"><button type="button" class="btn ghost sm" id="mtAddRow">' + esc(t('webAddDevice')) + '</button>'
    + '<button type="button" class="btn ghost sm" id="mtAllDone">' + esc(t('elevBatchDoneBtn')) + '</button></div>'
    + '<div class="tbl-wrap"><table class="tbl" id="mtTable"><thead>' + head + '</thead><tbody>'
    + rows.map(function (dv) { return rowHtml(dv, false); }).join('') + '</tbody></table></div>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
    + '<button type="button" class="btn" id="mtSave">' + esc(t('webSaveTable')) + '</button></div>', true);
  var tbody = box.querySelector('#mtTable tbody');
  function bindRow(scope) {
    scope.querySelectorAll('[data-rowdel]').forEach(function (b) {
      b.addEventListener('click', function () { b.closest('tr').remove(); });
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
    rack.devices.forEach(function (dv) { if (!dv.doneAt) dv.doneAt = C.now(); });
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
      items.push({ id: tr.getAttribute('data-devrow') || '', ru: ru, u: u, model: model, eth0: v('eth0'), eth1: v('eth1'), bmc: v('bmc'), psu1: v('psu1'), psu2: v('psu2') });
    });
    if (bad) { toast(bad, true); return; }
    for (var i = 0; i < items.length && !bad; i++) {
      for (var j = i + 1; j < items.length; j++) {
        var a = items[i], b2 = items[j];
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
        var nd = C.addDevice(d, rack, it, 0);
        keep[nd.id] = true;
      }
      C.libRemember(d, it.model, it.u, 'manual');
    });
    rack.devices = rack.devices.filter(function (dv) { return keep[dv.id]; });
    saveStore();
    closeModal();
    toast(t('saved'));
    renderRoom(room.id);
    if (S_fw) renderFloatWin();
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
function openImportWizard(targetRoomId) {
  var box = openModal(modalHead(t('webWizTitle'))
    + '<div class="frow"><label>' + esc(t('excelFilter')) + '</label><input type="file" id="wzFile" accept=".xlsx,.xls,.csv"></div>'
    + '<p class="hint" id="wzMsg"></p>'
    + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button></div>');
  box.querySelector('#wzFile').addEventListener('change', function () {
    var file = this.files && this.files[0];
    if (!file) return;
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
        W = { wb: wb, fileName: file.name, targetRoomId: targetRoomId || null, sheetName: wb.SheetNames[0], headerIdx: 0, map: null, step: 'sheet' };
        wizRender();
      };
      reader.readAsArrayBuffer(file);
    }).catch(libFail);
  });
}
function wizSheetsAoa() {
  var out = {};
  W.wb.SheetNames.forEach(function (n) { out[n] = sheetAoa(W.wb.Sheets[n]); });
  return out;
}
function wizRender() {
  var d = data();
  if (W.step === 'sheet') {
    var cards = W.wb.SheetNames.map(function (n) {
      return '<div class="card' + (W.sheetName === n ? ' sel' : '') + '" data-wsheet="' + esc(n) + '"><span class="ttl">' + esc(n) + '</span>'
        + '<div class="meta">' + sheetAoa(W.wb.Sheets[n]).length + ' ' + esc(t('elevColCount')) + '</div></div>';
    }).join('');
    var box = openModal(modalHead(t('webWizTitle') + ' · ' + t('webWizSheet'))
      + '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr))">' + cards + '</div>'
      + '<div class="mfoot"><button type="button" class="btn ghost" data-close="1">' + esc(t('cancel')) + '</button>'
      + '<button type="button" class="btn" id="wzNext">' + esc(t('webWizNext')) + '</button></div>');
    box.querySelectorAll('[data-wsheet]').forEach(function (c) {
      c.addEventListener('click', function () {
        W.sheetName = c.getAttribute('data-wsheet');
        box.querySelectorAll('[data-wsheet]').forEach(function (x) { x.classList.toggle('sel', x === c); });
      });
      c.addEventListener('dblclick', function () { W.sheetName = c.getAttribute('data-wsheet'); W.step = 'map'; wizRender(); });
    });
    box.querySelector('#wzNext').addEventListener('click', function () { W.step = 'map'; wizRender(); });
    return;
  }
  if (W.step === 'map') {
    var aoa = sheetAoa(W.wb.Sheets[W.sheetName]);
    W.aoa = aoa;
    var headers = (aoa[W.headerIdx] || []).map(function (v) { return String(v == null ? '' : v); });
    if (!W.map) {
      var saved = d.maps && d.maps[W.sheetName];
      W.map = saved ? C.emptyEpMap(saved) : C.guessMap(headers, W.headerIdx === 1 ? aoa[0] : null);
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
    ['psu1', 'psu2'].forEach(function (f) {
      slots.push([f + 'Rack', f.toUpperCase() + ' · ' + t('elevFldRack')]);
      slots.push([f + 'Rpdu', f.toUpperCase() + ' · RPDU']);
      slots.push([f + 'Port', f.toUpperCase() + ' · ' + t('elevFldPort')]);
    });
    function colOpts(cur) {
      var o = '<option value="-1">—</option>';
      headers.forEach(function (h, i) { o += '<option value="' + i + '"' + (cur === i ? ' selected' : '') + '>' + esc(String.fromCharCode(65 + (i % 26))) + ': ' + esc(h) + '</option>'; });
      return o;
    }
    var prev = '<div class="tbl-wrap" style="max-height:180px;overflow:auto"><table class="tbl"><tbody>'
      + aoa.slice(0, 6).map(function (r, ri) {
        return '<tr' + (ri === W.headerIdx ? ' class="hl"' : '') + '>' + r.slice(0, 10).map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
    var mapRows = slots.map(function (s) {
      return '<div class="frow"><label>' + esc(s[1]) + '</label><select class="inp" data-slot="' + s[0] + '">' + colOpts(W.map[s[0]]) + '</select></div>';
    }).join('');
    var box2 = openModal(modalHead(t('webWizTitle') + ' · ' + t('webWizMap'))
      + '<div class="frow"><label>' + esc(t('webWizHeaderRow')) + '</label><input type="number" id="wzHeader" min="1" value="' + (W.headerIdx + 1) + '"></div>'
      + prev + '<div style="columns:2;column-gap:22px">' + mapRows + '</div>'
      + '<div class="mfoot"><button type="button" class="btn ghost" id="wzBack">' + esc(t('back')) + '</button>'
      + '<button type="button" class="btn" id="wzNext2">' + esc(t('webWizNext')) + '</button></div>', true);
    box2.querySelector('#wzHeader').addEventListener('change', function () {
      W.headerIdx = Math.max(0, (parseInt(this.value, 10) || 1) - 1);
      W.map = null;
      wizRender();
    });
    box2.querySelector('#wzBack').addEventListener('click', function () { W.step = 'sheet'; wizRender(); });
    box2.querySelector('#wzNext2').addEventListener('click', function () {
      box2.querySelectorAll('[data-slot]').forEach(function (sel) { W.map[sel.getAttribute('data-slot')] = parseInt(sel.value, 10); });
      if (!(W.map.rack >= 0 && W.map.ru >= 0 && W.map.model >= 0)) { toast(t('elevFldRack') + ' / ' + t('elevFldRu') + ' / ' + t('elevFldModel'), true); return; }
      W.step = 'target';
      wizRender();
    });
    return;
  }
  if (W.step === 'target') {
    var targetRoom = W.targetRoomId ? C.roomById(d, W.targetRoomId) : null;
    var autoSplit = !targetRoom && W.map.room >= 0;
    var siteOpts = d.sites.map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.name) + '</option>'; }).join('');
    var box3 = openModal(modalHead(t('webWizTitle'))
      + (targetRoom
        ? '<div class="frow"><label>' + esc(t('webWizRoomName')) + '</label><input type="text" value="' + esc(targetRoom.name) + '" disabled></div>'
        : (autoSplit
          ? '<p class="hint">' + esc(t('elevWizRoomsDetected')) + '</p><div class="frow"><label>' + esc(t('elevAddSiteTitle')) + '</label><select class="inp" id="wzSite">' + siteOpts + '</select></div>'
          : '<div class="frow"><label>' + esc(t('webWizRoomName')) + '</label><input type="text" id="wzRoomName" value="' + esc(W.sheetName) + '"></div>'
            + '<div class="frow"><label>' + esc(t('elevAddSiteTitle')) + '</label><select class="inp" id="wzSite">' + siteOpts + '</select></div>'))
      + '<div class="frow"><label>' + esc(t('webWizTotalU')) + '</label><input type="number" id="wzTotalU" value="' + (targetRoom ? targetRoom.totalU : 48) + '" min="1"></div>'
      + '<div class="frow"><label>' + esc(t('webWizTeam')) + '</label><input type="text" id="wzTeam" value=""></div>'
      + '<div class="mfoot"><button type="button" class="btn ghost" id="wzBack2">' + esc(t('back')) + '</button>'
      + '<button type="button" class="btn" id="wzRun">' + esc(t('webWizStart')) + '</button></div>');
    box3.querySelector('#wzBack2').addEventListener('click', function () { W.step = 'map'; wizRender(); });
    box3.querySelector('#wzRun').addEventListener('click', function () {
      W.totalU = parseInt(box3.querySelector('#wzTotalU').value, 10) || 48;
      W.team = box3.querySelector('#wzTeam').value.trim();
      var siteSel = box3.querySelector('#wzSite');
      W.siteId = siteSel ? siteSel.value : (targetRoom ? targetRoom.siteId : null);
      var rn = box3.querySelector('#wzRoomName');
      W.roomName = rn ? rn.value.trim() : (targetRoom ? targetRoom.name : '');
      wizRun();
    });
  }
}
function wizRun() {
  var d = data();
  var items = C.buildItems(W.aoa, W.headerIdx + 1, W.map, W.team);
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
  if (W.targetRoomId) return C.roomById(d, W.targetRoomId);
  var name = (W.map.room >= 0 && item.roomVal) ? item.roomVal : W.roomName;
  var room = d.rooms.filter(function (r) { return r.name === name && (!W.siteId || r.siteId === W.siteId); })[0];
  if (!room) room = d.rooms.filter(function (r) { return r.name === name; })[0];
  if (!room) room = C.addRoom(d, name, '', W.totalU, '', W.siteId);
  return room;
}
function wizDecide(items) {
  var decisions = [];
  items.forEach(function (it) {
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
function wizApply(items, decisions) {
  var d = data();
  var batch = ++d.batchSeq;
  var decByItem = new Map();
  decisions.forEach(function (dc) { decByItem.set(dc.item, dc); });
  var added = 0, replaced = 0, skipped = 0;
  var touchedRooms = {};
  items.forEach(function (it) {
    var room = it._room || wizRoomFor(it);
    touchedRooms[room.id] = room;
    var rack = C.findRack(room, it.rackName) || C.addRack(room, it.rackName);
    var dc = decByItem.get(it);
    if (dc && dc.choice === 'skip') { skipped++; return; }
    if (dc && dc.kind === 'dup' && dc.choice === 'overwrite') {
      var ex = dc.existing;
      var keepDone = ex.doneAt;
      Object.assign(ex, C.normalizeDevice({
        id: ex.id, model: it.model, ru: it.ru, u: it.u, installDate: C.today(), doneAt: keepDone,
        team: it.team, port: it.port, batch: batch, eth0: it.eth0, eth1: it.eth1, bmc: it.bmc, psu1: it.psu1, psu2: it.psu2, extra: {}
      }));
      replaced++;
      return;
    }
    if (dc && dc.kind === 'occupied' && dc.choice === 'overwrite') {
      rack.devices = rack.devices.filter(function (x) { return x.id !== dc.existing.id; });
    }
    C.addDevice(d, rack, it, batch);
    added++;
  });
  Object.keys(touchedRooms).forEach(function (rid) {
    var room = touchedRooms[rid];
    C.recordSetHints(room, items.filter(function (it) { return (it._room || {}).id === rid; }));
    C.detectRackSets(room);
  });
  // retain the source workbook + map for 提取端口 (desktop elevRememberSource/Map)
  d.srcFile = W.fileName;
  d.srcSheets = wizSheetsAoa();
  if (!d.maps) d.maps = {};
  var cleanMap = {};
  Object.keys(W.map).forEach(function (k) { cleanMap[k] = W.map[k] == null ? -1 : W.map[k]; });
  d.maps[W.sheetName] = cleanMap;
  saveStore();
  closeModal();
  toast(t('webDone2', { added: added, replaced: replaced, skipped: skipped }));
  var cc = C.conflictGroups(d).length;
  if (cc) setTimeout(function () { toast(t('elevConflictTitle', { n: cc }), true); }, 600);
  W = null;
  rerender();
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
}
/* ---- 提取端口 (retained source sheets + saved maps) ---- */
function detectHeaderIdx(aoa) {
  for (var h = 0; h < Math.min(6, aoa.length); h++) {
    var gm = C.guessMap((aoa[h] || []).map(function (v) { return String(v == null ? '' : v); }), h === 1 ? aoa[0] : null);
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
    var map = (d.maps && d.maps[sheet]) ? C.emptyEpMap(d.maps[sheet]) : C.guessMap((aoa[h] || []).map(function (v) { return String(v == null ? '' : v); }), h === 1 ? aoa[0] : null);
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
function pqRecords() {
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
function pqHeadHtml(tr) {
  function epHead() { return '<th>' + esc(tr('pqColRackLoc')) + '</th><th>RU</th><th>' + esc(tr('pqColPort')) + '</th>'; }
  var h1 = '<tr class="pq-grouprow"><th rowspan="2">' + esc(tr('pqColRoom')) + '</th><th rowspan="2">' + esc(tr('pqColRackLoc')) + '</th><th rowspan="2">RU</th><th rowspan="2">' + esc(tr('pqColDevice')) + '</th>'
    + '<th colspan="3">Eth0</th><th colspan="3">Eth1</th><th colspan="3">BMC</th><th colspan="2">' + esc(tr('pqPowerName')) + '</th></tr>';
  var h2 = '<tr>' + epHead() + epHead() + epHead() + '<th>' + esc(tr('pqColRpduLoc')) + '</th><th>' + esc(tr('pqColRpduPort')) + '</th></tr>';
  return '<thead>' + h1 + h2 + '</thead>';
}
function pqRowHtml(r, cmap, interactive) {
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
  return '<tr>' + cells + '</tr>';
}
function pqTableHtml(rows, cmap, interactive, tr) {
  var body = rows.map(function (r) {
    try { return pqRowHtml(r, cmap || {}, interactive); } catch (e) {
      return '<tr><td>' + esc(r.room.name) + '</td><td>' + esc(r.rack.name) + '</td><td></td><td>' + esc(r.dev.model || '') + '</td>' + '<td></td>'.repeat(11) + '</tr>';
    }
  }).join('');
  return '<table class="pq-table">' + pqHeadHtml(tr || t) + '<tbody>' + body + '</tbody></table>';
}
function renderPortQuery() {
  var d = data();
  if (!d) { renderBoard(); return; }
  S.screen = { name: 'pq' };
  var pq = S.pq;
  var crumbs = '<div class="crumbs"><span data-nav="project" style="cursor:pointer">' + esc(proj().name) + '</span> › <b>' + esc(t('pqTitle')) + '</b></div>';
  var html = crumbs;
  if (pq.stage === 'site') {
    html += '<h3>' + esc(t('pqPickSite')) + '</h3><div class="pq-pick-grid">'
      + d.sites.map(function (site) {
        var n = d.rooms.filter(function (r) { return r.siteId === site.id; }).length;
        return '<div class="card" data-pqsite="' + esc(site.id) + '"><div class="ttl">' + esc(site.name) + '</div><div class="meta">' + esc(t('elevSiteRoomCount', { n: n })) + '</div>'
          + '<div class="toolbar" style="margin-bottom:0"><button type="button" class="btn sm" data-pqsitego="' + esc(site.id) + '">' + esc(t('webEnterRoom')) + '</button></div></div>';
      }).join('') + '</div>';
  } else if (pq.stage === 'room') {
    var site = C.siteById(d, pq.siteId);
    html += '<div class="toolbar"><button type="button" class="btn ghost sm" id="pqBackSite">' + esc(t('back')) + '</button><h3 style="margin:0">' + esc(t('pqPickRoom')) + (site ? ' · ' + esc(site.name) : '') + '</h3></div>'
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
    html += '<div class="toolbar"><button type="button" class="btn ghost sm" id="pqBackRoom">' + esc(t('back')) + '</button>'
      + '<input type="text" id="pqSearch" placeholder="' + esc(t('webSearchPortsPh')) + '" value="' + esc(pq.q || '') + '" style="flex:1;min-width:160px">'
      + '<span class="small">' + esc(t('pqCount', { n: rows.length })) + '</span>'
      + '<button type="button" class="btn" id="pqPrintBtn">' + esc(t('pqPrintPreviewBtn')) + '</button></div>'
      + '<div class="tbl-wrap" id="pqTableWrap">' + (rows.length ? pqTableHtml(rows, cmap, true) : '<p class="hint" style="padding:10px">' + esc(t('pqEmpty')) + '</p>') + '</div>';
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
    $('pqBackSite').addEventListener('click', function () { pq.stage = 'site'; renderPortQuery(); });
    function goRoom(v) { pq.roomId = v === '__all__' ? null : v; pq.stage = 'table'; renderPortQuery(); }
    $('screen').querySelectorAll('[data-pqroom]').forEach(function (card) {
      card.addEventListener('click', function (e) { if (!e.target.closest('button')) goRoom(card.getAttribute('data-pqroom')); });
      card.addEventListener('dblclick', function () { goRoom(card.getAttribute('data-pqroom')); });
    });
    $('screen').querySelectorAll('[data-pqroomgo]').forEach(function (b) {
      b.addEventListener('click', function () { goRoom(b.getAttribute('data-pqroomgo')); });
    });
  } else {
    $('pqBackRoom').addEventListener('click', function () { pq.stage = 'room'; renderPortQuery(); });
    var search = $('pqSearch');
    search.addEventListener('input', function () {
      pq.q = this.value;
      var rows2 = pqRecords();
      var wrap = $('pqTableWrap');
      wrap.innerHTML = rows2.length ? pqTableHtml(rows2, C.conflictMap(data()), true) : '<p class="hint" style="padding:10px">' + esc(t('pqEmpty')) + '</p>';
      bindPqCells(wrap);
    });
    search.focus();
    search.setSelectionRange(search.value.length, search.value.length);
    bindPqCells($('pqTableWrap'));
    $('pqPrintBtn').addEventListener('click', function () { openPqPreview(pqRecords()); });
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
  { id: 'A4P', css: 'A4 portrait', w: '210mm', label: 'A4 · Portrait' },
  { id: 'A4L', css: 'A4 landscape', w: '297mm', label: 'A4 · Landscape' },
  { id: 'LetterP', css: 'Letter portrait', w: '216mm', label: 'Letter · Portrait' }
];
function openPqPreview(rows) {
  var pv = { rows: rows, rpp: 40, paper: PQ_PAPERS[0] };
  var overlay = document.createElement('div');
  overlay.className = 'floatwin';
  overlay.style.zIndex = 96;
  document.body.appendChild(overlay);
  function render() {
    var pages = [];
    for (var i = 0; i < pv.rows.length; i += pv.rpp) pages.push(pv.rows.slice(i, i + pv.rpp));
    if (!pages.length) pages = [[]];
    var fs = pv.rpp <= 20 ? 12 : pv.rpp <= 40 ? 9.5 : 7;
    var pad = pv.rpp <= 20 ? 4 : pv.rpp <= 40 ? 2.5 : 1.2;
    var roomName = S.pq.roomId ? (C.roomById(data(), S.pq.roomId) || {}).name || '' : '';
    var pagesHtml = pages.map(function (pg, pi) {
      return '<div class="pv-page" style="width:' + pv.paper.w + '"><div class="pv-title">' + esc(pqT('pqTitle')) + (roomName ? ' · ' + esc(roomName) : '') + '</div>'
        + '<style>.pv-page .pq-table{font-size:' + fs + 'px}.pv-page .pq-table td,.pv-page .pq-table th{padding:' + pad + 'px 5px}</style>'
        + pqTableHtml(pg, {}, false, pqT)
        + '<div class="pv-foot">' + (pi + 1) + ' / ' + pages.length + '</div></div>';
    }).join('');
    overlay.innerHTML = '<div class="fw-head"><span class="fw-title">' + esc(pqT('pqTitle')) + '</span>'
      + '<label class="small">' + esc(t('webPrintLang')) + ' <select class="inp" id="pvLang">'
      + LANGS.map(function (lg) { return '<option value="' + lg + '"' + (pqLang === lg ? ' selected' : '') + '>' + esc({ zh: '中文', en: 'English', ar: 'العربية', ko: '한국어', ja: '日本語', es: 'Español' }[lg]) + '</option>'; }).join('') + '</select></label>'
      + '<label class="small">' + esc(pqT('pqRowsPerPageLabel')) + ' <select class="inp" id="pvRpp">'
      + [20, 40, 80].map(function (n) { return '<option value="' + n + '"' + (pv.rpp === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>'
      + '<label class="small">' + esc(t('webPaper')) + ' <select class="inp" id="pvPaper">'
      + PQ_PAPERS.map(function (p) { return '<option value="' + p.id + '"' + (pv.paper.id === p.id ? ' selected' : '') + '>' + p.label + '</option>'; }).join('') + '</select></label>'
      + '<button type="button" class="btn sm" id="pvPrint">' + esc(pqT('printBtn')) + '</button>'
      + '<div class="spacer"></div><button type="button" class="btn ghost sm" id="pvBack">' + esc(pqT('printBack')) + '</button></div>'
      + '<div class="fw-body" style="display:block;background:#e9ebee">' + pagesHtml + '</div>';
    overlay.querySelector('#pvBack').addEventListener('click', function () { overlay.remove(); });
    overlay.querySelector('#pvLang').addEventListener('change', function () {
      pqLang = this.value;
      try { localStorage.setItem('labelTool.web.pqLang', pqLang); } catch (e) { /* ignore */ }
      render();
    });
    overlay.querySelector('#pvRpp').addEventListener('change', function () { pv.rpp = parseInt(this.value, 10); render(); });
    overlay.querySelector('#pvPaper').addEventListener('change', function () {
      pv.paper = PQ_PAPERS.filter(function (p) { return p.id === this.value; })[0] || PQ_PAPERS[0];
      render();
    });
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
    + '<div class="toolbar">'
    + '<label class="small">' + esc(t('elevFldRoom')) + '</label>' + sel('sumRoom', f.roomId, [{ v: '', l: t('settleFilterAll') }].concat(d.rooms.map(function (r) { return { v: r.id, l: r.name }; })))
    + '<label class="small">' + esc(t('elevFldModel')) + '</label>' + sel('sumModel', f.model, [{ v: '', l: t('settleFilterAll') }].concat(models.sort().map(function (m) { return { v: m, l: m }; })))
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
    }).join('') + '</tbody></table></div>';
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
  var f = S.settleF || (S.settleF = { kind: '', u: '', model: '', room: '' });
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
    return (!f.kind || r.kind === f.kind) && (!f.u || String(r.u) === f.u) && (!f.model || r.model === f.model) && (!f.room || r.room === f.room);
  });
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
  var html = '<div class="crumbs"><span data-nav="project" style="cursor:pointer">' + esc(proj().name) + '</span> › <b>' + esc(t('settleTitle')) + '</b></div>'
    + '<p class="hint">' + esc(t('settleHint')) + '</p>'
    + '<div class="toolbar">'
    + '<label class="small">' + esc(t('settleKindLabel')) + '</label>' + sel('stKind', f.kind, [{ v: '', l: t('settleFilterAll') }, { v: 'server', l: t('settleServer') }, { v: 'switch', l: t('settleSwitch') }, { v: 'bmc', l: t('settleBmc') }])
    + '<label class="small">' + esc(t('settleUSizeLabel')) + '</label>' + sel('stU', f.u, [{ v: '', l: t('settleFilterAll') }].concat(us.map(function (u) { return { v: u, l: u + 'U' }; })))
    + '<label class="small">' + esc(t('settleModelLabel')) + '</label>' + sel('stModel', f.model, [{ v: '', l: t('settleFilterAll') }].concat(models.map(function (m) { return { v: m, l: m }; })))
    + '<label class="small">' + esc(t('settleRoomLabel')) + '</label>' + sel('stRoom', f.room, [{ v: '', l: t('settleFilterAll') }].concat(rooms.map(function (r) { return { v: r, l: r }; })))
    + '<div class="spacer"></div><button type="button" class="btn" id="stExport">' + esc(t('settleExport')) + '</button></div>'
    + '<p><b>' + esc(t('settleDoneCount', { n: rows.length })) + '</b>'
    + (groupParts.length ? '<br>' + esc(groupParts.join('；')) : '')
    + (setParts.length ? '<br>' + esc(t('settleSetSummary')) + '：' + esc(setParts.join('；')) : '') + '</p>'
    + '<div class="tbl-wrap"><table class="tbl"><thead><tr>' + head.map(function (k) { return '<th>' + esc(t(k)) + '</th>'; }).join('') + '</tr></thead><tbody>'
    + (rows.length ? rows.map(function (r) {
      return '<tr><td>' + esc(r.room) + '</td><td>' + esc(r.rack) + '</td><td>' + esc(r.ru) + '</td><td>' + esc(r.model) + '</td><td>' + esc(r.doneAt) + '</td><td>' + esc(r.set) + '</td><td>' + esc(r.kind === 'switch' ? t('settleSwitch') : r.kind === 'bmc' ? t('settleBmc') : t('settleServer')) + '</td><td>' + esc(r.u) + 'U</td></tr>';
    }).join('') : '<tr><td colspan="8" class="center" style="color:var(--muted)">' + esc(t('settleEmpty')) + '</td></tr>')
    + '</tbody></table></div>';
  $('screen').innerHTML = html;
  $('screen').querySelector('[data-nav="project"]').addEventListener('click', renderProject);
  function bind(id, fn) { var el = $(id); if (el) el.addEventListener('change', function () { fn(this); renderSettle(); }); }
  bind('stKind', function (el) { f.kind = el.value; });
  bind('stU', function (el) { f.u = el.value; });
  bind('stModel', function (el) { f.model = el.value; });
  bind('stRoom', function (el) { f.room = el.value; });
  $('stExport').addEventListener('click', exportSettleExcel);
}
function exportSettleExcel() {
  var d = data();
  var rows = S._settleRows || [];
  if (!rows.length) { toast(t('settleEmpty'), true); return; }
  var labels = ['settleColRoom', 'settleColRack', 'settleColRu', 'settleColModel', 'settleColDoneAt', 'settleColSet', 'settleColKind', 'settleColU'].map(function (k) { return t(k); });
  var aoa = [labels];
  rows.forEach(function (r) {
    aoa.push([r.room, r.rack, r.ru, r.model, r.doneAt, r.set, r.kind === 'switch' ? t('settleSwitch') : r.kind === 'bmc' ? t('settleBmc') : t('settleServer'), r.u]);
  });
  var groups = {};
  rows.forEach(function (r) { var k = settleGroupLabel(r); groups[k] = (groups[k] || 0) + 1; });
  var sumAoa = [[t('settleColKind'), t('elevColCount')], [t('settleDoneCount', { n: rows.length }), rows.length]];
  Object.keys(groups).sort().forEach(function (k) { sumAoa.push([k, groups[k]]); });
  var setAoa = [[t('settleSetSummary')]];
  C.settleSetSummary(d).forEach(function (x) { setAoa.push([x.text]); });
  ensureXLSX().then(function () {
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), t('settleSheetName'));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sumAoa), t('settleSummaryTitle'));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(setAoa), t('settleSetSummary').slice(0, 31));
    XLSX.writeFile(wb, C.datedName('settlement.xlsx'));
    toast(t('elevExcelSaved'));
  }).catch(libFail);
}
