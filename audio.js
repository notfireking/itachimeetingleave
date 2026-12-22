/* ============================================================================
   Itachi Crow Genjutsu — Anime Virtual Cam
   File 5/11: audio.js
   Studio-grade Web Audio engine:
   - Auto-loads ./vanish.mp3 & ./reappear.mp3 (with fallback extensions)
   - Non-destructive silence auto-trimming (toggles live without re-fetching)
   - Equal-power cosine fade-in / tail fade-out envelopes (zero clicks/pops)
   - Smooth interrupt crossfading when switching Vanish <-> Reappear mid-clip
   - Procedural stereo ConvolverNode reverb bus + transparent DynamicsCompressor
   - Multi-layer synthesized Sharingan + wing-flurry + crow-caw fallback SFX
   ============================================================================ */

import { dom, settings, clamp, lerp, rand, showToast } from "./config.js";

// ============================================================================
// 1. Audio Graph & Slot State
// ============================================================================
const AUTO_CANDIDATES = Object.freeze({
  vanish: [
    "./vanish.mp3",
    "./vanish.wav",
    "./vanish.ogg",
    "./vanish.m4a",
    "./vanish.mp4",
    "./vanish.webm",
  ],
  reappear: [
    "./reappear.mp3",
    "./reappear.wav",
    "./reappear.ogg",
    "./reappear.m4a",
    "./reappear.mp4",
    "./reappear.webm",
  ],
});

const CURVE_SAMPLES = 48;
const TRIM_WINDOW_SEC = 0.008;
const TRIM_PRE_PAD_SEC = 0.014;
const TRIM_POST_PAD_SEC = 0.024;
const MIN_CLIP_SEC = 0.08;

let audioCtx = null;
let masterGain = null;
let dryGain = null;
let reverbSendGain = null;
let reverbReturnGain = null;
let reverbNode = null;
let reverbFilter = null;
let compressor = null;
let noiseBuffer = null;

// Pre-computed normalized equal-power curves
const fadeInCurveCache = new Float32Array(CURVE_SAMPLES);
const fadeOutCurveCache = new Float32Array(CURVE_SAMPLES);
for (let i = 0; i < CURVE_SAMPLES; i++) {
  const t = i / (CURVE_SAMPLES - 1);
  // Half-cosine equal-power curve (buttery perceived loudness)
  fadeInCurveCache[i] = Math.sin(t * Math.PI * 0.5);
  fadeOutCurveCache[i] = Math.cos(t * Math.PI * 0.5);
}

const slots = {
  vanish: {
    id: "vanish",
    sourceName: null,
    origin: "none", // 'auto' | 'upload' | 'none'
    rawBytes: null, // Retained if decode fails before user gesture
    buffer: null,
    trimStart: 0,
    trimEnd: 0,
    fullDuration: 0,
    trimmedDuration: 0,
    loading: false,
  },
  reappear: {
    id: "reappear",
    sourceName: null,
    origin: "none",
    rawBytes: null,
    buffer: null,
    trimStart: 0,
    trimEnd: 0,
    fullDuration: 0,
    trimmedDuration: 0,
    loading: false,
  },
};

// Track all active playing voices so crossfades & mutes fade cleanly
const activeVoices = new Set();
let voiceSeq = 0;
let autoLoadPromise = null;

// ============================================================================
// 2. Web Audio Context & Mastering Chain Initialization
// ============================================================================
function ensureAudioContext() {
  if (audioCtx) return audioCtx;

  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return null;

  audioCtx = new AudioCtor({ latencyHint: "interactive" });

  // Transparent safety limiter to prevent clipping at 150% volume or layered bursts
  compressor = audioCtx.createDynamicsCompressor();
  compressor.threshold.value = -11;
  compressor.knee.value = 18;
  compressor.ratio.value = 6;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.14;

  masterGain = audioCtx.createGain();
  masterGain.gain.value = clamp(settings.volume, 0, 1.5);

  dryGain = audioCtx.createGain();
  reverbSendGain = audioCtx.createGain();
  reverbReturnGain = audioCtx.createGain();

  // Warm dark stereo room/shrine impulse response
  reverbNode = audioCtx.createConvolver();
  reverbNode.buffer = buildStereoReverbImpulse(audioCtx, 2.35, 3.1);

  reverbFilter = audioCtx.createBiquadFilter();
  reverbFilter.type = "lowpass";
  reverbFilter.frequency.value = 3800;
  reverbFilter.Q.value = 0.7;

  // Routing:
  //   Voice -> dryGain -> compressor -> masterGain -> destination
  //   Voice -> reverbSendGain -> convolver -> reverbFilter -> reverbReturnGain -> compressor
  dryGain.connect(compressor);
  reverbSendGain.connect(reverbNode);
  reverbNode.connect(reverbFilter);
  reverbFilter.connect(reverbReturnGain);
  reverbReturnGain.connect(compressor);

  compressor.connect(masterGain);
  masterGain.connect(audioCtx.destination);

  noiseBuffer = buildSharedNoiseBuffer(audioCtx, 3.0);

  applyMixParamsImmediate();
  return audioCtx;
}

