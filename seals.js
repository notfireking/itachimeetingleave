/* ============================================================================
   Itachi Crow Genjutsu — Anime Virtual Cam
   File 6/11: seals.js
   Dedicated 3D hand-sign recognition & calibration engine:
   - Isotropic (aspect-corrected) 3D bone angles, curl ratios & palm normals
   - Two-Hand Tiger (Tora), Cross (+) Clone Seal & Itachi One-Hand Seal scorers
   - Segment-to-segment crossing detection for Cross (+) & disambiguation guards
   - EMA temporal smoothing, hysteresis band, 160ms drop-frame grace & release lock
   - Live vector skeleton HUD, sub-score diagnostics & Sharingan seal hold ring
   ============================================================================ */

import {
  W,
  H,
  TAU,
  State,
  HAND_CONNECTIONS,
  FINGER_INDICES,
  SEAL_META,
  debugCtx,
  settings,
  runtime,
  clamp,
  lerp,
  invLerp,
  smoothstep,
  dist2D,
  dist3D,
  vec3Sub,
  vec3Add,
  vec3Dot,
  vec3Cross,
  vec3Len,
  vec3Norm,
  vec3Angle,
  radToDeg,
  setSealBadge,
  updateSealMetersUI,
} from "./config.js";

// ============================================================================
// 1. Constants & Internal Filter State
// ============================================================================
const SEAL_IDS = Object.freeze(["tiger", "cross", "onehand"]);

const GRACE_WINDOW_SEC = 0.16; // Survives 2-4 dropped MediaPipe frames mid-cross
const HYSTERESIS_DROP = 0.08; // Release slightly below lock threshold to kill flicker
const REARM_DROP = 0.15; // Score drop required before allowing re-trigger
const REARM_HOLD_SEC = 0.11; // Must hold released pose briefly so holding never loops

let activeCandidateId = null; // Currently charging seal id
let lastValidAnchor = { cx: W * 0.5, cy: H * 0.52, radius: 74, angle: 0 };
let rearmLockedSealId = null; // Prevents repeat-firing while still holding same seal
let rearmReleaseAccum = 0;
let flashRingTimer = 0; // Brief golden/crimson burst ring when triggered
let flashRingAnchor = { cx: W * 0.5, cy: H * 0.52, radius: 80, label: "" };
let lastHandFeatures = []; // Cached per frame for debugCanvas overlay
let lastPairDebug = null; // Cached crossing/contact geometry for overlay
let lastMetersPushMs = 0;
let wasTriggerEnabled = true;

// ============================================================================
// 2. Reset & Overlay Helpers
// ============================================================================
export function resetSealState() {
  runtime.sealScores.tiger = 0;
  runtime.sealScores.cross = 0;
  runtime.sealScores.onehand = 0;
  runtime.sealRawScores.tiger = 0;
  runtime.sealRawScores.cross = 0;
  runtime.sealRawScores.onehand = 0;
  runtime.sealDetails.tiger = null;
  runtime.sealDetails.cross = null;
  runtime.sealDetails.onehand = null;
  runtime.bestSealId = null;
  runtime.bestSealConfidence = 0;
  runtime.detectedSeal = null;
  runtime.sealHoldMs = 0;
  runtime.sealGraceMs = 0;
  runtime.sealProgress = 0;

  activeCandidateId = null;
  rearmLockedSealId = null;
  rearmReleaseAccum = 0;
  flashRingTimer = 0;
  lastHandFeatures = [];
  lastPairDebug = null;

  setSealBadge("NO SEAL", "idle");
  updateSealMetersUI(runtime.sealScores, settings.sealThreshold, 0, "");
  clearSealOverlay();
}

export function clearSealOverlay() {
  debugCtx.clearRect(0, 0, W, H);
}

// ============================================================================
// 3. Aspect-Corrected 3D Hand Feature Extraction
// ============================================================================
function toWorld3D(lm) {
  // MediaPipe x is normalized by width, y by height, z by width (same scale as x)
  return {
    x: lm.x * W,
    y: lm.y * H,
    z: (lm.z || 0) * W,
  };
}

function fingerCurlMetrics(P, palmCenter, palmScale, indices, isThumb = false) {
  const [i0, i1, i2, i3] = indices; // Thumb: CMC,MCP,IP,TIP | Fingers: MCP,PIP,DIP,TIP
  const p0 = P[i0];
  const p1 = P[i1];
  const p2 = P[i2];
  const p3 = P[i3];

  // Segment bone lengths
  const l01 = dist3D(p0, p1);
  const l12 = dist3D(p1, p2);
  const l23 = dist3D(p2, p3);
  const chainLen = Math.max(1e-3, l01 + l12 + l23);
  const chordLen = dist3D(p0, p3);
  const straightRatio = clamp(chordLen / chainLen, 0, 1);

  if (isThumb) {
    // Thumb joint angle at IP (p1-p2-p3) + angle at MCP (p0-p1-p2)
    const ipAngle = vec3Angle(vec3Sub(p1, p2), vec3Sub(p3, p2));
    const mcpAngle = vec3Angle(vec3Sub(p0, p1), vec3Sub(p2, p1));
    const extIp = invLerp(1.65, 2.95, ipAngle); // ~95° bent -> 170° straight
    const extMcp = invLerp(1.85, 2.92, mcpAngle);
    const extStraight = invLerp(0.76, 0.96, straightRatio);

    const ext = clamp(extIp * 0.42 + extMcp * 0.25 + extStraight * 0.33, 0, 1);
    const dir3 = vec3Norm(vec3Sub(p3, p1));
    return {
      ext,
      curl: 1 - ext,
      tip: p3,
      pip: p2,
      mcp: p1,
      base: p0,
      dir3,
      ipDeg: radToDeg(ipAngle),
      straightRatio,
    };
  }

  // Standard fingers: PIP & DIP angles (180° = straight, ~60-110° = curled)
  const pipAngle = vec3Angle(vec3Sub(p0, p1), vec3Sub(p2, p1));
  const dipAngle = vec3Angle(vec3Sub(p1, p2), vec3Sub(p3, p2));
  const extPip = invLerp(1.48, 2.92, pipAngle); // ~85° -> 167°
  const extDip = invLerp(1.75, 2.98, dipAngle); // ~100° -> 171°
  const extStraight = invLerp(0.62, 0.95, straightRatio);

  // Palm-center distance guard (solid fallback when finger points straight at webcam)
  const tipToPalm = dist3D(p3, palmCenter) / palmScale;
  const pipToPalm = dist3D(p1, palmCenter) / palmScale;
  const extReach = invLerp(0.72, 1.48, tipToPalm - pipToPalm * 0.22);

  // Weighted fusion: angles dominate, straightness & palm reach eliminate depth glitches
  const ext = clamp(
    extPip * 0.4 + extDip * 0.2 + extStraight * 0.26 + extReach * 0.14,
    0,
    1,
  );

  // Direction along finger shaft (average of proximal & full span for tilt stability)
  const vFull = vec3Sub(p3, p0);
  const vProx = vec3Sub(p1, p0);
  const dir3 = vec3Norm(
    vec3Add(vec3Norm(vFull), {
      x: vProx.x * 0.015,
      y: vProx.y * 0.015,
      z: vProx.z * 0.015,
    }),
  );
  const dir2Len = Math.hypot(vFull.x, vFull.y) || 1;
  const dir2 = { x: vFull.x / dir2Len, y: vFull.y / dir2Len };

  return {
    ext,
    curl: 1 - ext,
    tip: p3,
    dip: p2,
    pip: p1,
    mcp: p0,
    dir3,
    dir2,
    pipDeg: radToDeg(pipAngle),
    straightRatio,
    tipToPalm,
  };
}

