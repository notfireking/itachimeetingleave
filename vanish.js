/* ============================================================================
   Itachi Crow Genjutsu — Anime Virtual Cam
   File 9/11: vanish.js
   Unified 4-Beat Shippuden Karasu Bunshin Vanish Choreography (~3.65s @ 1.0x):
   - Beat 1 (Anticipation, 0.58s): Live Mangekyo/Sharingan ignition & spin,
     subtle zoom push-in, Tsukuyomi crimson aura & rising cloak-edge feathers
   - Beat 2 (Sakuga Impact, ~0.09s): Freeze clone snapshot (so you can immediately
     step away from your meeting!), crisp Tsukuyomi/Manga impact frames & recoil
   - Beat 3 (Crow Clone Shatter, 1.62s): Silhouette-synchronized crow hatching
     along the feathered fracture frontier into Itachi's helical murder vortex
     + 4 foreground camera-wipe hero crows brushing past the lens
   - Beat 4 (Aftermath Settle): Camera recoil & crimson shadow unwind into clean
     empty room plate with falling-leaf black raven feathers
   ============================================================================ */

import {
  W,
  H,
  State,
  buf,
  ctx,
  settings,
  runtime,
  getActivePreset,
  clamp,
  lerp,
  invLerp,
  smoothstep,
  easeOutCubic,
  easeInCubic,
  setStatus,
} from "./config.js";

import { playVanishSfx } from "./audio.js";
import { updatePersonCutout, getLatestEyeData } from "./media.js";

import {
  prepareTransitionScene,
  sampleSilhouette,
  alignCrowsToDissolve,
  spawnEdgeTwitchFeathers,
  updateAndDrawEdgeTwitchFeathers,
  spawnAnimeVanishBurst,
  buildDissolvedPerson,
  drawDissolveMist,
  drawGenjutsuLight,
  drawDynamicRoomShadow,
  drawGradedBackground,
  drawMangaImpactFrame,
  drawSpeedLines,
  updateAndDrawSmokes,
  updateAndDrawSplats,
  updateCrows,
  drawCrowLayer,
  updateAndDrawFeathers,
  maybeSpawnAmbientFeather,
  updateAndDrawEmbers,
  drawSharinganEyes,
  drawChromaticSplit,
  drawVignetteAndFlash,
  triggerCameraImpulse,
  stepCameraRig,
  applyCameraTransform,
  endCameraTransform,
} from "./animations.js";

// ============================================================================
// 1. Choreography Timing Constants (~3.65s Total @ 1.0x Playback Speed)
// ============================================================================
const ANTICIPATION_END = 0.58; // Beat 1: punchy Sharingan lock + zoom + edge feathers
const AUDIO_LEAD_SEC = 0.26; // Fires SFX 0.26s before shatter so chime hits burst
const IMPACT_HOLD_SEC = 0.046; // Hold per sakuga impact frame (~0.09s–0.14s)
const DISSOLVE_START = 0.02; // Starts right as crows hatch from silhouette
const DISSOLVE_DUR = 1.62; // Duration to fracture full silhouette into crows
const BURST_TOTAL_DUR = 2.95; // Beats 3+4 total after hit-stop finishes

// ============================================================================
// 2. Module-Local Sequence State
// ============================================================================
const seq = {
  active: false,
  phase: "idle", // 'idle' | 'anticipation' | 'hitstop' | 'burst' | 'done'
  speed: 1.0,
  elapsedReal: 0,
  phaseElapsed: 0,
  burstTime: 0,
  impactAccum: 0,
  burstFired: false,
  audioFired: false,
  skipAudio: false,
  gain: 1.0,
  eyeSpinRad: 0,
  frozenEyes: null,
  triggerSource: "manual",
  sealLabel: "",
};

// ============================================================================
// 3. Snapshot Cloning & Lifecycle Helpers
// ============================================================================
function cloneEyeList(eyeList) {
  if (!Array.isArray(eyeList) || eyeList.length === 0) return null;
  return eyeList.map((eye) => ({
    side: eye.side,
    cx: eye.cx,
    cy: eye.cy,
    irisRadius: eye.irisRadius,
    width: eye.width,
    height: eye.height,
    angle: eye.angle,
    aspect: eye.aspect,
    openness: eye.openness,
    contour: Array.isArray(eye.contour)
      ? eye.contour.map((pt) => ({ x: pt.x, y: pt.y }))
      : [],
  }));
}

