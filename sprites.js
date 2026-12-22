/* ============================================================================
   Itachi Crow Genjutsu — Anime Virtual Cam
   File 4/11: sprites.js (Shippuden Sakuga Corvid & Volumetric Genjutsu Edition)
   - Authentic Itachi Uchiha anime corvid anatomy across 6 poses x 16 frames:
     * Deep obsidian-ink core with midnight-indigo/slate iridescent covert sheen
     * Slotted 7-finger primary wingtips with aerodynamic tip flex & alula notch
     * Asymmetric corvid wingbeat (explosive C-scoop downstroke & sickle upstroke)
     * Hooked corvid culmen beak, shaggy throat hackles, tucked talons & wedge tail
     * Piercing scarlet/Sharingan-red crow eye glint + preset rim highlights
   - 8 volumetric charcoal-mist puffs + 6 feather-shatter burst splats
   - 5 notched iridescent raven feathers (asymmetric vanes, barb splits & rachis)
   - High-precision 256x256 Itachi Mangekyo Sharingan, 3-Tomoe Sharingan & Crimson iris
   ============================================================================ */

import {
  PRESETS,
  getActivePreset,
  settings,
  TAU,
  clamp,
  lerp,
  createSeededRng,
  makeCanvas,
  valueNoise2D,
} from "./config.js";

// ============================================================================
// 1. Public Asset Constants & LRU Pack Cache
// ============================================================================
export const CROW_POSES = Object.freeze([
  "side",
  "bank",
  "dive",
  "rush",
  "burst",
  "soar",
]);
export const CROW_FRAME_COUNT = 16;
export const FEATHER_TYPES = Object.freeze([
  "primary",
  "covert",
  "split",
  "quill",
  "fluff",
]);
export const SMOKE_VARIANTS = 8;
export const SPLAT_VARIANTS = 6;

const CROW_BASE_W = 224;
const CROW_BASE_H = 172;
const CROW_SCALE = 1.5; // Supersampled to 336x258; animations.js divides by 1.5 exact

const SMOKE_SIZE = 192;
const SPLAT_SIZE = 136;
const FEATHER_W = 104;
const FEATHER_H = 46;
const EYE_TEX_SIZE = 256;

const packCache = new Map();
const MAX_CACHED_PACKS = 3;

let sharedEyes = null;
let sharedCrowReflect = null;
let sharedHalftone = null;
let activePackKey = null;

// ============================================================================
// 2. Asymmetric Corvid Wingbeat Kinematics (Fast Power Scoop / Whipped Upstroke)
//    Note: phase ~ 0.10..0.18 corresponds to open-wing soar/glide posture!
// ============================================================================
function sampleFlapKinematics(frameIdx) {
  const phase = (frameIdx % CROW_FRAME_COUNT) / CROW_FRAME_COUNT;
  const p = phase * TAU;

  // Steep power downstroke + compact tucked recovery upstroke + aerodynamic tip lag
  const rawLift = Math.sin(p) - 0.28 * Math.sin(2 * p + 0.42);
  const rawVel = Math.cos(p) - 0.54 * Math.cos(2 * p + 0.42);
  const tipLag = Math.sin(p - 0.62);

  const lift = clamp(rawLift / 1.16, -1, 1);
  const vel = clamp(rawVel / 1.48, -1, 1);
  const power = clamp(-vel, 0, 1); // 1 during explosive downward scoop
  const tuck = clamp(vel, 0, 1); // 1 during folded upward recovery
  const whip = clamp((lift - tipLag) * 0.65, -1, 1); // Primary tip flex delay

  return { phase, lift, vel, power, tuck, whip };
}

// ============================================================================
// 3. Iridescent Obsidian-Indigo Raven Plumage & Anatomical Helpers
// ============================================================================
function makeFeatherGradient(ctx, x0, y0, x1, y1, darkCol, midCol, sheenCol) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0.0, darkCol);
  g.addColorStop(0.52, midCol);
  g.addColorStop(1.0, sheenCol);
  return g;
}

function drawGlowingCrowEye(ctx, x, y, r, pal, intensity = 1) {
  if (intensity <= 0.05) return;
  ctx.save();

  // Subtle crimson genjutsu aura around eye socket
  const glowR = r * 3.1;
  const aura = ctx.createRadialGradient(x, y, r * 0.2, x, y, glowR);
  aura.addColorStop(0, pal.eyeGlow);
  aura.addColorStop(0.5, pal.eyeGlowMid);
  aura.addColorStop(1, "rgba(180, 0, 24, 0)");
  ctx.globalAlpha = 0.72 * intensity;
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(x, y, glowR, 0, TAU);
  ctx.fill();

  // Dark orbital ring
  ctx.globalAlpha = intensity;
  ctx.fillStyle = "#030103";
  ctx.beginPath();
  ctx.arc(x, y, r * 1.24, 0, TAU);
  ctx.fill();

  // Piercing scarlet Itachi-crow iris
  ctx.fillStyle = pal.eye;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();

  // Pinpoint dark pupil core + crisp anime catchlight
  ctx.fillStyle = "#080002";
  ctx.beginPath();
  ctx.arc(x + r * 0.06, y, r * 0.4, 0, TAU);
  ctx.fill();

  ctx.fillStyle = "rgba(255, 236, 240, 0.88)";
  ctx.beginPath();
  ctx.arc(x + r * 0.34, y - r * 0.32, Math.max(0.45, r * 0.28), 0, TAU);
  ctx.fill();

  ctx.restore();
}

function drawCorvidTail(
  ctx,
  originX,
  originY,
  len,
  spread,
  pitchRad,
  pal,
  featherCount = 5,
) {
  ctx.save();
  ctx.translate(originX, originY);
  ctx.rotate(pitchRad);

  // Authentic wedge/graduated raven tail (center rectrices longest, outer shorter)
  const tipSpan = spread * 0.72;
  const centerExt = len * 0.22;

  ctx.beginPath();
  ctx.moveTo(5, -spread * 0.22);
  ctx.quadraticCurveTo(
    -len * 0.35,
    -spread * 0.48,
    -len * 0.68,
    -spread * 0.62,
  );
  ctx.lineTo(-len * 0.88, -tipSpan);

  for (let i = 0; i < featherCount; i++) {
    const t0 = i / featherCount;
    const t1 = (i + 1) / featherCount;
    const tMid = (t0 + t1) * 0.5;

    const y0 = lerp(-tipSpan, tipSpan, t0);
    const y1 = lerp(-tipSpan, tipSpan, t1);
    const yMid = lerp(-tipSpan, tipSpan, tMid);

    const arch0 = (1 - Math.abs(t0 * 2 - 1) ** 1.45) * centerExt;
    const arch1 = (1 - Math.abs(t1 * 2 - 1) ** 1.45) * centerExt;
    const archMid = (1 - Math.abs(tMid * 2 - 1) ** 1.45) * centerExt;
    const notchDepth = 6.8 + (i === 1 || i === featherCount - 2 ? 1.8 : 0);

    ctx.quadraticCurveTo(
      -len - archMid - 3.5,
      yMid,
      -len - (arch0 + arch1) * 0.5 + notchDepth,
      y1 - (y1 - y0) * 0.08,
    );
    ctx.lineTo(-len - arch1, y1);
  }

  ctx.quadraticCurveTo(-len * 0.68, spread * 0.62, -len * 0.35, spread * 0.48);
  ctx.lineTo(5, spread * 0.22);
  ctx.closePath();

  ctx.fillStyle = makeFeatherGradient(
    ctx,
    4,
    -spread * 0.38,
    -len - centerExt,
    spread * 0.38,
    pal.body,
    pal.bodySheen,
    pal.featherTip,
  );
  ctx.fill();

  // Individual rectrix vane ridges & subtle upper rim
  ctx.strokeStyle = pal.rimSoft;
  ctx.lineWidth = 0.95;
  ctx.beginPath();
  ctx.moveTo(2, -spread * 0.2);
  ctx.quadraticCurveTo(-len * 0.42, -spread * 0.5, -len * 0.88, -tipSpan);
  ctx.stroke();

  ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
  ctx.lineWidth = 0.78;
  for (let i = 1; i < featherCount; i++) {
    const f = i / featherCount;
    const yEdge = lerp(-tipSpan, tipSpan, f);
    ctx.beginPath();
    ctx.moveTo(-len * 0.14, lerp(-spread * 0.16, spread * 0.16, f));
    ctx.lineTo(-len * 0.92, yEdge * 0.93);
    ctx.stroke();
  }

  ctx.restore();
}

