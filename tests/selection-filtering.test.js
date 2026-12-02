'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
function section(start, end) {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return html.slice(a, b);
}
function setup() {
  const locs = ['A', 'B', 'C', 'D', 'E', 'X', 'Z'];
  const lane = (locfr, locto, item = 'P', mot = 'ROAD') => ({ locfr, locto, item, mot });
  // X is another supplier of C, not a supplier/receiver of B. Z is disconnected.
  const model = {
    tlane: [lane('A', 'B'), lane('B', 'C'), lane('C', 'D'), lane('E', 'A'),
      lane('X', 'C', 'Q', 'RAIL'), lane('A', 'B', 'Q', 'RAIL'), lane('Z', 'Z')],
    sku: locs.flatMap(loc => ['P', 'Q'].map(item => ({ loc, item }))),
    prodsource: locs.flatMap(loc => ['P', 'Q'].map(item => ({ loc, item, prodsource: loc + item }))),
    res: locs.flatMap(loc => [1, 2].map(periodid => ({ loc, id: loc + '-res', periodid, capacity: 0 }))),
    audit: locs.map(loc => ({ obj: loc, locs: [loc] })).concat([{ obj: 'global', locs: [] }])
  };
  const ctx = vm.createContext({});
  vm.runInContext('const MODEL = ' + JSON.stringify(model) + ';\n' +
    section('const FILTERS =', '/* Группы «Узлов сети»') + '\n' +
    section('function computeNodeScope(', 'const getRelatedPdsSet'), ctx);
  return (code) => JSON.parse(JSON.stringify(vm.runInContext(code, ctx) ?? null));
}
const locations = ds => [...new Set(ds.res.map(r => r.loc))].sort();
const routes = ds => [...new Set(ds.tlane.map(t => `${t.locfr}>${t.locto}`))].sort();

test('defaults preserve chain/both with the new table switch off', () => {
  const run = setup();
  assert.deepEqual(run('[NODE_SCOPE_MODE, NODE_DIRECTION_MODE, TABLE_FOLLOW_SELECTION]'), ['chain', 'both', false]);
  assert.equal(run('getTableDataset().res.length'), 14);
});

test('neighbors from graph click include exactly one hop, not second-hop or unrelated nodes', () => {
  const run = setup();
  const ds = run("selectGraphObject('B'); NODE_SCOPE_MODE = 'neighbors'; getFilteredDataset()");
  assert.deepEqual(locations(ds), ['A', 'B', 'C']);
  assert.deepEqual(routes(ds), ['A>B', 'B>C']);
});