function extractHandFeatures(rawLandmarks, handednessLabel = "") {
  if (!rawLandmarks || rawLandmarks.length < 21) return null;
  if (rawLandmarks.some((p) => !p || !Number.isFinite(p.x) ||
    !Number.isFinite(p.y) || (p.z != null && !Number.isFinite(p.z)))) return null;

  const P = new Array(21);
  for (let i = 0; i < 21; i++) {
    P[i] = toWorld3D(rawLandmarks[i]);
  }

  const wrist = P[0];
  const idxMcp = P[5];
  const midMcp = P[9];
  const rngMcp = P[13];
  const pnkMcp = P[17];

  // Robust palm scale (blend length & knuckle width so pitch/foreshortening doesn't break thresholds)
  const palmLen = dist3D(wrist, midMcp);
  const palmWidth = dist3D(idxMcp, pnkMcp);
  const palmScale = Math.max(4, palmLen * 0.62 + palmWidth * 0.56);

  const palmCenter = {
    x: (wrist.x + idxMcp.x + midMcp.x + rngMcp.x + pnkMcp.x) * 0.2,
    y: (wrist.y + idxMcp.y + midMcp.y + rngMcp.y + pnkMcp.y) * 0.2,
    z: (wrist.z + idxMcp.z + midMcp.z + rngMcp.z + pnkMcp.z) * 0.2,
  };

  // Palm normal vector (tells us flat facing camera vs edge-on profile view like Tiger!)
  const vIndex = vec3Sub(idxMcp, wrist);
  const vPinky = vec3Sub(pnkMcp, wrist);
  const palmNormal = vec3Norm(vec3Cross(vIndex, vPinky));
  const isEdgeView = Math.abs(palmNormal.z) < 0.44;

  const fingers = {
    thumb: fingerCurlMetrics(
      P,
      palmCenter,
      palmScale,
      FINGER_INDICES.thumb,
      true,
    ),
    index: fingerCurlMetrics(
      P,
      palmCenter,
      palmScale,
      FINGER_INDICES.index,
      false,
    ),
    middle: fingerCurlMetrics(
      P,
      palmCenter,
      palmScale,
      FINGER_INDICES.middle,
      false,
    ),
    ring: fingerCurlMetrics(
      P,
      palmCenter,
      palmScale,
      FINGER_INDICES.ring,
      false,
    ),
    pinky: fingerCurlMetrics(
      P,
      palmCenter,
      palmScale,
      FINGER_INDICES.pinky,
      false,
    ),
  };

  // Composite Index+Middle blade axis (used for all 3 Itachi/Naruto seals)
  const imBase = {
    x: (fingers.index.mcp.x + fingers.middle.mcp.x) * 0.5,
    y: (fingers.index.mcp.y + fingers.middle.mcp.y) * 0.5,
    z: (fingers.index.mcp.z + fingers.middle.mcp.z) * 0.5,
  };
  const imMid = {
    x:
      (fingers.index.pip.x +
        fingers.middle.pip.x +
        fingers.index.dip.x +
        fingers.middle.dip.x) *
      0.25,
    y:
      (fingers.index.pip.y +
        fingers.middle.pip.y +
        fingers.index.dip.y +
        fingers.middle.dip.y) *
      0.25,
    z:
      (fingers.index.pip.z +
        fingers.middle.pip.z +
        fingers.index.dip.z +
        fingers.middle.dip.z) *
      0.25,
  };
  const imTip = {
    x: (fingers.index.tip.x + fingers.middle.tip.x) * 0.5,
    y: (fingers.index.tip.y + fingers.middle.tip.y) * 0.5,
    z: (fingers.index.tip.z + fingers.middle.tip.z) * 0.5,
  };

  const imVec3 = vec3Sub(imTip, imBase);
  const imDir3 = vec3Norm(imVec3);
  const imLen2 = Math.hypot(imVec3.x, imVec3.y) || 1;
  const imDir2 = { x: imVec3.x / imLen2, y: imVec3.y / imLen2 };
  const imAngle2 = Math.atan2(imDir2.y, imDir2.x);

  // Upward alignment: +1 = straight up (-Y), 0 = horizontal, -1 = down
  const imUpDot = -imDir2.y;

  // How tightly index & middle are pressed together (separates Naruto seals from peace sign / open hand!)
  const imTipGap = dist3D(fingers.index.tip, fingers.middle.tip) / palmScale;
  const imDipGap = dist3D(fingers.index.dip, fingers.middle.dip) / palmScale;
  const imTipGap2D = dist2D(fingers.index.tip, fingers.middle.tip) / palmScale;
  const imParallel = clamp(
    vec3Dot(fingers.index.dir3, fingers.middle.dir3),
    -1,
    1,
  );

  const tightnessFromGap =
    1 - smoothstep(0.26, 0.6, Math.min(imTipGap, imDipGap * 1.15));
  const tightnessFromGap2D = 1 - smoothstep(0.24, 0.58, imTipGap2D);
  const tightnessFromDot = smoothstep(0.76, 0.96, imParallel);
  const imTight = clamp(
    tightnessFromGap * 0.42 +
      tightnessFromGap2D * 0.24 +
      tightnessFromDot * 0.34,
    0,
    1,
  );

  // Thumb fold metric (close to palm / index-middle-ring knuckles vs sticking out like finger gun)
  const thumbTip = fingers.thumb.tip;
  const minFoldDist =
    Math.min(
      dist3D(thumbTip, fingers.ring.pip),
      dist3D(thumbTip, fingers.ring.mcp),
      dist3D(thumbTip, fingers.middle.pip),
      dist3D(thumbTip, fingers.pinky.mcp),
      dist3D(thumbTip, fingers.index.mcp),
    ) / palmScale;
  const thumbTipToIdxTip = dist3D(thumbTip, fingers.index.tip) / palmScale;
  const thumbTuck = clamp(
    (1 - smoothstep(0.42, 0.95, minFoldDist)) * 0.72 +
      smoothstep(0.32, 0.72, thumbTipToIdxTip) * 0.28,
    0,
    1,
  );

  // Composite finger extension / curl summaries
  const imExt = (fingers.index.ext + fingers.middle.ext) * 0.5;
  const imExtMin = Math.min(fingers.index.ext, fingers.middle.ext);
  const rpCurl = (fingers.ring.curl + fingers.pinky.curl) * 0.5;
  const rpCurlMin = Math.min(fingers.ring.curl, fingers.pinky.curl);

  return {
    P,
    handedness: handednessLabel || "",
    wrist,
    palmCenter,
    palmScale,
    palmNormal,
    isEdgeView,
    fingers,
    imBase,
    imMid,
    imTip,
    imDir3,
    imDir2,
    imAngle2,
    imUpDot,
    imTipGap,
    imTipGap2D,
    imParallel,
    imTight,
    imExt,
    imExtMin,
    rpCurl,
    rpCurlMin,
    thumbTuck,
  };
}

