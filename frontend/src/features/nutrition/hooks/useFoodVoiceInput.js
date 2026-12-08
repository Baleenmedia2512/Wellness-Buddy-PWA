/**
 * Web Speech API wrapper for multi-food voice insert.
 * Stays listening until the user explicitly cancels (second mic tap).
 * Uses the selected language (en-IN or ta-IN) from the EN / த control.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { parseVoiceFoodItems } from '../domain/parseVoiceFoodNames';

function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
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
 *   lang?: string,
 * }} [options]
 */
export default function useFoodVoiceInput(options = {}) {
  const { onResult, onNames, onInterim, onUnsupported, lang = 'en-IN' } = options;
  const [listening, setListening] = useState(false);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('');
  const recognitionRef = useRef(null);
  const onResultRef = useRef(onResult);
  const onNamesRef = useRef(onNames);
  const onInterimRef = useRef(onInterim);
  const onUnsupportedRef = useRef(onUnsupported);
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

  const supported = Boolean(getSpeechRecognitionCtor());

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
    setListening(false);
  }, [stopEngine]);

  /** Second mic tap: abort listening and discard pending speech. */
  const cancel = useCallback(() => {
    cancelledRef.current = true;
    wantListeningRef.current = false;
    transcriptRef.current = '';
    emittedFinalsRef.current = new Set();
    stopEngine();
    setListening(false);
    setError(null);
    setStatus('Cancelled');
  }, [stopEngine]);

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
    recognition.continuous = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      if (cancelledRef.current || !wantListeningRef.current) return;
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
        setListening(false);
        setError(code);
        setStatus('Microphone permission denied');
        return;
      }
      if (code === 'language-not-supported') {
        wantListeningRef.current = false;
        setListening(false);
        setError(code);
        setStatus('This language is not supported in your browser');
        return;
      }
      if (code === 'network') {
        setError(code);
        setStatus('Voice recognition network error');
        return;
      }
      setError(code);
      setStatus('Voice recognition failed');
    };

    recognition.onresult = (event) => {
      if (cancelledRef.current || !wantListeningRef.current) return;

      let interim = '';
      const newFinals = [];
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const piece = String(event.results[i]?.[0]?.transcript || '').trim();
        if (!piece) continue;
        if (event.results[i].isFinal) {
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

      if (newFinals.length === 0 && interim.trim()) {
        setStatus(`Hearing “${interim.trim()}”… keep speaking`);
        try {
          const live = `${transcriptRef.current} ${interim}`.trim();
          onInterimRef.current?.(live);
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
      setError(err?.message || 'voice_start_failed');
      setListening(false);
      setStatus('Voice not available');
      onUnsupportedRef.current?.();
    }
  }, [stopEngine, clearRestartTimer, emitTranscript]);

  useEffect(() => () => {
    wantListeningRef.current = false;
    cancelledRef.current = true;
    stopEngine();
  }, [stopEngine]);

  const start = useCallback(() => {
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
        ? 'கேட்கிறது… ரத்து செய்ய மைக்-ஐ மீண்டும் தட்டவும்'
        : 'Listening… tap mic again to cancel',
    );
    setListening(true);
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