function drawArticulatedSideWing(ctx, opts) {
  const {
    shoulderX,
    shoulderY,
    lift,
    power,
    tuck,
    whip = 0,
    scale = 1,
    pal,
    isFar = false,
    sweepBias = 0,
  } = opts;

  ctx.save();
  ctx.translate(shoulderX, shoulderY);
  ctx.scale(scale, scale);

  // Deep C-scoop forward & down on power stroke; compact sickle sweep on upstroke
  const fold = 1 - tuck * 0.24;
  const downScoop = lift < 0 ? -lift * 11 : 0;
  const wristX =
    lerp(-8, 22, clamp(0.52 - lift * 0.32 + sweepBias, 0, 1)) +
    downScoop * 0.55 -
    tuck * 8;
  const wristY = -lift * 36 * fold - 2 + downScoop * 0.25;

  const handX =
    wristX - 18 - Math.abs(lift) * 9 + power * 14 + downScoop * 0.7 - tuck * 11;
  const handY = -lift * 54 * fold - 2 + whip * 5;

  const trailingX = -31;
  const trailingY = 11 - lift * 6.5;

  // 7 slotted primary "finger" feathers (classic Studio Pierrot raven silhouette)
  const primaryCount = 7;
  const outerTipX = handX - 33 - power * 9 + downScoop * 0.8 + tuck * 10;
  const outerTipY = handY - lift * 15 - 2 + whip * 8;
  const innerTipX = -42;
  const innerTipY = lerp(wristY, 13, 0.76) + 4;

  // Deeper finger slots during explosive power downstroke
  const slotDepth = lerp(0.58, 0.3, clamp(power * (1 - tuck * 0.5), 0, 1));
  const tips = [];
  const roots = [];

  for (let i = 0; i < primaryCount; i++) {
    const f = i / (primaryCount - 1);
    const fPow = Math.pow(f, 1.12);
    // Aerodynamic primary tip bend under air load
    const aeroFlex = (-lift * 5.8 + whip * 4.2) * Math.sin((1 - f * 0.7) * Math.PI * 0.8);
    tips.push({
      x:
        lerp(outerTipX, innerTipX, fPow) -
        (1 - f) * Math.sin(f * Math.PI) * 5.5,
      y: lerp(outerTipY, innerTipY, f) + aeroFlex,
    });
    roots.push({
      x: lerp(handX, wristX * 0.4 - 17, f),
      y: lerp(handY, wristY * 0.34 + 5, f),
    });
  }

  ctx.beginPath();
  ctx.moveTo(12, -2);
  // Muscular leading propatagium curve to wrist
  ctx.quadraticCurveTo(wristX * 0.64 + 10, wristY * 0.48 - 8, wristX, wristY);

  // Subtle anatomical alula (bastard-wing thumb feather) notch on wrist leading edge
  const alulaX = lerp(wristX, handX, 0.34) + 5;
  const alulaY = lerp(wristY, handY, 0.34) - 4.5;
  ctx.lineTo(alulaX, alulaY);
  ctx.lineTo(alulaX - 4.5, alulaY + 2.2);

  ctx.quadraticCurveTo(
    lerp(wristX, handX, 0.66) + 3,
    lerp(wristY, handY, 0.62) - 3,
    handX,
    handY,
  );

  // Leading outer 1st primary feather
  ctx.quadraticCurveTo(
    lerp(handX, tips[0].x, 0.54) + 2,
    lerp(handY, tips[0].y, 0.46) - lift * 3.5 - 2,
    tips[0].x,
    tips[0].y,
  );

  // Razor-tapered slotted primary fingers
  for (let i = 1; i < primaryCount; i++) {
    const prevT = tips[i - 1];
    const currT = tips[i];
    const midR = {
      x: (roots[i - 1].x + roots[i].x) * 0.5,
      y: (roots[i - 1].y + roots[i].y) * 0.5,
    };
    const midT = {
      x: (prevT.x + currT.x) * 0.5,
      y: (prevT.y + currT.y) * 0.5,
    };
    const notchX = lerp(midR.x, midT.x, slotDepth) + 3.2;
    const notchY = lerp(midR.y, midT.y, slotDepth);

    ctx.quadraticCurveTo(
      lerp(prevT.x, notchX, 0.54) - 1.8,
      lerp(prevT.y, notchY, 0.54) + (lift >= 0 ? 1.4 : -1.4),
      notchX,
      notchY,
    );

    ctx.quadraticCurveTo(
      lerp(notchX, currT.x, 0.58) + 2.4,
      lerp(notchY, currT.y, 0.46) - lift * 2.1,
      currT.x,
      currT.y,
    );
  }

  // Scalloped secondary flight feathers trailing back into axilla
  const secSteps = 4;
  let lastX = tips[primaryCount - 1].x;
  let lastY = tips[primaryCount - 1].y;
  for (let s = 1; s <= secSteps; s++) {
    const sf = s / secSteps;
    const sx = lerp(tips[primaryCount - 1].x, trailingX, sf);
    const sy =
      lerp(tips[primaryCount - 1].y, trailingY, sf) +
      Math.sin(sf * Math.PI) * 4.2;
    ctx.quadraticCurveTo(
      (lastX + sx) * 0.5 - 1.5,
      (lastY + sy) * 0.5 + 3.2,
      sx,
      sy,
    );
    lastX = sx;
    lastY = sy;
  }
  ctx.closePath();

  if (isFar) {
    ctx.fillStyle = pal.wingFar;
    ctx.fill();
    // Subtle dark-crimson/slate edge rim so the far wing separates cleanly from near wing
    ctx.strokeStyle = pal.rimFar;
    ctx.lineWidth = 1.0;
    ctx.stroke();
  } else {
    ctx.fillStyle = makeFeatherGradient(
      ctx,
      12,
      -10,
      tips[0].x,
      tips[0].y,
      pal.bodySheen,
      pal.body,
      pal.featherTip,
    );
    ctx.fill();

    // Layered greater/median covert tier & overlapping flight feather sheen
    ctx.save();
    ctx.clip();

    // Upper covert cape (iridescent indigo-slate highlight patch)
    ctx.fillStyle = pal.covertSheen;
    ctx.beginPath();
    ctx.moveTo(12, -3);
    ctx.quadraticCurveTo(wristX + 8, wristY - 6, handX + 2, handY + 2);
    ctx.quadraticCurveTo(
      lerp(handX, -24, 0.5),
      lerp(handY, 6, 0.55) + 4,
      -26,
      7,
    );
    ctx.closePath();
    ctx.fill();

    for (let i = 0; i < primaryCount; i++) {
      const root = roots[i];
      const tip = tips[i];
      const dx = tip.x - root.x;
      const dy = tip.y - root.y;
      const length = Math.hypot(dx, dy) || 1;
      const nx = -dy / length;
      const ny = dx / length;
      const width = 3.2 + (i % 3) * 0.65;
      const mx = root.x + dx * 0.56;
      const my = root.y + dy * 0.56;
      const sheen = ctx.createLinearGradient(
        mx - nx * width,
        my - ny * width,
        mx + nx * width,
        my + ny * width,
      );
      sheen.addColorStop(0, "rgba(0,0,0,0.22)");
      sheen.addColorStop(0.45, pal.vaneSheen);
      sheen.addColorStop(1, "rgba(0,0,0,0.12)");
      ctx.fillStyle = sheen;
      ctx.beginPath();
      ctx.moveTo(root.x + nx * width, root.y + ny * width);
      ctx.quadraticCurveTo(mx + nx * width, my + ny * width, tip.x, tip.y);
      ctx.quadraticCurveTo(
        mx - nx * width,
        my - ny * width,
        root.x - nx * width,
        root.y - ny * width,
      );
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Crisp leading-edge moonlight / Tsukuyomi rim highlight
    ctx.save();
    ctx.strokeStyle = pal.rim;
    ctx.lineWidth = 1.45;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(10, -2);
    ctx.quadraticCurveTo(wristX * 0.64 + 9, wristY * 0.48 - 7, wristX, wristY);
    ctx.quadraticCurveTo(
      lerp(wristX, handX, 0.56) + 3,
      lerp(wristY, handY, 0.52) - 3,
      handX,
      handY,
    );
    ctx.stroke();

    // Subtle crimson/accent under-rim glint during power stroke
    if (power > 0.25) {
      ctx.strokeStyle = pal.rimAccent;
      ctx.globalAlpha = power * 0.65;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(handX, handY);
      ctx.quadraticCurveTo(
        lerp(handX, tips[0].x, 0.5),
        lerp(handY, tips[0].y, 0.5) - 1.5,
        tips[0].x,
        tips[0].y,
      );
      ctx.stroke();
    }

    // Dark feather rachis shafts
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.48)";
    ctx.lineWidth = 0.85;
    for (let i = 0; i < primaryCount - 1; i++) {
      ctx.beginPath();
      ctx.moveTo(roots[i].x, roots[i].y);
      ctx.lineTo(tips[i].x * 0.94, tips[i].y * 0.94);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore();
}

function drawCorvidHeadAndBeak(ctx, opts) {
  const { cx, cy, angle = 0, scale = 1, beakOpen = 0, pal } = opts;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  // If cawing open, subtle dark crimson mouth interior
  if (beakOpen > 0.14) {
    ctx.fillStyle = "rgba(120, 12, 26, 0.85)";
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(29, 0.5 - beakOpen * 3.5);
    ctx.lineTo(27, 2.5 + beakOpen * 4.2);
    ctx.closePath();
    ctx.fill();
  }

  // Sculpted corvid skull, steep forehead, hooked culmen beak & shaggy throat hackles
  ctx.beginPath();
  ctx.moveTo(-16, -6.5);
  // Crown & steep raven brow
  ctx.quadraticCurveTo(-3, -13.6, 9.5, -8.2);
  ctx.lineTo(14.5, -4.6);
  // Long curved upper culmen with sharp overhanging hook at tip
  ctx.quadraticCurveTo(27, -4.5 - beakOpen * 3.2, 38.5, 1.4 - beakOpen * 6.8);
  ctx.lineTo(37.2, 3.2 - beakOpen * 6.4); // Sharp downward corvid hook tip
  ctx.quadraticCurveTo(25, 1.2 - beakOpen * 2.5, 13.5, 1.4);
  if (beakOpen > 0.12) {
    ctx.lineTo(32.5, 3.4 + beakOpen * 5.4);
    ctx.quadraticCurveTo(21, 5.4 + beakOpen * 2.4, 10.5, 5.5);
  } else {
    ctx.lineTo(34.5, 2.5);
    ctx.quadraticCurveTo(22, 5.0, 10.5, 5.4);
  }
  // Shaggy raven throat hackle tufts (2 distinct pointed feather barbs under chin)
  ctx.lineTo(5.2, 9.4);
  ctx.lineTo(2.4, 7.2);
  ctx.lineTo(-3.5, 10.8);
  ctx.lineTo(-6.2, 8.2);
  ctx.lineTo(-13, 10.6);
  ctx.quadraticCurveTo(-18, 3, -16, -6.5);
  ctx.closePath();

  ctx.fillStyle = makeFeatherGradient(
    ctx,
    -12,
    -13,
    34,
    9,
    pal.bodySheen,
    pal.body,
    "#030306",
  );
  ctx.fill();

  // Nostril rictal bristle shadow at base of beak
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.beginPath();
  ctx.ellipse(16.8, -1.8 - beakOpen * 0.8, 3.2, 1.2, 0.12, 0, TAU);
  ctx.fill();

  // Glossy slate-ivory specular ridge along crown & hooked beak culmen
  ctx.strokeStyle = pal.rim;
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  ctx.moveTo(-12, -7.2);
  ctx.quadraticCurveTo(-2, -12.4, 9.5, -7.6);
  ctx.quadraticCurveTo(23, -4.2 - beakOpen * 2.4, 36.5, 0.8 - beakOpen * 6.0);
  ctx.stroke();

  // Iconic Itachi crow glowing scarlet eye
  drawGlowingCrowEye(ctx, 6.2, -2.8, 1.85, pal, 1.0);

  ctx.restore();
}

function drawTuckedTalons(ctx, x, y, color, spread = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const offset of [-3.2, 3.2]) {
    const drop = 8.5 + spread * 4.5;
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.moveTo(offset, 0);
    ctx.lineTo(offset - 5 + spread * 2, drop * 0.72);
    ctx.lineTo(offset - 10.5 + spread * 4, drop);
    ctx.stroke();

    const kx = offset - 10.5 + spread * 4;
    const ky = drop;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(kx, ky);
    ctx.lineTo(kx - 6.5, ky + 1.8 + spread * 2);
    ctx.moveTo(kx, ky);
    ctx.lineTo(kx - 3.8, ky + 5.6 + spread * 2.5);
    ctx.moveTo(kx, ky);
    ctx.lineTo(kx + 3.2, ky + 4.4 + spread * 1.5);
    ctx.stroke();
  }

  ctx.restore();
}

// ============================================================================
// 4. Six Authentic Shippuden Sakuga Raven Poses
// ============================================================================
function renderPoseSide(ctx, kin, pal) {
  const { lift, power, tuck, whip } = kin;
  const bodyBounce = -lift * 5.0;
  const bodyPitch = -lift * 0.085 + power * 0.04;

  ctx.save();
  ctx.translate(0, bodyBounce);
  ctx.rotate(bodyPitch);

  // Far wing given 3/4 perspective offset so both wings frame the crow dynamically
  const farLift = clamp(lift * 0.84 + 0.24 + power * 0.18, -0.88, 1);
  drawArticulatedSideWing(ctx, {
    shoulderX: 8,
    shoulderY: -6,
    lift: farLift,
    power,
    tuck,
    whip: whip * 0.85,
    scale: 0.86,
    pal,
    isFar: true,
    sweepBias: 0.18,
  });

  drawCorvidTail(
    ctx,
    -21,
    3,
    52,
    25 + power * 5,
    -lift * 0.09 + 0.05,
    pal,
    5,
  );

  // Subtle tucked claws under vent
  drawTuckedTalons(ctx, -10, 10.5, "#050609", power * 0.25);

  // Streamlined muscular corvid torso
  ctx.beginPath();
  ctx.moveTo(-29, 1);
  ctx.quadraticCurveTo(-8, -14.2, 19, -9.6);
  ctx.quadraticCurveTo(33, -6.5, 37, 0);
  ctx.quadraticCurveTo(28, 12.2, 8, 13.6);
  ctx.quadraticCurveTo(-13, 13.2, -29, 5);
  ctx.closePath();
  ctx.fillStyle = makeFeatherGradient(
    ctx,
    0,
    -14,
    0,
    14,
    pal.bodySheen,
    pal.body,
    "#030407",
  );
  ctx.fill();

  drawCorvidHeadAndBeak(ctx, {
    cx: 35.5,
    cy: -4.8,
    angle: lift * 0.055,
    scale: 0.96,
    beakOpen: clamp(power * 0.28, 0, 0.38),
    pal,
  });

  drawArticulatedSideWing(ctx, {
    shoulderX: 2,
    shoulderY: -2,
    lift,
    power,
    tuck,
    whip,
    scale: 1.04,
    pal,
    isFar: false,
    sweepBias: 0.05,
  });

  ctx.restore();
}

function renderPoseBank(ctx, kin, pal) {
  const { lift, power, tuck } = kin;
  const spanScale = 1 - Math.abs(lift) * 0.2 - tuck * 0.14;
  const sweepBack = lift * 10 + tuck * 15;

  ctx.save();
  ctx.translate(0, -lift * 3.2);

  drawPlanformWing(ctx, 1, 0.86, spanScale, sweepBack, power, tuck, pal, true);
  drawCorvidTail(ctx, -21, 0, 54, 33 + power * 6, 0.05, pal, 5);

  // Dorsal/3-quarter banking torso
  ctx.beginPath();
  ctx.moveTo(-27, 0);
  ctx.quadraticCurveTo(-8, -12.2, 22, -8.2);
  ctx.quadraticCurveTo(36, -5.5, 40, 0);
  ctx.quadraticCurveTo(36, 5.5, 22, 8.2);
  ctx.quadraticCurveTo(-8, 12.2, -27, 0);
  ctx.closePath();
  ctx.fillStyle = makeFeatherGradient(
    ctx,
    0,
    -12,
    0,
    12,
    pal.bodySheen,
    pal.body,
    "#030407",
  );
  ctx.fill();

  // Proper sculpted banking corvid head, hooked beak & glowing crimson eye
  ctx.beginPath();
  ctx.moveTo(31, -7.2);
  ctx.quadraticCurveTo(42, -9.2, 49, -4.4);
  ctx.quadraticCurveTo(58, -2.5, 66, 0.6);
  ctx.lineTo(64.5, 2.2);
  ctx.quadraticCurveTo(55, 2.8, 48, 4.6);
  ctx.quadraticCurveTo(40, 8.4, 31, 6.8);
  ctx.closePath();
  ctx.fillStyle = makeFeatherGradient(
    ctx,
    32,
    -8,
    64,
    6,
    pal.bodySheen,
    pal.body,
    "#020305",
  );
  ctx.fill();

  ctx.strokeStyle = pal.rim;
  ctx.lineWidth = 1.05;
  ctx.beginPath();
  ctx.moveTo(34, -7.0);
  ctx.quadraticCurveTo(47, -7.2, 64, 0.4);
  ctx.stroke();

  drawGlowingCrowEye(ctx, 44.5, -2.6, 1.7, pal, 0.95);

  drawPlanformWing(
    ctx,
    -1,
    1.05,
    spanScale,
    sweepBack,
    power,
    tuck,
    pal,
    false,
  );

  ctx.restore();
}

function drawPlanformWing(
  ctx,
  sideSign,
  lenMult,
  spanScale,
  sweepBack,
  power,
  tuck,
  pal,
  isFar,
) {
  ctx.save();
  ctx.scale(1, sideSign);

  const elbowX = 16 - tuck * 6;
  const elbowY = 31 * spanScale * lenMult;
  const tipX = -14 - sweepBack - (1 - spanScale) * 12;
  const tipY = 70 * spanScale * lenMult;

  const pCount = 7;
  const tips = [];
  const roots = [];
  for (let i = 0; i < pCount; i++) {
    const f = i / (pCount - 1);
    tips.push({
      x: lerp(tipX - 7, -34, Math.pow(f, 1.08)) - (1 - f) * power * 8,
      y: lerp(tipY, 12, f) * (0.98 + power * 0.05),
    });
    roots.push({
      x: lerp(elbowX - 7, -19, f),
      y: lerp(elbowY + 6, 8, f),
    });
  }

  const slotDepth = lerp(0.56, 0.33, power);

  ctx.beginPath();
  ctx.moveTo(19, 4);
  ctx.quadraticCurveTo(elbowX + 10, elbowY * 0.54, elbowX, elbowY);
  // Alula thumb-feather notch
  ctx.lineTo(elbowX + 2.5, elbowY + 5);
  ctx.lineTo(elbowX - 2.5, elbowY + 4.5);
  ctx.quadraticCurveTo(
    lerp(elbowX, tipX, 0.52) + 8,
    lerp(elbowY, tipY, 0.52),
    tips[0].x,
    tips[0].y,
  );

  for (let i = 1; i < pCount; i++) {
    const prevT = tips[i - 1];
    const currT = tips[i];
    const midR = {
      x: (roots[i - 1].x + roots[i].x) * 0.5,
      y: (roots[i - 1].y + roots[i].y) * 0.5,
    };
    const midT = {
      x: (prevT.x + currT.x) * 0.5,
      y: (prevT.y + currT.y) * 0.5,
    };
    const notchX = lerp(midR.x, midT.x, slotDepth) + 3.4;
    const notchY = lerp(midR.y, midT.y, slotDepth);

    ctx.quadraticCurveTo(
      lerp(prevT.x, notchX, 0.56) - 2,
      lerp(prevT.y, notchY, 0.52),
      notchX,
      notchY,
    );
    ctx.quadraticCurveTo(
      lerp(notchX, currT.x, 0.58) + 2,
      lerp(notchY, currT.y, 0.45) + 2.4,
      currT.x,
      currT.y,
    );
  }

  ctx.quadraticCurveTo(-26, 11, -19, 3);
  ctx.closePath();

  if (isFar) {
    ctx.fillStyle = pal.wingFar;
    ctx.fill();
    ctx.strokeStyle = pal.rimFar;
    ctx.lineWidth = 0.9;
    ctx.stroke();
  } else {
    ctx.fillStyle = makeFeatherGradient(
      ctx,
      12,
      4,
      tips[0].x,
      tips[0].y,
      pal.bodySheen,
      pal.body,
      pal.featherTip,
    );
    ctx.fill();

    // Covert highlight & leading-edge moonlight rim
    ctx.strokeStyle = pal.rim;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(17, 4.5);
    ctx.quadraticCurveTo(elbowX + 9, elbowY * 0.54, elbowX, elbowY);
    ctx.quadraticCurveTo(
      lerp(elbowX, tipX, 0.45) + 7,
      lerp(elbowY, tipY, 0.46),
      tips[0].x,
      tips[0].y,
    );
    ctx.stroke();
  }

  ctx.restore();
}

function renderPoseDive(ctx, kin, pal) {
  const { lift } = kin;
  const flutter = lift * 4.5;

  ctx.save();

  drawCorvidTail(
    ctx,
    -22,
    0,
    58,
    14 + Math.abs(lift) * 3,
    flutter * 0.014,
    pal,
    4,
  );

  // Far swept wing
  ctx.beginPath();
  ctx.moveTo(18, -3);
  ctx.quadraticCurveTo(-8, -24 + flutter * 0.6, -58, -16 + flutter);
  ctx.quadraticCurveTo(-32, -5, -16, -2);
  ctx.closePath();
  ctx.fillStyle = pal.wingFar;
  ctx.fill();

  // Sleek aerodynamic stooping body + hooked beak missile
  ctx.beginPath();
  ctx.moveTo(-25, -1);
  ctx.quadraticCurveTo(-3, -10.6, 26, -6.5);
  ctx.quadraticCurveTo(46, -4.2, 62, 0.2);
  ctx.lineTo(60, 2.0);
  ctx.quadraticCurveTo(44, 3.8, 25, 6.6);
  ctx.quadraticCurveTo(-4, 10.4, -25, 2.5);
  ctx.closePath();
  ctx.fillStyle = makeFeatherGradient(
    ctx,
    -20,
    -10,
    48,
    9,
    pal.bodySheen,
    pal.body,
    "#030407",
  );
  ctx.fill();

  // Near swept sickle wing with razor trailing tips
  ctx.beginPath();
  ctx.moveTo(16, -4);
  ctx.quadraticCurveTo(-10, -31 + flutter, -67, -18 + flutter * 1.1);
  ctx.quadraticCurveTo(-52, -11.5 + flutter * 0.8, -40, -9.8 + flutter * 0.7);
  ctx.quadraticCurveTo(-50, -7.2 + flutter * 0.55, -60, -6.2 + flutter * 0.5);
  ctx.quadraticCurveTo(-45, -3.5, -34, -2);
  ctx.quadraticCurveTo(-22, 2.5, -24, 4);
  ctx.quadraticCurveTo(-42, 7.5 - flutter * 0.35, -56, 10.5 - flutter * 0.45);
  ctx.quadraticCurveTo(-45, 12 - flutter * 0.45, -36, 12.6 - flutter * 0.5);
  ctx.quadraticCurveTo(-50, 16 - flutter * 0.7, -62, 19.5 - flutter * 0.8);
  ctx.quadraticCurveTo(-8, 24 - flutter * 0.7, 16, 4);
  ctx.closePath();
  ctx.fillStyle = makeFeatherGradient(
    ctx,
    16,
    0,
    -66,
    0,
    pal.bodySheen,
    pal.body,
    pal.featherTip,
  );
  ctx.fill();

  ctx.strokeStyle = pal.rim;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(15, -4);
  ctx.quadraticCurveTo(-10, -30 + flutter, -65, -18 + flutter * 1.1);
  ctx.stroke();

  drawGlowingCrowEye(ctx, 37, -1.8, 1.75, pal, 1.0);

  ctx.restore();
}

// Iconic Itachi Foreground Camera-Wipe Crow (lunging directly at the viewer!)
function renderPoseRush(ctx, kin, pal) {
  const { lift, power, tuck, whip } = kin;
  const bodyY = -lift * 5.0;

  ctx.save();
  ctx.translate(0, bodyY);

  // Fanned dorsal tail feathers rising behind torso
  if (lift > -0.55) {
    ctx.save();
    ctx.fillStyle = pal.wingFar;
    ctx.beginPath();
    ctx.moveTo(-14, 8);
    ctx.quadraticCurveTo(-24, 24 + lift * 9, -27, 34 + lift * 12);
    ctx.lineTo(-17, 30 + lift * 11);
    ctx.lineTo(-11, 38 + lift * 14);
    ctx.lineTo(-4, 33 + lift * 12);
    ctx.lineTo(0, 41 + lift * 15);
    ctx.lineTo(4, 33 + lift * 12);
    ctx.lineTo(11, 38 + lift * 14);
    ctx.lineTo(17, 30 + lift * 11);
    ctx.lineTo(27, 34 + lift * 12);
    ctx.quadraticCurveTo(24, 24 + lift * 9, 14, 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Symmetrical sweeping M-arch / deep scoop wings with 7 razor primary fingers
  for (const dir of [-1, 1]) {
    ctx.save();
    ctx.scale(dir, 1);

    const wingSpan = lerp(86, 102, power) * (1 - tuck * 0.15);
    const wristX = 44 - tuck * 7;
    const wristY = -lift * 36 - 10;
    const tipX = wingSpan;
    const tipY = -lift * 54 + 2 + whip * 7;

    const pCount = 7;
    const tips = [];
    const roots = [];
    for (let i = 0; i < pCount; i++) {
      const f = i / (pCount - 1);
      tips.push({
        x: lerp(tipX + (1 - f) * 7, 32, Math.pow(f, 1.06)),
        y:
          lerp(tipY - lift * 6, 24 - lift * 12, f) +
          Math.sin(f * Math.PI) * (6 + power * 7),
      });
      roots.push({
        x: lerp(wristX + 18, 25, f),
        y: lerp(wristY + 12, 10 - lift * 5, f),
      });
    }

    const slotDepth = lerp(0.44, 0.22, power);

    ctx.beginPath();
    ctx.moveTo(10, -11);
    ctx.quadraticCurveTo(wristX * 0.56, wristY * 0.68 - 10, wristX, wristY);
    // Alula wrist spur
    ctx.lineTo(wristX + 6, wristY - 3.5);
    ctx.lineTo(wristX + 9, wristY + 0.5);
    ctx.quadraticCurveTo(
      lerp(wristX, tipX, 0.58) + 3,
      lerp(wristY, tipY, 0.42) - 7,
      tips[0].x,
      tips[0].y,
    );

    for (let i = 1; i < pCount; i++) {
      const prevT = tips[i - 1];
      const currT = tips[i];
      const midR = {
        x: (roots[i - 1].x + roots[i].x) * 0.5,
        y: (roots[i - 1].y + roots[i].y) * 0.5,
      };
      const midT = {
        x: (prevT.x + currT.x) * 0.5,
        y: (prevT.y + currT.y) * 0.5,
      };
      const notchX = lerp(midR.x, midT.x, slotDepth);
      const notchY = lerp(midR.y, midT.y, slotDepth);

      ctx.quadraticCurveTo(
        lerp(prevT.x, notchX, 0.55),
        lerp(prevT.y, notchY, 0.55) + 2,
        notchX,
        notchY,
      );
      ctx.quadraticCurveTo(
        lerp(notchX, currT.x, 0.55) + 2,
        lerp(notchY, currT.y, 0.5),
        currT.x,
        currT.y,
      );
    }

    ctx.quadraticCurveTo(23, 16 - lift * 4, 10, 9);
    ctx.closePath();
    ctx.fillStyle = makeFeatherGradient(
      ctx,
      10,
      -10,
      tips[0].x,
      tips[0].y,
      pal.bodySheen,
      pal.body,
      pal.featherTip,
    );
    ctx.fill();

    // Strong dramatic shoulder-to-wrist rim light
    ctx.strokeStyle = pal.rim;
    ctx.lineWidth = 1.45;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(11, -11);
    ctx.quadraticCurveTo(wristX * 0.56, wristY * 0.68 - 10, wristX, wristY);
    ctx.quadraticCurveTo(
      lerp(wristX, tips[0].x, 0.5),
      lerp(wristY, tips[0].y, 0.44) - 5,
      tips[0].x,
      tips[0].y,
    );
    ctx.stroke();

    ctx.restore();
  }

  // Muscular breast & shaggy chest hackles
  ctx.beginPath();
  ctx.moveTo(-17, -6);
  ctx.quadraticCurveTo(-19, 10, -8, 18);
  ctx.lineTo(-4, 15);
  ctx.lineTo(0, 20);
  ctx.lineTo(4, 15);
  ctx.lineTo(8, 18);
  ctx.quadraticCurveTo(19, 10, 17, -6);
  ctx.quadraticCurveTo(0, -18, -17, -6);
  ctx.closePath();
  ctx.fillStyle = makeFeatherGradient(
    ctx,
    0,
    -18,
    0,
    20,
    pal.bodySheen,
    pal.body,
    "#030406",
  );
  ctx.fill();

  // Tucked forward talons under breast
  ctx.strokeStyle = "#040508";
  ctx.lineWidth = 1.6;
  for (const s of [-5.5, 5.5]) {
    ctx.beginPath();
    ctx.moveTo(s, 15);
    ctx.lineTo(s * 1.15, 22);
    ctx.moveTo(s * 1.15, 22);
    ctx.lineTo(s * 1.45, 25);
    ctx.moveTo(s * 1.15, 22);
    ctx.lineTo(s * 0.85, 25.5);
    ctx.stroke();
  }

  // Aggressive forward-lunging head crown & furrowed brow ridge
  ctx.beginPath();
  ctx.moveTo(-13.5, -8);
  ctx.quadraticCurveTo(-12, -22, 0, -23.5);
  ctx.quadraticCurveTo(12, -22, 13.5, -8);
  ctx.quadraticCurveTo(0, -1, -13.5, -8);
  ctx.closePath();
  ctx.fillStyle = pal.body;
  ctx.fill();

  ctx.strokeStyle = pal.rim;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-11, -15);
  ctx.quadraticCurveTo(0, -23, 11, -15);
  ctx.stroke();

  // Twin menacing crimson Sharingan-glint crow eyes beneath angled brows!
  drawGlowingCrowEye(ctx, -6.2, -9.8, 1.95, pal, 1.0);
  drawGlowingCrowEye(ctx, 6.2, -9.8, 1.95, pal, 1.0);

  // Foreshortened hooked diamond corvid beak aimed straight at lens
  ctx.beginPath();
  ctx.moveTo(-5.2, -6.5);
  ctx.lineTo(0, -9.2);
  ctx.lineTo(5.2, -6.5);
  ctx.lineTo(2.4, 4.5);
  ctx.lineTo(0, 10.8);
  ctx.lineTo(-2.4, 4.5);
  ctx.closePath();
  ctx.fillStyle = "#030306";
  ctx.fill();

  // Central culmen highlight ridge on foreshortened beak
  ctx.strokeStyle = pal.rim;
  ctx.lineWidth = 1.05;
  ctx.beginPath();
  ctx.moveTo(0, -8.8);
  ctx.lineTo(0, 8.8);
  ctx.stroke();

  ctx.restore();
}

// Broad overhead soaring/gliding silhouette with 7 fingered primaries & wedge tail
function renderPoseSoar(ctx, kin, pal) {
  const { lift, power, tuck } = kin;
  ctx.save();
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    const span = 96 * (1 - tuck * 0.12);
    const tipY = -26 - lift * 30 + side * 3;
    ctx.beginPath();
    ctx.moveTo(8, -9);
    ctx.bezierCurveTo(30, -19, 46, tipY - 10, span, tipY);
    for (let i = 0; i < 6; i++) {
      const f = i / 6;
      const next = (i + 1) / 6;
      const x = lerp(span, 18, f);
      const y = lerp(tipY, 14, f);
      const xx = lerp(span, 18, next);
      const yy = lerp(tipY, 14, next);
      ctx.quadraticCurveTo(
        x + 1,
        y + 4.5,
        (x + xx) * 0.5 - 3.5,
        (y + yy) * 0.5 - 3.5,
      );
      ctx.quadraticCurveTo(xx + 5, yy + 2, xx, yy);
    }
    ctx.quadraticCurveTo(13, 14, 8, 6);
    ctx.closePath();
    ctx.fillStyle = makeFeatherGradient(
      ctx,
      14,
      -12,
      span,
      tipY,
      pal.bodySheen,
      pal.body,
      pal.featherTip,
    );
    ctx.fill();

    ctx.strokeStyle = pal.rim;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(9, -9);
    ctx.bezierCurveTo(30, -18.5, 46, tipY - 9.5, span, tipY);
    ctx.stroke();

    ctx.save();
    ctx.clip();
    for (let i = 0; i < 6; i++) {
      const f = i / 6;
      ctx.fillStyle = pal.vaneSheen;
      ctx.beginPath();
      ctx.moveTo(16 + f * 24, -9);
      ctx.quadraticCurveTo(
        lerp(span, 18, f) - 8,
        lerp(tipY, 14, f) - 8,
        lerp(span, 18, f),
        lerp(tipY, 14, f),
      );
      ctx.quadraticCurveTo(23 + f * 24, 0, 16 + f * 24, -9);
      ctx.fill();
    }
    ctx.restore();
    ctx.restore();
  }
  drawCorvidTail(ctx, 0, 9, 38, 28 + power * 4, -Math.PI / 2, pal, 5);
  ctx.beginPath();
  ctx.ellipse(0, 0, 13.5, 22, 0, 0, TAU);
  ctx.fillStyle = makeFeatherGradient(
    ctx,
    -11,
    -19,
    11,
    19,
    pal.bodySheen,
    pal.body,
    pal.featherTip,
  );
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, -18, 9.2, 10.5, 0, 0, TAU);
  ctx.fillStyle = pal.body;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-4.4, -20);
  ctx.quadraticCurveTo(0, -35, 4.4, -20);
  ctx.closePath();
  ctx.fillStyle = "#030407";
  ctx.fill();

  drawGlowingCrowEye(ctx, -5.2, -20.5, 1.35, pal, 0.85);
  drawGlowingCrowEye(ctx, 5.2, -20.5, 1.35, pal, 0.85);
  ctx.restore();
}

