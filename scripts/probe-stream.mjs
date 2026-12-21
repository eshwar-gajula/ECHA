import { ModelRegistry, providersFromEnvironment } from '../dist/models.js';

const registry = new ModelRegistry(providersFromEnvironment(process.env));
const start = performance.now();
const response = await registry.streamChat('local-only', [{ role: 'user', content: 'Reply with exactly STREAM.' }], 'qwen2.5:1.5b');
const data = await response.text();
const frames = data.split('\n\n').filter(frame => frame.startsWith('data:'));
const text = frames.flatMap(frame => {
  const value = frame.slice(5).trim();
  if (value === '[DONE]') return [];
  try { return [JSON.parse(value)?.choices?.[0]?.delta?.content ?? '']; } catch { return []; }
}).join('');
if (!text.includes('STREAM')) throw new Error('Live local stream did not contain expected text');
console.log(JSON.stringify({ model: 'qwen2.5:1.5b', frames: frames.length, elapsedMs: Math.round(performance.now() - start), validatedStream: true }));
