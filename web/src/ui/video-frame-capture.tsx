import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from './button';
import type { createProjectImageAssetsClient } from '../project-image-assets';
import { SaveProjectImage } from './project-image-library';
import { canAddVideoFrame, isTimestampWithinVideo, isVideoFramePreview, isVideoFrameSource, parseVideoFrameSeconds,
  videoFrameDuration, videoPositionTimestamp } from './video-frame-validation';

export type VideoFrameCaptureProps = {
  scopeId: string | null;
  configured: boolean;
  disabled?: boolean;
  /** Optional project library destination. Saving requires a separate explicit action. */
  projectId?: string | null;
  assetClient?: ReturnType<typeof createProjectImageAssetsClient> | null;
  extract: ((file: File, seconds: number, signal: AbortSignal) => Promise<Blob>) | null;
  onCapture: (file: File) => void;
};

export function VideoFrameCapture(props: VideoFrameCaptureProps) {
  return <FrameControls key={JSON.stringify([props.scopeId, props.configured])} {...props} />;
}

function FrameControls({ scopeId, configured, disabled = false, projectId, assetClient, extract, onCapture }: VideoFrameCaptureProps) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [seconds, setSeconds] = useState('0');
  const [consent, setConsent] = useState(false);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [videoError, setVideoError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const timestampInput = useRef<HTMLInputElement>(null);
  const extractButton = useRef<HTMLButtonElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const focusTarget = useRef<'file' | 'timestamp' | 'preview' | null>(null);
  const [focusSequence, setFocusSequence] = useState(0);
  function requestFocus(target: 'file' | 'timestamp' | 'preview') {
    focusTarget.current = target; setFocusSequence(value => value + 1);
  }
  useLayoutEffect(() => {
    const target = focusTarget.current; focusTarget.current = null;
    if (target === 'file') fileInput.current?.focus();
    else if (target === 'timestamp') timestampInput.current?.focus();
    else if (target === 'preview') previewHeading.current?.focus();
  }, [focusSequence]);
  const hasSelection = useRef(false);
  const selection = useRef(0);
  const operation = useRef<AbortController | null>(null);
  const image = useRef<{ blob: Blob; url: string } | null>(null);
  const timestamp = parseVideoFrameSeconds(seconds);
  const validTimestamp = duration !== null && isTimestampWithinVideo(timestamp, duration);
  const available = Boolean(scopeId && configured && extract && !disabled);
  function discard() {
    if (image.current) URL.revokeObjectURL(image.current.url);
    image.current = null; setPreview(null);
  }
  function abort() { operation.current?.abort(); operation.current = null; setBusy(false); }
  useEffect(() => () => {
    selection.current++; operation.current?.abort(); operation.current = null;
    if (image.current) URL.revokeObjectURL(image.current.url);
    image.current = null;
  }, []);
  useEffect(() => {
    if (disabled) { hasSelection.current = false; selection.current++; abort(); discard(); setConsent(false); setFile(null); setChecking(false);
      if (fileInput.current) fileInput.current.value = ''; }
  }, [disabled]);
  useEffect(() => {
    if (!file) { setVideoUrl(null); setDuration(null); setVideoError(false); return; }
    const url = URL.createObjectURL(file);
    setVideoUrl(url); setDuration(null); setVideoError(false);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    const release = () => {
      if (video.current) { video.current.pause(); video.current.removeAttribute('src'); video.current.load(); }
      hasSelection.current = false; selection.current++; abort(); discard(); setConsent(false); setFile(null); setChecking(false);
      if (fileInput.current) fileInput.current.value = '';
      setStatus('Video preview closed when the page was hidden. Select the video again to continue.');
    };
    const hidden = () => { if (document.visibilityState !== 'visible' && (hasSelection.current || operation.current)) release(); };
    const pagehide = () => { if (hasSelection.current || operation.current) release(); };
    document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', pagehide);
    return () => { document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', pagehide); };
  }, []);
  function seek(value: string) {
    setSeconds(value); setConsent(false); discard(); setStatus('');
    const target = parseVideoFrameSeconds(value);
    if (video.current && target !== null && isTimestampWithinVideo(target, duration)) {
      try { video.current.currentTime = target; } catch { /* Metadata may not be ready yet. */ }
    }
  }
  async function selectFile(next: File | undefined) {
    const current = ++selection.current;
    hasSelection.current = Boolean(next);
    abort(); discard(); setFile(null); setDuration(null); setVideoUrl(null); setVideoError(false);
    setConsent(false); setError(''); setStatus(''); setChecking(Boolean(next));
    if (!next) return;
    try {
      if (!await isVideoFrameSource(next)) throw new Error('INVALID_VIDEO');
      if (current === selection.current) setFile(next.type ? next : new File([next], next.name, { type: 'video/mp4', lastModified: next.lastModified }));
    } catch {
      if (current === selection.current) { hasSelection.current = false; setError('Choose a valid MP4 file up to 32 MiB.');
        if (fileInput.current) fileInput.current.value = ''; }
    } finally { if (current === selection.current) setChecking(false); }
  }
  function clearVideo() {
    hasSelection.current = false; selection.current++; abort(); discard(); setFile(null); setDuration(null);
    setConsent(false); setChecking(false); setError(''); setStatus('Video and frame cleared.');
    if (fileInput.current) fileInput.current.value = '';
    requestFocus('file');
  }
  async function render() {
    if (!available || !file || timestamp === null || !validTimestamp || duration === null || !consent || !extract || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setConsent(false); setError(''); setStatus('Extracting a frame locally…'); discard();
    try {
      const blob = await extract(file, timestamp, controller.signal);
      if (controller.signal.aborted || operation.current !== controller) return;
      if (!await isVideoFramePreview(blob)) throw new Error('INVALID_FRAME');
      if (controller.signal.aborted || operation.current !== controller) return;
      const url = URL.createObjectURL(blob); image.current = { blob, url }; setPreview(url);
      setStatus('Frame ready. Review it before adding to the draft.');
      if (document.activeElement === document.body || document.activeElement === extractButton.current) requestFocus('preview');
    } catch {
      if (!controller.signal.aborted && operation.current === controller) {
        setStatus(''); setError('The frame could not be extracted. Check the video, timestamp and local service.');
      }
    } finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }
  function add() {
    if (!available || !image.current) return;
    if (!canAddVideoFrame(image.current.blob)) {
      setError('This frame exceeds the 2 MB chat attachment limit. Choose another timestamp or video.');
      return;
    }
    const file = new File([image.current.blob], 'video-frame.png', { type: 'image/png' });
    discard(); onCapture(file); setStatus('Frame added to the draft. Review it before sending.'); requestFocus('timestamp');
  }
  return <section className="video-frame-capture" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>Extract a video frame</h3>
    <p>Choose an MP4 and inspect it in this browser. With your consent, ECHA sends the video to its local service to extract one PNG frame.</p>
    {(!configured || !extract) && <p role="status">Local video frame extraction is unavailable.</p>}
    <fieldset disabled={!available || busy}>
      <legend>Frame settings</legend>
      <label htmlFor={`${id}-file`}>MP4 video (up to 32 MiB)</label>
      <input ref={fileInput} id={`${id}-file`} type="file" accept="video/mp4,.mp4" onChange={event => void selectFile(event.target.files?.[0])} />
      {checking && <p role="status">Checking video…</p>}
      {file && <><p>Selected video: {file.name}</p><Button variant="outline" onClick={clearVideo}>Clear video</Button></>}
      {videoUrl && <div className="video-frame-local-preview">
        <video ref={video} src={videoUrl} controls muted playsInline preload="metadata" aria-label="Local video preview"
          onLoadedMetadata={event => { setDuration(videoFrameDuration(event.currentTarget.duration)); setVideoError(false); }}
          onError={() => { setVideoError(true); setDuration(null); setConsent(false); }} />
        {videoError ? <p role="alert">This browser could not preview the video. Choose a supported MP4.</p>
          : duration === null ? <p role="status">Waiting for finite video duration…</p>
          : <p>Preview duration: {duration.toFixed(3)} seconds. Playback stays in this browser.</p>}
        <Button variant="outline" disabled={duration === null || videoError} onClick={() => {
          const value = videoPositionTimestamp(video.current?.currentTime ?? NaN, duration);
          if (value !== null) { video.current?.pause(); seek(value); }
        }}>Use preview position</Button>
      </div>}
      <label htmlFor={`${id}-seconds`}>Timestamp in seconds</label>
      <input ref={timestampInput} id={`${id}-seconds`} type="number" min="0" max="3600" step="0.001" value={seconds}
        aria-invalid={!validTimestamp} onChange={event => seek(event.target.value)} />
      {timestamp === null && <p role="alert">Enter 0 to 3,600 seconds with up to three decimal places.</p>}
      {timestamp !== null && duration !== null && !validTimestamp && <p role="alert">Choose a timestamp before the end of the video.</p>}
      <label><input type="checkbox" checked={consent} disabled={!file || duration === null || !validTimestamp || videoError} onChange={event => setConsent(event.target.checked)} />
        I consent to send this video to the local extraction service.</label>
    </fieldset>
    <div className="video-frame-actions">
      <Button ref={extractButton} disabled={!available || !file || checking || !validTimestamp || duration === null || videoError || !consent || busy} onClick={() => void render()}>Extract frame</Button>
      {busy && <Button variant="outline" onClick={() => { abort(); setStatus('Stopped waiting for extraction.'); requestFocus('timestamp'); }}>Cancel extraction</Button>}
    </div>
    {status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}
    {preview && <div className="video-frame-preview" role="region" aria-label="Review extracted frame">
      <h4 ref={previewHeading} tabIndex={-1}>Review extracted frame</h4>
      <img src={preview} alt="Extracted video frame" onError={() => { discard(); setError('The frame could not be displayed.'); }} />
      <Button disabled={!available} onClick={add}>Add frame to draft</Button>
      <Button variant="outline" onClick={() => { discard(); setStatus('Frame discarded.'); requestFocus('timestamp'); }}>Discard frame</Button>
      {projectId && assetClient && image.current && <SaveProjectImage key={preview} projectId={projectId} image={image.current.blob} client={assetClient} />}
    </div>}
  </section>;
}