function deduplicateHands(features) {
  if (features.length < 2) return features;
  // Guard against rare MediaPipe double-lock on the exact same hand under harsh glare
  const out = [features[0]];
  for (let i = 1; i < features.length; i++) {
    const cand = features[i];
    const isDup = out.some((kept) => {
      const wristDist = dist2D(cand.wrist, kept.wrist);
      const tipDist = dist2D(cand.imTip, kept.imTip);
      const tolerance = Math.max(2, Math.min(kept.palmScale, cand.palmScale) * 0.16);
      return wristDist < tolerance && tipDist < tolerance;
    });
    if (!isDup) out.push(cand);
  }
  return out;
}

// ============================================================================
// 4. Exact 2D Segment-to-Segment Intersection & Distance (for Cross + Seal)
// ============================================================================
function pointToSegDist2D(p, a, b) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-6)
    return { dist: Math.hypot(p.x - a.x, p.y - a.y), t: 0, q: a };
  const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq, 0, 1);
  const q = { x: a.x + vx * t, y: a.y + vy * t };
  return { dist: Math.hypot(p.x - q.x, p.y - q.y), t, q };
}

function segmentClosestApproach2D(a0, a1, b0, b1) {
  // Check exact intersection first
  const dax = a1.x - a0.x;
  const day = a1.y - a0.y;
  const dbx = b1.x - b0.x;
  const dby = b1.y - b0.y;
  const denom = dax * dby - day * dbx;

  if (Math.abs(denom) > 1e-5) {
    const rx = b0.x - a0.x;
    const ry = b0.y - a0.y;
    const t = (rx * dby - ry * dbx) / denom;
    const u = (rx * day - ry * dax) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      return {
        intersects: true,
        dist: 0,
        t,
        u,
        pt: { x: a0.x + dax * t, y: a0.y + day * t },
      };
    }
  }

  // Otherwise take closest endpoint-to-segment distance
  const c1 = pointToSegDist2D(a0, b0, b1);
  const c2 = pointToSegDist2D(a1, b0, b1);
  const c3 = pointToSegDist2D(b0, a0, a1);
  const c4 = pointToSegDist2D(b1, a0, a1);

  const best = [
    {
      dist: c1.dist,
      t: 0,
      u: c1.t,
      pt: { x: (a0.x + c1.q.x) * 0.5, y: (a0.y + c1.q.y) * 0.5 },
    },
    {
      dist: c2.dist,
      t: 1,
      u: c2.t,
      pt: { x: (a1.x + c2.q.x) * 0.5, y: (a1.y + c2.q.y) * 0.5 },
    },
    {
      dist: c3.dist,
      t: c3.t,
      u: 0,
      pt: { x: (b0.x + c3.q.x) * 0.5, y: (b0.y + c3.q.y) * 0.5 },
    },
    {
      dist: c4.dist,
      t: c4.t,
      u: 1,
      pt: { x: (b1.x + c4.q.x) * 0.5, y: (b1.y + c4.q.y) * 0.5 },
    },
  ].sort((x, y) => x.dist - y.dist)[0];

  return {
    intersects: false,
    dist: best.dist,
    t: best.t,
    u: best.u,
    pt: best.pt,
  };
}

