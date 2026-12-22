/* ============================================================================
   Itachi Crow Genjutsu — Anime Virtual Cam
   File 10/11: reappear.js
   Unified 4-Beat Shippuden Crow Tornado Reappear Choreography (~3.75s @ 1.0x):
   - Beat 1 (Vortex Gather, 1.72s): 4 off-screen crow streams pour into a
     tightening counter-rotating crow tornado; dark feathered core rebuilds
     center-outward & Itachi's Mangekyo Sharingan ignites inside the flock
   - Beat 2 (Body-Lock Sakuga Impact, ~0.09s): Crisp Tsukuyomi/Manga lock-in
     flash & camera recoil right as the crow silhouette solidifies
   - Beat 3 (Materialize & Lens Peel-Past, 0.68s): Outer plumage frays lock
     into live video while foreground hero crows sweep past the camera lens
   - Beat 4 (Settle): Zoom, crimson grade, room shadow & Sharingan smoothly
     unwind into State.VISIBLE with lingering black feathers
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

import { playReappearSfx } from "./audio.js";
import { updatePersonCutout, getLatestEyeData } from "./media.js";

import {
  prepareTransitionScene,
  sampleSilhouette,
  alignCrowsToDissolve,
  spawnAnimeAppearSwarm,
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
// 1. Choreography Timing Constants (~3.75s Total @ 1.0x Playback Speed)
// ============================================================================
const GATHER_DUR = 1.72; // Beat 1: swirling counter-rotating crow tornado
const AUDIO_LEAD_SEC = 0.54; // Fires SFX 0.54s before lock so swell peaks on lock
const IMPACT_HOLD_SEC = 0.048; // Hold per sakuga impact frame (~0.09s)
const RECONSTRUCT_START = 0.44; // Pure crows swirl first before dark core forms
const RECONSTRUCT_LOCK = 0.7; // Dissolve progress reached at body-lock impact
const SOLIDIFY_DUR = 0.68; // Post-lock duration to resolve core -> full live body
const POST_LOCK_DUR = 1.88; // Beats 3+4 total after hit-stop

const REAPPEARING_STATE = State.REAPPEARING ?? State.APPEARING ?? "APPEARING";

// ============================================================================
// 2. Module-Local Sequence State
// ============================================================================
const seq = {
  active: false,
  phase: "idle", // 'idle' | 'gather' | 'hitstop' | 'materialize' | 'done'
  speed: 1.0,
  elapsedReal: 0,
  phaseElapsed: 0,
  simTime: 0,
  postTime: 0,
  impactAccum: 0,
  lockFired: false,
  audioFired: false,
  skipAudio: false,
  gain: 1.0,
  eyeSpinRad: 0,
  triggerSource: "manual",
  sealLabel: "",
};

// ============================================================================
// 3. Lifecycle & Telemetry Helpers
// ============================================================================
export function resetReappearState() {
  seq.active = false;
  seq.phase = "idle";
  seq.elapsedReal = 0;
  seq.phaseElapsed = 0;
  seq.simTime = 0;
  seq.postTime = 0;
  seq.impactAccum = 0;
  seq.lockFired = false;
  seq.audioFired = false;
  seq.skipAudio = false;
  seq.gain = 1.0;
  seq.eyeSpinRad = 0;
  seq.triggerSource = "manual";
  seq.sealLabel = "";
}

export function isReappearing() {
  return seq.active;
}

export function getReappearPhase() {
  return seq.phase;
}

export function getReappearProgress() {
  if (!seq.active) return 0;
  const totalEst =
    (GATHER_DUR + POST_LOCK_DUR) / seq.speed +
    (settings.hitStop ? runtime.impactTotal * IMPACT_HOLD_SEC : 0);
  return clamp(seq.elapsedReal / Math.max(0.2, totalEst), 0, 1);
}

// ============================================================================
// 4. Start Reappear Transition
// ============================================================================
export function startReappear(options = {}) {
  const speed = clamp(settings.playbackSpeed || 1.0, 0.55, 1.85);
  const comingFromVisible = runtime.appState === State.VISIBLE;

  if (options.refreshBg || comingFromVisible) {
    prepareTransitionScene();
  } else {
    updatePersonCutout(buf.frame.canvas, buf.person);
    sampleSilhouette();
  }

  runtime.edgeTwitchFeathers = [];

  seq.active = true;
  seq.phase = "gather";
  seq.speed = speed;
  seq.elapsedReal = 0;
  seq.phaseElapsed = 0;
  seq.simTime = 0;
  seq.postTime = 0;
  seq.impactAccum = 0;
  seq.lockFired = false;
  seq.audioFired = false;
  seq.skipAudio = Boolean(options.skipAudio);
  seq.gain = options.gain ?? 1.0;
  seq.eyeSpinRad = 0;
  seq.triggerSource = options.triggerSource || "manual";
  seq.sealLabel = options.sealLabel || "";

  runtime.appState = REAPPEARING_STATE;

  const totalLockMs = Math.round(
    ((GATHER_DUR + POST_LOCK_DUR + 0.16) / speed + 0.22) * 1000,
  );
  runtime.cooldownUntil = Math.max(
    runtime.cooldownUntil || 0,
    performance.now() + totalLockMs,
  );

  spawnAnimeAppearSwarm();
  if (!runtime.webcamActive || runtime.hasRealMask) {
    alignCrowsToDissolve("appear", GATHER_DUR);
  }

  triggerCameraImpulse(1.035, 1.8, 0.002);

  const preset = getActivePreset();
  runtime.flashAlpha = 0.05;
  runtime.flashColor = preset.flashTint;
  runtime.chromaSplit = 0;

  const via = seq.sealLabel ? ` (${seq.sealLabel})` : "";
  setStatus(`Crow Genjutsu — Reappearing${via}...`, "active");
}

// ============================================================================
// 5. Internal Body-Lock Firing (Beat 1 -> Beat 2 / Beat 3 Boundary)
// ============================================================================
function fireBodyLock() {
  if (seq.lockFired) return;
  seq.lockFired = true;

  if (!seq.audioFired && !seq.skipAudio) {
    seq.audioFired = true;
    playReappearSfx({ gain: seq.gain });
  }

  const preset = getActivePreset();
  const isManga = preset.id === "manga";

  triggerCameraImpulse(
    isManga ? 1.115 : 1.09,
    isManga ? 16 : 8.5,
    isManga ? 0.012 : 0.005,
  );
  runtime.flashAlpha = Math.max(
    runtime.flashAlpha,
    isManga ? 0.54 : 0.32,
  );
  runtime.flashColor = preset.flashTint;
  runtime.chromaSplit = Math.max(
    runtime.chromaSplit,
    preset.chromaticSplit || 4.5,
  );

  if (settings.hitStop && runtime.impactTotal > 0) {
    runtime.impactFrames = runtime.impactTotal;
    seq.phase = "hitstop";
    seq.phaseElapsed = 0;
    seq.impactAccum = 0;
  } else {
    seq.phase = "materialize";
    seq.phaseElapsed = 0;
    seq.postTime = 0;
  }
}

// ============================================================================
// 6. Main Per-Frame Update & Composite Renderer
// ============================================================================
export function updateAndRenderReappear(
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

  updatePersonCutout(buf.frame.canvas, buf.person);
  const liveEyes = getLatestEyeData();

  const holdPerImpact = IMPACT_HOLD_SEC / lerp(1.0, seq.speed, 0.45);
  const postDurWall = POST_LOCK_DUR / seq.speed;

  // --------------------------------------------------------------------------
  // BEAT 1: Inward Crow Tornado Vortex Gather & Emerging Feathered Core
  // --------------------------------------------------------------------------
  if (seq.phase === "gather") {
    seq.simTime += scaledDt;
    const t = clamp(seq.simTime / GATHER_DUR, 0, 1);

    const remainingWall = Math.max(0, (GATHER_DUR - seq.simTime) / seq.speed);
    if (!seq.audioFired && !seq.skipAudio && remainingWall <= AUDIO_LEAD_SEC) {
      seq.audioFired = true;
      playReappearSfx({ gain: seq.gain });
    }

    if (settings.impactZoom) {
      runtime.camTargetZoom = lerp(1.035, 1.09, easeInCubic(t));
    }
    if (t > 0.58) {
      runtime.shakeAmp = Math.max(
        runtime.shakeAmp,
        invLerp(0.58, 1.0, t) * 5.2,
      );
    }

    const rawCore = invLerp(RECONSTRUCT_START, GATHER_DUR, seq.simTime);
    const coreP = clamp(
      lerp(smoothstep(0, 1, rawCore), easeOutCubic(rawCore), 0.35) *
        RECONSTRUCT_LOCK,
      0,
      RECONSTRUCT_LOCK,
    );
    const dissolveP =
      settings.animeOnTwos && coreP > 0.03
        ? Math.floor(coreP * 28) / 28
        : coreP;

    seq.eyeSpinRad += lerp(5.0, 18.0, easeInCubic(t)) * dt;

    const monoAmt = lerp(0.06, 0.78, easeInCubic(t));
    const shadowAmt = lerp(0.08, 0.82, easeOutCubic(t));
    const speedAlpha = lerp(0.08, 0.64, easeInCubic(t));
    const vigAmt = lerp(0.08, 0.7, easeOutCubic(t));

    updateCrows(scaledDt);

    ctx.clearRect(0, 0, W, H);
    const pushed = applyCameraTransform(ctx, timeSec);

    drawGradedBackground(ctx, buf.staticBg.canvas, monoAmt);
    drawDynamicRoomShadow(ctx, shadowAmt);

    if (speedAlpha > 0.01) {
      drawSpeedLines(ctx, speedAlpha, timeSec, (1 - t) * 1.15);
    }

    drawCrowLayer(ctx, "back");
    updateAndDrawSplats(ctx, scaledDt);

    if (dissolveP > 0.01) {
      if (runtime.webcamActive && !runtime.hasRealMask) {
        ctx.save();
        ctx.globalAlpha = dissolveP * 0.85;
        ctx.drawImage(buf.frame.canvas, 0, 0, W, H);
        ctx.restore();
      } else {
        const emerging = buildDissolvedPerson(dissolveP, "appear", timeSec);
        ctx.drawImage(emerging, 0, 0, W, H);
        drawDissolveMist(ctx, dissolveP, timeSec, "appear");
      }
    }

    if (t > 0.48) {
      drawGenjutsuLight(ctx, invLerp(0.48, 1.0, t));
    }

    // Itachi's Mangekyo Sharingan gleams crimson inside the swirling crow mass!
    const eyeEmergence = smoothstep(0.56, 0.95, t);
    if (eyeEmergence > 0.04 && liveEyes) {
      drawSharinganEyes(ctx, liveEyes, eyeEmergence, seq.eyeSpinRad, {
        flare: eyeEmergence * 0.86,
      });
    }

    updateAndDrawSmokes(ctx, scaledDt, timeSec, "appear");
    drawCrowLayer(ctx, "mid");
    drawCrowLayer(ctx, "front");
    updateAndDrawFeathers(ctx, scaledDt, timeSec);
    updateAndDrawEmbers(ctx, scaledDt, timeSec);

    endCameraTransform(ctx, pushed);

    drawVignetteAndFlash(ctx, vigAmt, runtime.flashAlpha, runtime.flashColor);

    if (seq.simTime >= GATHER_DUR) {
      fireBodyLock();
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // BEAT 2: Body-Lock Sakuga Hit-Stop Impact Frames
  // --------------------------------------------------------------------------
  if (seq.phase === "hitstop") {
    const frameIdx = Math.max(0, runtime.impactTotal - runtime.impactFrames);

    ctx.clearRect(0, 0, W, H);
    const pushed = applyCameraTransform(ctx, timeSec);
    if (preset.id === "manga") {
      drawMangaImpactFrame(ctx, frameIdx, 1.0);
    } else {
      drawGradedBackground(ctx, buf.staticBg.canvas, 0.92);
      drawDynamicRoomShadow(ctx, 0.88);
      drawGenjutsuLight(ctx, 1.0);
      drawCrowLayer(ctx, "back");
      ctx.drawImage(buf.person.canvas, 0, 0, W, H);
      if (liveEyes) {
        drawSharinganEyes(ctx, liveEyes, 1.0, seq.eyeSpinRad, { flare: 1.0 });
      }
      drawCrowLayer(ctx, "mid");
      drawCrowLayer(ctx, "front");
    }
    endCameraTransform(ctx, pushed);

    drawVignetteAndFlash(ctx, 0.65, 0.2, preset.flashTint);

    seq.impactAccum += dt;
    if (seq.impactAccum >= holdPerImpact) {
      seq.impactAccum = 0;
      runtime.impactFrames = Math.max(0, runtime.impactFrames - 1);
      if (runtime.impactFrames <= 0) {
        seq.phase = "materialize";
        seq.phaseElapsed = 0;
        seq.postTime = 0;
        runtime.flashAlpha = Math.max(
          runtime.flashAlpha,
          preset.id === "manga" ? 0.5 : 0.28,
        );
        runtime.chromaSplit = Math.max(
          runtime.chromaSplit,
          preset.chromaticSplit || 4.5,
        );
      }
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // BEATS 3 & 4: Full Materialize, Lens Peel-Past Crows & Live-Cam Settle
  // --------------------------------------------------------------------------
  seq.postTime += scaledDt;
  const pt = seq.postTime;
  const pNorm = clamp(pt / POST_LOCK_DUR, 0, 1);

  const solidT = clamp(pt / SOLIDIFY_DUR, 0, 1);
  const rawDissolve = lerp(
    RECONSTRUCT_LOCK,
    1.0,
    lerp(smoothstep(0, 1, solidT), easeOutCubic(solidT), 0.35),
  );
  const dissolveP =
    settings.animeOnTwos && rawDissolve < 0.96
      ? Math.floor(rawDissolve * 28) / 28
      : rawDissolve;

  const liveBlend = smoothstep(0.38, 0.88, pNorm);

  if (pNorm > 0.14) {
    const settleT = invLerp(0.14, 0.88, pNorm);
    runtime.camTargetZoom = settings.impactZoom
      ? lerp(preset.id === "manga" ? 1.115 : 1.09, 1.0, easeOutCubic(settleT))
      : 1;
  }

  const monoAmt = (1 - smoothstep(0.1, 0.78, pNorm)) * 0.82;
  const shadowAmt = (1 - smoothstep(0.08, 0.72, pNorm)) * 0.76;
  const speedAlpha = (1 - smoothstep(0.05, 0.45, pNorm)) * 0.62;
  const vigAmt = lerp(0.68, 0.0, smoothstep(0.18, 0.86, pNorm));

  updateCrows(scaledDt);
  seq.eyeSpinRad += lerp(17.5, 4.0, clamp(pNorm * 1.35, 0, 1)) * dt;

  if (pNorm > 0.58) {
    maybeSpawnAmbientFeather(nowMs);
  }

  ctx.clearRect(0, 0, W, H);
  const pushed = applyCameraTransform(ctx, timeSec);

  drawGradedBackground(ctx, buf.staticBg.canvas, monoAmt);
  drawDynamicRoomShadow(ctx, shadowAmt);
  drawGenjutsuLight(ctx, 1 - smoothstep(0.05, 0.52, pNorm));

  if (speedAlpha > 0.01) {
    drawSpeedLines(ctx, speedAlpha, timeSec, pNorm * 0.95);
  }

  drawCrowLayer(ctx, "back");
  updateAndDrawSplats(ctx, scaledDt);

  if (liveBlend < 0.995) {
    if (runtime.webcamActive && !runtime.hasRealMask) {
      ctx.save();
      ctx.globalAlpha = dissolveP;
      ctx.drawImage(buf.frame.canvas, 0, 0, W, H);
      ctx.restore();
    } else if (dissolveP >= 0.995) {
      ctx.drawImage(buf.person.canvas, 0, 0, W, H);
    } else {
      const rebuilding = buildDissolvedPerson(dissolveP, "appear", timeSec);
      ctx.drawImage(rebuilding, 0, 0, W, H);
      drawDissolveMist(ctx, dissolveP, timeSec, "appear");
    }
  }

  if (liveBlend > 0.005) {
    ctx.save();
    ctx.globalAlpha = liveBlend;
    ctx.drawImage(buf.frame.canvas, 0, 0, W, H);
    ctx.restore();
  }

  const flareDecay = 1 - smoothstep(0.14, 0.78, pNorm);
  const baseEyeAlpha =
    settings.eyeStyle === "off" ? 0 : lerp(1.0, 0.85, liveBlend);
  if (baseEyeAlpha > 0.02 && liveEyes) {
    drawSharinganEyes(ctx, liveEyes, baseEyeAlpha, seq.eyeSpinRad, {
      flare: flareDecay * 0.92,
    });
  }

  updateAndDrawSmokes(ctx, scaledDt, timeSec, "appear");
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

  if (pt >= POST_LOCK_DUR && seq.phaseElapsed >= postDurWall * 0.96) {
    seq.active = false;
    seq.phase = "done";
    runtime.camTargetZoom = 1.0;
    runtime.appState = State.VISIBLE;

    setStatus(
      runtime.webcamActive
        ? "Visible — Live camera active (Seal or Space to vanish)"
        : "Visible — Demo Mode active (Seal or Space to vanish)",
      "ready",
    );
    return true;
  }

  return false;
}
