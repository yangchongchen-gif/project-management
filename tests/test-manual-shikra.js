'use strict';
/* Core-logic tests for the Dec 8 build: manual input, Shikra Rack groups,
   floor plan helpers (auto-pair, door snap, import cell-type detection). */
const assert = require('assert');
const C = require('../core.js');
const { makeSeed } = require('./seed.js');

let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('  ok -', name); }

const raw = makeSeed();
const store = C.normalizeStore(JSON.parse(JSON.stringify(raw)), '项目 1', '默认机房');
const d = store.projects[0].data;
const room1 = d.rooms[0]; // ST210: A01 d1 ServerX 2U @RU10, d3 ServerY 1U @RU20

/* ---- manual input: RU separators ---- */
ok('parseRuList: space / comma / | / . / - all split', () => {
  assert.deepStrictEqual(C.parseRuList('1 5 9 13 17'), [1, 5, 9, 13, 17]);
  assert.deepStrictEqual(C.parseRuList('1,5,9'), [1, 5, 9]);
  assert.deepStrictEqual(C.parseRuList('1|5|9'), [1, 5, 9]);
  assert.deepStrictEqual(C.parseRuList('1.5.9'), [1, 5, 9]);
  assert.deepStrictEqual(C.parseRuList('1-5-9'), [1, 5, 9]);
  assert.deepStrictEqual(C.parseRuList('1, 5|9.13-17'), [1, 5, 9, 13, 17]);
  assert.deepStrictEqual(C.parseRuList(''), []);
  assert.strictEqual(C.ruCount('1 5 9 13 17'), 5);
});

/* ---- manual input: auto-resequence ---- */
ok('resequenceRackNames: A03 -> B02 resequences following rows only', () => {
  assert.deepStrictEqual(
    C.resequenceRackNames(['A01', 'A02', 'A03', 'A04', 'A05'], 2, 'B02'),
    ['A01', 'A02', 'B02', 'B03', 'B04']);
  assert.deepStrictEqual(
    C.resequenceRackNames(['A01', 'A02', 'A03'], 0, 'C10'),
    ['C10', 'C11', 'C12']);
  assert.deepStrictEqual(
    C.resequenceRackNames(['A01', 'A02', 'A03'], 1, 'b02'),
    ['A01', 'B02', 'B03']);
  assert.strictEqual(C.rackNameAt('M2', 3), 'M5');
  assert.strictEqual(C.rackNameAt('A01', 1), 'A02');
});

/* ---- manual input: model display name ---- */
ok('modelDisplay: 6U·GPU with a tight middle dot, no spaces', () => {
  assert.strictEqual(C.modelDisplay(6, 'GPU'), '6U·GPU');
  assert.strictEqual(C.modelDisplay(4, 'Switch'), '4U·Switch');
  assert.strictEqual(C.modelDisplay(1, 'BMC'), '1U·BMC');
  assert.strictEqual(C.modelDisplay(2, 'CPU'), '2U·CPU');
  assert.ok(!C.modelDisplay(6, 'GPU').includes(' '), 'no spaces around the dot');
});

/* ---- manual input: model library keeps type through normalize ---- */
ok('libRemember stores type; normalizeData keeps it', () => {
  const dd = C.normalizeData(C.emptyData(), '默认机房');
  C.libRemember(dd, 'cbdaasda-dafjka6m-adsf', 6, 'manual', 'GPU');
  C.libRemember(dd, 'C48D2-A6DSTB-US', 2, 'manual', 'CPU');
  assert.strictEqual(C.libType(dd, 'cbdaasda-dafjka6m-adsf'), 'GPU');
  const dd2 = C.normalizeData(JSON.parse(JSON.stringify(dd)), '默认机房');
  assert.strictEqual(C.libType(dd2, 'cbdaasda-dafjka6m-adsf'), 'GPU');
  assert.strictEqual(C.modelDisplay(dd2.lib[0].u, C.libType(dd2, dd2.lib[0].model)), '6U·GPU');
});

