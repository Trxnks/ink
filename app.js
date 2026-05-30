const SKIN_TILE_SIZE = 600;
const EXPORT_SCALE = 2;
const SKIN_LIGHT = normalize3([-0.45, -0.52, 0.73]);
const SKIN_VIEW = [0, 0, 1];
const SKIN_F0 = 0.028;

const skinTones = {
  light: [246, 204, 180],
  fair: [231, 178, 146],
  medium: [194, 128, 92],
  olive: [157, 111, 78],
  brown: [117, 73, 49],
  deep: [73, 43, 32],
};

const state = {
  layers: [],
  selectedId: null,
  nextLayerId: 1,
  view: { x: 0, y: 0, scale: 1.15 },
  skin: {
    tone: "medium",
    pores: 55,
    hair: 0,
    redness: 22,
    oiliness: 36,
    texture: 48,
    age: 24,
  },
  drag: null,
  skinCacheKey: "",
  skinCanvas: null,
  renderQueued: false,
};

const stage = document.querySelector("#stage");
const ctx = stage.getContext("2d", { alpha: false });
const fileInput = document.querySelector("#fileInput");
const dropZone = document.querySelector("#dropZone");

const controls = {
  tone: document.querySelector("#toneSelect"),
  pores: document.querySelector("#poresSlider"),
  hair: null,
  redness: document.querySelector("#rednessSlider"),
  oiliness: document.querySelector("#oilinessSlider"),
  texture: document.querySelector("#textureSlider"),
  age: document.querySelector("#ageSlider"),
  density: document.querySelector("#densitySlider"),
  opacity: document.querySelector("#opacitySlider"),
  bleed: document.querySelector("#bleedSlider"),
  reaction: document.querySelector("#reactionSlider"),
  swelling: document.querySelector("#swellingSlider"),
  poreReveal: document.querySelector("#poreRevealSlider"),
  distortion: document.querySelector("#distortionSlider"),
  fade: document.querySelector("#fadeSlider"),
};

const outputs = {
  pores: document.querySelector("#poresValue"),
  hair: null,
  redness: document.querySelector("#rednessValue"),
  oiliness: document.querySelector("#oilinessValue"),
  texture: document.querySelector("#textureValue"),
  age: document.querySelector("#ageValue"),
  density: document.querySelector("#densityValue"),
  opacity: document.querySelector("#opacityValue"),
  bleed: document.querySelector("#bleedValue"),
  reaction: document.querySelector("#reactionValue"),
  swelling: document.querySelector("#swellingValue"),
  poreReveal: document.querySelector("#poreRevealValue"),
  distortion: document.querySelector("#distortionValue"),
  fade: document.querySelector("#fadeValue"),
};

// Tattoo effect sliders are 1-7 discrete levels. Effects store a normalized
// 0..1 strength on the layer; these convert between the two representations.
function levelToNorm(level) {
  return (clamp(level, 1, 7) - 1) / 6;
}
function normToLevel(norm) {
  return clamp(Math.round(norm * 6) + 1, 1, 7);
}
// Density and opacity never drop to zero — level 1 is still a readable tattoo.
function densityFromLevel(level) {
  return 0.55 + levelToNorm(level) * 0.45;
}
function levelFromDensity(value) {
  return clamp(Math.round(((value - 0.55) / 0.45) * 6) + 1, 1, 7);
}
function opacityFromLevel(level) {
  return 0.58 + levelToNorm(level) * 0.42;
}
function levelFromOpacity(value) {
  return clamp(Math.round(((value - 0.58) / 0.42) * 6) + 1, 1, 7);
}

