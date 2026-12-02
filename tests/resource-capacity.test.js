'use strict';

// No build/dependencies: exercise the actual inline dashboard functions.
// Run: node --test tests/resource-capacity.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
function section(start, end) {
  const a = html.indexOf(start);
  const b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `Missing source section ${start}`);
  return html.slice(a, b);
}
const ctx = vm.createContext({});
vm.runInContext([
  section('function toNum(', 'const fmtNum ='),
  section('const normalizeKey =', '/* Соответствие'),
  section('const SHEET_ALIASES =', '/* Нормализация дат/периодов'),
  section('const RES_CLASSIC_COLS =', '/* Колонки активной вкладки'),
  section('const CH_TABLE_HINTS =', '/* Мягкоудалённые строки'),
  'globalThis.api = { MAPPERS, normHeaderRows, matchSheets, resColsFor, resUsesCapacity, chGuessTable, chResolveResTable };'
].join('\n'), ctx);
const api = ctx.api;
const map = (row) => api.MAPPERS.res(api.normHeaderRows([row])[0]);
const keys = (rows) => Array.from(api.resColsFor(rows), c => c.k);

test('inline application script parses', () => {
  const scripts = Array.from(html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g), m => m[1]);
  for (const script of scripts) new vm.Script(script);
});

test('automatic resource source prioritizes rescapacity, case-insensitively', () => {
  assert.equal(api.chGuessTable('res', ['res', 'rescapacity']), 'rescapacity');
  assert.equal(api.chGuessTable('res', ['RES', 'RESCAPACITY']), 'RESCAPACITY');
});

test('old saved res migrates; an explicit new manual choice is respected', () => {
  const names = ['res', 'rescapacity', 'custom'];
  assert.equal(api.chResolveResTable('res', names, false), 'rescapacity');
  assert.equal(api.chResolveResTable('res', names, true), 'res');
  assert.equal(api.chResolveResTable('custom', names, false), 'custom');
  assert.equal(api.chResolveResTable('rescapacity', names, true), 'rescapacity');
  assert.equal(api.chResolveResTable('', names, true), '');
});

test('missing sources fall back to res and then legacy alternatives', () => {
  assert.equal(api.chResolveResTable('rescapacity', ['res'], false), 'res');
  assert.equal(api.chResolveResTable('gone', ['rescapacity'], true), 'rescapacity');
  assert.equal(api.chGuessTable('res', ['res_sp']), 'res_sp');
  assert.equal(api.chGuessTable('res', []), '');
});

test('XLSX with both sheets also prefers rescapacity', () => {
  assert.equal(api.matchSheets({ SheetNames: ['res', 'rescapacity'] }).res, 'rescapacity');
});

test('ordinary res fields do not trigger capacity-period columns', () => {
  const row = map({ res: 'R', loc: 'L', restype: 1, resequipnum: 2,
    defaultbucketcapacity: 24, resdescr: 'Resource', capuom: 'TO' });
  assert.equal(api.resUsesCapacity([row]), false);
  assert.equal(row.name, 'Resource');
  assert.equal(row.capacity, 24);
  assert.deepEqual(keys([row]), ['id', 'loc', 'name', 'type', 'capuom', 'capacity']);
});

test('real zero restrictions survive mapping and rank ahead of nulls', () => {
  const row = map({ res: 'R', loc: 'L', datefr: '2026-06-01', periodtype: 4,
    netavailbucketcapacity: 0, overridebucketcapacity: 100, maintenance: 0 });
  assert.equal(row.netavailbucketcapacity, 0);
  assert.equal(row.capacity, 0);
  const cols = keys([row]);
  assert.ok(cols.indexOf('netavailbucketcapacity') < cols.indexOf('overridebucketcapacity'));
  assert.ok(cols.indexOf('maintenance') < cols.indexOf('calendarcapacity'));
  assert.ok(cols.indexOf('periodid') > cols.indexOf('maintenance')); // empty context goes last
});

test('coverage precedes business tie-breaker; input data is not changed', () => {
  const rows = [
    map({ res: 'R', loc: 'L', periodtype: 4, availbucketcapacity: 20, netavailbucketcapacity: 0 }),
    map({ res: 'R', loc: 'L', periodtype: 4, availbucketcapacity: 30 })
  ];
  const before = JSON.stringify(rows);
  const cols = keys(rows);
  assert.ok(cols.indexOf('availbucketcapacity') < cols.indexOf('netavailbucketcapacity'));
  assert.equal(JSON.stringify(rows), before);
  assert.equal(new Set(cols).size, 23);
});

