/* ============================================================================
   Itachi Crow Genjutsu — Anime Virtual Cam
   File 7/11: media.js
   Capture, Vision AI & Clean Background Engine:
   - Multi-camera selector, hot-switching & exact 16:9 cover-crop mirroring
   - Non-blocking MediaPipe Hands, FaceMesh (refineLandmarks) & SelfieSegmentation
   - Additive ('lighter') temporal alpha-mask smoothing (zero ghost alpha drop!)
   - Velocity-adaptive iris/eyelid landmark smoothing + blink suppression
   - Multi-frame RGB-averaged empty-room capture persisted in localStorage
   - Stylized moonlit dojo demo fallback silhouette when no webcam is connected
   ============================================================================ */

import {
  W,
  H,
  AI_W,
  AI_H,
  EYES,
  STORAGE_KEYS,
  State,
  dom,
  buf,
  bgThumbCtx,
  settings,
  runtime,
  clamp,
  lerp,
  invLerp,
  TAU,
  saveSettings,
  setStatus,
  showToast,
  makeCanvas,
} from "./config.js";

// ============================================================================
// 1. Module Instances & Internal State
// ============================================================================
let handsModel = null;
let faceModel = null;
let segModel = null;
let activeStream = null;
let demoInitialized = false;
let countdownTimer = null;
let lastFaceValidMs = 0;
let lastHandsValidMs = 0;
let lastAiDispatchMs = 0;
let aiSubStep = 0;
let handPass = 0;
let handRoi = null;
let handCrop = null;
let handFocus = { x: 0.5, y: 0.5, spanX: 0, spanY: 0 };
let bgSaveFailedNotified = false;

const EYE_LOSS_GRACE_MS = 140;
const HANDS_LOSS_GRACE_MS = 110;
const MIN_AI_INTERVAL_MS = 16; // Caps dispatch rate cleanly (~60 Hz max)
const BG_STORAGE_QUALITY = 0.84;

// Reusable RGB accumulator for multi-frame noise-averaged empty room capture
let bgAvgFramesDone = 0;
let bgAvgTarget = 15;
let bgAccumRgb = null;
let bgGrabCanvas = null;

// ============================================================================
// 2. Camera Enumeration, Stream Setup & Hot-Switching
// ============================================================================
export async function populateCameraList() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices)
    return [];

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cams = devices.filter((d) => d.kind === "videoinput");
    runtime.availableCameras = cams;

    if (!dom.cameraSelect) return cams;

    const prevValue = settings.selectedCameraId || dom.cameraSelect.value || "";
    dom.cameraSelect.innerHTML = "";

    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = cams.length
      ? "Default Webcam"
      : "No Camera Found (Demo Mode)";
    dom.cameraSelect.appendChild(defaultOpt);

    cams.forEach((cam, idx) => {
      const opt = document.createElement("option");
      opt.value = cam.deviceId;
      opt.textContent = cam.label || `Camera ${idx + 1}`;
      dom.cameraSelect.appendChild(opt);
    });

    if (prevValue && cams.some((c) => c.deviceId === prevValue)) {
      dom.cameraSelect.value = prevValue;
    } else {
      dom.cameraSelect.value = "";
    }

    return cams;
  } catch (_) {
    return [];
  }
}

function stopActiveStream() {
  if (activeStream) {
    for (const track of activeStream.getTracks()) {
      try {
        track.stop();
      } catch (_) {}
    }
    activeStream = null;
  }
  if (dom.webcam) {
    dom.webcam.srcObject = null;
  }
  runtime.webcamActive = false;
}