// ============================================================================
// 5. Dedicated Scorers for All 3 Itachi / Naruto Hand Signs
// ============================================================================
function scoreTigerSeal(hands) {
  if (hands.length < 2) {
    return {
      id: "tiger",
      score: 0,
      raw: 0,
      cx: W * 0.5,
      cy: H * 0.5,
      radius: 80,
      angle: 0,
      parts: null,
    };
  }

  let best = null;
  for (let i = 0; i < hands.length; i++) {
    for (let j = i + 1; j < hands.length; j++) {
      const a = hands[i];
      const b = hands[j];
      const avgScale = (a.palmScale + b.palmScale) * 0.5;

      // 1. Index & middle extended on both hands
      const extMean = (a.imExt + b.imExt) * 0.5;
      const extFloor = Math.min(a.imExtMin, b.imExtMin);
      const imExtScore = clamp(
        smoothstep(0.45, 0.8, extMean) * 0.65 +
          smoothstep(0.32, 0.72, extFloor) * 0.35,
        0,
        1,
      );

      // 2. Ring & pinky curled/interlocked (softer in edge-on view since knuckles occlude)
      const edgeBonus = a.isEdgeView || b.isEdgeView ? 0.14 : 0;
      const rpMean = (a.rpCurl + b.rpCurl) * 0.5 + edgeBonus;
      const rpCurlScore = smoothstep(0.3, 0.76, rpMean);

      // 3. Both hands aimed predominantly upward (allows comfortable tilted wrists)
      const upA = smoothstep(0.35, 0.86, a.imUpDot);
      const upB = smoothstep(0.35, 0.86, b.imUpDot);
      const uprightScore = Math.min(upA, upB) * 0.55 + (upA + upB) * 0.5 * 0.45;

      // 4. Parallel hand axes (dot2D ~ +1; rejects Cross +!)
      const axisDot = clamp(
        a.imDir2.x * b.imDir2.x + a.imDir2.y * b.imDir2.y,
        -1,
        1,
      );
      const parallelScore = smoothstep(0.42, 0.92, axisDot);

      // 5. Index/middle blades pressed tightly together across both hands
      const tipPairDist =
        Math.min(
          dist2D(a.imTip, b.imTip),
          dist2D(a.fingers.index.tip, b.fingers.index.tip),
          dist2D(a.fingers.middle.tip, b.fingers.middle.tip),
        ) / avgScale;
      const midPairDist = dist2D(a.imMid, b.imMid) / avgScale;
      const touchScore = clamp(
        (1 - smoothstep(0.26, 0.96, tipPairDist)) * 0.62 +
          (1 - smoothstep(0.28, 1.05, midPairDist)) * 0.38,
        0,
        1,
      );

      // 6. Palms/bases close enough to be clasped together
      const palmDist = dist2D(a.palmCenter, b.palmCenter) / avgScale;
      const palmCloseScore = 1 - smoothstep(0.68, 1.68, palmDist);

      // Anti-peace-sign tightness bonus
      const pairTight = (a.imTight + b.imTight) * 0.5;
      const tightMod = lerp(0.72, 1.04, pairTight);

      // Weighted score
      let raw =
        (imExtScore * 0.27 +
          rpCurlScore * 0.16 +
          uprightScore * 0.16 +
          parallelScore * 0.14 +
          touchScore * 0.18 +
          palmCloseScore * 0.09) *
        tightMod;

      // Hard disambiguation: if fingers aren't touching OR axes are perpendicular, penalize cleanly
      if (axisDot < 0.28) raw *= 0.45;
      if (tipPairDist > 1.35) raw *= 0.42;
      if (extMean < 0.45) raw *= 0.48;

      const score = clamp(raw, 0, 1);
      const cx = (a.imTip.x + b.imTip.x + a.imMid.x + b.imMid.x) * 0.25;
      const cy = (a.imTip.y + b.imTip.y + a.imMid.y + b.imMid.y) * 0.25;
      const radius = clamp(avgScale * 0.92, 58, 150);

      if (!best || score > best.score) {
        best = {
          id: "tiger",
          score,
          raw: score,
          cx,
          cy,
          radius,
          angle: 0,
          pairA: a,
          pairB: b,
          touchPt: {
            x: (a.imTip.x + b.imTip.x) * 0.5,
            y: (a.imTip.y + b.imTip.y) * 0.5,
          },
          parts: {
            EXT: imExtScore,
            CURL: rpCurlScore,
            UP: uprightScore,
            PAR: parallelScore,
            TOUCH: touchScore,
            PALM: palmCloseScore,
          },
        };
      }
    }
  }
  return best;
}

function scoreCrossSeal(hands) {
  if (hands.length < 2) {
    return {
      id: "cross",
      score: 0,
      raw: 0,
      cx: W * 0.5,
      cy: H * 0.5,
      radius: 80,
      angle: 0,
      parts: null,
    };
  }

  let best = null;
  for (let i = 0; i < hands.length; i++) {
    for (let j = i + 1; j < hands.length; j++) {
      const a = hands[i];
      const b = hands[j];
      const avgScale = (a.palmScale + b.palmScale) * 0.5;

      // 1. Both hands' index & middle extended cleanly
      const extMean = (a.imExt + b.imExt) * 0.5;
      const extFloor = Math.min(a.imExtMin, b.imExtMin);
      const imExtScore = clamp(
        smoothstep(0.46, 0.8, extMean) * 0.65 +
          smoothstep(0.32, 0.72, extFloor) * 0.35,
        0,
        1,
      );

      // 2. Index & middle tightly held together on each hand (peace/open-hand rejection)
      const tightScore = smoothstep(
        0.28,
        0.82,
        Math.min(a.imTight, b.imTight) * 0.45 +
          (a.imTight + b.imTight) * 0.5 * 0.55,
      );

      // 3. Ring & pinky curled into palm on both hands
      const rpCurlScore = smoothstep(0.34, 0.78, (a.rpCurl + b.rpCurl) * 0.5);

      // 4. Perpendicular angle between the two index-middle shafts (ideal = 90°, strong 55°–125°)
      const crossAbs = Math.abs(
        a.imDir2.x * b.imDir2.y - a.imDir2.y * b.imDir2.x,
      ); // |sin(theta)|
      const angleDeg = radToDeg(
        Math.acos(
          clamp(
            Math.abs(a.imDir2.x * b.imDir2.x + a.imDir2.y * b.imDir2.y),
            0,
            1,
          ),
        ),
      );
      const perpScore = smoothstep(0.46, 0.9, crossAbs); // ~27° starts climbing, ~64°–116° = full 1.0!

      // 5. Real 2D segment-to-segment intersection along index+middle blade (extend slight margin past tip)
      const segA0 = a.imBase;
      const segA1 = {
        x: a.imTip.x + a.imDir2.x * avgScale * 0.14,
        y: a.imTip.y + a.imDir2.y * avgScale * 0.14,
      };
      const segB0 = b.imBase;
      const segB1 = {
        x: b.imTip.x + b.imDir2.x * avgScale * 0.14,
        y: b.imTip.y + b.imDir2.y * avgScale * 0.14,
      };

      const approach = segmentClosestApproach2D(segA0, segA1, segB0, segB1);
      const normDist = approach.dist / avgScale;
      const distScore = approach.intersects
        ? 1.0
        : 1 - smoothstep(0.08, 0.72, normDist);

      // Prefer crossing in the mid-blade (t,u ∈ [0.18..0.92]) rather than extreme wrist/tip scrape
      const centerBonus =
        (1 - Math.abs(approach.t - 0.58) * 0.45) *
        (1 - Math.abs(approach.u - 0.58) * 0.45);
      const crossScore = clamp(
        distScore * lerp(0.75, 1.05, clamp(centerBonus, 0, 1)),
        0,
        1,
      );

      let raw =
        imExtScore * 0.25 +
        tightScore * 0.14 +
        rpCurlScore * 0.15 +
        perpScore * 0.23 +
        crossScore * 0.23;

      // Strong anti-Tiger / anti-far-apart guards
      if (crossAbs < 0.42) raw *= 0.42;
      if (normDist > 0.85) raw *= 0.35;
      if (extMean < 0.45) raw *= 0.45;

      const score = clamp(raw, 0, 1);
      const radius = clamp(avgScale * 0.9, 56, 146);

      if (!best || score > best.score) {
        best = {
          id: "cross",
          score,
          raw: score,
          cx: approach.pt.x,
          cy: approach.pt.y,
          radius,
          angle: Math.atan2(a.imDir2.y, a.imDir2.x),
          pairA: a,
          pairB: b,
          approach,
          angleDeg,
          parts: {
            EXT: imExtScore,
            TIGHT: tightScore,
            CURL: rpCurlScore,
            PERP: perpScore,
            CROSS: crossScore,
          },
        };
      }
    }
  }
  return best;
}

