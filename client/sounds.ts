import { cuts, perspective, take, type Cue } from "./foley";

const url = new URL("./art/table-foley.wav", import.meta.url).href;
const preference = "oujian.table-volume";
const standard = 55;
function readVolume() {
  try {
    const stored = localStorage.getItem(preference);
    if (stored !== null && Number.isFinite(Number(stored)))
      return Math.max(0, Math.min(100, Number(stored)));
  } catch {
    /* Private browsing can block persistence. */
  }
  return standard;
}

let volume = readVolume();
let previous = volume || standard;
const listeners = new Set<() => void>();
export const getVolume = () => volume;
export function subscribeVolume(update: () => void) {
  listeners.add(update);
  return () => {
    listeners.delete(update);
  };
}

let ctx: AudioContext | undefined;
let master: GainNode | undefined;
let samples: AudioBuffer | undefined;
let loading: Promise<void> | undefined;
let waking: Promise<void> | undefined;
let retryAfter = 0;
let request: AbortController | undefined;
let variation = 0;
let drops = 0;
let generation = 0;
const voices = new Set<AudioBufferSourceNode>();

function stop() {
  generation++;
  for (const source of voices) source.stop();
  voices.clear();
}

// Called synchronously inside a gesture. In particular iPad Safari can
// require touch-up before resuming an interrupted audio session.
export function unlockSound() {
  if (!volume || document.hidden || typeof AudioContext === "undefined") return;
  try {
    if (!ctx || ctx.state === "closed") {
      ctx = new AudioContext({ latencyHint: "interactive" });
      master = ctx.createGain();
      master.gain.value = volume / 100;
      master.connect(ctx.destination);
    }
    if (ctx.state !== "running") {
      const current = ctx;
      const resumed = current
        .resume()
        .catch(() => {})
        .finally(() => {
          if (waking === resumed) waking = undefined;
        });
      waking = resumed;
    }
    if (!loading && !samples && performance.now() >= retryAfter) {
      const current = ctx;
      const controller = (request = new AbortController());
      loading = fetch(url, { signal: controller.signal })
        .then((response) => {
          if (!response.ok) throw new Error("Foley unavailable");
          return response.arrayBuffer();
        })
        .then((bytes) => current.decodeAudioData(bytes))
        .then((data) => {
          if (current === ctx) samples = data;
        })
        .catch(() => {
          // A missing bank must not turn every pointer move into a retry.
          if (!controller.signal.aborted)
            retryAfter = performance.now() + 30000;
        })
        .finally(() => {
          if (controller === request) loading = undefined;
        });
    }
  } catch {
    /* Audio is optional on browsers without a usable output. */
  }
}

export function mountSound() {
  const hide = () => {
    if (document.hidden) {
      stop();
      if (ctx?.state === "running") void ctx.suspend().catch(() => {});
    } else if (ctx && volume) unlockSound();
  };
  const events = ["pointerdown", "pointerup", "touchend", "keydown"] as const;
  for (const name of events) document.addEventListener(name, unlockSound, true);
  document.addEventListener("visibilitychange", hide);
  return () => {
    for (const name of events)
      document.removeEventListener(name, unlockSound, true);
    document.removeEventListener("visibilitychange", hide);
    stop();
    request?.abort();
    request = undefined;
    loading = undefined;
    waking = undefined;
    if (ctx && ctx.state !== "closed") void ctx.close().catch(() => {});
    ctx = master = undefined;
  };
}

export function setVolume(percent: number) {
  if (!Number.isFinite(percent)) return;
  volume = Math.max(0, Math.min(100, Math.round(percent)));
  try {
    localStorage.setItem(preference, String(volume));
  } catch {
    /* Memory only. */
  }
  if (volume) {
    previous = volume;
    unlockSound();
    if (ctx && master)
      master.gain.setTargetAtTime(volume / 100, ctx.currentTime, 0.012);
  } else {
    stop();
    if (ctx?.state === "running") void ctx.suspend().catch(() => {});
  }
  for (const notify of listeners) notify();
}
export function toggleSound() {
  setVolume(volume ? 0 : previous);
  if (volume) playCue("rack");
}

// Nothing is queued through a tab switch, mute or reconnection. A first
// touch may wait briefly for decoding, but stale hits are never replayed.
export function playCue(name: Cue, side = 0, delay = 0) {
  if (
    typeof document === "undefined" ||
    !volume ||
    document.hidden ||
    !ctx ||
    !master
  )
    return;
  const ready = !samples
    ? loading
    : ctx.state !== "running"
      ? waking
      : undefined;
  if (!samples || ready) {
    if (ready) {
      const now = performance.now(),
        id = generation;
      void ready.then(() => {
        const elapsed = performance.now() - now;
        if (id === generation && samples && elapsed < 155 + delay)
          playCue(name, side, Math.max(0, delay - elapsed));
      });
    }
    return;
  }
  if (ctx.state !== "running" || voices.size >= 10) return;
  try {
    const variant = name === "drop" ? take(name, drops++) : name;
    const [start, duration, weight] = cuts[variant];
    const { pan, level } = perspective(side);
    const source = ctx.createBufferSource(),
      gain = ctx.createGain();
    source.buffer = samples;
    source.playbackRate.value = [1, 0.983, 1.022, 0.991, 1.01][variation++ % 5];
    gain.gain.value = level * weight;
    source.connect(gain);
    if (pan && ctx.createStereoPanner) {
      const balance = ctx.createStereoPanner();
      balance.pan.value = pan;
      gain.connect(balance).connect(master);
    } else gain.connect(master);
    source.onended = () => {
      voices.delete(source);
      source.disconnect();
      gain.disconnect();
    };
    source.start(ctx.currentTime + delay / 1000, start / 1000, duration / 1000);
    voices.add(source);
  } catch {
    /* A disappearing output device must never interrupt play. */
  }
}
