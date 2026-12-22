/* ============================================================================
   Itachi Crow Genjutsu — Anime Virtual Cam
   File 8/11: animations.js
   Core Shippuden Karasu Bunshin VFX, Corvid Aerodynamics & Compositing Engine:
   - Smart room inpainting fallback (dilated horizontal+vertical wall patch)
   - Silhouette contour sampler & distance-field fracture frontier
   - Silhouette-synchronized crow hatching (crows burst directly out of dissolving body)
   - Authentic Itachi Murder Vortex flight physics:
     * Ascending helical cyclone + cohesive slipstream lanes + curved peel-off arcs
     * 4 selectable choreographies: Vortex, Lens Wipe, Gale Sweep & Scatter
     * Corvid flap-and-glide cadence (explosive takeoff + stretched-wing soaring)
     * Dynamic pose transitions (burst launch -> banking turns -> soaring glides)
     * Foreground hero camera-wipe crows with scarlet Sharingan-eye light trails
     * Stochastic mid-flight wingbeat feather shedding
   - Falling-leaf coupled pendulum feather physics & Tsukuyomi crimson embers
   - Glasses-friendly eyelid-clipped Mangekyo/Sharingan eyes + crow reflection
   ============================================================================ */

import {
  W,
  H,
  FILL_W,
  FILL_H,
  SAMPLE_W,
  SAMPLE_H,
  TAU,
  buf,
  ctx,
  settings,
  runtime,
  getActivePreset,
  clamp,
  lerp,
  invLerp,
  smoothstep,
  damp,
  rand,
  randInt,
  pick,
  easeOutCubic,
  easeInCubic,
  easeOutExpo,
  bezier3,
  hash2D,
  makeCanvas,
  valueNoise2D,
} from "./config.js";

import {
  FEATHER_TYPES,
  SMOKE_VARIANTS,
  SPLAT_VARIANTS,
  getCrowSprite,
  getFlapFrameFromPhase,
  getSmokeSprite,
  getSplatSprite,
  getFeatherSprite,
  getEyeSprite,
  getCrowReflectionSprite,
  getHalftonePattern,
} from "./sprites.js";

import { updatePersonCutout } from "./media.js";

// ============================================================================
// 1. Module-Local Constants & Scratch Buffers
// ============================================================================
const TRAIL_MAX_PTS = 16;
const MAX_ACTIVE_FEATHERS = 260;

const scratchMaskData = new Uint8Array(FILL_W * FILL_H);
const dilatedMaskData = new Uint8Array(FILL_W * FILL_H);
const ribbonLX = new Float32Array(TRAIL_MAX_PTS);
const ribbonLY = new Float32Array(TRAIL_MAX_PTS);
const ribbonRX = new Float32Array(TRAIL_MAX_PTS);
const ribbonRY = new Float32Array(TRAIL_MAX_PTS);
let lastAmbientEmitMs = 0;

// Pre-built jagged wedge shapes (normalized radius arrays) for crisp ink tearing
const WEDGE_SHAPES = Array.from({ length: 6 }, (_, s) => {
  const pts = [];
  const spikes = 7 + (s % 3);
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * TAU;
    const isTip = i % 2 === 0;
    const jitter = hash2D(s * 17 + i, 43) * 0.28;
    const r = isTip ? 0.92 + jitter : 0.34 + jitter * 0.4;
    pts.push({ c: Math.cos(a), s: Math.sin(a), r });
  }
  return pts;
});

// ============================================================================
// 2. Virtual Camera Rig (Push-In Zoom, Torso Pan & Damped Micro-Shake)
// ============================================================================
export function resetCameraRig() {
  runtime.camZoom = 1;
  runtime.camTargetZoom = 1;
  runtime.camPanX = 0;
  runtime.camPanY = 0;
  runtime.shakeAmp = 0;
  runtime.shakeRot = 0;
  runtime.impactFrames = 0;
  runtime.flashAlpha = 0;
  runtime.chromaSplit = 0;
}

export function triggerCameraImpulse(
  zoomBump = 1.07,
  shakePx = 14,
  rotRad = 0.012,
) {
  if (settings.impactZoom) {
    runtime.camTargetZoom = clamp(zoomBump, 1, 1.18);
  }
  runtime.shakeAmp = Math.max(runtime.shakeAmp, shakePx);
  runtime.shakeRot = Math.max(runtime.shakeRot, rotRad);
}

export function stepCameraRig(dtSec) {
  const dt = clamp(dtSec, 0.001, 0.05);
  const targetZ = settings.impactZoom ? runtime.camTargetZoom : 1;
  runtime.camZoom = damp(runtime.camZoom, targetZ, 9.5, dt);
  runtime.shakeAmp = damp(runtime.shakeAmp, 0, 12, dt);
  runtime.shakeRot = damp(runtime.shakeRot, 0, 14, dt);
  runtime.flashAlpha = damp(runtime.flashAlpha, 0, 8.2, dt);
  runtime.chromaSplit = damp(runtime.chromaSplit, 0, 16, dt);
}

export function applyCameraTransform(
  targetCtx,
  timeSec = performance.now() * 0.001,
) {
  const zoom = settings.impactZoom ? runtime.camZoom : 1;
  const amp = runtime.shakeAmp;
  const rotAmp = runtime.shakeRot;

  const hasMove = Math.abs(zoom - 1) > 0.001 || amp > 0.15 || rotAmp > 0.0005;
  if (!hasMove) return false;

  const anchorX = runtime.bodyBounds ? runtime.bodyBounds.cx : W * 0.5;
  const anchorY = runtime.bodyBounds
    ? lerp(runtime.bodyBounds.minY, runtime.bodyBounds.cy, 0.52)
    : H * 0.44;

  const stepT = settings.animeOnTwos
    ? Math.floor(timeSec * 24)
    : Math.floor(timeSec * 60);
  const shakeSample = (seed) => {
    const t = timeSec * 18;
    const i = Math.floor(t);
    const f = smoothstep(0, 1, t - i);
    return lerp(hash2D(i, seed), hash2D(i + 1, seed), f) * 2 - 1;
  };
  const noise = (seed) =>
    getActivePreset().id === "manga"
      ? hash2D(stepT, seed) * 2 - 1
      : shakeSample(seed);
  const sx = noise(11) * amp;
  const sy = noise(29) * amp * 0.82;
  const sr = noise(53) * rotAmp;

  targetCtx.save();
  targetCtx.translate(
    anchorX + sx + runtime.camPanX,
    anchorY + sy + runtime.camPanY,
  );
  if (Math.abs(sr) > 0.0003) targetCtx.rotate(sr);
  targetCtx.scale(zoom, zoom);
  targetCtx.translate(-anchorX, -anchorY);
  return true;
}

export function endCameraTransform(targetCtx, pushed) {
  if (pushed) targetCtx.restore();
}

// ============================================================================
// 3. Clean Room Background Preparation & Smart Wall Inpainting Fallback
// ============================================================================
export function prepareTransitionScene() {
  dissolveField = null;

  buf.snapshot.ctx.clearRect(0, 0, W, H);
  buf.snapshot.ctx.drawImage(buf.frame.canvas, 0, 0, W, H);

  updatePersonCutout(buf.snapshot.canvas, buf.person);

  const sb = buf.staticBg.ctx;
  sb.clearRect(0, 0, W, H);

  if (runtime.hasManualBg) {
    sb.drawImage(buf.manualBg.canvas, 0, 0, W, H);
  } else if (!runtime.webcamActive) {
    sb.drawImage(buf.demoBg.canvas, 0, 0, W, H);
  } else if (runtime.hasRealMask) {
    buildCleanFallbackBackground(
      buf.snapshot.canvas,
      buf.maskSmooth.canvas,
      buf.staticBg,
    );
  } else {
    sb.drawImage(buf.snapshot.canvas, 0, 0, W, H);
  }

  sampleSilhouette();
}

export function gradeCinematicPerson() {
  if (!settings.monoFlash || getActivePreset().id === "manga") return;
  const c = buf.person.ctx;
  try {
    const image = c.getImageData(0, 0, W, H);
    const p = image.data;
    for (let i = 0; i < p.length; i += 4) {
      if (!p[i + 3]) continue;
      const r = p[i],
        g = p[i + 1],
        b = p[i + 2];
      const l = r * 0.2126 + g * 0.7152 + b * 0.0722;
      const red = smoothstep(12, 65, r - Math.max(g, b));
      const saturation = 0.16 + red * 0.74;
      p[i] = l + (r - l) * saturation;
      p[i + 1] = l + (g - l) * saturation;
      p[i + 2] = l + (b - l) * saturation;
    }
    c.putImageData(image, 0, 0);
  } catch (_) {}
}

export function renderCloakFrame(visibility, dt, timeSec, mode) {
  const alpha = clamp(visibility, 0, 1);
  if (runtime.webcamActive && runtime.hasRealMask && alpha > 0) {
    updatePersonCutout(buf.frame.canvas, buf.person);
  }
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(buf.staticBg.canvas, 0, 0, W, H);
  updateCrows(dt);
  drawCrowLayer(ctx, "back");
  updateAndDrawSmokes(ctx, dt, timeSec, mode);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(
    runtime.webcamActive && runtime.hasRealMask
      ? buf.person.canvas
      : buf.frame.canvas,
    0,
    0,
    W,
    H,
  );
  ctx.restore();
  if (runtime.webcamActive && runtime.hasRealMask && alpha > 0.88) {
    ctx.save();
    ctx.globalAlpha = smoothstep(0.88, 1, alpha);
    ctx.drawImage(buf.frame.canvas, 0, 0, W, H);
    ctx.restore();
  }
  drawCrowLayer(ctx, "mid");
  drawCrowLayer(ctx, "front");
  updateAndDrawFeathers(ctx, dt, timeSec);
  updateAndDrawEmbers(ctx, dt, timeSec);
}

// Synchronize crow birth/landing positions & release timing directly with the
// silhouette fracture frontier while preserving Itachi's vortex & hero lens-wipe physics!
export function alignCrowsToDissolve(mode, duration, startOffset = 0) {
  if (!dissolveField) dissolveField = prepareDissolveField();
  const { field, silhouette } = dissolveField;
  const points = [];
  for (let i = 0; i < field.length; i += 7) {
    if (silhouette[i * 4 + 3] < 150) continue;
    points.push({
      x: ((i % FIELD_W) + 0.5) * (W / FIELD_W),
      y: (Math.floor(i / FIELD_W) + 0.5) * (H / FIELD_H),
      threshold: clamp((field[i] + 0.12) / 1.24, 0, 1),
    });
  }
  if (!points.length) return;

  // Sort fracture points from outer edge inward (low threshold -> high threshold)
  points.sort((a, b) => a.threshold - b.threshold);
  const b = runtime.bodyBounds;
  const style = settings.flightStyle || "vortex";

  const nonHeroIndices = [];
  for (let i = 0; i < runtime.crows.length; i++) {
    if (!runtime.crows[i].isHero) nonHeroIndices.push(i);
  }

  for (let rank = 0; rank < nonHeroIndices.length; rank++) {
    const c = runtime.crows[nonHeroIndices[rank]];
    // Sample stratified across the fracture wave so every part of the body hatches crows
    const frac = nonHeroIndices.length > 1 ? rank / (nonHeroIndices.length - 1) : 0.5;
    const jitterIdx = clamp(
      Math.floor(frac * (points.length - 1) + rand(-12, 12)),
      0,
      points.length - 1,
    );
    const p = points[jitterIdx];

    const target = mode === "vanish" ? p.threshold : 1 - p.threshold;
    // Invert smoothstep/curved dissolve progression for tight visual sync
    const releaseNorm = clamp(target * 0.88 + rand(-0.04, 0.05), 0, 0.96);

    if (mode === "vanish") {
      c.x = p.x + rand(-6, 6);
      c.y = p.y + rand(-6, 6);
      c.delay = startOffset + releaseNorm * duration * 0.84;

      // Preserve flight style choreography from exact body fracture coordinate!
      const dx = c.x - b.cx;
      const dy = c.y - b.cy;
      const outAng = Math.atan2(dy - b.h * 0.08, dx || 1);

      if (style === "vortex") {
        const tangAng = outAng + (c.vortexSign || 1) * 1.18;
        const launchSpd =
          c.layer === "front"
            ? rand(520, 860)
            : c.layer === "mid"
              ? rand(380, 680)
              : rand(260, 480);
        c.vx =
          Math.cos(tangAng) * launchSpd * 0.68 +
          Math.cos(outAng) * launchSpd * 0.42;
        c.vy =
          Math.sin(tangAng) * launchSpd * 0.54 +
          Math.sin(outAng) * launchSpd * 0.34 -
          rand(55, 145);
      } else if (style === "gust") {
        const dir = c.gustSign || 1;
        const spd = rand(560, 980);
        c.vx = dir * spd;
        c.vy = rand(-220, -45) + (dy / Math.max(80, b.h)) * 120;
      } else if (style === "wipe") {
        const spd = c.layer === "front" ? rand(460, 820) : rand(420, 760);
        c.vx = Math.cos(outAng + rand(-0.4, 0.4)) * spd;
        c.vy = Math.sin(outAng + rand(-0.4, 0.4)) * spd * 0.78 - rand(40, 110);
      } else {
        const spd = rand(520, 940);
        const ang = outAng + rand(-0.42, 0.42);
        c.vx = Math.cos(ang) * spd;
        c.vy = Math.sin(ang) * spd - 55;
      }
      c.renderVx = c.vx;
      c.renderVy = c.vy;
      c.prevHeading = Math.atan2(c.vy, c.vx);
      c.flipSign = c.vx < 0 ? -1 : 1;
      c.hatchBurst = rank % 4 === 0;
    } else {
      c.p3x = p.x;
      c.p3y = p.y;
    }
  }
}

