/* ============================================================================
   Itachi Crow Genjutsu — Anime Virtual Cam
   File 3/11: config.js
   Single source of truth: dimensions, 4-beat timings, anime presets, eye &
   hand-seal definitions, persistent settings, DOM map, offscreen canvas pool,
   shared runtime state, 2D/3D math, easing, noise & UI sync helpers.
   ============================================================================ */

// ============================================================================
// 1. Canvas & Processing Resolutions
// ============================================================================
export const W = 1280;
export const H = 720;
export const AI_W = 960;
export const AI_H = 540;
export const FILL_W = 160;
export const FILL_H = 90;
export const SAMPLE_W = 96;
export const SAMPLE_H = 54;

export const STORAGE_KEYS = Object.freeze({
  SETTINGS: "crow-genjutsu.settings.v2",
  EMPTY_BG: "crow-genjutsu.emptyBg.v2",
});

// ============================================================================
// 2. State Machine & 4-Beat Choreography Timings (seconds, scaled by speed)
// ============================================================================
export const State = Object.freeze({
  VISIBLE: "VISIBLE",
  VANISHING: "VANISHING",
  INVISIBLE: "INVISIBLE",
  APPEARING: "APPEARING",
});

export const VANISH_TIMING = Object.freeze({
  anticipationEnd: 0.34, // Virtual zoom push-in, Sharingan flare, edge feather twitch
  hitStopEnd: 0.42, // 2-3 stark monochrome/crimson impact frames
  dissolveEnd: 0.94, // Edge-inward jagged silhouette shred into crows
  total: 2.0, // Foreground hero rush, parallax flock exit & recoil settle
});

export const APPEAR_TIMING = Object.freeze({
  gatherEnd: 0.44, // Curved Bezier crow flock sweeps in from off-screen
  vortexEnd: 0.9, // Ink/smoke vortex compresses & body rebuilds center-out
  eyePeakEnd: 1.28, // Body locks in, Sharingan/Mangekyo burns bright
  total: 1.54, // Vignette & camera recoil smoothly return to live feed
});

// ============================================================================
// 3. Visual Style Presets & Eye Modes
// ============================================================================
export const PRESET_ORDER = Object.freeze(["shippuden", "tsukuyomi", "manga"]);

export const PRESETS = Object.freeze({
  shippuden: {
    id: "shippuden",
    label: "Shippuden",
    crowBody: "#06060b",
    crowWingFar: "#020205",
    crowRim: "#4a526e",
    crowRimAccent: "#a51c30",
    crowEye: "#ff233b",
    smokeDark: "#07070c",
    smokeMid: "#1f232f",
    smokeRim: "#474f66",
    trailColor: "rgba(8, 8, 14, 0.72)",
    trailAccent: "rgba(205, 22, 42, 0.32)",
    speedLineMain: "rgba(10, 10, 16, 0.74)",
    speedLineAccent: "rgba(220, 24, 48, 0.42)",
    impactBgDark: "#08070c",
    impactBgLight: "#f3ede6",
    impactAccent: "#dc142e",
    flashTint: "rgba(215, 18, 36, 1)",
    vignetteTint: "rgba(14, 0, 5, 1)",
    vignetteStrength: 0.56,
    monoStrength: 0.92,
    monoContrast: 1.28,
    roomShadowAlpha: 0.32,
    emberCount: 0,
    emberColor: "#ff3b4d",
    halftone: false,
    chromaticSplit: 4,
    keepEyesColor: true,
    featherRim: "#434a62",
  },
  tsukuyomi: {
    id: "tsukuyomi",
    label: "Blood Moon",
    crowBody: "#080205",
    crowWingFar: "#030002",
    crowRim: "#9b1124",
    crowRimAccent: "#ff2d46",
    crowEye: "#ff4257",
    smokeDark: "#0a0204",
    smokeMid: "#310811",
    smokeRim: "#8d1124",
    trailColor: "rgba(18, 2, 7, 0.78)",
    trailAccent: "rgba(255, 42, 66, 0.46)",
    speedLineMain: "rgba(24, 2, 6, 0.80)",
    speedLineAccent: "rgba(255, 34, 58, 0.62)",
    impactBgDark: "#160105",
    impactBgLight: "#ff2b3f",
    impactAccent: "#090002",
    flashTint: "rgba(255, 18, 38, 1)",
    vignetteTint: "rgba(42, 0, 8, 1)",
    vignetteStrength: 0.78,
    monoStrength: 0.82,
    monoContrast: 1.38,
    roomShadowAlpha: 0.44,
    emberCount: 38,
    emberColor: "#ff3d52",
    halftone: false,
    chromaticSplit: 8,
    keepEyesColor: true,
    featherRim: "#7a1222",
  },
  manga: {
    id: "manga",
    label: "Manga Ink",
    crowBody: "#050505",
    crowWingFar: "#000000",
    crowRim: "#d9d9df",
    crowRimAccent: "#ffffff",
    crowEye: "#ff1f38",
    smokeDark: "#050505",
    smokeMid: "#26262a",
    smokeRim: "#e5e5eb",
    trailColor: "rgba(0, 0, 0, 0.84)",
    trailAccent: "rgba(255, 255, 255, 0.48)",
    speedLineMain: "rgba(0, 0, 0, 0.90)",
    speedLineAccent: "rgba(255, 255, 255, 0.52)",
    impactBgDark: "#000000",
    impactBgLight: "#ffffff",
    impactAccent: "#000000",
    flashTint: "rgba(255, 255, 255, 1)",
    vignetteTint: "rgba(0, 0, 0, 1)",
    vignetteStrength: 0.68,
    monoStrength: 1.0,
    monoContrast: 1.65,
    roomShadowAlpha: 0.4,
    emberCount: 0,
    emberColor: "#ffffff",
    halftone: true,
    chromaticSplit: 3,
    keepEyesColor: true,
    featherRim: "#cfd0d8",
  },
});