export async function startWebcam(deviceId = settings.selectedCameraId) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    runtime.webcamActive = false;
    if (dom.cameraBtn) dom.cameraBtn.style.display = "";
    setStatus("Demo mode (camera API unavailable)", "warn");
    ensureDemoAssets();
    return false;
  }

  stopActiveStream();
  setStatus("Requesting camera access...", "");

  const videoConstraints = {
    width: { ideal: W, min: 640 },
    height: { ideal: H, min: 360 },
    frameRate: { ideal: 60, min: 24 },
  };

  if (deviceId) {
    videoConstraints.deviceId = { exact: deviceId };
  } else {
    videoConstraints.facingMode = "user";
  }

  try {
    activeStream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraints,
      audio: false,
    });
  } catch (err) {
    // If a previously saved specific camera ID is unplugged, retry with default
    if (deviceId) {
      settings.selectedCameraId = "";
      saveSettings();
      try {
        activeStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "user",
            width: { ideal: W },
            height: { ideal: H },
            frameRate: { ideal: 60, min: 24 },
          },
          audio: false,
        });
      } catch (fallbackErr) {
        return handleCameraFailure(fallbackErr);
      }
    } else {
      return handleCameraFailure(err);
    }
  }

  try {
    dom.webcam.srcObject = activeStream;
    dom.webcam.playsInline = true;
    dom.webcam.muted = true;
    await dom.webcam.play();

    // Wait briefly until real pixel dimensions report
    if (dom.webcam.videoWidth < 2) {
      await new Promise((resolve) => {
        const onMeta = () => {
          dom.webcam.removeEventListener("loadedmetadata", onMeta);
          resolve();
        };
        dom.webcam.addEventListener("loadedmetadata", onMeta);
        setTimeout(resolve, 1200);
      });
    }

    runtime.webcamActive = true;
    runtime.maskBlendReady = false;
    runtime.hasRealMask = false;

    if (dom.cameraBtn) dom.cameraBtn.style.display = "none";

    // Re-enumerate so browser exposes real human-readable device names
    await populateCameraList();
    const activeTrack = activeStream.getVideoTracks()[0];
    const activeSettings = activeTrack ? activeTrack.getSettings() : {};
    if (
      activeSettings.deviceId &&
      dom.cameraSelect &&
      !settings.selectedCameraId
    ) {
      // Leave Default selected unless user explicitly chose one
      dom.cameraSelect.value = "";
    }

    // Grab initial frame immediately so startup looks crisp
    captureLiveFrame(performance.now() * 0.001);

    const trackLabel = activeTrack?.label
      ? activeTrack.label.split("(")[0].trim()
      : "Webcam";
    setStatus(
      `${trackLabel} live • ${runtime.aiReady ? "AI Ready" : "Loading MediaPipe..."}`,
      runtime.aiReady ? "ready" : "",
    );
    return true;
  } catch (playErr) {
    return handleCameraFailure(playErr);
  }
}

function handleCameraFailure(err) {
  stopActiveStream();
  ensureDemoAssets();
  if (dom.cameraBtn) dom.cameraBtn.style.display = "";
  const denied =
    err &&
    (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
  setStatus(
    denied
      ? "Camera blocked — Demo Mode active"
      : "No camera detected — Demo Mode active",
    "warn",
  );
  if (denied) {
    showToast(
      'Camera permission blocked. Click "Enable Camera" after allowing access.',
      3600,
    );
  }
  return false;
}

export async function switchCamera(deviceId) {
  settings.selectedCameraId = deviceId || "";
  saveSettings();
  const ok = await startWebcam(settings.selectedCameraId);
  if (ok) {
    showToast("Switched camera input.");
  }
  return ok;
}

// ============================================================================
// 3. Exact 16:9 Cover-Crop & Mirroring into buf.frame / buf.ai
// ============================================================================
function drawVideoCover(targetCtx, video, targetW, targetH, mirror) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return false;

  const targetAspect = targetW / targetH;
  const srcAspect = vw / vh;

  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;

  if (srcAspect > targetAspect) {
    // Source wider than 16:9 -> crop left/right cleanly
    sw = vh * targetAspect;
    sx = (vw - sw) * 0.5;
  } else if (srcAspect < targetAspect) {
    // Source taller than 16:9 -> crop slightly higher to favor head/shoulders
    sh = vw / targetAspect;
    sy = (vh - sh) * 0.36;
  }

  targetCtx.save();
  if (mirror) {
    targetCtx.translate(targetW, 0);
    targetCtx.scale(-1, 1);
  }
  targetCtx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH);
  targetCtx.restore();
  return true;
}

export function captureLiveFrame(nowSec = performance.now() * 0.001) {
  if (
    runtime.webcamActive &&
    dom.webcam.readyState >= 2 &&
    dom.webcam.videoWidth > 0
  ) {
    const ok = drawVideoCover(
      buf.frame.ctx,
      dom.webcam,
      W,
      H,
      settings.mirrorFeed,
    );
    if (ok) {
      // Keep MediaPipe feed locked in exact mirrored 16:9 space
      buf.ai.ctx.drawImage(buf.frame.canvas, 0, 0, AI_W, AI_H);
      return true;
    }
  }

  // Fallback stylized shinobi silhouette when no camera is running
  renderDemoFrame(nowSec);
  buf.ai.ctx.drawImage(buf.frame.canvas, 0, 0, AI_W, AI_H);
  return false;
}

