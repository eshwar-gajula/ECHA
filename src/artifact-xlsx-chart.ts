import { strToU8 } from 'fflate';
import { validateArtifactChartData } from './artifact-chart.js';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CHART = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const DRAW = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const escape = (text: string) => text.replace(/[&<>"']/gu, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch]!);
const stringCell = (ref: string, text: string) => '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + escape(text) + '</t></is></c>';

/** Self-contained, editable OOXML chart with numeric data cells and cached series. */
export function artifactXlsxChartParts(input: unknown, index: number, sheetNumber: number): Record<string, Uint8Array> {
  if (!Number.isSafeInteger(index) || index < 1 || index > 4 || !Number.isSafeInteger(sheetNumber) || sheetNumber < 1 || sheetNumber > 45)
    throw new Error('ARTIFACT_CHART_INVALID');
  const chart = validateArtifactChartData(input);
  const sheetName = 'Chart ' + index;
  const column = (n: number) => String.fromCharCode(65 + n);
  const rows = ['<row r="1">' + stringCell('A1', 'Category') + chart.series.map((s, i) => stringCell(column(i + 1) + '1', s.name)).join('') + '</row>'];
  chart.labels.forEach((label, i) => {
    const r = i + 2;
    rows.push('<row r="' + r + '">' + stringCell('A' + r, label) + chart.series.map((s, j) =>
      '<c r="' + column(j + 1) + r + '"><v>' + s.values[i] + '</v></c>').join('') + '</row>');
  });
  const stringCache = (values: string[]) => '<c:strCache><c:ptCount val="' + values.length + '"/>' + values.map((v, i) =>
    '<c:pt idx="' + i + '"><c:v>' + escape(v) + '</c:v></c:pt>').join('') + '</c:strCache>';
  const numCache = (values: number[]) => '<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="' + values.length + '"/>' +
    values.map((v, i) => '<c:pt idx="' + i + '"><c:v>' + v + '</c:v></c:pt>').join('') + '</c:numCache>';
  const series = chart.series.map((s, i) => {
    const col = column(i + 1), last = chart.labels.length + 1, prefix = "'" + sheetName + "'!";
    return '<c:ser><c:idx val="' + i + '"/><c:order val="' + i + '"/><c:tx><c:strRef><c:f>' + prefix + '$' + col + '$1</c:f>' + stringCache([s.name]) + '</c:strRef></c:tx>' +
      '<c:cat><c:strRef><c:f>' + prefix + '$A$2:$A$' + last + '</c:f>' + stringCache(chart.labels) + '</c:strRef></c:cat>' +
      '<c:val><c:numRef><c:f>' + prefix + '$' + col + '$2:$' + col + '$' + last + '</c:f>' + numCache(s.values) + '</c:numRef></c:val></c:ser>';
  }).join('');
  const kind = chart.type === 'bar' ? 'barChart' : 'lineChart';
  const settings = chart.type === 'bar' ? '<c:barDir val="col"/><c:grouping val="clustered"/>' : '<c:grouping val="standard"/>';
  const chartXml = XML + '<c:chartSpace xmlns:c="' + CHART + '" xmlns:a="' + A + '" xmlns:r="' + REL + '"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>' +
    escape(chart.title) + '</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/><c:' + kind + '>' + settings + series +
    '<c:axId val="1"/><c:axId val="2"/></c:' + kind + '>' +
    '<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="2"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>' +
    '<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:crossAx val="1"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/></c:legend><c:plotVisOnly val="1"/></c:chart></c:chartSpace>';
  const drawing = XML + '<xdr:wsDr xmlns:xdr="' + DRAW + '" xmlns:a="' + A + '" xmlns:c="' + CHART + '" xmlns:r="' + REL + '"><xdr:twoCellAnchor><xdr:from><xdr:col>' +
    (chart.series.length + 2) + '</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>' +
    (chart.series.length + 12) + '</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>20</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>' +
    '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="1" name="Chart ' + index + '"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>' +
    '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="' + CHART + '"><c:chart r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>';
  const rels = (type: string, target: string) => XML + '<Relationships xmlns="' + PACKAGE + '"><Relationship Id="rId1" Type="' + REL + '/' + type + '" Target="' + target + '"/></Relationships>';
  const worksheet = XML + '<worksheet xmlns="' + MAIN + '" xmlns:r="' + REL + '"><cols><col min="1" max="1" width="28" customWidth="1"/><col min="2" max="' +
    (chart.series.length + 1) + '" width="18" customWidth="1"/></cols><sheetData>' + rows.join('') + '</sheetData><drawing r:id="rId1"/></worksheet>';
  return Object.fromEntries(Object.entries({
    ['xl/worksheets/sheet' + sheetNumber + '.xml']: worksheet,
    ['xl/worksheets/_rels/sheet' + sheetNumber + '.xml.rels']: rels('drawing', '../drawings/drawing' + index + '.xml'),
    ['xl/drawings/drawing' + index + '.xml']: drawing,
    ['xl/drawings/_rels/drawing' + index + '.xml.rels']: rels('chart', '../charts/chart' + index + '.xml'),
    ['xl/charts/chart' + index + '.xml']: chartXml
  }).map(([name, value]) => [name, strToU8(value)]));
}

export function artifactXlsxChartContentTypes(count: number): string {
  return Array.from({ length: count }, (_, i) =>
    '<Override PartName="/xl/drawings/drawing' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' +
    '<Override PartName="/xl/charts/chart' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>').join('');
}