export const EYE_STYLE_ORDER = Object.freeze([
  "mangekyo",
  "sharingan",
  "crimson",
  "off",
]);

export const EYE_STYLE_LABELS = Object.freeze({
  mangekyo: "Mangekyo",
  sharingan: "Sharingan",
  crimson: "Crimson",
  off: "Off",
});

export const FLIGHT_STYLE_ORDER = Object.freeze([
  "vortex",
  "wipe",
  "gust",
  "scatter",
]);

export const FLIGHT_STYLE_LABELS = Object.freeze({
  vortex: "Itachi Murder Vortex",
  wipe: "Lens Swarm (Camera Wipe)",
  gust: "Gale Sweep (Directional)",
  scatter: "Omnidirectional Burst",
});

// ============================================================================
// 4. MediaPipe Landmark Definitions (FaceMesh 478 & Hands 21)
// ============================================================================
export const EYES = Object.freeze([
  {
    side: "left",
    irisCenter: 468,
    irisEdge: [469, 470, 471, 472],
    contour: [
      33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163,
      7,
    ],
    upper: 159,
    lower: 145,
    left: 33,
    right: 133,
  },
  {
    side: "right",
    irisCenter: 473,
    irisEdge: [474, 475, 476, 477],
    contour: [
      362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381,
      382,
    ],
    upper: 386,
    lower: 374,
    left: 362,
    right: 263,
  },
]);

export const HAND_CONNECTIONS = Object.freeze([
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4], // Thumb
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8], // Index
  [0, 9],
  [9, 10],
  [10, 11],
  [11, 12], // Middle
  [0, 13],
  [13, 14],
  [14, 15],
  [15, 16], // Ring
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20], // Pinky
  [5, 9],
  [9, 13],
  [13, 17], // Palm knuckles
]);

export const FINGER_INDICES = Object.freeze({
  thumb: [1, 2, 3, 4],
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
});

export const SEAL_META = Object.freeze({
  tiger: {
    id: "tiger",
    label: "TIGER",
    title: "Two-Hand Tiger (Tora)",
    hint: "Palms pressed together, index & middle straight up and touching, ring & pinky curled.",
  },
  cross: {
    id: "cross",
    label: "CROSS +",
    title: "Cross Clone Seal (+)",
    hint: "Both hands with index & middle extended together, crossing perpendicularly near mid-finger.",
  },
  onehand: {
    id: "onehand",
    label: "1-HAND",
    title: "Itachi One-Hand Seal",
    hint: "One hand raised with index & middle tightly upright, ring & pinky curled in, thumb folded.",
  },
});

export const SEAL_MODE_HINTS = Object.freeze({
  all: "Hold any enabled seal briefly to toggle Vanish / Reappear.",
  tiger: "Hold Two-Hand Tiger (Tora) to toggle Vanish / Reappear.",
  cross: "Hold Cross (+) Clone Seal to toggle Vanish / Reappear.",
  onehand: "Hold Itachi One-Hand Seal to toggle Vanish / Reappear.",
  split: "Tiger / Cross (+) triggers Vanish • Itachi 1-Hand triggers Reappear.",
});