const actionButtons = {
  duplicate: document.querySelector("#duplicateBtn"),
  delete: document.querySelector("#deleteBtn"),
  flipX: document.querySelector("#flipXBtn"),
  flipY: document.querySelector("#flipYBtn"),
  demo: document.querySelector("#demoBtn"),
  exportTransparent: document.querySelector("#exportTransparentBtn"),
  exportFull: document.querySelector("#exportFullBtn"),
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalize3(vector) {
  const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function hash2d(x, y, seed = 1) {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

function noise2d(x, y, seed = 1) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const xf = x - x0;
  const yf = y - y0;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2d(x0, y0, seed);
  const b = hash2d(x0 + 1, y0, seed);
  const c = hash2d(x0, y0 + 1, seed);
  const d = hash2d(x0 + 1, y0 + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fractionalBrownian(x, y, octaves, seed = 1) {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let max = 0;

  for (let i = 0; i < octaves; i += 1) {
    value += noise2d(x * frequency, y * frequency, seed + i * 13) * amplitude;
    max += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }

  return value / max;
}

function resizeCanvas() {
  const rect = stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  stage.width = Math.max(1, Math.floor(rect.width * dpr));
  stage.height = Math.max(1, Math.floor(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  requestRender();
}

function screenSize() {
  const dpr = window.devicePixelRatio || 1;
  return { width: stage.width / dpr, height: stage.height / dpr };
}

function screenToWorld(point) {
  const size = screenSize();
  return {
    x: (point.x - size.width / 2 - state.view.x) / state.view.scale,
    y: (point.y - size.height / 2 - state.view.y) / state.view.scale,
  };
}

function worldToScreen(point) {
  const size = screenSize();
  return {
    x: point.x * state.view.scale + size.width / 2 + state.view.x,
    y: point.y * state.view.scale + size.height / 2 + state.view.y,
  };
}

function fitView() {
  state.view.scale = 1;
  state.view.x = 0;
  state.view.y = 0;
  requestRender();
}

function selectedLayer() {
  return state.layers.find((layer) => layer.id === state.selectedId) || null;
}

function cacheKey() {
  return JSON.stringify(state.skin);
}

function poreAt(px, py, pores) {
  const cellX = Math.floor(px * 0.32);
  const cellY = Math.floor(py * 0.32);
  const poreCells = hash2d(cellX, cellY, 7);
  const poreCenterX = (cellX + poreCells * 0.55) / 0.32;
  const poreCenterY = (cellY + hash2d(cellX, cellY, 9) * 0.55) / 0.32;
  const poreDistance = Math.hypot(px - poreCenterX, py - poreCenterY);
  return Math.max(0, 1 - poreDistance / (1.2 + pores * 3.4)) * pores;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Cellular (Worley) noise. Returns distance to the nearest jittered feature
// point (f1) and the second nearest (f2). f2 - f1 is small along cell
// boundaries, which is how we draw the fine furrow network of real skin.
function worley2d(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const cx = xi + dx;
      const cy = yi + dy;
      const fx = cx + hash2d(cx, cy, seed);
      const fy = cy + hash2d(cx, cy, seed + 57);
      const d = Math.hypot(x - fx, y - fy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return { f1, f2 };
}

// Beckmann microfacet distribution, used for both the broad skin sheen and the
// tight oily glints on the raised cell tops.
function beckmannDistribution(ndoth, m) {
  const tan = Math.sqrt(Math.max(0, 1 - ndoth * ndoth)) / ndoth;
  return Math.exp(-(tan * tan) / (m * m)) / (m * m * Math.pow(ndoth, 4));
}

// --- Periodic noise ---------------------------------------------------------
// The skin is generated once into a tile and drawn with createPattern("repeat").
// For that to be seamless, every noise source must wrap at the tile period.
// These variants hash wrapped lattice coordinates so feature values match on
// opposite edges of the tile.

function wrapMod(value, period) {
  return ((value % period) + period) % period;
}

function pnoise(x, y, period, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const xf = x - x0;
  const yf = y - y0;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const wx0 = wrapMod(x0, period);
  const wy0 = wrapMod(y0, period);
  const wx1 = wrapMod(x0 + 1, period);
  const wy1 = wrapMod(y0 + 1, period);
  const a = hash2d(wx0, wy0, seed);
  const b = hash2d(wx1, wy0, seed);
  const c = hash2d(wx0, wy1, seed);
  const d = hash2d(wx1, wy1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

// x, y are expressed in units of `period` (i.e. uv * period). Period doubles
// with each octave so the result stays tileable.
function pfbm(x, y, octaves, period, seed) {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let max = 0;
  for (let i = 0; i < octaves; i += 1) {
    value += pnoise(x * frequency, y * frequency, period * frequency, seed + i * 13) * amplitude;
    max += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return value / max;
}

// Tileable cellular noise. `n` is the integer cell count across the tile; gx/gy
// are in cell units (uv * n). Jitter is hashed from wrapped cell ids so cells on
// the tile edge align with their wrapped neighbours.
function worleyTiled(gx, gy, n, seed) {
  const xi = Math.floor(gx);
  const yi = Math.floor(gy);
  let f1 = 9;
  let f2 = 9;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const cx = xi + dx;
      const cy = yi + dy;
      const wx = wrapMod(cx, n);
      const wy = wrapMod(cy, n);
      const fx = cx + hash2d(wx, wy, seed);
      const fy = cy + hash2d(wx, wy, seed + 57);
      const d = Math.hypot(gx - fx, gy - fy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return { f1, f2 };
}

function applySubsurfaceScattering(diffuseCanvas, scale = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = diffuseCanvas.width;
  canvas.height = diffuseCanvas.height;
  const scatterCtx = canvas.getContext("2d");
  const redness = state.skin.redness / 100;
  const smoothness = 1 - state.skin.texture / 100;
  const oiliness = state.skin.oiliness / 100;

  scatterCtx.drawImage(diffuseCanvas, 0, 0);

  const W = diffuseCanvas.width;
  const H = diffuseCanvas.height;
  // The tile is drawn with createPattern("repeat"), so a plain blur that samples
  // past the tile edge into empty space leaves a dark halo at every tile border —
  // that is the visible "grid of lines". We blur a 3x3 wrapped copy and crop the
  // centre so the blur wraps seamlessly across edges.
  const tiled = document.createElement("canvas");
  tiled.width = W * 3;
  tiled.height = H * 3;
  const tiledCtx = tiled.getContext("2d");
  for (let ty = 0; ty < 3; ty += 1) {
    for (let tx = 0; tx < 3; tx += 1) {
      tiledCtx.drawImage(diffuseCanvas, tx * W, ty * H);
    }
  }

  const layers = [
    { blur: 2, color: "rgba(255, 226, 202, 1)", alpha: 0.16 + smoothness * 0.08, blend: "soft-light" },
    { blur: 7, color: "rgba(255, 152, 106, 1)", alpha: 0.09 + redness * 0.09, blend: "screen" },
    { blur: 17, color: "rgba(214, 66, 45, 1)", alpha: 0.07 + redness * 0.12, blend: "screen" },
    { blur: 34, color: "rgba(148, 22, 32, 1)", alpha: 0.05 + redness * 0.1, blend: "screen" },
  ];

  for (const layer of layers) {
    const tint = document.createElement("canvas");
    tint.width = W;
    tint.height = H;
    const tintCtx = tint.getContext("2d");
    tintCtx.filter = `blur(${layer.blur * scale}px)`;
    // Draw the blurred 3x3 source offset so its centre tile lands at (0,0).
    tintCtx.drawImage(tiled, -W, -H);
    tintCtx.filter = "none";
    tintCtx.globalCompositeOperation = "source-atop";
    tintCtx.fillStyle = layer.color;
    tintCtx.fillRect(0, 0, tint.width, tint.height);

    scatterCtx.save();
    scatterCtx.globalAlpha = clamp(layer.alpha * (1 - oiliness * 0.18), 0, 0.32);
    scatterCtx.globalCompositeOperation = layer.blend;
    scatterCtx.drawImage(tint, 0, 0);
    scatterCtx.restore();
  }

  return canvas;
}

function visibleWorldBounds(padding = 0) {
  const size = screenSize();
  const topLeft = screenToWorld({ x: -padding, y: -padding });
  const bottomRight = screenToWorld({ x: size.width + padding, y: size.height + padding });
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: bottomRight.x - topLeft.x,
    height: bottomRight.y - topLeft.y,
  };
}

function generateSkinCanvas(width = SKIN_TILE_SIZE, height = SKIN_TILE_SIZE, scale = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const skinCtx = canvas.getContext("2d");
  const image = skinCtx.createImageData(canvas.width, canvas.height);
  const data = image.data;
  const specularCanvas = document.createElement("canvas");
  specularCanvas.width = canvas.width;
  specularCanvas.height = canvas.height;
  const specularCtx = specularCanvas.getContext("2d");
  const specularImage = specularCtx.createImageData(canvas.width, canvas.height);
  const specularData = specularImage.data;
  const tone = skinTones[state.skin.tone];
  const pores = state.skin.pores / 100;
  const redness = state.skin.redness / 100;
  const oiliness = state.skin.oiliness / 100;
  // A single "Texture" control drives the relief; smoothness is its inverse.
  const roughness = state.skin.texture / 100;
  const smoothness = 1 - roughness;
  const age = state.skin.age / 100;

  const W = canvas.width;
  const H = canvas.height;
  // Integer cell counts across the tile keep every noise source periodic so the
  // pattern repeats with no visible seams.
  const cellsA = 72;
  const cellsB = 150;
  const cellsPore = 264;
  // Height field for the skin micro-relief. The surface normal is derived from
  // this in pass 2, which is what makes the lighting read as skin rather than
  // flat noise. Cell tops are high, furrows and pores are low.
  const heightBuf = new Float32Array(W * H);
  const reliefAmp = clamp(0.45 + roughness * 0.6 + age * 0.45 - smoothness * 0.4, 0.12, 1.4);
  const poreReach = 0.12 + (1 - pores) * 0.16;

  // Pass 1 — albedo (skin color) + micro-relief height. All in tile uv space.
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const u = x / W;
      const v = y / H;

      // Two octaves of cellular furrows form the polygonal skin-cell network.
      // The finer octave dominates so the texture reads as skin, not leather.
      const wa = worleyTiled(u * cellsA, v * cellsA, cellsA, 11);
      const wb = worleyTiled(u * cellsB, v * cellsB, cellsB, 23);
      const furrowA = smoothstep(0, 0.075, wa.f2 - wa.f1);
      const furrowB = smoothstep(0, 0.1, wb.f2 - wb.f1);
      let relief = furrowA * 0.5 + furrowB * 0.5;
      // Pores: tight dark pits carved at the finest cellular feature points.
      const wp = worleyTiled(u * cellsPore, v * cellsPore, cellsPore, 37);
      const pore = (1 - smoothstep(0, poreReach, wp.f1)) * pores;
      relief -= pore * 1.05;
      // Coarse skin folds / aging creases.
      relief -= Math.max(0, 0.5 - Math.abs(pfbm(u * 9, v * 9, 3, 9, 33) - 0.5)) * age * 0.55;
      relief += (pfbm(u * 300, v * 300, 2, 300, 91) - 0.5) * 0.1;
      heightBuf[y * W + x] = relief * reliefAmp;

      // Albedo: base tone + low-freq mottling, freckles, capillary redness, and
      // a faint darkening inside pores so they read even on flat-lit areas.
      const mottle = pfbm(u * 6, v * 6, 4, 6, 4) - 0.5;
      const freckle = Math.max(0, pfbm(u * 126, v * 126, 3, 126, 140) - (0.64 - age * 0.14));
      const redPatch = Math.max(0, pfbm(u * 8, v * 8, 3, 8, 63) - 0.5) * redness;
      const dermalGlow = Math.max(0, pfbm(u * 4, v * 4, 3, 4, 67) - 0.35) * (0.16 + redness * 0.22);
      const poreShade = pore * 20;
      const i = (y * W + x) * 4;

      data[i] = tone[0] + mottle * 15 - freckle * 66 + redPatch * 70 + dermalGlow * 40 - poreShade;
      data[i + 1] = tone[1] + mottle * 12 - freckle * 52 + redPatch * 12 + dermalGlow * 12 - poreShade;
      data[i + 2] = tone[2] + mottle * 10 - freckle * 40 + redPatch * 5 + dermalGlow * 5 - poreShade * 0.9;
      data[i + 3] = 255;
    }
  }

  // Pass 2 — surface normals from the height field, diffuse shading + specular.
  const halfVector = normalize3([
    SKIN_LIGHT[0] + SKIN_VIEW[0],
    SKIN_LIGHT[1] + SKIN_VIEW[1],
    SKIN_LIGHT[2] + SKIN_VIEW[2],
  ]);
  const vdoth = clamp(dot3(SKIN_VIEW, halfVector), 0.001, 1);
  const fresnel = SKIN_F0 + (1 - SKIN_F0) * Math.pow(1 - vdoth, 5);
  const mBroad = clamp(0.46 + roughness * 0.28 - smoothness * 0.16, 0.22, 0.85);
  const mGlint = clamp(0.13 + roughness * 0.09 - oiliness * 0.05, 0.06, 0.3);
  const nstrength = 1.6 + reliefAmp * 1.3;

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const idx = y * W + x;
      // Wrap neighbour lookups so the lighting is seamless across the tile edge.
      const xl = wrapMod(x - 1, W);
      const xr = wrapMod(x + 1, W);
      const yt = wrapMod(y - 1, H);
      const yb = wrapMod(y + 1, H);
      const dhx = heightBuf[y * W + xr] - heightBuf[y * W + xl];
      const dhy = heightBuf[yb * W + x] - heightBuf[yt * W + x];
      const normal = normalize3([-dhx * nstrength, -dhy * nstrength, 1]);

      const ndotl = dot3(normal, SKIN_LIGHT);
      // Half-Lambert wrap keeps shaded furrows from going black — skin scatters.
      const halfLambert = clamp(ndotl * 0.5 + 0.5, 0, 1);
      const diffuse = 0.82 + Math.pow(halfLambert, 1.3) * 0.32;

      const i = idx * 4;
      data[i] = clamp(data[i] * diffuse, 0, 255);
      data[i + 1] = clamp(data[i + 1] * diffuse, 0, 255);
      data[i + 2] = clamp(data[i + 2] * diffuse, 0, 255);

      // Uniform across the tile — the stage-level radial shine in
      // drawSkinSurface provides the positional hotspot, so it can't repeat.
      const ndoth = clamp(dot3(normal, halfVector), 0.001, 1);
      const broad = beckmannDistribution(ndoth, mBroad) * (0.5 + oiliness * 0.8);
      const glint = beckmannDistribution(ndoth, mGlint) * oiliness * 1.5;
      const spec = clamp(clamp(ndotl, 0, 1) * fresnel * (broad + glint) * 0.6, 0, 1);

      specularData[i] = 255;
      specularData[i + 1] = 249;
      specularData[i + 2] = 240;
      specularData[i + 3] = clamp(spec * 255, 0, 225);
    }
  }

  skinCtx.putImageData(image, 0, 0);
  specularCtx.putImageData(specularImage, 0, 0);

  const scatteredSkin = applySubsurfaceScattering(canvas, scale);
  skinCtx.clearRect(0, 0, canvas.width, canvas.height);
  skinCtx.drawImage(scatteredSkin, 0, 0);
  skinCtx.save();
  skinCtx.globalCompositeOperation = "screen";
  skinCtx.drawImage(specularCanvas, 0, 0);
  skinCtx.restore();
  drawHair(skinCtx, canvas.width, canvas.height, scale, 0.18);
  return canvas;
}

function getSkinCanvas() {
  const key = cacheKey();
  if (!state.skinCanvas || state.skinCacheKey !== key) {
    state.skinCanvas = generateSkinCanvas();
    state.skinCacheKey = key;
  }
  return state.skinCanvas;
}

function drawHair(targetCtx, width, height, scale = 1, alphaMultiplier = 1) {
  const density = state.skin.hair / 100;
  if (density <= 0.01) {
    return;
  }

  const count = Math.floor((width * height * density) / (7000 * scale));
  targetCtx.save();
  targetCtx.globalAlpha = clamp(density * 0.55 * alphaMultiplier, 0, 0.42);
  targetCtx.strokeStyle = "rgba(38, 24, 18, 0.9)";
  targetCtx.lineWidth = Math.max(0.25, scale * (0.24 + density * 0.36));
  targetCtx.lineCap = "round";

  for (let i = 0; i < count; i += 1) {
    const x = hash2d(i, 17, 12) * width;
    const y = hash2d(i, 19, 13) * height;
    const length = (8 + hash2d(i, 23, 15) * 24) * scale * (0.7 + density);
    const bend = (hash2d(i, 29, 16) - 0.5) * 9 * scale;
    const angle = -Math.PI / 2.7 + (hash2d(i, 31, 17) - 0.5) * 0.85;

    targetCtx.beginPath();
    targetCtx.moveTo(x, y);
    targetCtx.quadraticCurveTo(
      x + Math.cos(angle) * length * 0.55 + bend,
      y + Math.sin(angle) * length * 0.55,
      x + Math.cos(angle) * length,
      y + Math.sin(angle) * length
    );
    targetCtx.stroke();
  }

  targetCtx.restore();
}

function applyViewTransform(targetCtx) {
  const size = screenSize();
  targetCtx.translate(size.width / 2 + state.view.x, size.height / 2 + state.view.y);
  targetCtx.scale(state.view.scale, state.view.scale);
}

function renderBackdrop() {
  const size = screenSize();
  ctx.save();
  ctx.clearRect(0, 0, size.width, size.height);
  const gradient = ctx.createLinearGradient(0, 0, size.width, size.height);
  gradient.addColorStop(0, "#161616");
  gradient.addColorStop(1, "#0b0b0b");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.restore();
}

function renderScene(targetCtx = ctx, options = {}) {
  const { includeSkin = true, includeSelection = true, exportScale = 1 } = options;

  targetCtx.save();
  if (!options.rawWorld) {
    applyViewTransform(targetCtx);
  }

  if (includeSkin) {
    const bounds = options.worldBounds || visibleWorldBounds(160);
    drawSkinSurface(targetCtx, bounds);
  }

  for (const layer of state.layers) {
    if (layer.visible) {
      drawArtworkLayer(targetCtx, layer, { exportScale });
    }
  }

  if (includeSkin) {
    const bounds = options.worldBounds || visibleWorldBounds(160);
    targetCtx.save();
    targetCtx.globalAlpha = clamp(state.skin.hair / 100, 0, 0.85);
    drawHairInWorld(targetCtx, bounds);
    targetCtx.restore();
  }

  if (includeSelection) {
    const layer = selectedLayer();
    if (layer) {
      drawSelection(targetCtx, layer);
    }
  }

  targetCtx.restore();
}

function drawSkinSurface(targetCtx, bounds) {
  const pattern = targetCtx.createPattern(getSkinCanvas(), "repeat");
  targetCtx.save();
  targetCtx.fillStyle = pattern;
  targetCtx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);

  const shine = targetCtx.createRadialGradient(bounds.x + bounds.width * 0.34, bounds.y + bounds.height * 0.22, 20, bounds.x + bounds.width * 0.34, bounds.y + bounds.height * 0.22, Math.max(bounds.width, bounds.height) * 0.62);
  shine.addColorStop(0, `rgba(255, 244, 226, ${state.skin.oiliness / 330})`);
  shine.addColorStop(1, "rgba(255, 244, 226, 0)");
  targetCtx.fillStyle = shine;
  targetCtx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);

  const edgeShade = targetCtx.createRadialGradient(bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.46, 20, bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.46, Math.max(bounds.width, bounds.height) * 0.72);
  edgeShade.addColorStop(0, "rgba(0, 0, 0, 0)");
  edgeShade.addColorStop(1, "rgba(8, 8, 8, 0.22)");
  targetCtx.fillStyle = edgeShade;
  targetCtx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
  targetCtx.restore();
}

// INTERIM body-hair preview. These are procedural Canvas strokes — finer,
// softer, slightly curled and color-varied to read less like solid lines, but
// they are a placeholder only. The production path is a real strand/card hair
// shader (see references in README: GPUOpen TressFX, NVIDIA HairWorks). When
// that lands, replace this whole function with the shader-driven layer.
const HAIR_COLORS = [
  "rgba(46, 33, 24, 0.9)",
  "rgba(64, 47, 33, 0.85)",
  "rgba(90, 68, 48, 0.72)",
  "rgba(28, 20, 15, 0.92)",
  "rgba(55, 38, 28, 0.88)",
  "rgba(78, 58, 42, 0.8)",
  "rgba(40, 28, 20, 0.94)",
  "rgba(100, 78, 56, 0.65)",
];

function drawHairInWorld(targetCtx, bounds) {
  const density = state.skin.hair / 100;
  if (density <= 0.01) {
    return;
  }
  const areaFactor = clamp((bounds.width * bounds.height) / 900000, 0.4, 6);

  // --- Vellus hairs (fine fuzz) ---
  const vellusCount = Math.floor((80 + density * 900) * areaFactor);
  targetCtx.save();
  targetCtx.globalAlpha = clamp(0.08 + density * 0.35, 0, 0.45);
  targetCtx.lineCap = "round";

  for (let i = 0; i < vellusCount; i += 1) {
    const x = bounds.x + hash2d(i, 4, 101) * bounds.width;
    const y = bounds.y + hash2d(i, 6, 102) * bounds.height;
    const length = 8 + hash2d(i, 8, 103) * 28;
    const angle = -1.25 + (hash2d(i, 9, 104) - 0.5) * 1.2;
    const curl1 = (hash2d(i, 11, 105) - 0.5) * length * 0.45;
    const curl2 = (hash2d(i, 12, 108) - 0.5) * length * 0.35;
    const lift1 = (hash2d(i, 13, 106) - 0.5) * length * 0.3;
    const lift2 = (hash2d(i, 16, 107) - 0.5) * length * 0.25;
    const ex = x + Math.cos(angle) * length;
    const ey = y + Math.sin(angle) * length;
    const cp1x = x + Math.cos(angle) * length * 0.33 + curl1;
    const cp1y = y + Math.sin(angle) * length * 0.33 + lift1;
    const cp2x = x + Math.cos(angle) * length * 0.66 + curl2;
    const cp2y = y + Math.sin(angle) * length * 0.66 + lift2;

    targetCtx.strokeStyle = HAIR_COLORS[Math.floor(hash2d(i, 14, 109) * HAIR_COLORS.length)];
    targetCtx.lineWidth = 0.15 + hash2d(i, 15, 110) * 0.3;
    targetCtx.beginPath();
    targetCtx.moveTo(x, y);
    targetCtx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, ex, ey);
    targetCtx.stroke();
  }
  targetCtx.restore();

  // --- Terminal hairs (thick, dark, prominent) ---
  const terminalCount = Math.floor((8 + density * 340) * areaFactor);
  targetCtx.save();
  targetCtx.globalAlpha = clamp(0.15 + density * 0.55, 0, 0.72);
  targetCtx.lineCap = "round";

  for (let i = 0; i < terminalCount; i += 1) {
    const x = bounds.x + hash2d(i, 20, 201) * bounds.width;
    const y = bounds.y + hash2d(i, 22, 202) * bounds.height;
    const length = 14 + hash2d(i, 24, 203) * 42;
    const angle = -1.15 + (hash2d(i, 25, 204) - 0.5) * 1.1;
    const curl1 = (hash2d(i, 27, 205) - 0.5) * length * 0.4;
    const curl2 = (hash2d(i, 28, 208) - 0.5) * length * 0.3;
    const lift1 = (hash2d(i, 29, 206) - 0.5) * length * 0.28;
    const lift2 = (hash2d(i, 32, 207) - 0.5) * length * 0.22;
    const ex = x + Math.cos(angle) * length;
    const ey = y + Math.sin(angle) * length;
    const cp1x = x + Math.cos(angle) * length * 0.33 + curl1;
    const cp1y = y + Math.sin(angle) * length * 0.33 + lift1;
    const cp2x = x + Math.cos(angle) * length * 0.66 + curl2;
    const cp2y = y + Math.sin(angle) * length * 0.66 + lift2;

    const colorIdx = Math.floor(hash2d(i, 30, 209) * 4);
    targetCtx.strokeStyle = HAIR_COLORS[colorIdx];
    targetCtx.lineWidth = 0.4 + hash2d(i, 31, 210) * (0.6 + density * 0.5);
    targetCtx.beginPath();
    targetCtx.moveTo(x, y);
    targetCtx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, ex, ey);
    targetCtx.stroke();
  }
  targetCtx.restore();
}

function createTattooMaskCanvas(layer) {
  if (layer._maskCanvas) {
    return layer._maskCanvas;
  }
  const source = layer.image;
  const canvas = document.createElement("canvas");
  canvas.width = source.naturalWidth || source.width;
  canvas.height = source.naturalHeight || source.height;
  const maskCtx = canvas.getContext("2d", { willReadFrequently: true });
  maskCtx.drawImage(source, 0, 0, canvas.width, canvas.height);

  const image = maskCtx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;

  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    data[i] = 0;
    data[i + 1] = 0;
    data[i + 2] = 0;
    data[i + 3] = alpha;
  }

  maskCtx.putImageData(image, 0, 0);
  layer._maskCanvas = canvas;
  return canvas;
}

function tintMask(mask, fillStyle) {
  const canvas = document.createElement("canvas");
  canvas.width = mask.width;
  canvas.height = mask.height;
  const tintCtx = canvas.getContext("2d");
  tintCtx.drawImage(mask, 0, 0);
  tintCtx.globalCompositeOperation = "source-in";
  tintCtx.fillStyle = fillStyle;
  tintCtx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

function getCachedTintMask(layer, mask, fillStyle) {
  layer._tintMasks = layer._tintMasks || {};
  if (layer._tintMasks[fillStyle]) {
    return layer._tintMasks[fillStyle];
  }
  const tinted = tintMask(mask, fillStyle);
  layer._tintMasks[fillStyle] = tinted;
  return tinted;
}

function createMaterialCanvas(layer) {
  const matKey = `${layer.density}|${layer.opacity}|${layer.poreReveal}|${layer.fade}|${layer.distortion}|${state.skin.pores}|${state.skin.texture}`;
  if (layer._materialCanvas && layer._materialKey === matKey) {
    return layer._materialCanvas;
  }
  const mask = createTattooMaskCanvas(layer);
  const canvas = document.createElement("canvas");
  canvas.width = mask.width;
  canvas.height = mask.height;
  const materialCtx = canvas.getContext("2d", { willReadFrequently: true });
  materialCtx.drawImage(mask, 0, 0);

  const image = materialCtx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  const W = canvas.width;
  const H = canvas.height;
  const pores = state.skin.pores / 100;
  const density = layer.density ?? 0.92;
  const poreReveal = layer.poreReveal ?? 0.68;
  const fade = layer.fade ?? 0;

  // Distortion is applied here as a true per-pixel silhouette warp: each output
  // pixel samples the source alpha at a smoothly displaced coordinate. Because the
  // displacement field is continuous, this can never produce strips, seams, or
  // moiré (unlike a strip/mesh drawImage warp). The warp is baked into the cached
  // material, so it costs nothing at draw time.
  const distort = layer.distortion ?? 0;
  let srcAlpha = null;
  if (distort > 0.02) {
    srcAlpha = new Uint8ClampedArray(W * H);
    for (let p = 0; p < W * H; p += 1) {
      srcAlpha[p] = data[p * 4 + 3];
    }
  }
  const seed = (layer.id ?? 1) * 0.61;
  // Wave scale relative to artwork size: broad gentle undulations, not destructive.
  const freq = 4 / Math.max(W, H);
  const amp = distort * Math.max(W, H) * 0.008;

  // Real healed ink is mostly solid with subtle, soft, organic mottling — not a
  // regular weave. We use low-frequency periodic fbm for gentle density variation
  // plus sparse soft pore show-through, anchored to artwork-local coordinates so
  // moving/scaling reuses the cached material.

  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      const i = (y * canvas.width + x) * 4;
      let alpha = data[i + 3] / 255;
      if (srcAlpha) {
        // Smooth displacement vector for this pixel, sampled from the source.
        const dx = (noise2d(x * freq, y * freq, seed) - 0.5) * 2 * amp;
        const dy = (noise2d(x * freq, y * freq, seed + 11) - 0.5) * 2 * amp;
        const sx = Math.round(x - dx);
        const sy = Math.round(y - dy);
        alpha = sx >= 0 && sx < W && sy >= 0 && sy < H ? srcAlpha[sy * W + sx] / 255 : 0;
      }
      if (alpha <= 0) {
        data[i + 3] = 0;
        continue;
      }

      // Local UV so the texture moves with the tattoo without recalculating on drag
      const u = wrapMod(x, SKIN_TILE_SIZE) / SKIN_TILE_SIZE;
      const v = wrapMod(y, SKIN_TILE_SIZE) / SKIN_TILE_SIZE;
      // Soft broad mottle (uneven saturation across the ink).
      const mottle = pfbm(u * 46, v * 46, 4, 46, 17);
      // Sparse, soft pore pits where skin lifts through — only the brightest
      // peaks of a mid-frequency field, so it reads as scattered specks not a grid.
      const poreSpot = clamp((pfbm(u * 120, v * 120, 3, 120, 53) - 0.66) * 3, 0, 1);
      const pore = poreSpot * pores;
      const poreCut = pore * poreReveal * 0.55;
      const mottleCut = Math.max(0, mottle - 0.5) * 0.18;
      // Skin furrow pattern: the same Worley cellular network used by the skin
      // tile, so the skin's diamond/polygon cell boundaries show through the ink
      // as lighter grooves (see macro tattoo reference photos).
      const skinRoughness = state.skin.texture / 100;
      const wa = worleyTiled(u * 72, v * 72, 72, 11);
      const wb = worleyTiled(u * 150, v * 150, 150, 23);
      const furrowA = smoothstep(0, 0.075, wa.f2 - wa.f1);
      const furrowB = smoothstep(0, 0.1, wb.f2 - wb.f1);
      const furrowMask = furrowA * 0.45 + furrowB * 0.55;
      // Furrows thin the ink — lighter grooves between cell tops.
      // Strength scales with skin texture and density.
      const furrowCut = (1 - furrowMask) * (0.08 + skinRoughness * 0.18) * density;
      // Fine micro-texture grain — the pebbled surface visible in macro photos.
      const microGrain = (pfbm(u * 300, v * 300, 2, 300, 91) - 0.5) * 0.06;
      // Aged ink spreads/blows out, so the breakup softens as fade rises.
      const breakup = clamp(1.0 - poreCut - mottleCut * (1 - fade * 0.6) - furrowCut + microGrain, 0.48, 1.0);

      // Healing black ink reads as a cool desaturated charcoal, not pure black.
      // Aged ink (fade) lifts toward a faded blue-grey / green blowout.
      const baseBlack = clamp(6 + (1 - density) * 58 + pore * poreReveal * 30, 0, 84);
      const black = clamp(baseBlack + fade * 60, 0, 150);
      const a = alpha * layer.opacity * (0.72 + density * 0.28) * breakup * (1 - fade * 0.45);

      data[i] = clamp(black + fade * 4, 0, 160);
      data[i + 1] = clamp(black + 4 + fade * 22, 0, 170);
      data[i + 2] = clamp(black + 11 + fade * 30, 0, 180);
      data[i + 3] = clamp(a * 255, 0, 255);
    }
  }

  materialCtx.putImageData(image, 0, 0);
  layer._materialCanvas = canvas;
  layer._materialKey = matKey;
  return canvas;
}

function drawArtworkLayer(targetCtx, layer) {
  const material = createMaterialCanvas(layer);
  const mask = createTattooMaskCanvas(layer);
  targetCtx.save();
  targetCtx.translate(layer.x, layer.y);
  targetCtx.rotate(layer.rotation);
  targetCtx.scale(layer.flipX ? -layer.scaleX : layer.scaleX, layer.flipY ? -layer.scaleY : layer.scaleY);

  drawTattooSkinReaction(targetCtx, mask, layer);
  drawInkSeep(targetCtx, mask, layer);

  // Warp the ink into an offscreen buffer with normal compositing so overlapping
  // mesh cells don't double-darken, then composite the whole buffer onto the
  // skin with a single multiply — this keeps the warp smooth and grid-free.
  const pad = 24;
  if (!layer._distortedCanvas || layer._distortedKey !== layer._materialKey) {
    const buf = document.createElement("canvas");
    buf.width = material.width + pad * 2;
    buf.height = material.height + pad * 2;
    const bufCtx = buf.getContext("2d");
    drawDistortedImage(bufCtx, material, pad, pad, material.width, material.height, layer);
    layer._distortedCanvas = buf;
    layer._distortedKey = layer._materialKey;
  }

  targetCtx.save();
  targetCtx.globalCompositeOperation = "multiply";
  targetCtx.filter = `blur(${0.18 + (layer.bleed ?? 0.38) * 0.95 + (layer.fade ?? 0) * 1.6}px)`;
  targetCtx.drawImage(layer._distortedCanvas, -material.width / 2 - pad, -material.height / 2 - pad);
  targetCtx.restore();

  // Skin-texture specular overlay: a faint skin-pattern highlight confined to
  // the ink silhouette, giving the ink its characteristic satiny sheen. The
  // skin's cellular relief catches light across the inked area, making the
  // tattoo read as embedded in the dermis rather than stuck on top.
  {
    const specKey = state.skinCacheKey;
    if (!layer._specCanvas || layer._specKey !== specKey) {
      const skinTile = getSkinCanvas();
      const specCanvas = document.createElement("canvas");
      specCanvas.width = mask.width;
      specCanvas.height = mask.height;
      const specCtx = specCanvas.getContext("2d");
      const pattern = specCtx.createPattern(skinTile, "repeat");
      specCtx.fillStyle = pattern;
      specCtx.fillRect(0, 0, mask.width, mask.height);
      specCtx.globalCompositeOperation = "destination-in";
      specCtx.drawImage(mask, 0, 0);
      layer._specCanvas = specCanvas;
      layer._specKey = specKey;
    }

    const oiliness = state.skin.oiliness / 100;
    const skinRoughness = state.skin.texture / 100;
    targetCtx.save();
    targetCtx.globalAlpha = clamp(0.10 + skinRoughness * 0.16 + oiliness * 0.06, 0, 0.32);
    targetCtx.globalCompositeOperation = "soft-light";
    targetCtx.drawImage(layer._specCanvas, -mask.width / 2, -mask.height / 2);
    targetCtx.restore();
  }

  drawTattooInkHighlight(targetCtx, mask, layer);
  targetCtx.restore();
}

// Redness reads strongly on light skin and almost disappears on deep tones.
function toneRednessFactor() {
  const t = skinTones[state.skin.tone];
  const lum = (t[0] * 0.299 + t[1] * 0.587 + t[2] * 0.114) / 255;
  return clamp((lum - 0.16) / 0.7, 0, 1);
}

// Cached low-frequency noise tile used to break the redness halo into
// organic blotches instead of a uniform ring.
let blotchTileCache = null;
function getBlotchTile() {
  if (blotchTileCache) {
    return blotchTileCache;
  }
  const size = 220;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const blotchCtx = canvas.getContext("2d");
  const image = blotchCtx.createImageData(size, size);
  const data = image.data;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const n = fractionalBrownian(x * 0.05, y * 0.05, 4, 991);
      const a = clamp((n - 0.34) * 2.4, 0, 1);
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = a * 255;
    }
  }
  blotchCtx.putImageData(image, 0, 0);
  blotchTileCache = canvas;
  return canvas;
}

