import { performance } from 'node:perf_hooks';
import { cpuUsage, memoryUsage } from 'node:process';

/** Process-wide measurements since the local diagnostic session started. */
export type ProcessResourceSample = {
  elapsedMs: number; cpuUserMs: number; cpuSystemMs: number;
  rssBytes: number; heapUsedBytes: number; externalBytes: number; eventLoopUtilization: number;
};

export type ResourceReader = {
  now: () => number;
  cpu: typeof cpuUsage;
  memory: typeof memoryUsage;
  loop: typeof performance.eventLoopUtilization;
};

export class ProcessResourceSampler {
  private baseline?: { time: number; cpu: ReturnType<typeof cpuUsage>; loop: ReturnType<typeof performance.eventLoopUtilization> };
  constructor(private readonly reader: ResourceReader = { now: () => performance.now(), cpu: cpuUsage,
    memory: memoryUsage, loop: (first?, second?) => performance.eventLoopUtilization(first, second) }) {}

  reset(enabled: boolean): void {
    this.baseline = enabled ? { time: this.reader.now(), cpu: this.reader.cpu(), loop: this.reader.loop() } : undefined;
  }

  sample(): ProcessResourceSample | undefined {
    if (!this.baseline) return undefined;
    const elapsed = this.reader.now() - this.baseline.time;
    const cpu = this.reader.cpu(this.baseline.cpu), memory = this.reader.memory();
    const loop = this.reader.loop(this.baseline.loop).utilization;
    // Refuse invalid readings rather than exporting misleading values.
    const values = [elapsed, cpu.user, cpu.system, memory.rss, memory.heapUsed, memory.external, loop];
    if (values.some(value => !Number.isFinite(value) || value < 0) || loop > 1) return undefined;
    return { elapsedMs: Math.round(elapsed), cpuUserMs: Math.round(cpu.user / 1000), cpuSystemMs: Math.round(cpu.system / 1000),
      rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, externalBytes: memory.external, eventLoopUtilization: loop };
  }
}