export function renderTornCloakFrame(progress, dt, timeSec, mode) {
  const p = clamp(progress, 0, 1);
  const visibility = mode === "vanish" ? 1 - p : p;
  updatePersonCutout(buf.frame.canvas, buf.person);
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(buf.staticBg.canvas, 0, 0, W, H);
  updateCrows(dt);
  drawCrowLayer(ctx, "back");
  updateAndDrawSmokes(ctx, dt, timeSec, mode);
  if (visibility > 0.001) {
    if (runtime.webcamActive && !runtime.hasRealMask) {
      ctx.save();
      ctx.globalAlpha = visibility;
      ctx.drawImage(buf.frame.canvas, 0, 0, W, H);
      ctx.restore();
    } else {
      const person = buildDissolvedPerson(p, mode, timeSec);
      ctx.drawImage(person, 0, 0, W, H);
      drawDissolveMist(ctx, p, timeSec, mode);
      if (mode === "appear" && visibility > 0.96) {
        ctx.save();
        ctx.globalAlpha = smoothstep(0.96, 1, visibility);
        ctx.drawImage(buf.frame.canvas, 0, 0, W, H);
        ctx.restore();
      }
    }
  }
  drawCrowLayer(ctx, "mid");
  drawCrowLayer(ctx, "front");
  updateAndDrawFeathers(ctx, dt, timeSec);
  updateAndDrawEmbers(ctx, dt, timeSec);
}

export function drawCloakGlow(targetCtx, visibility) {
  const strength = Math.sin(Math.PI * clamp(visibility, 0, 1));
  if (strength < 0.02) return;
  const hand =
    performance.now() - runtime.latestHandsAt < 300
      ? runtime.latestHands?.[0]?.[9]
      : null;
  const b = runtime.bodyBounds;
  if (!hand && !b) return;
  const x = hand ? hand.x * W : b.cx;
  const y = hand ? hand.y * H : lerp(b.minY, b.cy, 0.65);
  const radius = 42 + strength * 16;
  const glow = targetCtx.createRadialGradient(x, y, 0, x, y, radius);
  glow.addColorStop(0, `rgba(190, 48, 65, ${strength * 0.2})`);
  glow.addColorStop(0.45, `rgba(150, 24, 42, ${strength * 0.12})`);
  glow.addColorStop(1, "rgba(110, 12, 26, 0)");
  targetCtx.save();
  targetCtx.globalCompositeOperation = "screen";
  targetCtx.fillStyle = glow;
  targetCtx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  targetCtx.restore();
}

export function buildCleanFallbackBackground(
  sourceCanvas,
  maskCanvas,
  targetBuf,
) {
  const fCtx = buf.fillImg.ctx;
  const mCtx = buf.fillMask.ctx;

  fCtx.clearRect(0, 0, FILL_W, FILL_H);
  fCtx.drawImage(sourceCanvas, 0, 0, FILL_W, FILL_H);
  mCtx.clearRect(0, 0, FILL_W, FILL_H);
  mCtx.drawImage(maskCanvas, 0, 0, FILL_W, FILL_H);

  const imgData = fCtx.getImageData(0, 0, FILL_W, FILL_H);
  const maskData = mCtx.getImageData(0, 0, FILL_W, FILL_H).data;
  const px = imgData.data;

  for (let i = 0; i < FILL_W * FILL_H; i++) {
    scratchMaskData[i] = maskData[i * 4 + 3] > 38 ? 1 : 0;
  }

  const dilateR = 5;
  for (let y = 0; y < FILL_H; y++) {
    const y0 = Math.max(0, y - dilateR);
    const y1 = Math.min(FILL_H - 1, y + dilateR);
    for (let x = 0; x < FILL_W; x++) {
      const idx = y * FILL_W + x;
      if (scratchMaskData[idx]) {
        dilatedMaskData[idx] = 1;
        continue;
      }
      const x0 = Math.max(0, x - dilateR);
      const x1 = Math.min(FILL_W - 1, x + dilateR);
      let hit = 0;
      for (let yy = y0; yy <= y1 && !hit; yy += 2) {
        const row = yy * FILL_W;
        for (let xx = x0; xx <= x1; xx += 2) {
          if (scratchMaskData[row + xx]) {
            hit = 1;
            break;
          }
        }
      }
      dilatedMaskData[idx] = hit;
    }
  }

  const srcCopy = new Uint8ClampedArray(px);

  const sampleAvgRow = (y, startX, dir, maxSamples = 3) => {
    let r = 0,
      g = 0,
      b = 0,
      c = 0;
    let x = startX;
    while (x >= 0 && x < FILL_W && c < maxSamples) {
      const idx = y * FILL_W + x;
      if (!dilatedMaskData[idx]) {
        const p = idx * 4;
        r += srcCopy[p];
        g += srcCopy[p + 1];
        b += srcCopy[p + 2];
        c++;
      } else {
        break;
      }
      x += dir;
    }
    return c > 0 ? [r / c, g / c, b / c] : null;
  };

  for (let y = 0; y < FILL_H; y++) {
    const row = y * FILL_W;
    let x = 0;
    while (x < FILL_W) {
      if (!dilatedMaskData[row + x]) {
        x++;
        continue;
      }

      const spanStart = x;
      while (x < FILL_W && dilatedMaskData[row + x]) x++;
      const spanEnd = x - 1;
      const spanLen = spanEnd - spanStart + 1;

      const leftRGB = spanStart > 0 ? sampleAvgRow(y, spanStart - 1, -1) : null;
      const rightRGB =
        spanEnd < FILL_W - 1 ? sampleAvgRow(y, spanEnd + 1, 1) : null;

      for (let xx = spanStart; xx <= spanEnd; xx++) {
        const t = spanLen > 1 ? (xx - spanStart) / (spanLen - 1) : 0.5;
        let hr, hg, hb;
        if (leftRGB && rightRGB) {
          hr = lerp(leftRGB[0], rightRGB[0], t);
          hg = lerp(leftRGB[1], rightRGB[1], t);
          hb = lerp(leftRGB[2], rightRGB[2], t);
        } else if (leftRGB) {
          [hr, hg, hb] = leftRGB;
        } else if (rightRGB) {
          [hr, hg, hb] = rightRGB;
        } else {
          hr = 20;
          hg = 22;
          hb = 28;
        }

        let topRGB = null;
        let topDist = 999;
        for (let yy = y - 1; yy >= Math.max(0, y - 48); yy--) {
          const tidx = yy * FILL_W + xx;
          if (!dilatedMaskData[tidx]) {
            const tp = tidx * 4;
            topRGB = [srcCopy[tp], srcCopy[tp + 1], srcCopy[tp + 2]];
            topDist = y - yy;
            break;
          }
        }

        if (topRGB) {
          const topWeight =
            !leftRGB && !rightRGB ? 1.0 : clamp(1 - topDist / 42, 0, 0.42);
          hr = lerp(hr, topRGB[0], topWeight);
          hg = lerp(hg, topRGB[1], topWeight);
          hb = lerp(hb, topRGB[2], topWeight);
        }

        const outP = (row + xx) * 4;
        px[outP] = Math.round(hr);
        px[outP + 1] = Math.round(hg);
        px[outP + 2] = Math.round(hb);
        px[outP + 3] = 255;
      }
    }
  }

  fCtx.putImageData(imgData, 0, 0);

  const sharpCtx = buf.sharpBg.ctx;
  sharpCtx.save();
  sharpCtx.clearRect(0, 0, W, H);
  sharpCtx.drawImage(sourceCanvas, 0, 0, W, H);
  sharpCtx.globalCompositeOperation = "destination-out";
  try {
    sharpCtx.filter = "blur(8px)";
  } catch (_) {}
  sharpCtx.drawImage(maskCanvas, 0, 0, W, H);
  sharpCtx.drawImage(maskCanvas, 0, 0, W, H);
  sharpCtx.filter = "none";
  sharpCtx.restore();

  const tCtx = targetBuf.ctx;
  tCtx.save();
  tCtx.clearRect(0, 0, W, H);
  try {
    tCtx.filter = "blur(4px)";
  } catch (_) {}
  tCtx.drawImage(buf.fillImg.canvas, 0, 0, W, H);
  tCtx.filter = "none";
  tCtx.drawImage(buf.sharpBg.canvas, 0, 0, W, H);
  tCtx.restore();
}

// ============================================================================
// 4. Silhouette Interior, Contour Edge & Outward Normal Sampler
// ============================================================================
export function sampleSilhouette() {
  const sCtx = buf.sample.ctx;
  sCtx.clearRect(0, 0, SAMPLE_W, SAMPLE_H);
  sCtx.drawImage(buf.person.canvas, 0, 0, SAMPLE_W, SAMPLE_H);
  const data = sCtx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;

  const scaleX = W / SAMPLE_W;
  const scaleY = H / SAMPLE_H;

  const interior = [];
  const contours = [];

  let minX = SAMPLE_W;
  let minY = SAMPLE_H;
  let maxX = 0;
  let maxY = 0;
  let sumX = 0;
  let sumY = 0;
  let count = 0;

  const alphaAt = (x, y) => {
    if (x < 0 || y < 0 || x >= SAMPLE_W || y >= SAMPLE_H) return 0;
    return data[(y * SAMPLE_W + x) * 4 + 3];
  };

  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE_W; x++) {
      const a = alphaAt(x, y);
      if (a < 130) continue;

      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      sumX += x;
      sumY += y;
      count++;

      let emptyCount = 0;
      let nx = 0;
      let ny = 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          if (alphaAt(x + ox, y + oy) < 95) {
            emptyCount++;
            nx += ox;
            ny += oy;
          }
        }
      }

      const wx = (x + 0.5) * scaleX;
      const wy = (y + 0.5) * scaleY;

      if (emptyCount > 0) {
        const len = Math.hypot(nx, ny) || 1;
        contours.push({ x: wx, y: wy, nx: nx / len, ny: ny / len });
      } else if ((x + y) % 2 === 0) {
        interior.push({ x: wx, y: wy });
      }
    }
  }

  if (count < 20) {
    runtime.bodyBounds = {
      minX: W * 0.32,
      minY: H * 0.16,
      maxX: W * 0.68,
      maxY: H,
      cx: W * 0.5,
      cy: H * 0.58,
      w: W * 0.36,
      h: H * 0.84,
    };
    runtime.bodyPoints = [];
    runtime.contourPoints = [];
    for (let i = 0; i < 90; i++) {
      const a = (i / 90) * TAU;
      const rx = W * 0.15;
      const ry = H * 0.36;
      const cx = W * 0.5 + Math.cos(a) * rx;
      const cy = H * 0.56 + Math.sin(a) * ry;
      runtime.contourPoints.push({
        x: cx,
        y: cy,
        nx: Math.cos(a),
        ny: Math.sin(a),
      });
      runtime.bodyPoints.push({
        x: lerp(W * 0.5, cx, Math.random()),
        y: lerp(H * 0.56, cy, Math.random()),
      });
    }
    return;
  }

  const cx = (sumX / count) * scaleX;
  const cy = (sumY / count) * scaleY;
  const wMinX = minX * scaleX;
  const wMaxX = (maxX + 1) * scaleX;
  const wMinY = minY * scaleY;
  const wMaxY = (maxY + 1) * scaleY;

  runtime.bodyBounds = {
    minX: wMinX,
    minY: wMinY,
    maxX: wMaxX,
    maxY: wMaxY,
    cx,
    cy,
    w: Math.max(80, wMaxX - wMinX),
    h: Math.max(120, wMaxY - wMinY),
  };

  runtime.contourPoints = contours;
  runtime.bodyPoints = interior.length ? interior : contours;
}

function getBodyAnchor(preferContour = false) {
  const b = runtime.bodyBounds;
  if (preferContour && runtime.contourPoints.length > 0) {
    return pick(runtime.contourPoints);
  }
  if (runtime.bodyPoints.length > 0) {
    const pt = pick(runtime.bodyPoints);
    const dx = pt.x - b.cx;
    const dy = pt.y - b.cy;
    const l = Math.hypot(dx, dy) || 1;
    return { x: pt.x, y: pt.y, nx: dx / l, ny: dy / l };
  }
  const a = rand(0, TAU);
  return {
    x: b.cx + Math.cos(a) * (b.w * 0.34),
    y: b.cy + Math.sin(a) * (b.h * 0.36),
    nx: Math.cos(a),
    ny: Math.sin(a),
  };
}