test('chain traverses all upstream/downstream hops, without leaking into another supplier branch', () => {
  const run = setup();
  const ds = run("selectGraphObject('B'); getFilteredDataset()");
  assert.deepEqual(locations(ds), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(routes(ds), ['A>B', 'B>C', 'C>D', 'E>A']);
});

for (const [scope, dir, expected] of [
  ['neighbors', 'upstream', ['A', 'B']], ['neighbors', 'downstream', ['B', 'C']],
  ['chain', 'upstream', ['A', 'B', 'E']], ['chain', 'downstream', ['B', 'C', 'D']]
]) test(`${scope}/${dir} applies to a graph-selected object`, () => {
  const run = setup();
  const ds = run(`selectGraphObject('B'); NODE_SCOPE_MODE = '${scope}'; NODE_DIRECTION_MODE = '${dir}'; getFilteredDataset()`);
  assert.deepEqual(locations(ds), expected);
});

test('sidebar selection has the same scope as canvas selection', () => {
  const run = setup();
  const focused = run("selectGraphObject('B'); NODE_SCOPE_MODE = 'neighbors'; getFilteredDataset()");
  const sidebar = run("selectGraphObject(null); FILTERS.nodes.add('B'); getFilteredDataset()");
  assert.deepEqual(sidebar, focused);
});

test('table switch off retains the graph slice; on restricts every table to the chosen node', () => {
  const run = setup();
  assert.deepEqual(locations(run("selectGraphObject('B'); getTableDataset()")), ['A', 'B', 'C', 'D', 'E']);
  const ds = run('TABLE_FOLLOW_SELECTION = true; getTableDataset()');
  assert.deepEqual(locations(ds), ['B']);
  assert.equal(ds.res.length, 2); // preserve all capacity periods, including zero
  assert.deepEqual(ds.sku.map(r => r.loc), ['B', 'B']);
  assert.deepEqual(ds.pds.map(r => r.loc), ['B', 'B']);
  assert.deepEqual(routes(ds), ['A>B', 'B>C']);
  assert.deepEqual(ds.audit.map(r => r.obj), ['B']);
});

test('turning the table switch on does not alter the graph dataset', () => {
  const run = setup();
  const before = run("selectGraphObject('B'); getFilteredDataset()");
  const after = run('TABLE_FOLLOW_SELECTION = true; getFilteredDataset()');
  assert.deepEqual(after, before);
});

test('no selected object leaves all table rows visible even with the switch on', () => {
  const run = setup();
  assert.equal(run('TABLE_FOLLOW_SELECTION = true; getTableDataset().res.length'), 14);
});

test('transport selection includes parallel lanes and only their products at the endpoints', () => {
  const run = setup();
  const ds = run("TABLE_FOLLOW_SELECTION = true; selectGraphObject(null, {from:'B', to:'C'}); getTableDataset()");
  assert.deepEqual(routes(ds), ['B>C']);
  assert.deepEqual(ds.sku.map(r => [r.loc, r.item]), [['B', 'P'], ['C', 'P']]);
  assert.deepEqual(locations(ds), ['B', 'C']);
  const parallel = run("selectGraphObject(null, {from:'A', to:'B'}); getTableDataset()");
  assert.equal(parallel.tlane.length, 2);
  assert.deepEqual([...new Set(parallel.sku.map(r => r.item))].sort(), ['P', 'Q']);
});

test('item, transport and PDS global filters continue to constrain selected-object tables', () => {
  const run = setup();
  const ds = run("TABLE_FOLLOW_SELECTION = true; selectGraphObject('B'); FILTERS.items.add('Q'); FILTERS.mots.add('RAIL'); FILTERS.pds.add('BQ'); getTableDataset()");
  assert.deepEqual(ds.sku, [{ loc: 'B', item: 'Q' }]);
  assert.deepEqual(ds.pds, [{ loc: 'B', item: 'Q', prodsource: 'BQ' }]);
  assert.equal(ds.tlane.length, 1);
  assert.equal(ds.tlane[0].mot, 'RAIL');
});

test('cycles, isolated nodes and multi-selections are handled without infinite traversal', () => {
  const run = setup();
  run("MODEL.tlane.push({locfr:'D', locto:'B', item:'P'}); selectGraphObject('B')");
  assert.ok(locations(run('getFilteredDataset()')).includes('D'));
  assert.deepEqual(locations(run("selectGraphObject('Z'); getFilteredDataset()")), ['Z']);
  assert.deepEqual(run("Array.from(computeNodeScope([], new Set(['isolated']), 'neighbors', 'both').locs)"), ['isolated']);
  const multi = run("Array.from(computeNodeScope(MODEL.tlane, new Set(['A','D']), 'neighbors', 'both').locs).sort()");
  assert.deepEqual(multi, ['A', 'B', 'C', 'D', 'E']);
});

test('clearing selection resets node/edge state and pagination, not user table preference', () => {
  const run = setup();
  const result = run("TABLE_FOLLOW_SELECTION = true; selectGraphObject(null, {from:'A',to:'B'}); ROW_LIMIT = 1200; resetFilters(); [FOCUS_NODE_ID, FOCUS_EDGE, ROW_LIMIT, TABLE_FOLLOW_SELECTION, getTableDataset().res.length]");
  assert.deepEqual(result, [null, null, 400, true, 14]);
});

test('XLSX export consumes the selected-object slice for all sheets, including warnings', () => {
  const run = setup();
  const sheets = run(`
    TABLE_FOLLOW_SELECTION = true;
    selectGraphObject('B');
    const captured = {};
    const LEVEL_LABEL = { info: 'Инфо' };
    const toast = () => {};
    const XLSX = {
      utils: {
        book_new: () => captured,
        json_to_sheet: rows => rows,
        book_append_sheet: (wb, sheet, name) => { wb[name] = sheet; }
      },
      writeFile: () => {}
    };
    ${section('const RES_CLASSIC_COLS =', '/* Колонки активной вкладки')}
    ${section('const SHEET_COLS =', 'function exportCsv()')}
    exportXlsx();
    captured;
  `);
  assert.equal(sheets.res.length, 2);
  assert.ok(sheets.res.every(row => row.loc === 'B'));
  assert.equal(sheets.sku.length, 2);
  assert.equal(sheets.prodsource.length, 2);
  assert.equal(sheets.tlane.length, 3);
  assert.equal(sheets.audit.length, 1);
  assert.equal(sheets.audit[0]['Объект'], 'B');
});
