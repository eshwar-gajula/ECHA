import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadLocalAgentQualityReports } from '../src/local-agent-quality-config.js';

test('quality configuration accepts only bounded explicit absolute report files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-quality-config-'));
  try {
    const report = join(dir, 'report.json'), invalid = join(dir, 'invalid.json'), large = join(dir, 'large.json');
    await writeFile(report, JSON.stringify({ evidence: 'operator-report' }));
    await writeFile(invalid, '{');
    await writeFile(large, ' '.repeat(2_000_001));
    assert.deepEqual(await loadLocalAgentQualityReports(undefined), []);
    assert.deepEqual(await loadLocalAgentQualityReports(JSON.stringify([report])), [{ evidence: 'operator-report' }]);
    for (const config of ['{', '{}', '["relative.json"]', JSON.stringify(['\\\\server\\share\\report.json']), JSON.stringify([report, report]),
      JSON.stringify([invalid]), JSON.stringify([large]), JSON.stringify([join(dir, 'missing')]),
      JSON.stringify(Array.from({ length: 9 }, (_, i) => join(dir, String(i))))]) {
      await assert.rejects(loadLocalAgentQualityReports(config), /INVALID_QUALITY_REPORT_CONFIG/u);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