export function resetVanishState() {
  seq.active = false;
  seq.phase = "idle";
  seq.elapsedReal = 0;
  seq.phaseElapsed = 0;
  seq.burstTime = 0;
  seq.impactAccum = 0;
  seq.burstFired = false;
  seq.audioFired = false;
  seq.skipAudio = false;
  seq.gain = 1.0;
  seq.eyeSpinRad = 0;
  seq.frozenEyes = null;
  seq.triggerSource = "manual";
  seq.sealLabel = "";
}

export function isVanishing() {
  return seq.active;
}

export function getVanishPhase() {
  return seq.phase;
}

export function getVanishProgress() {
  if (!seq.active) return 0;
  const holdPerImpact = IMPACT_HOLD_SEC / lerp(1.0, seq.speed, 0.45);
  const hitStopEst = settings.hitStop ? 2 * holdPerImpact : 0;
  const totalEst =
    (ANTICIPATION_END + BURST_TOTAL_DUR) / seq.speed + hitStopEst;
  return clamp(seq.elapsedReal / Math.max(0.2, totalEst), 0, 1);
}

// ============================================================================
// 4. Start Vanish Transition
// ============================================================================
export function startVanish(options = {}) {
  const speed = clamp(settings.playbackSpeed || 1.0, 0.55, 1.85);

  prepareTransitionScene();
  runtime.speedLines = [];

  seq.frozenEyes = cloneEyeList(getLatestEyeData());

  seq.active = true;
  seq.phase = "anticipation";
  seq.speed = speed;
  seq.elapsedReal = 0;
  seq.phaseElapsed = 0;
  seq.burstTime = 0;
  seq.impactAccum = 0;
  seq.burstFired = false;
  seq.audioFired = false;
  seq.skipAudio = Boolean(options.skipAudio);
  seq.gain = options.gain ?? 1.0;
  seq.eyeSpinRad = 0;
  seq.triggerSource = options.triggerSource || "manual";
  seq.sealLabel = options.sealLabel || "";

  runtime.appState = State.VANISHING;

  const totalLockMs = Math.round(
    ((ANTICIPATION_END + BURST_TOTAL_DUR + 0.16) / speed + 0.22) * 1000,
  );
  runtime.cooldownUntil = Math.max(
    runtime.cooldownUntil || 0,
    performance.now() + totalLockMs,
  );

  // Anticipation visuals: subtle push-in zoom + black feathers detaching from shoulders
  spawnEdgeTwitchFeathers(
    clamp(Math.round((settings.featherCount || 95) * 0.44), 20, 46),
  );
  triggerCameraImpulse(1.065, 1.8, 0.002);

  const preset = getActivePreset();
  runtime.flashAlpha = 0.07;
  runtime.flashColor = preset.flashTint;
  runtime.chromaSplit = 0;

  const via = seq.sealLabel ? ` (${seq.sealLabel})` : "";
  setStatus(`Crow Genjutsu — Vanishing${via}...`, "active");
}

// ============================================================================
// 5. Internal Burst Firing (Locks Clone Cutout & Launches Murder Vortex)
// ============================================================================
function fireBurst() {
  if (seq.burstFired) return;
  seq.burstFired = true;

  // Refresh exact burst-moment snapshot & eye coords right as body shatters
  prepareTransitionScene();
  const latestEyes = cloneEyeList(getLatestEyeData());
  if (latestEyes) seq.frozenEyes = latestEyes;

  if (!seq.audioFired && !seq.skipAudio) {
    seq.audioFired = true;
    playVanishSfx({ gain: seq.gain });
  }

  spawnAnimeVanishBurst();
  if (!runtime.webcamActive || runtime.hasRealMask) {
    alignCrowsToDissolve("vanish", DISSOLVE_DUR, DISSOLVE_START);
  }

  const isManga = getActivePreset().id === "manga";
  triggerCameraImpulse(
    isManga ? 1.12 : 1.095,
    isManga ? 18 : 9.5,
    isManga ? 0.014 : 0.006,
  );

  if (settings.hitStop && runtime.impactFrames > 0) {
    seq.phase = "hitstop";
    seq.phaseElapsed = 0;
    seq.impactAccum = 0;
  } else {
    seq.phase = "burst";
    seq.phaseElapsed = 0;
    seq.burstTime = 0;
  }
}