// ============================================================================
// 5. Persistent Settings (Synced with Studio Panel & localStorage)
// ============================================================================
export const DEFAULT_SETTINGS = Object.freeze({
  // Hand Signs (seals.js)
  sealAuto: true,
  sealRing: false,
  debugHud: false,
  sealMode: "all", // 'all' | 'tiger' | 'cross' | 'onehand' | 'split'
  enableTiger: true,
  enableCross: true,
  enableOneHand: true,
  sealHoldSec: 0.35,
  sealThreshold: 0.72,
  sealCooldownSec: 1.0,

  // Visual & VFX (sprites.js / animations.js)
  eyeStyle: "mangekyo", // 'mangekyo' | 'sharingan' | 'crimson' | 'off'
  preset: "shippuden", // 'shippuden' | 'tsukuyomi' | 'manga'
  flightStyle: "vortex", // 'vortex' | 'wipe' | 'gust' | 'scatter'
  animeOnTwos: false, // false = smooth 60 FPS | true = classic anime 12fps stepped wing/boil
  monoFlash: true,
  hitStop: true,
  rimLight: true,
  impactZoom: true,
  inkTrails: true,
  roomShadow: true,
  eyeReflection: true,
  crowDensity: 170,
  featherCount: 95,
  smokeCount: 48,
  playbackSpeed: 1.0,

  // Audio & Smooth Fades (audio.js)
  soundEnabled: false,
  volume: 1.0,
  fadeInSec: 0.05,
  fadeOutSec: 0.75,
  crossfadeSec: 0.26,
  reverbMix: 0.3,
  autoTrim: true,

  // Camera & Room BG (media.js)
  selectedCameraId: "",
  mirrorFeed: true,
  persistBg: true,
  maskSmooth: true,
  bgAvgFrames: 15,
});

function sanitizeSettings(raw) {
  const s = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== "object") return s;

  // Booleans
  const boolKeys = [
    "sealAuto",
    "sealRing",
    "debugHud",
    "enableTiger",
    "enableCross",
    "enableOneHand",
    "animeOnTwos",
    "monoFlash",
    "hitStop",
    "rimLight",
    "impactZoom",
    "inkTrails",
    "roomShadow",
    "eyeReflection",
    "autoTrim",
    "mirrorFeed",
    "persistBg",
    "maskSmooth",
  ];
  for (const k of boolKeys) {
    if (typeof raw[k] === "boolean") s[k] = raw[k];
  }

  // Enums
  if (EYE_STYLE_ORDER.includes(raw.eyeStyle)) s.eyeStyle = raw.eyeStyle;
  if (PRESET_ORDER.includes(raw.preset)) s.preset = raw.preset;
  if (FLIGHT_STYLE_ORDER.includes(raw.flightStyle))
    s.flightStyle = raw.flightStyle;
  if (["all", "tiger", "cross", "onehand", "split"].includes(raw.sealMode))
    s.sealMode = raw.sealMode;
  if (typeof raw.selectedCameraId === "string")
    s.selectedCameraId = raw.selectedCameraId;

  // Clamped numbers
  const numSpecs = {
    sealHoldSec: [0.15, 0.8],
    sealThreshold: [0.55, 0.9],
    sealCooldownSec: [0.5, 2.0],
    crowDensity: [60, 260],
    featherCount: [20, 160],
    smokeCount: [0, 80],
    playbackSpeed: [0.6, 1.5],
    volume: [0, 1.5],
    fadeInSec: [0.01, 0.4],
    fadeOutSec: [0.15, 2.0],
    crossfadeSec: [0.08, 0.6],
    reverbMix: [0, 0.8],
    bgAvgFrames: [5, 30],
  };
  for (const [k, [min, max]] of Object.entries(numSpecs)) {
    const val = Number(raw[k]);
    if (Number.isFinite(val)) s[k] = clamp(val, min, max);
  }

  // Deliberately start muted on fresh page load so browser autoplay stays clean
  s.soundEnabled = false;
  return s;
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    return raw ? sanitizeSettings(JSON.parse(raw)) : { ...DEFAULT_SETTINGS };
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

export const settings = loadSettings();

export function saveSettings() {
  try {
    const toStore = { ...settings };
    delete toStore.soundEnabled; // Always respect browser autoplay policy per session
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(toStore));
  } catch (_) {}
}

export function resetSettings() {
  const keepSound = settings.soundEnabled;
  const keepCam = settings.selectedCameraId;
  Object.assign(settings, DEFAULT_SETTINGS, {
    soundEnabled: keepSound,
    selectedCameraId: keepCam,
  });
  saveSettings();
  applyPresetTheme();
  syncDomFromSettings();
}

export function getActivePreset() {
  return PRESETS[settings.preset] || PRESETS.shippuden;
}

