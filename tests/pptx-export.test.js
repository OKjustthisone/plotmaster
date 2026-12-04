const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const JSZip = require(path.join(__dirname, '..', 'libs', 'jszip.min.js'));

const projectRoot = path.resolve(__dirname, '..');
const context = vm.createContext({
  Uint8Array,
  Blob,
  Buffer,
  console,
  setTimeout,
  clearTimeout,
  window: {}
});
context.JSZip = JSZip;
vm.runInContext(fs.readFileSync(path.join(projectRoot, 'libs/xlsx.full.min.js'), 'utf8'), context);
vm.runInContext(fs.readFileSync(path.join(projectRoot, 'app.js'), 'utf8'), context);
const evaluate = expression => vm.runInContext(expression, context);

test('PPTX export overlays a transparent Excel object on the chart image', async () => {
  evaluate(`
    appState.activeSheetName = 'Study';
    appState.activeFileName = 'C:\\\\data\\\\Study.v2.csv';
    appState.activeData = { headers: ['Dose', 'Response'], rows: [{ Dose: 1, Response: 4.5 }] };
    appState.sheets = { Study: appState.activeData };
  `);

  const blob = await evaluate(`(async () => {
    const imageBytes = Buffer.from([1, 2, 3]);
    const rawWorkbookBytes = new Uint8Array(createPPTXWorkbook());
    const workbookBytes = await addExcelChartToWorkbook(rawWorkbookBytes, imageBytes, 400, 200);
    return buildPPTX(imageBytes, 400, 200, workbookBytes);
  })()`);
  const pptx = await context.JSZip.loadAsync(await blob.arrayBuffer());
  const slide = await pptx.file('ppt/slides/slide1.xml').async('string');
  const master = await pptx.file('ppt/slideMasters/slideMaster1.xml').async('string');
  const relationships = await pptx.file('ppt/slides/_rels/slide1.xml.rels').async('string');
  const contentTypes = await pptx.file('[Content_Types].xml').async('string');
  const workbookBytes = await pptx.file('ppt/embeddings/Microsoft_Excel_Worksheet.xlsx').async('uint8array');
  const workbookZip = await context.JSZip.loadAsync(workbookBytes);
  const previewSheet = await workbookZip.file('xl/worksheets/sheet1.xml').async('string');
  const previewRelationships = await workbookZip.file('xl/worksheets/_rels/sheet1.xml.rels').async('string');
  const drawing = await workbookZip.file('xl/drawings/drawing1.xml').async('string');
  const drawingRelationships = await workbookZip.file('xl/drawings/_rels/drawing1.xml.rels').async('string');
  const chart = await workbookZip.file('xl/charts/chart1.xml').async('string');
  const chartRelationships = await workbookZip.file('xl/charts/_rels/chart1.xml.rels').async('string');

  assert.match(slide, /<p:grpSp>/);
  assert.match(slide, /<p:oleObj showAsIcon="1"/);
  assert.match(slide, /name="Worksheet"[^>]*progId="Excel\.Sheet\.12"/);
  assert.match(slide, /<a:blip r:embed="rId2"/);
  assert.ok(slide.indexOf('<p:graphicFrame>') > slide.indexOf('<p:pic>'));
  assert.match(slide, /<a:blip r:embed="rId2"><a:alphaModFix amt="0"\/><\/a:blip>/);
  assert.match(master, /<p:clrMap bg1="lt1" tx1="dk1"/);
  assert.match(master, /<p:txStyles>/);
  assert.match(relationships, /relationships\/slideLayout" Target="\.\.\/slideLayouts\/slideLayout1\.xml"/);
  assert.match(relationships, /relationships\/package" Target="\.\.\/embeddings\/Microsoft_Excel_Worksheet\.xlsx"/);
  assert.match(contentTypes, /Extension="xlsx" ContentType="application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet"/);
  assert.match(previewSheet, /<dimension ref="A1:B2"\/>/);
  assert.match(previewSheet, /<drawing r:id="rId1"\/>/);
  assert.match(previewRelationships, /relationships\/drawing" Target="\.\.\/drawings\/drawing1\.xml"/);
  assert.match(drawing, /<xdr:col>3<\/xdr:col>/);
  assert.match(drawing, /<xdr:graphicFrame/);
  assert.match(drawing, /<c:chart r:id="rId1"\/>/);
  assert.match(drawingRelationships, /relationships\/chart" Target="\.\.\/charts\/chart1\.xml"/);
  assert.match(chart, /<c:lineChart>/);
  assert.match(chart, /<a:blip r:embed="rId1"\/>/);
  assert.match(chart, /'Study'!\$A\$2:\$A\$2/);
  assert.match(chart, /'Study'!\$B\$2:\$B\$2/);
  assert.match(chartRelationships, /relationships\/image" Target="\.\.\/media\/image1\.png"/);
  assert.ok(workbookZip.file('xl/media/image1.png'));
  const workbook = context.XLSX.read(workbookBytes, { type: 'array' });
  assert.equal(workbook.SheetNames[0], 'Study');
  assert.equal(workbook.Sheets.Study.B2.v, 4.5);
  assert.equal(evaluate('getPPTXExportBaseName()'), 'Study.v2');
});
