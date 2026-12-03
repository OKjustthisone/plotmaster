const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const projectRoot = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(projectRoot, 'app.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(projectRoot, 'index.html'), 'utf8');
const context = vm.createContext({
  console,
  window: {},
  setTimeout: () => 0,
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
});
vm.runInContext(appSource, context, { filename: 'app.js' });

const evaluate = expression => vm.runInContext(expression, context);

// ---------------------------------------------------------------------------
// 1. Blank-looking cells are missing values, never numeric zero
// ---------------------------------------------------------------------------
assert.equal(evaluate(`isBlankDataValue('')`), true);
assert.equal(evaluate(`isBlankDataValue('   ')`), true);
assert.equal(evaluate(`isBlankDataValue('\\t\\n')`), true);
assert.equal(evaluate(`isBlankDataValue('\\u00a0')`), true);
assert.equal(evaluate(`isBlankDataValue(null)`), true);
assert.equal(evaluate(`isBlankDataValue(undefined)`), true);
assert.equal(evaluate(`isBlankDataValue(0)`), false);
assert.equal(evaluate(`isBlankDataValue('0')`), false);

assert.equal(evaluate(`coerceNumber('')`), null);
assert.equal(evaluate(`coerceNumber('   ')`), null);
assert.equal(evaluate(`coerceNumber('\\u00a0')`), null);
assert.equal(evaluate(`coerceNumber(0)`), 0);
assert.equal(evaluate(`coerceNumber('0')`), 0);
assert.equal(evaluate(`coerceNumber(' 2.5 ')`), 2.5);
assert.equal(evaluate(`coerceNumber('NA')`), 'NA');

assert.equal(evaluate(`toFiniteNumber(null)`), null);
assert.equal(evaluate(`toFiniteNumber(undefined)`), null);
assert.equal(evaluate(`toFiniteNumber('')`), null);
assert.equal(evaluate(`toFiniteNumber('   ')`), null);
assert.equal(evaluate(`toFiniteNumber('NA')`), null);
assert.equal(evaluate(`toFiniteNumber(0)`), 0);
assert.equal(evaluate(`toFiniteNumber('0')`), 0);
assert.equal(evaluate(`toFiniteNumber('3.5')`), 3.5);

// A column of blanks must not look numeric, while a single real zero does.
evaluate(`
  globalThis.blankRows = [
    { v: '' },
    { v: '   ' },
    { v: null },
    { v: undefined }
  ];
  globalThis.zeroRows = [{ v: 0 }, { v: '' }];
`);
assert.equal(evaluate(`columnHasNumericData('v', blankRows)`), false);
assert.equal(evaluate(`columnHasNumericData('v', zeroRows)`), true);

// ---------------------------------------------------------------------------
// 2. All parsers funnel through the same blank normalization
// ---------------------------------------------------------------------------
evaluate(`
  globalThis.workbook = {
    Sheet1: {
      headers: ['x', 'y', 'label'],
      rows: [
        { x: 1, y: '', label: '  ' },
        { x: 2, y: '   ', label: 'A' },
        { x: 3, y: 0, label: 0 },
        { x: 4, y: '4', label: null }
      ]
    }
  };
  normalizeWorkbookBlanks(workbook);
`);
assert.deepEqual(JSON.parse(evaluate('JSON.stringify(workbook.Sheet1.rows)')), [
  { x: 1, y: null, label: null },
  { x: 2, y: null, label: 'A' },
  { x: 3, y: 0, label: 0 },
  { x: 4, y: '4', label: null },
]);

// ---------------------------------------------------------------------------
// 3. Line charts keep blank X categories as gaps, not zero-valued samples
// ---------------------------------------------------------------------------
evaluate(`
  globalThis.lineRows = [
    { x: 'A', y: 1 },
    { x: 'A', y: '' },
    { x: 'B', y: '   ' },
    { x: 'C', y: 0 },
    { x: 'C', y: 3 },
    { x: '   ', y: 99 }
  ];
  globalThis.lineMap = buildLineValueMap(lineRows, row => row.x, 'y');
`);
assert.deepEqual(JSON.parse(evaluate('JSON.stringify(Array.from(lineMap))')), [
  ['A', [1]],
  ['B', []],
  ['C', [0, 3]],
]);

// Verify the chart builder keeps the gap representation but connects the
// nearest valid points by default, so a missing timepoint never draws y = 0.
assert.match(
  appSource,
  /lineData\.push\(\[x, null\]\)/,
  'A line category with no valid samples must be represented as null'
);
assert.equal(
  evaluate(`shouldConnectMissingLines()`),
  true,
  'Line charts must connect across blank samples by default'
);
assert.equal(
  (appSource.match(/connectNulls:\s*shouldConnectMissingLines\(\)/g) || []).length >= 2,
  true,
  'Mean and replicate line series must honour the connect-blank-gaps option'
);
assert.doesNotMatch(
  appSource,
  /connectNulls:\s*false/,
  'Line series must not hard-code a break at missing samples'
);
assert.doesNotMatch(
  appSource,
  /curveData\.push\(\[x, Number\(/,
  'Replicate curves must not coerce a blank row to zero'
);

// Individual curves must follow their own subject ID, not the row position in
// each X group. A subject that ends on D15 must stop there even when another
// subject has a real (or blank) sample at D18/D22.
evaluate(`
  globalThis.individualRows = [
    { 'Animal ID': 'A', Day: 0, 'Vol (mm3)': 10 },
    { 'Animal ID': 'B', Day: 0, 'Vol (mm3)': 20 },
    { 'Animal ID': 'A', Day: 15, 'Vol (mm3)': 12 },
    { 'Animal ID': 'B', Day: 15, 'Vol (mm3)': 30 },
    { 'Animal ID': 'B', Day: 17, 'Vol (mm3)': '' },
    { 'Animal ID': 'B', Day: 18, 'Vol (mm3)': 0 },
    { 'Animal ID': 'B', Day: 22, 'Vol (mm3)': 0 }
  ];
  globalThis.individualIdCol = findIndividualIdColumn(individualRows);
  globalThis.individualCurves = buildIndividualCurveData(
    individualRows,
    row => row.Day,
    'Vol (mm3)',
    [0, 15, 17, 18, 22],
    individualIdCol
  );
`);
assert.equal(evaluate('individualIdCol'), 'Animal ID');
const individualCurves = JSON.parse(evaluate('JSON.stringify(individualCurves)'));
assert.equal(individualCurves.length, 2);
const curveA = individualCurves.find(curve => curve[1] !== null && curve[1][1] === 12);
const curveB = individualCurves.find(curve => curve[1] !== null && curve[1][1] === 30);
assert.deepEqual(curveA, [
  [0, 10],
  [15, 12],
  [17, null],
  [18, null],
  [22, null]
]);
assert.deepEqual(curveB, [
  [0, 20],
  [15, 30],
  [17, null],
  [18, 0],
  [22, 0]
]);
assert.equal(
  curveA.some(point => point[0] > 15 && point[1] !== null),
  false,
  'A subject with no data after D15 must not continue on later days'
);
assert.match(
  appSource,
  /const individualCurves = buildIndividualCurveData\(/,
  'The chart must build individual curves with the subject-aware helper'
);

// The connect-gaps option must be a persisted, user-visible style setting.
assert.match(htmlSource, /id="connect-missing-checkbox" checked/);
assert.match(htmlSource, /id="connect-missing-header-checkbox" checked/);
assert.match(
  appSource,
  /tab\.connectMissing = shouldConnectMissingLines\(\)/,
  'The connect-blank-gaps choice must be saved per chart'
);
assert.match(
  appSource,
  /setConnectMissingCheckboxes\(tab\.connectMissing !== false\)/,
  'Older charts without the setting must default to connecting'
);

// Pie slices must use the finite-number helper; zero/blank slices stay out.
assert.match(appSource, /value: toFiniteNumber\(r\[activeY\]\)/);
assert.match(appSource, /d\.value !== null && d\.value > 0/);

// ---------------------------------------------------------------------------
// 4. A real numeric zero stays a distinct category label from a blank
// ---------------------------------------------------------------------------
assert.equal(evaluate(`categoryLabel(0)`), '0');
assert.equal(evaluate(`categoryLabel('0')`), '0');
assert.equal(evaluate(`categoryLabel(0.5)`), '0.5');
assert.equal(evaluate(`categoryLabel('')`), '');
assert.equal(evaluate(`categoryLabel('   ')`), '');
assert.equal(evaluate(`categoryLabel(null)`), '');
assert.equal(evaluate(`categoryLabel(undefined)`), '');

evaluate(`
  globalThis.zeroGroupRow = { x: 0, group: 0, sub: 'A' };
  globalThis.blankGroupRow = { x: '', group: '', sub: 'A' };
`);
assert.equal(
  evaluate(`buildCategoryKey(zeroGroupRow, ['x', 'group', 'sub'])`),
  '0 - 0 - A'
);
assert.equal(
  evaluate(`buildCategoryKey(blankGroupRow, ['x', 'group', 'sub'])`),
  ' -  - A'
);
assert.notEqual(
  evaluate(`buildCategoryKey(zeroGroupRow, ['group'])`),
  evaluate(`buildCategoryKey(blankGroupRow, ['group'])`),
  'A zero group value must not share the key of a blank group value'
);

// The chart group keys and combined X categories must use the zero-safe label.
assert.match(
  appSource,
  /function getCombinedGroupKeyForX\(row\) \{\s*return buildCategoryKey\(row, \[xCol\]\.concat\(getCategoryColumns\(\)\)\);/,
  'Combined X categories must preserve numeric zero labels'
);
assert.match(
  appSource,
  /xVal: categoryLabel\(r\[xCol\]\)/,
  'Subgroup category metadata must preserve numeric zero labels'
);
assert.doesNotMatch(
  appSource,
  /String\(row\[(?:gCol|subg|xCol)\] \|\| ''\)/,
  'Group/X labels must not collapse a real zero to a blank string'
);

console.log('Missing data policy tests passed.');
