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
  clearInterval: () => {},
  setInterval: () => 0,
});
vm.runInContext(appSource, context, { filename: 'app.js' });

const evaluate = expression => vm.runInContext(expression, context);

// Importing data must never reset the saved chart tabs.
const onFileLoadStart = appSource.indexOf('function onFileLoadSuccess');
const onFileLoadEnd = appSource.indexOf('// 6.1 Detection Folder', onFileLoadStart);
const onFileLoadBody = appSource.slice(onFileLoadStart, onFileLoadEnd);
assert.doesNotMatch(onFileLoadBody, /appState\.savedCharts\s*=\s*\[\s*\]/, 'New imports must not clear existing charts');
assert.match(onFileLoadBody, /pendingDataLoad/, 'Imports must target the chart that started them');
assert.match(onFileLoadBody, /targetTab/, 'Imports must update the target chart tab');
assert.match(onFileLoadBody, /if \(!wasRefresh\)\s*\{\s*targetTab\.activeGroups = null;/, 'A new data source must reset saved group filters to the all-groups default');

// ---------------------------------------------------------------------------
// 1. Per-chart data source isolation
// ---------------------------------------------------------------------------
evaluate(`
  globalThis.sheetsA = {
    'Sheet A': { headers: ['x', 'y'], rows: [{ x: 1, y: 2 }] }
  };
  appState.activeFileName = 'a.xlsx';
  appState.fileHandle = { name: 'a-handle' };
  appState.activeFile = { name: 'a.xlsx' };
  appState.sheets = sheetsA;
  appState.activeSheetName = 'Sheet A';
  appState.activeData = sheetsA['Sheet A'];
  globalThis.recordA = getDataSourceRecordFromState();

  globalThis.sheetsB = {
    'B': { headers: ['q'], rows: [{ q: 3 }] }
  };
  globalThis.tabA = { id: 'a', name: 'Chart A' };
  globalThis.tabB = { id: 'b', name: 'Chart B' };
  applyDataSourceRecordToTab(tabA, recordA);
  applyDataSourceRecordToTab(tabB, recordA);

  globalThis.recordB = {
    fileName: 'b.csv',
    fileHandle: { name: 'b-handle' },
    activeFile: { name: 'b.csv' },
    sheets: sheetsB,
    activeSheetName: 'B',
    watchActiveFileName: 'b.csv'
  };
  applyDataSourceRecordToTab(tabA, recordB);

  assignDataSourceRecordToState(getDataSourceRecordFromTab(tabA));
  globalThis.stateAfterA = {
    fileName: appState.activeFileName,
    sheet: appState.activeSheetName,
    value: appState.activeData.rows[0].q,
    watchFile: appState.watchActiveFileName
  };

  assignDataSourceRecordToState(getDataSourceRecordFromTab(tabB));
  globalThis.stateAfterB = {
    fileName: appState.activeFileName,
    sheet: appState.activeSheetName,
    value: appState.activeData.rows[0].y,
    watchFile: appState.watchActiveFileName
  };
`);

assert.equal(evaluate('tabA.sheets === sheetsB'), true, 'Chart A should own the newly imported workbook');
assert.equal(evaluate('tabB.sheets === sheetsA'), true, 'Chart B should keep its previous workbook');
assert.equal(evaluate('tabA.fileName'), 'b.csv');
assert.equal(evaluate('tabB.fileName'), 'a.xlsx');
assert.deepEqual(JSON.parse(evaluate('JSON.stringify(stateAfterA)')), {
  fileName: 'b.csv', sheet: 'B', value: 3, watchFile: 'b.csv'
});
assert.deepEqual(JSON.parse(evaluate('JSON.stringify(stateAfterB)')), {
  fileName: 'a.xlsx', sheet: 'Sheet A', value: 2, watchFile: ''
});

// Missing preferred sheets fall back to the first sheet in that workbook.
assert.equal(evaluate(`getPreferredSheetName({ First: {}, Second: {} }, 'Missing')`), 'First');
assert.equal(evaluate(`getPreferredSheetName({}, 'Missing')`), '');
assert.equal(evaluate(`getPreferredSheetName({ Second: {} }, 'Second')`), 'Second');

// ---------------------------------------------------------------------------
// 2. Project payload deduplicates shared workbooks and hydrates them per tab
// ---------------------------------------------------------------------------
evaluate(`
  appState.activeFileName = 'a.xlsx';
  appState.activeSheetName = 'Sheet A';
  appState.sheets = sheetsA;
  appState.activeData = sheetsA['Sheet A'];
  appState.activeChartId = 'a';
  appState.savedCharts = [
    {
      id: 'a', name: 'Chart A', sheets: sheetsA, activeSheetName: 'Sheet A',
      fileName: 'a.xlsx', fileHandle: { name: 'a-handle' }, activeFile: { name: 'file-a' }
    },
    {
      id: 'b', name: 'Chart B', sheets: sheetsA, activeSheetName: 'Sheet A',
      fileName: 'a.xlsx', fileHandle: { name: 'a-handle' }, activeFile: { name: 'file-a' }
    },
    {
      id: 'c', name: 'Chart C', sheets: sheetsB, activeSheetName: 'B',
      fileName: 'b.csv', fileHandle: null, activeFile: null
    }
  ];
  globalThis.projectPayload = buildProjectPayload();
  globalThis.projectJson = JSON.stringify(projectPayload);
  globalThis.loadedProject = JSON.parse(projectJson);
  globalThis.hydratedCharts = hydrateProjectCharts(loadedProject);
`);

assert.equal(evaluate('projectPayload.version'), '1.2');
assert.equal(evaluate('projectPayload.dataSources.length'), 2);
assert.equal(evaluate('projectPayload.savedCharts[0].dataSourceId'), evaluate('projectPayload.savedCharts[1].dataSourceId'));
assert.notEqual(evaluate('projectPayload.savedCharts[0].dataSourceId'), evaluate('projectPayload.savedCharts[2].dataSourceId'));
assert.equal(evaluate('projectPayload.savedCharts[0].fileHandle'), undefined);
assert.equal(evaluate('projectPayload.savedCharts[0].activeFile'), undefined);
assert.equal(evaluate('projectPayload.savedCharts[0].sheets'), undefined);
assert.equal(evaluate('projectJson.includes("a-handle")'), false);

assert.equal(evaluate('hydratedCharts.length'), 3);
assert.equal(evaluate('hydratedCharts[0].sheets === hydratedCharts[1].sheets'), true);
assert.equal(evaluate('hydratedCharts[0].sheets === hydratedCharts[2].sheets'), false);
assert.equal(evaluate('hydratedCharts[0].fileName'), 'a.xlsx');
assert.equal(evaluate('hydratedCharts[2].fileName'), 'b.csv');
assert.equal(evaluate('hydratedCharts[0].fileHandle'), null);

evaluate(`
  globalThis.projectMerge = mergeImportedProjectCharts(
    [{ id: 'same', name: 'Existing Chart' }],
    [{ id: 'same', name: 'Imported Chart' }, { id: 'incoming', name: 'Second Import' }]
  );
`);
assert.equal(evaluate('projectMerge.charts.length'), 3);
assert.equal(evaluate('projectMerge.charts[0].name'), 'Existing Chart');
assert.equal(evaluate('projectMerge.charts[1].id'), 'same_imported_2');
assert.equal(evaluate('projectMerge.charts[2].id'), 'incoming');
assert.equal(evaluate(`projectMerge.importedIdMap.get('same')`), 'same_imported_2');
const loadProjectStart = appSource.indexOf('function loadProject(project, meta = {})');
const loadProjectBody = appSource.slice(loadProjectStart, appSource.indexOf('// 11. Run application', loadProjectStart));
assert.match(loadProjectBody, /mergeImportedProjectCharts\(existingCharts, importedCharts\)/);
assert.match(loadProjectBody, /appState\.savedCharts = merged\.charts;/);

// Loading an older project (top-level sheets only) still works.
evaluate(`
  globalThis.oldHydrated = hydrateProjectCharts({
    activeFileName: 'old.csv',
    activeSheetName: 'S',
    sheets: { S: { headers: ['z'], rows: [{ z: 9 }] } },
    savedCharts: [{ id: 'old', name: 'Old', sheetName: 'S' }]
  });
`);
assert.equal(evaluate('oldHydrated[0].sheets.S.headers[0]'), 'z');
assert.equal(evaluate('oldHydrated[0].fileName'), 'old.csv');
assert.equal(evaluate('oldHydrated[0].activeSheetName'), 'S');

// Style-template selection is stored/restored per chart, and new charts start
// without inheriting the prior chart's selected template.
assert.match(appSource, /styleTemplateName: ''/);
assert.match(appSource, /tab\.styleTemplateName = name;/);
assert.match(appSource, /styleTemplateSelect\.value = tab\.styleTemplateName \|\| '';/);

// ---------------------------------------------------------------------------
// 3. Column Mapping template normalization
// ---------------------------------------------------------------------------
evaluate(`
  globalThis.mappingConfig = {
    xCol: 'x',
    yCols: ['y', 'missing'],
    y2Cols: ['z', 'gone'],
    hasY2Axis: true,
    groupCol: 'g',
    subgroups: ['s', 'nope'],
    bubbleSizeCol: 'missingSize',
    heatmapValueCol: 'h',
    chartFilters: [
      { col: 'x', op: '>', val: 2 },
      { col: 'gone', op: '=', val: 'x' }
    ],
    activeGroups: ['A', 'B'],
    splitGroups: true
  };
  globalThis.normalizedMapping = normalizeMappingTemplate(mappingConfig, ['x', 'y', 'z', 'g', 's', 'h']);
`);

const normalized = JSON.parse(evaluate('JSON.stringify(normalizedMapping)'));
assert.equal(normalized.xCol, 'x');
assert.deepEqual(normalized.yCols, ['y']);
assert.deepEqual(normalized.y2Cols, ['z']);
assert.deepEqual(normalized.subgroups, ['s']);
assert.equal(normalized.groupCol, 'g');
assert.equal(normalized.hasY2Axis, true);
assert.equal(normalized.bubbleSizeCol, '');
assert.equal(normalized.heatmapValueCol, 'h');
assert.deepEqual(normalized.chartFilters, [{ col: 'x', op: '>', val: '2' }]);
assert.deepEqual(normalized.activeGroups, ['A', 'B']);
assert.equal(normalized.splitGroups, true);
assert.deepEqual(normalized.missing, ['gone', 'missing', 'nope', 'missingSize']);

// Empty/invalid templates are normalized safely.
const emptyMapping = JSON.parse(evaluate(`JSON.stringify(normalizeMappingTemplate({}, []))`));
assert.deepEqual(emptyMapping, {
  xCol: '',
  yCols: [],
  y2Cols: [],
  hasY2Axis: false,
  groupCol: '',
  subgroups: [],
  bubbleSizeCol: '',
  heatmapValueCol: '',
  chartFilters: [],
  activeGroups: null,
  splitGroups: false,
  missing: []
});

// Applying a template fills the mapping controls through the same code path
// used by the UI (with heavy render helpers stubbed out).
evaluate(`
  globalThis.alert = function() {};
  globalThis.appliedFilters = [];
  globalThis.appliedSubgroups = null;
  globalThis.appliedGroupState = null;

  renderSubgroupsUI = function(subgroups) { appliedSubgroups = subgroups; };
  renderYColsUI = function() {};
  addChartFilterRow = function(col, op, val) { appliedFilters.push({ col, op, val }); };
  updateColumnMappingInputs = function() {};
  updateGroupCheckboxes = function(active, split) { appliedGroupState = { active, split }; };
  saveActiveTabState = function() {};
  drawChart = function() {};
  getFirstNumericColumn = function() { return 'y'; };

  appState.activeData = { headers: ['x', 'y', 'z', 'g', 's', 'h'], rows: [] };
  appState.currentChartType = 'line';
  appState.savedCharts = [{ id: 't1', name: 'T', chartType: 'line', hasY2Axis: false, yCols: [] }];
  appState.activeChartId = 't1';

  DOM.xSelect = { value: '' };
  DOM.groupSelect = { value: '' };
  DOM.bubbleSizeSelect = { value: '' };
  DOM.heatmapValueSelect = { value: '' };
  document = {
    querySelectorAll() { return []; },
    getElementById(id) { return id === 'chart-filters-container' ? { innerHTML: '' } : null; }
  };
  localStorage = {
    getItem() { return JSON.stringify({ M: mappingConfig }); },
    setItem() {}
  };

  applyMappingTemplate('M');
  globalThis.appliedResult = {
    x: DOM.xSelect.value,
    yCols: appState.savedCharts[0].yCols,
    y2Cols: appState.savedCharts[0].y2Cols,
    hasY2Axis: appState.savedCharts[0].hasY2Axis,
    group: DOM.groupSelect.value,
    subgroups: appliedSubgroups,
    bubbleSize: appState.savedCharts[0].bubbleSizeCol,
    heatmapValue: appState.savedCharts[0].heatmapValueCol,
    filters: appliedFilters,
    groupState: appliedGroupState
  };
`);

const applied = JSON.parse(evaluate('JSON.stringify(appliedResult)'));
assert.equal(applied.x, 'x');
assert.deepEqual(applied.yCols, ['y']);
assert.deepEqual(applied.y2Cols, ['z']);
assert.equal(applied.hasY2Axis, true);
assert.equal(applied.group, 'g');
assert.deepEqual(applied.subgroups, ['s']);
assert.equal(applied.bubbleSize, 'y');
assert.equal(applied.heatmapValue, 'h');
assert.deepEqual(applied.filters, [{ col: 'x', op: '>', val: '2' }]);
assert.deepEqual(applied.groupState, { active: null, split: true });

// Mapping template controls live at the top of the mapping section.
for (const id of [
  'mapping-template-group', 'mapping-template-select',
  'btn-delete-mapping-template', 'mapping-template-name-input',
  'btn-save-mapping-template'
]) {
  assert.match(htmlSource, new RegExp(`id=["']${id}["']`), `Missing HTML control: ${id}`);
}
const mappingSectionIndex = htmlSource.indexOf('id="mapping-section"');
const mappingTemplateIndex = htmlSource.indexOf('id="mapping-template-group"');
const xAxisIndex = htmlSource.indexOf('id="x-axis-group"');
assert.ok(mappingSectionIndex < mappingTemplateIndex, 'Mapping template UI must be inside the mapping section');
assert.ok(mappingTemplateIndex < xAxisIndex, 'Mapping template UI must appear above the X-axis control');

// Applying a mapping template selects all available groups, regardless of
// the subset that happened to be selected when the template was saved.
assert.match(appSource, /updateGroupCheckboxes\(null, mapping\.splitGroups\);/);
assert.match(appSource, /updateGroupCheckboxes\(null, mapping\.splitGroups\);\s*updateManualStylesList\(true\);/);

// Manual style enabling selects non-null entries in the style settings panel,
// independently of the column-mapping group checklist.
assert.match(appSource, /if \(manualStyleCheckbox\.checked\)\s*\{\s*updateManualStylesList\(true\);/);
const manualStylesRenderer = appSource.slice(
  appSource.indexOf('function updateManualStylesList'),
  appSource.indexOf('function getDefaultColorForIdx')
);
assert.match(manualStylesRenderer, /const defaultEnabled = !!gCol && !isNullGroupTarget\(target\);/);
assert.match(manualStylesRenderer, /return group\.trim\(\)\.toLowerCase\(\) === 'null';/);

evaluate(`
  const makeNode = () => ({
    style: {},
    dataset: {},
    children: [],
    appendChild(child) { this.children.push(child); },
    addEventListener() {}
  });
  globalThis.manualStylesPanel = makeNode();
  globalThis.manualStylesList = makeNode();
  globalThis.manualStyleCheckbox = { checked: true };
  document = {
    getElementById(id) {
      if (id === 'manual-styles-panel') return manualStylesPanel;
      if (id === 'manual-style-checkbox') return manualStyleCheckbox;
      if (id === 'manual-styles-list') return manualStylesList;
      return null;
    },
    createElement() { return makeNode(); }
  };
  DOM.groupSelect = { value: 'group' };
  appState.activeData = {
    rows: [{ group: 'A' }, { group: null }, { group: 'B' }]
  };
  getYCols = () => ['value'];
  getY2Cols = () => [];
  getActiveTab = () => ({ manualStyles: {} });
  updateManualStylesList(true);
  globalThis.manualStyleSelections = manualStylesList.children.map(row => ({
    target: row.dataset.target,
    checked: row.children[0].checked
  }));
`);
const manualStyleSelectionsByTarget = Object.fromEntries(
  JSON.parse(evaluate('JSON.stringify(manualStyleSelections)'))
    .map(({ target, checked }) => [target, checked])
);
assert.deepEqual(manualStyleSelectionsByTarget, { A: true, null: false, B: true });

// A new/default group checklist selects every available group.
evaluate(`
  const makeGroupNode = () => ({
    style: {},
    children: [],
    addEventListener() {},
    appendChild(child) { this.children.push(child); },
    set innerHTML(value) {
      if (value === '') this.children = [];
    }
  });
  globalThis.groupOptionsContainer = makeGroupNode();
  globalThis.groupCheckboxesList = makeGroupNode();
  globalThis.groupTabsBar = makeGroupNode();
  globalThis.groupTabsCheckbox = { checked: false };
  document = {
    getElementById(id) {
      if (id === 'group-options-container') return groupOptionsContainer;
      if (id === 'group-checkboxes-list') return groupCheckboxesList;
      if (id === 'group-tabs-checkbox') return groupTabsCheckbox;
      if (id === 'group-tabs-bar') return groupTabsBar;
      return null;
    },
    createElement() { return makeGroupNode(); }
  };
  DOM.groupSelect = { value: 'group' };
  appState.currentChartType = 'line';
  appState.activeData = {
    rows: [{ group: 'A' }, { group: 'null' }, { group: 'B' }]
  };
  getSubgroups = () => [];
  updateGroupCheckboxes(null);
  globalThis.defaultGroupSelections = groupCheckboxesList.children.slice(1).map(label => ({
    group: label.children[0].value,
    checked: label.children[0].checked
  }));
`);
assert.ok(
  JSON.parse(evaluate('JSON.stringify(defaultGroupSelections)')).every(({ checked }) => checked),
  'Default group checklist should select all available groups'
);

// Guide lines are arrow-free, with labels above vertical and left of
// horizontal lines.
const guideSymbolSelectIndex = htmlSource.indexOf('id="guideline-symbol-select"');
const guideSymbolSelectEnd = htmlSource.indexOf('</select>', guideSymbolSelectIndex);
assert.doesNotMatch(htmlSource.slice(guideSymbolSelectIndex, guideSymbolSelectEnd), /value="arrow"/);
assert.match(htmlSource, /id="guideline-color-picker" value="#353131"/);
const guideLineRenderer = appSource.slice(
  appSource.indexOf('// Append Guide Lines (Marking Lines)'),
  appSource.indexOf('// Append Guide Lines (Marking Lines)') + 3000
);
assert.match(guideLineRenderer, /ml\.symbol === 'arrow'\s*\?\s*'none'/);
assert.match(guideLineRenderer, /const labelPosition = isY \? 'start' : 'end';/);
assert.equal((guideLineRenderer.match(/position: labelPosition/g) || []).length, 2);
assert.match(guideLineRenderer, /markLine: \{\s*symbol: \['none', 'none'\]/);
assert.match(guideLineRenderer, /color: '#353131'/);

// ---------------------------------------------------------------------------
// 4. Manual style hides the prepended black palette swatch
// ---------------------------------------------------------------------------
const baseColors = JSON.parse(evaluate('JSON.stringify(PALETTES.ggplot2.colors)'));
assert.equal(baseColors[0], '#000000');
assert.deepEqual(
  JSON.parse(evaluate('JSON.stringify(getPaletteColorsForMode("ggplot2", false))')),
  baseColors
);
const manualColors = JSON.parse(evaluate('JSON.stringify(getPaletteColorsForMode("ggplot2", true))'));
assert.deepEqual(manualColors, baseColors.slice(1));
assert.notEqual(manualColors[0], '#000000');
assert.equal(evaluate('PALETTES.ggplot2.colors[0]'), '#000000', 'Palette arrays must not be mutated');

evaluate(`
  globalThis.manualStyleCheckbox = { checked: false };
  globalThis.document = {
    getElementById(id) {
      return id === 'manual-style-checkbox' ? manualStyleCheckbox : null;
    }
  };
`);
assert.equal(evaluate('getPaletteColors("ggplot2")[0]'), '#000000');
evaluate('manualStyleCheckbox.checked = true;');
assert.notEqual(evaluate('getPaletteColors("ggplot2")[0]'), '#000000');

console.log('Chart isolation, mapping template, and manual palette tests passed.');