function scoreOneHandSeal(hands, tigerScore, crossScore) {
  if (hands.length === 0) {
    return {
      id: "onehand",
      score: 0,
      raw: 0,
      cx: W * 0.5,
      cy: H * 0.5,
      radius: 74,
      angle: 0,
      parts: null,
    };
  }

  let best = null;
  for (let i = 0; i < hands.length; i++) {
    const h = hands[i];

    // 1. Index & middle strongly extended
    const imExtScore = clamp(
      smoothstep(0.5, 0.84, h.imExt) * 0.65 +
        smoothstep(0.42, 0.78, h.imExtMin) * 0.35,
      0,
      1,
    );

    // 2. Index & middle tightly pressed together (critical anti-peace-sign filter!)
    const tightScore = smoothstep(0.32, 0.84, h.imTight);

    // 3. Ring & pinky tightly curled into palm (rejects waving / open hand / 4 fingers)
    const rpCurlScore = clamp(
      smoothstep(0.44, 0.82, h.rpCurl) * 0.68 +
        smoothstep(0.32, 0.76, h.rpCurlMin) * 0.32,
      0,
      1,
    );

    // 4. Thumb folded inward across palm/knuckle (rejects L-shape / finger gun!)
    const thumbScore = smoothstep(0.28, 0.8, h.thumbTuck);

    // 5. Upright / slightly angled pose (comfortable wrist tilt up to ~55°)
    const uprightScore = smoothstep(0.28, 0.84, h.imUpDot);

    // 6. Reasonable distance from camera (ignores tiny distant hand noise)
    const sizeScore = lerp(0.72, 1, smoothstep(7, 22, h.palmScale));

    let raw =
      imExtScore * 0.25 +
      tightScore * 0.22 +
      rpCurlScore * 0.22 +
      thumbScore * 0.11 +
      uprightScore * 0.12 +
      sizeScore * 0.08;

    // Peace-sign (V) hard suppression: splayed index & middle tips kill the score instantly
    if (h.imTipGap > 0.56 || h.imTipGap2D > 0.54) {
      raw *= 0.32;
    }

    // Open palm / waving suppression
    if (h.rpCurl < 0.34) {
      raw *= 0.44;
    }

    // Two-hand disambiguation: if two hands are actively close forming Tiger or Cross, yield cleanly
    if (hands.length >= 2) {
      const other = hands[i === 0 ? 1 : 0];
      const palmGap =
        dist2D(h.palmCenter, other.palmCenter) /
        ((h.palmScale + other.palmScale) * 0.5);
      const pairCompeting = Math.max(tigerScore, crossScore);
      if (pairCompeting > 0.48 && palmGap < 1.95) {
        raw *= lerp(1.0, 0.32, smoothstep(0.48, 0.74, pairCompeting));
      } else if (palmGap < 1.25 && other.imExt > 0.58) {
        // Two extended hands pressed close are almost always a Tiger/Cross transition
        raw *= 0.62;
      }
    }

    const score = clamp(raw, 0, 1);
    const cx = (h.imBase.x + h.imTip.x) * 0.5;
    const cy = (h.imBase.y + h.imTip.y) * 0.5;
    const radius = clamp(h.palmScale * 0.92, 52, 134);

    if (!best || score > best.score) {
      best = {
        id: "onehand",
        score,
        raw: score,
        cx,
        cy,
        radius,
        angle: h.imAngle2 + Math.PI * 0.5,
        handIdx: i,
        hand: h,
        parts: {
          EXT: imExtScore,
          TIGHT: tightScore,
          CURL: rpCurlScore,
          THUMB: thumbScore,
          UP: uprightScore,
          SIZE: sizeScore,
        },
      };
    }
  }
  return best;
}

// ============================================================================
// 6. Routing & Mode Eligibility (Respects Studio Toggles & Split Mode)
// ============================================================================
function isSealEnabledInSettings(sealId) {
  if (sealId === "tiger") return settings.enableTiger;
  if (sealId === "cross") return settings.enableCross;
  if (sealId === "onehand") return settings.enableOneHand;
  return false;
}

function getActionForSeal(sealId) {
  const mode = settings.sealMode;
  if (!isSealEnabledInSettings(sealId)) return null;

  if (mode === "tiger" && sealId !== "tiger") return null;
  if (mode === "cross" && sealId !== "cross") return null;
  if (mode === "onehand" && sealId !== "onehand") return null;

  if (mode === "split") {
    if (sealId === "tiger" || sealId === "cross") return "vanish";
    if (sealId === "onehand") return "appear";
    return null;
  }

  return "toggle";
}

function isActionValidNow(action) {
  if (!action) return false;
  if (action === "vanish") return runtime.appState === State.VISIBLE;
  if (action === "appear") return runtime.appState === State.INVISIBLE;
  return (
    runtime.appState === State.VISIBLE || runtime.appState === State.INVISIBLE
  );
}

