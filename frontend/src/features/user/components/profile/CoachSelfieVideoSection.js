// Record or pick a 30-second selfie with the coach. Saved apart from the profile photo.
import React, { useEffect, useRef, useState } from 'react';
import { Video, Upload, Play, Trash2, Square } from 'lucide-react';
import TouchFeedbackButton from '../../../../shared/components/TouchFeedbackButton';
import {
  prepareCoachSelfieFile,
  removeCoachSelfieVideo,
  uploadCoachSelfieVideo,
} from '../../services/coachSelfieVideo';

const ACCEPT = 'video/*,.mp4,.mov,.qt,.3gp,.webm,.m4v,.mkv,.avi';
const RECORD_LIMIT_MS = 30_000;

function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const types = [
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  return types.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

const CoachSelfieVideoSection = ({
  userId,
  email,
  videoUrl,
  disabled = false,
  onVideoUrlChange,
  onPlay,
}) => {
  const libraryRef = useRef(null);
  const liveRef = useRef(null);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const stopTimerRef = useRef(null);
  const [pendingFile, setPendingFile] = useState(null);
  const [pendingPreview, setPendingPreview] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [recording, setRecording] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(30);

  useEffect(() => () => {
    clearInterval(stopTimerRef.current);
    streamRef.current?.getTracks?.().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    const el = liveRef.current;
    const stream = streamRef.current;
    if (!recording || !el || !stream) return undefined;
    el.srcObject = stream;
    const play = el.play();
    if (play && typeof play.catch === 'function') play.catch(() => {});
    return undefined;
  }, [recording]);

  const clearPending = () => {
    if (pendingPreview) URL.revokeObjectURL(pendingPreview);
    setPendingFile(null);
    setPendingPreview('');
  };

  const acceptRecorded = async (file) => {
    setBusy(true);
    setProgress('Preparing video…');
    try {
      const prepared = await prepareCoachSelfieFile(file);
      if (pendingPreview) URL.revokeObjectURL(pendingPreview);
      setPendingFile(prepared);
      setPendingPreview(URL.createObjectURL(prepared));
    } catch (err) {
      setError(err?.message || 'Could not use this video.');
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  const stopRecording = () => {
    clearInterval(stopTimerRef.current);
    stopTimerRef.current = null;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    setRecording(false);
  };

  const startRecording = async () => {
    if (busy || recording) return;
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('This browser cannot record video. Choose a file that is 30 seconds or less.');
      return;
    }
    const mimeType = pickRecorderMime();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user' },
        audio: true,
      });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data?.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (liveRef.current) liveRef.current.srcObject = null;
        const type = recorder.mimeType || mimeType || 'video/webm';
        const blob = new Blob(chunksRef.current, { type });
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        acceptRecorded(new File([blob], `coach-selfie.${ext}`, { type }));
      };
      recorderRef.current = recorder;
      recorder.start(250);
      setRecording(true);
      setSecondsLeft(30);
      const started = Date.now();
      stopTimerRef.current = setInterval(() => {
        const left = Math.max(0, Math.ceil((RECORD_LIMIT_MS - (Date.now() - started)) / 1000));
        setSecondsLeft(left);
        if (Date.now() - started >= RECORD_LIMIT_MS) stopRecording();
      }, 200);
    } catch (err) {
      streamRef.current?.getTracks?.().forEach((track) => track.stop());
      setError(err?.message || 'Could not open the camera. Choose a video instead.');
    }
  };

  const onPicked = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || busy) return;
    setError('');
    setBusy(true);
    setProgress('Preparing video…');
    try {
      const prepared = await prepareCoachSelfieFile(file);
      if (pendingPreview) URL.revokeObjectURL(pendingPreview);
      setPendingFile(prepared);
      setPendingPreview(URL.createObjectURL(prepared));
    } catch (err) {
      setError(err?.message || 'Could not use this video.');
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  const onSave = async () => {
    if (!pendingFile || busy) return;
    setError('');
    setBusy(true);
    try {
      const url = await uploadCoachSelfieVideo(pendingFile, {
        userId,
        email,
        prepared: true,
        onProgress: (done, total) => setProgress(`Uploading ${done} of ${total}…`),
      });
      onVideoUrlChange?.(url);
      clearPending();
    } catch (err) {
      setError(err?.message || 'Could not save the selfie video.');
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  const onRemove = async () => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await removeCoachSelfieVideo({ userId, email });
      onVideoUrlChange?.(null);
    } catch (err) {
      setError(err?.message || 'Could not remove the selfie video.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-gray-700">Selfie with coach</h2>
          {/* <p className="text-xs text-gray-500 mt-0.5">Up to 30 seconds. Any format/size — we compress to 22 MB. Swipe the profile photo left to play it.</p> */}
        </div>
        <Video className="w-5 h-5 text-green-600 shrink-0" aria-hidden="true" />
      </div>
      <div className="p-4 space-y-3">
        {recording ? (
          <div className="relative">
            <video
              ref={liveRef}
              muted
              playsInline
              className="w-full max-h-64 rounded-xl bg-black"
            />
            <p className="absolute top-2 right-2 rounded-full bg-black/70 text-white text-xs font-semibold px-2 py-1">
              {secondsLeft}s
            </p>
          </div>
        ) : null}
        {pendingPreview && !recording ? (
          <video
            src={pendingPreview}
            controls
            playsInline
            className="w-full max-h-64 rounded-xl bg-black"
          />
        ) : null}

        <div className="flex gap-2">
          {recording ? (
            <TouchFeedbackButton
              type="button"
              onClick={stopRecording}
              className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5"
              ariaLabel="Stop selfie recording"
            >
              <Square className="w-4 h-4" />
              Stop
            </TouchFeedbackButton>
          ) : (
            <TouchFeedbackButton
              type="button"
              disabled={disabled || busy}
              onClick={startRecording}
              className="flex-1 py-2.5 rounded-xl bg-green-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              ariaLabel="Record selfie with coach"
            >
              <Video className="w-4 h-4" />
              Record
            </TouchFeedbackButton>
          )}
          <TouchFeedbackButton
            type="button"
            disabled={disabled || busy}
            onClick={() => libraryRef.current?.click()}
            className="flex-1 py-2.5 rounded-xl border border-gray-300 text-gray-700 text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
            ariaLabel="Choose selfie video"
          >
            <Upload className="w-4 h-4" />
            Choose
          </TouchFeedbackButton>
        </div>

        {pendingFile ? (
          <div className="flex gap-2">
            <TouchFeedbackButton
              type="button"
              disabled={busy}
              onClick={onSave}
              className="flex-1 py-2.5 rounded-xl bg-green-600 text-white text-sm font-semibold disabled:opacity-60"
              ariaLabel="Save selfie video"
            >
              {busy ? (progress || 'Saving…') : 'Save video'}
            </TouchFeedbackButton>
            <TouchFeedbackButton
              type="button"
              disabled={busy}
              onClick={clearPending}
              className="px-4 py-2.5 rounded-xl border border-gray-300 text-gray-700 text-sm font-semibold disabled:opacity-60"
              ariaLabel="Cancel selfie video"
            >
              Cancel
            </TouchFeedbackButton>
          </div>
        ) : null}

        {videoUrl && !pendingFile ? (
          <div className="flex gap-2">
            <TouchFeedbackButton
              type="button"
              disabled={disabled || busy}
              onClick={onPlay}
              className="flex-1 py-2.5 rounded-xl bg-gray-900 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              ariaLabel="Play selfie with coach"
            >
              <Play className="w-4 h-4" />
              Play
            </TouchFeedbackButton>
            <TouchFeedbackButton
              type="button"
              disabled={disabled || busy}
              onClick={onRemove}
              className="px-4 py-2.5 rounded-xl border border-red-200 text-red-600 text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              ariaLabel="Remove selfie video"
            >
              <Trash2 className="w-4 h-4" />
              Remove
            </TouchFeedbackButton>
          </div>
        ) : null}

        {progress && !pendingFile ? (
          <p className="text-xs text-gray-500">{progress}</p>
        ) : null}
        {error ? (
          <p className="text-xs text-red-600" role="alert">{error}</p>
        ) : null}

        <input
          ref={libraryRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={onPicked}
        />
      </div>
    </div>
  );
};

export default CoachSelfieVideoSection;
