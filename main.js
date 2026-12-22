/* ============================================================================
   Itachi Crow Genjutsu — Anime Virtual Cam
   File 11/11: main.js
   Master Orchestrator & Studio Runtime Controller:
   - Unified 60 FPS requestAnimationFrame loop with tab-switch dt guard & FPS meter
   - State-driven rendering: VISIBLE / VANISHING / INVISIBLE / APPEARING
   - Seal-triggered & Flurry-triggered Sharingan/Mangekyo eye tracking
   - Complete bindings for all Primary Bar & 4-Card Studio Panel controls
   - Drag-and-drop vanish/reappear MP3 loader + autoplay-safe Web Audio unlock
   - OBS clean mode (?obs=1 URL flag + H / O hotkeys), fullscreen & shortcuts
   - Idle sprite cache pre-warm & window.__crowGenjutsu scripting handle
   ============================================================================ */

import {
  W,
  H,
  State,
  PRESET_ORDER,
  EYE_STYLE_ORDER,
  EYE_STYLE_LABELS,
  FLIGHT_STYLE_ORDER,
  FLIGHT_STYLE_LABELS,
  SEAL_MODE_HINTS,
  dom,
  buf,
  ctx,
  settings,
  runtime,
  getActivePreset,
  clamp,
  lerp,
  saveSettings,
  resetSettings,
  syncDomFromSettings,
  updatePrimaryButton,
  showObsHint,
  setDrawerOpen,
  setStatus,
  showToast,
} from "./config.js";

import {
  CROW_POSES,
  FEATHER_TYPES,
  SMOKE_VARIANTS,
  SPLAT_VARIANTS,
  initSprites,
  ensureSpritesForPreset,
  getCrowSprite,
  getFlapFrameFromPhase,
  getSmokeSprite,
  getSplatSprite,
  getFeatherSprite,
  getEyeSprite,
  getCrowReflectionSprite,
  getHalftonePattern,
} from "./sprites.js";

import {
  initAudio,
  unlockAudio,
  syncAudioParams,
  refreshSfxTrimUI,
  loadSfxFromFile,
  setSoundEnabled,
  previewSfx,
  playSealChime,
  stopAllSfx,
  getAudioStatus,
} from "./audio.js";

import {
  resetSealState,
  clearSealOverlay,
  updateHandSeals,
  renderSealOverlay,
} from "./seals.js";

import {
  initMedia,
  startWebcam,
  switchCamera,
  captureLiveFrame,
  stepVisionAI,
  getLatestEyeData,
  flipManualBgHorizontal,
  cancelBgCountdown,
  captureEmptyBgWithCountdown,
  captureEmptyBgNow,
  clearManualBg,
  isCapturingBg,
} from "./media.js";

import {
  resetCameraRig,
  stepCameraRig,
  applyCameraTransform,
  endCameraTransform,
  clearVfxPools,
  spawnCrowFlurry,
  updateCrows,
  drawCrowLayer,
  updateAndDrawSmokes,
  updateAndDrawFeathers,
  updateAndDrawEmbers,
  drawSharinganEyes,
  drawVignetteAndFlash,
  renderMainCanvasFallback,
} from "./animations.js";

import {
  resetVanishState,
  isVanishing,
  getVanishProgress,
  startVanish,
  updateAndRenderVanish,
  renderInvisibleIdle,
} from "./vanish.js";

import {
  resetReappearState,
  isReappearing,
  getReappearProgress,
  startReappear,
  updateAndRenderReappear,
} from "./reappear.js";

// ============================================================================
// 1. Runtime Loop Telemetry & State
// ============================================================================
let rafId = null;
let lastFrameMs = 0;
let idleEyeSpinRad = 0;
let idleEyeAlpha = 0;
let flurryEyeBoost = 0;
let fpsAccumTime = 0;
let fpsFrameCount = 0;
let fpsValue = 60;
let lastLoopErrorLogMs = 0;
let lastButtonSyncState = "";
let booted = false;

// ============================================================================
// 2. UI State Synchronization
// ============================================================================
function setBodyStateAttrs() {
  const st = String(runtime.appState || State.VISIBLE).toLowerCase();
  document.body.dataset.state = st;
  document.body.classList.toggle("obs-mode", Boolean(runtime.obsMode));
  document.body.classList.toggle(
    "is-invisible",
    runtime.appState === State.INVISIBLE,
  );
  document.body.classList.toggle(
    "is-transitioning",
    isVanishing() || isReappearing(),
  );
}