function buildStereoReverbImpulse(ctx, seconds = 2.35, decay = 3.1) {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const impulse = ctx.createBuffer(2, len, rate);

  // Subtle shrine/courtyard early reflection taps (seconds)
  const earlyTaps = [
    [0.017, 0.34, 0.22],
    [0.031, 0.2, 0.32],
    [0.048, 0.26, 0.18],
    [0.073, 0.15, 0.25],
    [0.104, 0.12, 0.14],
  ];

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lpState = 0;

    for (let i = 0; i < len; i++) {
      const t = i / len;
      // Soft velvet pre-onset (~12ms) avoids harsh metallic impulse slap
      const preEnv = Math.min(1, i / (rate * 0.014));
      const tailEnv = Math.pow(1 - t, decay);
      const white = Math.random() * 2 - 1;

      // Progressive damping over time so high frequencies decay faster than lows
      const coef = lerp(0.55, 0.12, t);
      lpState = lpState + coef * (white - lpState);

      data[i] = lpState * preEnv * tailEnv * 0.58;
    }

    for (const [tapSec, leftAmp, rightAmp] of earlyTaps) {
      const idx = Math.floor(tapSec * rate);
      if (idx < len) {
        data[idx] += (ch === 0 ? leftAmp : rightAmp) * 0.5;
      }
    }
  }
  return impulse;
}

function buildSharedNoiseBuffer(ctx, seconds = 3.0) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      d[i] = Math.random() * 2 - 1;
    }
  }
  return buffer;
}

function applyMixParamsImmediate() {
  if (!audioCtx || !masterGain) return;
  const vol = clamp(settings.volume, 0, 1.5);
  const mix = clamp(settings.reverbMix, 0, 0.8);

  // Subtle equal-power dry/wet balance so adding reverb doesn't drop punch
  masterGain.gain.value = vol;
  dryGain.gain.value = lerp(1.0, 0.82, mix);
  reverbSendGain.gain.value = mix * 0.92;
  reverbReturnGain.gain.value = mix > 0.001 ? 0.88 : 0;
}

export function syncAudioParams() {
  if (!audioCtx || !masterGain) return;
  const now = audioCtx.currentTime;
  const vol = clamp(settings.volume, 0, 1.5);
  const mix = clamp(settings.reverbMix, 0, 0.8);

  try {
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setTargetAtTime(vol, now, 0.03);

    dryGain.gain.cancelScheduledValues(now);
    dryGain.gain.setTargetAtTime(lerp(1.0, 0.82, mix), now, 0.03);

    reverbSendGain.gain.cancelScheduledValues(now);
    reverbSendGain.gain.setTargetAtTime(mix * 0.92, now, 0.03);

    reverbReturnGain.gain.cancelScheduledValues(now);
    reverbReturnGain.gain.setTargetAtTime(mix > 0.001 ? 0.88 : 0, now, 0.03);
  } catch (_) {
    applyMixParamsImmediate();
  }
}

export async function unlockAudio() {
  const ctx = ensureAudioContext();
  if (!ctx) return null;

  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch (_) {}
  }

  // Decode any raw buffers cached prior to gesture
  for (const id of ["vanish", "reappear"]) {
    const slot = slots[id];
    if (slot.rawBytes && !slot.buffer) {
      await decodeSlotBytes(
        slot,
        slot.rawBytes.slice(0),
        slot.sourceName,
        slot.origin,
      );
    }
  }
  return ctx;
}

// ============================================================================
// 3. Automation Helpers (Click-Free Equal-Power Fade Curves)
// ============================================================================
function buildScaledCurve(startVal, endVal, shape = "cos", samples = 32) {
  const arr = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const t = i / (samples - 1);
    const k =
      shape === "sin"
        ? Math.sin(t * Math.PI * 0.5)
        : shape === "cos"
          ? 1 - Math.cos(t * Math.PI * 0.5)
          : t;
    arr[i] = lerp(startVal, endVal, k);
  }
  return arr;
}

function safeSetCurve(param, curve, startTime, duration) {
  const dur = Math.max(0.006, duration);
  try {
    param.setValueCurveAtTime(curve, startTime, dur);
  } catch (_) {
    // Fallback if curve collides with an existing automation boundary
    param.linearRampToValueAtTime(curve[curve.length - 1], startTime + dur);
  }
}