function renderPoseBurst(ctx, kin, pal) {
  const { lift, power, tuck, whip } = kin;
  const burstLift = clamp(lift * 0.82 + 0.24, -0.86, 0.98);

  ctx.save();
  ctx.translate(0, -burstLift * 3.8);

  drawArticulatedSideWing(ctx, {
    shoulderX: 9,
    shoulderY: -8,
    lift: clamp(burstLift + 0.16, -0.84, 1.0),
    power,
    tuck,
    whip: whip * 0.9,
    scale: 0.9,
    pal,
    isFar: true,
    sweepBias: -0.18,
  });

  drawCorvidTail(
    ctx,
    -19,
    6,
    55,
    36 + power * 7,
    0.34 - burstLift * 0.08,
    pal,
    5,
  );

  drawTuckedTalons(ctx, -6, 13, "#05060a", 0.75);

  ctx.beginPath();
  ctx.moveTo(-25, 5);
  ctx.quadraticCurveTo(-8, -14.8, 17, -12.4);
  ctx.quadraticCurveTo(31, -9.2, 35, -2);
  ctx.quadraticCurveTo(27, 13.5, 6, 16.5);
  ctx.quadraticCurveTo(-14, 16.5, -25, 8);
  ctx.closePath();
  ctx.fillStyle = makeFeatherGradient(
    ctx,
    0,
    -15,
    0,
    17,
    pal.bodySheen,
    pal.body,
    "#030407",
  );
  ctx.fill();

  drawCorvidHeadAndBeak(ctx, {
    cx: 32,
    cy: -10,
    angle: -0.28 + lift * 0.06,
    scale: 1.0,
    beakOpen: 0.62,
    pal,
  });

  drawArticulatedSideWing(ctx, {
    shoulderX: 0,
    shoulderY: -3,
    lift: burstLift,
    power,
    tuck,
    whip,
    scale: 1.07,
    pal,
    isFar: false,
    sweepBias: 0.15,
  });

  ctx.restore();
}