function syncActionButtons() {
  const st = runtime.appState;
  const busy = isVanishing() || isReappearing();
  const sig = `${st}|${busy}|${runtime.obsMode}|${settings.soundEnabled}`;
  if (sig === lastButtonSyncState) return;
  lastButtonSyncState = sig;

  updatePrimaryButton();
  if (dom.triggerBtn) {
    dom.triggerBtn.disabled = busy;
  }
  if (dom.flurryBtn) {
    dom.flurryBtn.disabled = busy || st === State.INVISIBLE;
  }
  if (dom.obsBtn) {
    dom.obsBtn.classList.toggle("toggled", Boolean(runtime.obsMode));
  }
  if (dom.soundBtn) {
    dom.soundBtn.textContent = `Sound: ${settings.soundEnabled ? "On" : "Off"}`;
    dom.soundBtn.classList.toggle("toggled", Boolean(settings.soundEnabled));
  }

  setBodyStateAttrs();
}

function syncAllUI() {
  syncDomFromSettings();
  refreshSfxTrimUI();
  lastButtonSyncState = "";
  syncActionButtons();
}

// ============================================================================
// 3. Core Transition & Genjutsu Actions
// ============================================================================
export async function triggerVanish(opts = {}) {
  if (isVanishing() || isReappearing()) return false;
  if (runtime.appState === State.INVISIBLE && !opts.force) return false;

  if (isCapturingBg()) cancelBgCountdown();
  if (settings.soundEnabled) await unlockAudio();

  idleEyeAlpha = 0;
  flurryEyeBoost = 0;
  resetReappearState();
  startVanish(opts);
  syncActionButtons();
  return true;
}

export async function triggerReappear(opts = {}) {
  if (isVanishing() || isReappearing()) return false;
  if (runtime.appState === State.VISIBLE && !opts.force) return false;

  if (isCapturingBg()) cancelBgCountdown();
  if (settings.soundEnabled) await unlockAudio();

  flurryEyeBoost = 0;
  resetVanishState();
  startReappear(opts);
  syncActionButtons();
  return true;
}

export function triggerToggle(opts = {}) {
  if (isVanishing() || isReappearing()) return false;
  return runtime.appState === State.INVISIBLE
    ? triggerReappear(opts)
    : triggerVanish(opts);
}

export async function triggerCrowFlurry() {
  if (isVanishing() || isReappearing()) return false;
  if (runtime.appState === State.INVISIBLE) {
    return triggerReappear({ triggerSource: "flurry" });
  }
  if (settings.soundEnabled) {
    await unlockAudio();
    playSealChime(0.95);
  }
  spawnCrowFlurry();
  flurryEyeBoost = 1.0;
  showToast("Karasu Genjutsu — Crow Flurry!");
  return true;
}

export function handleResetScene(opts = {}) {
  cancelBgCountdown();
  stopAllSfx(0.18);
  resetVanishState();
  resetReappearState();
  clearVfxPools();
  resetSealState();
  resetCameraRig();
  idleEyeAlpha = 0;
  flurryEyeBoost = 0;

  runtime.cooldownUntil = 0;
  runtime.appState = State.VISIBLE;

  syncActionButtons();
  setStatus(
    runtime.webcamActive
      ? "Visible — Live camera active (Seal or Space to vanish)"
      : "Visible — Demo Mode active (Seal or Space to vanish)",
    "ready",
  );
  if (!opts.silent) showToast("Scene reset to live view.");
}

function handleSealTrigger(payload) {
  if (!payload || isCapturingBg()) return;
  if (isVanishing() || isReappearing()) return;

  if (settings.soundEnabled) {
    playSealChime(payload.confidence);
  }

  const opts = {
    triggerSource: "seal",
    sealLabel: payload.label,
  };

  let fired = false;
  if (payload.action === "vanish") {
    if (runtime.appState === State.VISIBLE) {
      triggerVanish(opts);
      fired = true;
    }
  } else if (payload.action === "appear") {
    if (runtime.appState === State.INVISIBLE) {
      triggerReappear(opts);
      fired = true;
    }
  } else {
    triggerToggle(opts);
    fired = true;
  }

  if (fired) {
    runtime.cooldownUntil = Math.max(
      runtime.cooldownUntil || 0,
      performance.now() + (settings.sealCooldownSec || 1.0) * 1000,
    );
  }
}