// ============================================================================
// 6. DOM Element Map & Main Canvas Contexts
// ============================================================================
export const dom = {
  // Topbar & Telemetry
  fpsBadge: document.getElementById("fpsBadge"),
  sealLiveBadge: document.getElementById("sealLiveBadge"),
  stateBadge: document.getElementById("stateBadge"),
  statusPill: document.getElementById("statusPill"),
  statusText: document.getElementById("statusText"),

  // Stage & Overlays
  stageWrap: document.getElementById("stageWrap"),
  outputCanvas: document.getElementById("outputCanvas"),
  debugCanvas: document.getElementById("debugCanvas"),
  webcam: document.getElementById("webcam"),
  countdownOverlay: document.getElementById("countdownOverlay"),
  countdownNum: document.getElementById("countdownNum"),
  countdownLabel: document.getElementById("countdownLabel"),
  sealHudChip: document.getElementById("sealHudChip"),
  sealHudName: document.getElementById("sealHudName"),
  sealHudFill: document.getElementById("sealHudFill"),
  obsHintBadge: document.getElementById("obsHintBadge"),

  // Primary Action Bar
  triggerBtn: document.getElementById("triggerBtn"),
  flurryBtn: document.getElementById("flurryBtn"),
  cameraBtn: document.getElementById("cameraBtn"),
  bgCaptureBtn: document.getElementById("bgCaptureBtn"),
  eyeBtn: document.getElementById("eyeBtn"),
  presetBtn: document.getElementById("presetBtn"),
  cadenceBtn: document.getElementById("cadenceBtn"),
  soundBtn: document.getElementById("soundBtn"),
  obsBtn: document.getElementById("obsBtn"),
  settingsBtn: document.getElementById("settingsBtn"),

  // Collapsible Studio Drawer
  studioDrawer: document.getElementById("studioDrawer"),

  // Card 1: Hand Signs (seals.js)
  sealActiveBtn: document.getElementById("sealActiveBtn"),
  guideBtn: document.getElementById("guideBtn"),
  debugHudBtn: document.getElementById("debugHudBtn"),
  sealModeSelect: document.getElementById("sealModeSelect"),
  sealActionHint: document.getElementById("sealActionHint"),
  sealTigerBtn: document.getElementById("sealTigerBtn"),
  sealCrossBtn: document.getElementById("sealCrossBtn"),
  sealOneHandBtn: document.getElementById("sealOneHandBtn"),
  sealHoldSlider: document.getElementById("sealHoldSlider"),
  sealHoldVal: document.getElementById("sealHoldVal"),
  sealStrictSlider: document.getElementById("sealStrictSlider"),
  sealStrictVal: document.getElementById("sealStrictVal"),
  sealCooldownSlider: document.getElementById("sealCooldownSlider"),
  sealCooldownVal: document.getElementById("sealCooldownVal"),
  sealDebugReadout: document.getElementById("sealDebugReadout"),
  meterTiger: document.getElementById("meterTiger"),
  pctTiger: document.getElementById("pctTiger"),
  meterCross: document.getElementById("meterCross"),
  pctCross: document.getElementById("pctCross"),
  meterOneHand: document.getElementById("meterOneHand"),
  pctOneHand: document.getElementById("pctOneHand"),

  // Card 2: Visual & VFX
  flightStyleSelect: document.getElementById("flightStyleSelect"),
  monoBtn: document.getElementById("monoBtn"),
  impactBtn: document.getElementById("impactBtn"),
  rimBtn: document.getElementById("rimBtn"),
  zoomBtn: document.getElementById("zoomBtn"),
  trailBtn: document.getElementById("trailBtn"),
  shadowBtn: document.getElementById("shadowBtn"),
  eyeCrowBtn: document.getElementById("eyeCrowBtn"),
  crowDensitySlider: document.getElementById("crowDensitySlider"),
  crowDensityVal: document.getElementById("crowDensityVal"),
  featherSlider: document.getElementById("featherSlider"),
  featherVal: document.getElementById("featherVal"),
  smokeSlider: document.getElementById("smokeSlider"),
  smokeVal: document.getElementById("smokeVal"),
  speedSlider: document.getElementById("speedSlider"),
  speedVal: document.getElementById("speedVal"),

  // Card 3: Audio & Fades
  autoTrimBtn: document.getElementById("autoTrimBtn"),
  volumeSlider: document.getElementById("volumeSlider"),
  volumeVal: document.getElementById("volumeVal"),
  fadeInSlider: document.getElementById("fadeInSlider"),
  fadeInVal: document.getElementById("fadeInVal"),
  fadeOutSlider: document.getElementById("fadeOutSlider"),
  fadeOutVal: document.getElementById("fadeOutVal"),
  crossfadeSlider: document.getElementById("crossfadeSlider"),
  crossfadeVal: document.getElementById("crossfadeVal"),
  reverbSlider: document.getElementById("reverbSlider"),
  reverbVal: document.getElementById("reverbVal"),
  vanishSfxBtn: document.getElementById("vanishSfxBtn"),
  testVanishSfxBtn: document.getElementById("testVanishSfxBtn"),
  vanishSfxInfo: document.getElementById("vanishSfxInfo"),
  reappearSfxBtn: document.getElementById("reappearSfxBtn"),
  testReappearSfxBtn: document.getElementById("testReappearSfxBtn"),
  reappearSfxInfo: document.getElementById("reappearSfxInfo"),
  vanishSfxInput: document.getElementById("vanishSfxInput"),
  reappearSfxInput: document.getElementById("reappearSfxInput"),

  // Card 4: Camera & Room
  resetSettingsBtn: document.getElementById("resetSettingsBtn"),
  cameraSelect: document.getElementById("cameraSelect"),
  mirrorBtn: document.getElementById("mirrorBtn"),
  persistBgBtn: document.getElementById("persistBgBtn"),
  maskSmoothBtn: document.getElementById("maskSmoothBtn"),
  bgFramesSlider: document.getElementById("bgFramesSlider"),
  bgFramesVal: document.getElementById("bgFramesVal"),
  bgThumb: document.getElementById("bgThumb"),
  bgStatusTitle: document.getElementById("bgStatusTitle"),
  bgStatusSub: document.getElementById("bgStatusSub"),
  saveBgNowBtn: document.getElementById("saveBgNowBtn"),
  clearBgBtn: document.getElementById("clearBgBtn"),

  // Toast
  toast: document.getElementById("toast"),
};

