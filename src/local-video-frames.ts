import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { inspectLocalImage, transformLocalImage } from './local-image-transform.js';
import { terminateOwnedChild } from './owned-child-cleanup.js';

export type LocalVideoFrameRequest = { bytes: Uint8Array; seconds: number };
export type LocalVideoFrame = { bytes: Uint8Array; mediaType: 'image/png'; width: number; height: number; seconds: number };
const MAX_VIDEO = 32 * 1024 * 1024, MAX_FRAME = 8 * 1024 * 1024;
let active = 0;

/** Accept uploaded MP4 bytes only. The executable is an operator-configured absolute path. */
export function createLocalVideoFrameExtractor(executable: string | undefined, launch: typeof spawn = spawn) {
  if (!executable) return { configured: false as const };
  if (!isAbsolute(executable) || executable.length > 4096 || executable.includes('\0') ||
      (process.platform === 'win32' && !/\.exe$/iu.test(executable))) throw new Error('VIDEO_EXTRACTOR_CONFIG_INVALID');
  return { configured: true as const, async extract(input: LocalVideoFrameRequest, signal: AbortSignal): Promise<LocalVideoFrame> {
    signal.throwIfAborted();
    if (!input || !(input.bytes instanceof Uint8Array) || input.bytes.byteLength < 16 || input.bytes.byteLength > MAX_VIDEO ||
        !Number.isFinite(input.seconds) || input.seconds < 0 || input.seconds > 3600) throw new Error('VIDEO_FRAME_INPUT_INVALID');
    const seconds = input.seconds;
    const bytes = Buffer.from(input.bytes);
    // Require an ISO base-media file type box at the start. The forced MOV demuxer
    // performs actual parsing; this check prevents playlist and arbitrary format inputs.
    const boxSize = bytes.readUInt32BE(0);
    if (bytes.toString('ascii', 4, 8) !== 'ftyp' || boxSize < 16 || boxSize > Math.min(bytes.length, 4096) ||
        !/^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)$/u.test(bytes.toString('ascii', 8, 12)))
      throw new Error('VIDEO_FRAME_INPUT_INVALID');
    if (active >= 2) throw new Error('VIDEO_EXTRACTOR_BUSY');
    active++;
    const operation = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
    let directory: string | undefined, inputPath: string | undefined;
    try {
      let resolved: string;
      try {
        resolved = await realpath(executable);
        if (!(await stat(resolved)).isFile()) throw new Error();
      } catch { throw new Error('VIDEO_EXTRACTOR_UNAVAILABLE'); }
      operation.throwIfAborted();
      directory = await mkdtemp(join(tmpdir(), 'echa-video-frame-'));
      const path = join(directory, 'input.mp4');
      inputPath = path;
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
      operation.throwIfAborted();
      // No user-provided paths, commands, filters or protocol names enter argv.
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-max_alloc', '67108864',
        '-protocol_whitelist', 'file,pipe', '-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0',
        '-threads', '1', '-ss', String(seconds), '-i', path, '-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1',
        '-frames:v', '1', '-vf', "scale=w='min(768,iw)':h='min(768,ih)':force_original_aspect_ratio=decrease",
        '-threads', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'];
      const output = await new Promise<Buffer>((resolve, reject) => {
        let child: ReturnType<typeof spawn>;
        try {
          const env: NodeJS.ProcessEnv = {};
          for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']) if (process.env[key]) env[key] = process.env[key];
          child = launch(resolved, args, { shell: false, windowsHide: true, cwd: directory, env, stdio: ['ignore', 'pipe', 'ignore'] });
        } catch { reject(new Error('VIDEO_EXTRACTOR_UNAVAILABLE')); return; }
        const chunks: Buffer[] = [];
        let size = 0, failure: Error | undefined, settled = false;
        let stopping = false;
        const finish = (error?: Error, result?: Buffer) => {
          if (settled) return;
          settled = true;
          operation.removeEventListener('abort', abort);
          if (error) reject(error); else resolve(result ?? Buffer.alloc(0));
        };
        const stop = () => {
          if (stopping || settled) return;
          stopping = true;
          // Keep the extraction slot and temporary input until the owned child
          // closes, or the bounded cleanup deadline detaches its streams.
          void terminateOwnedChild(child, 1000).then(() => {
            finish(operation.aborted ? (operation.reason instanceof Error ? operation.reason : new Error('VIDEO_FRAME_CANCELLED')) :
              failure ?? new Error('VIDEO_FRAME_EXTRACTION_FAILED'));
          });
        };
        const abort = () => { stop(); };
        operation.addEventListener('abort', abort, { once: true });
        if (operation.aborted) abort();
        child.stdout?.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_FRAME) { failure = new Error('VIDEO_FRAME_OUTPUT_LIMIT'); stop(); }
          else chunks.push(chunk);
        });
        child.once('error', () => { failure = new Error('VIDEO_EXTRACTOR_UNAVAILABLE'); stop(); });
        child.once('close', code => {
          if (stopping) return;
          if (operation.aborted) finish(operation.reason instanceof Error ? operation.reason : new Error('VIDEO_FRAME_CANCELLED'));
          else if (failure) finish(failure);
          else if (code !== 0) finish(new Error('VIDEO_FRAME_EXTRACTION_FAILED'));
          else finish(undefined, Buffer.concat(chunks));
        });
      });
      operation.throwIfAborted();
      let info: ReturnType<typeof inspectLocalImage>;
      try { info = inspectLocalImage(output); } catch { throw new Error('VIDEO_FRAME_EXTRACTION_FAILED'); }
      if (info.format !== 'png' || info.width > 768 || info.height > 768) throw new Error('VIDEO_FRAME_EXTRACTION_FAILED');
      // Decode and re-encode to verify the frame and discard any embedded metadata.
      let frame: Awaited<ReturnType<typeof transformLocalImage>>;
      try { frame = await transformLocalImage(output, { format: 'png' }, operation); }
      catch { operation.throwIfAborted(); throw new Error('VIDEO_FRAME_EXTRACTION_FAILED'); }
      return { bytes: frame.bytes, mediaType: 'image/png', width: info.width, height: info.height, seconds };
    } finally {
      try {
        // Delete only the exact file and directory created by mkdtemp above.
        // Windows may briefly retain a handle after a terminated process exits.
        if (inputPath) {
          for (let attempt = 0; attempt < 4; attempt++) {
            try { await unlink(inputPath); break; }
            catch (error) {
              if (!['EBUSY', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) break;
              await delay(50 * (attempt + 1));
            }
          }
        }
        if (directory) await rmdir(directory).catch(() => {});
      } finally { active--; }
    }
  } };
}