// ============================================================================
// 4. Live Idle Renderer (VISIBLE State + Crow Flurry + Reappear Tails)
// ============================================================================
function renderVisibleLive(dtSec, nowMs, timeSec) {
  const dt = clamp(dtSec, 0.001, 0.05);
  stepCameraRig(dt);

  if (flurryEyeBoost > 0) {
    flurryEyeBoost = Math.max(0, flurryEyeBoost - dt * 0.52);
  }

  const hasResidualVfx =
    runtime.crows.length > 0 ||
    runtime.smokes.length > 0 ||
    runtime.activeFeathers.length > 0 ||
    runtime.embers.length > 0;

  if (hasResidualVfx) {
    updateCrows(dt * clamp(settings.playbackSpeed || 1.0, 0.65, 1.5));
  }

  ctx.clearRect(0, 0, W, H);
  const pushed = applyCameraTransform(ctx, timeSec);

  ctx.drawImage(buf.frame.canvas, 0, 0, W, H);

  if (runtime.crows.length > 0) {
    drawCrowLayer(ctx, "back");
  }

  // Ignite Sharingan / Mangekyo on hand seals, Crow Flurry, or post-Reappear fade
  if (!settings.eyeStyle || settings.eyeStyle === "off") {
    idleEyeAlpha = 0;
  } else {
    const sealAutoOn = Boolean(settings.sealAuto);
    const conf = sealAutoOn ? runtime.bestSealConfidence || 0 : 0;
    const prog = sealAutoOn ? runtime.sealProgress || 0 : 0;
    const thr = settings.sealThreshold || 0.68;
    const startAt = Math.min(thr * 0.9, Math.max(0.5, thr - 0.14));
    const sealActive = prog > 0.02 || conf >= startAt;
    const confFactor =
      conf >= startAt
        ? clamp((conf - startAt) / Math.max(0.12, thr - startAt), 0, 0.85)
        : 0;
    const sealAlpha = sealActive ? clamp(Math.max(prog, confFactor), 0, 1) : 0;
    const targetAlpha = Math.max(sealAlpha, flurryEyeBoost);

    const rate = targetAlpha > idleEyeAlpha ? 14 : 5.5;
    idleEyeAlpha = lerp(idleEyeAlpha, targetAlpha, 1 - Math.exp(-rate * dt));
    if (idleEyeAlpha < 0.015 && targetAlpha === 0) idleEyeAlpha = 0;

    if (idleEyeAlpha > 0.015) {
      idleEyeSpinRad += lerp(2.6, 11.5, idleEyeAlpha) * dt;
      const eyes = getLatestEyeData();
      if (eyes && eyes.length) {
        drawSharinganEyes(ctx, eyes, idleEyeAlpha, idleEyeSpinRad, {
          flare: idleEyeAlpha * 0.72,
        });
      }
    }
  }

  if (runtime.smokes.length > 0) {
    updateAndDrawSmokes(ctx, dt, timeSec, "appear");
  }
  if (runtime.crows.length > 0) {
    drawCrowLayer(ctx, "mid");
    drawCrowLayer(ctx, "front");
  }
  if (runtime.activeFeathers.length > 0) {
    updateAndDrawFeathers(ctx, dt, timeSec);
  }
  if (runtime.embers.length > 0) {
    updateAndDrawEmbers(ctx, dt, timeSec);
  }

  endCameraTransform(ctx, pushed);

  if (runtime.flashAlpha > 0.01) {
    drawVignetteAndFlash(ctx, 0, runtime.flashAlpha, runtime.flashColor);
  }

  void nowMs;
}

// ============================================================================
// 5. Master 60 FPS Animation Loop
// ============================================================================
function updateFpsCounter(dtSec) {
  fpsAccumTime += dtSec;
  fpsFrameCount += 1;
  if (fpsAccumTime >= 0.35) {
    fpsValue = Math.round(fpsFrameCount / fpsAccumTime);
    fpsAccumTime = 0;
    fpsFrameCount = 0;

    if (dom.fpsBadge) {
      dom.fpsBadge.textContent = `${clamp(fpsValue, 1, 240)} FPS`;
    }
  }
}