// ============================================================================
// 7. Main Per-Frame Evaluation Loop (Called by main.js)
// ============================================================================
export function updateHandSeals(dtSec, nowMs = performance.now()) {
  const dt = clamp(dtSec, 0.001, 0.08);
  if (flashRingTimer > 0) flashRingTimer = Math.max(0, flashRingTimer - dt);

  // If Auto Seal was toggled off, gently decay HUD & bail without firing
  if (!settings.sealAuto) {
    if (wasTriggerEnabled) {
      activeCandidateId = null;
      runtime.sealHoldMs = 0;
      runtime.sealGraceMs = 0;
      runtime.sealProgress = 0;
      runtime.detectedSeal = null;
      setSealBadge("SEAL OFF", "idle");
      updateSealMetersUI(runtime.sealScores, settings.sealThreshold, 0, "");
      wasTriggerEnabled = false;
    }
    // Still extract features so Hand HUD debug overlay stays live when turned on!
    if (settings.debugHud) {
      evaluateRawScoresOnly();
    }
    return null;
  }
  wasTriggerEnabled = true;

  const { tigerRes, crossRes, oneRes } = evaluateRawScoresOnly();
  const detailMap = { tiger: tigerRes, cross: crossRes, onehand: oneRes };

  // Asymmetric EMA smoothing (snappy rise when pose hits, calm fall on webcam jitter)
  for (const id of SEAL_IDS) {
    const raw = detailMap[id].score;
    const prev = runtime.sealScores[id] || 0;
    const lambda = raw > prev ? 14.5 : 9.0;
    const next = lerp(prev, raw, 1 - Math.exp(-lambda * dt));
    runtime.sealRawScores[id] = raw;
    runtime.sealScores[id] = next < 0.004 ? 0 : next;
    runtime.sealDetails[id] = detailMap[id];
  }

  // Pick strongest seal overall (for telemetry badge) & strongest ELIGIBLE seal (for firing)
  let topId = null;
  let topScore = 0;
  let eligibleId = null;
  let eligibleScore = 0;

  for (const id of SEAL_IDS) {
    const s = runtime.sealScores[id];
    if (s > topScore) {
      topScore = s;
      topId = id;
    }
    const action = getActionForSeal(id);
    if (action && s > eligibleScore) {
      eligibleScore = s;
      eligibleId = id;
    }
  }

  runtime.bestSealId = topId;
  runtime.bestSealConfidence = topScore;

  // Release-lock check: prevents continuous loop if user keeps holding the seal after trigger
  if (rearmLockedSealId) {
    const lockedScore = runtime.sealScores[rearmLockedSealId] || 0;
    const releaseFloor = Math.max(0.2, settings.sealThreshold - REARM_DROP);
    if (lockedScore < releaseFloor) {
      rearmReleaseAccum += dt;
      if (rearmReleaseAccum >= REARM_HOLD_SEC) {
        rearmLockedSealId = null;
        rearmReleaseAccum = 0;
      }
    } else {
      rearmReleaseAccum = 0;
    }
  }

  const threshold = settings.sealThreshold;
  const keepThreshold = Math.max(0.35, threshold - HYSTERESIS_DROP);
  const inCooldown = nowMs < runtime.cooldownUntil;

  // Determine whether the active candidate continues or starts charging
  let triggeredPayload = null;

  if (
    eligibleId &&
    eligibleScore >=
      (activeCandidateId === eligibleId ? keepThreshold : threshold)
  ) {
    const chosenAction = getActionForSeal(eligibleId);
    const detail = detailMap[eligibleId];
    const meta = SEAL_META[eligibleId];

    // Update live anchor even during cooldown so seal ring tracks smoothly
    lastValidAnchor = {
      cx: lerp(lastValidAnchor.cx, detail.cx, 0.45),
      cy: lerp(lastValidAnchor.cy, detail.cy, 0.45),
      radius: lerp(lastValidAnchor.radius, detail.radius, 0.35),
      angle: detail.angle || 0,
    };

    runtime.detectedSeal = {
      id: eligibleId,
      label: meta.label,
      confidence: eligibleScore,
      cx: lastValidAnchor.cx,
      cy: lastValidAnchor.cy,
      radius: lastValidAnchor.radius,
      angle: lastValidAnchor.angle,
      targetAction: chosenAction,
    };

    if (
      inCooldown ||
      rearmLockedSealId === eligibleId ||
      !isActionValidNow(chosenAction)
    ) {
      runtime.sealHoldMs = 0;
      runtime.sealGraceMs = 0;
      runtime.sealProgress = 0;
    } else {
      if (activeCandidateId !== eligibleId) {
        activeCandidateId = eligibleId;
        runtime.sealHoldMs = 0;
      }
      runtime.sealGraceMs = 0;
      runtime.sealHoldMs += dt * 1000;
      runtime.sealProgress = clamp(
        runtime.sealHoldMs / (settings.sealHoldSec * 1000),
        0,
        1,
      );

      if (runtime.sealHoldMs >= settings.sealHoldSec * 1000) {
        // SEAL LOCKED — Fire!
        runtime.lastSealTriggerId = eligibleId;
        rearmLockedSealId = eligibleId;
        rearmReleaseAccum = 0;
        runtime.sealHoldMs = 0;
        runtime.sealGraceMs = 0;
        runtime.sealProgress = 0;
        activeCandidateId = null;

        flashRingTimer = 0.42;
        flashRingAnchor = {
          cx: lastValidAnchor.cx,
          cy: lastValidAnchor.cy,
          radius: lastValidAnchor.radius,
          label: meta.label,
        };

        triggeredPayload = {
          id: eligibleId,
          label: meta.label,
          action: chosenAction,
          confidence: eligibleScore,
          cx: lastValidAnchor.cx,
          cy: lastValidAnchor.cy,
        };
      }
    }
  } else if (activeCandidateId && runtime.sealHoldMs > 0) {
    // Grace window keeps progress alive across 2-4 flickering/occluded camera frames
    runtime.sealGraceMs += dt * 1000;
    if (runtime.sealGraceMs > GRACE_WINDOW_SEC * 1000) {
      activeCandidateId = null;
      runtime.sealHoldMs = 0;
      runtime.sealGraceMs = 0;
      runtime.sealProgress = 0;
      runtime.detectedSeal = null;
    }
  } else {
    activeCandidateId = null;
    runtime.sealHoldMs = 0;
    runtime.sealGraceMs = 0;
    runtime.sealProgress = 0;
    runtime.detectedSeal = null;
  }

  // Update topbar badge & studio panel confidence meters (throttled cleanly to ~30 Hz)
  if (triggeredPayload || nowMs - lastMetersPushMs >= 32) {
    lastMetersPushMs = nowMs;

    if (runtime.detectedSeal) {
      const pct = Math.round(runtime.detectedSeal.confidence * 100);
      const status =
        runtime.sealProgress > 0.1 || triggeredPayload ? "locked" : "matching";
      setSealBadge(`${runtime.detectedSeal.label} ${pct}%`, status);
    } else if (topId && topScore >= 0.32) {
      setSealBadge(
        `${SEAL_META[topId].label} ${Math.round(topScore * 100)}%`,
        "matching",
      );
    } else {
      setSealBadge("NO SEAL", "idle");
    }

    updateSealMetersUI(
      runtime.sealScores,
      threshold,
      runtime.sealProgress,
      runtime.detectedSeal ? runtime.detectedSeal.label : "",
    );
  }

  return triggeredPayload;
}

