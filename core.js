'use strict';
/* =====================================================================
   Label Tool Web — core logic (no DOM).
   Ported from the desktop Label Tool (app/app.js + app/drive-core.js)
   so the web version reads/writes the EXACT same project store and
   applies the EXACT same rules:
     - store = { activeId, projects: [{ id, name, data }] }
     - data  = { rooms, sites, lib, batchSeq, maps, srcFile, srcSheets }
     - power-conflict key = full physical endpoint (feed rack | RPDU | port)
   Works in the browser (window.LTCore) and in Node (module.exports).
   ===================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LTCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {

  /* ---------------- generic utils ---------------- */
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function now() { var d = new Date(); return today() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function uid() { return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  /* 导出文件名规则：MM_DD_YYYY 前缀 */
  function datedName(descriptor) {
    var d = new Date();
    return pad2(d.getMonth() + 1) + '_' + pad2(d.getDate()) + '_' + d.getFullYear() + ' ' + descriptor;
  }

  /* ---------------- Drive constants + sync decisions (desktop drive-core.js) ---------------- */
  var DRIVE_FOLDER_NAME = 'LabelTool';
  var DRIVE_FILE_NAME = 'LabelTool 项目数据.json';
  var SYNC_STATUS = {
    NOT_CONNECTED: 'not-connected', SYNCED: 'synced', SYNCING: 'syncing',
    OFFLINE: 'offline-pending', REAUTH: 'reauth-needed', ERROR: 'error'
  };
  function hashContent(str) {
    var s = String(str == null ? '' : str), h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  /* Split-file content hash EXCLUDING savedAt: splitStore stamps savedAt=now
     on every serialization, so hashing the raw JSON made every file look
     locally-changed on every sync; the side syncing last then overwrote all
     room files (clobbering board batchStatus dragged on the other side). */
  function splitHash(json) {
    if (!json || typeof json !== 'object') return hashContent(JSON.stringify(json));
    var copy = {};
    Object.keys(json).forEach(function (k) { if (k !== 'savedAt') copy[k] = json[k]; });
    return hashContent(JSON.stringify(copy));
  }

  /* Room-doc conflict merge: when both sides changed the same room file,
     whole-file winner-takes-all loses the loser's board status / floor plan
     (localModifiedAt is bumped by trivial auto-saves like floor-plan cell
     backfill on room open, so the stale side often "wins"). Merge instead:
     racks/devices from the winner, but batchStatus/batchInstaller/settledAt/
     batchTeamNote are unioned (a key present on only one side survives; both
     present and differing -> winner), and floorPlan survives if either side
     has one (both present and differing -> winner). */
  function mergeRoomDocJson(local, remote, winner) {
    if (!local || !remote || local.kind !== 'lt-split-room' || remote.kind !== 'lt-split-room') return null;
    var win = winner === 'remote' ? remote : local;
    var lose = winner === 'remote' ? local : remote;
    var out = clone(win);
    ['batchStatus', 'batchInstaller', 'settledAt', 'batchTeamNote'].forEach(function (k) {
      var merged = clone(lose[k] || {});
      Object.keys(win[k] || {}).forEach(function (key) { merged[key] = win[k][key]; });
      out[k] = merged;
    });
    var winFp = win.room && win.room.floorPlan, loseFp = lose.room && lose.room.floorPlan;
    if (!winFp && loseFp && out.room) out.room.floorPlan = clone(loseFp);
    return out;
  }
  function decideSync(input) {
    if (!input || !input.connected) return { action: 'none', winner: null };
    var localChanged = input.lastSyncHash == null || input.localHash !== input.lastSyncHash;
    if (input.remoteModifiedAt == null) return { action: 'push', winner: null };
    var remoteChanged = input.lastSyncRemoteModifiedAt == null || input.remoteModifiedAt !== input.lastSyncRemoteModifiedAt;
    if (localChanged && remoteChanged) {
      var winner = (input.localModifiedAt || 0) >= (input.remoteModifiedAt || 0) ? 'local' : 'remote';
      return { action: 'conflict', winner: winner };
    }
    if (localChanged) return { action: 'push', winner: null };
    if (remoteChanged) return { action: 'pull', winner: null };
    return { action: 'none', winner: null };
  }
  function conflictCopyName(baseName, date) {
    var d = (date instanceof Date) ? date : new Date(date || Date.now());
    var stamp = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + pad2(d.getMinutes());
    var name = String(baseName || DRIVE_FILE_NAME);
    var dot = name.lastIndexOf('.');
    var stem = dot > 0 ? name.slice(0, dot) : name;
    var ext = dot > 0 ? name.slice(dot) : '';
    return stem + '（冲突副本 ' + stamp + '）' + ext;
  }
  function nextRetryDelay(attempt) {
    var n = Math.max(0, parseInt(attempt, 10) || 0);
    return Math.min(30000 * Math.pow(2, n), 600000);
  }
  function classifyAuthError(err) {
    var msg = String((err && (err.error || err.message)) || err || '');
    if (msg.indexOf('invalid_grant') >= 0 || msg.indexOf('Token has been expired or revoked') >= 0 || msg.indexOf('401') >= 0) return 'reauth';
    return 'offline';
  }

  /* ---------------- project store (desktop proj* / elevNormalize) ---------------- */
  function emptyData() { return { rooms: [], lib: [], batchSeq: 0, maps: {}, srcFile: '', srcSheets: {} }; }

  function cleanExtra(x) {
    var out = {};
    if (x && typeof x === 'object') Object.keys(x).forEach(function (k) {
      var name = String(k).trim(), v = String(x[k] == null ? '' : x[k]).trim();
      if (name && v) out[name] = v;
    });
    return out;
  }
  function normalizeDevice(d) {
    d = d || {};
    var out = {
      id: d.id || uid(), model: String(d.model == null ? '' : d.model),
      ru: parseInt(d.ru, 10) || 1, u: Math.max(1, parseInt(d.u, 10) || 1),
      installDate: String(d.installDate || ''), doneAt: String(d.doneAt || ''),
      team: String(d.team || ''), port: String(d.port || ''), batch: d.batch | 0,
      eth0: String(d.eth0 || ''), eth1: String(d.eth1 || ''), bmc: String(d.bmc || ''),
      psu1: String(d.psu1 || ''), psu2: String(d.psu2 || ''),
      extra: cleanExtra(d.extra)
    };
    Object.keys(d).forEach(function (k) {
      if (/^psu\d+$/.test(k) && !(k in out)) out[k] = String(d[k] || '');
    });
    return out;
  }
  var DEFAULT_SITE_NAME = '默认机房';
  function normalizeData(d, defaultSiteName) {
    var defSite = defaultSiteName || DEFAULT_SITE_NAME;
    var out = { rooms: [], sites: [], lib: [], batchSeq: (d && d.batchSeq) | 0 };
    var hasSites = !!(d && Array.isArray(d.sites) && d.sites.length);
    var siteByName = {}, siteIds = {};
    function siteFor(name) {
      if (!siteByName[name]) { var st = { id: uid(), name: name }; siteByName[name] = st; out.sites.push(st); }
      return siteByName[name];
    }
    if (hasSites) {
      d.sites.forEach(function (st) {
        if (!st || st.name == null) return;
        var s2 = { id: st.id || uid(), name: String(st.name) };
        out.sites.push(s2); siteByName[s2.name] = s2; siteIds[s2.id] = s2;
      });
    }
    var def = null;
    ((d && d.rooms) || []).forEach(function (r) {
      var room = {
        id: r.id || uid(), name: String(r.name || ''), loc: String(r.loc || ''),
        rackSet: String(r.rackSet || ''), totalU: Math.max(1, parseInt(r.totalU, 10) || 48), racks: [],
        sets: [], setHints: {}, batchStatus: {}
      };
      room.batchTeamNote = {};
      if (r.batchTeamNote && typeof r.batchTeamNote === 'object') {
        Object.keys(r.batchTeamNote).forEach(function (k) {
          var v = String(r.batchTeamNote[k] || '').trim();
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v) room.batchTeamNote[k] = v;
        });
      }
      room.settledAt = {};
      if (r.settledAt && typeof r.settledAt === 'object') {
        Object.keys(r.settledAt).forEach(function (k) {
          var v = String(r.settledAt[k] || '').trim();
          if (/^\d{4}-\d{2}$/.test(k) && v) room.settledAt[k] = v;
        });
      }
      room.batchInstaller = {};
      if (r.batchInstaller && typeof r.batchInstaller === 'object') {
        Object.keys(r.batchInstaller).forEach(function (k) {
          var v = String(r.batchInstaller[k] || '').trim();
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v) room.batchInstaller[k] = v;
        });
      }
      if (r.batchStatus && typeof r.batchStatus === 'object') {
        Object.keys(r.batchStatus).forEach(function (k) {
          var v = String(r.batchStatus[k] || '');
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && ['backlog','ready','progress','review','done'].indexOf(v) >= 0) room.batchStatus[k] = v;
        });
      }
      (r.racks || []).forEach(function (rk) {
        room.racks.push({ name: String(rk.name || ''), devices: (rk.devices || []).map(normalizeDevice) });
      });
      if (Array.isArray(r.sets)) {
        r.sets.forEach(function (st) {
          if (!st || !Array.isArray(st.members)) return;
          var members = st.members.map(function (x) { return String(x); }).filter(function (nm) {
            return room.racks.some(function (rk) { return rk.name === nm; });
          });
          if (members.length) {
            var st2 = { id: st.id || uid(), label: String(st.label || (members.length + 'RS')), size: Math.max(1, parseInt(st.size, 10) || members.length), members: members };
            /* Shikra AOC/BMC marks ride on the set (rack + RU per marked rack). */
            if (st.installDate) st2.installDate = String(st.installDate);
            ['aoc', 'bmc'].forEach(function (k) {
              if (Array.isArray(st[k])) {
                st2[k] = st[k].filter(function (e) { return e && e.rack; }).map(function (e) {
                  return { rack: String(e.rack), ru: Math.max(1, parseInt(e.ru, 10) || 1) };
                });
              }
            });
            room.sets.push(st2);
          }
        });
      }
      /* Floor plan (web): grid size, door, per-cell types, linked row pairs. */
      if (r.floorPlan && typeof r.floorPlan === 'object') {
        var fp = r.floorPlan;
        var fpCols = Math.max(1, Math.min(100, parseInt(fp.cols, 10) || 0));
        var fpRows = Math.max(1, Math.min(100, parseInt(fp.rows, 10) || 0));
        if (fpCols && fpRows) {
          var plan = { cols: fpCols, rows: fpRows, door: { wall: 'bottom', pos: 0.28 }, cells: {}, links: [], flipX: !!fp.flipX };
          if (fp.door && ['bottom', 'top', 'left', 'right'].indexOf(fp.door.wall) >= 0) plan.door.wall = fp.door.wall;
          if (fp.door && isFinite(parseFloat(fp.door.pos))) plan.door.pos = Math.max(0, Math.min(1, parseFloat(fp.door.pos)));
          /* Plans saved before v20261208c named rows past Z as [ \\ ] ^ _ ` a...
             (charCode 65+row). Rename those cells/links to AA, AB, ... */
          function fpFixRowName(name) {
            var m = /^(.)(\d*)$/.exec(String(name || ''));
            if (!m) return String(name || '');
            var code = m[1].charCodeAt(0);
            if (code >= 91 && code <= 122) return fpRowLetter(code - 65) + m[2];
            return String(name || '');
          }
          if (fp.cells && typeof fp.cells === 'object') Object.keys(fp.cells).forEach(function (k) {
            if (FP_TYPES.indexOf(fp.cells[k]) >= 0) plan.cells[fpFixRowName(k)] = fp.cells[k];
          });
          if (Array.isArray(fp.links)) fp.links.forEach(function (pr) {
            if (Array.isArray(pr) && pr.length === 2) {
              var la = fpFixRowName(pr[0]), lb = fpFixRowName(pr[1]);
              if (la && lb && la !== lb) plan.links.push([la, lb]);
            }
          });
          room.floorPlan = plan;
        }
      }
      if (r.setHints && typeof r.setHints === 'object') {
        Object.keys(r.setHints).forEach(function (k) { var v = String(r.setHints[k] || '').trim(); if (v) room.setHints[k] = v; });
      }
      if (hasSites) {
        room.siteId = (r.siteId && siteIds[r.siteId]) ? r.siteId : (out.sites[0] ? out.sites[0].id : null);
      } else if (room.loc && room.name && room.loc !== room.name) {
        room.siteId = siteFor(room.name).id;
        room.name = room.loc; room.loc = '';
      } else {
        if (!def) def = siteFor(defSite);
        room.siteId = def.id;
      }
      out.rooms.push(room);
    });
    if (!out.sites.length) out.sites.push({ id: uid(), name: defSite });
    out.rooms.forEach(function (room) { if (!room.siteId) room.siteId = out.sites[0].id; });
    ((d && d.lib) || []).forEach(function (e) {
      if (e && e.model) {
        var le = { model: String(e.model), u: Math.max(1, parseInt(e.u, 10) || 1), src: String(e.src || 'manual') };
        if (e.type) le.type = String(e.type);
        out.lib.push(le);
      }
    });
    out.srcFile = String((d && d.srcFile) || '');
    out.srcSheets = {};
    if (d && d.srcSheets && typeof d.srcSheets === 'object') {
      Object.keys(d.srcSheets).forEach(function (k) { if (Array.isArray(d.srcSheets[k])) out.srcSheets[k] = d.srcSheets[k]; });
    }
    out.maps = {};
    if (d && d.maps && typeof d.maps === 'object') {
      Object.keys(d.maps).forEach(function (k) {
        var m = d.maps[k];
        if (!m || typeof m !== 'object') return;
        var clean = {};
        Object.keys(m).forEach(function (slot) { var v = parseInt(m[slot], 10); clean[slot] = isNaN(v) ? -1 : v; });
        out.maps[k] = clean;
      });
    }
    return out;
  }
  /* Validate + normalize a parsed Drive/local file into a store (desktop projLoadStore rules). */
  function normalizeStore(s, defaultProjectName, defaultSiteName) {
    if (!s || !Array.isArray(s.projects)) return null;
    var list = s.projects.filter(function (p) { return p && typeof p.id === 'string' && p.id && p.data && typeof p.data === 'object'; });
    if (!list.length) return null;
    list.forEach(function (p) {
      p.name = String(p.name == null ? '' : p.name);
      p.data = normalizeData(p.data, defaultSiteName);
      if (['backlog', 'ready', 'progress', 'review', 'done'].indexOf(p.boardStatus) < 0) p.boardStatus = 'backlog';
      p.teamName = String(p.teamName == null ? '' : p.teamName);
    });
    var activeId = s.activeId;
    if (!list.some(function (p) { return p.id === activeId; })) activeId = list[0].id;
    return { activeId: activeId, projects: list };
  }
  function isStoreJson(text) {
    try { var s = JSON.parse(text); return !!(s && Array.isArray(s.projects) && s.projects.some(function (p) { return p && typeof p.id === 'string' && p.data && typeof p.data === 'object'; })); }
    catch (e) { return false; }
  }
  function projectSummary(data) {
    var rooms = (data && Array.isArray(data.rooms)) ? data.rooms.length : 0;
    var racks = 0, devices = 0, done = 0, sites = (data && Array.isArray(data.sites)) ? data.sites.length : 0;
    ((data && data.rooms) || []).forEach(function (r) {
      racks += (r.racks || []).length;
      (r.racks || []).forEach(function (rk) { (rk.devices || []).forEach(function (d) { devices++; if (d.doneAt) done++; }); });
    });
    return { sites: sites, rooms: rooms, racks: racks, devices: devices, done: done };
  }

  /* ---------------- data helpers (operate on a normalized data object) ---------------- */
  function ensureSites(data) {
    if (!Array.isArray(data.sites)) data.sites = [];
    if (!data.sites.length) data.sites.push({ id: uid(), name: DEFAULT_SITE_NAME });
    return data.sites[0];
  }
  function siteById(data, id) {
    if (!data || !Array.isArray(data.sites)) return null;
    for (var i = 0; i < data.sites.length; i++) if (data.sites[i].id === id) return data.sites[i];
    return null;
  }
  function roomById(data, id) {
    for (var i = 0; i < data.rooms.length; i++) if (data.rooms[i].id === id) return data.rooms[i];
    return null;
  }
  function roomStats(room) {
    var devices = 0, used = 0;
    room.racks.forEach(function (rk) { rk.devices.forEach(function (d) { devices++; used += d.u; }); });
    var total = room.totalU * room.racks.length;
    return { racks: room.racks.length, devices: devices, used: used, total: total, pct: total ? Math.round(used / total * 100) : 0 };
  }
  function findRack(room, name) {
    for (var i = 0; i < room.racks.length; i++) if (room.racks[i].name === name) return room.racks[i];
    return null;
  }
  function findDevice(data, devId) {
    var found = null;
    data.rooms.forEach(function (room) {
      room.racks.forEach(function (rack) {
        rack.devices.forEach(function (dev) { if (dev.id === devId) found = { room: room, rack: rack, dev: dev }; });
      });
    });
    return found;
  }
  function overlap(rack, ru, u, ignoreId) {
    var top = ru + u - 1;
    for (var i = 0; i < rack.devices.length; i++) {
      var d = rack.devices[i];
      if (ignoreId && d.id === ignoreId) continue;
      if (ru <= d.ru + d.u - 1 && d.ru <= top) return d;
    }
    return null;
  }
  function exactDup(rack, ru, model) {
    for (var i = 0; i < rack.devices.length; i++) {
      var d = rack.devices[i];
      if (d.ru === ru && d.model === model) return d;
    }
    return null;
  }
  function libU(data, model) {
    for (var i = 0; i < data.lib.length; i++) if (data.lib[i].model === model) return data.lib[i].u;
    return null;
  }
  function libRemember(data, model, u, src, type) {
    model = String(model || '').trim(); u = parseInt(u, 10);
    if (!model || !(u >= 1)) return;
    type = String(type || '').trim();
    for (var i = 0; i < data.lib.length; i++) {
      if (data.lib[i].model === model) {
        data.lib[i].u = u; data.lib[i].src = src || 'manual';
        if (type) data.lib[i].type = type;
        return;
      }
    }
    var e = { model: model, u: u, src: src || 'manual' };
    if (type) e.type = type;
    data.lib.push(e);
  }
  function libType(data, model) {
    for (var i = 0; i < (data.lib || []).length; i++) if (data.lib[i].model === model) return String(data.lib[i].type || '');
    return '';
  }
  function addRoom(data, name, loc, totalU, rackSet, siteId) {
    var first = ensureSites(data);
    var sid = siteId || (first && first.id);
    if (!siteById(data, sid)) sid = first ? first.id : null;
    var room = { id: uid(), name: String(name || '').trim(), loc: String(loc || ''), rackSet: String(rackSet || ''), totalU: Math.max(1, parseInt(totalU, 10) || 48), racks: [], sets: [], setHints: {}, batchStatus: {}, batchInstaller: {}, settledAt: {}, batchTeamNote: {}, siteId: sid };
    data.rooms.push(room);
    return room;
  }
  /* Parse add-rack input: single names, ranges (N1-N15), comma/space lists.
     Returns {names:[...]} normalized zero-padded, or {error:true}. */
  function parseRackInput(input) {
    var parts = String(input || '').split(/[,，\s]+/).filter(Boolean);
    if (!parts.length) return { error: true };
    var names = [], seen = {};
    for (var i = 0; i < parts.length; i++) {
      var m = /^([A-Za-z]+)(\d+)\s*-\s*([A-Za-z]*)(\d+)$/.exec(parts[i]);
      if (m) {
        var row = m[1].toUpperCase();
        if (m[3] && m[3].toUpperCase() !== row) return { error: true };
        var a = parseInt(m[2], 10), b = parseInt(m[4], 10);
        if (!(a >= 1 && b >= a && b - a < 500)) return { error: true };
        for (var n = a; n <= b; n++) {
          var nm = row + (n < 10 ? '0' + n : '' + n);
          if (!seen[nm]) { seen[nm] = 1; names.push(nm); }
        }
      } else {
        var s2 = /^([A-Za-z]+)(\d+)$/.exec(parts[i]);
        if (!s2) return { error: true };
        var num = parseInt(s2[2], 10);
        var nm2 = s2[1].toUpperCase() + (num < 10 ? '0' + num : '' + num);
        if (!seen[nm2]) { seen[nm2] = 1; names.push(nm2); }
      }
    }
    return { names: names };
  }
  function addRack(room, name) {
    name = String(name || '').trim();
    if (!name || findRack(room, name)) return null;
    var rack = { name: name, devices: [] };
    room.racks.push(rack);
    return rack;
  }
  function addDevice(data, rack, fields, batch) {
    var dev = normalizeDevice({
      model: fields.model, ru: fields.ru, u: fields.u,
      installDate: today(), doneAt: '', team: fields.team || '', port: fields.port || '', batch: batch || 0,
      eth0: fields.eth0 || '', eth1: fields.eth1 || '', bmc: fields.bmc || '',
      psu1: fields.psu1 || '', psu2: fields.psu2 || '', extra: fields.extra || {}
    });
    ['psu3','psu4','psu5','psu6'].forEach(function (k) { if (fields[k]) dev[k] = fields[k]; });
    rack.devices.push(dev);
    return dev;
  }
  function allRecords(data) {
    var out = [];
    data.rooms.forEach(function (room) {
      room.racks.forEach(function (rack) {
        rack.devices.forEach(function (dev) { out.push({ room: room, rack: rack, dev: dev }); });
      });
    });
    out.sort(function (a, b) {
      if (a.dev.installDate !== b.dev.installDate) return a.dev.installDate < b.dev.installDate ? 1 : -1;
      return 0;
    });
    return out;
  }
  function segments(room, rack) {
    var sorted = rack.devices.slice().sort(function (a, b) { return (b.ru + b.u) - (a.ru + a.u); });
    var segs = [], cursor = room.totalU + 1;
    sorted.forEach(function (dev) {
      var top = dev.ru + dev.u - 1;
      if (top < cursor - 1) segs.push({ blank: true, from: top + 1, to: cursor - 1 });
      segs.push({ blank: false, dev: dev });
      cursor = dev.ru;
    });
    if (cursor > 1) segs.push({ blank: true, from: 1, to: cursor - 1 });
    return segs;
  }
  function isNew(data, dev) { return data.batchSeq > 0 && dev.batch === data.batchSeq; }

  /* ---------------- endpoint parsing / conflicts (desktop, verbatim rules) ---------------- */
  var EP_TYPES = ['eth0', 'eth1', 'bmc'];
  var CONN_FIELDS = ['eth0', 'eth1', 'bmc'];
  function endpointNorm(s) {
    var raw = String(s || '').trim();
    if (!raw) return '';
    var parts = raw.split('·').map(function (p) { return p.trim().toUpperCase().replace(/\s+/g, ''); }).filter(Boolean);
    if (!parts.length) return '';
    var ru = '', port = '';
    parts.forEach(function (p) {
      var m;
      if ((m = /^RU(\d+)$/.exec(p))) ru = m[1];
      else if ((m = /^P(\d+)$/.exec(p))) port = m[1];
    });
    if (ru && port) return parts[0] + '|' + ru + '|' + port;
    return parts.join('·');
  }
  function psuParse(s) {
    var raw = String(s || '').trim();
    var out = { feedRack: '', rpdu: '', port: '' };
    if (!raw) return out;
    var parts = raw.split('·').map(function (p) { return p.trim().toUpperCase().replace(/\s+/g, ''); }).filter(Boolean);
    parts.forEach(function (p) {
      var m;
      if ((m = /^RPDU(\d+)$/.exec(p))) out.rpdu = m[1];
      else if ((m = /^P(\d+)$/.exec(p))) out.port = m[1];
      else if ((m = /^RPDU(.+)$/.exec(p))) { if (!out.feedRack) out.feedRack = m[1]; }
      else if (/^\d+$/.test(p)) { /* 纯数字不当机柜 */ }
      else if (!out.feedRack) out.feedRack = p;
    });
    return out;
  }
  function psuKey(rec, s) {
    var p = psuParse(s);
    if (!p.rpdu && !p.port) return '';
    var rack = (p.rpdu && p.feedRack) ? p.feedRack : (rec.rack ? rec.rack.name : '');
    return rack + '|R' + (p.rpdu || '') + '|P' + (p.port || '');
  }
  function devPsuFields(dev) {
    var fields = ['psu1', 'psu2'];
    if (dev) Object.keys(dev).forEach(function (k) {
      if (/^psu\d+$/.test(k) && fields.indexOf(k) < 0) fields.push(k);
    });
    return fields.sort(function (a, b) { return parseInt(a.slice(3), 10) - parseInt(b.slice(3), 10); });
  }
  function psuFieldName(field) { return 'PSU' + (parseInt(field.slice(3), 10) - 1); }
  function conflictGroups(data) {
    var byKey = {};
    function add(rec, type, field, ep, key) {
      if (!key) return;
      var k = (rec.room ? rec.room.id : '') + '|' + type + '|' + key;
      (byKey[k] = byKey[k] || []).push({ rec: rec, type: type, field: field, ep: ep });
    }
    allRecords(data).forEach(function (r) {
      EP_TYPES.forEach(function (f) {
        add(r, f, f, String(r.dev[f] || '').trim(), endpointNorm(r.dev[f]));
      });
      devPsuFields(r.dev).forEach(function (f) {
        add(r, 'psu', f, String(r.dev[f] || '').trim(), psuKey(r, r.dev[f]));
      });
    });
    return Object.keys(byKey).map(function (key) { return byKey[key]; }).filter(function (g) {
      var ids = {};
      g.forEach(function (e) { ids[e.rec.dev.id] = 1; });
      return Object.keys(ids).length >= 2;
    });
  }
  function conflictMap(data) {
    var out = {};
    conflictGroups(data).forEach(function (g) {
      g.forEach(function (entry) {
        var others = [];
        g.forEach(function (x) {
          var oid = x.rec.dev.id;
          if (oid !== entry.rec.dev.id && others.indexOf(oid) < 0) others.push(oid);
        });
        if (!others.length) return;
        var slot = (out[entry.rec.dev.id] = out[entry.rec.dev.id] || {});
        var cur = slot[entry.field] || [];
        others.forEach(function (oid) { if (cur.indexOf(oid) < 0) cur.push(oid); });
        slot[entry.field] = cur;
      });
    });
    return out;
  }
  function roomConflictCount(data, room) {
    if (!room) return 0;
    return conflictGroups(data).filter(function (g) {
      return g.some(function (e) { return e.rec.room && e.rec.room.id === room.id; });
    }).length;
  }
  function parseEndpointRu(s) {
    var m = /RU\s*-?\s*(\d+)/i.exec(String(s || ''));
    return m ? parseInt(m[1], 10) : null;
  }
  function parseEndpointFull(s) {
    try {
      var str = String(s == null ? '' : s).trim();
      if (!str) return { rack: '', ru: '', port: '' };
      var parts = str.split(/\s*·\s*/);
      var ru = parseEndpointRu(str);
      var port = '';
      for (var i = parts.length - 1; i >= 0; i--) {
        var m = /^P\s*-?\s*(\d+)$/i.exec(parts[i].trim());
        if (m) { port = 'P' + m[1]; break; }
      }
      return { rack: parts[0].trim(), ru: ru == null ? '' : String(ru), port: port };
    } catch (e) {
      return { rack: String(s == null ? '' : s).trim(), ru: '', port: '' };
    }
  }
  function psuLocPort(s) {
    var str = String(s || '').trim();
    if (!str) return null;
    var m = /P\s*-?\s*(\d+)\s*$/i.exec(str);
    if (!m) return { loc: str, port: '' };
    var loc = str.slice(0, m.index).replace(/[\s·\-]+$/, '').trim();
    return { loc: loc, port: 'P' + m[1] };
  }
  /* PSU 显示标签：PSU{n} | {字母}-{port}（A=RPDU1, B=RPDU2…），与桌面 elevDevPsuTags 同口径 */
  function devPsuTags(dev) {
    var tags = [];
    devPsuFields(dev).forEach(function (f) {
      var lp = psuLocPort(dev[f]);
      if (!lp) return;
      var p = psuParse(dev[f]);
      var letter = p.rpdu ? String.fromCharCode(64 + Math.min(26, parseInt(p.rpdu, 10) || 1)) : '';
      var txt = psuFieldName(f) + ' | ' + (letter ? letter + '-' : '') + (lp.port || '');
      tags.push({ text: txt, rack: p.feedRack || '' });
    });
    return tags;
  }

  /* ---------------- Rack Sets (desktop elevDetectRackSets) ---------------- */
  function parseSetSize(v) {
    var m = String(v == null ? '' : v).match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
  }
  function setOfRack(room, rackName) {
    if (!room || !room.sets) return null;
    for (var i = 0; i < room.sets.length; i++) {
      if (room.sets[i].members.indexOf(rackName) >= 0) return room.sets[i];
    }
    return null;
  }
  function recordSetHints(room, items) {
    if (!room || !items) return;
    if (!room.setHints) room.setHints = {};
    var names = {};
    room.racks.forEach(function (rk) { names[rk.name] = true; });
    items.forEach(function (it) {
      var v = String(it.setVal || '').trim();
      if (v && it.rackName && names[it.rackName]) room.setHints[it.rackName] = v;
    });
  }
  function detectRackSets(room) {
    if (!room || !room.racks) return 0;
    if (!Array.isArray(room.sets)) room.sets = [];
    var grouped = {};
    room.sets.forEach(function (st) { st.members.forEach(function (mn) { grouped[mn] = true; }); });
    var byKey = {};
    room.racks.forEach(function (rk) {
      if (grouped[rk.name]) return;
      var ups = {};
      rk.devices.forEach(function (dev) {
        CONN_FIELDS.forEach(function (f) {
          var s2 = String(dev[f] || '').trim();
          if (!s2) return;
          var target = s2.split(' · ')[0].trim();
          if (target) ups[target] = true;
        });
      });
      var sig = Object.keys(ups).sort().join(',');
      if (!sig) return;
      var hint = parseSetSize(room.setHints ? room.setHints[rk.name] : '');
      var key = hint + '|' + sig;
      (byKey[key] = byKey[key] || []).push(rk.name);
    });
    var added = 0;
    Object.keys(byKey).forEach(function (key) {
      var members = byKey[key];
      if (members.length < 2) return;
      var hint = parseInt(key.split('|')[0], 10) || 0;
      var size = hint || members.length;
      room.sets.push({ id: uid(), label: size + 'RS', size: size, members: members.slice() });
      added++;
    });
    return added;
  }

  /* ---------------- quantity summary (desktop elevSummaryFrom) ---------------- */
  function summaryFrom(data, records) {
    var byModel = {}, tot = { rooms: 0, racks: 0, devices: 0, used: 0, cap: 0, done: 0, undone: 0 };
    tot.rooms = data.rooms.length;
    data.rooms.forEach(function (room) { tot.racks += room.racks.length; tot.cap += room.totalU * room.racks.length; });
    records.forEach(function (r) {
      var dev = r.dev;
      tot.devices++; tot.used += dev.u;
      var done = !!dev.doneAt;
      if (done) tot.done++; else tot.undone++;
      var b = byModel[dev.model];
      if (!b) b = byModel[dev.model] = { model: dev.model, n: 0, done: 0, undone: 0, uEach: dev.u, usedU: 0, where: {} };
      b.n++; if (done) b.done++; else b.undone++;
      b.usedU += dev.u; b.where[r.room.name + ' ' + r.rack.name] = true;
    });
    var rows = Object.keys(byModel).sort().map(function (k) { return byModel[k]; });
    return { totals: tot, byModel: rows };
  }

  /* ---------------- settlement (desktop elevSettle*) ---------------- */
  function settleKind(dev) {
    var m = String(dev.model || '').toLowerCase();
    if (/switch/.test(m) || /^(dcs|ncs|msn|sn|ce|cloudengine|arista)/.test(m)) return 'switch';
    if (/bmc/.test(m)) return 'bmc';
    return 'server';
  }
  function settleRows(data) {
    var rows = [];
    data.rooms.forEach(function (room) {
      room.racks.forEach(function (rk) {
        var st = setOfRack(room, rk.name);
        rk.devices.forEach(function (dev) {
          if (!dev.doneAt) return;
          rows.push({ room: room.name, rack: rk.name, ru: dev.ru, model: dev.model, doneAt: dev.doneAt, set: st ? st.label : '', u: dev.u || '', kind: settleKind(dev), installDate: dev.installDate || '' });
        });
      });
    });
    rows.sort(function (a, b) {
      if (a.room !== b.room) return a.room < b.room ? -1 : 1;
      if (a.rack !== b.rack) return a.rack < b.rack ? -1 : 1;
      return a.ru - b.ru;
    });
    return rows;
  }
  function settleSetSummary(data) {
    var bySize = {};
    data.rooms.forEach(function (room) { (room.sets || []).forEach(function (st) { bySize[st.label] = (bySize[st.label] || 0) + 1; }); });
    return Object.keys(bySize).sort(function (a, b) { return parseInt(b, 10) - parseInt(a, 10); }).map(function (label) {
      var n = bySize[label];
      var list = []; for (var i = 0; i < n; i++) list.push(label);
      return { label: label, n: n, text: list.join('、') + '（' + n + '个' + label + '）' };
    });
  }

  /* ---------------- import: endpoint composition (desktop elevCompose*) ---------------- */
  function composeEndpoint(cell, m, ep) {
    var parts = [];
    var rk = cell(m[ep + 'Rack']), ru = cell(m[ep + 'Ru']), pt = cell(m[ep + 'Port']);
    if (rk) parts.push(rk);
    if (ru) parts.push(/^\d+$/.test(ru) ? 'RU' + ru : ru);
    if (pt) parts.push(/^\d+$/.test(pt) ? 'P' + pt : pt);
    return parts.join(' · ');
  }
  function composePsu(cell, m, feed) {
    var parts = [];
    var rk = cell(m[feed + 'Rack']), rp = cell(m[feed + 'Rpdu']), pt = cell(m[feed + 'Port']);
    if (rk) parts.push(rk);
    if (rp) parts.push(/^rpdu/i.test(rp) ? rp : 'RPDU' + rp);
    if (pt) parts.push(/^\d+$/.test(pt) ? 'P' + pt : pt);
    return parts.join(' · ');
  }
  function emptyEpMap(base) {
    var m = {};
    Object.keys(base || {}).forEach(function (k) { m[k] = base[k]; });
    ['eth0', 'eth1', 'bmc'].forEach(function (ep) { ['Rack', 'Ru', 'Port'].forEach(function (p) { m[ep + p] = -1; }); });
    ['psu1', 'psu2', 'psu3', 'psu4', 'psu5', 'psu6'].forEach(function (f) { ['Rack', 'Rpdu', 'Port'].forEach(function (p) { m[f + p] = -1; }); });
    return m;
  }
  /* A saved import mapping applied in full: every slot the saved map binds
     (base AND endpoint/PSU slots) survives; slots it lacks stay -1.
     emptyEpMap(saved) must NOT be used for this — it force-clears the
     endpoint slots, which made recognized formats show all ports unbound. */
  function fullEpMap(saved) {
    var m = emptyEpMap({ rack: -1, ru: -1, model: -1, height: -1, room: -1, set: -1 });
    Object.keys(saved || {}).forEach(function (k) { var v = parseInt(saved[k], 10); m[k] = isNaN(v) ? -1 : v; });
    return m;
  }
  /* 按表头名猜列映射（桌面自动识别的简化同口径版：包含匹配） */
  /* Column auto-detection: a faithful port of the desktop's elevAutoMap
     (desktop app.js). Base slots are claimed in order rack/ru/model/height/
     room/set, each column used at most once, rack never takes a 'set' column.
     Endpoint/PSU segments are found via per-column context = the group row
     above the header row (merged cells carried right) + the header itself.
     Two narrow extensions over the desktop patterns, both from the user's
     real Port Map files (SC4S1 / M94 / Nov_12 shapes):
       - the height column may be headed just "Ht" (letters-only match);
       - a "Set Size" column binds the set slot ONLY when the group row
         labels its segment "Group" (the real Port Map shape). A bare
         "Set Size" header with no group row still stays unbound, exactly
         like the desktop (see the parity test in tests/test-core.js). */
  /* Format-library fingerprint of a sheet's two header rows (group row +
     header row): entries "group|header" per column (raw cell values, no
     merged-cell carry), trailing empty columns dropped, joined with '\n',
     FNV-1a 64-bit over UTF-8. Identical algorithm to Rocky's Python
     format library (~/workspace/format-library/fingerprint.py) so a format
     saved in either place is recognized in both. Saved import mappings are
     stored in data.maps under 'fp:' + this fingerprint. */
  function mapFingerprint(headers, groupRow) {
    var n = Math.max(headers ? headers.length : 0, groupRow ? groupRow.length : 0);
    var entries = [];
    for (var i = 0; i < n; i++) {
      var g = groupRow && groupRow[i] != null ? String(groupRow[i]).trim() : '';
      var h = headers && headers[i] != null ? String(headers[i]).trim() : '';
      entries.push(g + '|' + h);
    }
    while (entries.length && entries[entries.length - 1] === '|') entries.pop();
    var raw = entries.join('\n');
    var bytes = [];
    for (var j = 0; j < raw.length; j++) {
      var cp = raw.codePointAt(j);
      if (cp > 0xffff) j++;
      if (cp < 0x80) bytes.push(cp);
      else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
    var hash = 0xcbf29ce484222325n, prime = 0x100000001b3n, mask = 0xffffffffffffffffn;
    for (var k = 0; k < bytes.length; k++) { hash ^= BigInt(bytes[k]); hash = (hash * prime) & mask; }
    return ('0000000000000000' + hash.toString(16)).slice(-16);
  }
  function guessMap(headers, groupRow) {
    var pats = {
      rack: ['rack', '机柜', 'server loc', 'loc'], ru: ['server ru', 'start', '起始', 'ru'],
      model: ['device type', 'model', '型号', '设备类型', 'type'], height: ['height', '高度'],
      room: ['room', '机房', '房间'], set: ['rack set']
    };
    var m = emptyEpMap({ rack: -1, ru: -1, model: -1, height: -1, room: -1, set: -1 });
    var used = {};
    ['rack', 'ru', 'model', 'height', 'room', 'set'].forEach(function (slot) {
      for (var i = 0; i < headers.length; i++) {
        if (used[i]) continue;
        var h = String(headers[i] == null ? '' : headers[i]).toLowerCase();
        if (slot === 'rack' && h.indexOf('set') >= 0) continue;
        var hit = pats[slot].some(function (p) { return h.indexOf(p) >= 0; });
        if (!hit && slot === 'height' && h.replace(/[^a-z]/g, '') === 'ht') hit = true;
        if (hit) { m[slot] = i; used[i] = 1; break; }
      }
    });
    var structural = {};
    [m.rack, m.ru, m.model, m.height].forEach(function (i) { if (i >= 0) structural[i] = 1; });
    var grp = '', contexts = headers.map(function (h, i) {
      var g = groupRow && groupRow[i] != null ? String(groupRow[i]).trim() : '';
      if (g) grp = g;
      return (grp + ' ' + String(h == null ? '' : h)).toLowerCase();
    });
    if (m.set < 0 && groupRow) {
      for (var si = 0; si < headers.length; si++) {
        if (used[si]) continue;
        var sh = String(headers[si] == null ? '' : headers[si]).toLowerCase();
        if (sh.indexOf('set size') >= 0 && contexts[si].indexOf('group ') === 0) { m.set = si; used[si] = 1; break; }
      }
    }
    function pickFrom(cols, test) {
      for (var j = 0; j < cols.length; j++) {
        var i = cols[j];
        if (structural[i]) continue;
        if (test(String(headers[i] == null ? '' : headers[i]).toLowerCase())) return i;
      }
      return -1;
    }
    ['eth0', 'eth1', 'bmc'].forEach(function (key) {
      var cols = [];
      contexts.forEach(function (c, i) { if (c.indexOf(key) >= 0) cols.push(i); });
      m[key + 'Rack'] = pickFrom(cols, function (h) { return h.indexOf('rack') >= 0 || h.indexOf('loc') >= 0 || h.indexOf('机柜') >= 0; });
      m[key + 'Ru'] = pickFrom(cols, function (h) { return h.indexOf('ru') >= 0 || h.indexOf('起始') >= 0; });
      m[key + 'Port'] = pickFrom(cols, function (h) { return h.indexOf('port') >= 0 || h.indexOf('端口') >= 0; });
    });
    ['psu1', 'psu2', 'psu3', 'psu4', 'psu5', 'psu6'].forEach(function (key) {
      var cols = [];
      var label = 'psu' + (parseInt(key.slice(3), 10) - 1); /* PSU0-based headers */
      contexts.forEach(function (c, i) { if (c.replace(/\s+/g, '').indexOf(label) >= 0) cols.push(i); });
      if (!cols.length) contexts.forEach(function (c, i) { if (c.replace(/\s+/g, '').indexOf(key) >= 0) cols.push(i); });
      m[key + 'Rack'] = pickFrom(cols, function (h) { return h.indexOf('rack') >= 0 || h.indexOf('loc') >= 0 || h.indexOf('机柜') >= 0; });
      m[key + 'Rpdu'] = pickFrom(cols, function (h) { return h.indexOf('rpdu') >= 0; });
      m[key + 'Port'] = pickFrom(cols, function (h) { return h.indexOf('port') >= 0 || h.indexOf('端口') >= 0; });
    });
    return m;
  }
  function buildItems(aoa, headerRow, map, teamName, consts) {
    var m = map, items = [];
    aoa.slice(headerRow).forEach(function (row) {
      function cell(i) { return i >= 0 ? String(row[i] == null ? '' : row[i]).trim() : ''; }
      /* base slots may carry a hand-typed fixed value （手写） instead of a column */
      function get(slot) { return consts && consts[slot] ? consts[slot] : cell(m[slot]); }
      var rackName = get('rack'), model = get('model'), ru = parseInt(get('ru'), 10);
      if (!rackName || !model || !(ru >= 1)) return;
      var u = parseInt(get('height'), 10);
      var uSrc = null;
      if (u >= 1) uSrc = 'col'; else u = null;
      items.push({
        rackName: rackName, model: model, ru: ru, u: u, uSrc: uSrc, setVal: get('set'),
        roomVal: get('room'), team: (teamName || '').trim(), port: '',
        eth0: composeEndpoint(cell, m, 'eth0'), eth1: composeEndpoint(cell, m, 'eth1'), bmc: composeEndpoint(cell, m, 'bmc'),
        psu1: composePsu(cell, m, 'psu1'), psu2: composePsu(cell, m, 'psu2'),
        psu3: composePsu(cell, m, 'psu3'), psu4: composePsu(cell, m, 'psu4'),
        psu5: composePsu(cell, m, 'psu5'), psu6: composePsu(cell, m, 'psu6')
      });
    });
    return items;
  }
  /* Merge import items that describe the same device (same rack + RU) — rows
     spread over several sheets (e.g. reverse-importing finished labels: AOC /
     BMC / power sheets) or the two cable rows of one server in a single sheet.
     Base fields: first non-empty wins. Port endpoints fill empty slots; a
     different value for an already-filled eth/psu slot overflows into the
     family's next slot (eth0->eth1, psu1->psu2). */
  function mergeItems(items) {
    var byKey = {}, out = [];
    function fillEp(base, inc, slots) {
      slots.forEach(function (s) {
        var v = inc[s];
        if (!v) return;
        for (var i = 0; i < slots.length; i++) {
          if (!base[slots[i]]) { base[slots[i]] = v; return; }
          if (base[slots[i]] === v) return;
        }
      });
    }
    items.forEach(function (it) {
      var k = rackKey(it.rackName) + '|' + it.ru;
      var base = byKey[k];
      if (!base) { byKey[k] = it; out.push(it); return; }
      ['model', 'roomVal', 'setVal', 'team'].forEach(function (f) { if (!base[f] && it[f]) base[f] = it[f]; });
      if (base.u == null && it.u != null) { base.u = it.u; base.uSrc = it.uSrc; }
      fillEp(base, it, ['eth0', 'eth1']);
      fillEp(base, it, ['bmc']);
      fillEp(base, it, ['psu1', 'psu2', 'psu3', 'psu4', 'psu5', 'psu6']);
    });
    return out;
  }
  var DEV_HEADERS = ['Room', 'Rack Location', 'RU', 'U', 'Model', 'Eth0', 'Eth1', 'BMC', 'PSU1', 'PSU2', '添加日期', '完成日期', 'ID（勿改）'];
  function devSheetMap(aoa) {
    if (!aoa || !aoa.length) return null;
    var head = aoa[0].map(function (v) { return String(v == null ? '' : v).trim(); });
    function col(names) { for (var i = 0; i < head.length; i++) if (names.indexOf(head[i]) >= 0) return i; return -1; }
    var map = {
      room: col(['Room', '房间', '房間', '机房', '機房']),
      rack: col(['Rack Location', 'Rack', '机柜', '機櫃']),
      ru: col(['RU']), u: col(['U', 'Height', '高度']),
      model: col(['Model', '型号', '型號']),
      eth0: col(['Eth0']), eth1: col(['Eth1']), bmc: col(['BMC']),
      psu1: col(['PSU1']), psu2: col(['PSU2']),
      installDate: col(['添加日期', '安装日期', 'Install Date']),
      doneAt: col(['完成日期', '完成时间', 'Done Date']),
      id: col(['ID（勿改）', 'ID (Do Not Edit)', 'ID'])
    };
    if (map.room < 0 || map.rack < 0 || map.ru < 0 || map.model < 0 || map.id < 0) return null;
    return map;
  }

  /* ---------------- rack names: normalization + insensitive matching ---------------- */
  function normalizeRackName(name) {
    var s = String(name == null ? '' : name).trim();
    var m = /^([A-Za-z]+)(\d+)$/.exec(s);
    if (!m) return s;
    var num = m[2].replace(/^0+/, '') || '0';
    if (num.length < 2) num = ('0' + num).slice(-2);
    return m[1].toUpperCase() + num;
  }
  function rackKey(name) {
    var s = String(name == null ? '' : name).trim();
    var m = /^([A-Za-z]+)0*(\d+)$/.exec(s);
    if (m) return m[1].toUpperCase() + '#' + parseInt(m[2], 10);
    return s.toUpperCase();
  }
  function rackNameEq(a, b) { return rackKey(a) === rackKey(b); }
  function rackSortParts(name) {
    var s = String(name == null ? '' : name).trim();
    var m = /^([A-Za-z]+)0*(\d+)$/.exec(s);
    if (m) return [m[1].toUpperCase(), parseInt(m[2], 10), s];
    return [s.toUpperCase(), 0, s];
  }
  function compareRackNames(a, b) {
    var pa = rackSortParts(a), pb = rackSortParts(b);
    if (pa[0] !== pb[0]) return pa[0] < pb[0] ? -1 : 1;
    if (pa[1] !== pb[1]) return pa[1] - pb[1];
    return pa[2] < pb[2] ? -1 : (pa[2] > pb[2] ? 1 : 0);
  }
  function rackInRange(name, lo, hi) {
    return compareRackNames(name, lo) >= 0 && compareRackNames(name, hi) <= 0;
  }
  function parseRackRange(text) {
    var m = /^\s*([A-Za-z]+\d+)\s*[-–—~]\s*([A-Za-z]+\d+)\s*$/.exec(String(text || ''));
    if (!m) return null;
    return { lo: normalizeRackName(m[1]), hi: normalizeRackName(m[2]) };
  }

  /* ---------------- V3.18 helpers: rack status / device select / xyz / pq filter ---------------- */
  function rackStatus(data, rack) {
    if (!rack || !rack.devices.length) return '';
    var hasUndone = false;
    for (var i = 0; i < rack.devices.length; i++) {
      if (isNew(data, rack.devices[i])) return 'new';
      if (!rack.devices[i].doneAt) hasUndone = true;
    }
    return hasUndone ? 'undone' : 'done';
  }
  function roomUndoneCount(room) {
    var n = 0;
    (room.racks || []).forEach(function (rk) { rk.devices.forEach(function (d) { if (!d.doneAt) n++; }); });
    return n;
  }
  function deviceOptions(room) {
    var seen = {}, out = [];
    (room.racks || []).forEach(function (rk) { rk.devices.forEach(function (d) {
      var key = d.u + '|' + d.model;
      if (!seen[key]) { seen[key] = 1; out.push({ u: d.u, model: d.model, label: d.u + 'U - ' + d.model }); }
    }); });
    out.sort(function (a, b) { if (a.u !== b.u) return a.u - b.u; return a.model < b.model ? -1 : (a.model > b.model ? 1 : 0); });
    return out;
  }
  function racksWithDevice(room, u, model) {
    var out = [];
    (room.racks || []).forEach(function (rk) {
      if (rk.devices.some(function (d) { return d.u === u && d.model === model; })) out.push(rk.name);
    });
    return out;
  }
  function aocLinkCount(dev) {
    var n = 0;
    ['eth0', 'eth1'].forEach(function (f) { if (String(dev[f] || '').trim()) n++; });
    return n;
  }
  function xyzLabels(records) {
    return records.map(function (rec, i) {
      var num = i + 1, n = aocLinkCount(rec.dev || rec);
      if (n <= 1) return String(num);
      var out = [];
      for (var li = 0; li < n; li++) out.push(String.fromCharCode(97 + li) + num);
      return out.join('\n');
    });
  }
  /* Port-query filter: filter = {mode:'all'|'rack'|'device', value, range} applied to records {room,rack,dev} */
  function pqFilterRecords(records, filter) {
    if (!filter || !filter.mode || filter.mode === 'all') return records.slice();
    if (filter.mode === 'rack') {
      var range = filter.range ? parseRackRange(filter.range) : null;
      return records.filter(function (rec) {
        if (range) return rackInRange(rec.rack.name, range.lo, range.hi);
        if (filter.value) return rackNameEq(rec.rack.name, filter.value);
        return true;
      });
    }
    if (filter.mode === 'device') {
      return records.filter(function (rec) {
        return (rec.dev.u + 'U - ' + rec.dev.model) === filter.value;
      });
    }
    return records.slice();
  }
  /* Print fit solver (pure port of desktop elevPqPrintLayout math):
     given measured row heights at candidate font sizes via measure(fs)->{hs,headH,tableW},
     find largest fs (3.5..30, 0.5 steps via desktop grow/shrink) whose single-pass
     pagination fills non-last pages to perPage rows and fits width. */
  function pqPaginate(rowCount, hs, headH, perPage, contentH, pageHeadH) {
    var pages = [], usedList = [], cur = [], used = (pageHeadH || 0) + headH;
    for (var j = 0; j < rowCount; j++) {
      var hh = hs[j] || 0;
      if (cur.length && (cur.length >= perPage || used + hh > contentH)) { pages.push(cur); usedList.push(used); cur = []; used = (pageHeadH || 0) + headH; }
      cur.push(j); used += hh;
    }
    if (cur.length || !pages.length) { pages.push(cur); usedList.push(used); }
    return { pages: pages, usedList: usedList };
  }
  function pqPagePad(pages, usedList, idx, contentH, padBase) {
    if (idx >= pages.length - 1) return padBase;
    var cnt = pages[idx].length; if (!cnt) return padBase;
    var slack = contentH - (usedList[idx] || 0);
    if (slack <= 4) return padBase;
    var extra = Math.min(10, Math.floor((slack - 4) / (cnt * 2 + 4) * 10) / 10);
    return padBase + Math.max(0, extra);
  }
  function pqSolveFit(measure, rowCount, perPage, contentW, contentH, pageHeadH) {
    var fs = 13, m = measure(fs), best = null;
    for (var iter = 0; iter < 10; iter++) {
      var pg = pqPaginate(rowCount, m.hs, m.headH, perPage, contentH, pageHeadH);
      var maxUsed = pg.usedList.length ? Math.max.apply(null, pg.usedList) : 0;
      var okH = pg.pages.every(function (p, i) { return i === pg.pages.length - 1 || p.length === perPage; });
      var okW = m.tableW <= contentW;
      if (okH && okW) {
        if (!best || fs > best.fs) best = { fs: fs, m: m, pg: pg };
        if (fs >= 30) break;
        var grow = Math.min(contentH / Math.max(1, maxUsed), contentW / Math.max(1, m.tableW));
        if (!(grow > 1.02)) break;
        var nf = Math.min(30, Math.ceil(fs * Math.pow(grow, 0.9) * 2) / 2);
        if (nf === fs) break;
        fs = nf; m = measure(fs);
      } else {
        if (fs <= 3.5) break;
        var shrink = 1;
        if (!okH) shrink = Math.min(shrink, contentH / Math.max(1, maxUsed));
        if (!okW) shrink = Math.min(shrink, contentW / Math.max(1, m.tableW));
        var nf2 = Math.floor(fs * shrink * 2) / 2;
        if (nf2 >= fs) nf2 = fs - 0.5;
        fs = Math.max(3.5, nf2); m = measure(fs);
      }
    }
    if (best) return { fs: best.fs, m: best.m, pages: best.pg.pages, usedList: best.pg.usedList };
    var pgF = pqPaginate(rowCount, m.hs, m.headH, perPage, contentH, pageHeadH);
    return { fs: fs, m: m, pages: pgF.pages, usedList: pgF.usedList };
  }

  /* ---------------- filename date parsing (import override) ---------------- */
  function parseFilenameDate(name, nowDate) {
    var base = String(name || '').split(/[\\/]/).pop();
    var ref = nowDate ? new Date(nowDate) : new Date();
    function valid(mo, dd, yy) {
      if (mo < 1 || mo > 12 || dd < 1 || dd > 31) return null;
      var dt = new Date(yy, mo - 1, dd);
      if (dt.getFullYear() !== yy || dt.getMonth() !== mo - 1 || dt.getDate() !== dd) return null;
      return yy + '-' + pad2(mo) + '-' + pad2(dd);
    }
    var m;
    if ((m = /^(\d{2})(\d{2})(\d{4})(?!\d)/.exec(base))) { var r = valid(+m[1], +m[2], +m[3]); if (r) return r; }
    if ((m = /^(\d{2})_(\d{2})(?!\d)/.exec(base))) { var r2 = valid(+m[1], +m[2], ref.getFullYear()); if (r2) return r2; }
    if ((m = /^(\d{2})(\d{2})(?!\d)/.exec(base))) { var r3 = valid(+m[1], +m[2], ref.getFullYear()); if (r3) return r3; }
    return null;
  }

  /* ---------------- day-batches + month cards (board redesign) ---------------- */
  function deviceMonth(dev, fallbackMonth) {
    var d = String((dev && dev.installDate) || '');
    if (/^\d{4}-\d{2}/.test(d)) return d.slice(0, 7);
    return fallbackMonth || (today().slice(0, 7));
  }
  function roomFallbackMonth(room) {
    var months = [];
    (room.racks || []).forEach(function (rk) { rk.devices.forEach(function (d) {
      if (/^\d{4}-\d{2}/.test(String(d.installDate || ''))) months.push(d.installDate.slice(0, 7));
    }); });
    months.sort();
    return months.length ? months[0] : today().slice(0, 7);
  }
  function roomBatches(project, room) {
    var fb = roomFallbackMonth(room);
    var byDate = {};
    (room.racks || []).forEach(function (rk) { rk.devices.forEach(function (d) {
      var date = /^\d{4}-\d{2}-\d{2}$/.test(String(d.installDate || '')) ? d.installDate : (fb + '-01');
      (byDate[date] = byDate[date] || []).push({ rack: rk, dev: d });
    }); });
    return Object.keys(byDate).sort().map(function (date) {
      var recs = byDate[date];
      var rackNames = [];
      recs.forEach(function (r) { if (rackNames.indexOf(r.rack.name) < 0) rackNames.push(r.rack.name); });
      rackNames.sort(compareRackNames);
      var byModel = {};
      recs.forEach(function (r) { var k = r.dev.u + '|' + r.dev.model; (byModel[k] = byModel[k] || { u: r.dev.u, model: r.dev.model, count: 0 }).count++; });
      var models = Object.keys(byModel).map(function (k) { return byModel[k]; })
        .sort(function (a, b) { return a.u - b.u || (a.model < b.model ? -1 : 1); });
      var site = null;
      (project.data.sites || []).forEach(function (s) { if (s.id === room.siteId) site = s; });
      return {
        projectId: project.id, projectName: project.name, siteId: room.siteId,
        siteName: site ? site.name : '', roomId: room.id, roomName: room.name,
        date: date, month: date.slice(0, 7), count: recs.length, records: recs,
        rackRange: rackNames.length ? (normalizeRackName(rackNames[0]) + '—' + normalizeRackName(rackNames[rackNames.length - 1])) : '',
        rackNames: rackNames,
        models: models,
        roomSets: room.sets || [], status: (room.batchStatus && room.batchStatus[date]) || 'backlog', installer: (room.batchInstaller && room.batchInstaller[date]) || '', settledAt: (room.settledAt && room.settledAt[date.slice(0, 7)]) || '', teamNote: (room.batchTeamNote && room.batchTeamNote[date]) || ''
      };
    });
  }
  function monthCards(batches) {
    var byKey = {}, out = [];
    batches.filter(function (b) { return b.status === 'done'; }).forEach(function (b) {
      var key = b.projectId + '|' + b.roomId + '|' + b.month;
      if (!byKey[key]) {
        byKey[key] = { projectId: b.projectId, projectName: b.projectName, siteName: b.siteName,
          roomId: b.roomId, roomName: b.roomName, month: b.month, batches: [], count: 0, models: {}, rackNames: [], settledAt: b.settledAt || '' };
        out.push(byKey[key]);
      }
      var c = byKey[key];
      c.batches.push(b); c.count += b.count;
      b.models.forEach(function (mm) { var k = mm.u + '|' + mm.model; (c.models[k] = c.models[k] || { u: mm.u, model: mm.model, count: 0 }).count += mm.count; });
      b.records.forEach(function (r) { if (c.rackNames.indexOf(r.rack.name) < 0) c.rackNames.push(r.rack.name); });
    });
    out.forEach(function (c) {
      /* Rack Set lines: a set counts once if any of its member racks has a
         device in this room+month; grouped by set size. */
      var recRacks = {};
      c.batches.forEach(function (b) { b.records.forEach(function (r) { recRacks[r.rack.name] = 1; }); });
      var sets = (c.batches[0] && c.batches[0].roomSets) || [];
      var bySize = {};
      sets.forEach(function (st) {
        var hit = (st.members || []).some(function (mn) { return recRacks[mn]; });
        if (!hit) return;
        var size = st.size || (st.members || []).length;
        if (!bySize[size]) bySize[size] = { count: 0, groups: [] };
        bySize[size].count++;
        bySize[size].groups.push((st.members || []).slice());
      });
      c.setLines = Object.keys(bySize).map(function (k) { return { size: +k, count: bySize[k].count, groups: bySize[k].groups }; })
        .sort(function (a, b) { return a.size - b.size; });
      c.modelList = Object.keys(c.models).map(function (k) { return c.models[k]; })
        .sort(function (a, b) { return a.u - b.u || (a.model < b.model ? -1 : 1); });
      c.rackNames.sort(compareRackNames);
      c.rackRange = c.rackNames.length ? (normalizeRackName(c.rackNames[0]) + '—' + normalizeRackName(c.rackNames[c.rackNames.length - 1])) : '';
      delete c.models;
    });
    return out;
  }
  function stampBatchDone(room, date, stampDate) {
    var fb = roomFallbackMonth(room), stamped = 0;
    (room.racks || []).forEach(function (rk) { rk.devices.forEach(function (d) {
      var dd = /^\d{4}-\d{2}-\d{2}$/.test(String(d.installDate || '')) ? d.installDate : (fb + '-01');
      if (dd === date && !d.doneAt) { d.doneAt = stampDate; stamped++; }
    }); });
    return stamped;
  }

  /* ---------------- split storage (shared spec v1) ---------------- */
  var SPLIT_ROOT_NAME = 'LabelTool 索引.json';
  var SPLIT_VERSION = 1;
  function sanitizeSplitName(name) { return String(name == null ? '' : name).replace(/\//g, '／'); }
  function roomSummary(room) {
    var byModel = {}, done = 0, devices = 0;
    ((room && room.racks) || []).forEach(function (rk) { (rk.devices || []).forEach(function (d) {
      devices++;
      if (d.doneAt) done++;
      var k = d.model + '|' + d.u;
      (byModel[k] = byModel[k] || { model: d.model, u: d.u, count: 0 }).count++;
    }); });
    var models = Object.keys(byModel).map(function (k) { return byModel[k]; })
      .sort(function (a, b) { return a.u - b.u || (a.model < b.model ? -1 : (a.model > b.model ? 1 : 0)); });
    return { racks: ((room && room.racks) || []).length, devices: devices, done: done, models: models };
  }
  function splitStore(store, savedAt) {
    var norm = normalizeStore(clone(store));
    if (!norm) return [];
    var stamp = savedAt == null ? Date.now() : savedAt;
    var files = [];
    var rootProjects = [];
    var usedFolders = {};
    norm.projects.forEach(function (p, pi) {
      var base = sanitizeSplitName(p.name) || ('Project ' + (pi + 1));
      var folder = base, n = 2;
      while (usedFolders[folder]) { folder = base + ' (' + (n++) + ')'; }
      usedFolders[folder] = 1;
      rootProjects.push({ id: p.id, name: p.name, folder: folder });
    });
    files.push({ path: SPLIT_ROOT_NAME, json: { kind: 'lt-split-root', splitVersion: SPLIT_VERSION, savedAt: stamp, activeId: norm.activeId, projects: rootProjects } });
    norm.projects.forEach(function (p, pi) {
      var folder = rootProjects[pi].folder;
      var data = p.data;
      var mainData = { sites: clone(data.sites), lib: clone(data.lib), batchSeq: data.batchSeq, srcFile: data.srcFile, srcSheets: clone(data.srcSheets), maps: clone(data.maps) };
      var roomIndex = data.rooms.map(function (r) { return { id: r.id, name: r.name, siteId: r.siteId }; });
      files.push({ path: folder + '/' + sanitizeSplitName(p.name) + '.json',
        json: { kind: 'lt-split-main', splitVersion: SPLIT_VERSION, savedAt: stamp,
          project: { id: p.id, name: p.name, boardStatus: p.boardStatus, teamName: p.teamName || '' }, data: mainData, rooms: roomIndex } });
      data.sites.forEach(function (site) {
        var siteFolder = folder + '/' + sanitizeSplitName(site.name);
        var siteRooms = data.rooms.filter(function (r) { return r.siteId === site.id; });
        var siteDocRooms = [];
        siteRooms.forEach(function (room) {
          /* ONE room file per room: the complete room object, all months. */
          var sum = roomSummary(room);
          files.push({ path: siteFolder + '/' + sanitizeSplitName(room.name) + '.json',
            json: { kind: 'lt-split-room', splitVersion: SPLIT_VERSION, savedAt: stamp,
              projectId: p.id, siteId: site.id, roomId: room.id, summary: sum,
              room: { id: room.id, name: room.name, loc: room.loc, rackSet: room.rackSet, totalU: room.totalU,
                siteId: room.siteId, sets: clone(room.sets), setHints: clone(room.setHints),
                floorPlan: clone(room.floorPlan || null),
                racks: clone(room.racks) },
              batchStatus: clone(room.batchStatus || {}), batchInstaller: clone(room.batchInstaller || {}), settledAt: clone(room.settledAt || {}), batchTeamNote: clone(room.batchTeamNote || {}) } });
          siteDocRooms.push({ id: room.id, name: room.name, file: sanitizeSplitName(room.name) + '.json', summary: sum, settledAt: clone(room.settledAt || {}) });
        });
        files.push({ path: siteFolder + '/' + sanitizeSplitName(site.name) + '.json',
          json: { kind: 'lt-split-site', splitVersion: SPLIT_VERSION, savedAt: stamp,
            site: { id: site.id, name: site.name }, rooms: siteDocRooms } });
      });
    });
    return files;
  }
  function mergeSplitFiles(files) {
    var root = null, mains = {}, roomFiles = [];
    (files || []).forEach(function (f) {
      if (!f || !f.json) return;
      if (f.json.kind === 'lt-split-root') root = f.json;
      else if (f.json.kind === 'lt-split-main') mains[f.json.project.id] = f.json;
      else if (f.json.kind === 'lt-split-room') roomFiles.push(f.json);
    });
    if (!root || !root.projects) return null;
    var projects = [];
    root.projects.forEach(function (rp) {
      var main = mains[rp.id]; if (!main) return;
      var roomOrder = (main.rooms || []).map(function (r) { return r.id; });
      var byRoom = {};
      roomFiles.filter(function (rf) { return rf.projectId === rp.id; }).forEach(function (rf) {
        var room = clone(rf.room || {});
        room.batchStatus = clone(rf.batchStatus || {});
        room.batchInstaller = clone(rf.batchInstaller || {});
        room.settledAt = clone(rf.settledAt || {});
        room.batchTeamNote = clone(rf.batchTeamNote || {});
        byRoom[rf.roomId] = room;
      });
      var rooms = roomOrder.map(function (id) { return byRoom[id]; }).filter(Boolean);
      Object.keys(byRoom).forEach(function (id) { if (roomOrder.indexOf(id) < 0) rooms.push(byRoom[id]); });
      var data = clone(main.data || {});
      data.rooms = rooms;
      projects.push({ id: main.project.id, name: main.project.name, boardStatus: main.project.boardStatus, teamName: main.project.teamName || '', data: data });
    });
    if (!projects.length) return null;
    return normalizeStore({ activeId: root.activeId, projects: projects });
  }
  /* ---- team settlement periods (weekly / biweekly, by doneAt) ---- */
  function dstr(dt) { return dt.toISOString().slice(0, 10); }
  function parseD(ds) { var p = String(ds || '').slice(0, 10).split('-'); return new Date(Date.UTC(+p[0], (+p[1] || 1) - 1, +p[2] || 1)); }
  function addDays(ds, n) { var d = parseD(ds); d.setUTCDate(d.getUTCDate() + n); return dstr(d); }
  function mondayOf(ds) { var d = parseD(ds); var dow = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - dow); return dstr(d); }
  var BIWEEK_ANCHOR = '2026-01-05'; /* a Monday */
  function periodStart(cycle, refDs) {
    var mon = mondayOf(refDs || today());
    if (cycle !== 'biweek') return mon;
    var diff = Math.round((parseD(mon) - parseD(BIWEEK_ANCHOR)) / 86400000);
    var k = Math.floor(diff / 14);
    return addDays(BIWEEK_ANCHOR, k * 14);
  }
  function periodWindow(cycle, startDs) {
    var days = cycle === 'biweek' ? 14 : 7;
    return { start: startDs, end: addDays(startDs, days), days: days };
  }
  function recentPeriods(cycle, refDs, count) {
    var cur = periodStart(cycle, refDs);
    var days = cycle === 'biweek' ? 14 : 7;
    var out = [];
    for (var i = 0; i < (count || 8); i++) {
      var st = addDays(cur, -i * days);
      out.push({ start: st, end: addDays(st, days), label: st + ' ~ ' + addDays(st, days - 1) });
    }
    return out;
  }
  function filterDoneInPeriod(rows, start, end) {
    return (rows || []).filter(function (r) {
      var d = String(r.doneAt || '').slice(0, 10);
      return d >= start && d < end;
    });
  }
  function rowInstaller(data, row) {
    var room = null;
    (data.rooms || []).forEach(function (r) { if (r.name === row.room) room = r; });
    if (!room || !room.batchInstaller) return '';
    var key = /^\d{4}-\d{2}-\d{2}$/.test(String(row.installDate || '')) ? row.installDate : '';
    return key ? (room.batchInstaller[key] || '') : '';
  }
  function teamGroups(data, rows) {
    var byName = {}, order = [];
    (rows || []).forEach(function (r) {
      var name = rowInstaller(data, r);
      if (!byName[name]) { byName[name] = { installer: name, count: 0, models: {} }; order.push(name); }
      var g = byName[name]; g.count++;
      var k = r.model + '|' + r.u;
      (g.models[k] = g.models[k] || { model: r.model, u: r.u, count: 0 }).count++;
    });
    var out = order.map(function (n) {
      var g = byName[n];
      g.modelList = Object.keys(g.models).map(function (k) { return g.models[k]; })
        .sort(function (a, b) { return a.u - b.u || (a.model < b.model ? -1 : 1); });
      delete g.models;
      return g;
    });
    out.sort(function (a, b) {
      if (!a.installer) return 1; if (!b.installer) return -1;
      return a.installer < b.installer ? -1 : 1;
    });
    return out;
  }
  function teamNoteFor(teamName, runDateStr) {
    var p = String(runDateStr || '').slice(0, 10).split('-');
    var md = (parseInt(p[1], 10) || 0) + '/' + (parseInt(p[2], 10) || 0);
    return String(teamName || '') + '（' + md + '）结';
  }
  function annotateTeamBatches(data, rows, noteStr) {
    var byName = {};
    (data.rooms || []).forEach(function (r) { if (!byName[r.name]) byName[r.name] = r; });
    var done = [], seen = {};
    (rows || []).forEach(function (row) {
      var room = byName[row.room]; if (!room) return;
      var key = /^\d{4}-\d{2}-\d{2}$/.test(String(row.installDate || '')) ? row.installDate : '';
      if (!key) return;
      var sk = room.id + '|' + key;
      if (seen[sk]) return; seen[sk] = 1;
      if (!room.batchTeamNote) room.batchTeamNote = {};
      room.batchTeamNote[key] = noteStr; /* a later team settlement overwrites */
      done.push({ roomId: room.id, roomName: room.name, date: key });
    });
    return done;
  }
  /* Rack Set lines for a set of rack names: a set counts once if any member
     rack is in the set; grouped by size. Returns [{size, count}] sorted. */
  function roomSetLines(room, rackNameSet) {
    var bySize = {};
    ((room && room.sets) || []).forEach(function (st) {
      var hit = (st.members || []).some(function (mn) { return rackNameSet[mn]; });
      if (!hit) return;
      var size = st.size || (st.members || []).length;
      bySize[size] = (bySize[size] || 0) + 1;
    });
    return Object.keys(bySize).map(function (k) { return { size: +k, count: bySize[k] }; })
      .sort(function (a, b) { return a.size - b.size; });
  }
  var MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function mdLabel(ds) { var p = String(ds || '').split('-'); return (parseInt(p[1], 10) || 0) + '/' + (parseInt(p[2], 10) || 0); }
  /* Team Settlement Report builder (approved sample layout; content is ENGLISH by default regardless of UI language — labels are fixed English strings, data values pass through unchanged).
     Row-generation rule: per room, if EVERY install-date group among the
     settled rows is a WHOLE batch (all devices of that install date in the
     room are in the settled rows), emit one batch row per date
     (M/D | 当日添加批次 | batch count) with subtotal 本期小计； otherwise emit
     per-(install-month, U) aggregate rows (N月 | {U}U 设备 | count) with
     subtotal 本月小计. RS note on the subtotal row counts sets over the
     racks present in the room's settled rows. */
  function teamReport(project, rows, opts) {
    var data = project.data;
    var win = periodWindow(opts.cycle, opts.start);
    var aoa = [], merges = [];
    aoa.push(['Team Settlement Report']);
    aoa.push(['Team: ' + opts.teamName]);
    aoa.push(['Settlement period: ' + win.start + ' ~ ' + addDays(win.end, -1) + ' (' + (opts.cycle === 'biweek' ? 'Biweekly' : 'Weekly') + ')']);
    var siteNames = [];
    (rows || []).forEach(function (r) {
      var room = null;
      data.rooms.forEach(function (x) { if (x.name === r.room) room = x; });
      if (room) {
        var site = null;
        (data.sites || []).forEach(function (x) { if (x.id === room.siteId) site = x; });
        var nm = site ? site.name : '';
        if (nm && siteNames.indexOf(nm) < 0) siteNames.push(nm);
      }
    });
    aoa.push(['Project: ' + project.name + '\u3000\u3000Site: ' + siteNames.join(', ')]);
    aoa.push([]);
    aoa.push(['Date', 'Room', 'Equipment / Details', 'Qty (units)', 'Notes']);
    merges.push(1, 2, 3, 4);
    var roomOrder = [];
    (rows || []).forEach(function (r) { if (roomOrder.indexOf(r.room) < 0) roomOrder.push(r.room); });
    var grand = 0;
    roomOrder.forEach(function (roomName, ri) {
      if (ri > 0) aoa.push([]);
      var room = null;
      data.rooms.forEach(function (x) { if (x.name === roomName) room = x; });
      var rrows = rows.filter(function (r) { return r.room === roomName; });
      var batchTotals = {};
      if (room) room.racks.forEach(function (rk) { rk.devices.forEach(function (dv) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(dv.installDate || ''))) batchTotals[dv.installDate] = (batchTotals[dv.installDate] || 0) + 1;
      }); });
      var byDate = {};
      rrows.forEach(function (r) {
        var k = /^\d{4}-\d{2}-\d{2}$/.test(String(r.installDate || '')) ? r.installDate : '';
        if (k) byDate[k] = (byDate[k] || 0) + 1;
      });
      var dates = Object.keys(byDate).sort();
      var whole = dates.length > 0 && dates.every(function (dt) { return batchTotals[dt] === byDate[dt]; });
      var subtotal = 0;
      if (whole) {
        dates.forEach(function (dt) {
          aoa.push([mdLabel(dt), roomName, 'Batch added that day', byDate[dt], '']);
          subtotal += byDate[dt];
        });
      } else {
        var byMU = {};
        rrows.forEach(function (r) {
          var mo = /^\d{4}-\d{2}/.test(String(r.installDate || '')) ? String(r.installDate).slice(0, 7) : roomFallbackMonth(room || { racks: [] });
          var k = mo + '|' + r.u;
          (byMU[k] = byMU[k] || { month: mo, u: r.u, count: 0 }).count++;
        });
        Object.keys(byMU).sort().forEach(function (k) {
          var g = byMU[k];
          aoa.push([MONTHS_EN[parseInt(g.month.slice(5), 10) - 1] || g.month, roomName, g.u + 'U equipment', g.count, '']);
          subtotal += g.count;
        });
      }
      var rackSet = {};
      rrows.forEach(function (r) { rackSet[r.rack] = 1; });
      var rsText = room ? roomSetLines(room, rackSet).map(function (sl) { return 'RS' + sl.size + ' - ' + sl.count + ' set'; }).join('；') : '';
      aoa.push(['', roomName, whole ? 'Subtotal (this period)' : 'Subtotal (this month)', subtotal, rsText]);
      grand += subtotal;
    });
    aoa.push(['', 'Total', 'Settlement grand total', grand, '']);
    aoa.push([]);
    var refParts = [], totRacks = 0, totDevs = 0;
    data.rooms.forEach(function (room) {
      var devs = 0;
      room.racks.forEach(function (rk) { devs += rk.devices.length; });
      refParts.push(room.name + ' ' + room.racks.length + ' racks · ' + devs + ' units');
      totRacks += room.racks.length; totDevs += devs;
    });
    aoa.push(['Cumulative by room (reference): ' + refParts.join('; ') + '; Project total ' + totRacks + ' racks · ' + totDevs + ' units']);
    merges.push(aoa.length);
    aoa.push(['Settlement note: ' + teamNoteFor(opts.teamName, opts.runDate)]);
    merges.push(aoa.length);
    return { aoa: aoa, merges: merges, total: grand, sheetName: 'Team Settlement Report' };
  }
  /* Team-settlement report filename (user rule): ENGLISH pattern
     {MM_DD_YYYY}_{teamName} team settlement.xlsx — if the entered name
     already ends with "team" (case-insensitive) the word is not duplicated.
     Illegal filename characters are stripped for the filename only. */
  function teamReportFileName(teamName, refDate) {
    var d = !refDate ? new Date() : (refDate instanceof Date ? refDate : parseD(refDate));
    var prefix = pad2(d.getMonth() + 1) + '_' + pad2(d.getDate()) + '_' + d.getFullYear();
    var nm = String(teamName || '').replace(/[/\\:*?"<>|]/g, '').replace(/\s+/g, ' ').trim();
    var suffix = /team$/i.test(nm) ? ' settlement' : ' team settlement';
    return prefix + '_' + nm + suffix + '.xlsx';
  }
  function stampSettledRooms(data, rows, stampStr) {
    var byName = {};
    (data.rooms || []).forEach(function (r) { if (!byName[r.name]) byName[r.name] = r; });
    var stamped = [], seen = {};
    (rows || []).forEach(function (row) {
      var room = byName[row.room]; if (!room) return;
      var month = /^\d{4}-\d{2}/.test(String(row.installDate || '')) ? String(row.installDate).slice(0, 7) : roomFallbackMonth(room);
      var key = room.id + '|' + month;
      if (seen[key]) return; seen[key] = 1;
      if (!room.settledAt) room.settledAt = {};
      room.settledAt[month] = stampStr;
      stamped.push({ roomId: room.id, roomName: room.name, month: month });
    });
    return stamped;
  }
  function splitCounts(files) {
    var store = mergeSplitFiles(files);
    return store ? storeCounts(store) : null;
  }
  function storeCounts(store) {
    var c = { projects: 0, sites: 0, rooms: 0, racks: 0, devices: 0 };
    if (!store) return c;
    c.projects = store.projects.length;
    store.projects.forEach(function (p) {
      c.sites += p.data.sites.length; c.rooms += p.data.rooms.length;
      p.data.rooms.forEach(function (r) { c.racks += r.racks.length; r.racks.forEach(function (rk) { c.devices += rk.devices.length; }); });
    });
    return c;
  }


  /* ---------------- add-path conflict diff (month-blind, whole store) ---------------- */
  function conflictSignature(group) {
    return group.map(function (e) { return e.rec.dev.id + ':' + e.field; }).sort().join(',');
  }
  function roomOverlapPairs(room) {
    var n = 0;
    (room.racks || []).forEach(function (rk) {
      for (var i = 0; i < rk.devices.length; i++) for (var j = i + 1; j < rk.devices.length; j++) {
        var a = rk.devices[i], b = rk.devices[j];
        if (a.ru <= b.ru + b.u - 1 && b.ru <= a.ru + a.u - 1) n++;
      }
    });
    return n;
  }
  function snapshotConflicts(data) {
    var snap = {};
    (data.rooms || []).forEach(function (room) { snap[room.id] = { sigs: {}, overlaps: roomOverlapPairs(room) }; });
    conflictGroups(data).forEach(function (g) {
      var rid = g[0].rec.room ? g[0].rec.room.id : '';
      if (snap[rid]) snap[rid].sigs[conflictSignature(g)] = 1;
    });
    return snap;
  }
  function diffConflicts(before, data) {
    var after = snapshotConflicts(data);
    var out = [];
    (data.rooms || []).forEach(function (room) {
      var b = before[room.id] || { sigs: {}, overlaps: 0 };
      var a = after[room.id] || { sigs: {}, overlaps: 0 };
      var port = 0;
      Object.keys(a.sigs).forEach(function (sig) { if (!b.sigs[sig]) port++; });
      var overlap = Math.max(0, a.overlaps - b.overlaps);
      if (port || overlap) out.push({ room: room, roomId: room.id, port: port, overlap: overlap, total: port + overlap });
    });
    return out;
  }


  /* Label-document export (AOC / BMC / power cord), replicating the user's
     Excel label sheets: six BarTender fields + raw columns, values computed
     from the device endpoint strings. records: [{room, rack, dev}] in the
     order they should appear (port-query order). */
  function buildLabelExports(records) {
    var head = ['Label A', 'A-End', 'Label B', 'B-end', 'model', 'xyz', '', 'Tor Loc', 'Tor RU', 'Tor Port', 'Ser Loc', 'RU', 'Port', 'Cable #', '', '', '', '', '', '', '', '', 'Group', 'Room', 'Server', 'Switch', 'Switch Rack', 'Switch RU', 'Port', 'Length'];
    var aoc = [head.slice()], bmc = [head.slice()];
    var power = [['Label A', 'A-End', 'Label B', 'B-end', 'model', 'xyz', '', 'Server', 'RU', 'PSU', 'Rack', 'rPDU', 'Port', 'Cable #', 'Group', 'Room']];
    var na = 0, nb = 0, nm = 0;
    function num(v) { var n = parseInt(v, 10); return isNaN(n) ? '' : n; }
    function portNum(p) { var m = /(\d+)/.exec(String(p || '')); return m ? parseInt(m[1], 10) : ''; }
    function linkRow(dev, rack, room, group, field, tag, modelTag, cable) {
      var tor = parseEndpointFull(dev[field]);
      var model = modelTag + '-' + tor.rack + '-RU' + tor.ru;
      var r = new Array(30).fill('');
      r[0] = 'From: ' + tor.rack + ' - RU' + tor.ru + ' - P:' + portNum(tor.port);
      r[1] = tor.rack;
      r[2] = 'To: ' + rack.name + ' - RU' + dev.ru + ' : ' + tag;
      r[3] = rack.name;
      r[4] = model; r[5] = cable; r[6] = model;
      r[7] = tor.rack; r[8] = num(tor.ru); r[9] = portNum(tor.port);
      r[10] = rack.name; r[11] = dev.ru; r[12] = tag; r[13] = cable;
      r[22] = group; r[23] = room.name; r[24] = rack.name; r[25] = tag;
      r[26] = tor.rack; r[27] = num(tor.ru); r[28] = portNum(tor.port);
      return r;
    }
    (records || []).forEach(function (rec) {
      var dev = rec.dev, rack = rec.rack, room = rec.room;
      var st = room ? setOfRack(room, rack.name) : null;
      var group = st ? (st.label || (st.size + 'RS')) : '';
      if (dev.eth0) { na++; aoc.push(linkRow(dev, rack, room, group, 'eth0', 'Eth0', 'AOC', 'a' + na)); }
      if (dev.eth1) { nb++; aoc.push(linkRow(dev, rack, room, group, 'eth1', 'Eth1', 'AOC', 'b' + nb)); }
      if (dev.bmc) { nm++; bmc.push(linkRow(dev, rack, room, group, 'bmc', 'BMC', 'BMC', 'bmc' + nm)); }
      devPsuFields(dev).forEach(function (f) {
        var raw = dev[f];
        if (!raw) return;
        var p = psuParse(raw);
        if (!p.feedRack && !p.port && !p.rpdu) return;
        var idx = parseInt(f.slice(3), 10);
        var labelA = 'RPDU' + p.rpdu + '-P' + p.port + '-RU' + dev.ru + '-PSU' + idx;
        var r = new Array(16).fill('');
        r[0] = labelA; r[1] = 'RU' + dev.ru; r[2] = labelA; r[3] = p.feedRack;
        r[4] = 'POWER-' + rack.name + '-RU' + dev.ru;
        r[5] = String(p.rpdu) === '1' ? 'A' : 'B';
        r[7] = rack.name; r[8] = dev.ru; r[9] = 'PSU' + idx;
        r[10] = p.feedRack; r[11] = num(p.rpdu); r[12] = num(p.port);
        r[14] = group; r[15] = room.name;
        power.push(r);
      });
    });
    return { aoc: aoc, bmc: bmc, power: power };
  }

  /* ---------------- manual input （手动输入） ---------------- */
  var RU_SEP_RE = /[\s,|.\-]+/;
  function parseRuList(text) {
    return String(text == null ? '' : text).split(RU_SEP_RE).map(function (x) { return parseInt(x, 10); })
      .filter(function (n) { return !isNaN(n) && n >= 1; });
  }
  function ruCount(text) { return parseRuList(text).length; }
  function parseRackParts(name) {
    var m = /^([A-Za-z]+)(\d+)$/.exec(String(name == null ? '' : name).trim());
    if (!m) return null;
    return { prefix: m[1].toUpperCase(), num: parseInt(m[2], 10), width: m[2].length };
  }
  function rackNameAt(base, offset) {
    var p = parseRackParts(base);
    if (!p) return String(base);
    /* Keep the width the user typed (M2 -> M3, A01 -> A02), no re-padding. */
    return p.prefix + String(p.num + offset).padStart(p.width, '0');
  }
  /* Change one row's rack; the rows after it resequence from the new value,
     rows before it are untouched (A03 -> B02 makes A04 -> B03, A05 -> B04). */
  function resequenceRackNames(names, idx, newName) {
    var out = (names || []).slice();
    if (idx < 0 || idx >= out.length) return out;
    out[idx] = normalizeRackName(newName);
    for (var j = idx + 1; j < out.length; j++) out[j] = rackNameAt(out[idx], j - idx);
    return out;
  }
  /* Model library display name: U + middle dot + type, tight (no spaces). */
  var MODEL_TYPES = ['GPU', 'CPU', 'Switch', 'BMC'];
  function modelDisplay(u, type) {
    var n = Math.max(1, parseInt(u, 10) || 1);
    return type ? (n + 'U·' + String(type)) : (n + 'U');
  }
  function rangesOverlap(aRu, aU, bRu, bU) {
    return aRu <= bRu + bU - 1 && bRu <= aRu + aU - 1;
  }
  /* RU-range conflict check for a manual-input batch.
     items: [{rack, ru, u, model}]; room: the target room (saved data).
     Returns [{kind:'within'|'saved', rack, ru, u, model, existing(dev|null),
     sameModel, from, to}] — 'within' = two new rows overlap each other,
     'saved' = a new row overlaps a device already saved in the room. */
  function checkManualConflicts(room, items) {
    var out = [];
    function push(kind, it, existing, sameModel) {
      out.push({
        kind: kind, rack: it.rack, ru: it.ru, u: it.u, model: it.model,
        existing: existing || null, sameModel: !!sameModel,
        from: it.ru, to: it.ru + it.u - 1, row: it.row == null ? -1 : it.row
      });
    }
    for (var i = 0; i < items.length; i++) {
      for (var j = i + 1; j < items.length; j++) {
        if (rackKey(items[i].rack) === rackKey(items[j].rack) && rangesOverlap(items[i].ru, items[i].u, items[j].ru, items[j].u)) {
          push('within', items[i], null, items[i].model === items[j].model);
        }
      }
    }
    if (room) (items || []).forEach(function (it) {
      var rk = findRack(room, it.rack);
      if (!rk) return;
      var ex = overlap(rk, it.ru, it.u);
      if (ex) push('saved', it, ex, ex.model === it.model);
    });
    return out;
  }

  /* ---------------- Shikra Rack groups ---------------- */
  function shikraRacks(start, size) {
    var out = [];
    for (var i = 0; i < Math.max(0, size | 0); i++) out.push(rackNameAt(start, i));
    return out;
  }
  /* Split a total into sequential bayed groups of `size` each. */
  function shikraGroups(total, start, size) {
    var groups = [], cur = String(start), left = Math.max(0, total | 0);
    size = Math.max(1, size | 0);
    while (left > 0) {
      var s = Math.min(size, left);
      groups.push({ start: cur, size: s, racks: shikraRacks(cur, s) });
      cur = rackNameAt(cur, s);
      left -= s;
    }
    return groups;
  }
  /* After editing group `editedIdx` (its start and/or size): later groups
     resequence from it, then the list is trimmed / auto-extended at the end
     so the sizes sum to `total` exactly. */
  function rebalanceShikraGroups(groups, total, editedIdx) {
    var out = (groups || []).map(function (g) {
      return { start: String(g.start), size: Math.max(1, parseInt(g.size, 10) || 1), room: g.room || '' };
    });
    if (!out.length || !(total > 0)) return out;
    var from = Math.max(0, editedIdx == null ? -1 : editedIdx);
    for (var i = from + 1; i < out.length; i++) out[i].start = rackNameAt(out[i - 1].start, out[i - 1].size);
    function sum() { return out.reduce(function (a, g) { return a + g.size; }, 0); }
    while (out.length && sum() > total) {
      var last = out[out.length - 1], excess = sum() - total;
      if (last.size > excess) { last.size -= excess; break; }
      out.pop();
    }
    while (out.length && sum() < total) {
      var prev = out[out.length - 1];
      out.push({ start: rackNameAt(prev.start, prev.size), size: total - sum(), room: prev.room || '' });
    }
    out.forEach(function (g) { g.racks = shikraRacks(g.start, g.size); });
    return out;
  }

  /* ---------------- floor plan （平面图） ---------------- */
  var FP_TYPES = ['rack', 'shikra', 'switch', 'mixed', 'idf', 'empty', 'none'];
  var FP_RACK_TYPES = ['rack', 'shikra', 'switch', 'mixed'];
  var FP_SWITCH_RES = [/4020/, /5020/, /B4010/i, /7010TX/i];
  function isSwitchModel(model) {
    var m = String(model || '');
    return FP_SWITCH_RES.some(function (re) { return re.test(m); });
  }
  /* Import auto-detect: switch models -> switch cabinet; a rack holding both
     switch and server devices -> mixed (dual color); otherwise server rack.
     Shikra has NO auto-detect keyword — it is never guessed here. */
  function detectFloorCellType(devices) {
    var sw = false, sv = false;
    (devices || []).forEach(function (d) { if (isSwitchModel(d.model)) sw = true; else sv = true; });
    if (sw && sv) return 'mixed';
    if (sw) return 'switch';
    return 'rack';
  }
  /* Row letters go A..Z, then AA, AB, ... AZ, BA, ... (Excel column style),
     so a floor plan is not limited to 26 rows. */
  function fpRowLetter(idx) {
    var n = idx + 1, s = '';
    while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function fpRowIndex(letters) {
    var s = String(letters || '').toUpperCase(), n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i) - 64;
      if (c < 1 || c > 26) return -1;
      n = n * 26 + c;
    }
    return n - 1;
  }
  function fpCellName(rowIdx, colIdx) {
    return fpRowLetter(rowIdx) + String(colIdx + 1).padStart(2, '0');
  }
  /* First-time plan for a room: racks land on their natural cell when their
     name fits the grid (B03 -> row B col 3); the rest fill row-major order. */
  function fpCreatePlan(room, cols, rows, door) {
    cols = Math.max(1, Math.min(100, parseInt(cols, 10) || 12));
    rows = Math.max(1, Math.min(100, parseInt(rows, 10) || 4));
    var plan = { cols: cols, rows: rows, door: { wall: 'bottom', pos: 0.28 }, cells: {}, links: [] };
    if (door && ['bottom', 'top', 'left', 'right'].indexOf(door.wall) >= 0 && isFinite(parseFloat(door.pos))) {
      plan.door = { wall: door.wall, pos: Math.max(0.05, Math.min(0.95, parseFloat(door.pos))) };
    }
    var placed = {};
    (room.racks || []).forEach(function (rk) {
      var m = /^([A-Za-z]+)(\d+)$/.exec(String(rk.name || '').trim());
      if (!m) return;
      var ri = fpRowIndex(m[1]), ci = parseInt(m[2], 10) - 1;
      if (ri < 0 || ri >= rows || ci < 0 || ci >= cols) return;
      var nm = fpCellName(ri, ci);
      if (placed[nm]) return;
      placed[nm] = rk.name;
      plan.cells[nm] = rk.devices.length ? detectFloorCellType(rk.devices) : 'rack';
    });
    var free = [];
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
      var nm2 = fpCellName(r, c);
      if (!placed[nm2]) free.push(nm2);
    }
    (room.racks || []).forEach(function (rk) {
      if (Object.keys(placed).some(function (k) { return placed[k] === rk.name; })) return;
      var cell = free.shift();
      if (!cell) return;
      placed[cell] = rk.name;
      plan.cells[cell] = rk.devices.length ? detectFloorCellType(rk.devices) : 'rack';
    });
    Object.keys(plan.cells).forEach(function (k) { if (!plan.cells[k]) delete plan.cells[k]; });
    return plan;
  }
  /* After one pair of rows is linked manually, the rows after it auto-pair
     in adjacent pairs; a leftover single row stays single. */
  function fpAutoPairs(rowCount, linked) {
    var pairs = [], used = {};
    function link(a, b) {
      if (a == null || b == null) return false;
      var lo = Math.min(a, b), hi = Math.max(a, b);
      if (hi - lo !== 1 || lo < 0 || hi >= rowCount || used[lo] || used[hi]) return false;
      used[lo] = used[hi] = 1;
      pairs.push([lo, hi]);
      return true;
    }
    if (linked && link(linked[0], linked[1])) {
      var start = Math.max(linked[0], linked[1]) + 1;
      for (var i = start; i + 1 < rowCount; i += 2) link(i, i + 1);
    }
    return pairs;
  }
  /* Drag the door: it snaps to the nearest wall; pos is the fraction along it. */
  function fpSnapDoor(w, h, x, y) {
    function clamp(v) { return Math.max(0.05, Math.min(0.95, v)); }
    var dB = h - y, dT = y, dL = x, dR = w - x;
    var m = Math.min(dB, dT, dL, dR);
    if (m === dB) return { wall: 'bottom', pos: clamp(x / w) };
    if (m === dT) return { wall: 'top', pos: clamp(x / w) };
    if (m === dL) return { wall: 'left', pos: clamp(y / h) };
    return { wall: 'right', pos: clamp(y / h) };
  }
  function fpIsRackCell(type) { return FP_RACK_TYPES.indexOf(type) >= 0; }
  /* Fill empty plan cells from the room's existing racks, on their natural
     cell (AB15 -> row AB col 15). Plans created before rows past Z worked
     never placed AA/AB racks, and racks added later only synced on import,
     so opening the plan now back-fills any empty cell that has a rack.
     Manually set types (shikra/idf/none/switch/...) are left alone.
     Returns true when a cell changed. */
  function fpSyncCells(plan, room) {
    if (!plan || !room) return false;
    if (!plan.cells) plan.cells = {};
    var changed = false;
    (room.racks || []).forEach(function (rk) {
      var m = /^([A-Za-z]+)(\d+)$/.exec(String(rk.name || '').trim());
      if (!m) return;
      var ri = fpRowIndex(m[1]), ci = parseInt(m[2], 10) - 1;
      if (ri < 0 || ri >= plan.rows || ci < 0 || ci >= plan.cols) return;
      var nm = fpCellName(ri, ci);
      var cur = plan.cells[nm];
      if (cur) return; /* manual type (incl. 空位) sticks; only fill unset cells */
      plan.cells[nm] = (rk.devices && rk.devices.length) ? detectFloorCellType(rk.devices) : 'rack';
      changed = true;
    });
    return changed;
  }

  return {
    clone: clone, esc: esc, pad2: pad2, today: today, now: now, uid: uid, datedName: datedName,
    DRIVE_FOLDER_NAME: DRIVE_FOLDER_NAME, DRIVE_FILE_NAME: DRIVE_FILE_NAME, SYNC_STATUS: SYNC_STATUS,
    hashContent: hashContent, splitHash: splitHash, mergeRoomDocJson: mergeRoomDocJson, decideSync: decideSync, conflictCopyName: conflictCopyName,
    nextRetryDelay: nextRetryDelay, classifyAuthError: classifyAuthError,
    emptyData: emptyData, normalizeDevice: normalizeDevice, normalizeData: normalizeData,
    normalizeStore: normalizeStore, isStoreJson: isStoreJson, projectSummary: projectSummary,
    ensureSites: ensureSites, siteById: siteById, roomById: roomById, roomStats: roomStats,
    findRack: findRack, findDevice: findDevice, overlap: overlap, exactDup: exactDup,
    libU: libU, libRemember: libRemember, addRoom: addRoom, addRack: addRack, parseRackInput: parseRackInput, addDevice: addDevice,
    allRecords: allRecords, segments: segments, isNew: isNew,
    endpointNorm: endpointNorm, psuParse: psuParse, psuKey: psuKey, devPsuFields: devPsuFields,
    psuFieldName: psuFieldName, conflictGroups: conflictGroups, conflictMap: conflictMap,
    roomConflictCount: roomConflictCount, parseEndpointRu: parseEndpointRu,
    parseEndpointFull: parseEndpointFull, psuLocPort: psuLocPort, devPsuTags: devPsuTags,
    parseSetSize: parseSetSize, setOfRack: setOfRack, recordSetHints: recordSetHints, detectRackSets: detectRackSets,
    summaryFrom: summaryFrom, settleKind: settleKind, settleRows: settleRows, settleSetSummary: settleSetSummary,
    composeEndpoint: composeEndpoint, composePsu: composePsu, emptyEpMap: emptyEpMap, fullEpMap: fullEpMap,
    guessMap: guessMap, mapFingerprint: mapFingerprint, buildItems: buildItems, mergeItems: mergeItems, DEV_HEADERS: DEV_HEADERS, devSheetMap: devSheetMap,
    EP_TYPES: EP_TYPES,
    normalizeRackName: normalizeRackName, rackKey: rackKey, rackNameEq: rackNameEq,
    compareRackNames: compareRackNames, rackInRange: rackInRange, parseRackRange: parseRackRange,
    rackStatus: rackStatus, roomUndoneCount: roomUndoneCount, deviceOptions: deviceOptions,
    racksWithDevice: racksWithDevice, aocLinkCount: aocLinkCount, xyzLabels: xyzLabels,
    pqFilterRecords: pqFilterRecords, pqPaginate: pqPaginate, pqPagePad: pqPagePad, pqSolveFit: pqSolveFit,
    parseFilenameDate: parseFilenameDate, deviceMonth: deviceMonth, roomFallbackMonth: roomFallbackMonth,
    roomBatches: roomBatches, monthCards: monthCards, stampBatchDone: stampBatchDone, buildLabelExports: buildLabelExports,
    SPLIT_ROOT_NAME: SPLIT_ROOT_NAME, SPLIT_VERSION: SPLIT_VERSION, sanitizeSplitName: sanitizeSplitName,
    roomSummary: roomSummary, splitStore: splitStore, mergeSplitFiles: mergeSplitFiles, stampSettledRooms: stampSettledRooms,
    periodStart: periodStart, periodWindow: periodWindow, recentPeriods: recentPeriods, filterDoneInPeriod: filterDoneInPeriod, rowInstaller: rowInstaller, teamGroups: teamGroups, mondayOf: mondayOf, addDays: addDays, teamNoteFor: teamNoteFor, annotateTeamBatches: annotateTeamBatches, roomSetLines: roomSetLines, teamReport: teamReport, teamReportFileName: teamReportFileName,
    splitCounts: splitCounts, storeCounts: storeCounts,
    conflictSignature: conflictSignature, roomOverlapPairs: roomOverlapPairs,
    snapshotConflicts: snapshotConflicts, diffConflicts: diffConflicts,
    parseRuList: parseRuList, ruCount: ruCount, parseRackParts: parseRackParts,
    rackNameAt: rackNameAt, resequenceRackNames: resequenceRackNames,
    MODEL_TYPES: MODEL_TYPES, modelDisplay: modelDisplay, rangesOverlap: rangesOverlap,
    checkManualConflicts: checkManualConflicts, libType: libType,
    shikraRacks: shikraRacks, shikraGroups: shikraGroups, rebalanceShikraGroups: rebalanceShikraGroups,
    FP_TYPES: FP_TYPES, FP_RACK_TYPES: FP_RACK_TYPES, isSwitchModel: isSwitchModel,
    detectFloorCellType: detectFloorCellType, fpCellName: fpCellName, fpRowLetter: fpRowLetter, fpRowIndex: fpRowIndex,
    fpCreatePlan: fpCreatePlan, fpAutoPairs: fpAutoPairs, fpSnapDoor: fpSnapDoor,
    fpIsRackCell: fpIsRackCell, fpSyncCells: fpSyncCells
  };
});