// One blurred, noise-broken red wash sourced from the ink mask. The halo only
// exists where the ink is, then blooms outward via blur — strongest at the edge.
function drawRednessBloom(targetCtx, mask, x, y, opts, layer) {
  layer._blooms = layer._blooms || {};
  const key = `${opts.color}|${opts.breakup}`;
  let halo = layer._blooms[key];

  if (!halo) {
    halo = tintMask(mask, opts.color);
    const haloCtx = halo.getContext("2d");
    haloCtx.save();
    haloCtx.globalCompositeOperation = "destination-in";
    haloCtx.globalAlpha = opts.breakup;
    haloCtx.fillStyle = haloCtx.createPattern(getBlotchTile(), "repeat");
    haloCtx.fillRect(0, 0, halo.width, halo.height);
    haloCtx.restore();
    layer._blooms[key] = halo;
  }

  targetCtx.save();
  targetCtx.globalAlpha = opts.alpha;
  targetCtx.filter = `blur(${opts.blur}px)`;
  targetCtx.globalCompositeOperation = "source-over";
  targetCtx.drawImage(halo, x, y);
  targetCtx.restore();
}

// Scattered pinpoint trauma specks clustered tightly around fresh line work.
function drawTraumaDots(targetCtx, mask, x, y, layer, reaction) {
  layer._traumaDots = layer._traumaDots || {};
  const key = reaction;
  let dots = layer._traumaDots[key];

  if (!dots) {
    dots = document.createElement("canvas");
    dots.width = mask.width;
    dots.height = mask.height;
    const dotsCtx = dots.getContext("2d");
    const count = Math.floor(reaction * (mask.width * mask.height) / 2600);

    for (let i = 0; i < count; i += 1) {
      const px = hash2d(i, 3, layer.id + 200) * mask.width;
      const py = hash2d(i, 7, layer.id + 400) * mask.height;
      const r = 0.5 + hash2d(i, 11, layer.id + 9) * 1.5;
      const a = 0.16 + hash2d(i, 13, layer.id + 5) * 0.3;
      dotsCtx.beginPath();
      dotsCtx.fillStyle = `rgba(176, 46, 40, ${a})`;
      dotsCtx.arc(px, py, r, 0, Math.PI * 2);
      dotsCtx.fill();
    }

    dotsCtx.globalCompositeOperation = "destination-in";
    dotsCtx.filter = "blur(6px)";
    dotsCtx.drawImage(mask, 0, 0);
    dotsCtx.filter = "none";
    layer._traumaDots[key] = dots;
  }

  targetCtx.save();
  targetCtx.globalAlpha = clamp(0.45 + reaction * 0.5, 0, 1);
  targetCtx.drawImage(dots, x, y);
  targetCtx.restore();
}