function scheduleVoiceEnvelope(
  gainParam,
  startTime,
  totalDur,
  targetGain,
  fadeInSec,
  fadeOutSec,
) {
  const safeDur = Math.max(MIN_CLIP_SEC, totalDur);
  let fi = clamp(fadeInSec, 0.008, safeDur * 0.4);
  let fo = clamp(fadeOutSec, 0.02, safeDur * 0.58);

  if (fi + fo > safeDur * 0.94) {
    const scale = (safeDur * 0.94) / (fi + fo);
    fi *= scale;
    fo *= scale;
  }

  const inCurve = buildScaledCurve(0.0001, targetGain, "sin", 28);
  const outCurve = buildScaledCurve(targetGain, 0.0001, "cos", 36);

  gainParam.cancelScheduledValues(startTime);
  gainParam.setValueAtTime(0.0001, startTime);
  safeSetCurve(gainParam, inCurve, startTime + 0.001, fi);

  const fadeOutStart = Math.max(
    startTime + fi + 0.005,
    startTime + safeDur - fo,
  );
  gainParam.setValueAtTime(targetGain, fadeOutStart);
  safeSetCurve(
    gainParam,
    outCurve,
    fadeOutStart + 0.001,
    Math.max(0.02, safeDur - (fadeOutStart - startTime)),
  );

  return { fadeIn: fi, fadeOut: fo, endTime: startTime + safeDur + 0.03 };
}

function registerVoice(slotId, envGain, stopCallback, autoCleanupMs) {
  const voice = {
    id: ++voiceSeq,
    slotId,
    envGain,
    stopCallback,
    fadingOut: false,
    cleanupTimer: null,
  };

  voice.cleanupTimer = setTimeout(
    () => {
      destroyVoice(voice);
    },
    Math.max(120, autoCleanupMs),
  );

  activeVoices.add(voice);
  return voice;
}

function destroyVoice(voice) {
  if (!activeVoices.has(voice)) return;
  activeVoices.delete(voice);
  clearTimeout(voice.cleanupTimer);
  voice.cleanupTimer = null;

  try {
    voice.stopCallback();
  } catch (_) {}

  try {
    voice.envGain.disconnect();
  } catch (_) {}
}

function fadeOutVoice(voice, fadeSec) {
  if (!activeVoices.has(voice) || voice.fadingOut) return;
  voice.fadingOut = true;
  clearTimeout(voice.cleanupTimer);

  if (!audioCtx) {
    destroyVoice(voice);
    return;
  }

  const now = audioCtx.currentTime;
  const dur = clamp(fadeSec, 0.04, 2.0);
  const param = voice.envGain.gain;

  try {
    const current = clamp(param.value, 0.0001, 2.0);
    param.cancelScheduledValues(now);
    param.setValueAtTime(current, now);
    safeSetCurve(
      param,
      buildScaledCurve(current, 0.0001, "cos", 24),
      now + 0.001,
      dur,
    );
  } catch (_) {
    try {
      param.linearRampToValueAtTime(0.0001, now + dur);
    } catch (__) {}
  }

  voice.cleanupTimer = setTimeout(
    () => {
      destroyVoice(voice);
    },
    Math.ceil((dur + 0.08) * 1000),
  );
}

export function stopAllSfx(fadeSec = settings.crossfadeSec) {
  for (const voice of Array.from(activeVoices)) {
    fadeOutVoice(voice, fadeSec);
  }
}

function connectVoiceOutput(envGain, reverbScale = 1.0) {
  envGain.connect(dryGain);
  if (reverbScale === 1.0) {
    envGain.connect(reverbSendGain);
  } else if (reverbScale > 0.01) {
    const tap = audioCtx.createGain();
    tap.gain.value = reverbScale;
    envGain.connect(tap);
    tap.connect(reverbSendGain);
  }
}