function evaluateRawScoresOnly() {
  const rawHands = performance.now() - runtime.latestHandsAt < 300
    ? runtime.latestHands || [] : [];
  const rawLabels = runtime.latestHandedness || [];

  const extracted = [];
  for (let i = 0; i < rawHands.length; i++) {
    const feat = extractHandFeatures(rawHands[i], rawLabels[i]);
    if (feat) extracted.push(feat);
  }
  const hands = deduplicateHands(extracted);
  lastHandFeatures = hands;

  const tigerRes = scoreTigerSeal(hands);
  const crossRes = scoreCrossSeal(hands);
  const oneRes = scoreOneHandSeal(hands, tigerRes.score, crossRes.score);

  // Save geometry for debugCanvas link overlays
  if (crossRes.score >= tigerRes.score && crossRes.pairA && crossRes.pairB) {
    lastPairDebug = { type: "cross", res: crossRes };
  } else if (tigerRes.pairA && tigerRes.pairB) {
    lastPairDebug = { type: "tiger", res: tigerRes };
  } else {
    lastPairDebug = null;
  }

  return { tigerRes, crossRes, oneRes };
}

// ============================================================================
// 8. Vector Calibration Overlay & Sharingan Hold Ring (debugCanvas)
// ============================================================================
export function renderSealOverlay(nowMs = performance.now()) {
  debugCtx.clearRect(0, 0, W, H);
  if (runtime.obsMode) return;

  // 1. Optional Full Hand Skeleton & Sub-Score HUD (Hotkey: D)
  if (settings.debugHud) {
    drawHandDebugHud(nowMs);
  }

  // 2. Optional Sharingan Seal Hold Progress Ring around detected seal anchor
  const showRing = settings.sealRing || settings.debugHud;
  if (
    showRing &&
    runtime.detectedSeal &&
    (runtime.sealProgress > 0.02 ||
      runtime.detectedSeal.confidence >= settings.sealThreshold * 0.85)
  ) {
    drawSealHoldRing(
      runtime.detectedSeal.cx,
      runtime.detectedSeal.cy,
      runtime.detectedSeal.radius,
      runtime.sealProgress,
      runtime.detectedSeal.label,
      runtime.detectedSeal.confidence,
      nowMs,
    );
  }

  // 3. Crisp burst ring flash on exact trigger frame
  if (flashRingTimer > 0) {
    const t = 1 - flashRingTimer / 0.42;
    const r = flashRingAnchor.radius * lerp(0.95, 1.85, t);
    const alpha = (1 - t) * 0.92;
    debugCtx.save();
    debugCtx.strokeStyle = `rgba(255, 46, 76, ${alpha.toFixed(3)})`;
    debugCtx.lineWidth = lerp(5, 1, t);
    debugCtx.shadowColor = "rgba(255, 30, 56, 0.8)";
    debugCtx.shadowBlur = 18;
    debugCtx.beginPath();
    debugCtx.arc(flashRingAnchor.cx, flashRingAnchor.cy, r, 0, TAU);
    debugCtx.stroke();
    debugCtx.restore();
  }
}

function drawHandDebugHud(nowMs) {
  const c = debugCtx;
  c.save();

  const matching = Boolean(runtime.detectedSeal);
  const strokeMain = matching ? "#ff334d" : "rgba(138, 198, 255, 0.82)";

  // Draw pair geometry bridge (Cross + intersection or Tiger contact seam)
  if (lastPairDebug && lastPairDebug.res.pairA && lastPairDebug.res.pairB) {
    const { type, res } = lastPairDebug;
    const a = res.pairA;
    const b = res.pairB;

    c.save();
    c.setLineDash([6, 5]);
    c.lineWidth = 2.2;
    c.strokeStyle =
      type === "cross"
        ? "rgba(255, 196, 61, 0.85)"
        : "rgba(255, 76, 108, 0.85)";

    // Draw index-middle composite blade axes used in scoring
    c.beginPath();
    c.moveTo(a.imBase.x, a.imBase.y);
    c.lineTo(a.imTip.x, a.imTip.y);
    c.moveTo(b.imBase.x, b.imBase.y);
    c.lineTo(b.imTip.x, b.imTip.y);
    c.stroke();
    c.setLineDash([]);

    if (type === "cross" && res.approach) {
      c.fillStyle = res.approach.intersects ? "#22c55e" : "#f59e0b";
      c.beginPath();
      c.arc(res.approach.pt.x, res.approach.pt.y, 7, 0, TAU);
      c.fill();
      c.strokeStyle = "#07080c";
      c.lineWidth = 2;
      c.stroke();

      c.font = "600 11px ui-monospace, Consolas, monospace";
      c.fillStyle = "#fff";
      c.fillText(
        `${Math.round(res.angleDeg || 0)}°`,
        res.approach.pt.x + 11,
        res.approach.pt.y - 6,
      );
    } else if (type === "tiger" && res.touchPt) {
      c.fillStyle = "#ff3b52";
      c.beginPath();
      c.arc(res.touchPt.x, res.touchPt.y, 6, 0, TAU);
      c.fill();
    }
    c.restore();
  }

  // Draw each detected hand skeleton & extension readout
  for (let i = 0; i < lastHandFeatures.length; i++) {
    const h = lastHandFeatures[i];
    const P = h.P;

    // Bone connections
    c.strokeStyle = strokeMain;
    c.lineWidth = 2.1;
    c.lineCap = "round";
    c.beginPath();
    for (const [i0, i1] of HAND_CONNECTIONS) {
      c.moveTo(P[i0].x, P[i0].y);
      c.lineTo(P[i1].x, P[i1].y);
    }
    c.stroke();

    // Landmarks colored by finger extension (green = extended, crimson = curled)
    for (let j = 0; j < 21; j++) {
      let fill = "#e5e7eb";
      if (j >= 5 && j <= 8)
        fill = h.fingers.index.ext > 0.6 ? "#22c55e" : "#f43f5e";
      else if (j >= 9 && j <= 12)
        fill = h.fingers.middle.ext > 0.6 ? "#22c55e" : "#f43f5e";
      else if (j >= 13 && j <= 16)
        fill = h.fingers.ring.ext > 0.6 ? "#f59e0b" : "#22c55e";
      else if (j >= 17 && j <= 20)
        fill = h.fingers.pinky.ext > 0.6 ? "#f59e0b" : "#22c55e";
      else if (j >= 1 && j <= 4)
        fill = h.thumbTuck > 0.55 ? "#38bdf8" : "#9ca3af";

      const r =
        j === 0 || j === 4 || j === 8 || j === 12 || j === 16 || j === 20
          ? 4.5
          : 3.0;
      c.fillStyle = fill;
      c.beginPath();
      c.arc(P[j].x, P[j].y, r, 0, TAU);
      c.fill();
      c.strokeStyle = "rgba(0,0,0,0.75)";
      c.lineWidth = 1;
      c.stroke();
    }

    // Mini pill badge below wrist showing finger states & view
    const wx = clamp(h.wrist.x - 68, 12, W - 156);
    const wy = clamp(h.wrist.y + 18, 22, H - 56);
    c.fillStyle = "rgba(8, 10, 16, 0.80)";
    c.strokeStyle = "rgba(255, 255, 255, 0.16)";
    c.lineWidth = 1;
    roundRectPath(c, wx, wy, 144, 40, 8);
    c.fill();
    c.stroke();

    c.font = "600 10px ui-monospace, Consolas, monospace";
    c.fillStyle = "#e5e7eb";
    const tag = `${h.handedness || "H" + (i + 1)} ${h.isEdgeView ? "EDGE" : "FLAT"} • GAP ${h.imTipGap.toFixed(2)}`;
    c.fillText(tag, wx + 8, wy + 15);

    const bars = [
      ["I", h.fingers.index.ext, "#22c55e"],
      ["M", h.fingers.middle.ext, "#22c55e"],
      ["R", h.fingers.ring.curl, "#38bdf8"],
      ["P", h.fingers.pinky.curl, "#38bdf8"],
      ["T", h.thumbTuck, "#f59e0b"],
    ];
    for (let b = 0; b < bars.length; b++) {
      const [lbl, val, col] = bars[b];
      const bx = wx + 8 + b * 26;
      const by = wy + 25;
      c.fillStyle = "#9ca3af";
      c.fillText(lbl, bx, by + 6);
      c.fillStyle = "rgba(255,255,255,0.12)";
      c.fillRect(bx + 9, by, 12, 6);
      c.fillStyle = col;
      c.fillRect(bx + 9, by, 12 * clamp(val, 0, 1), 6);
    }
  }

  // Top-left live sub-score breakdown card for best candidate seal
  const topId = runtime.bestSealId || "onehand";
  const topDetail = runtime.sealDetails[topId];
  const score = Math.round((runtime.sealScores[topId] || 0) * 100);
  const thr = Math.round(settings.sealThreshold * 100);

  c.fillStyle = "rgba(8, 10, 16, 0.82)";
  c.strokeStyle =
    score >= thr ? "rgba(255, 46, 76, 0.72)" : "rgba(255, 255, 255, 0.14)";
  c.lineWidth = 1.2;
  roundRectPath(c, 16, 16, 224, topDetail && topDetail.parts ? 128 : 54, 10);
  c.fill();
  c.stroke();

  c.font = "700 11px ui-monospace, Consolas, monospace";
  c.fillStyle = score >= thr ? "#ff4d66" : "#f3f4f6";
  const pulse = lastHandFeatures.length
    ? `${lastHandFeatures.length} HAND${lastHandFeatures.length > 1 ? "S" : ""}`
    : "NO HANDS";
  c.fillText(
    `${SEAL_META[topId].label} ${score}% / ${thr}%  [${pulse}]`,
    26,
    36,
  );

  if (topDetail && topDetail.parts) {
    const entries = Object.entries(topDetail.parts);
    c.font = "600 10px ui-monospace, Consolas, monospace";
    for (let k = 0; k < entries.length; k++) {
      const [key, val] = entries[k];
      const pct = clamp(val, 0, 1);
      const y = 54 + k * 14;
      c.fillStyle = "#9ca3af";
      c.fillText(key.padEnd(5, " "), 26, y);
      c.fillStyle = "rgba(255,255,255,0.12)";
      c.fillRect(68, y - 8, 126, 7);
      c.fillStyle =
        pct >= 0.72 ? "#ff334d" : pct >= 0.48 ? "#f59e0b" : "#64748b";
      c.fillRect(68, y - 8, 126 * pct, 7);
      c.fillStyle = "#e5e7eb";
      c.fillText(`${Math.round(pct * 100)}%`, 200, y);
    }
  } else {
    c.font = "500 10px ui-monospace, Consolas, monospace";
    c.fillStyle = "#9ca3af";
    const sec = ((nowMs / 1000) % 10).toFixed(1);
    c.fillText(`Show Tiger, Cross (+), or 1-Hand • ${sec}s`, 26, 54);
  }

  c.restore();
}

