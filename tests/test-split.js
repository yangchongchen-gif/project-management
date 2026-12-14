'use strict';
/* Split-storage + V3.18 helper tests (spec: ~/workspace/split-storage-spec.md). */
const assert = require('assert');
const C = require('../core.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('  ok -', name); }

/* Fixture mirroring the user's real shape: BD/AE with ST210+ST220 (205 racks, 881 devices) + empty project ali. */
function bigStore() {
  let seq = 0;
  function dev(u, model, date, done) {
    seq++;
    return { id: 'dev' + seq, model, ru: ((seq - 1) % 40) + 1, u, installDate: date, doneAt: done ? '2026-11-28' : '', team: '', port: '', batch: 1, eth0: '', eth1: '', bmc: '', psu1: '', psu2: '', extra: {} };
  }
  function room(id, name, nRacks, nDev, siteId) {
    const racks = [];
    let left = nDev;
    for (let i = 0; i < nRacks; i++) {
      const take = Math.min(left, Math.ceil(nDev / nRacks) + 1); left -= take;
      const devs = [];
      for (let j = 0; j < take; j++) devs.push(dev(2, 'B4010', j % 3 === 0 ? '2026-11-24' : '2026-11-25', j % 5 === 0));
      racks.push({ name: 'A' + (i + 1), devices: devs });
    }
    return { id, name, loc: '', rackSet: '', totalU: 48, siteId, racks, sets: [], setHints: {}, batchStatus: { '2026-11-24': 'progress' } };
  }
  const r1 = room('rm1', 'ST210', 120, 500, 'siteAE');
  const r2 = room('rm2', 'ST220', 85, 381, 'siteAE');
  return {
    activeId: 'pBD',
    projects: [
      { id: 'pBD', name: 'BD', boardStatus: 'backlog', data: { rooms: [r1, r2], sites: [{ id: 'siteAE', name: 'AE' }], lib: [], batchSeq: 1, maps: {}, srcFile: '', srcSheets: {} } },
      { id: 'pAli', name: 'ali', boardStatus: 'backlog', data: { rooms: [], sites: [{ id: 'siteX', name: '默认机房' }], lib: [], batchSeq: 0, maps: {}, srcFile: '', srcSheets: {} } }
    ]
  };
}

ok('split/merge round-trip on BD fixture: counts equal (2 proj, 205 racks, 881 devices)', () => {
  const norm = C.normalizeStore(JSON.parse(JSON.stringify(bigStore())), 'x', '默认机房');
  const before = C.storeCounts(norm);
  assert.deepStrictEqual(before, { projects: 2, sites: 2, rooms: 2, racks: 205, devices: 881 });
  const files = C.splitStore(norm, 1700000000000, '2026-11');
  const paths = files.map(f => f.path);
  assert.ok(paths.includes('LabelTool 索引.json'));
  assert.ok(paths.includes('BD/BD.json'));
  assert.ok(paths.includes('BD/AE/AE.json'));
  assert.ok(paths.includes('BD/AE/ST210.json'), 'one room file per room, no month level');
  assert.ok(paths.includes('BD/AE/ST220.json'));
  assert.ok(!paths.some(x => x.includes('2026-11')), 'no month folders anywhere');
  files.forEach(f => assert.strictEqual(f.json.splitVersion, 1));
  const merged = C.mergeSplitFiles(files);
  assert.deepStrictEqual(C.storeCounts(merged), before);
  const again = C.normalizeStore(JSON.parse(JSON.stringify(merged)), 'x', '默认机房');
  assert.deepStrictEqual(C.storeCounts(again), before);
  const st210 = merged.projects[0].data.rooms.filter(r => r.name === 'ST210')[0];
  assert.strictEqual(st210.batchStatus['2026-11-24'], 'progress', 'batchStatus survives round-trip');
  // within-rack device order preserved exactly (no month slicing/reordering)
  const idSeq = st => st.projects[0].data.rooms.map(r => r.racks.map(rk => rk.devices.map(d => d.id).join(',')).join('|')).join('#');
  assert.strictEqual(idSeq(merged), idSeq(norm), 'device order identical after round-trip');
  // installDate / doneAt never dropped
  const d0 = st210.racks[0].devices[0];
  assert.ok(/^2026-11-2[45]$/.test(d0.installDate));
});

ok('migration path: legacy JSON -> split -> merge -> counts equal', () => {
  const legacyText = JSON.stringify(bigStore());
  assert.strictEqual(C.isStoreJson(legacyText), true);
  const legacy = C.normalizeStore(JSON.parse(legacyText), 'x', '默认机房');
  const files = C.splitStore(legacy, Date.now(), '2026-11');
  const merged = C.mergeSplitFiles(files);
  assert.deepStrictEqual(C.storeCounts(merged), C.storeCounts(legacy));
});

ok('roomSummary: racks/devices/done/models sorted by u then model', () => {
  const s = C.roomSummary({ racks: [{ name: 'A01', devices: [
    { model: 'B', u: 2, doneAt: 'x' }, { model: 'A', u: 2, doneAt: '' }, { model: 'A', u: 1, doneAt: '' }
  ] }] });
  assert.strictEqual(s.racks, 1);
  assert.strictEqual(s.devices, 3); assert.strictEqual(s.done, 1);
  assert.deepStrictEqual(s.models, [{ model: 'A', u: 1, count: 1 }, { model: 'A', u: 2, count: 1 }, { model: 'B', u: 2, count: 1 }]);
});

ok('parseFilenameDate: MMDDYYYY / MMDD / MM_DD / no-prefix / invalid', () => {
  const now = new Date(2026, 10, 30);
  assert.strictEqual(C.parseFilenameDate('11202026 ST210.xlsx', now), '2026-11-20');
  assert.strictEqual(C.parseFilenameDate('1120 devices.xlsx', now), '2026-11-20');
  assert.strictEqual(C.parseFilenameDate('11_20_devices.xlsx', now), '2026-11-20');
  assert.strictEqual(C.parseFilenameDate('ST210 11202026.xlsx', now), null);
  assert.strictEqual(C.parseFilenameDate('13302026 x.xlsx', now), null);
  assert.strictEqual(C.parseFilenameDate('02302026 x.xlsx', now), null);
  assert.strictEqual(C.parseFilenameDate('plain.xlsx', now), null);
});

ok('rack normalization + insensitive matching', () => {
  assert.strictEqual(C.normalizeRackName('A1'), 'A01');
  assert.strictEqual(C.normalizeRackName('a01'), 'A01');
  assert.strictEqual(C.normalizeRackName('B20'), 'B20');
  assert.strictEqual(C.normalizeRackName('SW-1'), 'SW-1');
  assert.strictEqual(C.rackNameEq('A01', 'a1'), true);
  assert.strictEqual(C.rackNameEq('A01', 'A02'), false);
  const r = C.parseRackRange('a1-A4');
  assert.deepStrictEqual(r, { lo: 'A01', hi: 'A04' });
  assert.strictEqual(C.rackInRange('a03', r.lo, r.hi), true);
  assert.strictEqual(C.rackInRange('A05', r.lo, r.hi), false);
});

ok('batch grouping + month-card merge derivation', () => {
  const norm = C.normalizeStore(JSON.parse(JSON.stringify(bigStore())), 'x', '默认机房');
  const p = norm.projects[0], room = p.data.rooms[0];
  const batches = C.roomBatches(p, room);
  assert.strictEqual(batches.length, 2);
  assert.strictEqual(batches[0].date, '2026-11-24');
  assert.strictEqual(batches.reduce((a, b) => a + b.count, 0), 500);
  assert.ok(batches[0].rackRange.indexOf('—') > 0);
  assert.ok(batches[0].models.length >= 1);
  room.batchStatus = { '2026-11-24': 'done', '2026-11-25': 'done' };
  const cards = C.monthCards(C.roomBatches(p, room));
  assert.strictEqual(cards.length, 1);
  assert.strictEqual(cards[0].month, '2026-11');
  assert.strictEqual(cards[0].count, 500);
});

ok('drag-to-done stamping: undone stamped, already-done kept', () => {
  const data = C.normalizeData({ sites: [{ id: 's1', name: 'AE' }], rooms: [{ id: 'r1', name: 'ST210', siteId: 's1', racks: [{ name: 'A01', devices: [
    { id: 'x1', model: 'M', ru: 1, u: 2, installDate: '2026-11-24', doneAt: '' },
    { id: 'x2', model: 'M', ru: 3, u: 2, installDate: '2026-11-24', doneAt: '2026-11-20' },
    { id: 'x3', model: 'M', ru: 5, u: 2, installDate: '2026-11-25', doneAt: '' }
  ] }] }] }, '默认机房');
  const room = data.rooms[0];
  const n = C.stampBatchDone(room, '2026-11-24', '2026-11-30');
  assert.strictEqual(n, 1);
  assert.strictEqual(room.racks[0].devices[0].doneAt, '2026-11-30');
  assert.strictEqual(room.racks[0].devices[1].doneAt, '2026-11-20');
  assert.strictEqual(room.racks[0].devices[2].doneAt, '');
});

ok('xyz numbering: bare for <=1 AOC link, stacked a/b for multi, BMC adds nothing, continuation by index', () => {
  const recs = [
    { dev: { eth0: 'S · RU1 · P1', eth1: '', bmc: 'S · RU2 · P1' } },
    { dev: { eth0: 'S · RU1 · P2', eth1: 'S · RU1 · P3', bmc: '' } },
    { dev: { eth0: '', eth1: '', bmc: 'S · RU2 · P9' } }
  ];
  assert.deepStrictEqual(C.xyzLabels(recs), ['1', 'a2\nb2', '3']);
});

ok('pqFilterRecords: rack range (insensitive) + device mode', () => {
  const recs = ['A01', 'a2', 'A05', 'B01'].map(nm => ({ rack: { name: nm }, dev: { u: 2, model: 'M' + nm } }));
  const byRange = C.pqFilterRecords(recs, { mode: 'rack', range: 'A1-A4' });
  assert.deepStrictEqual(byRange.map(r => r.rack.name), ['A01', 'a2']);
  const byDev = C.pqFilterRecords(recs, { mode: 'device', value: '2U - MA05' });
  assert.strictEqual(byDev.length, 1);
  assert.strictEqual(C.pqFilterRecords(recs, { mode: 'all' }).length, 4);
});

ok('deviceOptions: distinct `uU - model` sorted by height then model; racksWithDevice', () => {
  const room = { racks: [
    { name: 'A01', devices: [{ u: 4, model: 'Z' }, { u: 2, model: 'B' }] },
    { name: 'A02', devices: [{ u: 2, model: 'B' }, { u: 2, model: 'A' }] }
  ] };
  assert.deepStrictEqual(C.deviceOptions(room).map(o => o.label), ['2U - A', '2U - B', '4U - Z']);
  assert.deepStrictEqual(C.racksWithDevice(room, 2, 'B'), ['A01', 'A02']);
});

ok('rackStatus priority new > undone > done; empty = ""; roomUndoneCount', () => {
  const data = { batchSeq: 3 };
  assert.strictEqual(C.rackStatus(data, { devices: [] }), '');
  assert.strictEqual(C.rackStatus(data, { devices: [{ batch: 3, doneAt: 'x' }, { batch: 1, doneAt: '' }] }), 'new');
  assert.strictEqual(C.rackStatus(data, { devices: [{ batch: 1, doneAt: '' }] }), 'undone');
  assert.strictEqual(C.rackStatus(data, { devices: [{ batch: 1, doneAt: 'x' }] }), 'done');
  assert.strictEqual(C.roomUndoneCount({ racks: [{ devices: [{ doneAt: '' }, { doneAt: 'x' }] }] }), 1);
});

ok('pqPaginate single-pass: no stub pages; pqPagePad fills non-last pages only', () => {
  const hs = []; for (let i = 0; i < 100; i++) hs.push(20);
  const pg = C.pqPaginate(100, hs, 30, 50, 1060, 28);
  assert.deepStrictEqual(pg.pages.map(p => p.length), [50, 50]);
  assert.ok(C.pqPagePad(pg.pages, pg.usedList, 1, 1030, 5) === 5);
});

ok('batchInstaller persists through normalize + split/merge round-trip', () => {
  const raw = bigStore();
  raw.projects[0].data.rooms[0].batchInstaller = { '2026-11-24': '张三' };
  const norm = C.normalizeStore(JSON.parse(JSON.stringify(raw)), 'x', '默认机房');
  assert.strictEqual(norm.projects[0].data.rooms[0].batchInstaller['2026-11-24'], '张三');
  const files = C.splitStore(norm, 1700000000000, '2026-11');
  const roomFile = files.filter(f => f.path === 'BD/AE/ST210.json')[0];
  assert.strictEqual(roomFile.json.batchInstaller['2026-11-24'], '张三');
  const merged = C.mergeSplitFiles(files);
  assert.strictEqual(merged.projects[0].data.rooms[0].batchInstaller['2026-11-24'], '张三');
  const b = C.roomBatches(merged.projects[0], merged.projects[0].data.rooms[0]);
  assert.strictEqual(b[0].installer, '张三');
});

ok('add-path conflict diff: December add conflicting with November device = 1 new; pre-existing not re-reported; clean add = none', () => {
  const data = C.normalizeData({ sites: [{ id: 's1', name: 'AE' }], rooms: [{ id: 'r1', name: 'ST210', siteId: 's1', racks: [{ name: 'A01', devices: [
    { id: 'nov1', model: 'M', ru: 10, u: 2, installDate: '2026-11-20', eth0: 'SW1 · RU10 · P1' }
  ] }] }] }, '默认机房');
  const room = data.rooms[0];
  const snap0 = C.snapshotConflicts(data);
  assert.deepStrictEqual(C.diffConflicts(snap0, data), []);
  room.racks[0].devices.push(C.normalizeDevice({ id: 'dec1', model: 'M', ru: 20, u: 2, installDate: '2026-12-03', eth0: 'SW1 · RU10 · P1' }));
  const diff = C.diffConflicts(snap0, data);
  assert.strictEqual(diff.length, 1);
  assert.strictEqual(diff[0].port, 1);
  assert.strictEqual(diff[0].total, 1);
  const snap1 = C.snapshotConflicts(data);
  room.racks[0].devices.push(C.normalizeDevice({ id: 'dec2', model: 'M', ru: 30, u: 2, installDate: '2026-12-04', eth0: 'SW1 · RU12 · P9' }));
  assert.deepStrictEqual(C.diffConflicts(snap1, data), [], 'no new conflict -> no prompt');
});

ok('settledAt: normalize + split/merge round-trip + site-doc mirror; empty-installDate device stays in the single room file', () => {
  const raw = bigStore();
  raw.projects[0].data.rooms[0].settledAt = { '2026-11': '2026-12-05T14:30:00' };
  raw.projects[0].data.rooms[0].racks[0].devices.push({ id: 'nodate1', model: 'B4010', ru: 47, u: 2, installDate: '', doneAt: '', team: '', port: '', batch: 1, eth0: '', eth1: '', bmc: '', psu1: '', psu2: '', extra: {} });
  const norm = C.normalizeStore(JSON.parse(JSON.stringify(raw)), 'x', '默认机房');
  assert.strictEqual(norm.projects[0].data.rooms[0].settledAt['2026-11'], '2026-12-05T14:30:00', 'normalize preserves settledAt');
  const files = C.splitStore(norm, 1700000000000);
  const roomFiles = files.filter(f => f.json.kind === 'lt-split-room' && f.json.roomId === 'rm1');
  assert.strictEqual(roomFiles.length, 1, 'exactly one room file for ST210');
  assert.strictEqual(roomFiles[0].json.settledAt['2026-11'], '2026-12-05T14:30:00', 'room file carries settledAt top-level');
  assert.ok(JSON.stringify(roomFiles[0].json).includes('nodate1'), 'empty-installDate device is in the room file');
  const siteDoc = files.filter(f => f.path === 'BD/AE/AE.json')[0];
  const entry = siteDoc.json.rooms.filter(r => r.id === 'rm1')[0];
  assert.strictEqual(entry.file, 'ST210.json');
  assert.strictEqual(entry.summary.devices, 501);
  assert.strictEqual(entry.settledAt['2026-11'], '2026-12-05T14:30:00', 'site doc mirrors settledAt');
  const merged = C.mergeSplitFiles(files);
  assert.strictEqual(merged.projects[0].data.rooms[0].settledAt['2026-11'], '2026-12-05T14:30:00', 'merge restores settledAt');
  assert.strictEqual(C.storeCounts(merged).devices, 882);
});

ok('stampSettledRooms: export rows stamp the right (room, install-month) keys; re-export overwrites', () => {
  const data = C.normalizeData({ sites: [{ id: 's1', name: 'AE' }], rooms: [
    { id: 'r1', name: 'ST210', siteId: 's1', racks: [{ name: 'A01', devices: [] }] },
    { id: 'r2', name: 'ST220', siteId: 's1', racks: [{ name: 'B01', devices: [] }] }
  ] }, '默认机房');
  const rows = [
    { room: 'ST210', installDate: '2026-11-24' }, { room: 'ST210', installDate: '2026-11-25' },
    { room: 'ST210', installDate: '2026-12-02' }, { room: 'ST220', installDate: '2026-11-10' }
  ];
  const stamped = C.stampSettledRooms(data, rows, '2026-12-05T14:30:00');
  assert.deepStrictEqual(stamped.map(x => x.roomName + '|' + x.month).sort(), ['ST210|2026-11', 'ST210|2026-12', 'ST220|2026-11']);
  assert.strictEqual(data.rooms[0].settledAt['2026-11'], '2026-12-05T14:30:00');
  assert.strictEqual(data.rooms[0].settledAt['2026-12'], '2026-12-05T14:30:00');
  assert.strictEqual(data.rooms[1].settledAt['2026-11'], '2026-12-05T14:30:00');
  C.stampSettledRooms(data, [{ room: 'ST210', installDate: '2026-11-24' }], '2026-12-06T09:00:00');
  assert.strictEqual(data.rooms[0].settledAt['2026-11'], '2026-12-06T09:00:00', 're-export re-stamps');
  // month cards surface the stamp
  const proj = { id: 'p', name: 'BD', data };
  data.rooms[0].racks[0].devices.push(C.normalizeDevice({ id: 'sv1', model: 'M', ru: 1, u: 2, installDate: '2026-11-24', doneAt: '2026-11-28' }));
  data.rooms[0].batchStatus = { '2026-11-24': 'done' };
  const cards = C.monthCards(C.roomBatches(proj, data.rooms[0]));
  assert.strictEqual(cards[0].settledAt, '2026-12-06T09:00:00');
});

ok('monthCards setLines: sets counted once per size, only when a member rack has devices that month; unsettled month has no stamp', () => {
  const data = C.normalizeData({ sites: [{ id: 's1', name: 'AE' }], rooms: [{ id: 'r1', name: 'ST220', siteId: 's1',
    sets: [
      { id: 'a', label: '4RS', size: 4, members: ['A01', 'A02'] },
      { id: 'b', label: '5RS', size: 5, members: ['B01', 'B02'] },
      { id: 'c', label: '5RS', size: 5, members: ['C01', 'C02'] },
      { id: 'd', label: '3RS', size: 3, members: ['D01', 'D02'] }
    ],
    racks: [
      { name: 'A01', devices: [{ id: 's1', model: 'M', ru: 1, u: 2, installDate: '2026-11-03', doneAt: '2026-11-20' }] },
      { name: 'B01', devices: [{ id: 's2', model: 'M', ru: 1, u: 2, installDate: '2026-11-03', doneAt: '2026-11-20' }] },
      { name: 'C01', devices: [{ id: 's3', model: 'M', ru: 1, u: 2, installDate: '2026-11-04', doneAt: '2026-11-20' }] },
      { name: 'D01', devices: [{ id: 's4', model: 'M', ru: 1, u: 2, installDate: '2026-12-01', doneAt: '2026-12-02' }] }
    ] }] }, '默认机房');
  const room = data.rooms[0];
  room.batchStatus = { '2026-11-03': 'done', '2026-11-04': 'done', '2026-12-01': 'done' };
  const proj = { id: 'p', name: 'BD', data };
  const cards = C.monthCards(C.roomBatches(proj, room));
  const nov = cards.filter(c => c.month === '2026-11')[0];
  assert.deepStrictEqual(nov.setLines, [{ size: 4, count: 1, groups: [['A01']] }, { size: 5, count: 2, groups: [['B01'], ['C01']] }]);
  assert.strictEqual(nov.settledAt, '', 'no stamp -> card renders 未结');
  const dec = cards.filter(c => c.month === '2026-12')[0];
  assert.deepStrictEqual(dec.setLines, [{ size: 3, count: 1, groups: [['D01']] }], 'December set counted in December only');
});

ok('team settlement periods: weekly Monday window, biweekly anchor blocks, doneAt window filter', () => {
  assert.strictEqual(C.mondayOf('2026-12-03'), '2026-11-30'); // Thursday -> Monday Nov 30
  assert.strictEqual(C.periodStart('week', '2026-12-03'), '2026-11-30');
  const w = C.periodWindow('week', '2026-11-30');
  assert.deepStrictEqual(w, { start: '2026-11-30', end: '2026-12-07', days: 7 });
  const b0 = C.periodStart('biweek', '2026-01-06');
  assert.strictEqual(b0, '2026-01-05', 'biweekly blocks anchor on 2026-01-05 (Monday)');
  assert.strictEqual(C.periodStart('biweek', '2026-01-20'), '2026-01-19');
  const periods = C.recentPeriods('week', '2026-12-03', 8);
  assert.strictEqual(periods.length, 8);
  assert.strictEqual(periods[0].start, '2026-11-30');
  assert.strictEqual(periods[0].label, '2026-11-30 ~ 2026-12-06');
  const rows = [
    { doneAt: '2026-11-29' }, { doneAt: '2026-11-30' }, { doneAt: '2026-12-06' }, { doneAt: '2026-12-07' }, { doneAt: '' }
  ];
  assert.deepStrictEqual(C.filterDoneInPeriod(rows, w.start, w.end).map(r => r.doneAt), ['2026-11-30', '2026-12-06']);
});

ok('teamGroups: attribution by batch installer; batches without installer group under unspecified (last)', () => {
  const data = C.normalizeData({ sites: [{ id: 's1', name: 'AE' }], rooms: [{ id: 'r1', name: 'ST210', siteId: 's1',
    batchInstaller: { '2026-11-24': '张三' },
    racks: [{ name: 'A01', devices: [] }] }] }, '默认机房');
  const rows = [
    { room: 'ST210', installDate: '2026-11-24', model: 'M', u: 2, doneAt: '2026-12-01' },
    { room: 'ST210', installDate: '2026-11-24', model: 'M', u: 2, doneAt: '2026-12-01' },
    { room: 'ST210', installDate: '2026-11-25', model: 'N', u: 1, doneAt: '2026-12-02' }
  ];
  const groups = C.teamGroups(data, rows);
  assert.strictEqual(groups.length, 2);
  assert.strictEqual(groups[0].installer, '张三');
  assert.strictEqual(groups[0].count, 2);
  assert.strictEqual(groups[1].installer, '', 'unspecified group last');
  assert.strictEqual(groups[1].count, 1);
});

ok('batchTeamNote + project.teamName survive normalize + split/merge; annotation format AA team（11/29）结； later run overwrites', () => {
  assert.strictEqual(C.teamNoteFor('AA team', '2026-11-29'), 'AA team（11/29）结');
  assert.strictEqual(C.teamNoteFor('B组', '2026-12-05'), 'B组（12/5）结');
  const raw = bigStore();
  raw.projects[0].teamName = 'AA team';
  raw.projects[0].data.rooms[0].batchTeamNote = { '2026-11-24': 'AA team（11/29）结' };
  const norm = C.normalizeStore(JSON.parse(JSON.stringify(raw)), 'x', '默认机房');
  assert.strictEqual(norm.projects[0].teamName, 'AA team');
  assert.strictEqual(norm.projects[0].data.rooms[0].batchTeamNote['2026-11-24'], 'AA team（11/29）结');
  const files = C.splitStore(norm, 1700000000000);
  const main = files.filter(f => f.path === 'BD/BD.json')[0];
  assert.strictEqual(main.json.project.teamName, 'AA team', 'teamName in main doc project object');
  const roomFile = files.filter(f => f.path === 'BD/AE/ST210.json')[0];
  assert.strictEqual(roomFile.json.batchTeamNote['2026-11-24'], 'AA team（11/29）结', 'batchTeamNote top-level in room file');
  const siteDoc = files.filter(f => f.path === 'BD/AE/AE.json')[0];
  assert.ok(!('batchTeamNote' in (siteDoc.json.rooms[0] || {})), 'site doc does not mirror batchTeamNote');
  const merged = C.mergeSplitFiles(files);
  assert.strictEqual(merged.projects[0].teamName, 'AA team');
  assert.strictEqual(merged.projects[0].data.rooms[0].batchTeamNote['2026-11-24'], 'AA team（11/29）结');
  const b = C.roomBatches(merged.projects[0], merged.projects[0].data.rooms[0]);
  assert.strictEqual(b[0].teamNote, 'AA team（11/29）结', 'batch card surface reads the note');
  // annotate + overwrite
  const data = merged.projects[0].data;
  const rows = [{ room: 'ST210', installDate: '2026-11-24' }, { room: 'ST210', installDate: '2026-11-25' }, { room: 'ST220', installDate: '' }];
  const ann = C.annotateTeamBatches(data, rows, C.teamNoteFor('AA team', '2026-12-05'));
  assert.strictEqual(ann.length, 2, 'only batches with a real installDate are annotated');
  assert.strictEqual(data.rooms[0].batchTeamNote['2026-11-24'], 'AA team（12/5）结', 'newest annotation overwrites');
  assert.strictEqual(data.rooms[0].batchTeamNote['2026-11-25'], 'AA team（12/5）结');
});

ok('teamReport layout matches the approved sample structure (batch room + U-row room + RS note + totals + reference + annotation)', () => {
  let seq = 0;
  function mkDevs(room, rackName, n, installDate, u, doneAt) {
    const rk = room.racks.filter(r => r.name === rackName)[0];
    for (let i = 0; i < n; i++) rk.devices.push({ id: 't' + (++seq), model: 'M' + u, ru: (i % 40) + 1, u, installDate, doneAt, team: '', port: '', batch: 1, eth0: '', eth1: '', bmc: '', psu1: '', psu2: '', extra: {} });
  }
  const data = C.normalizeData({ sites: [{ id: 's1', name: 'AE' }], rooms: [
    { id: 'r1', name: 'ST210', siteId: 's1', racks: [{ name: 'A01', devices: [] }, { name: 'A02', devices: [] }] },
    { id: 'r2', name: 'ST220', siteId: 's1', sets: [
      { id: 'x1', label: '4RS', size: 4, members: ['B01'] },
      { id: 'x2', label: '5RS', size: 5, members: ['B02'] },
      { id: 'x3', label: '5RS', size: 5, members: ['B03'] }
    ], racks: [{ name: 'B01', devices: [] }, { name: 'B02', devices: [] }, { name: 'B03', devices: [] }] }
  ] }, '默认机房');
  const st210 = data.rooms[0], st220 = data.rooms[1];
  mkDevs(st210, 'A01', 21, '2026-11-24', 2, '2026-11-26');
  mkDevs(st210, 'A02', 60, '2026-11-25', 2, '2026-11-27');
  // ST220: batches only partially completed in the period -> U rows (110 of 150 @2U, 200 of 250 @3U)
  mkDevs(st220, 'B01', 150, '2026-11-10', 2, '');
  mkDevs(st220, 'B02', 200, '2026-11-12', 3, '');
  mkDevs(st220, 'B03', 50, '2026-11-12', 3, '');
  st220.racks[0].devices.slice(0, 110).forEach(dv => { dv.doneAt = '2026-11-20'; });
  st220.racks[1].devices.slice(0, 150).forEach(dv => { dv.doneAt = '2026-11-21'; });
  st220.racks[2].devices.forEach(dv => { dv.doneAt = '2026-11-21'; });
  const project = { id: 'pBD', name: 'BD', boardStatus: 'backlog', teamName: 'AA team', data };
  const rows = C.filterDoneInPeriod(C.settleRows(data), '2026-11-16', '2026-11-30');
  assert.strictEqual(rows.length, 391);
  const rep = C.teamReport(project, rows, { teamName: 'AA team', cycle: 'biweek', start: '2026-11-16', runDate: '2026-11-29' });
  const A = rep.aoa;
  assert.strictEqual(rep.sheetName, 'Team Settlement Report');
  assert.deepStrictEqual(A[0], ['Team Settlement Report']);
  assert.deepStrictEqual(A[1], ['Team: AA team']);
  assert.deepStrictEqual(A[2], ['Settlement period: 2026-11-16 ~ 2026-11-29 (Biweekly)']);
  assert.deepStrictEqual(A[3], ['Project: BD\u3000\u3000Site: AE']);
  assert.deepStrictEqual(A[4], []);
  assert.deepStrictEqual(A[5], ['Date', 'Room', 'Equipment / Details', 'Qty (units)', 'Notes']);
  assert.deepStrictEqual(A[6], ['11/24', 'ST210', 'Batch added that day', 21, '']);
  assert.deepStrictEqual(A[7], ['11/25', 'ST210', 'Batch added that day', 60, '']);
  assert.deepStrictEqual(A[8], ['', 'ST210', 'Subtotal (this period)', 81, '']);
  assert.deepStrictEqual(A[9], []);
  assert.deepStrictEqual(A[10], ['Nov', 'ST220', '2U equipment', 110, '']);
  assert.deepStrictEqual(A[11], ['Nov', 'ST220', '3U equipment', 200, '']);
  assert.deepStrictEqual(A[12], ['', 'ST220', 'Subtotal (this month)', 310, 'RS4 - 1 set；RS5 - 2 set']);
  assert.deepStrictEqual(A[13], ['', 'Total', 'Settlement grand total', 391, '']);
  assert.deepStrictEqual(A[14], []);
  assert.deepStrictEqual(A[15], ['Cumulative by room (reference): ST210 2 racks · 81 units; ST220 3 racks · 400 units; Project total 5 racks · 481 units']);
  assert.deepStrictEqual(A[16], ['Settlement note: AA team（11/29）结']);
  assert.deepStrictEqual(rep.merges, [1, 2, 3, 4, 16, 17]);
  assert.strictEqual(rep.total, 391);
});

ok('teamReportFileName: English pattern, no duplicated "team", illegal chars stripped (filename only)', () => {
  const ref = new Date(2026, 10, 30);
  assert.strictEqual(C.teamReportFileName('Soltan', ref), '11_30_2026_Soltan team settlement.xlsx');
  assert.strictEqual(C.teamReportFileName('AA team', ref), '11_30_2026_AA team settlement.xlsx');
  assert.strictEqual(C.teamReportFileName('AA Team', ref), '11_30_2026_AA Team settlement.xlsx');
  assert.strictEqual(C.teamReportFileName('A/B:C*D?', ref), '11_30_2026_ABCD team settlement.xlsx');
  assert.strictEqual(C.teamReportFileName('  Soltan  ', ref), '11_30_2026_Soltan team settlement.xlsx');
});

ok('board status sync: splitHash ignores savedAt, changes with batchStatus, merge retains status', () => {
  const store = bigStore();
  const f1 = C.splitStore(store, 1000);
  const f2 = C.splitStore(store, 2000);
  f1.forEach((f, i) => assert.strictEqual(C.splitHash(f.json), C.splitHash(f2[i].json), 'savedAt-only diff hashes equal: ' + f.path));
  const roomFile = f1.filter(f => f.json.kind === 'lt-split-room')[0];
  const dragged = JSON.parse(JSON.stringify(roomFile.json));
  dragged.batchStatus['2026-11-24'] = 'done';
  assert.notStrictEqual(C.splitHash(dragged), C.splitHash(roomFile.json), 'drag changes hash');
  const merged = C.mergeSplitFiles(f1.map(f => f === roomFile ? { path: f.path, json: dragged } : f));
  const room = merged.projects[0].data.rooms.filter(r => r.id === dragged.roomId)[0];
  assert.strictEqual(room.batchStatus['2026-11-24'], 'done', 'pulled status retained after merge');
  const fpDragged = JSON.parse(JSON.stringify(roomFile.json));
  fpDragged.room.floorPlan = { cols: 12, rows: 4, door: { wall: 'bottom', pos: 0.28 }, cells: { A01: 'shikra' }, links: [['A', 'B']] };
  assert.notStrictEqual(C.splitHash(fpDragged), C.splitHash(roomFile.json), 'floorPlan-only change marks room dirty');
  const fpMerged = C.mergeSplitFiles(f1.map(f => f === roomFile ? { path: f.path, json: fpDragged } : f));
  const fpRoom = fpMerged.projects[0].data.rooms.filter(r => r.id === fpDragged.roomId)[0];
  assert.strictEqual(fpRoom.floorPlan.cells.A01, 'shikra', 'pulled floorPlan retained after merge');
  assert.deepStrictEqual(fpRoom.floorPlan.links, [['A', 'B']], 'floorPlan links retained');
});


ok('room conflict merge: stale local winner keeps remote done status + floor plan; board shows done', () => {
  const store = bigStore();
  const files = C.splitStore(store, 1000);
  const roomFile = files.filter(f => f.json.kind === 'lt-split-room')[0];
  const date = Object.keys(roomFile.json.batchStatus)[0] || '2026-11-24';
  /* remote = other app dragged to done + drew floor plan; local = stale, no status, no plan, but "newer" timestamp */
  const remote = JSON.parse(JSON.stringify(roomFile.json));
  remote.batchStatus = {}; remote.batchStatus[date] = 'done';
  remote.room.floorPlan = { cols: 28, rows: 28, door: { wall: 'bottom', pos: 0.28 }, cells: { A01: 'rack' }, links: [] };
  const local = JSON.parse(JSON.stringify(roomFile.json));
  local.batchStatus = {}; local.room.floorPlan = null;
  const merged = C.mergeRoomDocJson(local, remote, 'local');
  assert.strictEqual(merged.batchStatus[date], 'done', 'remote done survives stale local winner');
  assert.strictEqual(merged.room.floorPlan.cols, 28, 'remote floorPlan survives');
  const mergedStore = C.mergeSplitFiles(files.map(f => f === roomFile ? { path: f.path, json: merged } : f));
  const proj = mergedStore.projects[0];
  const room = proj.data.rooms.filter(r => r.id === merged.roomId)[0];
  assert.ok(room.floorPlan && room.floorPlan.cols === 28, 'assembled room has floorPlan');
  const batches = C.roomBatches(proj, room);
  assert.ok(batches.some(b => b.date === date && b.status === 'done'), 'board batch in done column');
  /* reverse: local plan, remote none (ST210 case) */
  const local2 = JSON.parse(JSON.stringify(roomFile.json));
  local2.room.floorPlan = { cols: 12, rows: 4, door: { wall: 'bottom', pos: 0.28 }, cells: {}, links: [] };
  const remote2 = JSON.parse(JSON.stringify(roomFile.json));
  remote2.room.floorPlan = null;
  const merged2 = C.mergeRoomDocJson(local2, remote2, 'remote');
  assert.strictEqual(merged2.room.floorPlan.cols, 12, 'local floorPlan survives remote winner');
  assert.strictEqual(C.mergeRoomDocJson({ kind: 'x' }, remote, 'local'), null, 'non-room docs not merged');
});

console.log('\nSPLIT TESTS: ' + passed + ' passed, 0 failed');
