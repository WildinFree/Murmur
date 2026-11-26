// Shared Offline M3 Expressive UI Core (Google Material Symbols Rounded + 22 Morph Shapes + Wavy Tracks)
// Loaded directly by classic MV3 content scripts and extension pages.

(() => {
  if (globalThis.MurmurUiCore) return;

  // Official Google Material Symbols Rounded vector paths (viewBox="0 -960 960 960", 100% offline).
  const ICON_PATHS = {
    play: '<path d="M320-258v-450q0-14 9-22t21-8q4 0 8 1t8 3l354 226q7 5 10.5 11t3.5 14q0 8-3.5 14T720-458L366-232q-4 2-8 3t-8 1q-12 0-21-8t-9-22Z"/>',
    pause: '<path d="M615-200q-24.75 0-42.37-17.63Q555-235.25 555-260v-440q0-24.75 17.63-42.38Q590.25-760 615-760h55q24.75 0 42.38 17.62Q730-724.75 730-700v440q0 24.75-17.62 42.37Q694.75-200 670-200h-55Zm-325 0q-24.75 0-42.37-17.63Q230-235.25 230-260v-440q0-24.75 17.63-42.38Q265.25-760 290-760h55q24.75 0 42.38 17.62Q405-724.75 405-700v440q0 24.75-17.62 42.37Q369.75-200 345-200h-55Z"/>',
    stop: '<path d="M240-300v-360q0-24.75 17.63-42.38Q275.25-720 300-720h360q24.75 0 42.38 17.62Q720-684.75 720-660v360q0 24.75-17.62 42.37Q684.75-240 660-240H300q-24.75 0-42.37-17.63Q240-275.25 240-300Z"/>',
    prev: '<path d="M220-270v-420q0-13 8.5-21.5T250-720q13 0 21.5 8.5T280-690v420q0 13-8.5 21.5T250-240q-13 0-21.5-8.5T220-270Zm473-3L430-455q-7-5-10-11.5t-3-13.5q0-7 3-13.5t10-11.5l263-182q4-3 8-4.5t9-1.5q12 0 21 8t9 22v366q0 14-9 22t-21 8q-5 0-9-1.5t-8-4.5Z"/>',
    next: '<path d="M680-270v-420q0-13 8.5-21.5T710-720q13 0 21.5 8.5T740-690v420q0 13-8.5 21.5T710-240q-13 0-21.5-8.5T680-270Zm-460-27v-366q0-14 9-22t21-8q5 0 9 1.5t8 4.5l263 182q7 5 10 11.5t3 13.5q0 7-3 13.5T530-455L267-273q-4 3-8 4.5t-9 1.5q-12 0-21-8t-9-22Z"/>',
    region: '<path d="M260-260h103q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H230q-12.75 0-21.37-8.63Q200-217.25 200-230v-133q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v103Zm0-440v103q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63-8.5-8.62-8.5-21.37v-133q0-12.75 8.63-21.38Q217.25-760 230-760h133q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H260Zm440 0H597q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h133q12.75 0 21.38 8.62Q760-742.75 760-730v133q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63-8.5-8.62-8.5-21.37v-103Zm0 500H590q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h110v-110q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v110h110q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H760v110q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63Q700-77.25 700-90v-110Z"/>',
    preview: '<path d="M780-481q0-94-52.5-169T590-759q-12-5-17-16t0-22q5-12 17.5-16.5t25.5.5q101 41 162.5 131T840-481q0 111-61.5 201T616-149q-13 5-25.5.5T573-165q-5-11 0-22t17-16q85-34 137.5-109T780-481ZM280-360H150q-13 0-21.5-8.5T120-390v-180q0-13 8.5-21.5T150-600h130l149-149q14-14 32.5-6.5T480-728v496q0 20-18.5 27.5T429-211L280-360Zm380-120q0 52-26 94t-73 64q-8 4-14.5-1t-6.5-13v-289q0-8 6.5-13t14.5-1q47 22 73 65t26 94Z"/>',
    volumeOff: '<path d="M280-360H150q-13 0-21.5-8.5T120-390v-180q0-13 8.5-21.5T150-600h130l149-149q14-14 32.5-6.5T480-728v496q0 20-18.5 27.5T429-211L280-360Zm380-78-68 68q-9 9-21 9t-21-9q-9-9-9-21t9-21l68-68-68-68q-9-9-9-21t9-21q9-9 21-9t21 9l68 68 68-68q9-9 21-9t21 9q9 9 9 21t-9 21l-68 68 68 68q9 9 9 21t-9 21q-9 9-21 9t-21-9l-68-68Z"/>',
    settings: '<path d="M421-80q-14 0-25-9t-13-23l-15-94q-19-7-40-19t-37-25l-86 40q-14 6-28 1.5T155-226L97-330q-8-13-4.5-27t15.5-23l80-59q-2-9-2.5-20.5T185-480q0-9 .5-20.5T188-521l-80-59q-12-9-15.5-23t4.5-27l58-104q8-13 22-17.5t28 1.5l86 40q16-13 37-25t40-18l15-95q2-14 13-23t25-9h118q14 0 25 9t13 23l15 94q19 7 40.5 18.5T669-710l86-40q14-6 27.5-1.5T804-734l59 104q8 13 4.5 27.5T852-580l-80 57q2 10 2.5 21.5t.5 21.5q0 10-.5 21t-2.5 21l80 58q12 8 15.5 22.5T863-330l-58 104q-8 13-22 17.5t-28-1.5l-86-40q-16 13-36.5 25.5T592-206l-15 94q-2 14-13 23t-25 9H421Zm15-60h88l14-112q33-8 62.5-25t53.5-41l106 46 40-72-94-69q4-17 6.5-33.5T715-480q0-17-2-33.5t-7-33.5l94-69-40-72-106 46q-23-26-52-43.5T538-708l-14-112h-88l-14 112q-34 7-63.5 24T306-642l-106-46-40 72 94 69q-4 17-6.5 33.5T245-480q0 17 2.5 33.5T254-413l-94 69 40 72 106-46q24 24 53.5 41t62.5 25l14 112Zm44-210q54 0 92-38t38-92q0-54-38-92t-92-38q-54 0-92 38t-38 92q0 54 38 92t92 38Zm0-130Z"/>',
    back: '<path d="m274-450 227 227q9 9 9 21t-9 21q-9 9-21 9t-21-9L181-459q-5-5-7-10t-2-11q0-6 2-11t7-10l278-278q9-9 21-9t21 9q9 9 9 21t-9 21L274-510h496q13 0 21.5 8.5T800-480q0 13-8.5 21.5T770-450H274Z"/>',
    speed: '<path d="M473.5-303.5Q517-305 537-336l179-280q7-11-1.5-19.5T695-637L418-456q-30 20-32 64t21 67q23 23 66.5 21.5ZM478-799q45 0 94.5 12t97.5 39q11 7 15 19.31 4 12.31-4 23.5t-20.5 12.69Q648-691 636-697q-41-22-83.5-32T478-739q-140.48 0-239.24 100.22Q140-538.57 140-396.02 140-351 152.5-305q12.5 46 35.5 85h579q22-36 35-84t13-94q0-35-9-75.5T776-551q-7-11-5.5-24t12.5-20q10.64-8 23.32-4T825-583q23 45 35.5 89.5T875-404q2 60-12 113t-41 98q-12 23-25.5 28t-33.5 5H192q-17 0-33.5-8.5T134-193q-26-48-40-97.5T80-396q0-83 31.5-156.5t85.5-128Q251-735 323.68-767T478-799Zm-9 331Z"/>',
    check: '<path d="m378-332 363-363q9-9 21.5-9t21.5 9q9 9 9 21.5t-9 21.5L399-267q-9 9-21 9t-21-9L175-449q-9-9-8.5-21.5T176-492q9-9 21.5-9t21.5 9l159 160Z"/>',
    chevronDown: '<path d="M469-358q-5-2-10-7L261-563q-9-9-8.5-21.5T262-606q9-9 21.5-9t21.5 9l175 176 176-176q9-9 21-8.5t21 9.5q9 9 9 21.5t-9 21.5L501-365q-5 5-10 7t-11 2q-6 0-11-2Z"/>',
    warning: '<path d="M92-120q-9 0-15.5-4T66-135q-4-7-4.5-14.5T66-165l388-670q5-8 11.5-11.5T480-850q8 0 14.5 3.5T506-835l388 670q5 8 4.5 15.5T894-135q-4 7-10.5 11t-15.5 4H92Zm52-60h672L480-760 144-180Zm361.5-65.5Q514-254 514-267t-8.5-21.5Q497-297 484-297t-21.5 8.5Q454-280 454-267t8.5 21.5Q471-237 484-237t21.5-8.5Zm0-111Q514-365 514-378v-164q0-13-8.5-21.5T484-572q-13 0-21.5 8.5T454-542v164q0 13 8.5 21.5T484-348q13 0 21.5-8.5ZM480-470Z"/>',
  };

  function iconSvg(name, size = 18) {
    const body = ICON_PATHS[name] || "";
    return `<svg width="${size}" height="${size}" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true" style="display:block;flex:none">${body}</svg>`;
  }

  // ==========================================================================
  // 22-SHAPE MATERIAL 3 VECTOR LIBRARY (72-ray closed quadratic curves)
  // ==========================================================================
  const RAY_COUNT = 72;

  function samplePolarShape(radiusFn) {
    const arr = new Float32Array(RAY_COUNT);
    for (let i = 0; i < RAY_COUNT; i++) {
      arr[i] = radiusFn((i / RAY_COUNT) * Math.PI * 2);
    }
    return arr;
  }

  function regularVerts(sides, r, angleOffset = -Math.PI / 2) {
    const pts = [];
    for (let i = 0; i < sides; i++) {
      const a = angleOffset + (i / sides) * Math.PI * 2;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    return pts;
  }

  function samplePolygonRadii(vertices, smoothPasses = 4) {
    let radii = new Float32Array(RAY_COUNT);
    const n = vertices.length;
    for (let i = 0; i < RAY_COUNT; i++) {
      const theta = (i / RAY_COUNT) * Math.PI * 2;
      const dx = Math.cos(theta);
      const dy = Math.sin(theta);
      let bestT = 40;
      for (let k = 0; k < n; k++) {
        const [x1, y1] = vertices[k];
        const [x2, y2] = vertices[(k + 1) % n];
        const ex = x2 - x1;
        const ey = y2 - y1;
        const denom = dx * ey - dy * ex;
        if (Math.abs(denom) < 1e-6) continue;
        const t = (x1 * ey - y1 * ex) / denom;
        const u = (x1 * dy - y1 * dx) / denom;
        if (t > 0 && u >= -1e-4 && u <= 1 + 1e-4) {
          bestT = t;
          break;
        }
      }
      radii[i] = bestT;
    }
    for (let pass = 0; pass < smoothPasses; pass++) {
      const next = new Float32Array(RAY_COUNT);
      for (let i = 0; i < RAY_COUNT; i++) {
        const prev = radii[(i - 1 + RAY_COUNT) % RAY_COUNT];
        const curr = radii[i];
        const fwd = radii[(i + 1) % RAY_COUNT];
        next[i] = prev * 0.24 + curr * 0.52 + fwd * 0.24;
      }
      radii = next;
    }
    return radii;
  }

  function buildArchVerts() {
    const pts = [[-36, 38], [36, 38]];
    for (let i = 0; i <= 12; i++) {
      const a = (i / 12) * Math.PI;
      pts.push([36 * Math.cos(a), -2 - 39 * Math.sin(a)]);
    }
    return pts;
  }

  function buildFanVerts() {
    const pts = [[-28, 32], [-28, -32]];
    for (let i = 0; i <= 12; i++) {
      const a = -Math.PI / 2 + (i / 12) * (Math.PI / 2);
      pts.push([-28 + 66 * Math.cos(a), 32 + 66 * Math.sin(a)]);
    }
    return pts;
  }

  function buildSemiVerts() {
    const pts = [[-43, 22], [43, 22]];
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI;
      pts.push([43 * Math.cos(a), 22 - 48 * Math.sin(a)]);
    }
    return pts;
  }

  const M3_SHAPES = {
    circle: samplePolarShape(() => 43.5),
    squircle: samplePolarShape((t) => 42.0 / Math.pow(Math.pow(Math.abs(Math.cos(t)), 3.6) + Math.pow(Math.abs(Math.sin(t)), 3.6), 1 / 3.6)),
    slanted: samplePolygonRadii([[-32, -34], [42, -34], [32, 34], [-42, 34]], 5),
    arch: samplePolygonRadii(buildArchVerts(), 4),
    semicircle: samplePolygonRadii(buildSemiVerts(), 4),
    fan: samplePolygonRadii(buildFanVerts(), 4),
    ovalTilt: samplePolarShape((t) => 39.5 + 5.6 * Math.cos(2 * (t - 0.72))),
    triangle: samplePolygonRadii(regularVerts(3, 45, -Math.PI / 2), 6),
    triangleBun: samplePolarShape((t) => 38.8 + 5.8 * Math.cos(3 * (t + Math.PI / 2))),
    gem: samplePolygonRadii([[0, -45], [35, 0], [0, 45], [-35, 0]], 6),
    pillHex: samplePolygonRadii([[-22, -34], [22, -34], [45, 0], [22, 34], [-22, 34], [-45, 0]], 5),
    pentagon: samplePolygonRadii(regularVerts(5, 44.5, -Math.PI / 2), 4),
    hexagon: samplePolygonRadii(regularVerts(6, 44, -Math.PI / 2), 4),
    flower4: samplePolarShape((t) => 39.6 + 4.9 * Math.cos(4 * t)),
    clover4: samplePolarShape((t) => 39.0 + 5.6 * Math.cos(4 * (t - Math.PI / 4))),
    puffy4: samplePolarShape((t) => 38.0 + 6.2 * Math.pow(Math.cos(2 * t), 2) - 1.2 * Math.cos(4 * t)),
    softShield5: samplePolarShape((t) => 41.2 + 3.4 * Math.cos(5 * (t + Math.PI / 10))),
    cookie6: samplePolarShape((t) => 41.0 + 3.5 * Math.cos(6 * t)),
    cookie7: samplePolarShape((t) => 41.4 + 2.9 * Math.cos(7 * t)),
    cookie9: samplePolarShape((t) => 41.8 + 2.5 * Math.cos(9 * t)),
    peanutTwin: samplePolarShape((t) => 39.0 - 4.8 * Math.cos(2 * t) - 2.4 * Math.cos(4 * t)),
    heart: samplePolygonRadii(
      [
        [0, -22], [14, -36], [32, -34], [42, -16], [34, 8], [16, 26],
        [0, 42], [-16, 26], [-34, 8], [-42, -16], [-32, -34], [-14, -36],
      ],
      5
    ),
  };

  const EXPRESSIVE_PLAY_SHAPES = [
    "cookie9", "clover4", "flower4", "pentagon", "hexagon", "gem",
    "triangleBun", "cookie6", "cookie7", "softShield5", "arch", "squircle",
    "peanutTwin", "heart", "pillHex",
  ];

  const EXPRESSIVE_HOVER_SHAPES = [
    "squircle", "slanted", "arch", "ovalTilt", "triangle", "triangleBun",
    "fan", "gem", "pillHex", "pentagon", "hexagon", "flower4", "clover4",
    "softShield5", "cookie6", "cookie7", "cookie9", "peanutTwin", "heart",
  ];

  function pickRandomShape(pool, excludeName) {
    const candidates = pool.filter((s) => s !== excludeName);
    return candidates[Math.floor(Math.random() * candidates.length)] || pool[0];
  }

  function buildBlendedShapePath(radiiA, radiiB, t = 1, cx = 50, cy = 50) {
    const pts = [];
    for (let i = 0; i < RAY_COUNT; i++) {
      const theta = (i / RAY_COUNT) * Math.PI * 2;
      const r = radiiA[i] + (radiiB[i] - radiiA[i]) * t;
      pts.push({ x: cx + r * Math.cos(theta), y: cy + r * Math.sin(theta) });
    }
    const cmds = [];
    const midX = (pts[RAY_COUNT - 1].x + pts[0].x) / 2;
    const midY = (pts[RAY_COUNT - 1].y + pts[0].y) / 2;
    cmds.push(`M${midX.toFixed(2)},${midY.toFixed(2)}`);
    for (let i = 0; i < RAY_COUNT; i++) {
      const p0 = pts[i];
      const p1 = pts[(i + 1) % RAY_COUNT];
      const nx = (p0.x + p1.x) / 2;
      const ny = (p0.y + p1.y) / 2;
      cmds.push(`Q${p0.x.toFixed(2)},${p0.y.toFixed(2)} ${nx.toFixed(2)},${ny.toFixed(2)}`);
    }
    return `${cmds.join(" ")} Z`;
  }

  function morphShapeSvg(shapeName = "circle", className = "m-morph-svg") {
    const radii = M3_SHAPES[shapeName] || M3_SHAPES.circle;
    return `<svg class="${className}" viewBox="0 0 100 100" aria-hidden="true"><path d="${buildBlendedShapePath(radii, radii, 1)}" fill="currentColor"/></svg>`;
  }

  function splitSwatchSvg(c1, c2, c3, size = 28) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true" style="display:block;flex:none">
      <path d="M16 1 A15 15 0 0 0 16 31 Z" fill="${c1}"/>
      <path d="M16 1 A15 15 0 0 1 31 16 L16 16 Z" fill="${c2}"/>
      <path d="M16 16 L31 16 A15 15 0 0 1 16 31 Z" fill="${c3}"/>
      <circle cx="16" cy="16" r="14.5" fill="none" stroke="currentColor" stroke-opacity="0.18" stroke-width="1"/>
    </svg>`;
  }

  function buildWavySliderGeometry(width, height, progress01, phaseRad, amplitude) {
    const padX = 5;
    const clamped = Math.max(0.06, Math.min(0.95, progress01));
    const midY = height / 2;
    const usable = width - padX * 2;
    const thumbX = padX + usable * clamped;
    const activeEndX = Math.max(padX + 4, thumbX - 6.5);
    const inactiveStartX = Math.min(width - padX - 4, thumbX + 6.5);

    const step = 2.5;
    const wavelength = 24;
    const k = (Math.PI * 2) / wavelength;
    const seg = [];
    const activeSpan = activeEndX - padX;
    for (let x = padX; x <= activeEndX; x += step) {
      const edgeDist = Math.min(x - padX, activeEndX - x);
      const envelope = Math.min(1, edgeDist / 5);
      const y = midY + amplitude * envelope * Math.sin(x * k - phaseRad);
      seg.push(`${x === padX ? "M" : "L"}${x.toFixed(1)},${y.toFixed(2)}`);
    }
    if (activeSpan > 1) {
      seg.push(`L${activeEndX.toFixed(1)},${midY.toFixed(2)}`);
    }

    const inactivePath = `M${inactiveStartX.toFixed(1)},${midY.toFixed(2)} L${(width - padX).toFixed(1)},${midY.toFixed(2)}`;
    return { activePath: seg.join(" "), inactivePath, thumbX, endX: width - padX, midY };
  }

  function buildWavyRingGeometry(cx, cy, radius, progress01, phaseRad, amplitude) {
    const startAngle = -Math.PI / 2;
    const clamped = Math.max(0.1, Math.min(0.92, progress01));
    const endAngle = startAngle + clamped * Math.PI * 2 - 0.16;
    const steps = 48;
    const waves = 8;
    const activePts = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const angle = startAngle + u * (endAngle - startAngle);
      const env = Math.pow(Math.sin(u * Math.PI), 0.75);
      const r = radius + amplitude * env * Math.sin(waves * angle - phaseRad);
      const x = cx + r * Math.cos(angle);
      const y = cy + r * Math.sin(angle);
      activePts.push(`${i === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`);
    }
    const restStart = endAngle + 0.24;
    const restEnd = startAngle + Math.PI * 2 - 0.16;
    const rx1 = (cx + radius * Math.cos(restStart)).toFixed(2);
    const ry1 = (cy + radius * Math.sin(restStart)).toFixed(2);
    const rx2 = (cx + radius * Math.cos(restEnd)).toFixed(2);
    const ry2 = (cy + radius * Math.sin(restEnd)).toFixed(2);
    const largeArc = restEnd - restStart > Math.PI ? 1 : 0;
    const inactivePath = `M${rx1},${ry1} A${radius},${radius} 0 ${largeArc} 1 ${rx2},${ry2}`;
    return { activePath: activePts.join(" "), inactivePath };
  }

  // Shared 60fps polar shape morph animator controller (used across popup and content UI)
  function createShapeAnimator(reducedMotionQuery) {
    const activeMorphs = new Map();

    function morphTo(targetElOrId, targetShapeName, durationMs = 260) {
      const host = typeof targetElOrId === "string" ? document.getElementById(targetElOrId) : targetElOrId;
      if (!host) return false;
      const pathEl = host.querySelector("path");
      if (!pathEl) return false;

      const prev = activeMorphs.get(host);
      if (host.dataset.shape === targetShapeName && (!prev || !prev.startTime)) {
        return false;
      }

      const targetRadii = M3_SHAPES[targetShapeName] || M3_SHAPES.circle;
      const startRadii = prev
        ? new Float32Array(prev.currentRadii)
        : (M3_SHAPES[host.dataset.shape || "circle"] || M3_SHAPES.circle);
      host.dataset.shape = targetShapeName;

      if (reducedMotionQuery?.matches || durationMs <= 1) {
        pathEl.setAttribute("d", buildBlendedShapePath(targetRadii, targetRadii, 1));
        activeMorphs.set(host, { currentRadii: targetRadii, startTime: 0, pathEl });
        return false;
      }

      activeMorphs.set(host, {
        startRadii,
        targetRadii,
        currentRadii: new Float32Array(startRadii),
        startTime: performance.now(),
        duration: durationMs,
        pathEl,
      });
      return true;
    }

    function step(now) {
      let anyActive = false;
      for (const m of activeMorphs.values()) {
        if (!m.pathEl || !m.targetRadii || !m.startTime) continue;
        const rawT = Math.min(1, (now - m.startTime) / m.duration);
        const easeT = 1 - Math.pow(1 - rawT, 3);
        for (let i = 0; i < m.currentRadii.length; i++) {
          m.currentRadii[i] = m.startRadii[i] + (m.targetRadii[i] - m.startRadii[i]) * easeT;
        }
        m.pathEl.setAttribute("d", buildBlendedShapePath(m.currentRadii, m.currentRadii, 1));
        if (rawT >= 1) {
          m.startTime = 0;
        } else {
          anyActive = true;
        }
      }
      return anyActive;
    }

    return { morphTo, step };
  }

  function ensureSliderDom(host, w, h, stroke) {
    if (host.dataset.svgReady === "1") {
      return {
        inactive: host.querySelector(".w-inactive"),
        endDot: host.querySelector(".w-dot"),
        active: host.querySelector(".w-active"),
        thumb: host.querySelector(".w-thumb"),
      };
    }
    host.dataset.svgReady = "1";
    host.innerHTML = `<svg viewBox="0 0 ${w} ${h}" height="${h}" aria-hidden="true">
      <path class="w-inactive" fill="none" stroke="currentColor" stroke-opacity="0.24" stroke-width="${stroke}" stroke-linecap="round"/>
      <circle class="w-dot" r="2" fill="currentColor" fill-opacity="0.48"/>
      <path class="w-active" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>
      <rect class="w-thumb" width="4" height="16" rx="2" fill="currentColor"/>
    </svg>`;
    return {
      inactive: host.querySelector(".w-inactive"),
      endDot: host.querySelector(".w-dot"),
      active: host.querySelector(".w-active"),
      thumb: host.querySelector(".w-thumb"),
    };
  }

  function updateWavySliderEl(host, w, h, stroke, ratio, phase, amp) {
    if (!host) return;
    const refs = ensureSliderDom(host, w, h, stroke);
    const g = buildWavySliderGeometry(w, h, ratio, phase, amp);
    refs.inactive.setAttribute("d", g.inactivePath);
    refs.endDot.setAttribute("cx", g.endX.toFixed(1));
    refs.endDot.setAttribute("cy", g.midY.toFixed(1));
    refs.active.setAttribute("d", g.activePath);
    refs.thumb.setAttribute("x", (g.thumbX - 2).toFixed(1));
    refs.thumb.setAttribute("y", (g.midY - 8).toFixed(1));
  }

  function updateOrbRingEl(ringSvg, ratio, phase, amp) {
    if (!ringSvg) return;
    if (ringSvg.dataset.svgReady !== "1") {
      ringSvg.dataset.svgReady = "1";
      ringSvg.innerHTML = `
        <path class="w-ring-inactive" fill="none" stroke="currentColor" stroke-opacity="0.22" stroke-width="2.5" stroke-linecap="round"/>
        <path class="w-ring-active" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      `;
    }
    const rg = buildWavyRingGeometry(29, 29, 23, ratio, phase * 0.72, amp * 0.48);
    ringSvg.querySelector(".w-ring-inactive").setAttribute("d", rg.inactivePath);
    ringSvg.querySelector(".w-ring-active").setAttribute("d", rg.activePath);
  }

  const LANGUAGE_DISPLAY_NAMES = Object.freeze({
    en: "English",
    hi: "Hindi",
    es: "Spanish",
    fr: "French",
    it: "Italian",
    pt: "Portuguese",
    ja: "Japanese",
    zh: "Chinese",
    custom: "Custom",
  });

  const VOICES_META = Object.freeze([
    { id: "af_heart", name: "Heart", lang: "en", language: "English", meta: "US · Female", sample: "Warm balanced cadence for long-form articles" },
    { id: "af_alloy", name: "Alloy", lang: "en", language: "English", meta: "US · Female", sample: "Clear versatile tone with smooth natural flow" },
    { id: "af_aoede", name: "Aoede", lang: "en", language: "English", meta: "US · Female", sample: "Melodic expressive voice great for storytelling" },
    { id: "af_bella", name: "Bella", lang: "en", language: "English", meta: "US · Female", sample: "Crisp editorial pacing and clear articulation" },
    { id: "af_jessica", name: "Jessica", lang: "en", language: "English", meta: "US · Female", sample: "Bright conversational clarity for everyday reading" },
    { id: "af_kore", name: "Kore", lang: "en", language: "English", meta: "US · Female", sample: "Poised resonant delivery with clean diction" },
    { id: "af_nicole", name: "Nicole", lang: "en", language: "English", meta: "US · Female", sample: "Soft calm whisper-light narration" },
    { id: "af_nova", name: "Nova", lang: "en", language: "English", meta: "US · Female", sample: "Modern upbeat voice for news and blogs" },
    { id: "af_river", name: "River", lang: "en", language: "English", meta: "US · Female", sample: "Relaxed fluid cadence for effortless listening" },
    { id: "af_sarah", name: "Sarah", lang: "en", language: "English", meta: "US · Female", sample: "Direct clear voice for documentation" },
    { id: "af_sky", name: "Sky", lang: "en", language: "English", meta: "US · Female", sample: "Light airy inflection with gentle warmth" },
    { id: "am_adam", name: "Adam", lang: "en", language: "English", meta: "US · Male", sample: "Grounded deep cadence for technical reading" },
    { id: "am_echo", name: "Echo", lang: "en", language: "English", meta: "US · Male", sample: "Smooth resonant tone with steady rhythm" },
    { id: "am_eric", name: "Eric", lang: "en", language: "English", meta: "US · Male", sample: "Measured articulate narration for essays" },
    { id: "am_fenrir", name: "Fenrir", lang: "en", language: "English", meta: "US · Male", sample: "Bold expressive voice with rich presence" },
    { id: "am_liam", name: "Liam", lang: "en", language: "English", meta: "US · Male", sample: "Warm approachable cadence for long reads" },
    { id: "am_michael", name: "Michael", lang: "en", language: "English", meta: "US · Male", sample: "Steady conversational newsreader delivery" },
    { id: "am_onyx", name: "Onyx", lang: "en", language: "English", meta: "US · Male", sample: "Deep authoritative studio-grade timbre" },
    { id: "am_puck", name: "Puck", lang: "en", language: "English", meta: "US · Male", sample: "Nimble lively delivery with crisp emphasis" },
    { id: "am_santa", name: "Santa", lang: "en", language: "English", meta: "US · Male", sample: "Jovial warm storytelling baritone" },
    { id: "bf_alice", name: "Alice", lang: "en", language: "English", meta: "UK · Female", sample: "Polished crisp British voice for journalism" },
    { id: "bf_emma", name: "Emma", lang: "en", language: "English", meta: "UK · Female", sample: "Clean Southern British essay cadence" },
    { id: "bf_isabella", name: "Isabella", lang: "en", language: "English", meta: "UK · Female", sample: "Warm refined British narration tone" },
    { id: "bf_lily", name: "Lily", lang: "en", language: "English", meta: "UK · Female", sample: "Bright delicate British reading delivery" },
    { id: "bm_daniel", name: "Daniel", lang: "en", language: "English", meta: "UK · Male", sample: "Clear poised British broadcast delivery" },
    { id: "bm_fable", name: "Fable", lang: "en", language: "English", meta: "UK · Male", sample: "Expressive theatrical British storytelling voice" },
    { id: "bm_george", name: "George", lang: "en", language: "English", meta: "UK · Male", sample: "Measured formal British prose tone" },
    { id: "bm_lewis", name: "Lewis", lang: "en", language: "English", meta: "UK · Male", sample: "Calm thoughtful British academic cadence" },
    { id: "hf_alpha", name: "Alpha", lang: "hi", language: "Hindi", meta: "HI · Female", sample: "स्पष्ट और संतुलित हिंदी व अंग्रेज़ी पठन" },
    { id: "hf_beta", name: "Beta", lang: "hi", language: "Hindi", meta: "HI · Female", sample: "सहज और मधुर वाचन लंबे लेखों के लिए" },
    { id: "hm_omega", name: "Omega", lang: "hi", language: "Hindi", meta: "HI · Male", sample: "गंभीर और स्थिर हिंदी समाचार शैली" },
    { id: "hm_psi", name: "Psi", lang: "hi", language: "Hindi", meta: "HI · Male", sample: "तेज़ और स्पष्ट संवाद वाचन शैली" },
    { id: "ef_dora", name: "Dora", lang: "es", language: "Spanish", meta: "ES · Female", sample: "Voz clara y natural para leer artículos completos" },
    { id: "ff_siwis", name: "Siwis", lang: "fr", language: "French", meta: "FR · Female", sample: "Voix française fluide et posée pour la lecture" },
    { id: "im_nicola", name: "Nicola", lang: "it", language: "Italian", meta: "IT · Male", sample: "Voce italiana chiara ed equilibrata" },
    { id: "pf_dora", name: "Dora", lang: "pt", language: "Portuguese", meta: "PT · Female", sample: "Voz brasileira natural e expressiva para leitura" },
  ]);

  const PALETTES_META = Object.freeze([
    { id: "expressive-lilac", label: "Expressive Lilac", s: ["#523b8a", "#d4bffc", "#f6a3ff"] },
    { id: "acid-lime", label: "Verde Lime", s: ["#3f5d00", "#d8f66e", "#9b92fa"] },
    { id: "cobalt", label: "Odette Cobalt", s: ["#1545c4", "#d6e2ff", "#ff6e54"] },
    { id: "sky-cyan", label: "Sky & Periwinkle", s: ["#006fa3", "#68d2ff", "#9997ff"] },
    { id: "emerald-mint", label: "Forest Mint", s: ["#0d5e35", "#80eca3", "#8381ff"] },
    { id: "bubblegum", label: "Bubblegum Rose", s: ["#9c2752", "#ffb3c7", "#ff7e66"] },
    { id: "tangerine", label: "Bronze Saffron", s: ["#8e3c00", "#ffbe88", "#ffd454"] },
    { id: "monochrome", label: "Monochrome", s: ["#1a1a1d", "#d4d4da", "#868690"] },
  ]);

  const SPEED_OPTIONS = Object.freeze([0.8, 1, 1.25, 1.5, 1.75, 2]);

  globalThis.MurmurUiCore = {
    ICON_PATHS,
    iconSvg,
    M3_SHAPES,
    EXPRESSIVE_PLAY_SHAPES,
    EXPRESSIVE_HOVER_SHAPES,
    pickRandomShape,
    buildBlendedShapePath,
    morphShapeSvg,
    splitSwatchSvg,
    buildWavySliderGeometry,
    buildWavyRingGeometry,
    createShapeAnimator,
    updateWavySliderEl,
    updateOrbRingEl,
    LANGUAGE_DISPLAY_NAMES,
    VOICES_META,
    PALETTES_META,
    SPEED_OPTIONS,
  };
})();