function drawTattooSkinReaction(targetCtx, mask, layer) {
  const reaction = (layer.reaction ?? 0.5) * toneRednessFactor();
  const swelling = layer.swelling ?? 0.5;
  const bleed = layer.bleed ?? 0.5;
  const shadow = getCachedTintMask(layer, mask, "rgb(0, 0, 0)");
  const light = getCachedTintMask(layer, mask, "rgb(255, 255, 255)");
  const x = -mask.width / 2;
  const y = -mask.height / 2;

  if (reaction > 0.01) {
    drawRednessBloom(targetCtx, mask, x, y, {
      color: "rgb(214, 108, 102)",
      blur: 34 + bleed * 26,
      alpha: 0.08 + reaction * 0.26,
      breakup: 0.92,
    }, layer);
    drawRednessBloom(targetCtx, mask, x, y, {
      color: "rgb(206, 84, 78)",
      blur: 14 + bleed * 16,
      alpha: 0.1 + reaction * 0.3,
      breakup: 0.82,
    }, layer);
    drawRednessBloom(targetCtx, mask, x, y, {
      color: "rgb(196, 52, 46)",
      blur: 3 + bleed * 6,
      alpha: 0.14 + reaction * 0.4,
      breakup: 0.65,
    }, layer);
    drawTraumaDots(targetCtx, mask, x, y, layer, reaction);
  }

  if (swelling > 0.01) {
    // Broad soft puffiness: the skin bulges around fresh/dense ink, catching a
    // wide highlight on top and dropping a wide shadow below (refs 4 & 5).
    targetCtx.save();
    targetCtx.globalAlpha = clamp(swelling * 0.22, 0, 0.3);
    targetCtx.filter = `blur(${8 + swelling * 16}px)`;
    targetCtx.globalCompositeOperation = "screen";
    targetCtx.drawImage(light, x - 2 - swelling * 4, y - 4 - swelling * 7);
    targetCtx.restore();

    targetCtx.save();
    targetCtx.globalAlpha = clamp(swelling * 0.26, 0, 0.34);
    targetCtx.filter = `blur(${9 + swelling * 18}px)`;
    targetCtx.globalCompositeOperation = "multiply";
    targetCtx.drawImage(shadow, x + 2 + swelling * 4, y + 5 + swelling * 9);
    targetCtx.restore();
  }

  // Tight emboss lip: ink sits slightly into the skin (directional shadow) with
  // a faint opposing highlight on the raised edge. Light comes from upper-left.
  targetCtx.save();
  targetCtx.globalAlpha = swelling * 0.22;
  targetCtx.filter = `blur(${1.5 + swelling * 4}px)`;
  targetCtx.globalCompositeOperation = "multiply";
  targetCtx.drawImage(shadow, x + 1.5 + swelling * 2.5, y + 2 + swelling * 3);
  targetCtx.restore();

  targetCtx.save();
  targetCtx.globalAlpha = swelling * 0.14;
  targetCtx.filter = `blur(${1 + swelling * 2.5}px)`;
  targetCtx.globalCompositeOperation = "screen";
  targetCtx.drawImage(light, x - 1 - swelling * 1.5, y - 1.5 - swelling * 1.5);
  targetCtx.restore();
}