/* ---- manual input: range conflicts ---- */
ok('checkManualConflicts: 6U RU1 vs RU5 overlap RU5-6 (within list)', () => {
  const cf = C.checkManualConflicts(room1, [
    { rack: 'Q01', ru: 1, u: 6, model: 'cbdaasda-dafjka6m-adsf', row: 0 },
    { rack: 'Q01', ru: 5, u: 6, model: 'cbdaasda-dafjka6m-adsf', row: 1 }
  ]);
  assert.strictEqual(cf.length, 1);
  assert.strictEqual(cf[0].kind, 'within');
  assert.strictEqual(cf[0].from, 1);
  assert.strictEqual(cf[0].to, 6);
});
ok('checkManualConflicts: 6U RU1 vs RU9 does NOT conflict', () => {
  const cf = C.checkManualConflicts(room1, [
    { rack: 'Q01', ru: 1, u: 6, model: 'X', row: 0 },
    { rack: 'Q01', ru: 9, u: 6, model: 'X', row: 1 }
  ]);
  assert.strictEqual(cf.length, 0);
});
ok('checkManualConflicts: saved conflict, same model vs different model', () => {
  // room1 A01 already has d1 'ServerX 2U' at RU10-11
  const same = C.checkManualConflicts(room1, [
    { rack: 'A01', ru: 10, u: 2, model: 'ServerX 2U', row: 0 }
  ]);
  assert.strictEqual(same.length, 1);
  assert.strictEqual(same[0].kind, 'saved');
  assert.strictEqual(same[0].sameModel, true);
  assert.strictEqual(same[0].existing.id, 'd1');
  assert.strictEqual(same[0].existing.eth0, 'SW1 · RU10 · P1');
  const diff = C.checkManualConflicts(room1, [
    { rack: 'A01', ru: 11, u: 2, model: 'OtherBox 2U', row: 0 }
  ]);
  assert.strictEqual(diff.length, 1);
  assert.strictEqual(diff[0].kind, 'saved');
  assert.strictEqual(diff[0].sameModel, false);
  const free = C.checkManualConflicts(room1, [
    { rack: 'A01', ru: 30, u: 2, model: 'ServerX 2U', row: 0 }
  ]);
  assert.strictEqual(free.length, 0);
});

/* ---- Shikra groups ---- */
ok('shikraGroups: total 20 / size 5 -> 4 sequential groups M2-M6, M7-M11, M12-M16, M17-M21', () => {
  const g = C.shikraGroups(20, 'M2', 5);
  assert.strictEqual(g.length, 4);
  assert.deepStrictEqual(g[0].racks, ['M2', 'M3', 'M4', 'M5', 'M6']);
  assert.deepStrictEqual(g[1].racks, ['M7', 'M8', 'M9', 'M10', 'M11']);
  assert.deepStrictEqual(g[2].racks, ['M12', 'M13', 'M14', 'M15', 'M16']);
  assert.deepStrictEqual(g[3].racks, ['M17', 'M18', 'M19', 'M20', 'M21']);
  assert.deepStrictEqual(g.map(x => x.start), ['M2', 'M7', 'M12', 'M17']);
});
ok('shikraGroups: total not divisible -> last group holds the remainder', () => {
  const g = C.shikraGroups(22, 'M2', 5);
  assert.strictEqual(g.length, 5);
  assert.deepStrictEqual(g[4].racks, ['M22', 'M23']);
});
ok('rebalanceShikraGroups: first group 5->4 auto-adds a trailing group M21/1 to reach 20', () => {
  const groups = [
    { start: 'M2', size: 4 }, { start: 'M7', size: 5 },
    { start: 'M12', size: 5 }, { start: 'M17', size: 5 }
  ];
  const re = C.rebalanceShikraGroups(groups, 20, 0);
  assert.strictEqual(re.length, 5);
  assert.deepStrictEqual(re.map(x => x.start + '/' + x.size), ['M2/4', 'M6/5', 'M11/5', 'M16/5', 'M21/1']);
  assert.deepStrictEqual(re[4].racks, ['M21']);
});
ok('rebalanceShikraGroups: growing a group trims trailing groups', () => {
  const groups = [
    { start: 'M2', size: 5 }, { start: 'M7', size: 5 },
    { start: 'M12', size: 5 }, { start: 'M17', size: 5 }
  ];
  const re = C.rebalanceShikraGroups(groups, 20, 0);
  assert.strictEqual(re.length, 4);
  groups[1].size = 7;
  const re2 = C.rebalanceShikraGroups(groups, 20, 1);
  assert.deepStrictEqual(re2.map(x => x.start + '/' + x.size), ['M2/5', 'M7/7', 'M14/5', 'M19/3']);
});