// ============================================================================
// 4. MediaPipe Vision Solutions (Hands + FaceMesh + SelfieSegmentation)
// ============================================================================
export async function initVisionAI() {
  const hasHands = typeof window.Hands === "function";
  const hasFace = typeof window.FaceMesh === "function";
  const hasSeg = typeof window.SelfieSegmentation === "function";

  if (!hasHands && !hasFace && !hasSeg) {
    runtime.aiReady = false;
    setStatus("MediaPipe CDN unavailable — Manual mode (Spacebar)", "warn");
    showToast(
      "Could not load MediaPipe scripts. Check internet connection.",
      4000,
    );
    return false;
  }

  try {
    if (hasHands) {
      handsModel = new window.Hands({
        locateFile: (file) =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
      });
  handsModel.setOptions({
        maxNumHands: 2,
        modelComplexity: 1,
        minDetectionConfidence: 0.48,
        minTrackingConfidence: 0.45,
      });
      handsModel.onResults(onHandsResults);
    }

    if (hasFace) {
      faceModel = new window.FaceMesh({
        locateFile: (file) =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`,
      });
      faceModel.setOptions({
        maxNumFaces: 1,
        refineLandmarks: true, // Unlocks iris landmarks 468..477 for Sharingan tracking
        minDetectionConfidence: 0.54,
        minTrackingConfidence: 0.52,
      });
      faceModel.onResults(onFaceResults);
    }

    if (hasSeg) {
      segModel = new window.SelfieSegmentation({
        locateFile: (file) =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${file}`,
      });
      segModel.setOptions({
        modelSelection: 1, // Landscape model tuned for 16:9 webcams
      });
      segModel.onResults(onSegResults);
    }

    runtime.aiReady = true;
    runtime.aiRunning = true;

    if (runtime.webcamActive) {
      setStatus(
        "Live • Hand seals, eye tracking & segmentation ready",
        "ready",
      );
    } else {
      setStatus("Demo Mode ready • Press Space to test crows", "warn");
    }
    return true;
  } catch (err) {
    console.warn("MediaPipe init warning:", err);
    runtime.aiReady = false;
    setStatus("AI init warning — Manual mode ready", "warn");
    return false;
  }
}

function onHandsResults(results) {
  const now = performance.now();
  const detected =
    results && Array.isArray(results.multiHandLandmarks)
      ? results.multiHandLandmarks
      : [];
  // Return crop detections to the same coordinates as the displayed frame.
  const list = handRoi
    ? detected.map((hand) => hand.map((p) => ({
      x: handRoi.x + p.x * handRoi.w,
      y: handRoi.y + p.y * handRoi.h,
      z: (p.z || 0) * handRoi.w,
    })))
    : detected;
  const handed =
    results && Array.isArray(results.multiHandedness)
      ? results.multiHandedness
      : [];

  if (list.length > 0) {
    runtime.latestHands = list;
    runtime.latestHandsAt = now;
    runtime.latestHandedness = handed.map((h) => (h && h.label ? h.label : ""));
    lastHandsValidMs = now;
    const points = list.flat();
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    handFocus = {
      x: lerp(handFocus.x, (minX + maxX) * 0.5, 0.65),
      y: lerp(handFocus.y, (minY + maxY) * 0.5, 0.65),
      spanX: maxX - minX, spanY: maxY - minY,
    };
  } else if (now - lastHandsValidMs > HANDS_LOSS_GRACE_MS) {
    runtime.latestHands = [];
    runtime.latestHandsAt = 0;
    runtime.latestHandedness = [];
  }
}

function onFaceResults(results) {
  const now = performance.now();
  const faces =
    results && Array.isArray(results.multiFaceLandmarks)
      ? results.multiFaceLandmarks
      : [];

  if (faces.length > 0 && faces[0].length >= 478) {
    runtime.latestFaceLandmarks = faces[0];
    updateSmoothedEyes(faces[0], now);
    lastFaceValidMs = now;
  } else if (now - lastFaceValidMs > EYE_LOSS_GRACE_MS) {
    runtime.latestFaceLandmarks = null;
    runtime.smoothedEyes = null;
  }
}

function onSegResults(results) {
  if (!results || !results.segmentationMask) return;
  const now = performance.now();

  // Draw raw segmentation mask at full 1280x720 with tiny edge feather
  const rawCtx = buf.maskRaw.ctx;
  rawCtx.save();
  rawCtx.clearRect(0, 0, W, H);
  try {
    rawCtx.filter = "blur(1.2px)";
  } catch (_) {}
  rawCtx.drawImage(results.segmentationMask, 0, 0, W, H);
  rawCtx.filter = "none";
  rawCtx.restore();

  const smCtx = buf.maskSmooth.ctx;
  const prevCtx = buf.maskPrev.ctx;

  if (settings.maskSmooth && runtime.maskBlendReady) {
    // Copy last smoothed mask to prev, then exact linear blend using 'lighter'
    // (avoids translucent center bug caused by standard 'source-over' alpha!)
    prevCtx.clearRect(0, 0, W, H);
    prevCtx.drawImage(buf.maskSmooth.canvas, 0, 0);

    const freshWeight = 0.64;
    const prevWeight = 1 - freshWeight;

    smCtx.save();
    smCtx.clearRect(0, 0, W, H);
    smCtx.globalCompositeOperation = "source-over";
    smCtx.globalAlpha = prevWeight;
    smCtx.drawImage(buf.maskPrev.canvas, 0, 0);

    smCtx.globalCompositeOperation = "lighter";
    smCtx.globalAlpha = freshWeight;
    smCtx.drawImage(buf.maskRaw.canvas, 0, 0);
    smCtx.restore();
  } else {
    smCtx.clearRect(0, 0, W, H);
    smCtx.drawImage(buf.maskRaw.canvas, 0, 0);
    runtime.maskBlendReady = true;
  }

  runtime.hasRealMask = true;
  runtime.lastMaskMs = now;
}