// ============================================================================
// 5. Anticipation Edge-Twitch Feathers (Cloak/Hair Starting to Shred)
// ============================================================================
export function spawnEdgeTwitchFeathers(count = 36) {
  runtime.edgeTwitchFeathers = [];
  for (let i = 0; i < count; i++) {
    const p = getBodyAnchor(true);
    const speed = rand(65, 220);
    runtime.edgeTwitchFeathers.push({
      x: p.x + rand(-8, 8),
      y: p.y + rand(-8, 8),
      vx: p.nx * speed + rand(-35, 35),
      vy: p.ny * speed - rand(32, 108),
      rot: Math.atan2(p.ny, p.nx) + rand(-0.6, 0.6),
      vRot: rand(-4.5, 4.5),
      scale: rand(0.28, 0.64),
      type: randInt(0, FEATHER_TYPES.length - 1),
      delay: rand(0, 0.48),
      life: rand(0.95, 1.8),
      age: 0,
      tumble: rand(0, TAU),
      tumbleSpeed: rand(3.2, 8.0),
    });
  }
}

export function updateAndDrawEdgeTwitchFeathers(
  targetCtx,
  dtSec,
  alphaScale = 1,
) {
  const list = runtime.edgeTwitchFeathers;
  if (!list.length) return;

  for (let i = list.length - 1; i >= 0; i--) {
    const f = list[i];
    f.age += dtSec;
    if (f.age < f.delay) continue;

    const lifeT = (f.age - f.delay) / f.life;
    if (lifeT >= 1) {
      list.splice(i, 1);
      continue;
    }

    f.vx *= Math.pow(0.28, dtSec);
    f.vy = f.vy * Math.pow(0.35, dtSec) + 75 * dtSec;
    f.x += f.vx * dtSec;
    f.y += f.vy * dtSec;
    f.rot += f.vRot * dtSec;
    f.tumble += f.tumbleSpeed * dtSec;

    const alpha = clamp((1 - smoothstep(0.65, 1, lifeT)) * alphaScale, 0, 1);
    if (alpha < 0.02) continue;

    const spr = getFeatherSprite(f.type);
    const rollY = Math.cos(f.tumble);
    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.translate(f.x, f.y);
    targetCtx.rotate(f.rot);
    targetCtx.scale(
      f.scale,
      f.scale * Math.sign(rollY || 1) * Math.max(0.24, Math.abs(rollY)),
    );
    targetCtx.drawImage(spr, -spr.width * 0.5, -spr.height * 0.5);
    targetCtx.restore();
  }
}

// ============================================================================
// 6. Burst, Vortex & Swarm Spawners (Authentic Itachi Uchiha Choreography)
// ============================================================================
function createCrowTrail() {
  return {
    xs: new Float32Array(TRAIL_MAX_PTS),
    ys: new Float32Array(TRAIL_MAX_PTS),
    head: 0,
    len: 0,
    lastX: NaN,
    lastY: NaN,
  };
}

function pushTrailPoint(crow, x, y) {
  const tr = crow.trail;
  if (!Number.isNaN(tr.lastX)) {
    const dx = x - tr.lastX;
    const dy = y - tr.lastY;
    if (dx * dx + dy * dy < 8) return;
  }
  tr.xs[tr.head] = x;
  tr.ys[tr.head] = y;
  tr.lastX = x;
  tr.lastY = y;
  tr.head = (tr.head + 1) % TRAIL_MAX_PTS;
  if (tr.len < TRAIL_MAX_PTS) tr.len++;
}

function buildDissolveSeeds(mode = "vanish") {
  dissolveField = null;
  const b = runtime.bodyBounds;
  const maxR = Math.max(b.w, b.h) * 0.58;
  const seeds = [];

  const contourStep = Math.max(
    1,
    Math.floor(runtime.contourPoints.length / 88),
  );
  for (let i = 0; i < runtime.contourPoints.length; i += contourStep) {
    const pt = runtime.contourPoints[i];
    const distNorm = clamp(Math.hypot(pt.x - b.cx, pt.y - b.cy) / maxR, 0, 1);
    const triggerAt =
      mode === "vanish"
        ? clamp(0.02 + rand(0, 0.24) + (1 - distNorm) * 0.08, 0, 0.42)
        : clamp(0.56 + distNorm * 0.34 + rand(-0.06, 0.06), 0.38, 0.96);

    seeds.push({
      x: pt.x + rand(-8, 8),
      y: pt.y + rand(-8, 8),
      angle: Math.atan2(pt.ny, pt.nx) + rand(-0.35, 0.35),
      size: rand(34, 76),
      stretch: rand(1.15, 1.85),
      shapeIdx: randInt(0, WEDGE_SHAPES.length - 1),
      triggerAt,
      growDur: rand(0.14, 0.28),
    });
  }

  const interiorStep = Math.max(1, Math.floor(runtime.bodyPoints.length / 96));
  for (let i = 0; i < runtime.bodyPoints.length; i += interiorStep) {
    const pt = runtime.bodyPoints[i];
    const distNorm = clamp(Math.hypot(pt.x - b.cx, pt.y - b.cy) / maxR, 0, 1);
    const triggerAt =
      mode === "vanish"
        ? clamp((1 - distNorm) * 0.72 + rand(-0.08, 0.14), 0.06, 0.88)
        : clamp(distNorm * 0.74 + rand(-0.08, 0.1), 0.0, 0.88);

    seeds.push({
      x: pt.x,
      y: pt.y,
      angle: rand(0, TAU),
      size: rand(44, 96),
      stretch: rand(1.1, 1.65),
      shapeIdx: randInt(0, WEDGE_SHAPES.length - 1),
      triggerAt,
      growDur: rand(0.16, 0.3),
    });
  }

  seeds.push({
    x: b.cx,
    y: b.cy,
    angle: rand(0, TAU),
    size: maxR * 0.65,
    stretch: 1.2,
    shapeIdx: 0,
    triggerAt: mode === "vanish" ? 0.64 : 0.0,
    growDur: 0.34,
  });

  runtime.dissolveSeeds = seeds;
}

function buildSpeedLines(count = 56, mode = "vanish") {
  const b = runtime.bodyBounds;
  const lines = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * TAU + rand(-0.06, 0.06);
    const isAccent = Math.random() < 0.24;
    lines.push({
      cx: b.cx + rand(-24, 24),
      cy: lerp(b.minY, b.cy, 0.54) + rand(-18, 18),
      angle,
      rInner: rand(135, 290),
      len: rand(260, 740),
      width: isAccent ? rand(3.0, 8.0) : rand(1.2, 5.0),
      speed: rand(760, 1650) * (mode === "appear" ? -1 : 1),
      isAccent,
      jitterSeed: rand(0, 100),
    });
  }
  runtime.speedLines = lines;
}

function buildSmokes(count, mode = "vanish") {
  const smokes = [];
  const total = clamp(Math.round(count), 0, 90);
  for (let i = 0; i < total; i++) {
    const anchor = getBodyAnchor(i < total * 0.62);
    const speed = mode === "vanish" ? rand(85, 250) : rand(55, 165);
    const x = anchor.x + rand(-20, 20);
    const y = anchor.y + rand(-20, 20);
    const offset = mode === "appear" ? rand(110, 270) : 0;
    smokes.push({
      x: x + anchor.nx * offset,
      y: y + anchor.ny * offset,
      originX: x + anchor.nx * offset,
      originY: y + anchor.ny * offset,
      targetX: x,
      targetY: y,
      curl: rand(-42, 42),
      vx: anchor.nx * speed + rand(-48, 48),
      vy: anchor.ny * speed - rand(26, 96),
      rot: rand(0, TAU),
      vRot: rand(-0.68, 0.68),
      variant: randInt(0, SMOKE_VARIANTS - 1),
      startScale: rand(0.34, 0.72),
      endScale: rand(1.25, 2.55),
      delay: mode === "vanish" ? rand(0.0, 0.65) : rand(0.05, 0.85),
      life: mode === "vanish" ? rand(1.4, 2.5) : rand(1.15, 2.15),
      age: 0,
      maxAlpha: rand(0.58, 0.88),
    });
  }
  runtime.smokes = smokes;
}

function buildInkSplats(count = 28, mode = "vanish") {
  const splats = [];
  for (let i = 0; i < count; i++) {
    const anchor = getBodyAnchor(true);
    const speed = rand(220, 620);
    splats.push({
      x: anchor.x,
      y: anchor.y,
      vx: anchor.nx * speed + rand(-80, 80),
      vy: anchor.ny * speed + rand(-80, 80),
      rot: Math.atan2(anchor.ny, anchor.nx),
      variant: randInt(0, SPLAT_VARIANTS - 1),
      scale: rand(0.45, 1.22),
      delay: mode === "appear" ? rand(1.45, 1.88) : rand(0.0, 0.55),
      life: rand(0.34, 0.62),
      age: 0,
    });
  }
  runtime.inkSplats = splats;
}

function makeFeatherParticle(opts) {
  return {
    x: opts.x,
    y: opts.y,
    vx: opts.vx,
    vy: opts.vy,
    rot: opts.rot ?? rand(0, TAU),
    vRot: opts.vRot ?? rand(-3.6, 3.6),
    tumble: rand(0, TAU),
    tumbleSpeed: rand(2.2, 6.2),
    swayPhase: rand(0, TAU),
    swayFreq: rand(1.5, 3.1),
    swayAmp: rand(44, 108),
    gravity: rand(34, 82),
    drag: rand(1.3, 2.4),
    scale: opts.scale ?? rand(0.3, 0.86),
    type: opts.type ?? randInt(0, FEATHER_TYPES.length - 1),
    delay: opts.delay ?? 0,
    life: opts.life ?? rand(3.0, 5.4),
    age: 0,
    alphaMax: opts.alphaMax ?? rand(0.76, 1.0),
    isAmbient: Boolean(opts.isAmbient),
  };
}

function buildFeathers(count, mode = "vanish") {
  const feathers = [];
  const total = clamp(Math.round(count), 14, 210);
  for (let i = 0; i < total; i++) {
    const anchor = getBodyAnchor(Math.random() < 0.65);
    const speed = mode === "vanish" ? rand(120, 490) : rand(95, 370);
    feathers.push(
      makeFeatherParticle({
        x:
          mode === "appear"
            ? anchor.x + anchor.nx * rand(220, 520)
            : anchor.x + rand(-16, 16),
        y:
          mode === "appear"
            ? anchor.y + anchor.ny * rand(160, 440)
            : anchor.y + rand(-16, 16),
        vx:
          mode === "appear"
            ? -anchor.nx * speed
            : anchor.nx * speed + rand(-90, 90),
        vy:
          mode === "appear"
            ? -anchor.ny * speed - rand(15, 55)
            : anchor.ny * speed - rand(45, 165),
        delay: mode === "appear" ? rand(0.06, 0.95) : rand(0, 0.65),
      }),
    );
  }
  runtime.activeFeathers = feathers;
}

function buildEmbers(count) {
  const embers = [];
  for (let i = 0; i < count; i++) {
    embers.push({
      x: rand(0, W),
      y: rand(H * 0.22, H * 1.05),
      vx: rand(-34, 34),
      vy: rand(-75, -175),
      r: rand(1.3, 3.9),
      flickerPhase: rand(0, TAU),
      life: rand(2.5, 4.6),
      age: 0,
    });
  }
  runtime.embers = embers;
}