function drawCinematicHitStopFrame(frameIdx) {
  const preset = getActivePreset();
  if (preset.id === "manga") {
    drawMangaImpactFrame(ctx, frameIdx, 1.0);
    return;
  }

  // Shippuden / Tsukuyomi sakuga impact frame: deep desaturated room, dark clone
  // silhouette rimmed in crimson chakra, and blazing Mangekyo horizontal flare!
  const accentFrame = frameIdx % 2 === 0;
  drawGradedBackground(ctx, buf.staticBg.canvas, 0.96);
  drawDynamicRoomShadow(ctx, 0.9);
  drawGenjutsuLight(ctx, 1.0);

  if (accentFrame) {
    // Crimson silhouette rim flash behind subject
    const fx = buf.fx.ctx;
    fx.save();
    fx.clearRect(0, 0, W, H);
    fx.drawImage(buf.person.canvas, 0, 0, W, H);
    fx.globalCompositeOperation = "source-in";
    fx.fillStyle = preset.id === "tsukuyomi" ? "#ff2440" : "#120307";
    fx.fillRect(0, 0, W, H);
    fx.restore();

    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.drawImage(buf.fx.canvas, 0, 0, W, H);
    ctx.restore();
  } else {
    ctx.drawImage(buf.person.canvas, 0, 0, W, H);
  }

  updateAndDrawEdgeTwitchFeathers(ctx, 0.001, 1.0);

  if (seq.frozenEyes) {
    drawSharinganEyes(ctx, seq.frozenEyes, 1.0, seq.eyeSpinRad, {
      flare: 1.0,
    });
  }
}

