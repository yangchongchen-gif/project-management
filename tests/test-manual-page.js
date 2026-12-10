'use strict';
/* Headless page tests for the Dec 8 build: manual input, Shikra Rack groups,
   floor plan (setup, multi-select rules, door presets, row links). */
const { JSDOM } = require('jsdom');
const { makeSeed } = require('./seed.js');

const BASE = 'http://127.0.0.1:8901/';
let passed = 0;
function ok(name, cond) {
  if (!cond) throw new Error('FAIL: ' + name);
  passed++; console.log('  ok -', name);
}
function waitFor(window, fn, what, timeout) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    (function poll() {
      let v;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return resolve(v);
      if (Date.now() - t0 > (timeout || 15000)) return reject(new Error('timeout waiting for ' + what));
      setTimeout(poll, 120);
    })();
  });
}
const mirror = window => JSON.parse(window.localStorage.getItem('labelTool.projects.v1'));
const roomOf = (window, id) => mirror(window).projects[0].data.rooms.filter(r => r.id === id)[0];

(async () => {
  const consoleErrors = [];
  const dom = await JSDOM.fromURL(BASE + '?local=1', {
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      const seedObj = makeSeed();
      // room1 gets a seeded floor plan with A-B linked, to test link rendering
      const seedRoom1 = seedObj.projects[0].data.rooms.filter(r => r.id === 'room1')[0];
      seedRoom1.floorPlan = {
        cols: 4, rows: 2, door: { wall: 'bottom', pos: 0.28 },
        cells: { A01: 'rack', A02: 'rack', B01: 'switch', B02: 'idf' },
        links: [['A', 'B']]
      };
      window.localStorage.setItem('labelTool.projects.v1', JSON.stringify(seedObj));
      window.addEventListener('error', e => consoleErrors.push(String(e.message || e.error)));
      const origErr = window.console.error;
      window.console.error = function () { consoleErrors.push(Array.from(arguments).join(' ')); return origErr.apply(this, arguments); };
    }
  });
  const { window } = dom;
  const doc = window.document;
  const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const ctrlClick = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
  const dblclick = el => el.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  const setVal = (el, v) => { el.value = v; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
  const changeVal = (el, v) => { el.value = v; el.dispatchEvent(new window.Event('change', { bubbles: true })); };

  await waitFor(window, () => doc.querySelectorAll('.bcol').length === 5, 'board columns');
  ok('board renders', true);

  // ---- 新建任务 has 3 choices incl. Shikra ----
  click(doc.querySelector('#boardNewBtn'));
  await waitFor(window, () => doc.querySelector('#nwChoiceShikra'), 'new-task choices');
  ok('new-task dialog offers 导入文件 / 手动输入 / 添加 Shikra Rack',
    !!doc.querySelector('#nwChoiceImport') && !!doc.querySelector('#nwChoiceManual') && !!doc.querySelector('#nwChoiceShikra'));
  ok('no 自动排序 button anywhere in the new-task dialog', !Array.from(doc.querySelectorAll('button')).some(b => b.textContent.includes('自动排序')));

  // ---- manual input flow ----
  click(doc.querySelector('#nwChoiceManual'));
  await waitFor(window, () => doc.querySelector('#nwOk'), 'manual chain step');
  click(doc.querySelector('#nwOk')); // defaults: project p1 / site AE / room ST210
  await waitFor(window, () => doc.querySelector('#manGen'), 'manual form step');
  ok('manual form has start / room / total / date (default today)', !!doc.querySelector('#manStart') && !!doc.querySelector('#manRoomSel') && !!doc.querySelector('#manTotal') && !!doc.querySelector('#manDate') && !!doc.querySelector('#manDate').value);
  setVal(doc.querySelector('#manStart'), 'A01');
  changeVal(doc.querySelector('#manTotal'), '5');
  setVal(doc.querySelector('#manDate'), '2026-12-08');
  click(doc.querySelector('#manGen'));
  await waitFor(window, () => doc.querySelectorAll('#manBody tr[data-row]').length === 5, 'manual list generated');
  ok('manual list generates 5 rows', true);
  ok('live count shows 已输入：5 / 5 个', doc.querySelector('#manCount').textContent.includes('5 / 5'));
  ok('conflict badge shows 0', doc.querySelector('#manBadge').textContent.includes('0'));
  ok('no 检查冲突 button in the manual editor', !Array.from(doc.querySelectorAll('button')).some(b => b.textContent.includes('检查系统') || b.textContent.includes('检查冲突')));
  // auto-resequence: A03 -> B02
  const rackInputs = doc.querySelectorAll('#manBody .man-rack');
  changeVal(rackInputs[2], 'B02');
  await waitFor(window, () => doc.querySelectorAll('#manBody .man-rack')[4].value === 'B04', 'resequence after edit');
  const racks = Array.from(doc.querySelectorAll('#manBody .man-rack')).map(i => i.value);
  ok('changing A03 to B02 resequences following rows to B03/B04, earlier rows unchanged',
    JSON.stringify(racks) === JSON.stringify(['A01', 'A02', 'B02', 'B03', 'B04']));
  // model dropdown: compact overlay under the cell, grouped, full model + grey 6U·GPU
  click(doc.querySelector('#manBody .man-model-btn'));
  await waitFor(window, () => doc.querySelector('.man-drop'), 'model dropdown opens');
  const dropText = doc.querySelector('.man-drop').textContent;
  ok('model dropdown shows full model + tight 6U·GPU display', dropText.includes('ServerX 2U'));
  // RU separator + live count: add tokens to row 1 (5 -> 7, over the total of 5)
  const ruInputs = doc.querySelectorAll('#manBody .man-ru');
  setVal(ruInputs[0], '1 5 9');
  await waitFor(window, () => doc.querySelector('#manChange'), 'exceed-total prompt appears');
  ok('RU space separator counts 1 5 9 as 3 entries and crossing the total prompts', doc.querySelector('.modal').textContent.includes('7'));
  ok('exceed prompt asks whether to change the total to 7', doc.querySelector('#manChange').textContent.includes('7'));
  click(doc.querySelector('#manKeep'));
  await waitFor(window, () => doc.querySelector('#manDelEx'), 'delete-excess prompt appears');
  ok('keeping the total prompts to delete the 2 extra', doc.querySelector('.modal').textContent.includes('2'));
  click(doc.querySelector('#manDelEx'));
  await waitFor(window, () => doc.querySelector('#manCount') && doc.querySelector('#manCount').textContent.includes('5 / 5'), 'excess deleted, count back to 5');
  ok('deleting the excess brings the count back to 5 / 5', true);
  // save: A01 RU1/RU5/RU9 (2U each, no overlap), A02 RU1, B02/B03/B04 RU1 — no conflicts
  click(doc.querySelector('#manSave'));
  await waitFor(window, () => doc.querySelectorAll('.bcol').length === 5, 'back at board after manual save');
  const st210 = roomOf(window, 'room1');
  const a01 = st210.racks.filter(r => r.name === 'A01')[0];
  ok('manual save adds devices with the chosen install date 2026-12-08',
    a01.devices.some(dv => dv.ru === 1 && dv.installDate === '2026-12-08')
    && a01.devices.some(dv => dv.ru === 5 && dv.installDate === '2026-12-08')
    && a01.devices.some(dv => dv.ru === 9 && dv.installDate === '2026-12-08'));
  ok('same-model overlap overwrites the old RU10 device (kept id d1, moved to RU9, new date, ports kept)',
    a01.devices.some(dv => dv.id === 'd1' && dv.ru === 9 && dv.installDate === '2026-12-08' && dv.eth0 === 'SW1 · RU10 · P1')
    && !a01.devices.some(dv => dv.ru === 10));
  ok('manual save leaves the untouched A01 RU20 device alone', a01.devices.some(dv => dv.ru === 20));

  // ---- Shikra flow ----
  click(doc.querySelector('#boardNewBtn'));
  await waitFor(window, () => doc.querySelector('#nwChoiceShikra'), 'new-task choices again');
  click(doc.querySelector('#nwChoiceShikra'));
  await waitFor(window, () => doc.querySelector('#nwShkTotal'), 'shikra step 1');
  changeVal(doc.querySelector('#nwShkTotal'), '20');
  click(doc.querySelector('#nwOk'));
  await waitFor(window, () => doc.querySelector('#shkGen'), 'shikra form step');
  setVal(doc.querySelector('#shkStart'), 'M2');
  changeVal(doc.querySelector('#shkSize'), '5');
  click(doc.querySelector('#shkGen'));
  await waitFor(window, () => doc.querySelectorAll('.shk-group').length === 4, 'shikra groups generated');
  ok('total 20 / size 5 generates 4 groups', true);
  ok('groups screen shows total as text only, no editable total input',
    doc.querySelector('#shkGroups').parentElement.textContent.includes('总数 20 个')
    && !doc.querySelector('#nwShkTotal'));
  const groupStarts = Array.from(doc.querySelectorAll('.shk-start')).map(i => i.value);
  ok('groups are sequential M2/M7/M12/M17', JSON.stringify(groupStarts) === JSON.stringify(['M2', 'M7', 'M12', 'M17']));
  ok('group card shows members inline after the size input', doc.querySelector('.shk-group').textContent.includes('M2'));
  // change group 1 size 5 -> 4: later groups shift, a 5th group M21/1 is auto-added
  const sizeInputs = doc.querySelectorAll('.shk-size');
  changeVal(sizeInputs[0], '4');
  await waitFor(window, () => doc.querySelectorAll('.shk-group').length === 5, 'auto-added trailing group');
  const starts2 = Array.from(doc.querySelectorAll('.shk-start')).map(i => i.value);
  ok('size 5->4 shifts later starts and auto-adds M21 with 1 rack',
    JSON.stringify(starts2) === JSON.stringify(['M2', 'M6', 'M11', 'M16', 'M21']));
  // chips multi-select + AOC/BMC independent toggles
  const chips = Array.from(doc.querySelectorAll('[data-chip]'));
  click(chips.filter(c => c.getAttribute('data-chip') === 'M2')[0]);
  click(chips.filter(c => c.getAttribute('data-chip') === 'M3')[0]);
  await waitFor(window, () => doc.querySelector('#shkAocTgl'), 'mark panel appears');
  ok('clicking two chips multi-selects and shows the AOC/BMC panel', true);
  click(doc.querySelector('#shkAocTgl'));
  await waitFor(window, () => doc.querySelector('#shkAocTgl').textContent.includes('✓'), 'AOC toggled on');
  ok('AOC default RU is 47', doc.querySelector('#shkAocRu').value === '47');
  ok('BMC default RU is 45', doc.querySelector('#shkBmcRu').value === '45');
  click(doc.querySelector('#shkSave'));
  await waitFor(window, () => doc.querySelectorAll('.bcol').length === 5, 'back at board after shikra save');
  const st210b = roomOf(window, 'room1');
  ok('shikra save creates racks M2-M21 in ST210',
    ['M2', 'M6', 'M11', 'M16', 'M21'].every(nm => st210b.racks.some(r => r.name === nm)));
  const shikraSets = st210b.sets.filter(s => s.members.includes('M2'));
  ok('shikra save creates a Rack Set with AOC marks kept in data',
    shikraSets.length === 1 && shikraSets[0].aoc.some(a => a.rack === 'M2' && a.ru === 47)
    && shikraSets[0].aoc.some(a => a.rack === 'M3' && a.ru === 47));
  ok('shikra save records set hints', st210b.setHints['M2'] === '4RS' && st210b.setHints['M21'] === '1RS');

  // ---- floor plan: seeded plan on room1 is the default room view ----
  dblclick(doc.querySelector('[data-bcard="p1|room1|2026-11-20"]'));
  await waitFor(window, () => doc.querySelector('#fpSection .fp-wrap'), 'floor plan renders');
  ok('floor plan is the default room view (rack list hidden)', doc.querySelector('#rackSection').hidden === true);
  ok('plan shows the seeded A-B link frame', doc.querySelector('.fp-linkframe').textContent.includes('A–B 相连'));
  ok('plan cells render with types (A01 rack, B02 IDF yellow)', !!doc.querySelector('[data-cell="A01"].fp-rack') && !!doc.querySelector('[data-cell="B02"].fp-idf'));
  ok('door renders on the bottom wall', !!doc.querySelector('#fpDoor'));
  // single-click a rack cell -> floating box with devices + ports
  click(doc.querySelector('[data-cell="A01"]'));
  await waitFor(window, () => doc.querySelector('#fpInfo:not([hidden])'), 'rack info box on single click');
  ok('single click pops up the rack info box with model and ports',
    doc.querySelector('#fpInfo').textContent.includes('A01')
    && doc.querySelector('#fpInfo').textContent.includes('ServerX 2U')
    && doc.querySelector('#fpInfo').textContent.includes('Eth0: SW1 · RU10 · P1')
    && doc.querySelector('#fpInfo').textContent.includes('PSU0: SW1 · RPDU1 · P33')
    && doc.querySelector('#fpInfo').textContent.includes('1/4 已完成')
    && doc.querySelector('#fpInfo').textContent.includes('RU21–48'));
  click(doc.querySelector('[data-cell="B02"]'));
  await waitFor(window, () => doc.querySelector('#fpInfo').textContent.includes('B02'), 'info box switches cell');
  ok('info box is a small elevation with RU positions and empty ranges',
    !!doc.querySelector('#fpInfo .fp-mini')
    && doc.querySelector('#fpInfo').textContent.includes('RU3–48')
    && doc.querySelector('#fpInfo').textContent.includes('IDF'));
  // unlink A-B
  click(doc.querySelector('[data-unlink]'));
  await waitFor(window, () => !doc.querySelector('.fp-linkframe'), 'unlink removes the frame');
  ok('clicking the 相连 ✕ unlinks the pair', true);
  // no door presets in the toolbar; door is asked at creation, changed via 修改平面图
  ok('no door preset buttons in the floor plan toolbar', doc.querySelectorAll('.fp-door-preset').length === 0);
  click(doc.querySelector('#fpEditPlan'));
  await waitFor(window, () => doc.querySelector('#fpEditForm'), 'edit floor plan form opens');
  click(Array.from(doc.querySelectorAll('#fpEditForm .fp-door-opt')).filter(b => b.textContent.includes('左中'))[0]);
  click(doc.querySelector('#fpEditSave'));
  await waitFor(window, () => roomOf(window, 'room1').floorPlan.door.wall === 'left', 'edit form moves the door');
  ok('修改平面图 form moves the door to the left wall', true);
  // add a row from the toolbar
  const rowsBefore = roomOf(window, 'room1').floorPlan.rows;
  click(doc.querySelector('#fpAddRow'));
  await waitFor(window, () => roomOf(window, 'room1').floorPlan.rows === rowsBefore + 1, 'add row appends a row');
  ok('＋ 加一排 appends one row to the floor plan', true);
  // Ctrl multi-select: A01 + A02 (both racks) -> batch bar appears
  click(doc.querySelector('[data-cell="A01"]'));
  ctrlClick(doc.querySelector('[data-cell="A02"]'));
  await waitFor(window, () => !doc.querySelector('#fpBatch').hidden, 'batch bar appears on multi-select');
  ok('Ctrl+click multi-selects two rack cells and shows the batch bar', true);
  // empty/IDF cells can multi-select too (batch type-setting)
  ctrlClick(doc.querySelector('[data-cell="B02"]'));
  await waitFor(window, () => doc.querySelector('[data-cell="B02"].sel'), 'IDF cell multi-selected');
  ok('Ctrl+click multi-selects an IDF cell', true);
  ctrlClick(doc.querySelector('[data-cell="B03"]'));
  await waitFor(window, () => doc.querySelector('[data-cell="B03"].sel'), 'empty cell multi-selected');
  ok('Ctrl+click multi-selects an empty cell', !!doc.querySelector('[data-cell="B03"].fp-empty.sel'));
  // select A02 -> ··· appears top-right -> type menu: change A02 to Shikra
  click(doc.querySelector('[data-cell="A02"]'));
  await waitFor(window, () => doc.querySelector('[data-cell="A02"].show-dots'), 'dots button on selected cell');
  ok('selecting a cell shows the ··· button at its top-right', !!doc.querySelector('[data-cell="A02"] [data-fpdots]'));
  click(doc.querySelector('[data-cell="A02"] [data-fpdots]'));
  await waitFor(window, () => doc.querySelector('#fpMenu:not([hidden])'), 'type menu opens from dots');
  click(Array.from(doc.querySelectorAll('#fpMenu [data-fptype]')).filter(b => b.getAttribute('data-fptype') === 'shikra')[0]);
  await waitFor(window, () => doc.querySelector('[data-cell="A02"].fp-shikra'), 'cell type changed to Shikra');
  ok('dots menu changes the cell to Shikra Rack', true);
  // generate elevation from the batch bar (A01+A02 selected)
  click(doc.querySelector('#fpGenElev'));
  await waitFor(window, () => doc.querySelector('#floatWin'), 'elevation from floor plan selection');
  ok('batch bar 生成立面图 opens the elevation window', true);
  ok('elevation window has a 返回平面图 button', !!doc.querySelector('#fwBack'));
  click(doc.querySelector('#fwBack'));
  await waitFor(window, () => !doc.querySelector('#floatWin'), 'back to floor plan closes the elevation');
  ok('返回平面图 closes the elevation back to the plan', true);

  // ---- floor plan: first-time setup on room2 (no plan yet) ----
  click(doc.querySelector('[data-nav="project"]'));
  await waitFor(window, () => doc.querySelector('[data-roomcard="room2"]'), 'project overview');
  dblclick(doc.querySelector('[data-roomcard="room2"]'));
  await waitFor(window, () => doc.querySelector('#fpAddPlan'), 'add floor plan button');
  ok('room without a plan shows the 添加平面图 button', true);
  click(doc.querySelector('#fpAddPlan'));
  await waitFor(window, () => doc.querySelector('#fpCols'), 'floor plan setup form');
  ok('first-time plan asks racks per row, rows and door position',
    !!doc.querySelector('#fpRows') && doc.querySelectorAll('.fp-door-opt').length === 5);
  click(Array.from(doc.querySelectorAll('.fp-door-opt')).filter(b => b.textContent.includes('下中'))[0]);
  changeVal(doc.querySelector('#fpCols'), '4');
  changeVal(doc.querySelector('#fpRows'), '2');
  click(doc.querySelector('#fpCreate'));
  await waitFor(window, () => doc.querySelector('#fpSection .fp-cell'), 'plan created');
  ok('plan created with 4x2 cells', doc.querySelectorAll('#fpSection .fp-cell').length === 8);
  ok('existing rack B01 lands on its natural cell as a server rack',
    !!doc.querySelector('[data-cell="B01"].fp-rack'));

  ok('no console errors: ' + consoleErrors.length, consoleErrors.length === 0);
  console.log('\nMANUAL-PAGE TESTS: ' + passed + ' passed, 0 failed');
})().catch(e => { console.error(e); process.exit(1); });