// Smart round-robin AI dispatch: prioritizes Hands for snappy seal reaction
export function stepVisionAI(nowMs = performance.now()) {
  if (!runtime.aiReady || !runtime.aiRunning || runtime.aiBusy) return;
  if (!runtime.webcamActive) return;
  if (runtime.capturingBg) return; // Don't waste GPU during clean room grab
  if (nowMs - lastAiDispatchMs < MIN_AI_INTERVAL_MS) return;

  // During INVISIBLE state, prioritize Hands strongly so seals trigger Reappear instantly
  const seq =
    runtime.appState === State.INVISIBLE
      ? ["hands", "hands", "seg", "hands"]
      : settings.sealAuto || settings.debugHud
        ? ["hands", "seg", "hands", "face", "hands", "face", "seg"]
        : ["face", "seg", "face", "seg"];

  let task = seq[aiSubStep % seq.length];
  aiSubStep++;

  // Skip missing models cleanly
  const modelMap = { hands: handsModel, face: faceModel, seg: segModel };
  if (!modelMap[task]) {
    task = Object.keys(modelMap).find((k) => Boolean(modelMap[k]));
    if (!task) return;
  }

  runtime.aiBusy = true;
  lastAiDispatchMs = nowMs;
  runtime.aiCycle++;

  let input = buf.ai.canvas;
  if (task === "hands") {
    handRoi = null;
    // Alternate full-frame discovery with a magnified view for small hands.
    const recent = nowMs - lastHandsValidMs < 1000 && lastHandsValidMs > 0;
    const size = recent
      ? Math.min(1, Math.max(0.58, handFocus.spanX + 0.26, handFocus.spanY + 0.26))
      : 0.72;
    if ((handPass++ % 4) !== 0 && size < 0.95) {
      const centerX = recent ? handFocus.x : 0.5;
      const centerY = recent ? handFocus.y : 0.5;
      const x = Math.max(0, Math.min(1 - size, centerX - size * 0.5));
      const y = Math.max(0, Math.min(1 - size, centerY - size * 0.5));
      handRoi = { x, y, w: size, h: size };
      if (!handCrop) handCrop = makeCanvas(AI_W, AI_H);
      handCrop.ctx.drawImage(buf.ai.canvas,
        x * AI_W, y * AI_H, size * AI_W, size * AI_H,
        0, 0, AI_W, AI_H);
      input = handCrop.canvas;
    }
  }

  modelMap[task]
    .send({ image: input })
    .catch(() => {
      // Quietly recover from occasional frame-drop promise rejections
    })
    .finally(() => {
      runtime.aiBusy = false;
    });
}

// ============================================================================
// 5. Velocity-Adaptive Eye & Iris Landmark Smoothing (Sharingan Precision)
// ============================================================================
function extractEyeGeometry(lm, spec) {
  const c = lm[spec.irisCenter];
  const cx = c.x * W;
  const cy = c.y * H;

  let rSum = 0;
  for (const idx of spec.irisEdge) {
    const ep = lm[idx];
    rSum += Math.hypot((ep.x - c.x) * W, (ep.y - c.y) * H);
  }
  const irisRadius = clamp(rSum / spec.irisEdge.length, 4.5, 42);

  const pL = lm[spec.left];
  const pR = lm[spec.right];
  const pU = lm[spec.upper];
  const pD = lm[spec.lower];

  const width = Math.hypot((pR.x - pL.x) * W, (pR.y - pL.y) * H);
  const height = Math.hypot((pD.x - pU.x) * W, (pD.y - pU.y) * H);
  const angle = Math.atan2((pR.y - pL.y) * H, (pR.x - pL.x) * W);

  // Normalized eye aspect ratio -> smooth blink suppression without popping
  const aspect = width > 1 ? height / width : 0;
  const openness = invLerp(0.11, 0.24, aspect);

  const contour = spec.contour.map((idx) => ({
    x: lm[idx].x * W,
    y: lm[idx].y * H,
  }));

  return {
    side: spec.side,
    cx,
    cy,
    irisRadius,
    width,
    height,
    angle,
    aspect,
    openness,
    contour,
  };
}

function updateSmoothedEyes(faceLandmarks, nowMs) {
  const rawLeft = extractEyeGeometry(faceLandmarks, EYES[0]);
  const rawRight = extractEyeGeometry(faceLandmarks, EYES[1]);
  const fresh = [rawLeft, rawRight];

  if (!runtime.smoothedEyes) {
    runtime.smoothedEyes = fresh;
    return;
  }

  // Adaptive gain: calm when holding still, snappy when head turns fast
  for (let i = 0; i < 2; i++) {
    const prev = runtime.smoothedEyes[i];
    const next = fresh[i];
    const movePx = Math.hypot(next.cx - prev.cx, next.cy - prev.cy);
    const alpha = clamp(lerp(0.32, 0.86, invLerp(0.8, 12, movePx)), 0.32, 0.86);

    prev.cx = lerp(prev.cx, next.cx, alpha);
    prev.cy = lerp(prev.cy, next.cy, alpha);
    prev.irisRadius = lerp(prev.irisRadius, next.irisRadius, 0.45);
    prev.width = lerp(prev.width, next.width, alpha);
    prev.height = lerp(prev.height, next.height, alpha);
    prev.angle = lerp(prev.angle, next.angle, 0.45);
    prev.aspect = lerp(prev.aspect, next.aspect, 0.55);
    prev.openness = lerp(prev.openness, next.openness, 0.65);

    if (prev.contour.length === next.contour.length) {
      for (let j = 0; j < next.contour.length; j++) {
        prev.contour[j].x = lerp(prev.contour[j].x, next.contour[j].x, alpha);
        prev.contour[j].y = lerp(prev.contour[j].y, next.contour[j].y, alpha);
      }
    } else {
      prev.contour = next.contour;
    }
  }
  void nowMs;
}

