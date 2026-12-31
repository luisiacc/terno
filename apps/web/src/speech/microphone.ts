import type { SpeechStartError } from "@terno/client/dictation";
import captureUrl from "./capture.worklet.ts?worker&url";

/** Plan 587: the microphone as 16 kHz mono samples. Nothing is kept: a frame goes to the recognizer and is gone. */
export const SAMPLE_RATE = 16_000;

export interface Microphone {
  /** no more samples after the ones said so far; resolves once the last has been handed over (false: it never came) */
  finish(): Promise<boolean>;
  close(): void;
}

export interface MicrophoneEvents {
  samples(frame: Float32Array): void;
  /** it was unplugged, or the system took it away */
  lost(): void;
}

const DRAIN_MS = 500;

/** why it couldn't be opened, in the session's words */
export function microphoneError(e: unknown): SpeechStartError {
  const name = (e as { name?: unknown } | null)?.name;
  return name === "NotAllowedError" || name === "SecurityError" ? "denied" : "audio";
}

/** `device`: that one or none; the system's own without it. `signal`: not wanted any more; whatever is open closes at once, and it rejects. */
export async function openMicrophone(events: MicrophoneEvents, signal: AbortSignal, device?: string): Promise<Microphone> {
  // the voice as it is: echo cancelling would duck whatever else the computer plays
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(device !== undefined && { deviceId: { exact: device } }), channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  let context: AudioContext | undefined;
  let closed = false;
  let drained = () => {};
  const close = () => {
    if (closed) return;
    closed = true;
    for (const track of stream.getTracks()) {
      track.onended = null;
      track.stop();
    }
    drained();
    void context?.close().catch(() => {});
  };
  const aborted = new Promise<never>((_, reject) => {
    const abort = () => {
      close();
      reject(signal.reason);
    };
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
  aborted.catch(() => {});
  try {
    if (signal.aborted) await aborted;
    context = new AudioContext({ sampleRate: SAMPLE_RATE });
    await Promise.race([aborted, context.audioWorklet.addModule(captureUrl)]);
    const capture = new AudioWorkletNode(context, "terno-capture", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
    capture.port.onmessage = (e: MessageEvent<Float32Array | null>) => {
      if (closed) return;
      if (e.data) events.samples(e.data);
      else close();
    };
    context.createMediaStreamSource(stream).connect(capture);
    for (const track of stream.getAudioTracks()) track.onended = () => !closed && events.lost();
    await Promise.race([aborted, context.resume()]);
    return {
      finish: () =>
        new Promise((resolve) => {
          if (closed) return resolve(true);
          const timer = setTimeout(() => {
            resolve(false);
            close();
          }, DRAIN_MS);
          drained = () => {
            clearTimeout(timer);
            resolve(true);
          };
          capture.port.postMessage("end");
        }),
      close,
    };
  } catch (e) {
    close();
    throw e;
  }
}

/** The loudness of a frame, 0 to 1, as an ear would place it: nothing for a quiet room, about half for a speaking voice, so it still moves when it's loud. */
export function loudness(frame: Float32Array): number {
  let sum = 0;
  for (const s of frame) sum += s * s;
  const db = 10 * Math.log10(sum / Math.max(1, frame.length) + 1e-10);
  return Math.min(1, Math.max(0, (db + 50) / 45));
}

export function pcm16(frame: Float32Array): ArrayBuffer {
  const out = new Int16Array(frame.length);
  for (let i = 0; i < frame.length; i++) out[i] = Math.max(-1, Math.min(1, frame[i]!)) * 32767;
  return out.buffer;
}
