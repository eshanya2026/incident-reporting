import { useEffect, useRef, useState } from 'react';

/** The speech service accepts up to 30 seconds; stop just before that. */
export const MAX_RECORDING_SECONDS = 28;

/** Needs a browser that can record, and HTTPS (or localhost): browsers hide the microphone otherwise. */
export const canRecordVoice = (): boolean =>
  typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

const micErrorMessage = (err: any): string => {
  if (err?.name === 'NotAllowedError') return 'Microphone access is blocked. Allow it in your browser settings for this site, then try again.';
  if (err?.name === 'NotFoundError') return 'No microphone was found on this device.';
  return 'The microphone could not be started. Another app may be using it.';
};

/** Records one short clip from the microphone. The microphone is released as soon as it stops. */
export function useVoiceRecorder(onRecorded: (clip: Blob) => void, onError: (message: string) => void) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording'>('idle');
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const aliveRef = useRef(true);
  // Latest callback, since a recording outlives the render that started it
  const onRecordedRef = useRef(onRecorded);
  onRecordedRef.current = onRecorded;

  const stop = () => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  };

  // Panel closed mid-recording: release the microphone and drop the clip
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      stop();
    };
  }, []);

  useEffect(() => {
    if (state !== 'recording') return;
    const startedAt = Date.now();
    setSeconds(0);
    const t = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setSeconds(elapsed);
      if (elapsed >= MAX_RECORDING_SECONDS) stop();
    }, 250);
    return () => clearInterval(t);
  }, [state]);

  const start = async () => {
    if (state !== 'idle') return;
    setState('starting');
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true } });
      const release = () => stream?.getTracks().forEach((track) => track.stop());
      if (!aliveRef.current) return release();

      const type = ['audio/webm;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        release();
        recorderRef.current = null;
        if (!aliveRef.current) return;
        setState('idle');
        onRecordedRef.current(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
      };
      recorder.start();
      recorderRef.current = recorder;
      setState('recording');
    } catch (err) {
      stream?.getTracks().forEach((track) => track.stop());
      if (!aliveRef.current) return;
      setState('idle');
      onError(micErrorMessage(err));
    }
  };

  return { state, seconds, start, stop };
}
