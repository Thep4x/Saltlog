const LEVEL_HZ = [587.33, 659.25, 739.99, 880, 987.77];
const MAX_FEEDBACK_AGE_MS = 150;
const OUTPUT_WARMUP_SECONDS = 0.12;
const VOLUME_SCALE = 1.5;
const SYNC_TONES = {
  syncStart: [[622.25, 0, 0.065]],
  syncComplete: [[783.99, 0, 0.11], [1046.5, 0.07, 0.14]],
  syncFailed: [[466.16, 0, 0.10], [349.23, 0.075, 0.15]],
  syncAttention: [[659.25, 0, 0.07], [659.25, 0.095, 0.10]]
};

export function createInteractionSound(isEnabled) {
  let context;
  let waking = null;
  let pending = [];
  let primeOutput = true;
  let inactive = false;
  let syncStartEndsAt = 0;
  const voices = new Set();

  function note(pitch, start, duration, volume) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const peak = volume * VOLUME_SCALE;
    const floor = 0.0001 * VOLUME_SCALE;
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(pitch, start);
    envelope.gain.setValueAtTime(floor, start);
    envelope.gain.exponentialRampToValueAtTime(peak, start + 0.002);
    envelope.gain.exponentialRampToValueAtTime(floor, start + duration);
    oscillator.connect(envelope).connect(context.destination);
    voices.add(envelope);
    oscillator.onended = () => {
      voices.delete(envelope);
      oscillator.disconnect();
      envelope.disconnect();
    };
    oscillator.start(start);
    oscillator.stop(start + duration);
  }

  function strike(pitch, start, duration, volume) {
    note(pitch, start, duration, volume);
    // A short inharmonic overtone gives the strike its ceramic edge.
    note(pitch * 2.68, start, duration * 0.36, volume * 0.26);
  }

  function playReady({ kind, level }) {
    const now = context.currentTime;
    if (kind === "level") {
      strike(LEVEL_HZ[level - 1], now, 0.105, 0.065);
    } else if (kind === "success") {
      for (const [pitch, delay] of [[783.99, 0], [987.77, 0.06], [1174.66, 0.12]]) {
        strike(pitch, now + delay, 0.16, 0.058);
        strike(pitch, now + delay + 0.09, 0.12, 0.01);
      }
    } else if (kind === "navigation") {
      strike(739.99, now, 0.085, 0.043);
    } else if (kind === "settings") {
      strike(1046.5, now, 0.06, 0.033);
    } else if (Object.hasOwn(SYNC_TONES, kind)) {
      // Fast responses still leave time for the click cue to finish.
      const start = kind === "syncStart" ? now : Math.max(now, syncStartEndsAt);
      for (const [pitch, delay, duration] of SYNC_TONES[kind]) {
        strike(pitch, start + delay, duration, 0.046);
      }
      if (kind === "syncStart") syncStartEndsAt = now + 0.08;
    }
  }

  function onReady() {
    if (context.state !== "running" || !isEnabled() || inactive || document.hidden) return;
    const now = performance.now();
    const sounds = pending.filter(sound => now - sound.requested <= MAX_FEEDBACK_AGE_MS);
    pending = [];
    if (primeOutput && !sounds.length) {
      primeOutput = false;
      const source = context.createBufferSource();
      source.buffer = context.createBuffer(1, Math.ceil(context.sampleRate * OUTPUT_WARMUP_SECONDS), context.sampleRate);
      source.connect(context.destination);
      source.onended = () => source.disconnect();
      source.start();
    }
    primeOutput = false;
    for (const sound of sounds) playReady(sound);
  }

  function prepare(gesture = false) {
    if (!isEnabled() || inactive || document.hidden) return;
    try {
      if (!context || context.state === "closed") {
        const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        if (!Audio) return;
        const audio = new Audio({ latencyHint: "interactive" });
        context = audio;
        primeOutput = true;
        waking = null;
        syncStartEndsAt = 0;
        audio.addEventListener?.("statechange", () => {
          if (context !== audio) return;
          if (audio.state === "running") {
            waking = null;
            onReady();
          } else {
            primeOutput = true;
          }
        });
      }
      if (context.state === "running") {
        onReady();
        return;
      }
      // A resume requested at startup can stay pending until a trusted tap or key.
      const activated = navigator.userActivation?.isActive ?? gesture;
      if (waking && (!activated || waking.activated)) return;
      const request = { activated };
      waking = request;
      context.resume().then(() => {
        if (waking === request) onReady();
      }).catch(() => {}).finally(() => {
        if (waking === request) waking = null;
      });
    } catch {
      waking = null;
    }
  }

  function deactivate() {
    pending = [];
    waking = null;
    primeOutput = true;
    syncStartEndsAt = 0;
    for (const envelope of voices) envelope.disconnect();
    voices.clear();
    if (context?.state === "running") context.suspend?.().catch?.(() => {});
  }

  function bind() {
    const enter = () => { inactive = false; prepare(); };
    const leave = () => { inactive = true; deactivate(); };
    window.addEventListener("focus", enter);
    window.addEventListener("pageshow", enter);
    window.addEventListener("blur", leave);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", () => document.hidden ? leave() : enter());
    document.addEventListener("freeze", leave);
    document.addEventListener("resume", enter);
    const onInput = event => {
      if (!event.isTrusted) return;
      if (event.type === "pointerdown" || event.type === "keydown") pending = [];
      if (document.hasFocus()) inactive = false;
      prepare(event.type !== "pointerdown" || event.pointerType === "mouse");
    };
    for (const event of ["pointerdown", "pointerup", "keydown", "click"]) {
      document.addEventListener(event, onInput, { capture: true, passive: true });
    }
    prepare();
  }

  function play(kind, level) {
    if (!isEnabled() || inactive || document.hidden) { deactivate(); return; }
    const sound = { kind, level, requested: performance.now() };
    // Keep the click and result together if a sync finishes while audio is waking.
    pending = pending[0]?.kind === "syncStart" && kind !== "syncStart" && Object.hasOwn(SYNC_TONES, kind)
      ? [pending[0], sound] : [sound];
    prepare();
  }

  return { play, bind };
}