// ============================================================================
// 6. Main Per-Frame Update & Composite Renderer
// ============================================================================
export function updateAndRenderVanish(
  dtSec,
  nowMs = performance.now(),
  timeSec = nowMs * 0.001,
) {
  if (!seq.active) return false;

  const dt = clamp(dtSec, 0.001, 0.05);
  const scaledDt = dt * seq.speed;
  const preset = getActivePreset();

  seq.elapsedReal += dt;
  seq.phaseElapsed += dt;

  stepCameraRig(dt);

  const antDur = ANTICIPATION_END / seq.speed;
  const burstDur = BURST_TOTAL_DUR / seq.speed;
  const holdPerImpact = IMPACT_HOLD_SEC / lerp(1.0, seq.speed, 0.45);

  // --------------------------------------------------------------------------
  // BEAT 1: Live Anticipation (Sharingan Glare + Zoom Push + Edge Feathers)
  // --------------------------------------------------------------------------
  if (seq.phase === "anticipation") {
    const t = clamp(seq.phaseElapsed / Math.max(0.05, antDur), 0, 1);

    const remainingWall = Math.max(0, antDur - seq.phaseElapsed);
    if (!seq.audioFired && !seq.skipAudio && remainingWall <= AUDIO_LEAD_SEC) {
      seq.audioFired = true;
      playVanishSfx({ gain: seq.gain });
    }

    // Keep tracking live person & eyes during anticipation so motion feels fluid
    updatePersonCutout(buf.frame.canvas, buf.person);
    if (runtime.frameCount % 3 === 0) sampleSilhouette();
    const liveEyes = getLatestEyeData();
    if (liveEyes && liveEyes.length) {
      seq.frozenEyes = cloneEyeList(liveEyes);
    }

    const spinVel = lerp(3.4, 19.5, easeInCubic(t));
    seq.eyeSpinRad += spinVel * dt;

    if (t > 0.52) {
      runtime.shakeAmp = Math.max(
        runtime.shakeAmp,
        invLerp(0.52, 1.0, t) * 4.8,
      );
      runtime.camTargetZoom = settings.impactZoom ? lerp(1.06, 1.095, t) : 1;
    }

    const monoAmt = lerp(0.04, 0.58, easeInCubic(t));
    const shadowAmt = lerp(0.06, 0.46, easeInCubic(t));
    const vigAmt = lerp(0.08, 0.62, easeOutCubic(t));

    ctx.clearRect(0, 0, W, H);
    const pushed = applyCameraTransform(ctx, timeSec);

    if (!runtime.webcamActive || runtime.hasRealMask) {
      drawGradedBackground(ctx, buf.staticBg.canvas, monoAmt);
      drawDynamicRoomShadow(ctx, shadowAmt);
      ctx.drawImage(buf.person.canvas, 0, 0, W, H);
    } else {
      drawGradedBackground(ctx, buf.frame.canvas, monoAmt * 0.65);
    }

    // Screen-blended Tsukuyomi crimson aura rising around torso
    if (t > 0.36) {
      drawGenjutsuLight(ctx, invLerp(0.36, 1.0, t) * 0.95);
    }

    updateAndDrawEdgeTwitchFeathers(ctx, scaledDt, 1.0);

    const eyeIntensity = smoothstep(0.0, 0.2, t);
    const eyeFlare = clamp(Math.pow(t, 1.35) * 0.96, 0, 0.94);
    drawSharinganEyes(ctx, seq.frozenEyes, eyeIntensity, seq.eyeSpinRad, {
      flare: eyeFlare,
    });

    endCameraTransform(ctx, pushed);

    drawVignetteAndFlash(ctx, vigAmt, runtime.flashAlpha, runtime.flashColor);

    if (seq.phaseElapsed >= antDur) {
      fireBurst();
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // BEAT 2: Sakuga Hit-Stop Impact Frames
  // --------------------------------------------------------------------------
  if (seq.phase === "hitstop") {
    const frameIdx = Math.max(0, runtime.impactTotal - runtime.impactFrames);

    ctx.clearRect(0, 0, W, H);
    const pushed = applyCameraTransform(ctx, timeSec);
    drawCinematicHitStopFrame(frameIdx);
    endCameraTransform(ctx, pushed);

    drawVignetteAndFlash(ctx, 0.65, 0.22, preset.flashTint);

    seq.impactAccum += dt;
    if (seq.impactAccum >= holdPerImpact) {
      seq.impactAccum = 0;
      runtime.impactFrames = Math.max(0, runtime.impactFrames - 1);
      if (runtime.impactFrames <= 0) {
        seq.phase = "burst";
        seq.phaseElapsed = 0;
        seq.burstTime = 0;
        runtime.flashAlpha = Math.max(
          runtime.flashAlpha,
          preset.id === "manga" ? 0.54 : 0.34,
        );
        runtime.chromaSplit = Math.max(
          runtime.chromaSplit,
          preset.chromaticSplit || 5,
        );
      }
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // BEATS 3 & 4: Karasu Bunshin Fracture -> Helical Murder Vortex -> Clean Room
  // --------------------------------------------------------------------------
  seq.burstTime += scaledDt;
  const bt = seq.burstTime;
  const bNorm = clamp(bt / BURST_TOTAL_DUR, 0, 1);

  const rawDissolve = invLerp(
    DISSOLVE_START,
    DISSOLVE_START + DISSOLVE_DUR,
    bt,
  );
  const curvedDissolve = clamp(
    smoothstep(0, 1, rawDissolve) * 0.65 + easeInCubic(rawDissolve) * 0.35,
    0,
    1,
  );
  const dissolveP =
    settings.animeOnTwos && curvedDissolve > 0.03 && curvedDissolve < 0.96
      ? Math.floor(curvedDissolve * 28) / 28
      : curvedDissolve;

  if (bNorm > 0.26) {
    const settleT = invLerp(0.26, 0.88, bNorm);
    runtime.camTargetZoom = settings.impactZoom
      ? lerp(preset.id === "manga" ? 1.12 : 1.095, 1.0, easeOutCubic(settleT))
      : 1;
  }

  const monoAmt = (1 - smoothstep(0.24, 0.82, bNorm)) * 0.86;
  const shadowAmt = (1 - smoothstep(0.2, 0.78, bNorm)) * 0.82;
  const speedAlpha = (1 - smoothstep(0.06, 0.52, bNorm)) * 0.72;
  const vigAmt = lerp(0.7, 0.0, smoothstep(0.26, 0.86, bNorm));

  updateCrows(scaledDt);
  seq.eyeSpinRad += lerp(18.5, 5.5, clamp(bNorm * 1.4, 0, 1)) * dt;

  if (bNorm > 0.55) {
    maybeSpawnAmbientFeather(nowMs);
  }

  ctx.clearRect(0, 0, W, H);
  const pushed = applyCameraTransform(ctx, timeSec);

  drawGradedBackground(ctx, buf.staticBg.canvas, monoAmt);
  drawDynamicRoomShadow(ctx, shadowAmt);
  drawGenjutsuLight(ctx, 1 - smoothstep(0.06, 0.58, bNorm));

  if (speedAlpha > 0.01) {
    drawSpeedLines(ctx, speedAlpha, timeSec, bNorm * 1.35);
  }

  drawCrowLayer(ctx, "back");
  updateAndDrawSplats(ctx, scaledDt);

  if (dissolveP < 0.995) {
    if (runtime.webcamActive && !runtime.hasRealMask) {
      ctx.save();
      ctx.globalAlpha = 1 - dissolveP;
      ctx.drawImage(buf.snapshot.canvas, 0, 0, W, H);
      ctx.restore();
    } else {
      const shredded = buildDissolvedPerson(dissolveP, "vanish", timeSec);
      ctx.drawImage(shredded, 0, 0, W, H);
      drawDissolveMist(ctx, dissolveP, timeSec, "vanish");
    }
  }

  // Keep Itachi's Mangekyo / Sharingan burning inside the head until the face fractures
  const eyeRemain = 1 - smoothstep(0.46, 0.82, dissolveP);
  if (eyeRemain > 0.03 && seq.frozenEyes) {
    drawSharinganEyes(ctx, seq.frozenEyes, eyeRemain, seq.eyeSpinRad, {
      flare: eyeRemain * 0.9,
    });
  }

  updateAndDrawEdgeTwitchFeathers(
    ctx,
    scaledDt,
    1 - smoothstep(0.35, 0.78, bNorm),
  );

  updateAndDrawSmokes(ctx, scaledDt, timeSec, "vanish");
  drawCrowLayer(ctx, "mid");
  drawCrowLayer(ctx, "front");
  updateAndDrawFeathers(ctx, scaledDt, timeSec);
  updateAndDrawEmbers(ctx, scaledDt, timeSec);

  endCameraTransform(ctx, pushed);

  if (runtime.chromaSplit >= 0.9) {
    buf.fx.ctx.clearRect(0, 0, W, H);
    buf.fx.ctx.drawImage(ctx.canvas, 0, 0);
    drawChromaticSplit(ctx, buf.fx.canvas, runtime.chromaSplit);
  }

  drawVignetteAndFlash(ctx, vigAmt, runtime.flashAlpha, runtime.flashColor);

  if (bt >= BURST_TOTAL_DUR && seq.phaseElapsed >= burstDur * 0.96) {
    seq.active = false;
    seq.phase = "done";
    seq.frozenEyes = null;
    runtime.camTargetZoom = 1.0;
    runtime.appState = State.INVISIBLE;

    setStatus(
      "Vanished — Empty room active (Seal or Space to reappear)",
      "ready",
    );
    return true;
  }

  return false;
}

// ============================================================================
// 7. Clean Empty Room Idle Renderer (Used while away in State.INVISIBLE)
// ============================================================================
export function renderInvisibleIdle(
  dtSec,
  nowMs = performance.now(),
  timeSec = nowMs * 0.001,
) {
  const dt = clamp(dtSec, 0.001, 0.05);
  stepCameraRig(dt);
  updateCrows(dt * clamp(settings.playbackSpeed || 1.0, 0.65, 1.5));
  maybeSpawnAmbientFeather(nowMs);

  ctx.clearRect(0, 0, W, H);
  const pushed = applyCameraTransform(ctx, timeSec);

  ctx.drawImage(buf.staticBg.canvas, 0, 0, W, H);

  drawCrowLayer(ctx, "back");
  updateAndDrawSmokes(ctx, dt, timeSec, "vanish");
  drawCrowLayer(ctx, "mid");
  drawCrowLayer(ctx, "front");
  updateAndDrawFeathers(ctx, dt, timeSec);
  updateAndDrawEmbers(ctx, dt, timeSec);

  endCameraTransform(ctx, pushed);

  if (runtime.flashAlpha > 0.01) {
    drawVignetteAndFlash(ctx, 0, runtime.flashAlpha, runtime.flashColor);
  }
}