export function getLatestEyeData() {
  if (runtime.webcamActive) return runtime.smoothedEyes;
  return runtime.smoothedEyes;
}

// ============================================================================
// 6. Clean Person Cutout Composer (Mask x Frame)
// ============================================================================
export function updatePersonCutout(
  sourceCanvas = buf.frame.canvas,
  targetBuf = buf.person,
) {
  const c = targetBuf.ctx;
  c.save();
  c.clearRect(0, 0, W, H);
  c.globalCompositeOperation = "source-over";
  c.drawImage(sourceCanvas, 0, 0, W, H);

  if (runtime.webcamActive && runtime.hasRealMask) {
    c.globalCompositeOperation = "destination-in";
    c.drawImage(buf.maskSmooth.canvas, 0, 0, W, H);
  } else if (!runtime.webcamActive) {
    ensureDemoAssets();
    c.globalCompositeOperation = "destination-in";
    c.drawImage(buf.demoMask.canvas, 0, 0, W, H);
  }
  c.restore();
}

// ============================================================================
// 7. Multi-Frame Averaged Empty-Room Capture + localStorage Persistence
// ============================================================================
function updateBgPreviewUI() {
  if (!bgThumbCtx) return;

  bgThumbCtx.clearRect(0, 0, 160, 90);
  if (runtime.hasManualBg) {
    bgThumbCtx.drawImage(buf.manualBg.canvas, 0, 0, 160, 90);
    if (dom.bgStatusTitle) dom.bgStatusTitle.textContent = "Clean Room Saved";
    if (dom.bgStatusSub) {
      const timeStr = runtime.bgSavedAt
        ? new Date(runtime.bgSavedAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })
        : "Ready";
      dom.bgStatusSub.textContent = `Averaged clean background active (${timeStr}). Zero ghosting!`;
    }
    if (dom.clearBgBtn) dom.clearBgBtn.style.display = "";
    if (dom.bgCaptureBtn) dom.bgCaptureBtn.classList.add("toggled");
  } else {
    if (dom.bgStatusTitle) dom.bgStatusTitle.textContent = "No Empty BG Saved";
    if (dom.bgStatusSub) {
      dom.bgStatusSub.textContent =
        "Step out & click Capture Empty BG (3s) for zero ghosting.";
    }
    if (dom.clearBgBtn) dom.clearBgBtn.style.display = "none";
    if (dom.bgCaptureBtn) dom.bgCaptureBtn.classList.remove("toggled");
  }
}

function persistManualBgToStorage() {
  if (!settings.persistBg || !runtime.hasManualBg) return;
  try {
    // Save compact 640x360 JPEG so it fits comfortably inside localStorage quota (~35-65 KB)
    const tmp = document.createElement("canvas");
    tmp.width = 640;
    tmp.height = 360;
    const tCtx = tmp.getContext("2d");
    tCtx.drawImage(buf.manualBg.canvas, 0, 0, 640, 360);
    const dataUrl = tmp.toDataURL("image/jpeg", BG_STORAGE_QUALITY);

    localStorage.setItem(
      STORAGE_KEYS.EMPTY_BG,
      JSON.stringify({
        dataUrl,
        mirror: settings.mirrorFeed,
        savedAt: runtime.bgSavedAt || Date.now(),
      }),
    );
  } catch (_) {
    if (!bgSaveFailedNotified) {
      bgSaveFailedNotified = true;
      showToast(
        "Clean BG active for this session (browser storage quota full).",
      );
    }
  }
}

export function loadPersistedEmptyBg() {
  if (!settings.persistBg) {
    updateBgPreviewUI();
    return false;
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEYS.EMPTY_BG);
    if (!raw) {
      updateBgPreviewUI();
      return false;
    }

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.dataUrl !== "string") {
      updateBgPreviewUI();
      return false;
    }

    const img = new Image();
    img.onload = () => {
      const mCtx = buf.manualBg.ctx;
      mCtx.save();
      mCtx.clearRect(0, 0, W, H);
      // Match current mirror state if user flipped mirror since saving
      if (Boolean(parsed.mirror) !== Boolean(settings.mirrorFeed)) {
        mCtx.translate(W, 0);
        mCtx.scale(-1, 1);
      }
      mCtx.drawImage(img, 0, 0, W, H);
      mCtx.restore();

      runtime.hasManualBg = true;
      runtime.bgSavedAt = parsed.savedAt || Date.now();
      updateBgPreviewUI();
    };
    img.onerror = () => {
      updateBgPreviewUI();
    };
    img.src = parsed.dataUrl;
    return true;
  } catch (_) {
    updateBgPreviewUI();
    return false;
  }
}

