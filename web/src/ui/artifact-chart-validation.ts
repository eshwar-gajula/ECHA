export type ArtifactChartInput = {
  type: 'bar' | 'line'; title: string; labels: string[]; series: Array<{ name: string; values: number[] }>;
};
export type ArtifactChartDraft = {
  type: 'bar' | 'line'; title: string; labels: string[]; series: Array<{ name: string; values: string[] }>;
};

export function initialArtifactChartDraft(): ArtifactChartDraft {
  return { type: 'bar', title: '', labels: ['', ''], series: [{ name: '', values: ['', ''] }] };
}

/** Match the renderer's bounds before submitting user-entered data. */
export function validateArtifactChart(draft: ArtifactChartDraft): { input: ArtifactChartInput | null; error: string | null } {
  const text = (value: string) => value.trim().length > 0 && [...value].length <= 80 &&
    !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffe\uffff\uD800-\uDFFF]/u.test(value);
  if (!['bar', 'line'].includes(draft.type) || !text(draft.title)) return { input: null, error: 'Enter a chart title of up to 80 characters.' };
  if (draft.labels.length < 1 || draft.labels.length > 24 || draft.labels.some(label => !text(label)))
    return { input: null, error: 'Enter a label of up to 80 characters for each category, with at most 24 categories.' };
  if (draft.series.length < 1 || draft.series.length > 4 || draft.series.some(series => !text(series.name)))
    return { input: null, error: 'Enter a name of up to 80 characters for each series, with at most four series.' };
  const series = draft.series.map(item => ({ name: item.name.trim(), values: item.values.map(value => {
    const trimmed = value.trim();
    return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/iu.test(trimmed) ? Number(trimmed) : NaN;
  }) }));
  if (series.some(item => item.values.length !== draft.labels.length || item.values.some(value => !Number.isFinite(value) || Math.abs(value) > 1e9)))
    return { input: null, error: 'Enter a finite number between −1,000,000,000 and 1,000,000,000 for each category in every series.' };
  return { input: { type: draft.type, title: draft.title.trim(), labels: draft.labels.map(label => label.trim()), series }, error: null };
}