export function spawnAnimeVanishBurst() {
  const preset = getActivePreset();
  const b = runtime.bodyBounds;
  const total = clamp(Math.round(settings.crowDensity), 60, 260);
  const style = settings.flightStyle || "vortex";
  const globalSwirl = Math.random() < 0.5 ? 1 : -1;
  const gustDir = Math.random() < 0.5 ? 1 : -1;

  // Define 4 cohesive slipstream exit lanes so crows flock together like an anime murder
  const streamAngles = [
    -Math.PI * 0.82 + rand(-0.12, 0.12),
    -Math.PI * 0.22 + rand(-0.12, 0.12),
    Math.PI * 0.16 + rand(-0.12, 0.12),
    Math.PI * 0.86 + rand(-0.12, 0.12),
  ];

  buildDissolveSeeds("vanish");
  buildSpeedLines(preset.halftone ? 72 : 54, "vanish");
  buildSmokes(settings.smokeCount, "vanish");
  buildInkSplats(30, "vanish");
  buildFeathers(settings.featherCount, "vanish");
  buildEmbers(
    preset.emberCount || (preset.id === "shippuden" ? 14 : 0),
  );

  const crows = [];
  const frontQuota = style === "wipe" ? 0.36 : 0.17;
  const backQuota = style === "wipe" ? 0.2 : 0.28;

  for (let i = 0; i < total; i++) {
    const rLayer = Math.random();
    let layer = "mid";
    let baseScale;
    let maxScale;
    let speed;
    let pose;
    let delay;
    let life;
    let hasTrail = false;

    if (rLayer < backQuota) {
      // Layer 1: Deep atmospheric murder spiraling upward in background
      layer = "back";
      baseScale = rand(0.24, 0.42);
      maxScale = baseScale * rand(1.18, 1.55);
      speed = rand(300, 540);
      pose = pick(["side", "bank", "soar", "dive"]);
      delay = rand(0.0, 0.35);
      life = rand(2.3, 3.5);
      hasTrail = Math.random() < 0.2;
    } else if (rLayer < 1 - frontQuota) {
      // Layer 2: Primary body-shattering Itachi crow flock
      layer = "mid";
      baseScale = rand(0.46, 0.84);
      maxScale = baseScale * rand(1.26, 1.74);
      speed = rand(470, 860);
      pose = pick(["side", "side", "bank", "soar", "dive", "burst"]);
      delay = rand(0.06, 0.62);
      life = rand(1.85, 2.95);
      hasTrail = Math.random() < 0.56;
    } else {
      // Layer 3: Menacing foreground crows sweeping toward & across the camera lens
      layer = "front";
      baseScale = rand(0.76, 1.16);
      maxScale = style === "wipe" ? rand(2.05, 2.85) : rand(1.78, 2.5);
      speed = rand(640, 1080);
      pose =
        style === "wipe" || Math.random() < 0.48
          ? "rush"
          : pick(["side", "bank", "soar"]);
      delay = rand(0.16, 0.64);
      life = rand(1.15, 1.85);
      hasTrail = Math.random() < 0.74;
    }

    const spawnFromContour =
      layer === "mid" ? Math.random() < 0.74 : Math.random() < 0.48;
    const anchor = getBodyAnchor(spawnFromContour);

    const streamAngle = streamAngles[i % streamAngles.length];
    const vortexSign = Math.random() < 0.86 ? globalSwirl : -globalSwirl;

    let angle;
    if (style === "gust") {
      angle = (gustDir > 0 ? -0.24 : Math.PI + 0.24) + rand(-0.28, 0.28);
    } else if (style === "vortex") {
      const radial = Math.atan2(anchor.y - b.cy, anchor.x - b.cx);
      angle = lerp(radial + vortexSign * 1.15, streamAngle, 0.35) + rand(-0.28, 0.28);
    } else {
      angle = Math.atan2(anchor.ny - 0.18, anchor.nx) + rand(-0.52, 0.52);
    }

    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed - rand(28, 105);

    crows.push({
      mode: "vanish",
      flightStyle: style,
      isHero: false,
      layer,
      pose,
      x: anchor.x + rand(-12, 12),
      y: anchor.y + rand(-12, 12),
      vx,
      vy,
      renderVx: vx,
      renderVy: vy,
      prevHeading: Math.atan2(vy, vx),
      turnBank: 0,
      flipSign: vx < 0 ? -1 : 1,
      vortexSign,
      gustSign: gustDir,
      streamAngle,
      ax: style === "gust" ? gustDir * rand(140, 320) : rand(-95, 95),
      ay: rand(-175, -45),
      baseScale,
      maxScale,
      scale: baseScale,
      flapPhase: rand(0, 1),
      flapSpeed: rand(2.35, 3.65),
      glideTimer: rand(0.38, 0.92),
      glideHold: 0,
      nextFeatherAt:
        layer !== "back" && Math.random() < 0.32 ? rand(0.28, 0.95) : 99,
      delay,
      age: 0,
      life,
      swirlBias:
        vortexSign *
        (style === "vortex" ? rand(240, 490) : rand(85, 220)) *
        (layer === "back" ? 1.2 : 0.92),
      curveAmp: rand(-155, 155),
      curveFreq: rand(1.9, 3.9),
      hasTrail,
      accentTrail: layer === "front" || Math.random() < 0.28,
      trail: createCrowTrail(),
      alpha: 0,
      bankRoll: rand(-0.24, 0.24),
      hatchBurst: Math.random() < 0.22,
      started: false,
    });
  }

  // Four signature Itachi "Camera-Wipe" Hero Crows erupting from shoulders & chest
  const heroSpecs = [
    { side: -1, yFrac: 0.38, pose: "rush", delay: 0.1, maxSc: 2.65 },
    { side: 1, yFrac: 0.44, pose: "rush", delay: 0.22, maxSc: 2.75 },
    { side: -1, yFrac: 0.62, pose: "bank", delay: 0.32, maxSc: 2.3 },
    { side: 1, yFrac: 0.28, pose: "side", delay: 0.16, maxSc: 2.25 },
  ];
  for (const h of heroSpecs) {
    const dir = style === "gust" ? gustDir : h.side;
    const vx = dir * rand(290, 460);
    const vy = rand(-165, -55);
    crows.push({
      mode: "vanish",
      flightStyle: style,
      isHero: true,
      layer: "front",
      pose: h.pose,
      x: b.cx + h.side * b.w * rand(0.14, 0.28),
      y: lerp(b.minY, b.maxY, h.yFrac),
      vx,
      vy,
      renderVx: vx,
      renderVy: vy,
      prevHeading: Math.atan2(vy, vx),
      turnBank: 0,
      flipSign: dir,
      vortexSign: h.side,
      gustSign: gustDir,
      streamAngle: dir > 0 ? -0.25 : Math.PI + 0.25,
      ax: dir * 220,
      ay: -95,
      baseScale: 0.74,
      maxScale: h.maxSc,
      scale: 0.74,
      flapPhase: rand(0, 1),
      flapSpeed: 3.1,
      glideTimer: 0.65,
      glideHold: 0,
      nextFeatherAt: rand(0.22, 0.55),
      delay: h.delay,
      age: 0,
      life: 1.52,
      swirlBias: h.side * 165,
      curveAmp: h.side * 82,
      curveFreq: 2.5,
      hasTrail: true,
      accentTrail: true,
      trail: createCrowTrail(),
      alpha: 0,
      bankRoll: h.side * 0.2,
      hatchBurst: true,
      started: false,
    });
  }

  runtime.crows = crows;
  runtime.impactTotal = settings.hitStop ? (preset.id === "manga" ? 3 : 2) : 0;
  runtime.impactFrames = runtime.impactTotal;
  runtime.flashAlpha = preset.id === "manga" ? 0.62 : 0.42;
  runtime.flashColor = preset.flashTint;
  runtime.chromaSplit = preset.chromaticSplit || 4;
}

export function spawnAnimeAppearSwarm() {
  const preset = getActivePreset();
  const b = runtime.bodyBounds;
  const total = clamp(Math.round(settings.crowDensity * 0.98), 60, 255);
  const style = settings.flightStyle || "vortex";
  const globalSwirl = Math.random() < 0.5 ? 1 : -1;
  const gustDir = Math.random() < 0.5 ? 1 : -1;

  // 4 sweeping entry corridors so the returning murder pours in like coordinated streams
  const corridors = [
    -Math.PI * 0.78,
    -Math.PI * 0.22,
    Math.PI * 0.2,
    Math.PI * 0.82,
  ];

  buildDissolveSeeds("appear");
  buildSpeedLines(preset.halftone ? 66 : 48, "appear");
  buildSmokes(Math.round(settings.smokeCount * 0.92), "appear");
  buildInkSplats(24, "appear");
  buildFeathers(Math.round(settings.featherCount * 0.95), "appear");
  buildEmbers(
    preset.emberCount || (preset.id === "shippuden" ? 14 : 0),
  );

  const crows = [];
  const frontQuota = style === "wipe" ? 0.34 : 0.18;

  for (let i = 0; i < total; i++) {
    const rLayer = Math.random();
    const layer =
      rLayer < 0.26 ? "back" : rLayer < 1 - frontQuota ? "mid" : "front";
    const target = getBodyAnchor(Math.random() < 0.52);

    let entryAngle;
    if (style === "gust") {
      entryAngle = (gustDir > 0 ? Math.PI : 0) + rand(-0.42, 0.42);
    } else if (style === "vortex") {
      entryAngle = corridors[i % corridors.length] + rand(-0.34, 0.34);
    } else {
      entryAngle = rand(0, TAU);
    }

    const entryDist = rand(W * 0.6, W * 0.96);
    const p0x = b.cx + Math.cos(entryAngle) * entryDist;
    const p0y = b.cy + Math.sin(entryAngle) * entryDist * 0.68 + rand(-85, 85);

    const swirlSign = Math.random() < 0.88 ? globalSwirl : -globalSwirl;
    const swirlArc = style === "vortex" ? 1.45 : 0.95;
    const p1x =
      lerp(p0x, b.cx, 0.32) +
      Math.cos(entryAngle + swirlSign * swirlArc) * rand(210, 420);
    const p1y =
      lerp(p0y, b.cy, 0.32) +
      Math.sin(entryAngle + swirlSign * swirlArc) * rand(140, 290);
    const p2x =
      b.cx + Math.cos(entryAngle + swirlSign * swirlArc * 1.9) * rand(105, 240);
    const p2y =
      b.cy +
      Math.sin(entryAngle + swirlSign * swirlArc * 1.9) * rand(80, 185) -
      24;

    const baseScale =
      layer === "back"
        ? rand(0.25, 0.44)
        : layer === "mid"
          ? rand(0.48, 0.86)
          : rand(0.84, 1.28);
    const startScale =
      layer === "front" && style === "wipe"
        ? baseScale * 1.45
        : baseScale * (layer === "front" ? 0.72 : 0.8);
    const maxScale = layer === "front" ? rand(1.8, 2.55) : baseScale * 1.34;

    const delay =
      layer === "back"
        ? rand(0.0, 0.3)
        : layer === "mid"
          ? rand(0.08, 0.52)
          : rand(0.16, 0.62);
    const convergeDur =
      layer === "back"
        ? rand(1.22, 1.62)
        : layer === "mid"
          ? rand(1.16, 1.54)
          : rand(1.1, 1.44);

    const peelPast = layer === "front" || Math.random() < 0.2;
    const life = peelPast
      ? delay + convergeDur + rand(1.05, 1.75)
      : delay + convergeDur + rand(0.22, 0.46);

    const exitAngle =
      style === "gust"
        ? (gustDir > 0 ? 0 : Math.PI) + rand(-0.32, 0.32)
        : entryAngle + Math.PI + rand(-0.48, 0.48);
    const exitSpeed = layer === "front" ? rand(640, 1060) : rand(440, 760);

    crows.push({
      mode: "appear",
      flightStyle: style,
      isHero: layer === "front" && i % 5 === 0,
      layer,
      pose:
        layer === "front" && (style === "wipe" || Math.random() < 0.48)
          ? "rush"
          : pick(["side", "side", "bank", "soar", "dive"]),
      x: p0x,
      y: p0y,
      vx: 0,
      vy: 0,
      prevHeading: entryAngle + Math.PI,
      turnBank: 0,
      flipSign: Math.cos(entryAngle + Math.PI) < 0 ? -1 : 1,
      p0x,
      p0y,
      p1x,
      p1y,
      p2x,
      p2y,
      p3x: target.x,
      p3y: target.y,
      swirlAngle0: entryAngle,
      swirlSpin:
        swirlSign * (style === "vortex" ? rand(3.4, 6.2) : rand(1.8, 3.4)),
      swirlRadius:
        style === "vortex"
          ? layer === "back"
            ? rand(130, 260)
            : layer === "mid"
              ? rand(95, 215)
              : rand(75, 155)
          : rand(55, 135),
      peelPast,
      exitVx: Math.cos(exitAngle) * exitSpeed,
      exitVy: Math.sin(exitAngle) * exitSpeed * 0.72 - rand(45, 140),
      startScale,
      baseScale,
      maxScale,
      scale: startScale,
      flapPhase: rand(0, 1),
      flapSpeed: rand(2.7, 4.4),
      glideTimer: rand(0.35, 0.85),
      glideHold: 0,
      nextFeatherAt:
        layer !== "back" && Math.random() < 0.28 ? rand(0.35, 1.1) : 99,
      delay,
      age: 0,
      convergeDur,
      life: life - delay,
      hasTrail: layer !== "back" && Math.random() < 0.6,
      accentTrail: layer === "front" || Math.random() < 0.28,
      trail: createCrowTrail(),
      alpha: 0,
      bankRoll: rand(-0.22, 0.22),
      started: false,
    });
  }

  runtime.crows = crows;
  runtime.impactTotal = settings.hitStop ? 2 : 0;
  runtime.impactFrames = 0;
  runtime.flashAlpha = 0.16;
  runtime.flashColor = preset.flashTint;
  runtime.chromaSplit = 0;
}