/* ---- floor plan: auto-pair, door snap, cell-type detection ---- */
ok('fpAutoPairs: linking A-B auto-pairs C-D, leftover single stays single', () => {
  assert.deepStrictEqual(C.fpAutoPairs(5, [0, 1]), [[0, 1], [2, 3]]);
  assert.deepStrictEqual(C.fpAutoPairs(4, [0, 1]), [[0, 1], [2, 3]]);
  assert.deepStrictEqual(C.fpAutoPairs(6, [1, 2]), [[1, 2], [3, 4]]);
  assert.deepStrictEqual(C.fpAutoPairs(5, null), []);
  assert.deepStrictEqual(C.fpAutoPairs(5, [0, 2]), []);
});
ok('fpSnapDoor: drag snaps to the nearest wall', () => {
  assert.deepStrictEqual(C.fpSnapDoor(1000, 600, 280, 590), { wall: 'bottom', pos: 0.28 });
  assert.strictEqual(C.fpSnapDoor(1000, 600, 500, 8).wall, 'top');
  assert.strictEqual(C.fpSnapDoor(1000, 600, 6, 300).wall, 'left');
  assert.strictEqual(C.fpSnapDoor(1000, 600, 995, 300).wall, 'right');
  assert.strictEqual(C.fpSnapDoor(1000, 600, 500, 590).pos, 0.5);
});
ok('detectFloorCellType: 4020/5020/B4010/7010TX are switch; both kinds -> mixed', () => {
  assert.strictEqual(C.detectFloorCellType([{ model: 'B4010' }]), 'switch');
  assert.strictEqual(C.detectFloorCellType([{ model: 'DCS-7010TX-48-F' }]), 'switch');
  assert.strictEqual(C.detectFloorCellType([{ model: 'XYZ-4020-A' }]), 'switch');
  assert.strictEqual(C.detectFloorCellType([{ model: 'ABC-5020' }]), 'switch');
  assert.strictEqual(C.detectFloorCellType([{ model: 'ServerX 2U' }]), 'rack');
  assert.strictEqual(C.detectFloorCellType([{ model: 'B4010' }, { model: 'ServerX 2U' }]), 'mixed');
  assert.strictEqual(C.isSwitchModel('Shikra-100'), false, 'Shikra has no auto-detect keyword');
});
ok('fpCreatePlan: racks land on natural cells; rest fill row-major', () => {
  const room = { racks: [
    { name: 'B03', devices: [{ model: 'B4010', ru: 1, u: 4 }] },
    { name: 'A01', devices: [{ model: 'ServerX 2U', ru: 1, u: 2 }] },
    { name: 'Z9', devices: [] }
  ] };
  const plan = C.fpCreatePlan(room, 4, 2);
  assert.strictEqual(plan.cols, 4);
  assert.strictEqual(plan.rows, 2);
  assert.strictEqual(plan.cells['B03'], 'switch');
  assert.strictEqual(plan.cells['A01'], 'rack');
  assert.strictEqual(plan.cells['A02'], 'rack', 'rack without a natural cell fills row-major');
  assert.deepStrictEqual(plan.door, { wall: 'bottom', pos: 0.28 });
  assert.deepStrictEqual(plan.links, []);
});
ok('floorPlan + set aoc/bmc survive normalizeData and splitStore round-trip', () => {
  const dd = C.normalizeData(C.emptyData(), '默认机房');
  const room = C.addRoom(dd, 'ST220', '', 48, '', dd.sites[0].id);
  room.racks.push({ name: 'M2', devices: [] }, { name: 'M3', devices: [] });
  room.floorPlan = C.fpCreatePlan(room, 4, 2);
  room.floorPlan.cells['A01'] = 'shikra';
  room.sets.push({ id: 's1', label: '2RS', size: 2, members: ['M2', 'M3'], aoc: [{ rack: 'M3', ru: 47 }], bmc: [{ rack: 'M2', ru: 45 }] });
  room.setHints = { M2: '2RS', M3: '2RS' };
  const store2 = { activeId: 'p1', projects: [{ id: 'p1', name: 'BD', data: dd, boardStatus: 'backlog' }] };
  const files = C.splitStore(store2);
  const back = C.mergeSplitFiles(files.map(function (f) { return { json: f.json }; }));
  const rm2 = back.projects[0].data.rooms[0];
  assert.strictEqual(rm2.floorPlan.cells['A01'], 'shikra');
  assert.strictEqual(rm2.sets[0].aoc[0].rack, 'M3');
  assert.strictEqual(rm2.sets[0].aoc[0].ru, 47);
  assert.strictEqual(rm2.sets[0].bmc[0].ru, 45);
  assert.strictEqual(rm2.setHints['M2'], '2RS');
});