function bakeCrowFrame(poseName, frameIdx, pal) {
  const cw = Math.round(CROW_BASE_W * CROW_SCALE);
  const ch = Math.round(CROW_BASE_H * CROW_SCALE);
  const { canvas, ctx } = makeCanvas(cw, ch);
  const kin = sampleFlapKinematics(frameIdx);

  ctx.save();
  ctx.translate(cw * 0.5, ch * 0.5);
  ctx.scale(CROW_SCALE, CROW_SCALE);

  if (poseName === "side") renderPoseSide(ctx, kin, pal);
  else if (poseName === "bank") renderPoseBank(ctx, kin, pal);
  else if (poseName === "dive") renderPoseDive(ctx, kin, pal);
  else if (poseName === "rush") renderPoseRush(ctx, kin, pal);
  else if (poseName === "soar") renderPoseSoar(ctx, kin, pal);
  else renderPoseBurst(ctx, kin, pal);

  ctx.restore();
  return canvas;
}

// ============================================================================
// 5. Volumetric Charcoal Smoke / Genjutsu Mist & Feather-Hatch Burst Splats
// ============================================================================
function bakeSmokeSprite(variantIdx, preset) {
  const { canvas, ctx } = makeCanvas(SMOKE_SIZE, SMOKE_SIZE);
  const rng = createSeededRng(4100 + variantIdx * 97);
  const cx = SMOKE_SIZE * 0.5;
  const cy = SMOKE_SIZE * 0.5;
  const isBloodMoon = preset && preset.id === "tsukuyomi";

  const puffCount = 12 + (variantIdx % 5);
  for (let i = 0; i < puffCount; i++) {
    const a = (i / puffCount) * TAU + (rng() - 0.5) * 0.9;
    const dist = i < 3 ? rng() * 14 : 16 + rng() * 34;
    const r = Math.min(
      i < 3 ? 38 + rng() * 18 : 26 + rng() * 24,
      SMOKE_SIZE * 0.5 - dist - 3,
    );
    const px = cx + Math.cos(a) * dist;
    const py = cy + Math.sin(a) * dist;

    const isCore = i < 4;
    const g = ctx.createRadialGradient(0, 0, r * 0.06, 0, 0, r);
    if (isCore) {
      g.addColorStop(
        0.0,
        isBloodMoon ? "rgba(18, 4, 8, 0.62)" : "rgba(6, 7, 12, 0.58)",
      );
      g.addColorStop(
        0.44,
        isBloodMoon ? "rgba(38, 8, 16, 0.30)" : "rgba(16, 19, 27, 0.28)",
      );
      g.addColorStop(1.0, "rgba(24, 27, 36, 0.0)");
    } else {
      g.addColorStop(
        0.0,
        isBloodMoon ? "rgba(28, 6, 12, 0.32)" : "rgba(14, 16, 23, 0.30)",
      );
      g.addColorStop(
        0.5,
        isBloodMoon ? "rgba(48, 10, 18, 0.14)" : "rgba(25, 29, 38, 0.13)",
      );
      g.addColorStop(1.0, "rgba(32, 36, 46, 0.0)");
    }

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(a);
    ctx.scale(1, 0.72 + (i % 4) * 0.07);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  const haze = ctx.createRadialGradient(cx, cy, 8, cx, cy, SMOKE_SIZE * 0.44);
  haze.addColorStop(0.0, "rgba(8, 10, 16, 0.25)");
  haze.addColorStop(0.55, "rgba(18, 20, 28, 0.08)");
  haze.addColorStop(1.0, "rgba(26, 29, 38, 0.0)");
  ctx.fillStyle = haze;
  ctx.beginPath();
  ctx.arc(cx, cy, SMOKE_SIZE * 0.44, 0, TAU);
  ctx.fill();

  const image = ctx.getImageData(0, 0, SMOKE_SIZE, SMOKE_SIZE);
  for (let y = 0; y < SMOKE_SIZE; y++) {
    for (let x = 0; x < SMOKE_SIZE; x++) {
      const i = (y * SMOKE_SIZE + x) * 4 + 3;
      const n =
        valueNoise2D(x / 19 + variantIdx * 13, y / 15) * 0.62 +
        valueNoise2D(x / 7, y / 6 + variantIdx * 7) * 0.28 +
        valueNoise2D(x / 3, y / 3) * 0.1;
      image.data[i] = Math.round(image.data[i] * (0.54 + n * 0.75));
    }
  }
  ctx.putImageData(image, 0, 0);

  return canvas;
}

function bakeSplatSprite(variantIdx) {
  const { canvas, ctx } = makeCanvas(SPLAT_SIZE, SPLAT_SIZE);
  const rng = createSeededRng(7700 + variantIdx * 131);
  const cx = SPLAT_SIZE * 0.5;
  const cy = SPLAT_SIZE * 0.5;

  const puffs = 8 + (variantIdx % 3);
  for (let i = 0; i < puffs; i++) {
    const a = rng() * TAU;
    const dist = rng() * 19;
    const r = 13 + rng() * 19;
    const px = cx + Math.cos(a) * dist;
    const py = cy + Math.sin(a) * dist;

    const g = ctx.createRadialGradient(px, py, 2, px, py, r);
    g.addColorStop(0.0, "rgba(4, 5, 9, 0.76)");
    g.addColorStop(0.5, "rgba(14, 17, 25, 0.36)");
    g.addColorStop(1.0, "rgba(20, 23, 32, 0.0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fill();
  }

  // Razor tapered dark plumage barbs erupting outward from each crow hatch point
  for (let i = 0; i < 14; i++) {
    const a = rng() * TAU;
    const d = 12 + rng() * 34;
    const len = 8 + rng() * 16;
    const w = 1.6 + rng() * 2.9;
    ctx.save();
    ctx.translate(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
    ctx.rotate(a + (rng() - 0.5) * 0.35);
    ctx.fillStyle = `rgba(5, 6, 11, ${(0.6 + rng() * 0.36).toFixed(2)})`;
    ctx.beginPath();
    ctx.moveTo(-len * 0.42, 0);
    ctx.quadraticCurveTo(len * 0.22, -w, len, -w * 0.12);
    ctx.quadraticCurveTo(len * 0.22, w, -len * 0.42, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  return canvas;
}

// ============================================================================
// 6. Five Detailed Iridescent Notched Raven Feather Sprites
// ============================================================================
function bakeFeatherSprite(typeName, pal) {
  const { canvas, ctx } = makeCanvas(FEATHER_W, FEATHER_H);
  ctx.save();
  ctx.translate(FEATHER_W * 0.5, FEATHER_H * 0.5);

  // Asymmetric iridescent dark-indigo/obsidian vane gradient
  const grad = ctx.createLinearGradient(-44, -12, 46, 10);
  grad.addColorStop(0.0, "#1c2233");
  grad.addColorStop(0.38, pal ? pal.bodySheen : "#111520");
  grad.addColorStop(0.75, "#07080d");
  grad.addColorStop(1.0, "#030407");
  ctx.fillStyle = grad;

  if (typeName === "primary") {
    // Classic asymmetric primary flight feather with 2 realistic barb V-notches
    ctx.beginPath();
    // Hollow calamus quill base
    ctx.moveTo(-46, 3.0);
    ctx.lineTo(-37, 1.8);
    // Stiff narrower leading vane
    ctx.quadraticCurveTo(-18, -11.8, 12, -9.2);
    ctx.lineTo(15, -5.0); // Barb notch 1
    ctx.lineTo(18.5, -8.6);
    ctx.quadraticCurveTo(36, -5.8, 46, -1.2);
    // Wider velvety trailing vane with barb split
    ctx.quadraticCurveTo(35, 5.8, 14, 7.8);
    ctx.lineTo(10, 3.2); // Barb notch 2
    ctx.lineTo(7, 8.2);
    ctx.quadraticCurveTo(-16, 9.6, -37, 3.0);
    ctx.closePath();
    ctx.fill();

    // Crisp leading-edge moonlight sheen + curved rachis shaft
    ctx.strokeStyle = pal ? pal.rim : "rgba(135, 150, 182, 0.36)";
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-36, 1.6);
    ctx.quadraticCurveTo(-14, -11.2, 12, -9.0);
    ctx.stroke();

    ctx.strokeStyle = "rgba(160, 174, 198, 0.34)";
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(-47, 3.1);
    ctx.quadraticCurveTo(-2, -1.6, 44, -1.2);
    ctx.stroke();
  } else if (typeName === "covert") {
    // Rounded contour covert feather with soft barb fringing
    ctx.beginPath();
    ctx.moveTo(-28, 1.4);
    ctx.lineTo(-22, 0.8);
    ctx.quadraticCurveTo(-10, -12.6, 12, -10.5);
    ctx.lineTo(14.5, -6.5);
    ctx.lineTo(17, -9.8);
    ctx.quadraticCurveTo(30, -6.8, 32, 0.2);
    ctx.quadraticCurveTo(28, 9.2, 8, 11.4);
    ctx.quadraticCurveTo(-12, 12.2, -22, 2.0);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = pal ? pal.rimSoft : "rgba(128, 140, 168, 0.28)";
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-27, 1.5);
    ctx.quadraticCurveTo(2, -0.8, 28, 0.2);
    ctx.stroke();
  } else if (typeName === "split") {
    // Battle-worn deeply notched Itachi genjutsu feather
    ctx.beginPath();
    ctx.moveTo(-41, 2.4);
    ctx.lineTo(-33, 1.5);
    ctx.quadraticCurveTo(-16, -11.6, 6, -9.2);
    ctx.lineTo(9.5, -2.0);
    ctx.lineTo(14.5, -8.4);
    ctx.quadraticCurveTo(32, -5.6, 43, -0.8);
    ctx.quadraticCurveTo(28, 6.2, 6, 8.2);
    ctx.lineTo(2.5, 2.2);
    ctx.lineTo(-3, 8.6);
    ctx.quadraticCurveTo(-20, 8.4, -33, 2.6);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "rgba(148, 162, 188, 0.30)";
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.moveTo(-41, 2.4);
    ctx.quadraticCurveTo(0, -1.0, 40, -0.8);
    ctx.stroke();
  } else if (typeName === "quill") {
    // Sleek curved sickle wingtip remex
    ctx.beginPath();
    ctx.moveTo(-39, 10.5);
    ctx.bezierCurveTo(-15, -13.5, 16, -16, 41, -3.2);
    ctx.bezierCurveTo(22, -1.4, -2, 3.0, -29, 11.6);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = pal ? pal.rim : "rgba(140, 154, 184, 0.34)";
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-38, 10.4);
    ctx.bezierCurveTo(-13, -10.5, 15, -13, 39, -3.2);
    ctx.stroke();
  } else {
    // Downy plumulaceous afterfeather wisp
    ctx.globalAlpha = 0.86;
    ctx.beginPath();
    ctx.moveTo(-18, 2.2);
    ctx.quadraticCurveTo(-6, -9.8, 10, -5.2);
    ctx.lineTo(12, -1.8);
    ctx.lineTo(15, -3.8);
    ctx.quadraticCurveTo(20, 0.5, 11, 6.2);
    ctx.quadraticCurveTo(-3, 10.4, -18, 2.2);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "rgba(135, 148, 172, 0.24)";
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(-18, 2.2);
    ctx.quadraticCurveTo(0, -0.4, 14, 0.4);
    ctx.stroke();
  }

  ctx.restore();
  return canvas;
}

// ============================================================================
// 7. High-Contrast 256x256 Itachi Mangekyo, 3-Tomoe Sharingan & Crimson Iris
// ============================================================================
function drawBaseCrimsonIris(ctx, r) {
  const grad = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r);
  grad.addColorStop(0.0, "#ff485c");
  grad.addColorStop(0.44, "#e8081e");
  grad.addColorStop(0.82, "#b50014");
  grad.addColorStop(0.94, "#460008");
  grad.addColorStop(1.0, "#060001");

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fill();

  ctx.save();
  ctx.strokeStyle = "rgba(255, 136, 148, 0.20)";
  ctx.lineWidth = 1.7;
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * TAU;
    const inner = r * (i % 2 === 0 ? 0.22 : 0.34);
    const outer = r * (i % 3 === 0 ? 0.89 : 0.81);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
    ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = "#060001";
  ctx.lineWidth = r * 0.072;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.96, 0, TAU);
  ctx.stroke();
}

