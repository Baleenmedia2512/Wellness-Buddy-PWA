/**
 * Web Speech API wrapper for multi-food voice insert.
 * Stays listening until the user explicitly cancels (second mic tap).
 * Uses the selected language (en-IN or ta-IN) from the EN / த control.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { parseVoiceFoodItems } from '../domain/parseVoiceFoodNames';

function isLikelyIos() {
  try {
    if (Capacitor.getPlatform?.() === 'ios') return true;
  } catch {
    // ignore
  }
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/i.test(navigator.userAgent || '')
    || (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1);
}

function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function stopStream(stream) {
  try {
    stream?.getTracks?.().forEach((t) => t.stop());
  } catch {
    // ignore
  }
}

/**
 * Check that a transcript only uses characters renderable for the active voice
 * language (Tamil + Latin for ta-IN; Latin for en-IN). Chrome's Web Speech API
 * occasionally returns Malayalam/Telugu/Kannada/Hindi script for ta-IN, which
 * renders as tofu boxes (□□□) on devices without those fonts and never matches.
 * @param {string} text
 * @param {string} lang
 * @returns {boolean}
 */
export function isAllowedVoiceScript(text, lang = 'en-IN') {
  const s = String(text || '').trim();
  if (!s) return false;
  const isTamil = String(lang || '').toLowerCase().startsWith('ta');
  // Strip spaces, digits, and common punctuation; check remaining letters/marks.
  const letters = s.replace(/[\s0-9.,!?;:'"()\-/+&%₹]/g, '');
  if (!letters) return true;
  if (isTamil) {
    return /^[\u0B80-\u0BFFa-zA-Z]+$/.test(letters);
  }
  return /^[a-zA-Z]+$/.test(letters);
}

/**
 * Pick the first SpeechRecognition alternative that uses the expected script.
 * @param {SpeechRecognitionResult} result
 * @param {string} lang
 * @returns {string}
 */
function pickBestAlternative(result, lang) {
  if (!result) return '';
  const count = Number(result.length) || 0;
  for (let j = 0; j < count; j += 1) {
    const candidate = String(result[j]?.transcript || '').trim();
    if (candidate && isAllowedVoiceScript(candidate, lang)) {
      return candidate;
    }
  }
  return '';
}

/**
 * Ask for mic access before SpeechRecognition (needed on Android/iOS WebViews).
 * When the permission is already granted we skip the probe entirely, so the
 * first phrase is not lost to a permission round-trip.
 * @returns {Promise<{ ok: boolean, error?: string, stream?: MediaStream|null }>}
 */
async function ensureMicrophoneAccess() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    // Older browsers may still expose SpeechRecognition without getUserMedia.
    return { ok: true, stream: null };
  }
  try {
    const perm = await navigator.permissions?.query?.({ name: 'microphone' });
    if (perm?.state === 'granted') return { ok: true, stream: null };
  } catch {
    // Permissions API may not support "microphone" here — fall through to probe.
  }
  try {
    // Keep this stream alive until SpeechRecognition has started (see onstart).
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    return { ok: true, stream };
  } catch (err) {
    const name = String(err?.name || err?.message || 'mic_denied');
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return { ok: false, error: 'not-allowed', stream: null };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return { ok: false, error: 'audio-capture', stream: null };
    }
    return { ok: false, error: name, stream: null };
  }
}

/**
 * @param {{
 *   onResult?: (payload: {
 *     items: Array<{ name: string, quantity: number|null, measureHint: string|null }>,
 *     names: string[],
 *     transcript: string,
 *   }) => void | Promise<void>,
 *   onNames?: (names: string[], transcript: string) => void | Promise<void>,
 *   onInterim?: (transcript: string) => void,
 *   onUnsupported?: () => void,
 *   onError?: (code: string, message: string) => void,
 *   lang?: string,
 * }} [options]
 */
