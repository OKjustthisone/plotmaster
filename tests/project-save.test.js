const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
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
  alert: () => {}
});
vm.runInContext(appSource, context, { filename: 'app.js' });
const evaluate = expression => vm.runInContext(expression, context);

test('Save keeps the opened .pm handle and Save As switches handles', async () => {
  evaluate(`
    appState.activeSheetName = 'Sheet 1';
    appState.activeFileName = 'C:/data/study.csv';
    appState.savedCharts = [];
    appState.activeChartId = null;
    appState.projectFileName = '';
    appState.projectFileHandle = null;
    globalThis.written = [];
    globalThis.pickerCalls = 0;
    globalThis.handle = {
      name: 'study.pm',
      createWritable: async () => ({
        write: async (text) => { written.push(text); },
        close: async () => {}
      })
    };
    window.showSaveFilePicker = async () => {
      pickerCalls++;
      return handle;
    };
  `);

  assert.equal(evaluate('getDefaultProjectFileName()'), 'study.pm');
  evaluate(`appState.projectFileName = 'saved.pm';`);
  assert.equal(evaluate('getDefaultProjectFileName()'), 'saved.pm');

  // The first Save asks for a location and remembers that handle.
  await evaluate('saveProjectFile()');
  assert.equal(evaluate('pickerCalls'), 1);
  assert.equal(evaluate('appState.projectFileHandle === handle'), true);
  assert.equal(evaluate('appState.projectFileName'), 'study.pm');
  assert.equal(evaluate('written.length'), 1);
  const saved = JSON.parse(evaluate('written[0]'));
  assert.equal(saved.fileType, 'plotmaster_project');
  assert.equal(saved.activeFileName, 'C:/data/study.csv');

  // A later Save writes to the same file without opening the picker again.
  await evaluate('saveProjectFile()');
  assert.equal(evaluate('pickerCalls'), 1);
  assert.equal(evaluate('written.length'), 2);

  // Save As always opens the picker and becomes the new current project file.
  evaluate(`
    globalThis.newHandle = {
      name: 'study-copy.pm',
      createWritable: async () => ({
        write: async (text) => { written.push(text); },
        close: async () => {}
      })
    };
    window.showSaveFilePicker = async (options) => {
      pickerCalls++;
      globalThis.lastSaveOptions = options;
      return newHandle;
    };
  `);
  await evaluate('saveProjectFileAs()');
  assert.equal(evaluate('pickerCalls'), 2);
  assert.equal(evaluate('appState.projectFileHandle === newHandle'), true);
  assert.equal(evaluate('appState.projectFileName'), 'study-copy.pm');
  assert.equal(evaluate('lastSaveOptions.suggestedName'), 'study.pm');
  assert.equal(evaluate('lastSaveOptions.types[0].accept["application/json"][0]'), '.pm');
});

test('Save falls back to a download when the picker is unavailable', () => {
  evaluate(`
    window.showSaveFilePicker = undefined;
    appState.projectFileName = 'fallback.pm';
    appState.projectFileHandle = null;
    globalThis.__lastAnchor = null;
    globalThis.__downloadClicks = 0;
    globalThis.document = {
      createElement: () => {
        const el = { style: {}, click: () => { __downloadClicks++; } };
        __lastAnchor = el;
        return el;
      },
      body: { appendChild: () => {}, removeChild: () => {} }
    };
    globalThis.URL = { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} };
    globalThis.Blob = class { constructor(parts) { this.parts = parts; } };
  `);

  evaluate('downloadProjectFile()');
  assert.equal(evaluate('__downloadClicks'), 1);
  assert.equal(evaluate('__lastAnchor.download'), 'fallback.pm');
  assert.equal(evaluate('appState.projectFileName'), 'fallback.pm');
});

// The UI and file-loading path must expose Save As and remember the opened
// project handle so Save can overwrite it instead of always downloading.
assert.match(htmlSource, /id="save-project-as"/);
assert.match(appSource, /DOM\.saveProjectAs = document\.getElementById\('save-project-as'\)/);
assert.match(appSource, /function loadProject\(project, meta = \{\}\)/);
assert.match(appSource, /appState\.projectFileHandle = \(meta && meta\.fileHandle\) \|\| null;/);
assert.match(appSource, /loadProject\(project, \{ fileName: file\.name, fileHandle: sourceFileHandle \}\)/);
assert.match(appSource, /await window\.showSaveFilePicker\(/);
assert.match(appSource, /await handle\.createWritable\(\)/);

console.log('Project save tests passed.');