function tickFrame(nowMs) {
  rafId = requestAnimationFrame(tickFrame);

  if (!lastFrameMs) lastFrameMs = nowMs;
  const dtSec = clamp((nowMs - lastFrameMs) * 0.001, 0.001, 0.05);
  lastFrameMs = nowMs;
  const timeSec = nowMs * 0.001;
  runtime.frameCount = (runtime.frameCount + 1) | 0;

  updateFpsCounter(dtSec);

  try {
    captureLiveFrame(timeSec);
    stepVisionAI(nowMs);

    if (!isCapturingBg()) {
      const triggered = updateHandSeals(dtSec, nowMs);
      if (triggered) {
        handleSealTrigger(triggered);
      }
    }

    if (isVanishing()) {
      const done = updateAndRenderVanish(dtSec, nowMs, timeSec);
      if (done) {
        runtime.cooldownUntil = Math.max(
          runtime.cooldownUntil || 0,
          nowMs + (settings.sealCooldownSec || 1.0) * 500,
        );
        syncActionButtons();
      }
    } else if (isReappearing()) {
      const done = updateAndRenderReappear(dtSec, nowMs, timeSec);
      if (done) {
        idleEyeAlpha = settings.eyeStyle === "off" ? 0 : 0.85;
        runtime.cooldownUntil = Math.max(
          runtime.cooldownUntil || 0,
          nowMs + (settings.sealCooldownSec || 1.0) * 500,
        );
        syncActionButtons();
      }
    } else if (runtime.appState === State.INVISIBLE) {
      renderInvisibleIdle(dtSec, nowMs, timeSec);
    } else {
      renderVisibleLive(dtSec, nowMs, timeSec);
    }

    renderSealOverlay(nowMs);
    syncActionButtons();
  } catch (err) {
    if (nowMs - lastLoopErrorLogMs > 2000) {
      lastLoopErrorLogMs = nowMs;
      console.error("Render loop error:", err);
    }
    try {
      renderMainCanvasFallback();
    } catch (_) {}
  }

  void rafId;
}

// ============================================================================
// 6. Mode Cyclers, OBS Clean Feed & Studio Drawer Helpers
// ============================================================================
export function setObsMode(enabled) {
  runtime.obsMode = Boolean(enabled);
  document.body.classList.toggle("obs-mode", runtime.obsMode);
  if (runtime.obsMode) {
    clearSealOverlay();
    showObsHint();
  }
  syncActionButtons();
}

function toggleStudioDrawer(forceState = null) {
  if (!dom.studioDrawer) return;
  const isOpen = dom.studioDrawer.classList.contains("open");
  const next = forceState === null ? !isOpen : Boolean(forceState);
  setDrawerOpen(next);
  document.body.classList.toggle("drawer-open", next);
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch (_) {
    showToast("Fullscreen unavailable in this browser context.");
  }
}

function cycleEyeStyle() {
  const idx = EYE_STYLE_ORDER.indexOf(settings.eyeStyle);
  const next = EYE_STYLE_ORDER[(idx + 1) % EYE_STYLE_ORDER.length];
  settings.eyeStyle = next;
  saveSettings();
  syncAllUI();
  showToast(`Eye Style: ${EYE_STYLE_LABELS[next] || next}`);
}

function cyclePreset() {
  const idx = PRESET_ORDER.indexOf(settings.preset);
  const next = PRESET_ORDER[(idx + 1) % PRESET_ORDER.length];
  settings.preset = next;
  ensureSpritesForPreset(settings.preset, settings.rimLight);
  saveSettings();
  syncAllUI();
  const active = getActivePreset();
  showToast(`Visual Style: ${active.label}`);
}

function cycleFlightStyle() {
  const idx = FLIGHT_STYLE_ORDER.indexOf(settings.flightStyle || "vortex");
  const next = FLIGHT_STYLE_ORDER[(idx + 1) % FLIGHT_STYLE_ORDER.length];
  settings.flightStyle = next;
  saveSettings();
  syncAllUI();
  showToast(`Crow Choreography: ${FLIGHT_STYLE_LABELS[next] || next}`);
}

function toggleCadence() {
  settings.animeOnTwos = !settings.animeOnTwos;
  saveSettings();
  syncAllUI();
  showToast(
    settings.animeOnTwos
      ? "Motion: Classic Anime On-2s (12 FPS Wing Cadence)"
      : "Motion: Smooth 60 FPS",
  );
}