export function clearManualBg() {
  buf.manualBg.ctx.clearRect(0, 0, W, H);
  runtime.hasManualBg = false;
  runtime.bgSavedAt = null;
  try {
    localStorage.removeItem(STORAGE_KEYS.EMPTY_BG);
  } catch (_) {}
  updateBgPreviewUI();
  showToast("Cleared saved empty background.");
}

export function flipManualBgHorizontal() {
  if (!runtime.hasManualBg) return;
  const tmp = buf.bgAccum.ctx;
  tmp.clearRect(0, 0, W, H);
  tmp.drawImage(buf.manualBg.canvas, 0, 0);

  const mCtx = buf.manualBg.ctx;
  mCtx.save();
  mCtx.clearRect(0, 0, W, H);
  mCtx.translate(W, 0);
  mCtx.scale(-1, 1);
  mCtx.drawImage(buf.bgAccum.canvas, 0, 0);
  mCtx.restore();

  updateBgPreviewUI();
  persistManualBgToStorage();
}

export function cancelBgCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  runtime.capturingBg = false;
  if (dom.countdownOverlay) {
    dom.countdownOverlay.classList.remove("show", "active");
  }
  if (dom.bgCaptureBtn) dom.bgCaptureBtn.disabled = false;
  if (dom.saveBgNowBtn) dom.saveBgNowBtn.disabled = false;
}

export function captureEmptyBgWithCountdown(seconds = 3) {
  if (runtime.capturingBg) return;

  if (!runtime.webcamActive) {
    ensureDemoAssets();
    buf.manualBg.ctx.clearRect(0, 0, W, H);
    buf.manualBg.ctx.drawImage(buf.demoBg.canvas, 0, 0);
    runtime.hasManualBg = true;
    runtime.bgSavedAt = Date.now();
    updateBgPreviewUI();
    showToast("Saved clean dojo demo room background.");
    return;
  }

  runtime.capturingBg = true;
  if (dom.bgCaptureBtn) dom.bgCaptureBtn.disabled = true;
  if (dom.saveBgNowBtn) dom.saveBgNowBtn.disabled = true;

  let remaining = Math.max(1, Math.round(seconds));
  if (dom.countdownOverlay) dom.countdownOverlay.classList.add("show");
  if (dom.countdownNum) dom.countdownNum.textContent = String(remaining);
  if (dom.countdownLabel) {
    dom.countdownLabel.textContent =
      "Step out of frame — averaging clean background";
  }

  countdownTimer = setInterval(() => {
    remaining -= 1;
    if (remaining > 0) {
      if (dom.countdownNum) dom.countdownNum.textContent = String(remaining);
      return;
    }

    clearInterval(countdownTimer);
    countdownTimer = null;
    if (dom.countdownNum) dom.countdownNum.textContent = "●";
    if (dom.countdownLabel) {
      dom.countdownLabel.textContent = `Hold clear — averaging ${settings.bgAvgFrames} frames...`;
    }
    captureEmptyBgNow(settings.bgAvgFrames);
  }, 1000);
}