// Ink seep: real ink diffuses into the dermis, so a soft desaturated blue-grey
// bloom spreads just outside the line work. This is the main cue that the
// tattoo is *under* the skin rather than a sticker sitting on top. Driven by the
// "Ink seep" control and pushed further as the tattoo ages (fade = blowout).
function drawInkSeep(targetCtx, mask, layer) {
  const seep = layer.poreReveal ?? 0.5;
  const fade = layer.fade ?? 0;
  const strength = seep * 0.5 + fade * 0.5;
  if (strength <= 0.02) {
    return;
  }
  const x = -mask.width / 2;
  const y = -mask.height / 2;
  // Aged ink seep turns more blue/green (classic blowout); fresh seep is a cool
  // charcoal that just softens the edge into the skin.
  const color = fade > 0.4 ? "rgb(74, 86, 104)" : "rgb(40, 44, 52)";

  targetCtx.save();
  targetCtx.globalCompositeOperation = "multiply";
  targetCtx.globalAlpha = clamp(0.1 + strength * 0.3, 0, 0.45);
  targetCtx.filter = `blur(${2.5 + seep * 5 + fade * 7}px)`;
  targetCtx.drawImage(getCachedTintMask(layer, mask, color), x, y);
  targetCtx.restore();
}

function drawTattooInkHighlight(targetCtx, mask, layer) {
  const swelling = layer.swelling ?? 0.42;
  const density = layer.density ?? 0.92;
  const oiliness = state.skin.oiliness / 100;
  const highlight = getCachedTintMask(layer, mask, "rgb(255, 252, 245)");

  // Directional highlight — upper-left light matches the skin's light direction.
  targetCtx.save();
  targetCtx.globalAlpha = clamp((oiliness * 0.4 + 0.06) * density * (0.16 + swelling * 0.1), 0, 0.2);
  targetCtx.globalCompositeOperation = "screen";
  targetCtx.filter = `blur(${1.0 + swelling * 0.6}px)`;
  targetCtx.drawImage(highlight, -mask.width / 2 - 1.5 - swelling * 2, -mask.height / 2 - 2 - swelling * 2.5);
  targetCtx.restore();

  // Tight specular edge — satiny sheen along the light-catching edge.
  targetCtx.save();
  targetCtx.globalAlpha = clamp(oiliness * density * 0.08, 0, 0.1);
  targetCtx.globalCompositeOperation = "screen";
  targetCtx.filter = "blur(0.4px)";
  targetCtx.drawImage(highlight, -mask.width / 2 - 0.5, -mask.height / 2 - 0.5);
  targetCtx.restore();
}