export const ctx = dom.outputCanvas.getContext("2d", {
  willReadFrequently: false,
});
export const debugCtx = dom.debugCanvas.getContext("2d", {
  willReadFrequently: false,
});
export const bgThumbCtx = dom.bgThumb.getContext("2d", {
  willReadFrequently: false,
});

// ============================================================================
// 7. Pre-Allocated Offscreen Canvas Layer Pool (Zero GC spikes at 60 FPS)
// ============================================================================
export function makeCanvas(w, h, readFrequently = false) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return {
    canvas,
    ctx: canvas.getContext("2d", { willReadFrequently: readFrequently }),
  };
}

export const buf = {
  frame: makeCanvas(W, H), // Latest mirrored/cropped raw camera frame
  ai: makeCanvas(AI_W, AI_H), // Downscaled feed sent to MediaPipe
  maskRaw: makeCanvas(W, H), // Direct segmentation output
  maskSmooth: makeCanvas(W, H), // Temporally smoothed active mask
  maskPrev: makeCanvas(W, H), // Previous frame mask for blending
  snapshot: makeCanvas(W, H), // Frozen frame right at burst moment
  staticBg: makeCanvas(W, H), // Clean room or interpolated fallback used during vanish/invisible
  sharpBg: makeCanvas(W, H), // Unmasked outer room pixels composited over fallback fill
  manualBg: makeCanvas(W, H), // Multi-frame averaged empty room background
  person: makeCanvas(W, H), // Clean masked cutout of user
  workPerson: makeCanvas(W, H), // Active dissolving/reconstructing cutout
  bite: makeCanvas(W, H), // Jagged feather/crow cutout alpha mask
  shadow: makeCanvas(W, H), // Dynamic soft shadow cast by flock onto room
  fx: makeCanvas(W, H), // Scratch compositing layer for impact/chromatic split
  fillImg: makeCanvas(FILL_W, FILL_H, true), // Fallback horizontal/vertical room inpainting
  fillMask: makeCanvas(FILL_W, FILL_H, true),
  sample: makeCanvas(SAMPLE_W, SAMPLE_H, true), // Silhouette interior & contour edge sampler
  bgAccum: makeCanvas(W, H, true), // Frame grabber for multi-frame BG averaging
  demoBg: makeCanvas(W, H),
  demoPerson: makeCanvas(W, H),
  demoMask: makeCanvas(W, H),
};