// Live Ambient Genjutsu Flurry: Summons an Itachi crow swirl & feather shower
// across the live feed WITHOUT hiding/vanishing the user!
export function spawnCrowFlurry() {
  sampleSilhouette();
  const preset = getActivePreset();
  const b = runtime.bodyBounds;
  const count = clamp(Math.round(settings.crowDensity * 0.36), 24, 72);
  const swirl = Math.random() < 0.5 ? 1 : -1;

  for (let i = 0; i < count; i++) {
    const layer = i < count * 0.3 ? "back" : i < count * 0.8 ? "mid" : "front";
    const fromLeft = i % 2 === 0;
    const startX = fromLeft ? rand(-220, -40) : rand(W + 40, W + 220);
    const startY = rand(H * 0.12, H * 0.92);
    const dir = fromLeft ? 1 : -1;
    const spd =
      layer === "front"
        ? rand(680, 1020)
        : layer === "mid"
          ? rand(480, 760)
          : rand(320, 520);
    const baseScale =
      layer === "front"
        ? rand(0.88, 1.35)
        : layer === "mid"
          ? rand(0.46, 0.78)
          : rand(0.25, 0.42);

    runtime.crows.push({
      mode: "vanish",
      flightStyle: "vortex",
      isHero: layer === "front",
      layer,
      pose:
        layer === "front" && Math.random() < 0.45
          ? "rush"
          : pick(["side", "bank", "soar"]),
      x: startX,
      y: startY,
      vx: dir * spd,
      vy: rand(-160, 45),
      renderVx: dir * spd,
      renderVy: -55,
      prevHeading: dir > 0 ? 0 : Math.PI,
      turnBank: 0,
      flipSign: dir,
      vortexSign: swirl,
      gustSign: dir,
      streamAngle: dir > 0 ? -0.15 : Math.PI + 0.15,
      ax: dir * 60,
      ay: rand(-85, -20),
      baseScale,
      maxScale: baseScale * (layer === "front" ? 1.65 : 1.25),
      scale: baseScale,
      flapPhase: rand(0, 1),
      flapSpeed: rand(2.4, 3.6),
      glideTimer: rand(0.3, 0.75),
      glideHold: 0,
      nextFeatherAt: rand(0.25, 0.85),
      delay: rand(0, 0.45),
      age: 0,
      life: rand(1.65, 2.6),
      swirlBias: swirl * rand(140, 290),
      curveAmp: rand(-130, 130),
      curveFreq: rand(2.0, 3.6),
      hasTrail: layer !== "back",
      accentTrail: layer === "front" || Math.random() < 0.35,
      trail: createCrowTrail(),
      alpha: 0,
      bankRoll: rand(-0.2, 0.2),
      hatchBurst: false,
      started: false,
    });
  }

  // Add drifting black feathers & subtle Tsukuyomi embers
  const fAdd = clamp(Math.round(settings.featherCount * 0.45), 18, 56);
  for (let i = 0; i < fAdd; i++) {
    if (runtime.activeFeathers.length >= MAX_ACTIVE_FEATHERS) break;
    const anchor = getBodyAnchor(true);
    runtime.activeFeathers.push(
      makeFeatherParticle({
        x: anchor.x + rand(-60, 60),
        y: anchor.y + rand(-60, 40),
        vx: anchor.nx * rand(80, 260) + rand(-80, 80),
        vy: -rand(60, 190),
        delay: rand(0, 0.4),
      }),
    );
  }

  const emberAdd = preset.id === "tsukuyomi" ? 24 : 10;
  for (let i = 0; i < emberAdd; i++) {
    runtime.embers.push({
      x: b.cx + rand(-W * 0.4, W * 0.4),
      y: rand(H * 0.35, H * 0.98),
      vx: rand(-32, 32),
      vy: rand(-85, -180),
      r: rand(1.4, 3.6),
      flickerPhase: rand(0, TAU),
      life: rand(2.0, 3.6),
      age: 0,
    });
  }

  triggerCameraImpulse(1.035, 4.5, 0.003);
  runtime.flashAlpha = Math.max(runtime.flashAlpha, 0.14);
  runtime.flashColor = preset.flashTint;
}

export function clearVfxPools() {
  runtime.crows = [];
  runtime.smokes = [];
  runtime.embers = [];
  runtime.dissolveSeeds = [];
  runtime.speedLines = [];
  runtime.inkSplats = [];
  runtime.activeFeathers = [];
  runtime.edgeTwitchFeathers = [];
  resetCameraRig();
}

// ============================================================================
// 7. Silhouette Distance-Field Dissolve / Reconstruction Compositor
// ============================================================================
let dissolveField = null;
const FIELD_W = 384;
const FIELD_H = 216;

function prepareDissolveField() {
  const surface = makeCanvas(FIELD_W, FIELD_H, true);
  const c = surface.ctx;
  c.drawImage(buf.person.canvas, 0, 0, FIELD_W, FIELD_H);
  const pixels = c.getImageData(0, 0, FIELD_W, FIELD_H).data;
  const distance = new Float32Array(FIELD_W * FIELD_H);
  const field = new Float32Array(distance.length);
  for (let y = 0; y < FIELD_H; y++) {
    for (let x = 0; x < FIELD_W; x++) {
      const i = y * FIELD_W + x;
      distance[i] =
        x === 0 ||
        y === 0 ||
        x === FIELD_W - 1 ||
        y === FIELD_H - 1 ||
        pixels[i * 4 + 3] < 96
          ? 0
          : 1000;
    }
  }
  for (let y = 1; y < FIELD_H; y++) {
    for (let x = 1; x < FIELD_W - 1; x++) {
      const i = y * FIELD_W + x;
      distance[i] = Math.min(
        distance[i],
        distance[i - 1] + 1,
        distance[i - FIELD_W] + 1,
        distance[i - FIELD_W - 1] + 1.414,
        distance[i - FIELD_W + 1] + 1.414,
      );
    }
  }
  for (let y = FIELD_H - 2; y >= 0; y--) {
    for (let x = FIELD_W - 2; x >= 1; x--) {
      const i = y * FIELD_W + x;
      distance[i] = Math.min(
        distance[i],
        distance[i + 1] + 1,
        distance[i + FIELD_W] + 1,
        distance[i + FIELD_W + 1] + 1.414,
        distance[i + FIELD_W - 1] + 1.414,
      );
    }
  }
  for (let y = 0; y < FIELD_H; y++) {
    for (let x = 0; x < FIELD_W; x++) {
      const i = y * FIELD_W + x;
      const n =
        valueNoise2D(x / 15, y / 12) * 0.58 +
        valueNoise2D(x / 5 + 41, y / 4) * 0.29 +
        valueNoise2D(x / 2, y / 2 + 19) * 0.13;
      field[i] = clamp(distance[i] / 28, 0, 1) * 0.56 + n * 0.44;
    }
  }
  const image = c.createImageData(FIELD_W, FIELD_H);
  for (let i = 0; i < field.length; i++) {
    image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = 255;
  }
  const mist = makeCanvas(FIELD_W, FIELD_H);
  const mistImage = mist.ctx.createImageData(FIELD_W, FIELD_H);
  for (let i = 0; i < field.length; i++) {
    const j = i * 4;
    mistImage.data[j] = 16;
    mistImage.data[j + 1] = 18;
    mistImage.data[j + 2] = 26;
  }
  const frays = [];
  const b = runtime.bodyBounds;
  if (b) {
    for (let i = 0; i < field.length; i += 15) {
      if (pixels[i * 4 + 3] < 155) continue;
      const x = ((i % FIELD_W) + 0.5) * (W / FIELD_W);
      const y = (Math.floor(i / FIELD_W) + 0.5) * (H / FIELD_H);
      const a = Math.atan2(y - b.cy, x - b.cx);
      frays.push({
        x,
        y,
        value: field[i],
        angle: a + (hash2D(i, 3) - 0.5) * 0.85,
        length: 11 + hash2D(i, 7) * 26,
        width: 1.6 + hash2D(i, 13) * 3.4,
      });
    }
  }
  return { surface, field, image, mist, mistImage, silhouette: pixels, frays };
}

export function buildDissolvedPerson(progress, mode = "vanish", timeSec = 0) {
  void timeSec;
  const p = clamp(progress, 0, 1);
  const wp = buf.workPerson.ctx;
  wp.save();
  wp.clearRect(0, 0, W, H);
  const visible = mode === "vanish" ? 1 - p : p;
  if (visible <= 0.001) {
    wp.restore();
    return buf.workPerson.canvas;
  }
  wp.drawImage(buf.person.canvas, 0, 0, W, H);
  if (visible >= 0.999) {
    wp.restore();
    return buf.workPerson.canvas;
  }
  if (!dissolveField) dissolveField = prepareDissolveField();
  const { surface, field, image, mist, mistImage, silhouette } = dissolveField;
  const threshold = (1 - visible) * 1.24 - 0.12;
  for (let i = 0; i < field.length; i++) {
    const alpha = smoothstep(threshold - 0.026, threshold + 0.026, field[i]);
    image.data[i * 4 + 3] = Math.round(255 * alpha);
    const band = 1 - smoothstep(0.02, 0.19, Math.abs(field[i] - threshold));
    mistImage.data[i * 4 + 3] = Math.round(
      silhouette[i * 4 + 3] * band * 0.82,
    );
  }
  surface.ctx.putImageData(image, 0, 0);
  mist.ctx.putImageData(mistImage, 0, 0);
  wp.globalCompositeOperation = "destination-in";
  wp.imageSmoothingEnabled = true;
  wp.drawImage(surface.canvas, 0, 0, W, H);
  wp.restore();
  return buf.workPerson.canvas;
}

export function drawDissolveMist(
  targetCtx,
  progress,
  timeSec,
  mode = "vanish",
) {
  if (!dissolveField || progress <= 0.005 || progress >= 0.995) return;
  const isManga = getActivePreset().id === "manga";

  if (!isManga) {
    targetCtx.save();
    targetCtx.globalAlpha = 0.78;
    try {
      targetCtx.filter = "blur(4px)";
    } catch (_) {}
    targetCtx.drawImage(
      dissolveField.mist.canvas,
      Math.sin(timeSec * 2.0) * 3,
      -3,
      W,
      H,
    );
    targetCtx.filter = "none";
    targetCtx.restore();
  }

  // Tapered black crow-wing plumage shards unzipping along the active fracture band
  const threshold = (mode === "vanish" ? progress : 1 - progress) * 1.24 - 0.12;
  targetCtx.save();
  targetCtx.fillStyle = isManga ? "#000000" : "#06070c";
  for (const f of dissolveField.frays) {
    const alpha = 1 - smoothstep(0.022, 0.115, Math.abs(f.value - threshold));
    if (alpha < 0.03) continue;
    targetCtx.save();
    targetCtx.globalAlpha = alpha * 0.86;
    targetCtx.translate(f.x, f.y);
    targetCtx.rotate(f.angle);
    targetCtx.beginPath();
    targetCtx.moveTo(-5, 0);
    targetCtx.quadraticCurveTo(
      f.length * 0.34,
      -f.width,
      f.length,
      -f.width * 0.18,
    );
    targetCtx.quadraticCurveTo(f.length * 0.34, f.width, -5, 0);
    targetCtx.fill();
    targetCtx.restore();
  }
  targetCtx.restore();
}

export function drawGenjutsuLight(targetCtx, strength) {
  if (getActivePreset().id === "manga" || strength < 0.01) return;
  const b = runtime.bodyBounds;
  if (!b) return;
  const radius = Math.max(b.w, b.h) * 0.82;
  if (radius <= 0) return;
  const isBloodMoon = getActivePreset().id === "tsukuyomi";
  const peak = isBloodMoon ? 0.22 : 0.15;
  const g = targetCtx.createRadialGradient(b.cx, b.cy, 0, b.cx, b.cy, radius);
  g.addColorStop(0, `rgba(175, 22, 42, ${clamp(strength * peak, 0, peak)})`);
  g.addColorStop(
    0.52,
    `rgba(120, 14, 30, ${clamp(strength * peak * 0.52, 0, peak)})`,
  );
  g.addColorStop(1, "rgba(80, 10, 20, 0)");
  targetCtx.save();
  targetCtx.globalCompositeOperation = "screen";
  targetCtx.fillStyle = g;
  targetCtx.fillRect(b.cx - radius, b.cy - radius, radius * 2, radius * 2);
  targetCtx.restore();
}

// ============================================================================
// 8. Physical Lighting: Dynamic Shadow Cast Behind Flock & Monochrome Grading
// ============================================================================
export function drawDynamicRoomShadow(targetCtx, intensity = 0.5) {
  if (!settings.roomShadow || intensity <= 0.01) return;
  const preset = getActivePreset();
  const b = runtime.bodyBounds;
  const a = clamp(intensity * preset.roomShadowAlpha, 0, 0.6);

  const grad = targetCtx.createRadialGradient(
    b.cx,
    b.cy,
    24,
    b.cx,
    b.cy,
    Math.max(b.w, b.h) * 0.96,
  );
  grad.addColorStop(0, `rgba(0, 0, 0, ${a.toFixed(3)})`);
  grad.addColorStop(0.55, `rgba(0, 0, 0, ${(a * 0.54).toFixed(3)})`);
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");

  targetCtx.save();
  targetCtx.fillStyle = grad;
  targetCtx.fillRect(0, 0, W, H);
  targetCtx.restore();
}

export function drawGradedBackground(targetCtx, sourceCanvas, monoAmount = 0) {
  const preset = getActivePreset();
  const m = settings.monoFlash
    ? clamp(monoAmount * preset.monoStrength, 0, 1)
    : 0;

  if (m < 0.02) {
    targetCtx.drawImage(sourceCanvas, 0, 0, W, H);
    return;
  }

  targetCtx.save();
  try {
    const sat = Math.round((1 - m) * 100);
    const con = Math.round(lerp(1, preset.monoContrast, m) * 100);
    const bri = Math.round(lerp(1, 0.88, m) * 100);
    targetCtx.filter = `saturate(${sat}%) contrast(${con}%) brightness(${bri}%)`;
  } catch (_) {}
  targetCtx.drawImage(sourceCanvas, 0, 0, W, H);
  targetCtx.filter = "none";

  // In Blood Moon (Tsukuyomi), tint the desaturated room withItachi's crimson moon wash
  if (preset.id === "tsukuyomi" && m > 0.08) {
    targetCtx.globalCompositeOperation = "multiply";
    targetCtx.fillStyle = `rgba(255, ${Math.round(lerp(255, 155, m))}, ${Math.round(lerp(255, 170, m))}, 1)`;
    targetCtx.fillRect(0, 0, W, H);
  }
  targetCtx.restore();
}