// ============================================================================
// 7. Complete UI Control Bindings (Matched 1-to-1 with index.html & config.js)
// ============================================================================
function bindToggleButton(el, settingKey, onChange = null) {
  if (!el) return;
  el.addEventListener("click", async () => {
    const next = !settings[settingKey];
    settings[settingKey] = next;
    if (onChange) await onChange(next);
    saveSettings();
    syncAllUI();
  });
}

function bindRangeSlider(sliderEl, valEl, settingKey, opts = {}) {
  if (!sliderEl) return;
  const scale = opts.scale ?? 1;
  const format = opts.format || ((v) => String(v));

  sliderEl.addEventListener("input", () => {
    let v = Number(sliderEl.value) / scale;
    if (opts.integer) v = Math.round(v);
    settings[settingKey] = v;
    if (valEl) valEl.textContent = format(v);
    if (opts.onInput) opts.onInput(v);
  });

  sliderEl.addEventListener("change", () => {
    if (opts.onChange) opts.onChange(settings[settingKey]);
    saveSettings();
  });
}

function bindAllControls() {
  // --- Primary Action Bar ---
  dom.triggerBtn?.addEventListener("click", () =>
    triggerToggle({ triggerSource: "button" }),
  );
  dom.flurryBtn?.addEventListener("click", () => triggerCrowFlurry());

  dom.cameraBtn?.addEventListener("click", async () => {
    await unlockAudio();
    await startWebcam(settings.selectedCameraId);
  });

  dom.bgCaptureBtn?.addEventListener("click", () =>
    captureEmptyBgWithCountdown(3),
  );
  dom.eyeBtn?.addEventListener("click", () => cycleEyeStyle());
  dom.presetBtn?.addEventListener("click", () => cyclePreset());
  dom.cadenceBtn?.addEventListener("click", () => toggleCadence());

  dom.soundBtn?.addEventListener("click", async () => {
    const next = !settings.soundEnabled;
    await setSoundEnabled(next);
    saveSettings();
    syncAllUI();
    showToast(next ? "Sound: On" : "Sound: Off");
  });

  dom.obsBtn?.addEventListener("click", () => setObsMode(!runtime.obsMode));
  dom.settingsBtn?.addEventListener("click", () => toggleStudioDrawer());

  // --- Stage Countdown Cancel ---
  dom.countdownOverlay?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget && isCapturingBg()) {
      cancelBgCountdown();
      showToast("Background capture cancelled.");
    }
  });

  // --- Card 1: Hand Signs (seals.js) ---
  bindToggleButton(dom.sealActiveBtn, "sealAuto");
  bindToggleButton(dom.guideBtn, "sealRing");
  bindToggleButton(dom.debugHudBtn, "debugHud", (on) => {
    if (!on) clearSealOverlay();
  });

  dom.sealModeSelect?.addEventListener("change", () => {
    settings.sealMode = dom.sealModeSelect.value;
    if (dom.sealActionHint) {
      dom.sealActionHint.textContent =
        SEAL_MODE_HINTS[settings.sealMode] || SEAL_MODE_HINTS.all;
    }
    saveSettings();
  });

  bindToggleButton(dom.sealTigerBtn, "enableTiger");
  bindToggleButton(dom.sealCrossBtn, "enableCross");
  bindToggleButton(dom.sealOneHandBtn, "enableOneHand");

  bindRangeSlider(dom.sealHoldSlider, dom.sealHoldVal, "sealHoldSec", {
    format: (v) => `${v.toFixed(2)}s`,
  });
  bindRangeSlider(dom.sealStrictSlider, dom.sealStrictVal, "sealThreshold", {
    format: (v) => `${Math.round(v * 100)}%`,
  });
  bindRangeSlider(
    dom.sealCooldownSlider,
    dom.sealCooldownVal,
    "sealCooldownSec",
    {
      format: (v) => `${v.toFixed(2)}s`,
    },
  );

  // --- Card 2: Visual & VFX (sprites.js / animations.js) ---
  dom.flightStyleSelect?.addEventListener("change", () => {
    settings.flightStyle = dom.flightStyleSelect.value;
    saveSettings();
    showToast(
      `Crow Choreography: ${FLIGHT_STYLE_LABELS[settings.flightStyle] || settings.flightStyle}`,
    );
  });

  bindToggleButton(dom.monoBtn, "monoFlash");
  bindToggleButton(dom.impactBtn, "hitStop");
  bindToggleButton(dom.rimBtn, "rimLight", () => {
    ensureSpritesForPreset(settings.preset, settings.rimLight);
  });
  bindToggleButton(dom.zoomBtn, "impactZoom");
  bindToggleButton(dom.trailBtn, "inkTrails");
  bindToggleButton(dom.shadowBtn, "roomShadow");
  bindToggleButton(dom.eyeCrowBtn, "eyeReflection");

  bindRangeSlider(dom.crowDensitySlider, dom.crowDensityVal, "crowDensity", {
    integer: true,
    format: (v) => String(Math.round(v)),
  });
  bindRangeSlider(dom.featherSlider, dom.featherVal, "featherCount", {
    integer: true,
    format: (v) => String(Math.round(v)),
  });
  bindRangeSlider(dom.smokeSlider, dom.smokeVal, "smokeCount", {
    integer: true,
    format: (v) => String(Math.round(v)),
  });
  bindRangeSlider(dom.speedSlider, dom.speedVal, "playbackSpeed", {
    format: (v) => `${v.toFixed(2)}x`,
  });

  // --- Card 3: Audio & Fades (audio.js) ---
  bindToggleButton(dom.autoTrimBtn, "autoTrim", () => refreshSfxTrimUI());

  bindRangeSlider(dom.volumeSlider, dom.volumeVal, "volume", {
    scale: 100,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: () => syncAudioParams(),
  });
  bindRangeSlider(dom.fadeInSlider, dom.fadeInVal, "fadeInSec", {
    format: (v) => `${v.toFixed(2)}s`,
  });
  bindRangeSlider(dom.fadeOutSlider, dom.fadeOutVal, "fadeOutSec", {
    format: (v) => `${v.toFixed(2)}s`,
  });
  bindRangeSlider(dom.crossfadeSlider, dom.crossfadeVal, "crossfadeSec", {
    format: (v) => `${v.toFixed(2)}s`,
  });
  bindRangeSlider(dom.reverbSlider, dom.reverbVal, "reverbMix", {
    scale: 100,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: () => syncAudioParams(),
  });

  dom.vanishSfxBtn?.addEventListener("click", () => dom.vanishSfxInput?.click());
  dom.reappearSfxBtn?.addEventListener("click", () =>
    dom.reappearSfxInput?.click(),
  );

  dom.testVanishSfxBtn?.addEventListener("click", async () => {
    if (!settings.soundEnabled) {
      await setSoundEnabled(true);
      syncAllUI();
    }
    previewSfx("vanish");
  });
  dom.testReappearSfxBtn?.addEventListener("click", async () => {
    if (!settings.soundEnabled) {
      await setSoundEnabled(true);
      syncAllUI();
    }
    previewSfx("reappear");
  });

  dom.vanishSfxInput?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (file) await loadSfxFromFile("vanish", file);
    e.target.value = "";
  });
  dom.reappearSfxInput?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (file) await loadSfxFromFile("reappear", file);
    e.target.value = "";
  });

  // --- Card 4: Camera & Room (media.js) ---
  dom.resetSettingsBtn?.addEventListener("click", () => {
    resetSettings();
    ensureSpritesForPreset(settings.preset, settings.rimLight);
    syncAudioParams();
    syncAllUI();
    showToast("Settings restored to Shippuden defaults.");
  });

  dom.cameraSelect?.addEventListener("change", (e) =>
    switchCamera(e.target.value),
  );

  bindToggleButton(dom.mirrorBtn, "mirrorFeed", () => {
    flipManualBgHorizontal();
    runtime.maskBlendReady = false;
  });
  bindToggleButton(dom.persistBgBtn, "persistBg");
  bindToggleButton(dom.maskSmoothBtn, "maskSmooth");

  bindRangeSlider(dom.bgFramesSlider, dom.bgFramesVal, "bgAvgFrames", {
    integer: true,
    format: (v) => String(Math.round(v)),
  });

  dom.saveBgNowBtn?.addEventListener("click", () =>
    captureEmptyBgNow(settings.bgAvgFrames),
  );
  dom.clearBgBtn?.addEventListener("click", () => clearManualBg());
}