// ============================================================================
// 8. Shared Mutable Runtime State
// ============================================================================
export const runtime = {
  // State machine
  appState: State.VISIBLE,
  animStartMs: 0,
  animElapsed: 0, // Scaled elapsed time for current transition
  burstPrepared: false,
  cooldownUntil: 0,

  // Media / Capture
  webcamActive: false,
  hasManualBg: false,
  bgSavedAt: null,
  hasRealMask: false,
  maskBlendReady: false,
  capturingBg: false,
  availableCameras: [],

  // MediaPipe status & smoothed landmarks
  aiReady: false,
  aiRunning: false,
  aiBusy: false,
  aiCycle: 0,
  latestFaceLandmarks: null,
  smoothedEyes: null,
  latestHands: [],
  latestHandsAt: 0,
  latestHandedness: [],
  lastMaskMs: 0,

  // Hand Sign Engine state (updated by seals.js)
  sealScores: { tiger: 0, cross: 0, onehand: 0 },
  sealRawScores: { tiger: 0, cross: 0, onehand: 0 },
  sealDetails: { tiger: null, cross: null, onehand: null },
  bestSealId: null,
  bestSealConfidence: 0,
  detectedSeal: null, // { id, label, confidence, cx, cy, angle, targetAction } | null
  sealHoldMs: 0,
  sealGraceMs: 0,
  sealProgress: 0,
  lastSealTriggerId: null,

  // Silhouette contour & particle pools
  bodyPoints: [],
  contourPoints: [],
  bodyBounds: {
    minX: W * 0.3,
    minY: H * 0.15,
    maxX: W * 0.7,
    maxY: H,
    cx: W * 0.5,
    cy: H * 0.56,
  },
  crows: [],
  smokes: [],
  embers: [],
  dissolveSeeds: [],
  speedLines: [],
  inkSplats: [],
  activeFeathers: [],
  edgeTwitchFeathers: [],

  // Virtual Camera & Impact FX rig
  camZoom: 1,
  camTargetZoom: 1,
  camPanX: 0,
  camPanY: 0,
  shakeAmp: 0,
  shakeRot: 0,
  impactFrames: 0,
  impactTotal: 3,
  flashAlpha: 0,
  flashColor: "rgba(215, 18, 36, 1)",
  chromaSplit: 0,

  // Render loop telemetry
  lastLoopMs: performance.now(),
  frameCount: 0,
  fpsAccumMs: 0,
  fpsFrames: 0,
  currentFps: 0,
  obsMode: false,
};

// ============================================================================
// 9. Math, Easing, 3D Vector & Procedural Noise Utilities
// ============================================================================
export const TAU = Math.PI * 2;
export const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) =>
  b === a ? 0 : clamp((v - a) / (b - a), 0, 1);
export const remap = (inMin, inMax, outMin, outMax, v) =>
  lerp(outMin, outMax, invLerp(inMin, inMax, v));
export const smoothstep = (e0, e1, x) => {
  const t = invLerp(e0, e1, x);
  return t * t * (3 - 2 * t);
};
// Frame-rate independent exponential smoothing
export const damp = (current, target, lambda, dtSec) =>
  lerp(current, target, 1 - Math.exp(-lambda * dtSec));

export const rand = (min = 0, max = 1) => min + Math.random() * (max - min);
export const randInt = (min, max) => Math.floor(rand(min, max + 1));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Easing library
export const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeInCubic = (t) => Math.pow(clamp(t, 0, 1), 3);
export const easeOutQuart = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 4);
export const easeInQuart = (t) => Math.pow(clamp(t, 0, 1), 4);
export const easeOutQuint = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 5);
export const easeInOutCubic = (t) => {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
export const easeOutExpo = (t) => {
  const x = clamp(t, 0, 1);
  return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
};
export const easeOutBack = (t, overshoot = 1.70158) => {
  const x = clamp(t, 0, 1);
  return (
    1 + (overshoot + 1) * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2)
  );
};

// Angles & 2D / 3D Vector math (used heavily by seals.js & animations.js)
export const radToDeg = (r) => (r * 180) / Math.PI;
export const angleDiff = (a, b) => {
  let d = (b - a + Math.PI) % TAU;
  if (d < 0) d += TAU;
  return d - Math.PI;
};

export const dist2D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const dist3D = (a, b) =>
  Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));

export const vec3Sub = (a, b) => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: (a.z || 0) - (b.z || 0),
});
export const vec3Add = (a, b) => ({
  x: a.x + b.x,
  y: a.y + b.y,
  z: (a.z || 0) + (b.z || 0),
});
export const vec3Dot = (a, b) =>
  a.x * b.x + a.y * b.y + (a.z || 0) * (b.z || 0);
export const vec3Cross = (a, b) => ({
  x: a.y * (b.z || 0) - (a.z || 0) * b.y,
  y: (a.z || 0) * b.x - a.x * (b.z || 0),
  z: a.x * b.y - a.y * b.x,
});
export const vec3Len = (v) => Math.hypot(v.x, v.y, v.z || 0);
export const vec3Norm = (v) => {
  const l = vec3Len(v) || 1;
  return { x: v.x / l, y: v.y / l, z: (v.z || 0) / l };
};
export const vec3Angle = (a, b) => {
  const denom = vec3Len(a) * vec3Len(b);
  if (denom < 1e-6) return Math.PI;
  return Math.acos(clamp(vec3Dot(a, b) / denom, -1, 1));
};

// Quadratic & Cubic Bezier evaluation for curved swarm flight paths
export const bezier2 = (p0, p1, p2, t) => {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * p1 + t * t * p2;
};
export const bezier2Deriv = (p0, p1, p2, t) =>
  2 * (1 - t) * (p1 - p0) + 2 * t * (p2 - p1);