// ============================================================================
// 9. Stark Anime Hit-Stop Impact Frames & Radial Manga Speed Lines
// ============================================================================
export function drawMangaImpactFrame(targetCtx, frameIndex = 0, intensity = 1) {
  const preset = getActivePreset();
  const inverted = frameIndex % 2 === 1;
  const bgCol = inverted ? preset.impactBgDark : preset.impactBgLight;
  const inkCol = inverted ? preset.impactBgLight : preset.impactBgDark;
  const b = runtime.bodyBounds;
  const cx = b.cx;
  const cy = lerp(b.minY, b.cy, 0.52);

  targetCtx.save();
  targetCtx.globalAlpha = clamp(intensity, 0, 1);

  targetCtx.fillStyle = bgCol;
  targetCtx.fillRect(0, 0, W, H);

  if (preset.halftone) {
    const pat = getHalftonePattern(targetCtx);
    if (pat) {
      targetCtx.save();
      targetCtx.globalAlpha = 0.25 * intensity;
      targetCtx.fillStyle = pat;
      targetCtx.fillRect(0, 0, W, H);
      targetCtx.restore();
    }
  }

  const rays = 44;
  targetCtx.fillStyle = inkCol;
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * TAU + frameIndex * 0.17;
    const spread = 0.015 + hash2D(i, frameIndex + 3) * 0.048;
    const innerR = 78 + hash2D(i, frameIndex + 19) * 165;
    const outerR = W * 0.95;

    targetCtx.beginPath();
    targetCtx.moveTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
    targetCtx.lineTo(
      cx + Math.cos(a - spread) * outerR,
      cy + Math.sin(a - spread) * outerR,
    );
    targetCtx.lineTo(
      cx + Math.cos(a + spread) * outerR,
      cy + Math.sin(a + spread) * outerR,
    );
    targetCtx.closePath();
    targetCtx.fill();
  }

  const fx = buf.fx.ctx;
  fx.save();
  fx.clearRect(0, 0, W, H);
  fx.drawImage(buf.person.canvas, 0, 0, W, H);
  fx.globalCompositeOperation = "source-in";
  fx.fillStyle = inverted ? preset.impactAccent : preset.impactBgDark;
  fx.fillRect(0, 0, W, H);
  fx.restore();
  targetCtx.drawImage(buf.fx.canvas, 0, 0, W, H);

  targetCtx.strokeStyle = preset.impactAccent;
  targetCtx.lineWidth = 4.5;
  targetCtx.beginPath();
  targetCtx.moveTo(0, cy + 160);
  targetCtx.lineTo(W, cy - 190);
  targetCtx.stroke();

  targetCtx.restore();
}

export function drawSpeedLines(targetCtx, alpha, timeSec, progress = 0) {
  const preset = getActivePreset();
  // Full opaque speed lines in Manga; subtle atmospheric crimson/ink rush streaks in Tsukuyomi
  if (preset.id === "shippuden") return;
  const lines = runtime.speedLines;
  if (!lines.length || alpha <= 0.01) return;

  const presetScale = preset.id === "manga" ? 1.0 : 0.34;
  const boilT = settings.animeOnTwos
    ? Math.floor(timeSec * 12)
    : Math.floor(timeSec * 36);

  targetCtx.save();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (preset.id !== "manga" && i % 2 === 1) continue;
    const jitter = (hash2D(i, boilT) - 0.5) * 0.04;
    const a = l.angle + jitter;
    const dist = Math.max(88, l.rInner + progress * l.speed * 0.35);
    const x0 = l.cx + Math.cos(a) * dist;
    const y0 = l.cy + Math.sin(a) * dist;
    const x1 = l.cx + Math.cos(a) * (dist + l.len);
    const y1 = l.cy + Math.sin(a) * (dist + l.len);
    const perpX = -Math.sin(a) * l.width;
    const perpY = Math.cos(a) * l.width;

    targetCtx.globalAlpha = clamp(
      alpha * presetScale * (l.isAccent ? 0.9 : 0.65),
      0,
      1,
    );
    targetCtx.fillStyle = l.isAccent
      ? preset.speedLineAccent
      : preset.speedLineMain;
    targetCtx.beginPath();
    targetCtx.moveTo(x0, y0);
    targetCtx.lineTo(x1 + perpX, y1 + perpY);
    targetCtx.lineTo(x1 - perpX, y1 - perpY);
    targetCtx.closePath();
    targetCtx.fill();
  }
  targetCtx.restore();
}

// ============================================================================
// 10. Volumetric Smoke, Hatch Splats & Wing-Wake / Crimson-Eye Trails
// ============================================================================
export function updateAndDrawSmokes(
  targetCtx,
  dtSec,
  timeSec,
  mode = "vanish",
) {
  void timeSec;
  const list = runtime.smokes;
  if (!list.length) return;

  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i];
    s.age += dtSec;
    if (s.age < s.delay) continue;

    const lifeT = (s.age - s.delay) / s.life;
    if (lifeT >= 1) {
      list.splice(i, 1);
      continue;
    }

    const drag = mode === "appear" ? 1.9 : 2.1;
    const dragK = Math.exp(-drag * dtSec);
    if (mode === "appear") {
      const t = smoothstep(0, 1, lifeT);
      s.x = lerp(s.originX, s.targetX, t) + Math.sin(t * Math.PI) * s.curl;
      s.y = lerp(s.originY, s.targetY, t) - Math.sin(t * Math.PI) * 18;
    } else {
      s.vx *= dragK;
      s.vy = s.vy * dragK - 22 * dtSec;
      s.x += s.vx * dtSec;
      s.y += s.vy * dtSec;
    }
    s.rot += s.vRot * dtSec;

    const scale = lerp(s.startScale, s.endScale, easeOutCubic(lifeT));
    const fadeIn = smoothstep(0, 0.16, lifeT);
    const fadeOut = 1 - smoothstep(0.42, 1.0, lifeT);
    const alpha = fadeIn * fadeOut * s.maxAlpha;
    if (alpha < 0.02) continue;

    const spr = getSmokeSprite(s.variant);

    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.translate(s.x, s.y);
    targetCtx.rotate(s.rot);
    targetCtx.scale(scale, scale);
    targetCtx.drawImage(spr, -spr.width * 0.5, -spr.height * 0.5);
    targetCtx.restore();
  }
}

export function updateAndDrawSplats(targetCtx, dtSec) {
  const list = runtime.inkSplats;
  if (!list.length) return;

  for (let i = list.length - 1; i >= 0; i--) {
    const sp = list[i];
    sp.age += dtSec;
    if (sp.age < sp.delay) continue;

    const t = (sp.age - sp.delay) / sp.life;
    if (t >= 1) {
      list.splice(i, 1);
      continue;
    }

    const dragK = Math.exp(-4.0 * dtSec);
    sp.vx *= dragK;
    sp.vy *= dragK;
    sp.x += sp.vx * dtSec;
    sp.y += sp.vy * dtSec;

    const sc = sp.scale * lerp(0.55, 1.5, easeOutExpo(t));
    const alpha = (1 - t * t) * 0.9;
    const spr = getSplatSprite(sp.variant);

    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.translate(sp.x, sp.y);
    targetCtx.rotate(sp.rot);
    targetCtx.scale(sc, sc);
    targetCtx.drawImage(spr, -spr.width * 0.5, -spr.height * 0.5);
    targetCtx.restore();
  }
}

function drawInkRibbonTrail(targetCtx, crow, preset) {
  const tr = crow.trail;
  if (tr.len < 3) return;

  const count = tr.len;
  const startIdx = (tr.head - count + TRAIL_MAX_PTS) % TRAIL_MAX_PTS;
  const endIdx = (tr.head - 1 + TRAIL_MAX_PTS) % TRAIL_MAX_PTS;

  const sx = tr.xs[startIdx];
  const sy = tr.ys[startIdx];
  const ex = tr.xs[endIdx];
  const ey = tr.ys[endIdx];
  if (Math.hypot(ex - sx, ey - sy) < 8) return;

  const isManga = preset.id === "manga";
  const baseHalfW = clamp(
    crow.scale * (isManga ? 6.8 : 4.4),
    1.5,
    isManga ? 11.5 : 8.2,
  );

  for (let i = 0; i < count; i++) {
    const currIdx = (startIdx + i) % TRAIL_MAX_PTS;
    const prevIdx = (startIdx + Math.max(0, i - 1)) % TRAIL_MAX_PTS;
    const nextIdx = (startIdx + Math.min(count - 1, i + 1)) % TRAIL_MAX_PTS;
    const tx = tr.xs[nextIdx] - tr.xs[prevIdx];
    const ty = tr.ys[nextIdx] - tr.ys[prevIdx];
    const len = Math.hypot(tx, ty) || 1;
    const nx = -ty / len;
    const ny = tx / len;

    const f = i / (count - 1);
    const halfW = baseHalfW * Math.pow(f, 1.65);
    ribbonLX[i] = tr.xs[currIdx] + nx * halfW;
    ribbonLY[i] = tr.ys[currIdx] + ny * halfW;
    ribbonRX[i] = tr.xs[currIdx] - nx * halfW;
    ribbonRY[i] = tr.ys[currIdx] - ny * halfW;
  }

  const grad = targetCtx.createLinearGradient(sx, sy, ex, ey);
  grad.addColorStop(0, "rgba(0, 0, 0, 0)");
  if (crow.accentTrail) {
    grad.addColorStop(0.55, preset.trailColor);
    grad.addColorStop(1, preset.trailAccent);
  } else {
    grad.addColorStop(1, preset.trailColor);
  }

  targetCtx.save();
  targetCtx.globalAlpha = clamp(
    (isManga ? 0.48 : 0.26) * crow.alpha,
    0,
    1,
  );
  targetCtx.fillStyle = grad;
  targetCtx.beginPath();
  targetCtx.moveTo(ribbonLX[0], ribbonLY[0]);
  for (let i = 1; i < count; i++) targetCtx.lineTo(ribbonLX[i], ribbonLY[i]);
  for (let i = count - 1; i >= 0; i--)
    targetCtx.lineTo(ribbonRX[i], ribbonRY[i]);
  targetCtx.closePath();
  targetCtx.fill();

  // Signature Itachi crimson Sharingan-eye light filament on hero/accent crows!
  if (!isManga && (crow.isHero || (crow.accentTrail && crow.layer === "front"))) {
    const eyeGrad = targetCtx.createLinearGradient(sx, sy, ex, ey);
    eyeGrad.addColorStop(0, "rgba(255, 24, 48, 0)");
    eyeGrad.addColorStop(0.6, "rgba(235, 24, 52, 0.16)");
    eyeGrad.addColorStop(1, "rgba(255, 58, 82, 0.48)");
    targetCtx.globalCompositeOperation = "screen";
    targetCtx.globalAlpha = clamp(crow.alpha * 0.72, 0, 0.72);
    targetCtx.strokeStyle = eyeGrad;
    targetCtx.lineWidth = clamp(crow.scale * 1.4, 0.9, 2.6);
    targetCtx.lineCap = "round";
    targetCtx.beginPath();
    const startFilament = Math.max(0, count - 8);
    for (let i = startFilament; i < count; i++) {
      const idx = (startIdx + i) % TRAIL_MAX_PTS;
      if (i === startFilament) targetCtx.moveTo(tr.xs[idx], tr.ys[idx]);
      else targetCtx.lineTo(tr.xs[idx], tr.ys[idx]);
    }
    targetCtx.stroke();
  }

  targetCtx.restore();
}

// ============================================================================
// 11. Corvid Flock Physics, Flap-Glide Cadence & Dynamic Pose Renderer
// ============================================================================
function wrapAngleDelta(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}

function advanceCorvidWingbeat(c, activeT, dtSec) {
  // Explosive rapid takeoff wingbeats during the first 0.26s after hatching
  if (activeT < 0.26) {
    c.flapPhase += c.flapSpeed * 1.42 * dtSec;
    c.isGliding = false;
    return;
  }

  // Natural corvid flap-flap-flap-glide cadence
  if (c.glideHold > 0) {
    c.glideHold -= dtSec;
    c.isGliding = true;
    // Ease wing smoothly toward the stretched open-wing soar posture (phase ~ 0.13)
    const frac = ((c.flapPhase % 1) + 1) % 1;
    let diff = 0.13 - frac;
    if (diff > 0.5) diff -= 1;
    if (diff < -0.5) diff += 1;
    c.flapPhase += diff * Math.min(1, dtSec * 8.5);
    return;
  }

  c.isGliding = false;
  c.flapPhase += c.flapSpeed * dtSec;
  c.glideTimer = (c.glideTimer ?? 0.65) - dtSec;
  if (c.glideTimer <= 0) {
    c.glideHold = rand(0.16, 0.34);
    c.glideTimer = rand(0.45, 0.95);
  }
}