function bakeEyeTextures() {
  const r = EYE_TEX_SIZE * 0.455;
  const cx = EYE_TEX_SIZE * 0.5;
  const cy = EYE_TEX_SIZE * 0.5;

  const sharingan = makeCanvas(EYE_TEX_SIZE, EYE_TEX_SIZE);
  {
    const c = sharingan.ctx;
    c.save();
    c.translate(cx, cy);
    drawBaseCrimsonIris(c, r);

    c.strokeStyle = "rgba(7, 0, 1, 0.86)";
    c.lineWidth = r * 0.056;
    c.beginPath();
    c.arc(0, 0, r * 0.57, 0, TAU);
    c.stroke();

    c.fillStyle = "#050001";
    c.beginPath();
    c.arc(0, 0, r * 0.2, 0, TAU);
    c.fill();

    for (let i = 0; i < 3; i++) {
      c.save();
      c.rotate((i * TAU) / 3 - Math.PI / 2);
      c.translate(0, -r * 0.57);
      c.fillStyle = "#050001";
      c.beginPath();
      c.arc(0, 0, r * 0.138, 0, TAU);
      c.fill();
      c.beginPath();
      c.moveTo(0, -r * 0.138);
      c.quadraticCurveTo(r * 0.27, -r * 0.12, r * 0.25, r * 0.155);
      c.quadraticCurveTo(r * 0.15, r * 0.015, r * 0.052, r * 0.11);
      c.closePath();
      c.fill();
      c.restore();
    }
    c.restore();
  }

  // Authentic Itachi Uchiha 3-Bladed Pinwheel Mangekyo Sharingan
  const mangekyo = makeCanvas(EYE_TEX_SIZE, EYE_TEX_SIZE);
  {
    const c = mangekyo.ctx;
    c.save();
    c.translate(cx, cy);
    drawBaseCrimsonIris(c, r);

    c.save();
    c.beginPath();
    c.arc(0, 0, r * 0.94, 0, TAU);
    c.clip();

    c.fillStyle = "#050001";
    // Three interlocking curved shuriken-scythe blades
    for (let i = 0; i < 3; i++) {
      c.save();
      c.rotate((i * TAU) / 3 - Math.PI / 6);
      c.beginPath();
      c.moveTo(0, -r * 0.28);
      // Sweeping convex outer scythe edge reaching cleanly to outer limbal ring
      c.bezierCurveTo(
        r * 0.34,
        -r * 0.44,
        r * 0.78,
        -r * 0.36,
        r * 0.94,
        r * 0.04,
      );
      // Concave trailing hook curving back into the central hub
      c.bezierCurveTo(
        r * 0.66,
        r * 0.02,
        r * 0.36,
        r * 0.16,
        r * 0.22,
        r * 0.22,
      );
      c.closePath();
      c.fill();
      c.restore();
    }

    // Solid black central hub ring
    c.beginPath();
    c.arc(0, 0, r * 0.29, 0, TAU);
    c.fill();

    // Glowing crimson inner pupil eye-of-the-pinwheel
    const coreGrad = c.createRadialGradient(0, 0, 0, 0, 0, r * 0.145);
    coreGrad.addColorStop(0, "#ff4d62");
    coreGrad.addColorStop(0.7, "#df0a20");
    coreGrad.addColorStop(1, "#6e000c");
    c.fillStyle = coreGrad;
    c.beginPath();
    c.arc(0, 0, r * 0.135, 0, TAU);
    c.fill();

    c.restore();
    c.restore();
  }

  const crimson = makeCanvas(EYE_TEX_SIZE, EYE_TEX_SIZE);
  {
    const c = crimson.ctx;
    c.save();
    c.translate(cx, cy);
    drawBaseCrimsonIris(c, r);

    c.fillStyle = "#0e0003";
    c.beginPath();
    c.arc(0, 0, r * 0.24, 0, TAU);
    c.fill();

    c.strokeStyle = "rgba(255, 82, 98, 0.60)";
    c.lineWidth = r * 0.036;
    c.beginPath();
    c.arc(0, 0, r * 0.35, 0, TAU);
    c.stroke();

    c.restore();
  }

  return {
    sharingan: sharingan.canvas,
    mangekyo: mangekyo.canvas,
    crimson: crimson.canvas,
  };
}