export function captureEmptyBgNow(targetFrames = settings.bgAvgFrames) {
  if (!runtime.webcamActive) {
    ensureDemoAssets();
    buf.manualBg.ctx.clearRect(0, 0, W, H);
    buf.manualBg.ctx.drawImage(buf.demoBg.canvas, 0, 0);
    runtime.hasManualBg = true;
    runtime.bgSavedAt = Date.now();
    updateBgPreviewUI();
    showToast("Saved clean dojo demo room background.");
    return;
  }

  runtime.capturingBg = true;
  bgAvgTarget = clamp(Math.round(targetFrames || 15), 1, 30);
  bgAvgFramesDone = 0;

  // Use 640x360 accumulation -> crisp upsample, zero frame stall & low grain!
  const aw = 640;
  const ah = 360;
  if (!bgAccumRgb || bgAccumRgb.length !== aw * ah * 3) {
    bgAccumRgb = new Float32Array(aw * ah * 3);
  } else {
    bgAccumRgb.fill(0);
  }

  if (!bgGrabCanvas) {
    bgGrabCanvas = document.createElement("canvas");
    bgGrabCanvas.width = aw;
    bgGrabCanvas.height = ah;
  }
  const grabCtx = bgGrabCanvas.getContext("2d", { willReadFrequently: true });

  const stepGrab = () => {
    if (!runtime.webcamActive) {
      cancelBgCountdown();
      return;
    }

    drawVideoCover(grabCtx, dom.webcam, aw, ah, settings.mirrorFeed);
    const img = grabCtx.getImageData(0, 0, aw, ah).data;
    const pixelCount = aw * ah;

    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      const o = i * 3;
      bgAccumRgb[o] += img[p];
      bgAccumRgb[o + 1] += img[p + 1];
      bgAccumRgb[o + 2] += img[p + 2];
    }

    bgAvgFramesDone++;

    if (bgAvgFramesDone < bgAvgTarget) {
      setTimeout(stepGrab, 26); // ~380ms total spread cancels 50/60Hz flicker & CMOS noise!
      return;
    }

    // Finalize RGB mean image
    const outImg = grabCtx.createImageData(aw, ah);
    const out = outImg.data;
    const inv = 1 / bgAvgFramesDone;
    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      const o = i * 3;
      out[p] = Math.round(bgAccumRgb[o] * inv);
      out[p + 1] = Math.round(bgAccumRgb[o + 1] * inv);
      out[p + 2] = Math.round(bgAccumRgb[o + 2] * inv);
      out[p + 3] = 255;
    }
    grabCtx.putImageData(outImg, 0, 0);

    // Paint clean noise-free room into buf.manualBg (full 1280x720)
    const mCtx = buf.manualBg.ctx;
    mCtx.save();
    mCtx.clearRect(0, 0, W, H);
    mCtx.imageSmoothingEnabled = true;
    mCtx.imageSmoothingQuality = "high";
    mCtx.drawImage(bgGrabCanvas, 0, 0, W, H);
    mCtx.restore();

    runtime.hasManualBg = true;
    runtime.bgSavedAt = Date.now();
    cancelBgCountdown();
    updateBgPreviewUI();
    persistManualBgToStorage();
    showToast(
      `Clean empty room saved (${bgAvgFramesDone}-frame average)!`,
      3000,
    );
  };

  stepGrab();
}

// ============================================================================
// 8. Stylized Moonlit Dojo Demo Fallback (When No Webcam Connected)
// ============================================================================
function ensureDemoAssets() {
  if (demoInitialized) return;
  demoInitialized = true;

  // --- Background: atmospheric Japanese moonlit shoji courtyard room ---
  const b = buf.demoBg.ctx;
  b.clearRect(0, 0, W, H);

  const wallGrad = b.createLinearGradient(0, 0, 0, H);
  wallGrad.addColorStop(0.0, "#141724");
  wallGrad.addColorStop(0.55, "#1d2130");
  wallGrad.addColorStop(1.0, "#0d0f17");
  b.fillStyle = wallGrad;
  b.fillRect(0, 0, W, H);

  // Soft cool moonlit window pane center-right
  const moonGlow = b.createRadialGradient(
    W * 0.68,
    H * 0.28,
    22,
    W * 0.68,
    H * 0.28,
    420,
  );
  moonGlow.addColorStop(0, "rgba(205, 222, 255, 0.34)");
  moonGlow.addColorStop(0.45, "rgba(110, 134, 185, 0.14)");
  moonGlow.addColorStop(1, "rgba(18, 21, 32, 0)");
  b.fillStyle = moonGlow;
  b.fillRect(0, 0, W, H);

  // Subtle shoji lattice behind silhouette
  b.save();
  b.fillStyle = "rgba(218, 228, 252, 0.08)";
  b.fillRect(W * 0.18, H * 0.09, W * 0.64, H * 0.62);

  b.strokeStyle = "rgba(10, 11, 17, 0.72)";
  b.lineWidth = 6;
  b.strokeRect(W * 0.18, H * 0.09, W * 0.64, H * 0.62);

  b.lineWidth = 3;
  for (let x = 1; x < 8; x++) {
    const px = lerp(W * 0.18, W * 0.82, x / 8);
    b.beginPath();
    b.moveTo(px, H * 0.09);
    b.lineTo(px, H * 0.71);
    b.stroke();
  }
  for (let y = 1; y < 5; y++) {
    const py = lerp(H * 0.09, H * 0.71, y / 5);
    b.beginPath();
    b.moveTo(W * 0.18, py);
    b.lineTo(W * 0.82, py);
    b.stroke();
  }
  b.restore();

  // Warm wooden tatami/floor trim along bottom
  b.fillStyle = "#0c0e14";
  b.fillRect(0, H * 0.71, W, H * 0.29);
  b.strokeStyle = "rgba(255, 255, 255, 0.05)";
  b.lineWidth = 2;
  b.beginPath();
  b.moveTo(0, H * 0.71);
  b.lineTo(W, H * 0.71);
  b.stroke();

  // Soft crimson ambient lantern edge
  const redRim = b.createRadialGradient(
    W * 0.16,
    H * 0.6,
    10,
    W * 0.16,
    H * 0.6,
    340,
  );
  redRim.addColorStop(0, "rgba(195, 22, 42, 0.16)");
  redRim.addColorStop(1, "rgba(195, 22, 42, 0)");
  b.fillStyle = redRim;
  b.fillRect(0, 0, W, H);
}