export function updateCrows(dtSec) {
  const list = runtime.crows;
  if (!list.length) return;
  const cx = runtime.bodyBounds ? runtime.bodyBounds.cx : W * 0.5;
  const cy = runtime.bodyBounds ? runtime.bodyBounds.cy : H * 0.5;

  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i];
    c.age += dtSec;
    if (c.age < c.delay) continue;

    const activeT = c.age - c.delay;
    if (activeT >= c.life) {
      list.splice(i, 1);
      continue;
    }

    // Emit a dark feather-shatter splat right as contour crows break free from body!
    if (!c.started && c.hatchBurst && c.mode === "vanish") {
      if (runtime.inkSplats.length < 48) {
        runtime.inkSplats.push({
          x: c.x,
          y: c.y,
          vx: c.vx * 0.25 + rand(-40, 40),
          vy: c.vy * 0.25 + rand(-40, 40),
          rot: Math.atan2(c.vy, c.vx),
          variant: randInt(0, SPLAT_VARIANTS - 1),
          scale: clamp(c.baseScale * 0.95, 0.35, 0.95),
          delay: 0,
          life: rand(0.26, 0.48),
          age: 0,
        });
      }
    }

    advanceCorvidWingbeat(c, activeT, dtSec);

    // Mid-flight stochastic wingbeat feather shedding
    if (
      activeT >= (c.nextFeatherAt ?? 99) &&
      c.alpha > 0.35 &&
      c.x > -40 &&
      c.x < W + 40 &&
      c.y > -40 &&
      c.y < H + 40 &&
      runtime.activeFeathers.length < MAX_ACTIVE_FEATHERS
    ) {
      c.nextFeatherAt = activeT + rand(0.45, 1.15);
      runtime.activeFeathers.push(
        makeFeatherParticle({
          x: c.x + rand(-10, 10),
          y: c.y + rand(-8, 8),
          vx: (c.renderVx ?? c.vx) * 0.16 + rand(-55, 55),
          vy: (c.renderVy ?? c.vy) * 0.12 - rand(10, 65),
          scale: clamp(c.scale * rand(0.42, 0.68), 0.24, 0.78),
          life: rand(2.6, 4.4),
        }),
      );
    }

    if (c.mode === "vanish") {
      const lifeNorm = activeT / c.life;
      const style = c.flightStyle || settings.flightStyle || "vortex";
      const flapBoost = c.isGliding
        ? 1.03
        : 1 + Math.sin(c.flapPhase * TAU) * 0.08;
      const earlyBurst = 1 + (1 - smoothstep(0.0, 0.32, lifeNorm)) * 0.46;

      c.vx += c.ax * dtSec;
      c.vy += c.ay * dtSec;

      const drag =
        c.layer === "front" ? 0.42 : c.layer === "mid" ? 0.78 : 1.05;
      const dragK = Math.exp(-drag * dtSec);
      c.vx *= dragK;
      c.vy *= dragK;

      // Ascending Helical Murder Vortex + Slipstream Alignment
      const rdx = c.x - cx;
      const rdy = c.y - cy;
      const rDist = Math.hypot(rdx, rdy) || 1;
      const vortexWindow =
        style === "vortex"
          ? 1 - smoothstep(0.18, 0.78, lifeNorm)
          : 1 - smoothstep(0.0, 0.52, lifeNorm);
      const curlVx = (-rdy / rDist) * c.swirlBias * vortexWindow;
      const curlVy =
        (rdx / rDist) * c.swirlBias * vortexWindow * 0.62 -
        (style === "vortex" ? 72 * vortexWindow : 0);

      // Gentle alignment toward flock slipstream lane after initial vortex orbit
      if (style === "vortex" && !c.isHero && lifeNorm > 0.22) {
        const curSpd = Math.hypot(c.vx, c.vy) || 400;
        const laneVx = Math.cos(c.streamAngle || 0) * curSpd;
        const laneVy = Math.sin(c.streamAngle || 0) * curSpd * 0.78 - 65;
        c.vx = damp(c.vx, laneVx, 1.45, dtSec);
        c.vy = damp(c.vy, laneVy, 1.45, dtSec);
      }

      // Aerodynamic S-swoop + wingbeat body heave
      const baseMag = Math.hypot(c.vx, c.vy) || 1;
      const px = -c.vy / baseMag;
      const py = c.vx / baseMag;
      const wave =
        Math.sin(activeT * c.curveFreq + c.bankRoll * 12) * c.curveAmp;
      const bob = c.isGliding
        ? 0
        : Math.cos(c.flapPhase * TAU) * 11 * c.baseScale;

      const moveVx = c.vx * flapBoost * earlyBurst + curlVx + px * (wave + bob);
      const moveVy = c.vy * flapBoost * earlyBurst + curlVy + py * (wave + bob);

      c.x += moveVx * dtSec;
      c.y += moveVy * dtSec;

      if (!c.started) {
        c.started = true;
        c.renderVx = moveVx;
        c.renderVy = moveVy;
      } else {
        c.renderVx = damp(c.renderVx, moveVx, 14, dtSec);
        c.renderVy = damp(c.renderVy, moveVy, 14, dtSec);
      }

      // Perspective z-foreshortening curve (dramatic rush growth for hero camera-wipe crows)
      const perspectiveT =
        c.layer === "front" && c.pose === "rush"
          ? clamp(lifeNorm * 1.18, 0, 1)
          : lifeNorm;
      const growT =
        c.pose === "rush"
          ? Math.pow(perspectiveT, 1.35)
          : lerp(
              smoothstep(0, 1, perspectiveT),
              easeOutCubic(perspectiveT),
              0.34,
            );
      c.scale = lerp(c.baseScale, c.maxScale, growT);

      c.alpha =
        smoothstep(0.0, 0.05, lifeNorm) * (1 - smoothstep(0.74, 1.0, lifeNorm));
    } else {
      // APPEAR MODE: Multi-corridor Bezier + tightening counter-rotating crow tornado
      const convT = clamp(activeT / c.convergeDur, 0, 1);
      if (convT < 1) {
        const smooth = convT * convT * (3 - 2 * convT);
        const snap = easeInCubic(convT) * 0.28 + easeOutCubic(convT) * 0.72;
        const e = lerp(smooth, snap, 0.38);

        const baseX = bezier3(c.p0x, c.p1x, c.p2x, c.p3x, e);
        const baseY = bezier3(c.p0y, c.p1y, c.p2y, c.p3y, e);

        // Helical funnel envelope peaks mid-spiral and tightens cleanly to 0 at target body point
        const swirlEnv = Math.sin(e * Math.PI) * Math.pow(1 - e * 0.35, 0.6);
        const swirlAng = c.swirlAngle0 + c.swirlSpin * e;
        const targetX = baseX + Math.cos(swirlAng) * c.swirlRadius * swirlEnv;
        const targetY =
          baseY + Math.sin(swirlAng) * c.swirlRadius * 0.64 * swirlEnv;

        const invDt = 1 / Math.max(0.008, dtSec);
        const instVx = clamp((targetX - c.x) * invDt, -2600, 2600);
        const instVy = clamp((targetY - c.y) * invDt, -2600, 2600);

        if (!c.started) {
          c.started = true;
          c.vx = instVx;
          c.vy = instVy;
        } else {
          c.vx = damp(c.vx, instVx, 16, dtSec);
          c.vy = damp(c.vy, instVy, 16, dtSec);
        }

        c.x = targetX;
        c.y = targetY;
        c.scale = lerp(c.startScale, c.baseScale, easeOutCubic(convT));
        c.alpha = smoothstep(0.0, 0.14, convT);
      } else if (c.peelPast) {
        const postT =
          (activeT - c.convergeDur) / Math.max(0.2, c.life - c.convergeDur);
        c.vx = damp(c.vx, c.exitVx, 4.6, dtSec);
        c.vy = damp(c.vy, c.exitVy, 4.6, dtSec);
        c.x += c.vx * dtSec;
        c.y += c.vy * dtSec;
        c.scale = lerp(c.baseScale, c.maxScale, easeOutCubic(postT));
        c.alpha = 1 - smoothstep(0.45, 1.0, postT);
      } else {
        const fadeT =
          (activeT - c.convergeDur) / Math.max(0.18, c.life - c.convergeDur);
        const dragK = Math.exp(-6.5 * dtSec);
        c.vx *= dragK;
        c.vy *= dragK;
        c.x += c.vx * dtSec;
        c.y += c.vy * dtSec;
        c.scale = lerp(c.baseScale, c.baseScale * 0.62, fadeT);
        c.alpha = 1 - smoothstep(0.0, 0.62, fadeT);
      }
    }

    // Smooth angular banking & anti-jitter dorsal/ventral flip
    const hvx = c.mode === "vanish" ? c.renderVx : c.vx;
    const hvy = c.mode === "vanish" ? c.renderVy : c.vy;
    if (Math.hypot(hvx, hvy) > 12) {
      const heading = Math.atan2(hvy, hvx);
      const dH = wrapAngleDelta(heading, c.prevHeading ?? heading);
      c.prevHeading = heading;
      c.turnBank = damp(
        c.turnBank || 0,
        clamp(dH * 4.2, -0.34, 0.34),
        10,
        dtSec,
      );

      const cosH = Math.cos(heading);
      if (cosH > 0.14) c.flipSign = 1;
      else if (cosH < -0.14) c.flipSign = -1;
    }

    if (c.hasTrail && settings.inkTrails && c.alpha > 0.12) {
      pushTrailPoint(c, c.x, c.y);
    }
  }
}

function selectDynamicCrowPose(c, activeT, hvx, hvy) {
  if (c.pose === "rush") return "rush";
  // Explosive clawed cawing burst posture right as crows hatch from Itachi's silhouette!
  if (c.mode === "vanish" && activeT < 0.22 && c.pose !== "soar") {
    return "burst";
  }
  // Steep downward stoop -> sleek folded dive pose
  const speed = Math.hypot(hvx, hvy);
  if (hvy > Math.abs(hvx) * 1.15 && speed > 420) {
    return "dive";
  }
  // High-G vortex banking turn -> show dorsal/ventral 7-finger planform wings
  if (Math.abs(c.turnBank || 0) > 0.17) {
    return c.isGliding ? "soar" : "bank";
  }
  if (c.isGliding && c.pose === "bank") {
    return "soar";
  }
  return c.pose;
}

export function drawCrowLayer(targetCtx, layerFilter) {
  const list = runtime.crows;
  if (!list.length) return;
  const preset = getActivePreset();
  const useTwos = settings.animeOnTwos;

  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c.layer !== layerFilter || c.age < c.delay || c.alpha <= 0.02) continue;
    if (c.x < -380 || c.x > W + 380 || c.y < -340 || c.y > H + 340) continue;

    if (c.hasTrail && settings.inkTrails) {
      drawInkRibbonTrail(targetCtx, c, preset);
    }

    const activeT = c.age - c.delay;
    const hvx = c.mode === "vanish" ? (c.renderVx ?? c.vx) : c.vx;
    const hvy = c.mode === "vanish" ? (c.renderVy ?? c.vy) : c.vy;
    const poseToDraw = selectDynamicCrowPose(c, activeT, hvx, hvy);

    const frameIdx = getFlapFrameFromPhase(c.flapPhase, useTwos);
    const spr = getCrowSprite(poseToDraw, frameIdx);
    const heading = Math.atan2(hvy, hvx);

    const layerAlpha = layerFilter === "back" ? 0.78 : 1.0;

    targetCtx.save();
    targetCtx.globalAlpha = clamp(c.alpha * layerAlpha, 0, 1);
    targetCtx.translate(c.x, c.y);

    if (poseToDraw === "soar") {
      targetCtx.rotate(heading + Math.PI / 2);
      targetCtx.scale(1, 1 - clamp(Math.abs(c.turnBank || 0) * 0.5, 0, 0.18));
    } else if (poseToDraw === "rush") {
      targetCtx.rotate(clamp(hvx * 0.00046, -0.34, 0.34) + c.bankRoll * 0.45);
    } else {
      targetCtx.rotate(heading);
      const bankCompress =
        1 - clamp(Math.abs(c.turnBank || 0) * 0.74, 0, 0.26);
      targetCtx.scale(1, (c.flipSign || 1) * bankCompress);
    }

    const drawW = (spr.width / 1.5) * c.scale;
    const drawH = (spr.height / 1.5) * c.scale;
    targetCtx.drawImage(spr, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    targetCtx.restore();
  }
}