// ============================================================================
// 4. Non-Destructive Silence Auto-Trimming
// ============================================================================
function analyzeTrimBounds(buffer) {
  const chCount = buffer.numberOfChannels;
  const sr = buffer.sampleRate;
  const totalSamples = buffer.length;
  const fullDuration = buffer.duration;

  if (totalSamples < sr * MIN_CLIP_SEC) {
    return {
      trimStart: 0,
      trimEnd: fullDuration,
      fullDuration,
      trimmedDuration: fullDuration,
    };
  }

  const channels = [];
  let globalPeak = 0;

  // Step 1: Fast scan for global peak amplitude (stride 4 keeps startup snappy)
  for (let c = 0; c < chCount; c++) {
    const data = buffer.getChannelData(c);
    channels.push(data);
    for (let i = 0; i < totalSamples; i += 4) {
      const a = Math.abs(data[i]);
      if (a > globalPeak) globalPeak = a;
    }
  }

  if (globalPeak < 0.0015) {
    return {
      trimStart: 0,
      trimEnd: fullDuration,
      fullDuration,
      trimmedDuration: fullDuration,
    };
  }

  // Adaptive noise gate tuned to ignore hiss/room floor while preserving quiet tails
  const threshold = Math.max(0.0035, globalPeak * 0.022);
  const winSize = Math.max(64, Math.floor(sr * TRIM_WINDOW_SEC));
  const winCount = Math.ceil(totalSamples / winSize);

  const windowActive = (wIdx) => {
    const start = wIdx * winSize;
    const end = Math.min(totalSamples, start + winSize);
    let sumSq = 0;
    let maxAbs = 0;
    let count = 0;
    for (let i = start; i < end; i += 2) {
      let sampleMax = 0;
      for (let c = 0; c < chCount; c++) {
        const a = Math.abs(channels[c][i]);
        if (a > sampleMax) sampleMax = a;
      }
      if (sampleMax > maxAbs) maxAbs = sampleMax;
      sumSq += sampleMax * sampleMax;
      count++;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, count));
    return rms > threshold * 0.72 || maxAbs > threshold * 1.45;
  };

  let firstWin = 0;
  for (let w = 0; w < winCount; w++) {
    if (windowActive(w)) {
      firstWin = w;
      break;
    }
  }

  let lastWin = winCount - 1;
  for (let w = winCount - 1; w >= firstWin; w--) {
    if (windowActive(w)) {
      lastWin = w;
      break;
    }
  }

  const rawStart = Math.max(0, (firstWin * winSize) / sr - TRIM_PRE_PAD_SEC);
  const rawEnd = Math.min(
    fullDuration,
    ((lastWin + 1) * winSize) / sr + TRIM_POST_PAD_SEC,
  );

  // If trim doesn't shave enough to matter, keep full span cleanly
  if (rawEnd - rawStart < MIN_CLIP_SEC) {
    return {
      trimStart: 0,
      trimEnd: fullDuration,
      fullDuration,
      trimmedDuration: fullDuration,
    };
  }

  return {
    trimStart: rawStart,
    trimEnd: rawEnd,
    fullDuration,
    trimmedDuration: rawEnd - rawStart,
  };
}

function getEffectiveSlice(slot) {
  if (!slot.buffer) return { offset: 0, duration: 0 };
  if (settings.autoTrim && slot.trimmedDuration >= MIN_CLIP_SEC) {
    return {
      offset: slot.trimStart,
      duration: slot.trimmedDuration,
    };
  }
  return {
    offset: 0,
    duration: slot.fullDuration,
  };
}

function updateSlotInfoUI(slotId) {
  const el = slotId === "vanish" ? dom.vanishSfxInfo : dom.reappearSfxInfo;
  if (!el) return;

  const slot = slots[slotId];
  if (slot.loading) {
    el.textContent = `Loading ${slotId} audio...`;
    return;
  }

  if (!slot.buffer) {
    if (slot.rawBytes) {
      el.textContent = `${slot.sourceName} (ready — click Sound)`;
    } else {
      el.textContent = `Synth fallback (drop ${slotId}.mp3 here)`;
    }
    return;
  }

  const full = slot.fullDuration;
  const trimmed = slot.trimmedDuration;
  const shaved = Math.max(0, full - trimmed);

  if (settings.autoTrim && shaved > 0.08) {
    el.textContent = `${slot.sourceName} • ${trimmed.toFixed(2)}s (trimmed ${shaved.toFixed(2)}s)`;
  } else {
    el.textContent = `${slot.sourceName} • ${full.toFixed(2)}s${slot.origin === "upload" ? " • custom" : ""}`;
  }
}

export function refreshSfxTrimUI() {
  updateSlotInfoUI("vanish");
  updateSlotInfoUI("reappear");
}

// ============================================================================
// 5. File Decoding, Auto-Loader & Manual Upload Handler
// ============================================================================
async function decodeSlotBytes(slot, arrayBuffer, name, origin) {
  const ctx = ensureAudioContext();
  if (!ctx) return false;

  try {
    // decodeAudioData detaches its input buffer — pass a fresh copy
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const bounds = analyzeTrimBounds(decoded);

    slot.buffer = decoded;
    slot.rawBytes = null;
    slot.sourceName = name;
    slot.origin = origin;
    slot.trimStart = bounds.trimStart;
    slot.trimEnd = bounds.trimEnd;
    slot.fullDuration = bounds.fullDuration;
    slot.trimmedDuration = bounds.trimmedDuration;
    slot.loading = false;

    updateSlotInfoUI(slot.id);
    return true;
  } catch (_) {
    // Keep raw bytes in case browser only allows decoding after user gesture
    slot.rawBytes = origin === "upload" ? null : arrayBuffer.slice(0);
    slot.sourceName = name;
    slot.origin = origin;
    slot.loading = false;
    updateSlotInfoUI(slot.id);
    return false;
  }
}

