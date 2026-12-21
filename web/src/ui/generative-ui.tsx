import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import { DiagramView } from './diagram-view';

export const MAX_GENERATIVE_UI_BYTES = 32_768;
export const MAX_GENERATIVE_UI_COMPONENTS = 24;
export const MAX_GENERATIVE_UI_TEXT = 2_000;
export const MAX_HTML_APP_CHARACTERS = 20_000;
export const MAX_HTML_APP_HEIGHT = 760;
const MAX_FIELD_TEXT = 1_000;
const MAX_FIELD_COUNT = 16;
const MAX_NUMBER = 1_000_000_000;
const componentIdSchema = Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$' });
const boundedTextSchema = Type.String({ minLength: 1, maxLength: MAX_GENERATIVE_UI_TEXT });
const fieldTextSchema = Type.String({ maxLength: MAX_FIELD_TEXT });
const finiteValueSchema = Type.Number({ minimum: -MAX_NUMBER, maximum: MAX_NUMBER });
const cellSchema = Type.Union([Type.String({ maxLength: 512 }), Type.Number({ minimum: -MAX_NUMBER, maximum: MAX_NUMBER }), Type.Null()]);

const inputFieldSchema = Type.Object({
  type: Type.Literal('input'), id: componentIdSchema, label: boundedTextSchema, required: Type.Optional(Type.Boolean()),
  defaultValue: Type.Optional(fieldTextSchema), maxLength: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_FIELD_TEXT }))
}, { additionalProperties: false });
const numberFieldSchema = Type.Object({
  type: Type.Literal('number'), id: componentIdSchema, label: boundedTextSchema, required: Type.Optional(Type.Boolean()),
  defaultValue: Type.Optional(finiteValueSchema), min: Type.Optional(finiteValueSchema), max: Type.Optional(finiteValueSchema),
  step: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: MAX_NUMBER }))
}, { additionalProperties: false });
const selectFieldSchema = Type.Object({
  type: Type.Literal('select'), id: componentIdSchema, label: boundedTextSchema, required: Type.Optional(Type.Boolean()),
  options: Type.Array(Type.Object({ value: Type.String({ minLength: 1, maxLength: 100 }), label: boundedTextSchema }, { additionalProperties: false }),
    { minItems: 1, maxItems: 20 }), defaultValue: Type.Optional(Type.String({ maxLength: 100 }))
}, { additionalProperties: false });
const checkboxFieldSchema = Type.Object({
  type: Type.Literal('checkbox'), id: componentIdSchema, label: boundedTextSchema, required: Type.Optional(Type.Boolean()),
  defaultChecked: Type.Optional(Type.Boolean())
}, { additionalProperties: false });
const sliderFieldSchema = Type.Object({
  type: Type.Literal('slider'), id: componentIdSchema, label: boundedTextSchema, min: finiteValueSchema, max: finiteValueSchema,
  step: Type.Number({ exclusiveMinimum: 0, maximum: MAX_NUMBER }), defaultValue: finiteValueSchema
}, { additionalProperties: false });
const formFieldSchema = Type.Union([inputFieldSchema, numberFieldSchema, selectFieldSchema, checkboxFieldSchema, sliderFieldSchema]);