function bakeCrowReflectionSprite() {
  const { canvas, ctx } = makeCanvas(64, 64);
  ctx.save();
  ctx.translate(32, 32);
  ctx.fillStyle = "rgba(8, 0, 2, 0.88)";
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.quadraticCurveTo(3, -5, 4, -2);
  ctx.quadraticCurveTo(15, -16, 28, -7);
  ctx.quadraticCurveTo(17, -1, 5, 4);
  ctx.lineTo(10, 15);
  ctx.quadraticCurveTo(0, 11, -10, 15);
  ctx.lineTo(-5, 4);
  ctx.quadraticCurveTo(-17, -1, -28, -7);
  ctx.quadraticCurveTo(-15, -16, -4, -2);
  ctx.quadraticCurveTo(-3, -5, 0, -11);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  return canvas;
}

function bakeHalftoneTile() {
  const size = 16;
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.fillStyle = "rgba(0, 0, 0, 0.14)";
  for (const [x, y] of [
    [4, 4],
    [12, 12],
  ]) {
    ctx.beginPath();
    ctx.arc(x, y, 1.8, 0, TAU);
    ctx.fill();
  }
  return canvas;
}

// ============================================================================
// 8. Pack Builder & LRU Cache Management
// ============================================================================
function mixHexColors(a, b, amount) {
  const parse = (hex, shift) => (parseInt(hex.slice(1), 16) >> shift) & 255;
  const channels = [16, 8, 0].map((shift) =>
    Math.round(lerp(parse(a, shift), parse(b, shift), amount))
      .toString(16)
      .padStart(2, "0"),
  );
  return "#" + channels.join("");
}

