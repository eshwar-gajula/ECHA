import { parseEvaluationArgs, runLocalEvaluation } from '../src/agent-evaluation-cli.js';

try {
  const options = parseEvaluationArgs(process.argv.slice(2));
  const report = await runLocalEvaluation(options);
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (report.results.some(result => !result.correct)) process.exitCode = 1;
} catch {
  console.error('Evaluation failed. Supply --model <ollama-model> and optional --endpoint http://127.0.0.1:<port> --cases <comma-separated-ids> --timeout-ms <1000-120000>.');
  process.exitCode = 2;
}