const generativeUiComponentSchema = Type.Union([
  Type.Object({ type: Type.Literal('text'), id: componentIdSchema, text: boundedTextSchema }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('card'), id: componentIdSchema, title: boundedTextSchema, body: Type.Optional(Type.String({ maxLength: MAX_GENERATIVE_UI_TEXT })) }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('table'), id: componentIdSchema, title: Type.Optional(boundedTextSchema), columns: Type.Array(boundedTextSchema, { minItems: 1, maxItems: 8 }),
    rows: Type.Array(Type.Array(cellSchema, { minItems: 1, maxItems: 8 }), { maxItems: 40 }) }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('chart'), id: componentIdSchema, title: boundedTextSchema, chartType: Type.Union([Type.Literal('bar'), Type.Literal('line')]),
    labels: Type.Array(boundedTextSchema, { minItems: 1, maxItems: 24 }),
    series: Type.Array(Type.Object({ name: boundedTextSchema, values: Type.Array(finiteValueSchema, { minItems: 1, maxItems: 24 }) }, { additionalProperties: false }),
      { minItems: 1, maxItems: 4 }) }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('diagram'), id: componentIdSchema, title: boundedTextSchema,
    nodes: Type.Array(Type.Object({ id: componentIdSchema, label: boundedTextSchema }, { additionalProperties: false }), { minItems: 1, maxItems: 20 }),
    edges: Type.Array(Type.Object({ from: componentIdSchema, to: componentIdSchema, label: Type.Optional(boundedTextSchema) }, { additionalProperties: false }), { maxItems: 40 }) },
  { additionalProperties: false }),
  Type.Object({ type: Type.Literal('progress'), id: componentIdSchema, label: boundedTextSchema,
    current: Type.Number({ minimum: 0, maximum: MAX_NUMBER }), total: Type.Number({ exclusiveMinimum: 0, maximum: MAX_NUMBER }) }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('form'), id: componentIdSchema, title: boundedTextSchema,
    fields: Type.Array(formFieldSchema, { minItems: 1, maxItems: MAX_FIELD_COUNT }), submitLabel: Type.Optional(boundedTextSchema),
    submitActionId: Type.Literal('echa.chat.prefill') }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('button'), id: componentIdSchema, label: boundedTextSchema,
    payload: Type.String({ minLength: 1, maxLength: 4_000 }), actionId: Type.Literal('echa.chat.prefill') }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('preview'), id: componentIdSchema, title: boundedTextSchema, format: Type.Union([Type.Literal('text'), Type.Literal('json')]),
    content: Type.String({ maxLength: MAX_GENERATIVE_UI_TEXT }) }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('gallery'), id: componentIdSchema, title: boundedTextSchema,
    items: Type.Array(Type.Object({ title: boundedTextSchema, description: Type.Optional(Type.String({ maxLength: 512 })) }, { additionalProperties: false }), { minItems: 1, maxItems: 8 }) },
  { additionalProperties: false }),
  Type.Object({ type: Type.Literal('calculator'), id: componentIdSchema, title: boundedTextSchema,
    left: finiteValueSchema, right: finiteValueSchema, operation: Type.Union([Type.Literal('add'), Type.Literal('subtract'), Type.Literal('multiply'), Type.Literal('divide')]),
    actionId: Type.Literal('echa.calculator.evaluate') }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('comparison'), id: componentIdSchema, title: boundedTextSchema,
    columns: Type.Array(boundedTextSchema, { minItems: 2, maxItems: 6 }),
    rows: Type.Array(Type.Object({ label: boundedTextSchema, values: Type.Array(Type.String({ maxLength: 512 }), { minItems: 2, maxItems: 6 }) }, { additionalProperties: false }),
      { minItems: 1, maxItems: 20 }) }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('html-app'), id: componentIdSchema, title: boundedTextSchema,
    html: Type.String({ minLength: 1, maxLength: MAX_HTML_APP_CHARACTERS }),
    height: Type.Optional(Type.Integer({ minimum: 180, maximum: MAX_HTML_APP_HEIGHT })) }, { additionalProperties: false })
]);

export const generativeUiDocumentSchema = Type.Object({
  schemaVersion: Type.Literal(1),
  components: Type.Array(generativeUiComponentSchema, { minItems: 1, maxItems: MAX_GENERATIVE_UI_COMPONENTS })
}, { additionalProperties: false });

export type GenerativeUIComponent = Static<typeof generativeUiComponentSchema>;
export type GenerativeUIDocument = Static<typeof generativeUiDocumentSchema>;
export type GenerativeUIAction =
  | { actionId: 'echa.chat.prefill'; componentId: string; payload: string }
  | { actionId: 'echa.calculator.evaluate'; componentId: string; left: number; right: number; operation: 'add' | 'subtract' | 'multiply' | 'divide'; result: number };