function drawSealHoldRing(cx, cy, radius, progress, label, confidence, nowMs) {
  const c = debugCtx;
  const p = clamp(progress, 0, 1);
  const spin = nowMs * 0.0022;

  c.save();
  c.translate(cx, cy);

  // Outer dashed Sharingan-style rotating reticle
  c.save();
  c.rotate(spin);
  c.strokeStyle =
    p > 0.05 ? "rgba(255, 42, 68, 0.45)" : "rgba(255, 255, 255, 0.25)";
  c.lineWidth = 1.6;
  c.setLineDash([8, 10]);
  c.beginPath();
  c.arc(0, 0, radius + 9, 0, TAU);
  c.stroke();
  c.restore();

  // Track ring
  c.strokeStyle = "rgba(12, 14, 20, 0.65)";
  c.lineWidth = 6.5;
  c.beginPath();
  c.arc(0, 0, radius, 0, TAU);
  c.stroke();

  // Active crimson charge arc
  if (p > 0.01) {
    c.strokeStyle = p > 0.85 ? "#ff5970" : "#e11d38";
    c.lineWidth = 5.5;
    c.lineCap = "round";
    c.shadowColor = "rgba(255, 28, 56, 0.85)";
    c.shadowBlur = 14;
    c.beginPath();
    c.arc(0, 0, radius, -Math.PI * 0.5, -Math.PI * 0.5 + p * TAU);
    c.stroke();
    c.shadowBlur = 0;
  }

  // Three tiny orbiting tomoe ticks on the reticle
  for (let i = 0; i < 3; i++) {
    const a = -spin * 1.4 + (i * TAU) / 3;
    const tx = Math.cos(a) * (radius + 9);
    const ty = Math.sin(a) * (radius + 9);
    c.fillStyle = p > 0.05 ? "#ff2a44" : "rgba(255, 255, 255, 0.45)";
    c.beginPath();
    c.arc(tx, ty, 3.2, 0, TAU);
    c.fill();
  }

  // Label badge beneath ring
  const text = `${label} ${Math.round(confidence * 100)}%`;
  c.font = "700 11px ui-monospace, Consolas, monospace";
  const tw = c.measureText(text).width;
  c.fillStyle = "rgba(9, 10, 15, 0.86)";
  roundRectPath(c, -tw * 0.5 - 9, radius + 16, tw + 18, 22, 11);
  c.fill();
  c.strokeStyle =
    p > 0.05 ? "rgba(255, 42, 68, 0.7)" : "rgba(255, 255, 255, 0.2)";
  c.lineWidth = 1;
  c.stroke();

  c.fillStyle = "#fff";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text, 0, radius + 27);

  c.restore();
}

function roundRectPath(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