function drawDemoShinobiPath(c, bobY) {
  const cx = W * 0.5;
  const cy = H * 0.5 + bobY;

  c.beginPath();
  // Broad Akatsuki-style high-collared cloak silhouette
  c.moveTo(cx - 255, H + 12);
  c.quadraticCurveTo(cx - 240, cy + 56, cx - 185, cy + 16);
  c.quadraticCurveTo(cx - 122, cy - 22, cx - 72, cy - 38);
  // High dramatic upturned collar left
  c.lineTo(cx - 94, cy - 118);
  c.quadraticCurveTo(cx - 60, cy - 132, cx - 42, cy - 112);
  // Hair & head dome
  c.quadraticCurveTo(cx - 62, cy - 160, cx - 54, cy - 210);
  c.quadraticCurveTo(cx - 42, cy - 266, cx, cy - 268);
  c.quadraticCurveTo(cx + 46, cy - 266, cx + 56, cy - 206);
  c.quadraticCurveTo(cx + 66, cy - 156, cx + 44, cy - 112);
  // High upturned collar right
  c.quadraticCurveTo(cx + 66, cy - 132, cx + 96, cy - 116);
  c.lineTo(cx + 74, cy - 38);
  c.quadraticCurveTo(cx + 124, cy - 22, cx + 188, cy + 16);
  c.quadraticCurveTo(cx + 242, cy + 56, cx + 258, H + 12);
  c.closePath();
}

export function renderDemoFrame(nowSec = performance.now() * 0.001) {
  ensureDemoAssets();
  const bobY = Math.sin(nowSec * 1.45) * 4.2;

  // Mask
  const m = buf.demoMask.ctx;
  m.clearRect(0, 0, W, H);
  m.fillStyle = "#fff";
  drawDemoShinobiPath(m, bobY);
  m.fill();

  // Character body shading (deep charcoal cloak + subtle moonlit rim)
  const p = buf.demoPerson.ctx;
  p.save();
  p.clearRect(0, 0, W, H);
  drawDemoShinobiPath(p, bobY);
  p.clip();

  const cloakGrad = p.createLinearGradient(W * 0.3, H * 0.15, W * 0.72, H);
  cloakGrad.addColorStop(0, "#1e2230");
  cloakGrad.addColorStop(0.55, "#11131c");
  cloakGrad.addColorStop(1, "#08090e");
  p.fillStyle = cloakGrad;
  p.fillRect(0, 0, W, H);

  // Subtle crimson Akatsuki collar lining hint
  p.strokeStyle = "rgba(205, 22, 42, 0.55)";
  p.lineWidth = 4;
  p.beginPath();
  p.moveTo(W * 0.5 - 90, H * 0.5 + bobY - 114);
  p.quadraticCurveTo(
    W * 0.5,
    H * 0.5 + bobY - 36,
    W * 0.5 + 90,
    H * 0.5 + bobY - 114,
  );
  p.stroke();

  // Subtle pale face plane for Sharingan contrast
  const faceGrad = p.createRadialGradient(
    W * 0.5,
    H * 0.5 + bobY - 180,
    8,
    W * 0.5,
    H * 0.5 + bobY - 178,
    66,
  );
  faceGrad.addColorStop(0, "#3a343b");
  faceGrad.addColorStop(1, "#15151e");
  p.fillStyle = faceGrad;
  p.beginPath();
  p.ellipse(W * 0.5, H * 0.5 + bobY - 176, 44, 56, 0, 0, TAU);
  p.fill();

  p.restore();

  // Composite demo background + shinobi into buf.frame
  const f = buf.frame.ctx;
  f.clearRect(0, 0, W, H);
  f.drawImage(buf.demoBg.canvas, 0, 0);
  f.drawImage(buf.demoPerson.canvas, 0, 0);

  // Provide clean synthetic eye coordinates so Sharingan/Mangekyo glows in Demo Mode!
  const eyeY = H * 0.5 + bobY - 184;
  const makeDemoEye = (side, cx) => {
    const ew = 22;
    const eh = 9;
    const contour = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      contour.push({
        x: cx + Math.cos(a) * (ew * 0.56),
        y: eyeY + Math.sin(a) * (eh * 0.62),
      });
    }
    return {
      side,
      cx,
      cy: eyeY,
      irisRadius: 7.5,
      width: ew,
      height: eh,
      angle: side === "left" ? -0.08 : 0.08,
      aspect: eh / ew,
      openness: 1,
      contour,
    };
  };
  runtime.smoothedEyes = [
    makeDemoEye("left", W * 0.5 - 20),
    makeDemoEye("right", W * 0.5 + 20),
  ];
}

// ============================================================================
// 9. Public Bootstrap Helper
// ============================================================================
export async function initMedia() {
  ensureDemoAssets();
  loadPersistedEmptyBg();
  await populateCameraList();
  const camOk = await startWebcam(settings.selectedCameraId);
  await initVisionAI();
  return camOk;
}

export function isCapturingBg() {
  return Boolean(runtime.capturingBg);
}