async function autoLoadSlot(slotId) {
  const slot = slots[slotId];
  slot.loading = true;
  updateSlotInfoUI(slotId);

  const candidates = AUTO_CANDIDATES[slotId] || [];
  for (const url of candidates) {
    try {
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) continue;

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      // Ignore HTML 404 fallback pages served by dev servers
      if (contentType.includes("text/html")) continue;

      const bytes = await res.arrayBuffer();
      if (!bytes || bytes.byteLength < 128) continue;

      const cleanName = url.replace(/^\.\//, "");
      const ok = await decodeSlotBytes(slot, bytes, cleanName, "auto");
      if (ok) return true;
    } catch (_) {
      // Expected if file doesn't exist or opened directly via file://
    }
  }

  slot.loading = false;
  updateSlotInfoUI(slotId);
  return false;
}

export function initAudio() {
  if (autoLoadPromise) return autoLoadPromise;
  autoLoadPromise = Promise.all([
    autoLoadSlot("vanish"),
    autoLoadSlot("reappear"),
  ]).then(() => {
    refreshSfxTrimUI();
  });
  return autoLoadPromise;
}

export async function loadSfxFromFile(slotId, file) {
  if (!file || !slots[slotId]) return false;
  const slot = slots[slotId];
  slot.loading = true;
  updateSlotInfoUI(slotId);

  try {
    await unlockAudio();
    const bytes = await file.arrayBuffer();
    const ok = await decodeSlotBytes(slot, bytes, file.name, "upload");
    if (ok) {
      showToast(
        `Loaded ${slotId} SFX: ${file.name} (${getEffectiveSlice(slot).duration.toFixed(2)}s)`,
      );
      return true;
    }
    showToast(`Could not decode ${file.name}. Try MP3, WAV, OGG, or MP4.`);
    return false;
  } catch (err) {
    slot.loading = false;
    updateSlotInfoUI(slotId);
    showToast(`Failed to read ${file.name}.`);
    return false;
  }
}

export async function setSoundEnabled(enabled) {
  settings.soundEnabled = Boolean(enabled);
  if (settings.soundEnabled) {
    await unlockAudio();
    syncAudioParams();
  } else {
    // Graceful tail fade-out instead of harsh digital mute cut
    stopAllSfx(Math.min(settings.fadeOutSec, 0.35));
  }
}

// ============================================================================
// 6. Custom Audio Buffer Playback (With Smooth Envelope & Crossfade)
// ============================================================================
function playBufferSlot(slot, opts = {}) {
  const ctx = ensureAudioContext();
  if (!ctx || !slot.buffer) return false;

  const { offset, duration } = getEffectiveSlice(slot);
  if (duration < MIN_CLIP_SEC) return false;

  const now = ctx.currentTime;
  const gainScale = clamp(opts.gain ?? 1.0, 0.1, 2.0);
  const useCrossfadeIn = opts.crossfading
    ? Math.max(
        0.015,
        Math.min(settings.fadeInSec, settings.crossfadeSec * 0.65),
      )
    : settings.fadeInSec;
  const fadeOut = opts.fadeOutSec ?? settings.fadeOutSec;

  const src = ctx.createBufferSource();
  src.buffer = slot.buffer;
  // Keep authentic pitch for custom MP3 files unless explicitly overridden
  src.playbackRate.value = clamp(opts.rate ?? 1.0, 0.5, 2.0);

  const envGain = ctx.createGain();
  src.connect(envGain);
  connectVoiceOutput(envGain, 1.0);

  const playDur = duration / src.playbackRate.value;
  const env = scheduleVoiceEnvelope(
    envGain.gain,
    now,
    playDur,
    gainScale,
    useCrossfadeIn,
    fadeOut,
  );

  src.start(now, offset, duration);
  try {
    src.stop(env.endTime);
  } catch (_) {}

  const voice = registerVoice(
    slot.id,
    envGain,
    () => {
      try {
        src.stop();
      } catch (_) {}
      try {
        src.disconnect();
      } catch (_) {}
    },
    (env.endTime - now) * 1000 + 80,
  );

  src.onended = () => {
    if (!voice.fadingOut) {
      destroyVoice(voice);
    }
  };

  return true;
}

