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
        sets: [], setHints: {}
      };
      (r.racks || []).forEach(function (rk) {
        room.racks.push({ name: String(rk.name || ''), devices: (rk.devices || []).map(normalizeDevice) });
      });
      if (Array.isArray(r.sets)) {
        r.sets.forEach(function (st) {
          if (!st || !Array.isArray(st.members)) return;
          var members = st.members.map(function (x) { return String(x); }).filter(function (nm) {
            return room.racks.some(function (rk) { return rk.name === nm; });
          });
          if (members.length) room.sets.push({ id: st.id || uid(), label: String(st.label || (members.length + 'RS')), size: Math.max(1, parseInt(st.size, 10) || members.length), members: members });
        });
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
      if (e && e.model) out.lib.push({ model: String(e.model), u: Math.max(1, parseInt(e.u, 10) || 1), src: String(e.src || 'manual') });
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
  function libRemember(data, model, u, src) {
    model = String(model || '').trim(); u = parseInt(u, 10);
    if (!model || !(u >= 1)) return;
    for (var i = 0; i < data.lib.length; i++) {
      if (data.lib[i].model === model) { data.lib[i].u = u; data.lib[i].src = src || 'manual'; return; }
    }
    data.lib.push({ model: model, u: u, src: src || 'manual' });
  }
  function addRoom(data, name, loc, totalU, rackSet, siteId) {
    var first = ensureSites(data);
    var sid = siteId || (first && first.id);
    if (!siteById(data, sid)) sid = first ? first.id : null;
    var room = { id: uid(), name: String(name || '').trim(), loc: String(loc || ''), rackSet: String(rackSet || ''), totalU: Math.max(1, parseInt(totalU, 10) || 48), racks: [], sets: [], setHints: {}, siteId: sid };
    data.rooms.push(room);
    return room;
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
    if (fields.psu3) dev.psu3 = fields.psu3;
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
          rows.push({ room: room.name, rack: rk.name, ru: dev.ru, model: dev.model, doneAt: dev.doneAt, set: st ? st.label : '', u: dev.u || '', kind: settleKind(dev) });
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
    ['psu1', 'psu2'].forEach(function (f) { ['Rack', 'Rpdu', 'Port'].forEach(function (p) { m[f + p] = -1; }); });
    return m;
  }
  /* 按表头名猜列映射（桌面自动识别的简化同口径版：包含匹配） */
  /* Column auto-detection: a faithful port of the desktop's elevAutoMap
     (desktop app.js). Base slots are claimed in order rack/ru/model/height/
     room/set, each column used at most once, rack never takes a 'set' column.
     Endpoint/PSU segments are found via per-column context = the group row
     above the header row (merged cells carried right) + the header itself. */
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
        if (pats[slot].some(function (p) { return h.indexOf(p) >= 0; })) { m[slot] = i; used[i] = 1; break; }
      }
    });
    var structural = {};
    [m.rack, m.ru, m.model, m.height].forEach(function (i) { if (i >= 0) structural[i] = 1; });
    var grp = '', contexts = headers.map(function (h, i) {
      var g = groupRow && groupRow[i] != null ? String(groupRow[i]).trim() : '';
      if (g) grp = g;
      return (grp + ' ' + String(h == null ? '' : h)).toLowerCase();
    });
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
    ['psu1', 'psu2'].forEach(function (key) {
      var cols = [];
      contexts.forEach(function (c, i) { if (c.replace(/\s+/g, '').indexOf(key) >= 0) cols.push(i); });
      m[key + 'Rack'] = pickFrom(cols, function (h) { return h.indexOf('rack') >= 0 || h.indexOf('loc') >= 0 || h.indexOf('机柜') >= 0; });
      m[key + 'Rpdu'] = pickFrom(cols, function (h) { return h.indexOf('rpdu') >= 0; });
      m[key + 'Port'] = pickFrom(cols, function (h) { return h.indexOf('port') >= 0 || h.indexOf('端口') >= 0; });
    });
    return m;
  }
  function buildItems(aoa, headerRow, map, teamName) {
    var m = map, items = [];
    aoa.slice(headerRow).forEach(function (row) {
      function cell(i) { return i >= 0 ? String(row[i] == null ? '' : row[i]).trim() : ''; }
      var rackName = cell(m.rack), model = cell(m.model), ru = parseInt(cell(m.ru), 10);
      if (!rackName || !model || !(ru >= 1)) return;
      var u = m.height >= 0 ? parseInt(cell(m.height), 10) : NaN;
      var uSrc = null;
      if (u >= 1) uSrc = 'col'; else u = null;
      items.push({
        rackName: rackName, model: model, ru: ru, u: u, uSrc: uSrc, setVal: cell(m.set),
        roomVal: cell(m.room), team: (teamName || '').trim(), port: '',
        eth0: composeEndpoint(cell, m, 'eth0'), eth1: composeEndpoint(cell, m, 'eth1'), bmc: composeEndpoint(cell, m, 'bmc'),
        psu1: composePsu(cell, m, 'psu1'), psu2: composePsu(cell, m, 'psu2')
      });
    });
    return items;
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

  return {
    clone: clone, esc: esc, pad2: pad2, today: today, now: now, uid: uid, datedName: datedName,
    DRIVE_FOLDER_NAME: DRIVE_FOLDER_NAME, DRIVE_FILE_NAME: DRIVE_FILE_NAME, SYNC_STATUS: SYNC_STATUS,
    hashContent: hashContent, decideSync: decideSync, conflictCopyName: conflictCopyName,
    nextRetryDelay: nextRetryDelay, classifyAuthError: classifyAuthError,
    emptyData: emptyData, normalizeDevice: normalizeDevice, normalizeData: normalizeData,
    normalizeStore: normalizeStore, isStoreJson: isStoreJson, projectSummary: projectSummary,
    ensureSites: ensureSites, siteById: siteById, roomById: roomById, roomStats: roomStats,
    findRack: findRack, findDevice: findDevice, overlap: overlap, exactDup: exactDup,
    libU: libU, libRemember: libRemember, addRoom: addRoom, addRack: addRack, addDevice: addDevice,
    allRecords: allRecords, segments: segments, isNew: isNew,
    endpointNorm: endpointNorm, psuParse: psuParse, psuKey: psuKey, devPsuFields: devPsuFields,
    psuFieldName: psuFieldName, conflictGroups: conflictGroups, conflictMap: conflictMap,
    roomConflictCount: roomConflictCount, parseEndpointRu: parseEndpointRu,
    parseEndpointFull: parseEndpointFull, psuLocPort: psuLocPort, devPsuTags: devPsuTags,
    parseSetSize: parseSetSize, setOfRack: setOfRack, recordSetHints: recordSetHints, detectRackSets: detectRackSets,
    summaryFrom: summaryFrom, settleKind: settleKind, settleRows: settleRows, settleSetSummary: settleSetSummary,
    composeEndpoint: composeEndpoint, composePsu: composePsu, emptyEpMap: emptyEpMap,
    guessMap: guessMap, buildItems: buildItems, DEV_HEADERS: DEV_HEADERS, devSheetMap: devSheetMap,
    EP_TYPES: EP_TYPES
  };
});
