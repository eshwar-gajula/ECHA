import { compareAgentEvaluations, type EvaluationReport } from '../src/agent-evaluation.js';
import { readEvaluationReportFile } from '../src/evaluation-report-file.js';

try {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args.some(arg => !arg || arg.startsWith('--'))) throw new Error('USAGE');
  const [baseline, candidate] = await Promise.all(args.map(readEvaluationReportFile));
  const results = compareAgentEvaluations(baseline as EvaluationReport, candidate as EvaluationReport);
  const passed = results.every(result => result.regressions.length === 0);
  process.stdout.write(JSON.stringify({ schemaVersion: 1, passed, results }, null, 2) + '\n');
  if (!passed) process.exitCode = 1;
} catch (error) {
  process.stderr.write(error instanceof Error && error.message === 'USAGE'
    ? 'Usage: pnpm exec tsx scripts/compare-agent-evaluations.ts <baseline.json> <candidate.json>\n'
    : 'Could not compare compatible agent evaluation reports.\n');
  process.exitCode = 2;
}