test('version 4899 fill-count fixture: context, full metrics, partial metrics, nulls', () => {
  // Synthetic values, matching the user-provided counts, not production data.
  const rows = Array.from({ length: 5304 }, (_, i) => map({
    res: `R${i % 204}`, loc: 'L', datefr: '2026-06-01', periodid: 420260601,
    periodtype: 4, restype: 1,
    availbucketcapacity: 696, calendarcapacity: 720, oee: 100,
    overridebucketcapacity: 696, resequipnum: 1,
    calcavailablebucketcapacity: i < 5226 ? 720 : null,
    defaultbucketcapacity: i < 5226 ? 720 : null,
    capitalmaintenance: i < 4992 ? 0 : null,
    maintenance: i < 4992 ? 24 : null,
    plannedmaintenance: i < 4992 ? 0 : null
  }));
  assert.deepEqual(keys(rows), [
    'periodid', 'loc', 'id', 'datefr', 'periodtype', 'restype',
    'overridebucketcapacity', 'availbucketcapacity', 'calendarcapacity', 'oee', 'resequipnum',
    'calcavailablebucketcapacity', 'defaultbucketcapacity',
    'maintenance', 'capitalmaintenance', 'plannedmaintenance',
    'netavailbucketcapacity', 'nominalcapacity', 'externalmaintenance',
    'firmedreceiptreserve', 'adjustedreceiptreserve', 'capaexpansion', 'mincapausage'
  ]);
  assert.equal(rows.length, 5304);
  assert.equal(new Set(rows.map(r => r.id)).size, 204);
});

test('column order responds to the full current dataset, not first 400 rows', () => {
  const rows = Array.from({ length: 401 }, (_, i) => map({ res: 'R', loc: 'L', periodtype: 4,
    availbucketcapacity: i === 400 ? 12 : null, maintenance: null }));
  assert.ok(keys(rows).indexOf('availbucketcapacity') < keys(rows).indexOf('maintenance'));
  assert.notDeepEqual(keys(rows), keys(rows.slice(0, 400)));
});

test('empty dataset keeps classic headers and is safe', () => {
  assert.equal(api.resUsesCapacity([]), false);
  assert.deepEqual(keys([]), ['id', 'loc', 'name', 'type', 'capuom', 'capacity']);
});

test('bottom table renders ordered columns, keeps zeros, and paginates without losing total count', () => {
  const result = vm.runInContext(`(() => {
    const elements = {};
    const $ = id => elements[id] || (elements[id] = {});
    const esc = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const fmtNum = value => value == null || value === '' ? '—' : String(value);
    const rows = Array.from({ length: 401 }, () => api.MAPPERS.res({
      res: 'R', loc: 'L', datefr: '2026-06-01', periodtype: 4,
      overridebucketcapacity: 0, availbucketcapacity: 12, calendarcapacity: 24
    }));
    const ds = { sku: [], tlane: [], pds: [], res: rows, audit: [] };
    const getTableDataset = () => ds;
    const renderTableSelectionSwitch = () => {};
    const currentTableRows = () => rows;
    const MODEL = { audit: [] };
    const ACTIVE_TAB = 'res';
    const TABLE_DEFS = { res: { cols: ds => api.resColsFor(ds.res) } };
    const tableCols = (def, ds) => def.cols(ds);
    const SORT_STATE = {};
    const ROW_STEP = 400;
    let ROW_LIMIT = ROW_STEP;
    const TABLE_QUERY = '';
    ${section('function renderBottomTable()', "$('bsBody').addEventListener")}
    renderBottomTable();
    const first = { html: $('bsBody').innerHTML, count: $('tblCount').textContent,
      resources: $('cntRes').textContent };
    $('bMoreRows').onclick();
    return { first, moreCount: $('tblCount').textContent };
  })()`, ctx);
  assert.equal(result.first.count, '400 / 401');
  assert.equal(result.first.resources, 401);
  assert.equal(result.moreCount, '401 / 401');
  assert.equal((result.first.html.match(/<tbody>([\s\S]*)<\/tbody>/)[1].match(/<tr>/g) || []).length, 400);
  assert.ok(result.first.html.includes('<td>0</td>'));
  assert.ok(result.first.html.indexOf('overridebucketcapacity') < result.first.html.indexOf('netavailbucketcapacity'));
});