// ============================================================================
// 12. Falling-Leaf Coupled Pendulum Feather Physics & Tsukuyomi Embers
// ============================================================================
export function updateAndDrawFeathers(targetCtx, dtSec, timeSec) {
  const list = runtime.activeFeathers;
  if (!list.length) return;

  for (let i = list.length - 1; i >= 0; i--) {
    const f = list[i];
    f.age += dtSec;
    if (f.age < f.delay) continue;

    const lifeT = (f.age - f.delay) / f.life;
    if (lifeT >= 1 || f.y > H + 95) {
      list.splice(i, 1);
      continue;
    }

    // Coupled falling-leaf aerodynamics: horizontal swing generates lift at arc peaks!
    const dampK = Math.exp(-f.drag * dtSec);
    f.vx *= dampK;
    const swingPhase = timeSec * f.swayFreq + f.swayPhase;
    const swayVel = Math.cos(swingPhase) * f.swayAmp;
    const aeroLift = Math.abs(Math.cos(swingPhase)) * f.gravity * 0.48;
    f.vy = f.vy * dampK + (f.gravity - aeroLift) * dtSec;

    f.x += (f.vx + swayVel) * dtSec;
    f.y += f.vy * dtSec;

    // Feather pitches gently into its falling-leaf glide direction once burst momentum settles
    const burstSpin = lerp(1.0, 0.18, clamp(lifeT * 1.6, 0, 1));
    f.rot += f.vRot * burstSpin * dtSec;
    f.tumble += f.tumbleSpeed * lerp(1.0, 0.55, lifeT) * dtSec;

    const fadeIn = smoothstep(0, 0.07, lifeT);
    const fadeOut = 1 - smoothstep(0.72, 1.0, lifeT);
    const alpha = fadeIn * fadeOut * f.alphaMax;
    if (alpha < 0.02) continue;

    const spr = getFeatherSprite(f.type);
    const rawRoll = Math.cos(f.tumble);
    // Clamp minimum foreshortened thickness so feathers never collapse to 0-scale!
    const safeRoll =
      Math.sign(rawRoll || 1) * Math.max(0.24, Math.abs(rawRoll));
    const leafTilt = Math.sin(swingPhase) * 0.34 * (1 - burstSpin * 0.5);

    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.translate(f.x, f.y);
    targetCtx.rotate(f.rot + leafTilt);
    targetCtx.scale(f.scale, f.scale * safeRoll);
    targetCtx.drawImage(spr, -spr.width * 0.5, -spr.height * 0.5);
    targetCtx.restore();
  }
}

export function maybeSpawnAmbientFeather(nowMs = performance.now()) {
  if (runtime.activeFeathers.length > MAX_ACTIVE_FEATHERS - 12) return;
  if (nowMs - lastAmbientEmitMs < 390) return;
  lastAmbientEmitMs = nowMs;

  if (Math.random() > 0.68) return;
  runtime.activeFeathers.push(
    makeFeatherParticle({
      x: rand(W * 0.06, W * 0.94),
      y: -36,
      vx: rand(-32, 32),
      vy: rand(36, 78),
      vRot: rand(-1.4, 1.4),
      scale: rand(0.28, 0.62),
      life: rand(5.0, 8.2),
      alphaMax: rand(0.42, 0.76),
      isAmbient: true,
    }),
  );
}

export function updateAndDrawEmbers(targetCtx, dtSec, timeSec) {
  const list = runtime.embers;
  if (!list.length) return;
  const preset = getActivePreset();

  targetCtx.save();
  targetCtx.globalCompositeOperation = "lighter";
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    e.age += dtSec;
    const t = e.age / e.life;
    if (t >= 1 || e.y < -30) {
      list.splice(i, 1);
      continue;
    }

    e.x += (e.vx + Math.sin(timeSec * 3.8 + e.flickerPhase) * 28) * dtSec;
    e.y += e.vy * dtSec;

    const flicker = 0.65 + 0.35 * Math.sin(timeSec * 14 + e.flickerPhase);
    const alpha =
      smoothstep(0, 0.14, t) * (1 - smoothstep(0.65, 1, t)) * flicker * 0.85;
    targetCtx.globalAlpha = alpha;
    targetCtx.fillStyle = preset.emberColor;
    targetCtx.beginPath();
    targetCtx.arc(e.x, e.y, e.r, 0, TAU);
    targetCtx.fill();
  }
  targetCtx.restore();
}

// ============================================================================
// 13. Glasses-Friendly Sharingan / Mangekyo Renderer (+ Subtle Crow Reflection)
// ============================================================================
export function drawSharinganEyes(
  targetCtx,
  eyeList,
  intensity = 1,
  spinRad = 0,
  opts = {},
) {
  const style = opts.style || settings.eyeStyle;
  if (style === "off" || !eyeList || !eyeList.length || intensity <= 0.02)
    return;

  const irisTex = getEyeSprite(style);
  if (!irisTex) return;

  const flareAmt = clamp(opts.flare || 0, 0, 1);
  const reflectTex = settings.eyeReflection ? getCrowReflectionSprite() : null;

  for (let i = 0; i < eyeList.length; i++) {
    const eye = eyeList[i];
    const open = clamp(eye.openness ?? 1, 0, 1);
    if (open < 0.1 || !eye.contour || eye.contour.length < 4) continue;

    const eyeAlpha = clamp(intensity * open, 0, 1);
    const irisDrawR = clamp(eye.irisRadius * 0.97, 4.5, 42);

    // 1. Screen-blended crimson socket aura
    const glowR = irisDrawR * lerp(1.5, 2.75, flareAmt);
    const glowGrad = targetCtx.createRadialGradient(
      eye.cx,
      eye.cy,
      irisDrawR * 0.25,
      eye.cx,
      eye.cy,
      glowR,
    );
    glowGrad.addColorStop(
      0,
      `rgba(242, 26, 48, ${(0.25 + flareAmt * 0.28) * eyeAlpha})`,
    );
    glowGrad.addColorStop(
      0.52,
      `rgba(182, 12, 28, ${(0.1 + flareAmt * 0.14) * eyeAlpha})`,
    );
    glowGrad.addColorStop(1, "rgba(130, 0, 16, 0)");

    targetCtx.save();
    targetCtx.globalCompositeOperation = "screen";
    targetCtx.fillStyle = glowGrad;
    targetCtx.beginPath();
    targetCtx.arc(eye.cx, eye.cy, glowR, 0, TAU);
    targetCtx.fill();
    targetCtx.restore();

    // 2. Clip rotating Sharingan strictly inside real eyelid contour polygon
    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.moveTo(eye.contour[0].x, eye.contour[0].y);
    for (let j = 1; j < eye.contour.length; j++) {
      targetCtx.lineTo(eye.contour[j].x, eye.contour[j].y);
    }
    targetCtx.closePath();
    targetCtx.clip();

    targetCtx.fillStyle = `rgba(18, 0, 4, ${(0.18 + flareAmt * 0.24) * eyeAlpha})`;
    targetCtx.fillRect(
      eye.cx - irisDrawR * 2.4,
      eye.cy - irisDrawR * 1.9,
      irisDrawR * 4.8,
      irisDrawR * 3.8,
    );

    targetCtx.save();
    targetCtx.translate(eye.cx, eye.cy);
    targetCtx.rotate(
      spinRad * (i === 0 ? 1 : -1) * (style === "mangekyo" ? 0.88 : 0.68),
    );
    targetCtx.imageSmoothingEnabled = true;
    try {
      targetCtx.imageSmoothingQuality = "high";
    } catch (_) {}
    targetCtx.globalAlpha = clamp(0.95 * eyeAlpha, 0, 1);
    targetCtx.drawImage(
      irisTex,
      -irisDrawR,
      -irisDrawR,
      irisDrawR * 2,
      irisDrawR * 2,
    );
    targetCtx.restore();

    targetCtx.strokeStyle = `rgba(10, 0, 2, ${(0.76 * eyeAlpha).toFixed(3)})`;
    targetCtx.lineWidth = Math.max(0.9, irisDrawR * 0.11);
    targetCtx.beginPath();
    targetCtx.arc(eye.cx, eye.cy, irisDrawR * 0.96, 0, TAU);
    targetCtx.stroke();

    if (reflectTex && irisDrawR > 9.5) {
      targetCtx.save();
      targetCtx.translate(eye.cx, eye.cy);
      targetCtx.globalAlpha = 0.25 * eyeAlpha;
      const rs = irisDrawR * 0.62;
      targetCtx.drawImage(reflectTex, -rs * 0.5, -rs * 0.5, rs, rs);
      targetCtx.restore();
    }

    targetCtx.fillStyle = `rgba(255, 242, 244, ${(0.56 * eyeAlpha).toFixed(3)})`;
    targetCtx.beginPath();
    targetCtx.ellipse(
      eye.cx - irisDrawR * 0.31,
      eye.cy - irisDrawR * 0.3,
      Math.max(0.85, irisDrawR * 0.11),
      Math.max(0.65, irisDrawR * 0.08),
      -0.45,
      0,
      TAU,
    );
    targetCtx.fill();

    targetCtx.restore();

    // 3. Peak horizontal crimson Mangekyo flare streak
    if (flareAmt > 0.38) {
      const fNorm = invLerp(0.38, 1.0, flareAmt);
      const streakW = irisDrawR * lerp(1.9, 4.8, fNorm);
      const streakGrad = targetCtx.createLinearGradient(
        eye.cx - streakW,
        eye.cy,
        eye.cx + streakW,
        eye.cy,
      );
      streakGrad.addColorStop(0, "rgba(255, 32, 52, 0)");
      streakGrad.addColorStop(
        0.5,
        `rgba(255, 84, 102, ${(fNorm * 0.62 * open).toFixed(3)})`,
      );
      streakGrad.addColorStop(1, "rgba(255, 32, 52, 0)");

      targetCtx.save();
      targetCtx.globalCompositeOperation = "screen";
      targetCtx.strokeStyle = streakGrad;
      targetCtx.lineWidth = Math.max(1.15, irisDrawR * 0.15 * fNorm);
      targetCtx.beginPath();
      targetCtx.moveTo(eye.cx - streakW, eye.cy);
      targetCtx.lineTo(eye.cx + streakW, eye.cy);
      targetCtx.stroke();
      targetCtx.restore();
    }
  }
}

// ============================================================================
// 14. Chromatic Split Fringe, Dramatic Vignette & Impact Flash Overlay
// ============================================================================
export function drawChromaticSplit(targetCtx, sourceCanvas, splitPx = 4) {
  if (splitPx < 0.8) return;
  const isManga = getActivePreset().id === "manga";
  targetCtx.save();
  targetCtx.globalCompositeOperation = "screen";
  targetCtx.globalAlpha = clamp(
    (splitPx / 16) * (isManga ? 1 : 0.45),
    0.05,
    isManga ? 0.34 : 0.18,
  );
  targetCtx.drawImage(sourceCanvas, -splitPx, 0, W, H);
  targetCtx.drawImage(sourceCanvas, splitPx, 0, W, H);
  targetCtx.restore();
}

let filmGrain = null;

function drawFilmGrain(targetCtx, strength) {
  if (!filmGrain) {
    filmGrain = makeCanvas(256, 256);
    const image = filmGrain.ctx.createImageData(256, 256);
    for (let i = 0; i < 256 * 256; i++) {
      const v = Math.round(hash2D(i % 256, Math.floor(i / 256)) * 255);
      image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = v;
      image.data[i * 4 + 3] = 255;
    }
    filmGrain.ctx.putImageData(image, 0, 0);
  }
  const frame = Math.floor(performance.now() * 0.012);
  const x = Math.floor(hash2D(frame, 17) * 256);
  const y = Math.floor(hash2D(frame, 31) * 256);
  targetCtx.save();
  targetCtx.globalCompositeOperation = "soft-light";
  targetCtx.globalAlpha = clamp(strength * 0.14, 0, 0.14);
  targetCtx.translate(-x, -y);
  targetCtx.fillStyle = targetCtx.createPattern(filmGrain.canvas, "repeat");
  targetCtx.fillRect(0, 0, W + 256, H + 256);
  targetCtx.restore();
}

export function drawVignetteAndFlash(
  targetCtx,
  vigAlpha = 0,
  flashAlpha = 0,
  flashColor = null,
) {
  const preset = getActivePreset();

  if (preset.id !== "manga" && settings.monoFlash && vigAlpha > 0.02) {
    drawFilmGrain(targetCtx, vigAlpha);
  }

  if (vigAlpha > 0.01) {
    const g = targetCtx.createRadialGradient(
      W * 0.5,
      H * 0.48,
      Math.min(W, H) * 0.24,
      W * 0.5,
      H * 0.5,
      Math.max(W, H) * 0.72,
    );
    const strong = clamp(vigAlpha * preset.vignetteStrength, 0, 0.92);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(
      0.62,
      preset.vignetteTint.replace(", 1)", `, ${(strong * 0.34).toFixed(3)})`),
    );
    g.addColorStop(
      1,
      preset.vignetteTint.replace(", 1)", `, ${strong.toFixed(3)})`),
    );

    targetCtx.save();
    targetCtx.fillStyle = g;
    targetCtx.fillRect(0, 0, W, H);
    targetCtx.restore();
  }

  if (flashAlpha > 0.01) {
    targetCtx.save();
    targetCtx.globalAlpha = clamp(
      flashAlpha * (preset.id === "manga" ? 1 : 0.48),
      0,
      0.9,
    );
    targetCtx.fillStyle = flashColor || preset.flashTint;
    targetCtx.fillRect(0, 0, W, H);
    targetCtx.restore();
  }
}

export function renderMainCanvasFallback() {
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(buf.frame.canvas, 0, 0, W, H);
}