// ============================================================================
// 7. Multi-Layer Synthesized Anime Crow SFX Fallbacks
// ============================================================================
function spawnCrowCaw(
  ctx,
  dest,
  startTime,
  duration,
  baseFreq,
  panVal,
  amp = 0.22,
) {
  // Dual-formant raspy corvid cry (sawtooth carrier + subtle FM grit + two vowel peaks)
  const osc = ctx.createOscillator();
  osc.type = "sawtooth";
  osc.frequency.setValueAtTime(baseFreq * 1.18, startTime);
  osc.frequency.exponentialRampToValueAtTime(
    baseFreq * 0.96,
    startTime + duration * 0.26,
  );
  osc.frequency.exponentialRampToValueAtTime(
    baseFreq * 0.62,
    startTime + duration,
  );

  // Gritty rasp modulation (classic raven throat trill)
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfo.type = "triangle";
  lfo.frequency.value = rand(46, 68);
  lfoGain.gain.value = baseFreq * 0.085;
  lfo.connect(lfoGain);
  lfoGain.connect(osc.frequency);

  const bp1 = ctx.createBiquadFilter();
  bp1.type = "bandpass";
  bp1.frequency.setValueAtTime(rand(920, 1280), startTime);
  bp1.frequency.linearRampToValueAtTime(rand(760, 980), startTime + duration);
  bp1.Q.value = 3.2;

  const bp2 = ctx.createBiquadFilter();
  bp2.type = "bandpass";
  bp2.frequency.setValueAtTime(rand(1950, 2550), startTime);
  bp2.Q.value = 2.6;

  const cawEnv = ctx.createGain();
  cawEnv.gain.setValueAtTime(0.0001, startTime);
  cawEnv.gain.linearRampToValueAtTime(
    amp,
    startTime + Math.min(0.035, duration * 0.16),
  );
  cawEnv.gain.setValueAtTime(amp * 0.85, startTime + duration * 0.45);
  cawEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (panner) panner.pan.value = clamp(panVal, -1, 1);

  osc.connect(bp1);
  osc.connect(bp2);
  bp1.connect(cawEnv);
  bp2.connect(cawEnv);

  if (panner) {
    cawEnv.connect(panner);
    panner.connect(dest);
  } else {
    cawEnv.connect(dest);
  }

  osc.start(startTime);
  lfo.start(startTime);
  osc.stop(startTime + duration + 0.02);
  lfo.stop(startTime + duration + 0.02);

  return [osc, lfo];
}

function spawnWingBurst(
  ctx,
  dest,
  startTime,
  duration,
  panStart,
  panEnd,
  amp = 0.24,
  freqStart = 520,
  freqEnd = 240,
) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  src.loop = true;

  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(freqStart, startTime);
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(80, freqEnd),
    startTime + duration,
  );
  filter.Q.value = 0.9;

  // Rhythmic wing-flap AM flutter (11-16 Hz)
  const amOsc = ctx.createOscillator();
  const amDepth = ctx.createGain();
  const amNode = ctx.createGain();
  amOsc.frequency.value = rand(11, 16);
  amDepth.gain.value = 0.42;
  amNode.gain.value = 0.58;
  amOsc.connect(amDepth);
  amDepth.connect(amNode.gain);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.linearRampToValueAtTime(amp, startTime + duration * 0.14);
  env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (panner) {
    panner.pan.setValueAtTime(clamp(panStart, -1, 1), startTime);
    panner.pan.linearRampToValueAtTime(
      clamp(panEnd, -1, 1),
      startTime + duration,
    );
  }

  src.connect(filter);
  filter.connect(amNode);
  amNode.connect(env);

  if (panner) {
    env.connect(panner);
    panner.connect(dest);
  } else {
    env.connect(dest);
  }

  src.start(startTime, rand(0, 1.2), duration + 0.04);
  amOsc.start(startTime);
  src.stop(startTime + duration + 0.04);
  amOsc.stop(startTime + duration + 0.04);

  return [src, amOsc];
}