export const bezier3 = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return (
    u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3
  );
};
export const bezier3Deriv = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return 3 * u * u * (p1 - p0) + 6 * u * t * (p2 - p1) + 3 * t * t * (p3 - p2);
};

// Lightweight deterministic hash & 2D value noise (for anime ink-line boil & smoke wobble)
export function hash2D(ix, iy) {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function valueNoise2D(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

export function fbm2D(x, y, octaves = 3) {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return value;
}

export function createSeededRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// 10. UI Feedback, Theme & Control Sync Helpers
// ============================================================================
let toastTimer = null;
let obsHintTimer = null;

export function showToast(msg, ms = 2500) {
  if (!dom.toast) return;
  dom.toast.textContent = msg;
  dom.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove("show"), ms);
}

export function setStatus(text, mode = "") {
  if (!dom.statusText || !dom.statusPill) return;
  dom.statusText.textContent = text;
  dom.statusPill.className = "status-pill" + (mode ? " " + mode : "");
}

export function setStateBadge(state) {
  if (!dom.stateBadge) return;
  dom.stateBadge.textContent = state;
  dom.stateBadge.className = "chip chip-state is-" + state.toLowerCase();
}

export function setSealBadge(label, status = "idle") {
  if (!dom.sealLiveBadge) return;
  dom.sealLiveBadge.textContent = label || "NO SEAL";
  dom.sealLiveBadge.className =
    "chip chip-seal" +
    (status === "locked"
      ? " locked"
      : status === "matching"
        ? " matching"
        : "");
}

export function updateSealMetersUI(
  scores,
  threshold,
  holdProgress = 0,
  activeLabel = "",
) {
  const rows = [
    ["tiger", dom.meterTiger, dom.pctTiger, settings.enableTiger],
    ["cross", dom.meterCross, dom.pctCross, settings.enableCross],
    ["onehand", dom.meterOneHand, dom.pctOneHand, settings.enableOneHand],
  ];
  for (const [id, fill, pctEl, enabled] of rows) {
    if (!fill || !pctEl) continue;
    const raw = clamp(scores[id] || 0, 0, 1);
    const pct = Math.round(raw * 100);
    fill.style.width = `${pct}%`;
    fill.classList.toggle("is-pass", enabled && raw >= threshold);
    fill.classList.toggle(
      "is-hot",
      enabled && raw >= threshold * 0.65 && raw < threshold,
    );
    pctEl.textContent = enabled ? `${pct}%` : "OFF";
  }

  // On-stage subtle hold progress chip (only when holding a seal and not in OBS mode)
  if (dom.sealHudChip && dom.sealHudName && dom.sealHudFill) {
    const show = !runtime.obsMode && holdProgress > 0.04 && activeLabel;
    dom.sealHudChip.classList.toggle("show", Boolean(show));
    if (show) {
      dom.sealHudName.textContent = activeLabel;
      dom.sealHudFill.style.width = `${Math.round(clamp(holdProgress, 0, 1) * 100)}%`;
    } else {
      dom.sealHudFill.style.width = "0%";
    }
  }
}

export function updatePrimaryButton() {
  const isReturning =
    runtime.appState === State.INVISIBLE ||
    runtime.appState === State.VANISHING;
  dom.triggerBtn.textContent = isReturning ? "Reappear" : "Vanish";
  dom.triggerBtn.classList.toggle("reappear-mode", isReturning);
  setStateBadge(runtime.appState);
}

export function applyPresetTheme() {
  document.body.dataset.preset = settings.preset;
}

export function showObsHint() {
  if (!dom.obsHintBadge) return;
  dom.obsHintBadge.classList.add("show");
  clearTimeout(obsHintTimer);
  obsHintTimer = setTimeout(
    () => dom.obsHintBadge.classList.remove("show"),
    2600,
  );
}

export function setDrawerOpen(open) {
  dom.studioDrawer.classList.toggle("open", open);
  dom.settingsBtn.setAttribute("aria-expanded", String(open));
}

function setToggleBtn(btn, label, on) {
  if (!btn) return;
  btn.textContent = `${label}: ${on ? "On" : "Off"}`;
  btn.classList.toggle("toggled", on);
}

export function syncDomFromSettings() {
  applyPresetTheme();

  // Primary bar
  dom.eyeBtn.textContent = `Eye: ${EYE_STYLE_LABELS[settings.eyeStyle] || "Mangekyo"}`;
  dom.eyeBtn.classList.toggle("toggled", settings.eyeStyle !== "off");

  const presetObj = getActivePreset();
  dom.presetBtn.textContent = `Style: ${presetObj.label}`;
  dom.presetBtn.classList.toggle(
    "toggled",
    settings.preset !== "shippuden" || true,
  );

  dom.cadenceBtn.textContent = `Motion: ${settings.animeOnTwos ? "On-2s" : "60 FPS"}`;
  dom.cadenceBtn.classList.toggle("toggled", settings.animeOnTwos);

  setToggleBtn(dom.soundBtn, "Sound", settings.soundEnabled);

  // Card 1: Hand Signs
  setToggleBtn(dom.sealActiveBtn, "Auto Seal", settings.sealAuto);
  setToggleBtn(dom.guideBtn, "Seal Ring", settings.sealRing);
  setToggleBtn(dom.debugHudBtn, "Hand HUD", settings.debugHud);
  dom.sealModeSelect.value = settings.sealMode;
  dom.sealActionHint.textContent =
    SEAL_MODE_HINTS[settings.sealMode] || SEAL_MODE_HINTS.all;
  setToggleBtn(dom.sealTigerBtn, "Tiger", settings.enableTiger);
  setToggleBtn(dom.sealCrossBtn, "Cross +", settings.enableCross);
  setToggleBtn(dom.sealOneHandBtn, "1-Hand", settings.enableOneHand);

  dom.sealHoldSlider.value = settings.sealHoldSec.toFixed(2);
  dom.sealHoldVal.textContent = `${settings.sealHoldSec.toFixed(2)}s`;
  dom.sealStrictSlider.value = settings.sealThreshold.toFixed(2);
  dom.sealStrictVal.textContent = `${Math.round(settings.sealThreshold * 100)}%`;
  dom.sealCooldownSlider.value = settings.sealCooldownSec.toFixed(2);
  dom.sealCooldownVal.textContent = `${settings.sealCooldownSec.toFixed(2)}s`;

  // Card 2: Visual & VFX
  if (dom.flightStyleSelect) {
    dom.flightStyleSelect.value = settings.flightStyle || "vortex";
  }
  setToggleBtn(dom.monoBtn, "Mono Flash", settings.monoFlash);
  setToggleBtn(dom.impactBtn, "Hit-Stop", settings.hitStop);
  setToggleBtn(dom.rimBtn, "Rim Light", settings.rimLight);
  setToggleBtn(dom.zoomBtn, "Impact Zoom", settings.impactZoom);
  setToggleBtn(dom.trailBtn, "Ink Trails", settings.inkTrails);
  setToggleBtn(dom.shadowBtn, "Room Shadow", settings.roomShadow);
  setToggleBtn(dom.eyeCrowBtn, "Eye Reflection", settings.eyeReflection);

  dom.crowDensitySlider.value = String(settings.crowDensity);
  dom.crowDensityVal.textContent = String(settings.crowDensity);
  dom.featherSlider.value = String(settings.featherCount);
  dom.featherVal.textContent = String(settings.featherCount);
  dom.smokeSlider.value = String(settings.smokeCount);
  dom.smokeVal.textContent = String(settings.smokeCount);
  dom.speedSlider.value = settings.playbackSpeed.toFixed(2);
  dom.speedVal.textContent = `${settings.playbackSpeed.toFixed(2)}x`;

  // Card 3: Audio & Fades
  setToggleBtn(dom.autoTrimBtn, "Auto-Trim", settings.autoTrim);
  dom.volumeSlider.value = String(Math.round(settings.volume * 100));
  dom.volumeVal.textContent = `${Math.round(settings.volume * 100)}%`;
  dom.fadeInSlider.value = settings.fadeInSec.toFixed(2);
  dom.fadeInVal.textContent = `${settings.fadeInSec.toFixed(2)}s`;
  dom.fadeOutSlider.value = settings.fadeOutSec.toFixed(2);
  dom.fadeOutVal.textContent = `${settings.fadeOutSec.toFixed(2)}s`;
  dom.crossfadeSlider.value = settings.crossfadeSec.toFixed(2);
  dom.crossfadeVal.textContent = `${settings.crossfadeSec.toFixed(2)}s`;
  dom.reverbSlider.value = String(Math.round(settings.reverbMix * 100));
  dom.reverbVal.textContent = `${Math.round(settings.reverbMix * 100)}%`;

  // Card 4: Camera & Room
  setToggleBtn(dom.mirrorBtn, "Mirror", settings.mirrorFeed);
  setToggleBtn(dom.persistBgBtn, "Save BG", settings.persistBg);
  setToggleBtn(dom.maskSmoothBtn, "Mask Smooth", settings.maskSmooth);
  dom.bgFramesSlider.value = String(settings.bgAvgFrames);
  dom.bgFramesVal.textContent = String(settings.bgAvgFrames);
}