export default function useFoodVoiceInput(options = {}) {
  const { onResult, onNames, onInterim, onUnsupported, onError, lang = 'en-IN' } = options;
  const [listening, setListening] = useState(false);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('');
  const recognitionRef = useRef(null);
  const onResultRef = useRef(onResult);
  const onNamesRef = useRef(onNames);
  const onInterimRef = useRef(onInterim);
  const onUnsupportedRef = useRef(onUnsupported);
  const onErrorRef = useRef(onError);
  const langRef = useRef(lang);
  langRef.current = lang || 'en-IN';
  /** True while the user wants the mic open (until cancel). */
  const wantListeningRef = useRef(false);
  /** When true, ignore results / treat end as user cancel. */
  const cancelledRef = useRef(false);
  /** Accumulated final transcript for this listening session. */
  const transcriptRef = useRef('');
  /** Dedupe identical final segments in one session. */
  const emittedFinalsRef = useRef(new Set());
  /** Avoid overlapping restart storms. */
  const restartTimerRef = useRef(null);
  /** Permission probe stream — released once recognition is live. */
  const probeStreamRef = useRef(null);

  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);

  useEffect(() => {
    onNamesRef.current = onNames;
  }, [onNames]);

  useEffect(() => {
    onInterimRef.current = onInterim;
  }, [onInterim]);

  useEffect(() => {
    onUnsupportedRef.current = onUnsupported;
  }, [onUnsupported]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  const supported = Boolean(getSpeechRecognitionCtor());

  const releaseProbeStream = useCallback(() => {
    if (probeStreamRef.current) {
      stopStream(probeStreamRef.current);
      probeStreamRef.current = null;
    }
  }, []);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const stopEngine = useCallback(() => {
    clearRestartTimer();
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (!rec) return;
    try {
      rec.onstart = null;
      rec.onerror = null;
      rec.onend = null;
      rec.onresult = null;
      rec.abort?.();
    } catch {
      try {
        rec.stop?.();
      } catch {
        // ignore
      }
    }
  }, [clearRestartTimer]);

  const stop = useCallback(() => {
    wantListeningRef.current = false;
    stopEngine();
    releaseProbeStream();
    setListening(false);
  }, [stopEngine, releaseProbeStream]);

  /** Second mic tap: abort listening and discard pending speech. */
  const cancel = useCallback(() => {
    cancelledRef.current = true;
    wantListeningRef.current = false;
    transcriptRef.current = '';
    emittedFinalsRef.current = new Set();
    stopEngine();
    releaseProbeStream();
    setListening(false);
    setError(null);
    setStatus('Cancelled');
  }, [stopEngine, releaseProbeStream]);

  /**
   * Process one final speech segment (keeps mic open for the next food).
   * @param {string} segment
   * @param {string} fullTranscript
   */
  const emitTranscript = useCallback((segment, fullTranscript) => {
    const cleaned = String(segment || '').trim();
    const full = String(fullTranscript || cleaned).trim();
    if (!cleaned || cancelledRef.current) return;
    const items = parseVoiceFoodItems(cleaned);
    const names = items.map((item) => item.name);
    if (names.length === 0) {
      setStatus(cleaned ? 'No food names found — keep speaking' : 'No speech detected');
      Promise.resolve(
        onResultRef.current?.({
          items: [],
          names: [],
          transcript: cleaned,
          fullTranscript: full,
          append: true,
        }),
      ).catch(() => {});
      return;
    }
    setStatus(`Selected ${names.join(', ')} — keep speaking or tap mic to cancel`);
    Promise.resolve(
      onResultRef.current?.({
        items,
        names,
        transcript: cleaned,
        fullTranscript: full,
        append: true,
      })
        ?? onNamesRef.current?.(names, cleaned),
    ).catch(() => {
      setStatus('Could not match foods');
    });
  }, []);

  const beginRecognition = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor || cancelledRef.current || !wantListeningRef.current) return;

    stopEngine();

    const recognition = new Ctor();
    recognitionRef.current = recognition;
    recognition.lang = langRef.current || 'en-IN';
    recognition.interimResults = true;
    // iOS Safari/WKWebView often fails or stops with continuous=true.
    // Use short sessions + onend restart so multi-food speaking still works.
    recognition.continuous = !isLikelyIos();
    recognition.maxAlternatives = 5;

    recognition.onstart = () => {
      if (cancelledRef.current || !wantListeningRef.current) return;
      // Recognition owns the mic now — the permission probe is no longer needed.
      releaseProbeStream();
      setListening(true);
      const isTamil = String(langRef.current || '').toLowerCase().startsWith('ta');
      setStatus(
        isTamil
          ? 'கேட்கிறது… ரத்து செய்ய மைக்-ஐ மீண்டும் தட்டவும்'
          : 'Listening… tap mic again to cancel',
      );
    };

    recognition.onerror = (event) => {
      const code = event?.error || 'voice_error';
      if (cancelledRef.current || code === 'aborted') {
        setError(null);
        return;
      }
      if (code === 'no-speech' || code === 'audio-capture') {
        return;
      }
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        wantListeningRef.current = false;
        releaseProbeStream();
        setListening(false);
        setError(code);
        setStatus('Microphone permission denied');
        onErrorRef.current?.(code, 'Allow microphone access to use voice food entry');
        return;
      }
      if (code === 'language-not-supported') {
        wantListeningRef.current = false;
        releaseProbeStream();
        setListening(false);
        setError(code);
        setStatus('This language is not supported in your browser');
        onErrorRef.current?.(code, 'This language is not supported for voice on this device');
        return;
      }
      if (code === 'network') {
        setError(code);
        setStatus('Voice recognition network error');
        onErrorRef.current?.(code, 'Voice needs internet — check your connection');
        return;
      }
      setError(code);
      setStatus('Voice recognition failed');
      onErrorRef.current?.(code, 'Voice recognition failed — try typing instead');
    };

    recognition.onresult = (event) => {
      if (cancelledRef.current || !wantListeningRef.current) return;

      const activeLang = langRef.current || 'en-IN';
      let interim = '';
      const newFinals = [];
      let rejectedForeignScript = false;
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const rawFirst = String(res?.[0]?.transcript || '').trim();
        if (!rawFirst) continue;
        const piece = pickBestAlternative(res, activeLang);
        if (!piece) {
          if (res.isFinal) rejectedForeignScript = true;
          continue;
        }
        if (res.isFinal) {
          transcriptRef.current = `${transcriptRef.current} ${piece}`.trim();
          newFinals.push(piece);
        } else {
          interim += (interim ? ' ' : '') + piece;
        }
      }

      // Each final phrase is handled once (skip duplicate interim→final repeats).
      for (const piece of newFinals) {
        const dedupeKey = piece.toLowerCase().replace(/\s+/g, ' ').trim();
        if (!dedupeKey || emittedFinalsRef.current.has(dedupeKey)) continue;
        emittedFinalsRef.current.add(dedupeKey);
        emitTranscript(piece, transcriptRef.current);
      }

      if (newFinals.length === 0 && rejectedForeignScript) {
        const isTamil = String(activeLang).toLowerCase().startsWith('ta');
        setStatus(
          isTamil
            ? 'தெளிவாக கேட்கவில்லை — மீண்டும் சொல்லுங்கள்'
            : 'Could not hear clearly — please say it again',
        );
        return;
      }

      if (newFinals.length === 0 && interim.trim()) {
        setStatus(`Hearing “${interim.trim()}”… keep speaking`);
        try {
          // Current phrase only — the search box must not accumulate earlier foods.
          onInterimRef.current?.(interim.trim());
        } catch {
          // ignore interim UI errors
        }
      }
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      if (!wantListeningRef.current || cancelledRef.current) {
        setListening(false);
        return;
      }
      clearRestartTimer();
      restartTimerRef.current = setTimeout(() => {
        restartTimerRef.current = null;
        if (!wantListeningRef.current || cancelledRef.current) {
          setListening(false);
          return;
        }
        beginRecognition();
      }, 250);
    };

    try {
      recognition.start();
    } catch (err) {
      if (String(err?.message || err).includes('InvalidStateError')) return;
      wantListeningRef.current = false;
      releaseProbeStream();
      setError(err?.message || 'voice_start_failed');
      setListening(false);
      setStatus('Voice not available');
      onUnsupportedRef.current?.();
    }
  }, [stopEngine, clearRestartTimer, emitTranscript, releaseProbeStream]);

  useEffect(() => () => {
    wantListeningRef.current = false;
    cancelledRef.current = true;
    stopEngine();
    releaseProbeStream();
  }, [stopEngine, releaseProbeStream]);

  const start = useCallback(async () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('voice_unsupported');
      setStatus('Voice not available in this browser');
      onUnsupportedRef.current?.();
      return;
    }

    cancelledRef.current = false;
    wantListeningRef.current = true;
    transcriptRef.current = '';
    emittedFinalsRef.current = new Set();
    setError(null);
    const isTamil = String(langRef.current || '').toLowerCase().startsWith('ta');
    setStatus(
      isTamil
        ? 'மைக் அனுமதி கேட்கிறது…'
        : 'Asking for microphone…',
    );
    setListening(true);

    const mic = await ensureMicrophoneAccess();
    if (cancelledRef.current || !wantListeningRef.current) {
      stopStream(mic.stream);
      return;
    }
    if (!mic.ok) {
      wantListeningRef.current = false;
      setListening(false);
      setError(mic.error || 'not-allowed');
      const msg = mic.error === 'audio-capture'
        ? 'No microphone found on this device'
        : 'Allow microphone access to use voice food entry';
      setStatus(msg);
      onErrorRef.current?.(mic.error || 'not-allowed', msg);
      return;
    }

    probeStreamRef.current = mic.stream || null;
    setStatus(
      isTamil
        ? 'கேட்கிறது… ரத்து செய்ய மைக்-ஐ மீண்டும் தட்டவும்'
        : 'Listening… tap mic again to cancel',
    );
    beginRecognition();
  }, [beginRecognition]);

  const toggle = useCallback(() => {
    if (listening || wantListeningRef.current) cancel();
    else start();
  }, [listening, start, cancel]);

  return {
    supported,
    listening,
    error,
    status,
    setStatus,
    start,
    stop,
    cancel,
    toggle,
  };
}