export type GenerativeUIActionHandler = (action: GenerativeUIAction) => boolean | void;
export type HtmlAppLaunchHandler = (source: string, signal: AbortSignal) => Promise<string>;

export type GenerativeUIParseResult = { ok: true; document: GenerativeUIDocument } | { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function hasUnique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

function semanticallyValid(document: GenerativeUIDocument): boolean {
  const ids = document.components.map(component => component.id);
  if (!hasUnique(ids)) return false;
  for (const component of document.components) {
    if (component.type === 'table' && (!hasUnique(component.columns) || component.rows.some(row => row.length !== component.columns.length))) return false;
    if (component.type === 'chart' && (!hasUnique(component.labels) || !hasUnique(component.series.map(series => series.name)) ||
        component.series.some(series => series.values.length !== component.labels.length))) return false;
    if (component.type === 'diagram') {
      const nodeIds = component.nodes.map(node => node.id);
      if (!hasUnique(nodeIds) || component.edges.some(edge => !nodeIds.includes(edge.from) || !nodeIds.includes(edge.to) || edge.from === edge.to) ||
          !hasUnique(component.edges.map(edge => `${edge.from}:${edge.to}`))) return false;
    }
    if (component.type === 'progress' && component.current > component.total) return false;
    if (component.type === 'preview' && component.format === 'json') {
      try { JSON.parse(component.content); } catch { return false; }
    }
    if (component.type === 'form') {
      const fieldIds = component.fields.map(field => field.id);
      if (!hasUnique(fieldIds)) return false;
      for (const field of component.fields) {
        if (field.type === 'number' && field.min !== undefined && field.max !== undefined && field.min > field.max) return false;
        if (field.type === 'number' && field.defaultValue !== undefined &&
            ((field.min !== undefined && field.defaultValue < field.min) || (field.max !== undefined && field.defaultValue > field.max))) return false;
        if (field.type === 'slider' && (field.min >= field.max || field.defaultValue < field.min || field.defaultValue > field.max)) return false;
        if (field.type === 'input' && (field.defaultValue?.length ?? 0) > (field.maxLength ?? MAX_FIELD_TEXT)) return false;
        if (field.type === 'select') {
          const options = field.options.map(option => option.value);
          if (!hasUnique(options) || (field.defaultValue !== undefined && !options.includes(field.defaultValue))) return false;
        }
      }
    }
    if (component.type === 'comparison' && (!hasUnique(component.columns) || component.rows.some(row => row.values.length !== component.columns.length))) return false;
  }
  return true;
}

export function parseGenerativeUIDocument(source: string): GenerativeUIParseResult {
  if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > MAX_GENERATIVE_UI_BYTES) {
    return { ok: false, reason: 'This interactive block is larger than ECHA allows.' };
  }
  let value: unknown;
  try { value = JSON.parse(source); }
  catch { return { ok: false, reason: 'This interactive block contains invalid JSON.' }; }
  if (!isRecord(value) || !Value.Check(generativeUiDocumentSchema, value)) {
    return { ok: false, reason: 'This interactive block uses an unsupported component or action. It is shown as text.' };
  }
  const document = value as GenerativeUIDocument;
  if (!semanticallyValid(document)) return { ok: false, reason: 'This interactive block has inconsistent data. It is shown as text.' };
  return { ok: true, document };
}

export function generativeUIDocumentRequiresAction(document: GenerativeUIDocument): boolean {
  return document.components.some(component => component.type === 'form' || component.type === 'button' || component.type === 'calculator');
}

type RendererProps = {
  source: string;
  onAction?: GenerativeUIActionHandler;
  onHtmlAppLaunch?: HtmlAppLaunchHandler;
  idPrefix: string;
};