function playSynthVanish(opts = {}) {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const speed = clamp(settings.playbackSpeed, 0.65, 1.5);
  const totalDur = 2.05 / speed;
  const nodes = [];

  const envGain = ctx.createGain();
  connectVoiceOutput(envGain, 1.0);
  const env = scheduleVoiceEnvelope(
    envGain.gain,
    now,
    totalDur,
    clamp(opts.gain ?? 0.95, 0.1, 1.5),
    settings.fadeInSec,
    Math.max(0.35, settings.fadeOutSec),
  );

  // Layer 1: Iconic high-tension Sharingan chime / blade shimmer
  for (const [freq, detune, delay] of [
    [880, -7, 0],
    [1318.5, 9, 0.012],
    [1760, 0, 0.025],
  ]) {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now + delay);
    osc.frequency.exponentialRampToValueAtTime(
      freq * 0.91,
      now + delay + 0.55 / speed,
    );
    osc.detune.value = detune;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now + delay);
    g.gain.linearRampToValueAtTime(0.11, now + delay + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.82 / speed);

    osc.connect(g);
    g.connect(envGain);
    osc.start(now + delay);
    osc.stop(now + delay + 0.88 / speed);
    nodes.push(osc);
  }

  // Layer 2: Visceral sub-bass impact drop at hit-stop
  const sub = ctx.createOscillator();
  const subG = ctx.createGain();
  sub.type = "triangle";
  const hitAt = now + 0.14 / speed;
  sub.frequency.setValueAtTime(145, hitAt);
  sub.frequency.exponentialRampToValueAtTime(34, hitAt + 0.42 / speed);
  subG.gain.setValueAtTime(0.0001, hitAt);
  subG.gain.linearRampToValueAtTime(0.56, hitAt + 0.016);
  subG.gain.exponentialRampToValueAtTime(0.0001, hitAt + 0.56 / speed);
  sub.connect(subG);
  subG.connect(envGain);
  sub.start(hitAt);
  sub.stop(hitAt + 0.62 / speed);
  nodes.push(sub);

  // Layer 3: Exploding wing-flurry sweeping outward left & right
  nodes.push(
    ...spawnWingBurst(
      ctx,
      envGain,
      hitAt,
      1.35 / speed,
      0,
      -0.88,
      0.3,
      820,
      240,
    ),
  );
  nodes.push(
    ...spawnWingBurst(
      ctx,
      envGain,
      hitAt + 0.04,
      1.45 / speed,
      0,
      0.9,
      0.3,
      680,
      210,
    ),
  );
  nodes.push(
    ...spawnWingBurst(
      ctx,
      envGain,
      hitAt + 0.12,
      1.1 / speed,
      -0.25,
      0.35,
      0.18,
      1250,
      420,
    ),
  );

  // Layer 4: Scattered anime crow caws echoing off into distance
  const caws = [
    [0.16, 0.46, 520, -0.62, 0.2],
    [0.24, 0.42, 465, 0.58, 0.18],
    [0.39, 0.38, 560, -0.18, 0.14],
    [0.58, 0.5, 430, 0.72, 0.12],
    [0.74, 0.44, 495, -0.78, 0.09],
  ];
  for (const [delay, dur, freq, pan, amp] of caws) {
    nodes.push(
      ...spawnCrowCaw(
        ctx,
        envGain,
        now + delay / speed,
        dur / speed,
        freq,
        pan,
        amp,
      ),
    );
  }

  registerVoice(
    "vanish",
    envGain,
    () => {
      for (const n of nodes) {
        try {
          n.stop();
        } catch (_) {}
        try {
          n.disconnect();
        } catch (_) {}
      }
    },
    (env.endTime - now) * 1000 + 120,
  );
}