// ============================================================================
// 8. Drag-and-Drop Custom Audio Files & Autoplay Unlock
// ============================================================================
function bindGlobalInteractions() {
  const unlockOnce = () => {
    unlockAudio().catch(() => {});
    window.removeEventListener("pointerdown", unlockOnce);
    window.removeEventListener("keydown", unlockOnce);
  };
  window.addEventListener("pointerdown", unlockOnce, { passive: true });
  window.addEventListener("keydown", unlockOnce, { passive: true });

  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
  });

  window.addEventListener("drop", async (e) => {
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;

    const audioFiles = files.filter(
      (f) =>
        f.type.startsWith("audio/") ||
        /\.(mp3|wav|ogg|m4a|webm|mp4)$/i.test(f.name),
    );
    if (!audioFiles.length) return;

    e.preventDefault();
    for (const file of audioFiles) {
      const lower = file.name.toLowerCase();
      if (lower.includes("reappear") || lower.includes("appear")) {
        await loadSfxFromFile("reappear", file);
      } else if (
        lower.includes("vanish") ||
        lower.includes("poof") ||
        lower.includes("burst")
      ) {
        await loadSfxFromFile("vanish", file);
      } else {
        showToast(
          `Include "vanish" or "reappear" in "${file.name}" (or use Studio upload).`,
          3600,
        );
      }
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) lastFrameMs = performance.now();
  });

  window.addEventListener("beforeunload", () => {
    cancelBgCountdown();
    saveSettings();
  });
}

