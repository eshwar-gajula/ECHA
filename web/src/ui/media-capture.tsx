import { useEffect, useRef, useState } from 'react';
import { Button } from './button';
import type { createProjectImageAssetsClient } from '../project-image-assets';
import { SaveProjectImage } from './project-image-library';
import { captureDimensions, createCaptureReview, createCaptureSession, MAX_CAPTURE_BYTES, watchCapturePageVisibility, type CaptureKind } from './media-capture-session';

export type MediaCaptureProps = {
  /** Change whenever the project or conversation changes. */
  scopeId: string | null;
  disabled?: boolean;
  projectId?: string | null;
  assetClient?: ReturnType<typeof createProjectImageAssetsClient> | null;
  /** Stages one file in the caller's draft. The caller controls any later upload. */
  onCapture: (file: File, kind: CaptureKind) => void;
};

export function MediaCapture(props: MediaCaptureProps) {
  return <CaptureControls key={JSON.stringify(props.scopeId)} {...props} />;
}

function CaptureControls({ scopeId, disabled = false, projectId, assetClient, onCapture }: MediaCaptureProps) {
  const video = useRef<HTMLVideoElement>(null);
  const [kind, setKind] = useState<CaptureKind | null>(null);
  const [state, setState] = useState<'idle' | 'requesting' | 'preview' | 'capturing' | 'review'>('idle');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const streamRef = useRef<MediaStream | null>(null);
  const captureActive = useRef(false);
  const generation = useRef(0);
  const [review] = useState(() => createCaptureReview());
  const [reviewUrl, setReviewUrl] = useState<string | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const cameraButton = useRef<HTMLButtonElement>(null);
  const screenButton = useRef<HTMLButtonElement>(null);
  const session = useRef<ReturnType<typeof createCaptureSession<MediaStream>> | null>(null);
  if (!session.current) session.current = createCaptureSession<MediaStream>({
    async acquire(kind) {
      const devices = navigator.mediaDevices;
      if (!devices || (kind === 'camera' ? !devices.getUserMedia : !devices.getDisplayMedia)) throw new Error('CAPTURE_UNAVAILABLE');
      // Never request audio, including from screen sharing.
      const acquired = kind === 'camera' ? await devices.getUserMedia({ video: true, audio: false })
        : await devices.getDisplayMedia({ video: true, audio: false });
      if (acquired.getVideoTracks().length !== 1 || acquired.getAudioTracks().length) {
        acquired.getTracks().forEach(track => track.stop());
        throw new Error('CAPTURE_UNAVAILABLE');
      }
      return acquired;
    },
    async frame() {
      const element = video.current;
      const dimensions = element && captureDimensions(element.videoWidth, element.videoHeight);
      if (!element || !dimensions || element.readyState < 2) throw new Error('CAPTURE_NOT_READY');
      const canvas = document.createElement('canvas');
      canvas.width = dimensions.width; canvas.height = dimensions.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('CAPTURE_UNAVAILABLE');
      try {
        context.drawImage(element, 0, 0, dimensions.width, dimensions.height);
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value =>
          value && value.type === 'image/png' && value.size <= MAX_CAPTURE_BYTES ? resolve(value) : reject(new Error('CAPTURE_TOO_LARGE')), 'image/png'));
        return blob;
      } finally { canvas.width = 0; canvas.height = 0; }
    }
  }, () => {
    generation.current++; streamRef.current = null; captureActive.current = false;
    if (video.current) video.current.srcObject = null;
    setState('idle'); setKind(null); setMessage('Capture ended. No image was added.');
  });
  function stop() {
    generation.current++; captureActive.current = false;
    session.current?.stop(); streamRef.current = null;
    if (video.current) video.current.srcObject = null;
  }
  function releaseReview() {
    review.discard();
    setReviewUrl(null);
  }
  useEffect(() => () => {
    stop();
    review.discard();
  }, []);
  useEffect(() => watchCapturePageVisibility(document, window, () => {
    if (!captureActive.current && !review.get()) return;
    stop(); releaseReview(); setState('idle'); setKind(null); setError('');
    setMessage('Capture stopped and any review image discarded when the page was hidden. No image was added.');
  }), []);
  useEffect(() => {
    if (disabled || !scopeId) { stop(); releaseReview(); setState('idle'); setKind(null); }
  }, [disabled, scopeId]);
  useEffect(() => { if (reviewUrl) reviewHeading.current?.focus(); }, [reviewUrl]);
  useEffect(() => {
    if (state !== 'preview' || !video.current || !streamRef.current) return;
    const element = video.current;
    element.srcObject = streamRef.current;
    void element.play().catch(() => {
      if (video.current !== element) return;
      stop(); setState('idle'); setKind(null); setError('The live preview could not be started.');
    });
  }, [state]);
  async function start(next: CaptureKind) {
    if (!scopeId || disabled || state !== 'idle') return;
    const current = ++generation.current;
    captureActive.current = true;
    setError(''); setMessage(''); setKind(next); setState('requesting');
    try {
      const stream = await session.current!.start(next);
      if (current !== generation.current || !stream) return;
      streamRef.current = stream; setState('preview');
      setMessage('Preview active. Capture one image or cancel to stop sharing.');
    } catch (problem) {
      if (current !== generation.current) return;
      stop(); setState('idle'); setKind(null);
      const denied = problem instanceof Error && ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(problem.name);
      setError(denied ? 'Capture permission was denied. Check your browser permissions.' : 'Capture is unavailable. Check browser support and connected devices.');
    }
  }
  function cancel() {
    const previousKind = kind;
    stop(); releaseReview(); setState('idle'); setKind(null); setError(''); setMessage('Capture stopped. No image was added.');
    if (previousKind) requestAnimationFrame(() => (previousKind === 'camera' ? cameraButton : screenButton).current?.focus());
  }
  async function capture() {
    if (state !== 'preview' || !kind || disabled || !scopeId) return;
    const current = generation.current, capturedKind = kind;
    setState('capturing');
    try {
      const blob = await session.current!.capture();
      if (current !== generation.current || !blob) return;
      const url = review.stage(blob, capturedKind);
      stop();
      setReviewUrl(url); setState('review');
      setMessage('Capture stopped. Review the image before adding it to the draft.');
    } catch {
      if (current !== generation.current) return;
      stop(); setState('idle'); setKind(null); setError('The image could not be captured within the size limit. Try again.');
    }
  }
  function addReview() {
    const current = review.get();
    if (!current || disabled || !scopeId) return;
    const file = new File([current.blob], `${current.kind}-capture.png`, { type: 'image/png' });
    releaseReview(); setState('idle'); setKind(null);
    onCapture(file, current.kind);
    setMessage('Image added to the draft. Review it before sending.');
    requestAnimationFrame(() => (current.kind === 'camera' ? cameraButton : screenButton).current?.focus());
  }
  const reviewed = review.get();
  return <section className="media-capture" aria-label="Capture an image for the draft">
    <p>Choose a camera or screen to preview. Review one captured image before adding it to the draft. Your browser asks for permission and no audio is requested.</p>
    <div className="media-capture-actions">
      {state === 'idle' ? <>
        <Button ref={cameraButton} variant="outline" disabled={disabled || !scopeId} onClick={() => void start('camera')}>Open camera preview</Button>
        <Button ref={screenButton} variant="outline" disabled={disabled || !scopeId} onClick={() => void start('screen')}>Choose screen to preview</Button>
      </> : state !== 'review' && <>
        <Button disabled={state !== 'preview'} onClick={() => void capture()}>Capture image</Button>
        <Button variant="outline" onClick={cancel}>Cancel capture</Button>
      </>}
    </div>
    {(state === 'preview' || state === 'capturing') && <video ref={video} muted playsInline autoPlay aria-label={`${kind === 'camera' ? 'Camera' : 'Screen'} live preview`} />}
    {state === 'review' && reviewUrl && <div className="media-capture-review" role="region" aria-label="Review captured image">
      <h4 ref={reviewHeading} tabIndex={-1}>Review captured image</h4>
      <img src={reviewUrl} alt={`${kind === 'camera' ? 'Camera' : 'Screen'} image captured for review`} onError={() => {
        releaseReview(); setState('idle'); setKind(null); setError('The captured image could not be displayed. Try capturing it again.');
      }} />
      <div className="media-capture-actions"><Button onClick={addReview} disabled={disabled || !scopeId}>Add image to draft</Button>
        <Button variant="outline" onClick={cancel}>Discard image</Button></div>
      {!disabled && scopeId && projectId && assetClient && reviewed && <SaveProjectImage key={reviewUrl} projectId={projectId} image={reviewed.blob} client={assetClient} />}
    </div>}
    {state === 'requesting' && <p role="status">Waiting for browser permission…</p>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
  </section>;
}