function playSynthReappear(opts = {}) {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const speed = clamp(settings.playbackSpeed, 0.65, 1.5);
  const totalDur = 1.68 / speed;
  const nodes = [];

  const envGain = ctx.createGain();
  connectVoiceOutput(envGain, 1.0);
  const env = scheduleVoiceEnvelope(
    envGain.gain,
    now,
    totalDur,
    clamp(opts.gain ?? 0.95, 0.1, 1.5),
    Math.max(0.03, settings.fadeInSec),
    Math.max(0.32, settings.fadeOutSec),
  );

  // Layer 1: Inward vacuum suction sweep rushing toward the materialize point
  const suckSrc = ctx.createBufferSource();
  suckSrc.buffer = noiseBuffer;
  const suckBp = ctx.createBiquadFilter();
  suckBp.type = "bandpass";
  suckBp.frequency.setValueAtTime(190, now);
  suckBp.frequency.exponentialRampToValueAtTime(2150, now + 0.58 / speed);
  suckBp.Q.value = 1.8;

  const suckG = ctx.createGain();
  suckG.gain.setValueAtTime(0.0001, now);
  suckG.gain.exponentialRampToValueAtTime(0.34, now + 0.52 / speed);
  suckG.gain.exponentialRampToValueAtTime(0.0001, now + 0.72 / speed);

  suckSrc.connect(suckBp);
  suckBp.connect(suckG);
  suckG.connect(envGain);
  suckSrc.start(now, 0.2, 0.8 / speed);
  suckSrc.stop(now + 0.82 / speed);
  nodes.push(suckSrc);

  // Layer 2: Converging wingbeats sweeping hard L/R -> center
  nodes.push(
    ...spawnWingBurst(
      ctx,
      envGain,
      now + 0.04,
      0.95 / speed,
      -0.95,
      0,
      0.26,
      280,
      920,
    ),
  );
  nodes.push(
    ...spawnWingBurst(
      ctx,
      envGain,
      now + 0.08,
      0.92 / speed,
      0.95,
      0,
      0.26,
      300,
      860,
    ),
  );

  // Layer 3: Converging distant-to-close raven caws
  const caws = [
    [0.06, 0.36, 440, -0.82, 0.1],
    [0.18, 0.38, 490, 0.78, 0.12],
    [0.36, 0.42, 540, -0.3, 0.17],
  ];
  for (const [delay, dur, freq, pan, amp] of caws) {
    nodes.push(
      ...spawnCrowCaw(
        ctx,
        envGain,
        now + delay / speed,
        dur / speed,
        freq,
        pan,
        amp,
      ),
    );
  }

  // Layer 4: Body-lock thump & glowing crimson eye resonance
  const lockAt = now + 0.56 / speed;
  const thump = ctx.createOscillator();
  const thumpG = ctx.createGain();
  thump.type = "sine";
  thump.frequency.setValueAtTime(118, lockAt);
  thump.frequency.exponentialRampToValueAtTime(38, lockAt + 0.36 / speed);
  thumpG.gain.setValueAtTime(0.0001, lockAt);
  thumpG.gain.linearRampToValueAtTime(0.46, lockAt + 0.014);
  thumpG.gain.exponentialRampToValueAtTime(0.0001, lockAt + 0.44 / speed);
  thump.connect(thumpG);
  thumpG.connect(envGain);
  thump.start(lockAt);
  thump.stop(lockAt + 0.5 / speed);
  nodes.push(thump);

  for (const [freq, amp] of [
    [523.25, 0.09],
    [783.99, 0.08],
    [1046.5, 0.06],
  ]) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, lockAt);
    osc.frequency.exponentialRampToValueAtTime(
      freq * 1.015,
      lockAt + 0.72 / speed,
    );
    g.gain.setValueAtTime(0.0001, lockAt);
    g.gain.linearRampToValueAtTime(amp, lockAt + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, lockAt + 0.85 / speed);
    osc.connect(g);
    g.connect(envGain);
    osc.start(lockAt);
    osc.stop(lockAt + 0.9 / speed);
    nodes.push(osc);
  }

  registerVoice(
    "reappear",
    envGain,
    () => {
      for (const n of nodes) {
        try {
          n.stop();
        } catch (_) {}
        try {
          n.disconnect();
        } catch (_) {}
      }
    },
    (env.endTime - now) * 1000 + 120,
  );
}

// ============================================================================
// 8. Public Trigger API (Called by vanish.js, reappear.js, seals.js & main.js)
// ============================================================================
async function triggerSlot(slotId, opts = {}) {
  const forcePreview = Boolean(opts.preview);
  if (!forcePreview && !settings.soundEnabled) return false;

  const ctx = await unlockAudio();
  if (!ctx) return false;

  syncAudioParams();

  // Smoothly crossfade out any currently playing audio before firing new SFX
  const hasActive = activeVoices.size > 0;
  if (hasActive) {
    stopAllSfx(settings.crossfadeSec);
  }

  const slot = slots[slotId];
  if (slot && slot.buffer) {
    return playBufferSlot(slot, {
      ...opts,
      crossfading: hasActive,
    });
  }

  if (slotId === "vanish") {
    playSynthVanish(opts);
  } else {
    playSynthReappear(opts);
  }
  return true;
}

export function playVanishSfx(opts = {}) {
  return triggerSlot("vanish", opts);
}

export function playReappearSfx(opts = {}) {
  return triggerSlot("reappear", opts);
}

export function playTransitionSfx(type, opts = {}) {
  return type === "reappear" ? playReappearSfx(opts) : playVanishSfx(opts);
}

export function previewSfx(slotId) {
  return triggerSlot(slotId, { preview: true });
}

// Optional crisp subtle tick when a hand seal hits 100% lock
export function playSealChime(confidence = 0.85) {
  if (!settings.soundEnabled || !audioCtx || audioCtx.state !== "running")
    return;
  const now = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(lerp(660, 990, clamp(confidence, 0, 1)), now);
  osc.frequency.exponentialRampToValueAtTime(1320, now + 0.08);

  g.gain.setValueAtTime(0.0001, now);
  g.gain.linearRampToValueAtTime(0.06, now + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

  osc.connect(g);
  g.connect(dryGain);
  osc.start(now);
  osc.stop(now + 0.16);
}

export function getAudioStatus() {
  return {
    ready: Boolean(audioCtx && audioCtx.state === "running"),
    vanishLoaded: Boolean(slots.vanish.buffer),
    reappearLoaded: Boolean(slots.reappear.buffer),
    vanishName: slots.vanish.sourceName,
    reappearName: slots.reappear.sourceName,
    activeVoices: activeVoices.size,
  };
}
