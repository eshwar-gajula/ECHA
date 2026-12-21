import { createHash } from 'node:crypto';
import { arch, cpus, platform, release, totalmem } from 'node:os';

export type QualityRunIdentity = { version: 1; model: string; modelWeightsSha256: string | null;
  environment: { platform: string; arch: string; osRelease: string; node: string; cpuModelSha256: string | null;
    logicalCpus: number; memoryGiB: number }; generation: { temperature: 0; seed: 42; maxTokens: 256 } };

/** Keep only an Ollama weight digest, never the Modelfile or host paths. */
export function qualityRunIdentity(model: string, metadata: unknown): QualityRunIdentity {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/u.test(model) || /(?:^|[:/-])cloud(?:$|[:/-])/iu.test(model)) {
    throw new Error('INVALID_QUALITY_MODEL_IDENTITY');
  }
  const modelfile = metadata && typeof metadata === 'object' && 'modelfile' in metadata ? metadata.modelfile : null;
  const digest = typeof modelfile === 'string' ? /^FROM\s+[^\r\n]*?sha256[:-]([a-f0-9]{64})(?:\s|$)/imu.exec(modelfile)?.[1] : undefined;
  const processors = cpus();
  const cpu = processors[0]?.model;
  return { version: 1, model, modelWeightsSha256: digest ?? null, environment: { platform: platform(), arch: arch(),
    osRelease: release(), node: process.version, cpuModelSha256: cpu ? createHash('sha256').update(cpu).digest('hex') : null,
    logicalCpus: processors.length, memoryGiB: Math.round(totalmem() / 1024 ** 3) },
    generation: { temperature: 0, seed: 42, maxTokens: 256 } };
}

export function isQualityRunIdentity(value: unknown): value is QualityRunIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Partial<QualityRunIdentity>, e = r.environment, g = r.generation;
  const hash = (v: unknown) => v === null || (typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v));
  const label = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9._+-]{1,128}$/u.test(v);
  return r.version === 1 && typeof r.model === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/u.test(r.model) &&
    !/(?:^|[:/-])cloud(?:$|[:/-])/iu.test(r.model) && hash(r.modelWeightsSha256) && !!e && !!g &&
    label(e.platform) && label(e.arch) && label(e.osRelease) && label(e.node) && hash(e.cpuModelSha256) &&
    Number.isSafeInteger(e.logicalCpus) && e.logicalCpus >= 0 && Number.isSafeInteger(e.memoryGiB) && e.memoryGiB >= 0 &&
    g.temperature === 0 && g.seed === 42 && g.maxTokens === 256;
}