export function GenerativeUIRenderer({ source, onAction, onHtmlAppLaunch, idPrefix }: RendererProps) {
  const parsed = useMemo(() => parseGenerativeUIDocument(source), [source]);
  if (!parsed.ok) return <GenerativeUIFallback source={source} reason={parsed.reason} />;
  if (generativeUIDocumentRequiresAction(parsed.document) && !onAction) {
    return <GenerativeUIFallback source={source} reason="This response needs an active conversation before its actions can be used. It is shown as text." />;
  }
  return <section className="generative-ui" aria-label="Interactive response" data-generative-ui-version="1" data-message-id={idPrefix}>
    {parsed.document.components.map(component => <div className="generative-ui-component" data-component-id={component.id} data-component-type={component.type} key={component.id}>
      <GenerativeUIComponentView component={component} onAction={onAction} onHtmlAppLaunch={onHtmlAppLaunch} />
    </div>)}
  </section>;
}

function GenerativeUIFallback({ source, reason }: { source: string; reason: string }) {
  return <section className="generative-ui-fallback" role="note">
    <p>{reason}</p>
    <pre><code>{source}</code></pre>
  </section>;
}

function GenerativeUIComponentView({ component, onAction, onHtmlAppLaunch }: {
  component: GenerativeUIComponent; onAction?: GenerativeUIActionHandler; onHtmlAppLaunch?: HtmlAppLaunchHandler;
}) {
  switch (component.type) {
    case 'text': return <p className="generative-ui-text">{component.text}</p>;
    case 'card': return <section className="generative-ui-card"><h3>{component.title}</h3>{component.body && <p>{component.body}</p>}</section>;
    case 'table': return <section className="generative-ui-section">
      {component.title && <h3>{component.title}</h3>}
      <div className="generative-ui-table-wrap" role="region" aria-label={component.title ?? 'Interactive response table'} tabIndex={0}>
        <table><thead><tr>{component.columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
          <tbody>{component.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell === null ? '—' : String(cell)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </section>;
    case 'chart': return <ChartView component={component} />;
    case 'diagram': return <DiagramView component={component} />;
    case 'progress': return <section className="generative-ui-progress">
      <div className="generative-ui-progress-head"><strong>{component.label}</strong><span>{component.current} of {component.total}</span></div>
      <progress aria-label={component.label} max={component.total} value={component.current} />
    </section>;
    case 'form': return <FormView component={component} onAction={onAction!} />;
    case 'button': return <ButtonView component={component} onAction={onAction!} />;
    case 'preview': return <section className="generative-ui-preview"><h3>{component.title}</h3>
      <p className="generative-ui-preview-kind">Safe {component.format} text preview</p><pre>{component.content}</pre>
    </section>;
    case 'gallery': return <section className="generative-ui-section"><h3>{component.title}</h3><ul className="generative-ui-gallery">
      {component.items.map((item, index) => <li key={index}><strong>{item.title}</strong>{item.description && <p>{item.description}</p>}</li>)}
    </ul></section>;
    case 'calculator': return <CalculatorView component={component} onAction={onAction} />;
    case 'comparison': return <ComparisonView component={component} />;
    case 'html-app': return <HtmlAppView component={component} onLaunch={onHtmlAppLaunch} />;
  }
}

function HtmlAppView({ component, onLaunch }: {
  component: Extract<GenerativeUIComponent, { type: 'html-app' }>;
  onLaunch?: HtmlAppLaunchHandler;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const launchRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => { launchRef.current?.abort(); };
  }, []);

  const descriptionId = useId();
  return <section className="generative-ui-html-app" aria-labelledby={`${descriptionId}-title`}>
    <h3 id={`${descriptionId}-title`}>{component.title}</h3>
    <p id={descriptionId} className="generative-ui-html-app-description">Generated code is untrusted. ECHA does not share this conversation or its files with the app. It runs in an isolated frame that can navigate away from ECHA. Do not enter secrets or personal data.</p>
    {!url && <button className="generative-ui-html-app-launch" type="button" disabled={!onLaunch || busy} onClick={() => {
      if (!onLaunch) { setStatus('The isolated app service is unavailable.'); return; }
      const controller = new AbortController();
      launchRef.current?.abort();
      launchRef.current = controller;
      setBusy(true); setStatus('');
      void onLaunch(component.html, controller.signal).then(nextUrl => {
        if (!controller.signal.aborted) setUrl(nextUrl);
      }).catch(() => {
        if (!controller.signal.aborted) setStatus('The generated app could not be opened. Try again.');
      }).finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    }}>{busy ? 'Opening isolated app…' : onLaunch ? 'Run isolated app' : 'App execution unavailable'}</button>}
    {!url && busy && <button className="generative-ui-html-app-close" type="button" onClick={() => {
      launchRef.current?.abort();
      launchRef.current = null;
      setBusy(false);
      setStatus('App launch cancelled. Any unused temporary link expires shortly.');
    }}>Cancel opening</button>}
    {url && <>
      <button className="generative-ui-html-app-close" type="button" onClick={() => { setUrl(null); setStatus('The isolated app was closed.'); }}>
        Close isolated app
      </button>
      <iframe title={component.title} aria-describedby={descriptionId} sandbox="allow-scripts"
        referrerPolicy="no-referrer" loading="lazy" height={component.height ?? 360} src={url} />
    </>}
    {status && <p className="generative-ui-status" role="status" aria-live="polite">{status}</p>}
  </section>;
}

const CHART_COLORS = ['#286342', '#4569a5', '#a45d26', '#7955a1'] as const;

function ChartView({ component }: { component: Extract<GenerativeUIComponent, { type: 'chart' }> }) {
  const values = component.series.flatMap(series => series.values);
  const min = Math.min(0, ...values), max = Math.max(0, ...values);
  const high = max === min ? 1 : max, span = high - min;
  const width = Math.max(480, component.labels.length * 38 + 80), height = 300;
  const left = 65, right = width - 15, top = 15, bottom = 205;
  const band = (right - left) / component.labels.length;
  const x = (index: number) => left + band * (index + .5);
  const y = (value: number) => bottom - (value - min) / span * (bottom - top);
  const label = (value: number) => Number(value.toPrecision(4)).toString();
  return <section className="generative-ui-chart"><h3>{component.title}</h3>
    <div className="generative-ui-chart-scroll" role="region" aria-label={`Scrollable chart: ${component.title}`} tabIndex={0}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ minWidth: width }} role="img" aria-label={`${component.chartType === 'bar' ? 'Bar' : 'Line'} chart: ${component.title}`}>
        {Array.from({ length: 6 }, (_, index) => {
          const value = min + span * index / 5, at = y(value);
          return <g key={index} aria-hidden="true"><line x1={left} x2={right} y1={at} y2={at} stroke="currentColor" strokeOpacity="0.16" />
            <text x={left - 7} y={at + 4} textAnchor="end" fontSize="11" fill="currentColor">{label(value)}</text></g>;
        })}
        <line data-chart-zero="true" x1={left} x2={right} y1={y(0)} y2={y(0)} stroke="currentColor" strokeWidth="1.5" />
        {component.series.map((series, seriesIndex) => <g key={series.name} aria-label={series.name}>
          {component.chartType === 'bar' ? series.values.map((value, index) => {
            const barWidth = band * .8 / component.series.length;
            return <rect key={index} x={x(index) - band * .4 + seriesIndex * barWidth} y={Math.min(y(0), y(value))}
                width={Math.max(.5, barWidth - 1)} height={Math.abs(y(0) - y(value))} fill={CHART_COLORS[seriesIndex]}><title>{`${series.name}: ${component.labels[index]} = ${value}`}</title></rect>;
          }) : <><polyline points={series.values.map((value, index) => `${x(index)},${y(value)}`).join(' ')} fill="none" stroke={CHART_COLORS[seriesIndex]} strokeWidth="2.5" />
              {series.values.map((value, index) => <circle key={index} cx={x(index)} cy={y(value)} r="3" fill={CHART_COLORS[seriesIndex]}><title>{`${series.name}: ${component.labels[index]} = ${value}`}</title></circle>)}</>}
        </g>)}
        {component.labels.map((name, index) => {
          const shown = name.length > 13 ? name.slice(0, 12) + '…' : name;
          return <text key={name} transform={`translate(${x(index)},${bottom + 13}) rotate(-45)`} textAnchor="end" fontSize="11" fill="currentColor"><title>{name}</title>{shown}</text>;
        })}
      </svg>
    </div>
    <table className="sr-only"><caption>{component.title}</caption><thead><tr><th scope="col">Series</th>{component.labels.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{component.series.map(series => <tr key={series.name}><th scope="row">{series.name}</th>{series.values.map((value, index) => <td key={component.labels[index]}>{value}</td>)}</tr>)}</tbody>
    </table>
    <ul className="generative-ui-chart-legend">{component.series.map((series, index) => <li key={series.name}><span data-series={index} aria-hidden="true" />{series.name}</li>)}</ul>
  </section>;
}