ok('fpRowLetter: rows continue AA, AB after Z; AA racks land on natural cells', () => {
  assert.strictEqual(C.fpRowLetter(0), 'A');
  assert.strictEqual(C.fpRowLetter(25), 'Z');
  assert.strictEqual(C.fpRowLetter(26), 'AA');
  assert.strictEqual(C.fpRowLetter(27), 'AB');
  assert.strictEqual(C.fpRowLetter(51), 'AZ');
  assert.strictEqual(C.fpRowLetter(52), 'BA');
  assert.strictEqual(C.fpRowIndex('A'), 0);
  assert.strictEqual(C.fpRowIndex('Z'), 25);
  assert.strictEqual(C.fpRowIndex('AA'), 26);
  assert.strictEqual(C.fpRowIndex('AB'), 27);
  assert.strictEqual(C.fpCellName(26, 0), 'AA01');
  const room = { racks: [
    { name: 'AA03', devices: [{ model: 'ServerX 2U', ru: 1, u: 2 }] },
    { name: 'AB01', devices: [{ model: 'B4010', ru: 1, u: 4 }] }
  ] };
  const plan = C.fpCreatePlan(room, 4, 30);
  assert.strictEqual(plan.rows, 30);
  assert.strictEqual(plan.cells['AA03'], 'rack');
  assert.strictEqual(plan.cells['AB01'], 'switch');
});

ok('floor plan saved with [ and \\ row names migrates to AA, AB on load', () => {
  const dd = C.normalizeData(C.emptyData(), '默认机房');
  const room = C.addRoom(dd, 'ST220', '', 48, '', dd.sites[0].id);
  room.floorPlan = { cols: 28, rows: 28, door: { wall: 'bottom', pos: 0.28 },
    cells: { '[01': 'rack', '\\03': 'switch', 'Z03': 'switch' }, links: [['[', '\\']] };
  const back = C.normalizeData(dd, '默认机房');
  const fp = back.rooms[0].floorPlan;
  assert.strictEqual(fp.rows, 28);
  assert.strictEqual(fp.cells['AA01'], 'rack');
  assert.strictEqual(fp.cells['AB03'], 'switch');
  assert.strictEqual(fp.cells['Z03'], 'switch');
  assert.deepStrictEqual(fp.links, [['AA', 'AB']]);
});

ok('fpCreatePlan: door position asked at creation is saved', () => {
  const room = { racks: [] };
  assert.deepStrictEqual(C.fpCreatePlan(room, 12, 4, { wall: 'left', pos: 0.5 }).door, { wall: 'left', pos: 0.5 });
  assert.deepStrictEqual(C.fpCreatePlan(room, 12, 4).door, { wall: 'bottom', pos: 0.28 });
});

ok('fpSyncCells: empty AA/AB cells back-fill from existing racks, manual types kept', () => {
  const plan = { cols: 28, rows: 28, door: { wall: 'bottom', pos: 0.28 },
    cells: { 'AB16': 'idf', 'A01': 'rack' }, links: [['AA', 'AB']] };
  const room = { racks: [
    { name: 'AB15', devices: [{ model: 'ServerX 2U' }] },
    { name: 'AB16', devices: [{ model: 'ServerX 2U' }] },
    { name: 'AB24', devices: [{ model: 'B4010' }, { model: 'ServerX 2U' }] },
    { name: 'AA01', devices: [] }
  ] };
  assert.strictEqual(C.fpSyncCells(plan, room), true);
  assert.strictEqual(plan.cells['AB15'], 'rack');
  assert.strictEqual(plan.cells['AB16'], 'idf', 'manually set IDF is not overwritten');
  assert.strictEqual(plan.cells['AB24'], 'mixed');
  assert.strictEqual(plan.cells['AA01'], 'rack');
  assert.strictEqual(C.fpSyncCells(plan, room), false, 'second sync changes nothing');
});

console.log('\nMANUAL-SHIKRA TESTS: ' + passed + ' passed, 0 failed');