function hexToRgba(hex, alpha) {
  const clean = (hex || "#ffffff").replace("#", "");
  const num = parseInt(clean, 16) || 0;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function buildPack(preset, rimLight) {
  const isTsukuyomi = preset.id === "tsukuyomi";
  const isManga = preset.id === "manga";

  // Authentic Shippuden corvid palette: deep obsidian core + indigo-slate sheen + crimson eye
  const pal = {
    body: mixHexColors("#05060b", preset.crowBody, 0.5),
    bodySheen: mixHexColors(
      isTsukuyomi ? "#1f0d14" : "#161c2c",
      preset.crowRim,
      isManga ? 0.16 : 0.34,
    ),
    featherTip: "#020205",
    wingFar: mixHexColors("#080910", preset.crowWingFar, 0.55),
    covertSheen: isTsukuyomi
      ? "rgba(155, 22, 42, 0.12)"
      : isManga
        ? "rgba(255, 255, 255, 0.08)"
        : "rgba(96, 118, 164, 0.13)",
    vaneSheen: isTsukuyomi
      ? "rgba(170, 28, 48, 0.14)"
      : isManga
        ? "rgba(235, 238, 245, 0.14)"
        : "rgba(104, 124, 162, 0.15)",
    rim: rimLight
      ? hexToRgba(preset.crowRim, isManga ? 0.72 : isTsukuyomi ? 0.52 : 0.42)
      : hexToRgba(preset.crowRim, 0.14),
    rimSoft: rimLight
      ? hexToRgba(preset.crowRim, isManga ? 0.45 : 0.26)
      : hexToRgba(preset.crowRim, 0.09),
    rimFar: rimLight
      ? hexToRgba(preset.crowRim, isManga ? 0.28 : 0.16)
      : "rgba(60, 70, 90, 0.06)",
    rimAccent: hexToRgba(
      preset.crowRimAccent || "#d91b38",
      rimLight ? 0.48 : 0.18,
    ),
    eye: preset.crowEye || "#ff233b",
    eyeGlow: hexToRgba(preset.crowEye || "#ff233b", 0.55),
    eyeGlowMid: hexToRgba(preset.crowEye || "#ff233b", 0.22),
  };

  const crows = {};
  for (const pose of CROW_POSES) {
    const frames = [];
    for (let f = 0; f < CROW_FRAME_COUNT; f++) {
      frames.push(bakeCrowFrame(pose, f, pal));
    }
    crows[pose] = frames;
  }

  const smokes = [];
  for (let i = 0; i < SMOKE_VARIANTS; i++) {
    smokes.push(bakeSmokeSprite(i, preset));
  }

  const splats = [];
  for (let i = 0; i < SPLAT_VARIANTS; i++) {
    splats.push(bakeSplatSprite(i));
  }

  const feathers = [];
  for (const typeName of FEATHER_TYPES) {
    feathers.push(bakeFeatherSprite(typeName, pal));
  }

  return {
    key: `${preset.id}:${rimLight ? 1 : 0}`,
    presetId: preset.id,
    rimLight,
    crows,
    smokes,
    splats,
    feathers,
    eyes: sharedEyes,
    crowReflect: sharedCrowReflect,
    halftoneCanvas: sharedHalftone,
  };
}

function ensureSharedAssets() {
  if (!sharedEyes) sharedEyes = bakeEyeTextures();
  if (!sharedCrowReflect) sharedCrowReflect = bakeCrowReflectionSprite();
  if (!sharedHalftone) sharedHalftone = bakeHalftoneTile();
}

export function initSprites() {
  ensureSharedAssets();
  return ensureSpritesForPreset();
}

export function ensureSpritesForPreset(
  presetId = settings.preset,
  rimLight = settings.rimLight,
) {
  ensureSharedAssets();
  const preset = PRESETS[presetId] || getActivePreset();
  const key = `${preset.id}:${rimLight ? 1 : 0}`;

  if (packCache.has(key)) {
    const existing = packCache.get(key);
    packCache.delete(key);
    packCache.set(key, existing);
    activePackKey = key;
    return existing;
  }

  const pack = buildPack(preset, rimLight);
  packCache.set(key, pack);
  activePackKey = key;

  while (packCache.size > MAX_CACHED_PACKS) {
    const oldestKey = packCache.keys().next().value;
    if (oldestKey !== activePackKey) {
      packCache.delete(oldestKey);
    } else {
      break;
    }
  }
  return pack;
}

export function getSpritePack(
  presetId = settings.preset,
  rimLight = settings.rimLight,
) {
  return ensureSpritesForPreset(presetId, rimLight);
}

// ============================================================================
// 9. Fast Zero-Allocation Runtime Sprite Lookups
// ============================================================================
export function getFlapFrameFromPhase(phase, onTwos = settings.animeOnTwos) {
  const norm = ((phase % 1) + 1) % 1;
  if (onTwos) {
    const stepped = Math.floor(norm * (CROW_FRAME_COUNT / 2)) * 2;
    return stepped % CROW_FRAME_COUNT;
  }
  return Math.floor(norm * CROW_FRAME_COUNT) % CROW_FRAME_COUNT;
}

export function getCrowSprite(poseOrIndex, frameIndex) {
  const pack = ensureSpritesForPreset();
  const poseName =
    typeof poseOrIndex === "number"
      ? CROW_POSES[poseOrIndex % CROW_POSES.length] || "side"
      : pack.crows[poseOrIndex]
        ? poseOrIndex
        : "side";
  const frames = pack.crows[poseName];
  const f =
    (((frameIndex | 0) % CROW_FRAME_COUNT) + CROW_FRAME_COUNT) %
    CROW_FRAME_COUNT;
  return frames[f];
}

export function getSmokeSprite(variantIndex) {
  const pack = ensureSpritesForPreset();
  const i =
    (((variantIndex | 0) % SMOKE_VARIANTS) + SMOKE_VARIANTS) % SMOKE_VARIANTS;
  return pack.smokes[i];
}

export function getSplatSprite(variantIndex) {
  const pack = ensureSpritesForPreset();
  const i =
    (((variantIndex | 0) % SPLAT_VARIANTS) + SPLAT_VARIANTS) % SPLAT_VARIANTS;
  return pack.splats[i];
}

export function getFeatherSprite(typeOrIndex) {
  const pack = ensureSpritesForPreset();
  const idx =
    typeof typeOrIndex === "number"
      ? typeOrIndex
      : FEATHER_TYPES.indexOf(typeOrIndex);
  const safe = idx >= 0 ? idx % FEATHER_TYPES.length : 0;
  return pack.feathers[safe];
}

export function getEyeSprite(style = settings.eyeStyle) {
  ensureSharedAssets();
  if (style === "off") return null;
  return sharedEyes[style] || sharedEyes.mangekyo;
}

export function getCrowReflectionSprite() {
  ensureSharedAssets();
  return sharedCrowReflect;
}

export function getHalftonePattern(targetCtx) {
  ensureSharedAssets();
  if (!targetCtx || !sharedHalftone) return null;
  return targetCtx.createPattern(sharedHalftone, "repeat");
}