type FormField = Extract<GenerativeUIComponent, { type: 'form' }>['fields'][number];
type FormValue = string | boolean;

function initialFieldValue(field: FormField): FormValue {
  if (field.type === 'checkbox') return Boolean(field.defaultChecked);
  if (field.type === 'number') return field.defaultValue === undefined ? '' : String(field.defaultValue);
  if (field.type === 'slider') return String(field.defaultValue);
  if (field.type === 'select') return field.defaultValue ?? (field.required ? '' : field.options[0]?.value ?? '');
  return field.defaultValue ?? '';
}

function FormView({ component, onAction }: { component: Extract<GenerativeUIComponent, { type: 'form' }>; onAction: GenerativeUIActionHandler }) {
  const reactId = useId();
  const [values, setValues] = useState<Record<string, FormValue>>(() => Object.fromEntries(component.fields.map(field => [field.id, initialFieldValue(field)])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState('');
  const fieldId = (id: string) => `${reactId.replace(/[^A-Za-z0-9_-]/g, '')}-${id}`;
  const errorId = (id: string) => `${fieldId(id)}-error`;
  const update = (id: string, value: FormValue) => {
    setValues(current => ({ ...current, [id]: value }));
    setErrors(current => { if (!(id in current)) return current; const next = { ...current }; delete next[id]; return next; });
    setStatus('');
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    const output: Array<[string, string]> = [];
    for (const field of component.fields) {
      const value = values[field.id];
      if (field.type === 'checkbox') {
        if (field.required && value !== true) nextErrors[field.id] = 'Select this option to continue.';
        output.push([field.label, value ? 'Yes' : 'No']);
        continue;
      }
      if (field.type === 'slider') {
        const number = Number(value);
        output.push([field.label, String(number)]);
        continue;
      }
      const text = typeof value === 'string' ? value.trim() : '';
      if (field.required && !text) nextErrors[field.id] = 'This field is required.';
      if (field.type === 'input') {
        if (text.length > (field.maxLength ?? MAX_FIELD_TEXT)) nextErrors[field.id] = 'This value is too long.';
        output.push([field.label, text]);
      } else if (field.type === 'number') {
        if (text) {
          const number = Number(text);
          if (!Number.isFinite(number) || Math.abs(number) > MAX_NUMBER || (field.min !== undefined && number < field.min) || (field.max !== undefined && number > field.max)) {
            nextErrors[field.id] = 'Enter a finite number within the allowed range.';
          } else if (field.step !== undefined && Math.abs((number - (field.min ?? 0)) / field.step - Math.round((number - (field.min ?? 0)) / field.step)) > 1e-8) {
            nextErrors[field.id] = `Use increments of ${field.step}.`;
          } else output.push([field.label, String(number)]);
        } else output.push([field.label, '']);
      } else {
        if (text && !field.options.some(option => option.value === text)) nextErrors[field.id] = 'Choose one of the listed options.';
        output.push([field.label, field.options.find(option => option.value === text)?.label ?? '']);
      }
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors); setStatus('Check the highlighted fields and try again.');
      document.getElementById(`${reactId.replace(/[^A-Za-z0-9_-]/g, '')}-${Object.keys(nextErrors)[0]}`)?.focus();
      return;
    }
    const payload = [component.title, '', ...output.map(([label, value]) => `${label}: ${value}`)].join('\n');
    if (payload.length > 16_000) {
      setStatus('The completed form is too large to place in the message composer. Shorten the entries and try again.');
      return;
    }
    const accepted = onAction({ actionId: component.submitActionId, componentId: component.id, payload });
    setStatus(accepted === false ? 'This conversation cannot accept the prepared message. Open an editable conversation and try again.'
      : 'Prepared in the message composer. Review it before sending.');
  };
  const renderField = (field: FormField) => {
    const id = fieldId(field.id);
    const required = 'required' in field && field.required;
    const describedBy = errors[field.id] ? errorId(field.id) : undefined;
    if (field.type === 'checkbox') return <div className="generative-ui-field generative-ui-checkbox" key={field.id}>
      <div><input id={id} type="checkbox" checked={Boolean(values[field.id])} aria-required={field.required || undefined} aria-invalid={Boolean(errors[field.id]) || undefined}
        aria-describedby={describedBy} onChange={event => update(field.id, event.target.checked)} />
        <label htmlFor={id}>{field.label}{field.required ? ' (required)' : ''}</label></div>
      {errors[field.id] && <p id={describedBy} className="generative-ui-error">{errors[field.id]}</p>}
    </div>;
    return <div className="generative-ui-field" key={field.id}>
      <label htmlFor={id}>{field.label}{required ? ' (required)' : ''}</label>
      {field.type === 'input' && <input id={id} type="text" value={typeof values[field.id] === 'string' ? values[field.id] as string : ''}
        maxLength={field.maxLength ?? MAX_FIELD_TEXT} aria-required={field.required || undefined} aria-invalid={Boolean(errors[field.id]) || undefined}
        aria-describedby={describedBy} onChange={event => update(field.id, event.target.value)} />}
      {field.type === 'number' && <input id={id} type="number" value={typeof values[field.id] === 'string' ? values[field.id] as string : ''}
        min={field.min} max={field.max} step={field.step ?? 'any'} aria-required={field.required || undefined} aria-invalid={Boolean(errors[field.id]) || undefined}
        aria-describedby={describedBy} onChange={event => update(field.id, event.target.value)} />}
      {field.type === 'select' && <select id={id} value={typeof values[field.id] === 'string' ? values[field.id] as string : ''}
        aria-required={field.required || undefined} aria-invalid={Boolean(errors[field.id]) || undefined} aria-describedby={describedBy}
        onChange={event => update(field.id, event.target.value)}>
        {!field.required && <option value="">Choose an option</option>}{field.options.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}
      </select>}
      {field.type === 'slider' && <div className="generative-ui-slider"><input id={id} type="range" min={field.min} max={field.max} step={field.step}
        value={typeof values[field.id] === 'string' ? values[field.id] as string : String(field.defaultValue)} aria-describedby={`${id}-value`}
        onChange={event => update(field.id, event.target.value)} /><output id={`${id}-value`}>{String(values[field.id])}</output></div>}
      {errors[field.id] && <p id={describedBy} className="generative-ui-error">{errors[field.id]}</p>}
    </div>;
  };
  return <form className="generative-ui-form" noValidate aria-label={component.title} onSubmit={submit}>
    <h3>{component.title}</h3>
    {component.fields.map(renderField)}
    <button type="submit" className="generative-ui-primary-button">{component.submitLabel ?? 'Review in message'}</button>
    {status && <p className={Object.keys(errors).length ? 'generative-ui-error' : 'generative-ui-status'} role="status" aria-live="polite">{status}</p>}
  </form>;
}

function ButtonView({ component, onAction }: { component: Extract<GenerativeUIComponent, { type: 'button' }>; onAction: GenerativeUIActionHandler }) {
  const [status, setStatus] = useState('');
  return <div className="generative-ui-button-wrap"><button type="button" className="generative-ui-secondary-button" onClick={() => {
    const accepted = onAction({ actionId: component.actionId, componentId: component.id, payload: component.payload });
    setStatus(accepted === false ? 'This conversation cannot accept the prepared message. Open an editable conversation and try again.'
      : 'Prepared in the message composer. Review it before sending.');
  }}>{component.label}</button>{status && <span className="generative-ui-status" role="status">{status}</span>}</div>;
}

function CalculatorView({ component, onAction }: { component: Extract<GenerativeUIComponent, { type: 'calculator' }>; onAction?: GenerativeUIActionHandler }) {
  const id = useId();
  const [left, setLeft] = useState(String(component.left));
  const [right, setRight] = useState(String(component.right));
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState('');
  const calculate = () => {
    if (!left.trim() || !right.trim()) {
      setError('Enter both values before calculating.'); setResult(null); return;
    }
    const a = Number(left), b = Number(right);
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > MAX_NUMBER || Math.abs(b) > MAX_NUMBER) {
      setError('Enter finite values from -1,000,000,000 to 1,000,000,000.'); setResult(null); return;
    }
    if (component.operation === 'divide' && b === 0) { setError('Division by zero is undefined.'); setResult(null); return; }
    const computed = component.operation === 'add' ? a + b : component.operation === 'subtract' ? a - b : component.operation === 'multiply' ? a * b : a / b;
    if (!Number.isFinite(computed)) { setError('The result is outside the supported range.'); setResult(null); return; }
    const formatted = String(Number(computed.toPrecision(10)));
    setError(''); setResult(formatted);
    onAction?.({ actionId: component.actionId, componentId: component.id, left: a, right: b, operation: component.operation, result: computed });
  };
  return <section className="generative-ui-calculator" aria-label={component.title}>
    <h3>{component.title}</h3>
    <div className="generative-ui-calculator-fields">
      <div className="generative-ui-field"><label htmlFor={`${id}-left`}>First value</label><input id={`${id}-left`} type="number" value={left} min={-MAX_NUMBER} max={MAX_NUMBER} step="any"
        onChange={event => { setLeft(event.target.value); setResult(null); setError(''); }} /></div>
      <div className="generative-ui-calculator-operation" aria-label={`Operation: ${component.operation}`}>{({ add: '+', subtract: '−', multiply: '×', divide: '÷' })[component.operation]}</div>
      <div className="generative-ui-field"><label htmlFor={`${id}-right`}>Second value</label><input id={`${id}-right`} type="number" value={right} min={-MAX_NUMBER} max={MAX_NUMBER} step="any"
        onChange={event => { setRight(event.target.value); setResult(null); setError(''); }} /></div>
    </div>
    <button type="button" className="generative-ui-primary-button" onClick={calculate}>Calculate</button>
    {error && <p className="generative-ui-error" role="alert">{error}</p>}
    <p className="generative-ui-calculator-result" role="status" aria-live="polite">{result === null ? 'Result will appear here.' : `Result: ${result}`}</p>
  </section>;
}

function ComparisonView({ component }: { component: Extract<GenerativeUIComponent, { type: 'comparison' }> }) {
  return <section className="generative-ui-section"><h3>{component.title}</h3><div className="generative-ui-table-wrap" role="region" aria-label={`${component.title} comparison`} tabIndex={0}>
    <table><thead><tr><th scope="col">Feature</th>{component.columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
      <tbody>{component.rows.map((row, index) => <tr key={`${row.label}-${index}`}><th scope="row">{row.label}</th>{row.values.map((value, valueIndex) => <td key={valueIndex}>{value}</td>)}</tr>)}</tbody>
    </table>
  </div></section>;
}