// ============================================================================
// 9. Keyboard Shortcuts (Synced 1-to-1 with On-Screen Hotkey Hint Strip)
// ============================================================================
function bindKeyboardShortcuts() {
  window.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName;
    if (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      e.target?.isContentEditable
    ) {
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const key = e.key.toLowerCase();

    if (e.code === "Space") {
      e.preventDefault();
      triggerToggle({ triggerSource: "hotkey" });
      return;
    }

    if (key === "g") {
      e.preventDefault();
      triggerCrowFlurry();
    } else if (key === "w") {
      e.preventDefault();
      cycleFlightStyle();
    } else if (key === "v") {
      e.preventDefault();
      triggerVanish({ triggerSource: "hotkey" });
    } else if (key === "a") {
      e.preventDefault();
      triggerReappear({ triggerSource: "hotkey" });
    } else if (key === "b") {
      e.preventDefault();
      if (e.shiftKey) captureEmptyBgWithCountdown(3);
      else captureEmptyBgNow(settings.bgAvgFrames);
    } else if (key === "e") {
      e.preventDefault();
      cycleEyeStyle();
    } else if (key === "p") {
      e.preventDefault();
      cyclePreset();
    } else if (key === "f") {
      e.preventDefault();
      if (e.shiftKey) toggleFullscreen();
      else toggleCadence();
    } else if (key === "c") {
      e.preventDefault();
      settings.monoFlash = !settings.monoFlash;
      saveSettings();
      syncAllUI();
      showToast(settings.monoFlash ? "Mono Flash: On" : "Mono Flash: Off");
    } else if (key === "d") {
      e.preventDefault();
      settings.debugHud = !settings.debugHud;
      if (!settings.debugHud) clearSealOverlay();
      saveSettings();
      syncAllUI();
      showToast(settings.debugHud ? "Hand Seal HUD: On" : "Hand Seal HUD: Off");
    } else if (key === "h" || key === "o") {
      e.preventDefault();
      setObsMode(!runtime.obsMode);
    } else if (key === "r" && e.shiftKey) {
      e.preventDefault();
      handleResetScene();
    } else if (key === "r") {
      e.preventDefault();
      settings.mirrorFeed = !settings.mirrorFeed;
      flipManualBgHorizontal();
      runtime.maskBlendReady = false;
      saveSettings();
      syncAllUI();
      showToast(settings.mirrorFeed ? "Mirror: On" : "Mirror: Off");
    } else if (key === "m") {
      e.preventDefault();
      const next = !settings.soundEnabled;
      setSoundEnabled(next).then(() => {
        saveSettings();
        syncAllUI();
        showToast(next ? "Sound: On" : "Sound: Off");
      });
    } else if (key === "s") {
      e.preventDefault();
      toggleStudioDrawer();
    } else if (key === "escape") {
      if (isCapturingBg()) {
        cancelBgCountdown();
        showToast("Background capture cancelled.");
      } else if (runtime.obsMode) {
        setObsMode(false);
      } else {
        toggleStudioDrawer(false);
      }
    }
  });
}