function drawDistortedImage(targetCtx, image, x, y, width, height, layer) {
  const amount = layer?.distortion ?? 0;
  if (amount < 0.02) {
    targetCtx.drawImage(image, x, y, width, height);
    return;
  }
  // Per-pixel displacement warp. We read the source into an ImageData buffer,
  // then for each output pixel compute a smooth noise-based displacement and
  // sample the source with bilinear interpolation. This eliminates the
  // horizontal line banding that row-strip warping causes.
  const W = Math.round(width);
  const H = Math.round(height);
  if (W <= 0 || H <= 0) return;

  // Rasterise the source image at the target resolution.
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = W;
  srcCanvas.height = H;
  const srcCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
  srcCtx.drawImage(image, 0, 0, W, H);
  const srcImage = srcCtx.getImageData(0, 0, W, H);
  const src = srcImage.data;

  const dstImage = targetCtx.createImageData(W, H);
  const dst = dstImage.data;

  const amp = amount * 2;
  const seed = (layer?.id ?? 1) * 0.7;
  const freqX = 0.025;
  const freqY = 0.03;

  for (let py = 0; py < H; py += 1) {
    for (let px = 0; px < W; px += 1) {
      // Smooth 2D displacement so the warp varies across both axes.
      const dx = (noise2d(py * freqX, px * 0.02 + seed, 17) - 0.5) * amp;
      const dy = (noise2d(py * freqY, px * 0.02 + seed + 9, 53) - 0.5) * amp * 0.6;

      const sx = px - dx;
      const sy = py - dy;

      // Bilinear sample from source.
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = x0 + 1;
      const y1 = y0 + 1;
      const fx = sx - x0;
      const fy = sy - y0;

      const di = (py * W + px) * 4;

      if (x0 < 0 || y0 < 0 || x1 >= W || y1 >= H) {
        // Clamp: sample nearest edge pixel or transparent.
        const cx = clamp(Math.round(sx), 0, W - 1);
        const cy = clamp(Math.round(sy), 0, H - 1);
        if (cx >= 0 && cx < W && cy >= 0 && cy < H) {
          const si = (cy * W + cx) * 4;
          dst[di] = src[si];
          dst[di + 1] = src[si + 1];
          dst[di + 2] = src[si + 2];
          dst[di + 3] = src[si + 3];
        }
        continue;
      }

      const i00 = (y0 * W + x0) * 4;
      const i10 = (y0 * W + x1) * 4;
      const i01 = (y1 * W + x0) * 4;
      const i11 = (y1 * W + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      dst[di]     = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      dst[di + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      dst[di + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
      dst[di + 3] = src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11;
    }
  }

  // Write the warped result into a temp canvas and draw it at the target position.
  const dstCanvas = document.createElement("canvas");
  dstCanvas.width = W;
  dstCanvas.height = H;
  const dstCtx = dstCanvas.getContext("2d");
  dstCtx.putImageData(dstImage, 0, 0);
  targetCtx.drawImage(dstCanvas, x, y);
}

function layerCorners(layer) {
  const padding = 24 / state.view.scale;
  const width = (layer.image.naturalWidth || layer.image.width) * layer.scaleX + padding;
  const height = (layer.image.naturalHeight || layer.image.height) * layer.scaleY + padding;
  const cos = Math.cos(layer.rotation);
  const sin = Math.sin(layer.rotation);
  const points = [
    { x: -width / 2, y: -height / 2, name: "nw" },
    { x: width / 2, y: -height / 2, name: "ne" },
    { x: width / 2, y: height / 2, name: "se" },
    { x: -width / 2, y: height / 2, name: "sw" },
  ];

  return points.map((point) => ({
    name: point.name,
    x: layer.x + point.x * cos - point.y * sin,
    y: layer.y + point.x * sin + point.y * cos,
  }));
}

function drawSelection(targetCtx, layer) {
  const corners = layerCorners(layer);
  targetCtx.save();
  
  targetCtx.shadowColor = "rgba(0,0,0,0.4)";
  targetCtx.shadowBlur = 4 / state.view.scale;
  targetCtx.shadowOffsetY = 2 / state.view.scale;

  targetCtx.beginPath();
  targetCtx.moveTo(corners[0].x, corners[0].y);
  for (let i = 1; i < corners.length; i += 1) {
    targetCtx.lineTo(corners[i].x, corners[i].y);
  }
  targetCtx.closePath();

  targetCtx.strokeStyle = "#ffffff";
  targetCtx.lineWidth = 1.0 / state.view.scale;
  targetCtx.stroke();
  
  for (const corner of corners) {
    drawHandle(targetCtx, corner.x, corner.y, 4 / state.view.scale, "#ffffff");
  }

  targetCtx.restore();
}

function drawHandle(targetCtx, x, y, radius, fill) {
  targetCtx.save();
  targetCtx.fillStyle = "#000000";
  targetCtx.strokeStyle = "#ffffff";
  targetCtx.lineWidth = 1.0 / state.view.scale;
  targetCtx.shadowColor = "rgba(0,0,0,0.5)";
  targetCtx.shadowBlur = 4 / state.view.scale;
  targetCtx.shadowOffsetY = 2 / state.view.scale;
  
  const size = radius * 2;
  targetCtx.beginPath();
  targetCtx.rect(x - size / 2, y - size / 2, size, size);
  targetCtx.fill();
  targetCtx.stroke();
  targetCtx.restore();
}

// rotateHandlePosition removed

function hitTestLayer(world) {
  for (let i = state.layers.length - 1; i >= 0; i -= 1) {
    const layer = state.layers[i];
    if (!layer.visible || layer.locked) {
      continue;
    }
    if (pointInLayer(world, layer)) {
      return layer;
    }
  }
  return null;
}

function pointInLayer(point, layer) {
  const dx = point.x - layer.x;
  const dy = point.y - layer.y;
  const cos = Math.cos(-layer.rotation);
  const sin = Math.sin(-layer.rotation);
  const localX = dx * cos - dy * sin;
  const localY = dx * sin + dy * cos;
  const width = (layer.image.naturalWidth || layer.image.width) * layer.scaleX;
  const height = (layer.image.naturalHeight || layer.image.height) * layer.scaleY;
  return Math.abs(localX) <= width / 2 && Math.abs(localY) <= height / 2;
}

function hitTestHandle(screen) {
  const layer = selectedLayer();
  if (!layer) {
    return null;
  }
  const corners = layerCorners(layer).map((corner) => ({ ...worldToScreen(corner), name: corner.name }));

  for (const corner of corners) {
    const dist = Math.hypot(screen.x - corner.x, screen.y - corner.y);
    if (dist <= 12) {
      return { ...corner, type: "scale" };
    } else if (dist <= 26) {
      return { ...corner, type: "rotate" };
    }
  }
  return null;
}

function render() {
  state.renderQueued = false;
  renderBackdrop();
  renderScene();
}

function requestRender() {
  if (state.renderQueued) {
    return;
  }
  state.renderQueued = true;
  requestAnimationFrame(render);
}

let renderTimeout;
function debouncedRender() {
  clearTimeout(renderTimeout);
  renderTimeout = setTimeout(() => requestRender(), 50);
}

async function loadFiles(fileList) {
  const files = [...fileList].filter((file) => file.type === "image/png" || file.type === "image/svg+xml");
  if (!files.length) {
    setStatus("Only PNG and SVG uploads are supported right now");
    return;
  }

  for (const file of files) {
    const image = await loadImage(file);
    const layer = {
      id: state.nextLayerId,
      name: file.name,
      image,
      x: -180 + state.layers.length * 42,
      y: -80 + state.layers.length * 34,
      scaleX: Math.min(1, 360 / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height)),
      scaleY: Math.min(1, 360 / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height)),
      rotation: 0,
      opacity: opacityFromLevel(Number(controls.opacity.value)),
      density: densityFromLevel(Number(controls.density.value)),
      bleed: levelToNorm(Number(controls.bleed.value)),
      reaction: levelToNorm(Number(controls.reaction.value)),
      swelling: levelToNorm(Number(controls.swelling.value)),
      poreReveal: levelToNorm(Number(controls.poreReveal.value)),
      distortion: levelToNorm(Number(controls.distortion.value)),
      fade: levelToNorm(Number(controls.fade.value)),
      visible: true,
      locked: false,
      flipX: false,
      flipY: false,
    };
    state.nextLayerId += 1;
    state.layers.push(layer);
    state.selectedId = layer.id;
  }

  setStatus(`Loaded ${files.length} artwork file${files.length === 1 ? "" : "s"}`);
  syncUi();
  requestRender();
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function loadImageFromUrl(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

async function loadDemoArtwork() {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="720" height="280" viewBox="0 0 720 280">
      <g fill="none" fill-rule="evenodd">
        <path d="M71 189c41 45 102 62 177 50 74-12 134-43 179-92 36-39 76-54 122-46 33 6 64 22 92 48" stroke="#050505" stroke-width="34" stroke-linecap="round"/>
        <text x="90" y="154" font-family="Inter, Arial, sans-serif" font-size="78" font-weight="900" fill="#050505" letter-spacing="-4">SKIN LAB</text>
        <text x="94" y="210" font-family="Inter, Arial, sans-serif" font-size="32" font-weight="800" fill="#050505" letter-spacing="10">MOCKUP ENGINE</text>
      </g>
    </svg>`;
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const image = await loadImageFromUrl(src);
  const layer = {
    id: state.nextLayerId,
    name: "Demo Skin Lab logo.svg",
    image,
    x: 0,
    y: -30,
    scaleX: 0.74,
    scaleY: 0.74,
    rotation: -0.06,
    opacity: 0.88,
    density: 0.92,
    bleed: 0.5,
    reaction: 0.5,
    swelling: 0.5,
    poreReveal: 0.75,
    distortion: 0.25,
    fade: 0,
    visible: true,
    locked: false,
    flipX: false,
    flipY: false,
  };
  state.nextLayerId += 1;
  state.layers.push(layer);
  state.selectedId = layer.id;
  setStatus("Loaded demo artwork");
  syncUi();
  requestRender();
}

function setStatus(message) {
  statusText.textContent = message;
}

function syncUi() {
  const layer = selectedLayer();
  controls.opacity.disabled = !layer;
  controls.density.disabled = !layer;
  controls.bleed.disabled = !layer;
  controls.reaction.disabled = !layer;
  controls.swelling.disabled = !layer;
  controls.poreReveal.disabled = !layer;
  controls.distortion.disabled = !layer;
  controls.fade.disabled = !layer;
  if (layer) {
    controls.opacity.value = levelFromOpacity(layer.opacity);
    controls.density.value = levelFromDensity(layer.density);
    controls.bleed.value = normToLevel(layer.bleed);
    controls.reaction.value = normToLevel(layer.reaction);
    controls.swelling.value = normToLevel(layer.swelling);
    controls.poreReveal.value = normToLevel(layer.poreReveal);
    controls.distortion.value = normToLevel(layer.distortion);
    controls.fade.value = normToLevel(layer.fade);
    outputs.opacity.textContent = controls.opacity.value;
    outputs.density.textContent = controls.density.value;
    outputs.bleed.textContent = controls.bleed.value;
    outputs.reaction.textContent = controls.reaction.value;
    outputs.swelling.textContent = controls.swelling.value;
    outputs.poreReveal.textContent = controls.poreReveal.value;
    outputs.distortion.textContent = controls.distortion.value;
    outputs.fade.textContent = controls.fade.value;
  }

  for (const button of [
    actionButtons.duplicate,
    actionButtons.delete,
    actionButtons.flipX,
    actionButtons.flipY,
  ]) {
    if (button) button.disabled = !layer;
  }

  actionButtons.exportTransparent.disabled = state.layers.length === 0;
}

function duplicateSelected() {
  const layer = selectedLayer();
  if (!layer) {
    return;
  }
  const clone = {
    ...layer,
    id: state.nextLayerId,
    name: `${layer.name} copy`,
    x: layer.x + 48,
    y: layer.y + 48,
  };
  state.nextLayerId += 1;
  state.layers.push(clone);
  state.selectedId = clone.id;
  syncUi();
  requestRender();
}

function deleteSelected() {
  const layer = selectedLayer();
  if (!layer) {
    return;
  }
  state.layers = state.layers.filter((item) => item.id !== layer.id);
  state.selectedId = state.layers.at(-1)?.id || null;
  syncUi();
  requestRender();
}

function moveSelectedToFront() {
  const layer = selectedLayer();
  if (!layer) {
    return;
  }
  state.layers = state.layers.filter((item) => item.id !== layer.id);
  state.layers.push(layer);
  syncUi();
  requestRender();
}

function moveSelectedToBack() {
  const layer = selectedLayer();
  if (!layer) {
    return;
  }
  state.layers = state.layers.filter((item) => item.id !== layer.id);
  state.layers.unshift(layer);
  syncUi();
  requestRender();
}

function clearLayers() {
  state.layers = [];
  state.selectedId = null;
  setStatus("Canvas cleared");
  syncUi();
  requestRender();
}

function exportFullMockup() {
  const bounds = visibleWorldBounds(0);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(bounds.width * EXPORT_SCALE);
  canvas.height = Math.ceil(bounds.height * EXPORT_SCALE);
  const exportCtx = canvas.getContext("2d");
  exportCtx.scale(EXPORT_SCALE, EXPORT_SCALE);
  exportCtx.translate(-bounds.x, -bounds.y);
  renderScene(exportCtx, { includeSkin: true, includeSelection: false, rawWorld: true, exportScale: EXPORT_SCALE, worldBounds: bounds });
  downloadCanvas(canvas, "skin-mockup-full.png");
}

function exportTransparent() {
  const bounds = visibleArtworkBounds();
  if (!bounds) {
    setStatus("Add artwork before exporting transparent PNG");
    return;
  }

  const padding = 90;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil((bounds.width + padding * 2) * EXPORT_SCALE);
  canvas.height = Math.ceil((bounds.height + padding * 2) * EXPORT_SCALE);
  const exportCtx = canvas.getContext("2d");
  exportCtx.scale(EXPORT_SCALE, EXPORT_SCALE);
  exportCtx.translate(-bounds.x + padding, -bounds.y + padding);

  for (const layer of state.layers) {
    if (layer.visible) {
      drawArtworkLayer(exportCtx, layer, { exportScale: EXPORT_SCALE });
    }
  }

  exportCtx.save();
  exportCtx.globalCompositeOperation = "source-atop";
  exportCtx.globalAlpha = clamp(state.skin.hair / 100, 0, 0.85);
  drawHairInWorld(exportCtx, { x: bounds.x - padding, y: bounds.y - padding, width: bounds.width + padding * 2, height: bounds.height + padding * 2 });
  exportCtx.restore();

  downloadCanvas(canvas, "skin-mockup-transparent.png");
}

function visibleArtworkBounds() {
  const visible = state.layers.filter((layer) => layer.visible);
  if (!visible.length) {
    return null;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const layer of visible) {
    for (const corner of layerCorners(layer)) {
      minX = Math.min(minX, corner.x);
      minY = Math.min(minY, corner.y);
      maxX = Math.max(maxX, corner.x);
      maxY = Math.max(maxY, corner.y);
    }
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function downloadCanvas(canvas, name) {
  canvas.toBlob((blob) => {
    if (!blob) {
      setStatus("Export failed");
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setStatus(`Exported ${name}`);
  }, "image/png");
}

function pointerPosition(event) {
  const rect = stage.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

function onPointerDown(event) {
  stage.setPointerCapture(event.pointerId);
  const screen = pointerPosition(event);
  const world = screenToWorld(screen);
  const handle = hitTestHandle(screen);

  if (handle) {
    const layer = selectedLayer();
    state.drag = {
      type: handle.type,
      pointerId: event.pointerId,
      startWorld: world,
      startScreen: screen,
      layer,
      startScaleX: layer.scaleX,
      startScaleY: layer.scaleY,
      startRotation: layer.rotation,
      startDistance: Math.hypot(world.x - layer.x, world.y - layer.y),
      startAngle: Math.atan2(world.y - layer.y, world.x - layer.x),
    };
    return;
  }

  const hit = hitTestLayer(world);
  if (hit) {
    state.selectedId = hit.id;
    state.drag = {
      type: "move",
      pointerId: event.pointerId,
      layer: hit,
      offsetX: world.x - hit.x,
      offsetY: world.y - hit.y,
    };
    syncUi();
    requestRender();
    return;
  }

  state.selectedId = null;
  state.drag = {
    type: "pan",
    pointerId: event.pointerId,
    startScreen: screen,
    startViewX: state.view.x,
    startViewY: state.view.y,
  };
  stage.classList.add("is-panning");
  syncUi();
  requestRender();
}

function onPointerMove(event) {
  if (!state.drag || state.drag.pointerId !== event.pointerId) {
    const screen = pointerPosition(event);
    const handle = hitTestHandle(screen);
    if (handle) {
      if (handle.type === "scale") {
        if (handle.name === "nw" || handle.name === "se") stage.style.cursor = "nwse-resize";
        else stage.style.cursor = "nesw-resize";
      } else if (handle.type === "rotate") {
        stage.style.cursor = "alias";
      }
    } else {
      const world = screenToWorld(screen);
      const hit = hitTestLayer(world);
      if (hit) {
        stage.style.cursor = "grab";
      } else {
        stage.style.cursor = "crosshair";
      }
    }
    return;
  }
  
  if (state.drag.type === "move") {
    stage.style.cursor = "grabbing";
  }

  const screen = pointerPosition(event);
  const world = screenToWorld(screen);
  const drag = state.drag;

  if (drag.type === "pan") {
    state.view.x = drag.startViewX + (screen.x - drag.startScreen.x);
    state.view.y = drag.startViewY + (screen.y - drag.startScreen.y);
  } else if (drag.type === "move") {
    drag.layer.x = world.x - drag.offsetX;
    drag.layer.y = world.y - drag.offsetY;
    // Material cache will automatically invalidate when the layer moves across the 8px quantization boundary
    // due to the posSnap variables in the matKey.
  } else if (drag.type === "scale") {
    const distance = Math.max(12, Math.hypot(world.x - drag.layer.x, world.y - drag.layer.y));
    const ratio = clamp(distance / Math.max(12, drag.startDistance), 0.08, 6);
    drag.layer.scaleX = clamp(drag.startScaleX * ratio, 0.2, 2.5);
    drag.layer.scaleY = clamp(drag.startScaleY * ratio, 0.2, 2.5);
  } else if (drag.type === "rotate") {
    const angle = Math.atan2(world.y - drag.layer.y, world.x - drag.layer.x);
    drag.layer.rotation = drag.startRotation + (angle - drag.startAngle);
  }

  requestRender();
}

function onPointerUp(event) {
  if (state.drag?.pointerId === event.pointerId) {
    state.drag = null;
    stage.classList.remove("is-panning");
    stage.style.cursor = "crosshair";
  }
}

function onWheel(event) {
  event.preventDefault();
}

function bindControls() {
  fileInput.addEventListener("change", (event) => loadFiles(event.target.files));

  for (const eventName of ["dragenter", "dragover"]) {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.add("is-dragging");
    });
  }

  for (const eventName of ["dragleave", "drop"]) {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.remove("is-dragging");
    });
  }

  dropZone.addEventListener("drop", (event) => loadFiles(event.dataTransfer.files));

  for (const key of ["pores", "redness", "oiliness", "texture", "age"]) {
    controls[key].addEventListener("input", () => {
      state.skin[key] = Number(controls[key].value);
      outputs[key].textContent = controls[key].value;
      state.skinCacheKey = "";
      debouncedRender();
    });
  }

  controls.tone.addEventListener("change", () => {
    state.skin.tone = controls.tone.value;
    state.skinCacheKey = "";
    requestRender();
  });

  controls.opacity.addEventListener("input", () => {
    const layer = selectedLayer();
    outputs.opacity.textContent = controls.opacity.value;
    if (layer) {
      layer.opacity = opacityFromLevel(Number(controls.opacity.value));
      debouncedRender();
    }
  });

  controls.density.addEventListener("input", () => {
    const layer = selectedLayer();
    outputs.density.textContent = controls.density.value;
    if (layer) {
      layer.density = densityFromLevel(Number(controls.density.value));
      debouncedRender();
    }
  });

  for (const key of ["bleed", "reaction", "swelling", "poreReveal", "distortion", "fade"]) {
    controls[key].addEventListener("input", () => {
      const layer = selectedLayer();
      outputs[key].textContent = controls[key].value;
      if (layer) {
        layer[key] = levelToNorm(Number(controls[key].value));
        debouncedRender();
      }
    });
  }

  actionButtons.duplicate.addEventListener("click", duplicateSelected);
  actionButtons.delete.addEventListener("click", deleteSelected);
  actionButtons.flipX.addEventListener("click", () => {
    const layer = selectedLayer();
    if (layer) {
      layer.flipX = !layer.flipX;
      requestRender();
    }
  });
  actionButtons.flipY.addEventListener("click", () => {
    const layer = selectedLayer();
    if (layer) {
      layer.flipY = !layer.flipY;
      requestRender();
    }
  });
  actionButtons.exportTransparent.addEventListener("click", exportTransparent);
  actionButtons.exportFull.addEventListener("click", exportFullMockup);
  actionButtons.demo.addEventListener("click", loadDemoArtwork);

  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerup", onPointerUp);
  stage.addEventListener("pointercancel", onPointerUp);
  stage.addEventListener("wheel", onWheel, { passive: false });

  window.addEventListener("keydown", (event) => {
    const tag = document.activeElement?.tagName?.toLowerCase();
    if (tag === "input" || tag === "select") {
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      deleteSelected();
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d") {
      event.preventDefault();
      duplicateSelected();
    } else if (event.key === "0") {
      fitView();
    }
  });

  window.addEventListener("resize", resizeCanvas);
}

function boot() {
  bindControls();
  resizeCanvas();
  fitView();
  syncUi();
}

boot();