// ============================================================================
// 10. URL Parameters (Great for OBS Browser Sources: ?obs=1&preset=tsukuyomi)
// ============================================================================
function applyUrlOverrides() {
  const params = new URLSearchParams(window.location.search);

  const preset = params.get("preset");
  if (preset && PRESET_ORDER.includes(preset.toLowerCase())) {
    settings.preset = preset.toLowerCase();
  }

  const flight = params.get("flight");
  if (flight && FLIGHT_STYLE_ORDER.includes(flight.toLowerCase())) {
    settings.flightStyle = flight.toLowerCase();
  }

  const eyes = params.get("eyes");
  if (eyes && EYE_STYLE_ORDER.includes(eyes.toLowerCase())) {
    settings.eyeStyle = eyes.toLowerCase();
  }

  if (params.has("mirror")) {
    settings.mirrorFeed =
      params.get("mirror") !== "0" && params.get("mirror") !== "false";
  }

  if (params.has("sound")) {
    settings.soundEnabled =
      params.get("sound") !== "0" && params.get("sound") !== "false";
  }

  if (params.get("obs") === "1" || params.get("clean") === "1") {
    runtime.obsMode = true;
    document.body.classList.add("obs-mode");
  }
}

// ============================================================================
// 11. Idle Sprite Cache Pre-Warm (Zero First-Frame Hitch on First Burst)
// ============================================================================
function prewarmSpriteCache() {
  const warm = () => {
    try {
      initSprites();
      for (const pose of CROW_POSES) {
        for (let i = 0; i < 6; i++) {
          getCrowSprite(pose, getFlapFrameFromPhase(i / 6, false));
        }
      }
      for (let i = 0; i < SMOKE_VARIANTS; i++) getSmokeSprite(i);
      for (let i = 0; i < SPLAT_VARIANTS; i++) getSplatSprite(i);
      for (let i = 0; i < FEATHER_TYPES.length; i++) getFeatherSprite(i);
      getEyeSprite("sharingan");
      getEyeSprite("mangekyo");
      getEyeSprite("crimson");
      getCrowReflectionSprite();
      getHalftonePattern(ctx);
    } catch (_) {}
  };

  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(warm, { timeout: 600 });
  } else {
    setTimeout(warm, 80);
  }
}

// ============================================================================
// 12. Application Bootstrap
// ============================================================================
async function boot() {
  if (booted) return;
  booted = true;

  runtime.appState = State.VISIBLE;
  runtime.cooldownUntil = 0;
  resetCameraRig();
  resetSealState();
  applyUrlOverrides();

  bindAllControls();
  bindGlobalInteractions();
  bindKeyboardShortcuts();
  syncAllUI();

  lastFrameMs = performance.now();
  rafId = requestAnimationFrame(tickFrame);

  prewarmSpriteCache();

  setStatus("Initializing audio, camera & MediaPipe AI...", "");
  await Promise.allSettled([initAudio(), initMedia()]);

  syncAllUI();
  if (runtime.obsMode) clearSealOverlay();

  // Expose lightweight scripting API for OBS Browser Source / DevTools testing
  window.__crowGenjutsu = {
    vanish: (opts) => triggerVanish(opts),
    reappear: (opts) => triggerReappear(opts),
    toggle: (opts) => triggerToggle(opts),
    flurry: () => triggerCrowFlurry(),
    reset: () => handleResetScene(),
    setFlightStyle: (style) => {
      if (FLIGHT_STYLE_ORDER.includes(style)) {
        settings.flightStyle = style;
        saveSettings();
        syncAllUI();
      }
    },
    captureBg: (sec = 3) => captureEmptyBgWithCountdown(sec),
    captureBgNow: () => captureEmptyBgNow(settings.bgAvgFrames),
    setObsMode: (on) => setObsMode(on),
    getAudioStatus: () => getAudioStatus(),
    getState: () => ({
      appState: runtime.appState,
      flightStyle: settings.flightStyle,
      preset: settings.preset,
      eyeStyle: settings.eyeStyle,
      fps: fpsValue,
      webcamActive: runtime.webcamActive,
      aiReady: runtime.aiReady,
      hasManualBg: runtime.hasManualBg,
      vanishProgress: getVanishProgress(),
      reappearProgress: getReappearProgress(),
      detectedSeal: runtime.detectedSeal,
    }),
  };
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
