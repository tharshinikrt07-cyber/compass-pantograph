(() => {
  "use strict";

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");
  const coordsReadout = document.getElementById("coords-readout");
  const scaleSlider = document.getElementById("scale-slider");
  const scaleValue = document.getElementById("scale-value");
  const scaleDec = document.getElementById("scale-dec");
  const scaleInc = document.getElementById("scale-inc");
  const traceProgressEl = document.getElementById("trace-progress");
  const traceBarFillEl = document.getElementById("trace-bar-fill");
  const traceStatusEl = document.getElementById("trace-status");
  const traceResetBtn = document.getElementById("trace-reset-btn");
  const hudLevelEl = document.getElementById("hud-level");
  const hudLivesEl = document.getElementById("hud-lives");
  const hudScoreEl = document.getElementById("hud-score");
  const hudPressureEl = document.getElementById("hud-pressure");
  const hudProgressEl = document.getElementById("hud-progress");
  const levelTitleEl = document.getElementById("level-title");
  const victoryOverlayEl = document.getElementById("victory-overlay");
  const victoryBadgeEl = document.getElementById("victory-badge");
  const victoryTitleEl = document.getElementById("victory-title");
  const sumTraceEl = document.getElementById("sum-trace");
  const sumBonusEl = document.getElementById("sum-bonus");
  const sumTotalEl = document.getElementById("sum-total");
  const victoryNextBtn = document.getElementById("victory-next-btn");
  const gameoverOverlayEl = document.getElementById("gameover-overlay");
  const goLevelEl = document.getElementById("go-level");
  const goProgressEl = document.getElementById("go-progress");
  const goScoreEl = document.getElementById("go-score");
  const gameoverRestartBtn = document.getElementById("gameover-restart-btn");

  // Offscreen cache for the static antique cartographer table + sea chart
  const chartCache = document.createElement("canvas");
  const cctx = chartCache.getContext("2d");

  const state = {
    width: 0,
    height: 0,
    dpr: 1,
    time: 0,
    lastFrame: 0,
    pointer: {
      x: 0,
      y: 0,
      active: false,
    },
    trail: [],
    chartRect: { x: 0, y: 0, w: 0, h: 0 },
    compass: {
      angle: -Math.PI / 2,
      velocity: 0,
      targetAngle: -Math.PI / 2,
    },
    scaleRatio: 2.0,
    targetScaleRatio: 2.0,
    keys: new Set(),
    keyboardActive: false,
    manualCompassOffset: 0,
    stylusVel: { x: 0, y: 0 },
    trace: {
      waypoints: [],
      visitedCount: 0,
      completed: false,
    },
    pressure: {
      value: 100,
      display: 100,
      zone: "SAFE",
      depleted: false,
      prevStylus: null,
    },
    feedback: {
      message: "",
      timer: 0,
      type: "warn",
    },
    level: 1,
    score: 0,
    particles: [],
    storms: [],
    declinationOffset: 0,
    gameOver: false,
    criticalTimer: 0,
    lives: 3,
    hitCooldown: 0,
  };

  function loseLife(message) {
    if (state.gameOver || state.trace.completed || state.hitCooldown > 0) return;
    state.lives = Math.max(0, state.lives - 1);
    state.hitCooldown = 1.4;
    triggerErrorFeedback(`${message} \u2022 ${state.lives} ${state.lives === 1 ? "LIFE" : "LIVES"} LEFT`, "boundary");
    updateHUDStats();
    if (state.lives <= 0) {
      triggerGameOver("ALL LIVES LOST");
    }
  }

  function triggerGameOver(reason = "CRITICAL PRESSURE FAILURE") {
    if (state.gameOver) return;
    state.gameOver = true;
    playSfx("gameover");
    const badgeEl = gameoverOverlayEl.querySelector(".gameover-badge");
    if (badgeEl) badgeEl.textContent = reason;
    const total = state.trace.waypoints.length || 1;
    const pct = Math.round((state.trace.visitedCount / total) * 100);
    goLevelEl.textContent = String(state.level);
    goProgressEl.textContent = `${pct}%`;
    goScoreEl.textContent = String(state.score);
    gameoverOverlayEl.classList.remove("hidden");
  }

  function restartGame() {
    state.gameOver = false;
    state.criticalTimer = 0;
    state.lives = 3;
    state.hitCooldown = 0;
    state.level = 1;
    state.score = 0;
    state.trail.length = 0;
    state.pressure.value = 100;
    state.pressure.display = 100;
    state.pressure.depleted = false;
    state.pressure.zone = "SAFE";
    state.manualCompassOffset = 0;
    state.declinationOffset = 0;
    state.stylusVel.x = 0;
    state.stylusVel.y = 0;
    state.pointer.x = state.width * 0.5;
    state.pointer.y = state.height * 0.5;
    state.pointer.active = false;
    victoryOverlayEl.classList.add("hidden");
    gameoverOverlayEl.classList.add("hidden");
    initStorms();
    buildTraceWaypoints();
    updateHUDStats();
  }

  gameoverRestartBtn.addEventListener("click", restartGame);

  function initStorms() {
    const base = [
      { nx: 0.34, ny: 0.36, vx: 0.045, vy: 0.032, r: 72, strength: 0.85, phase: 0 },
      { nx: 0.68, ny: 0.62, vx: -0.038, vy: -0.041, r: 64, strength: -0.75, phase: Math.PI },
    ];
    if (state.level >= 2) {
      base.push({
        nx: 0.52,
        ny: 0.24,
        vx: 0.056,
        vy: -0.048,
        r: 78,
        strength: 1.05,
        phase: Math.PI * 0.5,
      });
    }
    state.storms = base;
  }

  function updateStorms(dt) {
    if (!state.storms.length) initStorms();
    const speedMult = state.level === 1 ? 0.75 : 1 + (state.level - 1) * 0.14;
    let totalDecl = 0;
    const c = state.chartRect;

    for (const s of state.storms) {
      s.nx += s.vx * speedMult * dt;
      s.ny += s.vy * speedMult * dt;
      s.phase += dt * 1.9;

      if (s.nx < 0.14 || s.nx > 0.86) s.vx *= -1;
      if (s.ny < 0.16 || s.ny > 0.84) s.vy *= -1;

      const sx = c.x + s.nx * c.w;
      const sy = c.y + s.ny * c.h;
      const dist = Math.hypot(state.pointer.x - sx, state.pointer.y - sy);
      if (dist < s.r + 36) {
        const influence = 1 - dist / (s.r + 36);
        totalDecl += s.strength * influence * Math.sin(s.phase * 0.7 + 0.6);
        if (state.pointer.active && state.feedback.timer <= 0.1) {
          triggerErrorFeedback("DECLINATION STORM \u2022 REPOSITION OR COUNTER (Q/E)", "trace");
        }
      }
    }
    state.declinationOffset += (totalDecl - state.declinationOffset) * Math.min(1, dt * 4);
  }

  function drawStorms() {
    const c = state.chartRect;
    for (const s of state.storms) {
      const sx = c.x + s.nx * c.w;
      const sy = c.y + s.ny * c.h;

      ctx.save();
      ctx.translate(sx, sy);

      const grad = ctx.createRadialGradient(0, 0, s.r * 0.1, 0, 0, s.r);
      grad.addColorStop(0, "rgba(68, 92, 138, 0.36)");
      grad.addColorStop(0.6, "rgba(92, 134, 188, 0.18)");
      grad.addColorStop(1, "rgba(92, 134, 188, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, s.r, 0, Math.PI * 2);
      ctx.fill();

      // Swirling magnetic contour arcs
      ctx.rotate(s.phase * 0.65);
      ctx.strokeStyle = "rgba(130, 198, 255, 0.42)";
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 3; i++) {
        const a0 = (i * Math.PI * 2) / 3;
        ctx.beginPath();
        ctx.arc(0, 0, s.r * (0.42 + i * 0.18), a0, a0 + Math.PI * 0.78);
        ctx.stroke();
      }

      ctx.font = '700 8px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = "rgba(210, 236, 255, 0.72)";
      ctx.textAlign = "center";
      ctx.fillText("MAG STORM", 0, 3);

      ctx.restore();
    }
  }

  function spawnVictoryBurst(cx, cy) {
    state.particles = [];
    const colors = ["#f2d68a", "#d9a441", "#57c7d4", "#5ee89c", "#fff4da"];
    for (let i = 0; i < 48; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 90 + Math.random() * 220;
      state.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 1.4 + Math.random() * 0.8,
        maxLife: 2.2,
        r: 2.5 + Math.random() * 3.5,
        color: colors[i % colors.length],
      });
    }
  }

  function updateAndDrawParticles(dt) {
    if (!state.particles.length) return;
    ctx.save();
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 120 * dt;
      p.life -= dt;
      if (p.life <= 0) {
        state.particles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function showVictoryOverlay(completedLevel, tracePts, bonusPts) {
    const isFinal = completedLevel >= 2;
    victoryTitleEl.textContent = isFinal ? "ALL LEVELS COMPLETE!" : `LEVEL ${completedLevel} COMPLETE!`;
    victoryBadgeEl.textContent = isFinal ? "MASTER CARTOGRAPHER" : "LEVEL 2 UNLOCKED";
    sumTraceEl.textContent = String(tracePts);
    sumBonusEl.textContent = `+${bonusPts}`;
    sumTotalEl.textContent = String(state.score);
    victoryNextBtn.textContent = isFinal ? "PLAY AGAIN" : "START LEVEL 2";
    victoryOverlayEl.classList.remove("hidden");
  }

  victoryNextBtn.addEventListener("click", () => {
    if (state.level > 2) {
      restartGame();
      return;
    }
    victoryOverlayEl.classList.add("hidden");
    state.trail.length = 0;
    state.pressure.value = 100;
    state.pressure.display = 100;
    state.pressure.depleted = false;
    initStorms();
    buildTraceWaypoints();
    updateHUDStats();
  });

  function updateHUDStats() {
    const total = state.trace.waypoints.length || 1;
    const pct = Math.round((state.trace.visitedCount / total) * 100);
    hudLevelEl.textContent = String(state.level);
    if (hudLivesEl) {
      hudLivesEl.textContent = state.lives > 0 ? "\u2764\uFE0F".repeat(state.lives) : "\u{1F5A4}";
    }
    hudScoreEl.textContent = String(state.score);
    hudProgressEl.textContent = `${pct}%`;

    const psi = Math.round(state.pressure.display);
    hudPressureEl.textContent = `${psi} PSI`;
    hudPressureEl.classList.remove("zone-safe", "zone-warning", "zone-critical");
    if (state.pressure.zone === "CRITICAL") hudPressureEl.classList.add("zone-critical");
    else if (state.pressure.zone === "WARNING") hudPressureEl.classList.add("zone-warning");
    else hudPressureEl.classList.add("zone-safe");
  }

  function triggerErrorFeedback(message, type = "error") {
    if (state.gameOver || state.trace.completed) return;
    if (state.feedback.timer <= 0.4) {
      playSfx("error");
    }
    state.feedback.message = message;
    state.feedback.type = type;
    state.feedback.timer = 1.6;
  }

  // Lightweight Web Audio API synthesizer (no external files)
  let audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
  }

  function playTone(freq, dur, type = "sine", vol = 0.06, delay = 0) {
    if (!audioCtx) return;
    const t0 = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function playSfx(kind, step = 0) {
    ensureAudio();
    if (!audioCtx) return;
    if (kind === "waypoint") {
      playTone(440 + step * 55, 0.16, "triangle", 0.07);
    } else if (kind === "error") {
      playTone(150, 0.14, "sawtooth", 0.03);
    } else if (kind === "victory") {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        playTone(f, 0.32, "triangle", 0.065, i * 0.08);
      });
    } else if (kind === "gameover") {
      [330, 261.63, 196].forEach((f, i) => {
        playTone(f, 0.35, "sawtooth", 0.04, i * 0.12);
      });
    }
  }

  window.addEventListener("pointerdown", ensureAudio, { once: true });
  window.addEventListener("keydown", ensureAudio, { once: true });

  function pointToSegmentDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function checkCollisions(stylusX, stylusY) {
    const c = state.chartRect;
    const margin = 12;

    // 1. Nautical chart boundary collision
    if (
      stylusX <= c.x + margin ||
      stylusX >= c.x + c.w - margin ||
      stylusY <= c.y + margin ||
      stylusY >= c.y + c.h - margin
    ) {
      if (state.pointer.active) loseLife("BOUNDARY HIT");
      else triggerErrorFeedback("BOUNDARY REACHED \u2022 KEEP STYLUS INSIDE CHART", "boundary");
      return;
    }

    // 2. Drawing wall collision
    const wall = getDrawingWallRect(c);
    if (
      stylusX >= wall.x - 8 &&
      stylusX <= wall.x + wall.w + 8 &&
      stylusY >= wall.y - 8 &&
      stylusY <= wall.y + wall.h + 8
    ) {
      if (state.pointer.active) loseLife("WALL COLLISION");
      else triggerErrorFeedback("WALL COLLISION \u2022 TRACE ON THE CHART, NOT THE WALL", "boundary");
      return;
    }

    // 3. Off-path blueprint tracing check
    const pts = state.trace.waypoints;
    if (state.pointer.active && !state.trace.completed && pts.length > 1 && state.trace.visitedCount > 0) {
      const prev = pts[state.trace.visitedCount - 1];
      const next = pts[state.trace.visitedCount];
      if (prev && next) {
        const dist = pointToSegmentDist(stylusX, stylusY, prev.x, prev.y, next.x, next.y);
        if (dist > 68) {
          loseLife("OFF TRACE PATH");
        }
      }
    }
  }

  function drawFeedbackBanner() {
    if (state.feedback.timer <= 0 || !state.feedback.message) return;
    const alpha = Math.min(1, state.feedback.timer / 0.45);
    const cx = state.width * 0.5;
    const y = 66;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '700 11px "Segoe UI", system-ui, sans-serif';
    const textW = ctx.measureText(state.feedback.message).width;
    const padX = 16;
    const boxW = textW + padX * 2;
    const boxH = 30;

    ctx.fillStyle = state.feedback.type === "boundary" ? "rgba(138, 32, 24, 0.92)" : "rgba(148, 86, 18, 0.92)";
    ctx.beginPath();
    ctx.roundRect(cx - boxW * 0.5, y - boxH * 0.5, boxW, boxH, 999);
    ctx.fill();

    ctx.strokeStyle = state.feedback.type === "boundary" ? "#ff8a7a" : "#ffd26a";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = "#fff6e5";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(state.feedback.message, cx, y + 0.5);
    ctx.restore();
  }

  function buildTraceWaypoints() {
    const cx = state.width * 0.5;
    const cy = state.height * 0.5;
    const baseR = Math.min(state.width, state.height) * 0.19;
    const isL1 = state.level === 1;
    const isL2 = state.level === 2;
    const count = isL1 ? 4 : isL2 ? 7 : Math.min(9, 5 + state.level);
    const startAngle = isL1 ? -Math.PI * 0.75 : -Math.PI / 2;
    const pts = [];
    for (let i = 0; i < count; i++) {
      const a = startAngle + (i * Math.PI * 2) / count;
      // Level 2+ alternates inner and outer radii for challenging star-like blueprint tracing
      const r = isL1 ? baseR : baseR * (i % 2 === 0 ? 1.16 : 0.74);
      pts.push({
        x: cx + Math.cos(a) * r,
        y: cy + Math.sin(a) * r,
        nx: Math.cos(a),
        ny: Math.sin(a),
        visited: false,
      });
    }
    state.trace.waypoints = pts;
    state.trace.visitedCount = 0;
    state.trace.completed = false;
    if (levelTitleEl) {
      levelTitleEl.textContent = isL1
        ? "LEVEL 1 \u2022 CALM SEAS"
        : isL2
        ? "LEVEL 2 \u2022 STORM FRONT"
        : `LEVEL ${state.level} \u2022 ${count}-NODE CHART`;
    }
    updateTraceHUD();
  }

  function updateTraceHUD() {
    const total = state.trace.waypoints.length || 1;
    const done = state.trace.visitedCount;
    const pct = Math.round((done / total) * 100);
    traceProgressEl.textContent = `${pct}%`;
    traceBarFillEl.style.width = `${pct}%`;
    if (state.trace.completed) {
      traceStatusEl.textContent = "Blueprint traced onto wall!";
    } else {
      traceStatusEl.textContent = `Next: Waypoint ${done + 1} of ${total}`;
    }
  }

  function checkTraceProgress(stylusX, stylusY) {
    if (state.trace.completed || !state.trace.waypoints.length) return;
    const nextIdx = state.trace.visitedCount;
    const wp = state.trace.waypoints[nextIdx];
    if (!wp) return;
    const dist = Math.hypot(stylusX - wp.x, stylusY - wp.y);
    const hitRadius = state.level === 1 ? 30 : 24;
    if (dist <= hitRadius) {
      wp.visited = true;
      state.trace.visitedCount += 1;
      state.score += 100 * state.level;
      if (state.trace.visitedCount >= state.trace.waypoints.length) {
        state.trace.completed = true;
        const completedLevel = state.level;
        const tracePts = state.trace.waypoints.length * 100 * completedLevel;
        const pressureBonus = Math.round(state.pressure.value * 2);
        state.score += pressureBonus;
        state.level += 1;
        playSfx("victory");
        spawnVictoryBurst(state.width * 0.5, state.height * 0.5);
        showVictoryOverlay(completedLevel, tracePts, pressureBonus);
      } else {
        playSfx("waypoint", state.trace.visitedCount);
      }
      updateTraceHUD();
      updateHUDStats();
    }
  }

  function drawTraceTargetOnChart() {
    const pts = state.trace.waypoints;
    if (!pts.length) return;

    ctx.save();
    // Dashed blueprint guide outline
    ctx.strokeStyle = "rgba(217, 164, 65, 0.55)";
    ctx.lineWidth = 1.8;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    pts.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);

    // Solid traced segments
    if (state.trace.visitedCount > 1) {
      ctx.strokeStyle = "rgba(87, 199, 212, 0.9)";
      ctx.lineWidth = 3;
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (let i = 0; i < state.trace.visitedCount; i++) {
        const p = pts[i];
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      if (state.trace.completed) ctx.closePath();
      ctx.stroke();
    }

    // Waypoint markers
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const isNext = !state.trace.completed && i === state.trace.visitedCount;
      if (isNext) {
        const pulse = 1 + Math.sin(state.time * 6) * 0.28;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 13 * pulse, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(217, 164, 65, 0.25)";
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, isNext ? 8 : 6, 0, Math.PI * 2);
      ctx.fillStyle = p.visited ? "#57c7d4" : isNext ? "#f5d37a" : "rgba(44, 28, 12, 0.72)";
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = p.visited ? "#0b2e4d" : "#f5d37a";
      ctx.stroke();

      ctx.font = '700 9px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = p.visited || isNext ? "#1a110b" : "#f5d37a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), p.x, p.y);
    }
    ctx.restore();
  }

  traceResetBtn.addEventListener("click", () => {
    state.trail.length = 0;
    buildTraceWaypoints();
  });

  function setTargetScale(val) {
    const clamped = Math.min(3.0, Math.max(0.5, Math.round(val * 20) / 20));
    state.targetScaleRatio = clamped;
    scaleSlider.value = clamped.toFixed(2);
    scaleValue.textContent = `${clamped.toFixed(1)}\u00D7`;
  }

  scaleSlider.addEventListener("input", (e) => {
    setTargetScale(parseFloat(e.target.value));
  });
  scaleDec.addEventListener("click", () => {
    setTargetScale(state.targetScaleRatio - 0.25);
  });
  scaleInc.addEventListener("click", () => {
    setTargetScale(state.targetScaleRatio + 0.25);
  });

  function resize() {
    const rect = canvas.getBoundingClientRect();
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = Math.max(1, Math.floor(rect.width));
    state.height = Math.max(1, Math.floor(rect.height));

    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

    chartCache.width = canvas.width;
    chartCache.height = canvas.height;
    cctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

    const padX = Math.max(20, Math.min(48, state.width * 0.04));
    const padY = Math.max(52, Math.min(64, state.height * 0.08));
    state.chartRect = {
      x: padX,
      y: padY,
      w: Math.max(100, state.width - padX * 2),
      h: Math.max(100, state.height - padY * 2),
    };

    buildChartCache();

    if (!state.pointer.active) {
      state.pointer.x = state.width * 0.5;
      state.pointer.y = state.height * 0.5;
    }

    buildTraceWaypoints();
  }

  function updateCoordsReadout() {
    const dx = Math.round(state.pointer.x - state.width * 0.5);
    const dy = Math.round(state.height * 0.5 - state.pointer.y);
    const deg = ((Math.round((Math.atan2(state.pointer.x - state.width * 0.5, state.height * 0.5 - state.pointer.y) * 180) / Math.PI) % 360) + 360) % 360;
    coordsReadout.textContent = `X: ${dx} \u00A0 Y: ${dy} \u00A0 HDG: ${String(deg).padStart(3, "0")}\u00B0`;
  }

  function updatePointer(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    state.pointer.x = clientX - rect.left;
    state.pointer.y = clientY - rect.top;
    state.pointer.active = true;
    state.keyboardActive = false;
    updateCoordsReadout();
  }

  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
      e.preventDefault();
    }
    state.keys.add(key);

    if (key === "c") {
      state.trail.length = 0;
    } else if (key === "r") {
      state.pointer.x = state.width * 0.5;
      state.pointer.y = state.height * 0.5;
      state.stylusVel.x = 0;
      state.stylusVel.y = 0;
      state.manualCompassOffset = 0;
      state.keyboardActive = false;
      state.pointer.active = false;
      setTargetScale(2.0);
      state.trail.length = 0;
    } else if (key === "=" || key === "+") {
      setTargetScale(state.targetScaleRatio + 0.15);
    } else if (key === "-" || key === "_") {
      setTargetScale(state.targetScaleRatio - 0.15);
    }
  });

  window.addEventListener("keyup", (e) => {
    state.keys.delete(e.key.toLowerCase());
  });

  window.addEventListener("blur", () => {
    state.keys.clear();
  });

  function updateKeyboardControls(dt) {
    let ix = 0;
    let iy = 0;
    if (state.keys.has("arrowleft") || state.keys.has("a")) ix -= 1;
    if (state.keys.has("arrowright") || state.keys.has("d")) ix += 1;
    if (state.keys.has("arrowup") || state.keys.has("w")) iy -= 1;
    if (state.keys.has("arrowdown") || state.keys.has("s")) iy += 1;

    if (ix !== 0 || iy !== 0) {
      const len = Math.hypot(ix, iy);
      ix /= len;
      iy /= len;
      state.keyboardActive = true;
      state.pointer.active = true;
    }

    const accel = 1400;
    const drag = 7.5;
    state.stylusVel.x += ix * accel * dt;
    state.stylusVel.y += iy * accel * dt;
    state.stylusVel.x *= Math.exp(-drag * dt);
    state.stylusVel.y *= Math.exp(-drag * dt);

    if (state.keyboardActive) {
      const pad = 42;
      const moveFactor = state.pressure.depleted ? 0.2 : 1;
      state.pointer.x = Math.min(state.width - pad, Math.max(pad, state.pointer.x + state.stylusVel.x * dt * moveFactor));
      state.pointer.y = Math.min(state.height - pad, Math.max(pad, state.pointer.y + state.stylusVel.y * dt * moveFactor));
      updateCoordsReadout();
    }

    // Smooth Q/E or [/] manual azimuth rotation
    const rotSpeed = 2.1;
    if (state.keys.has("q") || state.keys.has("[")) {
      state.manualCompassOffset -= rotSpeed * dt;
    }
    if (state.keys.has("e") || state.keys.has("]")) {
      state.manualCompassOffset += rotSpeed * dt;
    }
  }

  window.addEventListener("resize", resize);
  canvas.addEventListener("pointermove", (e) => updatePointer(e.clientX, e.clientY));
  canvas.addEventListener("pointerdown", (e) => updatePointer(e.clientX, e.clientY));
  canvas.addEventListener("pointerleave", () => {
    state.pointer.active = false;
  });

  // Deterministic pseudo-random helper for stable wood grain / soundings / speckles
  function seededRandom(seed) {
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
  }

  function drawCartographerTable() {
    const { width, height } = state;
    const rand = seededRandom(1742);

    // Base walnut wood gradient
    const woodGrad = cctx.createLinearGradient(0, 0, width, height);
    woodGrad.addColorStop(0, "#2f1e13");
    woodGrad.addColorStop(0.5, "#24160e");
    woodGrad.addColorStop(1, "#180f09");
    cctx.fillStyle = woodGrad;
    cctx.fillRect(0, 0, width, height);

    // Horizontal wood plank seams
    const plankH = 72;
    for (let y = 0; y < height; y += plankH) {
      cctx.fillStyle = `rgba(0, 0, 0, ${0.08 + rand() * 0.08})`;
      cctx.fillRect(0, y, width, plankH);

      cctx.strokeStyle = "rgba(10, 6, 3, 0.55)";
      cctx.lineWidth = 1.5;
      cctx.beginPath();
      cctx.moveTo(0, y);
      cctx.lineTo(width, y);
      cctx.stroke();

      cctx.strokeStyle = "rgba(120, 82, 50, 0.14)";
      cctx.lineWidth = 1;
      cctx.beginPath();
      cctx.moveTo(0, y + 1.5);
      cctx.lineTo(width, y + 1.5);
      cctx.stroke();
    }

    // Subtle wood grain fibers
    for (let i = 0; i < 160; i++) {
      const gy = rand() * height;
      const amp = 1.5 + rand() * 3.5;
      const freq = 0.004 + rand() * 0.008;
      const phase = rand() * Math.PI * 2;
      cctx.strokeStyle =
        rand() > 0.5
          ? `rgba(110, 72, 42, ${0.05 + rand() * 0.08})`
          : `rgba(15, 8, 4, ${0.07 + rand() * 0.1})`;
      cctx.lineWidth = 0.8 + rand() * 1.4;
      cctx.beginPath();
      for (let x = 0; x <= width; x += 48) {
        const y = gy + Math.sin(x * freq + phase) * amp;
        if (x === 0) cctx.moveTo(x, y);
        else cctx.lineTo(x, y);
      }
      cctx.stroke();
    }
  }

  function tracePolygon(ctxRef, pts) {
    ctxRef.beginPath();
    pts.forEach(([x, y], i) => {
      if (i === 0) ctxRef.moveTo(x, y);
      else ctxRef.lineTo(x, y);
    });
    ctxRef.closePath();
  }

  function toChartPts(normPts, rect) {
    return normPts.map(([nx, ny]) => [rect.x + nx * rect.w, rect.y + ny * rect.h]);
  }

  function drawLandmass(normPts, rect, label, labelNorm) {
    const pts = toChartPts(normPts, rect);

    // Outer shallow bathymetry halo
    cctx.save();
    tracePolygon(cctx, pts);
    cctx.lineJoin = "round";
    cctx.lineWidth = 28;
    cctx.strokeStyle = "rgba(88, 134, 132, 0.16)";
    cctx.stroke();

    cctx.lineWidth = 14;
    cctx.strokeStyle = "rgba(112, 152, 140, 0.24)";
    cctx.stroke();

    // Landmass fill (aged parchment-olive)
    const landGrad = cctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
    landGrad.addColorStop(0, "#d7c39a");
    landGrad.addColorStop(1, "#bfa574");
    tracePolygon(cctx, pts);
    cctx.fillStyle = landGrad;
    cctx.fill();

    // Coastline ink stroke
    cctx.lineWidth = 1.6;
    cctx.strokeStyle = "rgba(58, 41, 24, 0.78)";
    cctx.stroke();

    // Inner topographic contour hint
    cctx.lineWidth = 0.8;
    cctx.strokeStyle = "rgba(82, 58, 34, 0.28)";
    cctx.setLineDash([4, 4]);
    cctx.save();
    tracePolygon(cctx, pts);
    cctx.clip();
    cctx.lineWidth = 14;
    cctx.stroke();
    cctx.restore();
    cctx.setLineDash([]);

    // Cartographic serif label
    if (label && labelNorm) {
      const lx = rect.x + labelNorm[0] * rect.w;
      const ly = rect.y + labelNorm[1] * rect.h;
      cctx.font = 'italic 600 12px Georgia, "Times New Roman", serif';
      cctx.fillStyle = "rgba(56, 39, 22, 0.72)";
      cctx.textAlign = "center";
      cctx.fillText(label, lx, ly);
    }

    cctx.restore();
  }

  function drawMiniCompass(cx, cy, r) {
    cctx.save();
    cctx.translate(cx, cy);

    // 16 rhumb lines radiating outward across chart clip
    cctx.strokeStyle = "rgba(74, 53, 30, 0.14)";
    cctx.lineWidth = 0.8;
    const maxLen = Math.max(state.width, state.height);
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8;
      cctx.beginPath();
      cctx.moveTo(Math.cos(a) * r * 0.4, Math.sin(a) * r * 0.4);
      cctx.lineTo(Math.cos(a) * maxLen, Math.sin(a) * maxLen);
      cctx.stroke();
    }

    // Double ring
    cctx.strokeStyle = "rgba(58, 41, 24, 0.55)";
    cctx.lineWidth = 1.2;
    cctx.beginPath();
    cctx.arc(0, 0, r, 0, Math.PI * 2);
    cctx.stroke();

    cctx.beginPath();
    cctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
    cctx.stroke();

    // 8-point star
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 - Math.PI / 2;
      const len = i % 2 === 0 ? r * 0.92 : r * 0.58;
      const side = r * 0.14;
      cctx.beginPath();
      cctx.moveTo(0, 0);
      cctx.lineTo(Math.cos(a - 0.35) * side, Math.sin(a - 0.35) * side);
      cctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      cctx.closePath();
      cctx.fillStyle = i % 2 === 0 ? "rgba(58, 41, 24, 0.72)" : "rgba(150, 108, 44, 0.55)";
      cctx.fill();

      cctx.beginPath();
      cctx.moveTo(0, 0);
      cctx.lineTo(Math.cos(a + 0.35) * side, Math.sin(a + 0.35) * side);
      cctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      cctx.closePath();
      cctx.fillStyle = "rgba(232, 212, 168, 0.78)";
      cctx.fill();
      cctx.strokeStyle = "rgba(58, 41, 24, 0.55)";
      cctx.lineWidth = 0.7;
      cctx.stroke();
    }

    cctx.font = '700 10px Georgia, "Times New Roman", serif';
    cctx.fillStyle = "rgba(58, 41, 24, 0.85)";
    cctx.textAlign = "center";
    cctx.textBaseline = "middle";
    cctx.fillText("N", 0, -r - 8);
    cctx.fillText("S", 0, r + 8);
    cctx.fillText("E", r + 9, 0);
    cctx.fillText("W", -r - 10, 0);

    cctx.restore();
  }

  function drawChartBorder(rect) {
    const { x, y, w, h } = rect;
    const band = 10;

    cctx.save();
    // Outer neatline
    cctx.strokeStyle = "#332212";
    cctx.lineWidth = 2;
    cctx.strokeRect(x, y, w, h);

    // Alternating degree ticks along top/bottom
    const stepX = Math.max(40, w / 16);
    for (let sx = x, i = 0; sx < x + w; sx += stepX, i++) {
      const segW = Math.min(stepX, x + w - sx);
      cctx.fillStyle = i % 2 === 0 ? "#3b2715" : "#e8d5ae";
      cctx.fillRect(sx, y, segW, band * 0.55);
      cctx.fillRect(sx, y + h - band * 0.55, segW, band * 0.55);
    }

    // Alternating degree ticks along left/right
    const stepY = Math.max(40, h / 10);
    for (let sy = y, i = 0; sy < y + h; sy += stepY, i++) {
      const segH = Math.min(stepY, y + h - sy);
      cctx.fillStyle = i % 2 === 0 ? "#3b2715" : "#e8d5ae";
      cctx.fillRect(x, sy, band * 0.55, segH);
      cctx.fillRect(x + w - band * 0.55, sy, band * 0.55, segH);
    }

    // Inner neatline
    cctx.strokeStyle = "#332212";
    cctx.lineWidth = 1.2;
    cctx.strokeRect(x + band * 0.55, y + band * 0.55, w - band * 1.1, h - band * 1.1);

    // Brass corner rivets on the wooden table
    const corners = [
      [x - 10, y - 10],
      [x + w + 10, y - 10],
      [x - 10, y + h + 10],
      [x + w + 10, y + h + 10],
    ];
    for (const [cx, cy] of corners) {
      cctx.beginPath();
      cctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
      const rg = cctx.createRadialGradient(cx - 1.2, cy - 1.2, 0.5, cx, cy, 4.5);
      rg.addColorStop(0, "#f2d282");
      rg.addColorStop(1, "#8c6120");
      cctx.fillStyle = rg;
      cctx.fill();
      cctx.strokeStyle = "#1c1208";
      cctx.lineWidth = 1;
      cctx.stroke();
    }

    cctx.restore();
  }

  function buildChartCache() {
    const rect = state.chartRect;
    const { x, y, w, h } = rect;
    const rand = seededRandom(1805);

    drawCartographerTable();

    // Drop shadow beneath parchment chart
    cctx.save();
    cctx.shadowColor = "rgba(0, 0, 0, 0.65)";
    cctx.shadowBlur = 24;
    cctx.shadowOffsetX = 0;
    cctx.shadowOffsetY = 8;
    cctx.fillStyle = "#e7d3aa";
    cctx.fillRect(x, y, w, h);
    cctx.restore();

    // Clip to chart area
    cctx.save();
    cctx.beginPath();
    cctx.rect(x, y, w, h);
    cctx.clip();

    // Ocean / aged parchment base
    const seaGrad = cctx.createRadialGradient(
      x + w * 0.5,
      y + h * 0.48,
      Math.min(w, h) * 0.08,
      x + w * 0.5,
      y + h * 0.5,
      Math.max(w, h) * 0.72
    );
    seaGrad.addColorStop(0, "#d8e1d9");
    seaGrad.addColorStop(0.55, "#b9cbc6");
    seaGrad.addColorStop(1, "#8fa8a8");
    cctx.fillStyle = seaGrad;
    cctx.fillRect(x, y, w, h);

    // Subtle antique parchment aging overlay
    const ageGrad = cctx.createRadialGradient(
      x + w * 0.5,
      y + h * 0.5,
      Math.min(w, h) * 0.2,
      x + w * 0.5,
      y + h * 0.5,
      Math.max(w, h) * 0.72
    );
    ageGrad.addColorStop(0, "rgba(235, 214, 170, 0.22)");
    ageGrad.addColorStop(1, "rgba(110, 78, 42, 0.34)");
    cctx.fillStyle = ageGrad;
    cctx.fillRect(x, y, w, h);

    // Subtle paper grain speckles
    for (let i = 0; i < 420; i++) {
      const px = x + rand() * w;
      const py = y + rand() * h;
      const r = 0.6 + rand() * 1.4;
      cctx.fillStyle =
        rand() > 0.5
          ? `rgba(92, 64, 34, ${0.03 + rand() * 0.05})`
          : `rgba(255, 244, 218, ${0.04 + rand() * 0.06})`;
      cctx.fillRect(px, py, r, r);
    }

    // Latitude / Longitude graticule
    const cols = 8;
    const rows = 5;
    cctx.strokeStyle = "rgba(48, 36, 22, 0.14)";
    cctx.lineWidth = 0.9;
    cctx.beginPath();
    for (let i = 1; i < cols; i++) {
      const gx = x + (w * i) / cols;
      cctx.moveTo(gx, y);
      cctx.lineTo(gx, y + h);
    }
    for (let j = 1; j < rows; j++) {
      const gy = y + (h * j) / rows;
      cctx.moveTo(x, gy);
      cctx.lineTo(x + w, gy);
    }
    cctx.stroke();

    // Stylized landmasses & islands
    drawLandmass(
      [
        [-0.02, -0.02],
        [0.24, -0.02],
        [0.28, 0.09],
        [0.21, 0.16],
        [0.22, 0.25],
        [0.14, 0.31],
        [0.11, 0.23],
        [0.05, 0.29],
        [-0.02, 0.26],
      ],
      rect,
      "NORTHERN REACH",
      [0.1, 0.13]
    );

    drawLandmass(
      [
        [0.74, 0.08],
        [0.88, 0.05],
        [0.95, 0.16],
        [0.91, 0.29],
        [0.81, 0.33],
        [0.76, 0.25],
        [0.69, 0.19],
      ],
      rect,
      "CAPE MERIDIAN",
      [0.83, 0.19]
    );

    drawLandmass(
      [
        [0.64, 0.72],
        [0.78, 0.68],
        [0.92, 0.74],
        [1.02, 0.66],
        [1.02, 1.02],
        [0.68, 1.02],
        [0.62, 0.88],
        [0.67, 0.79],
      ],
      rect,
      "SOUNDING BAY",
      [0.82, 0.85]
    );

    // Small archipelago islets
    drawLandmass(
      [
        [0.18, 0.72],
        [0.24, 0.69],
        [0.27, 0.75],
        [0.21, 0.8],
        [0.16, 0.77],
      ],
      rect,
      "",
      null
    );
    drawLandmass(
      [
        [0.29, 0.79],
        [0.33, 0.77],
        [0.35, 0.82],
        [0.3, 0.84],
      ],
      rect,
      "STAR ISLES",
      [0.26, 0.88]
    );

    // Secondary wind-rose compasses with rhumb lines
    drawMiniCompass(x + w * 0.24, y + h * 0.44, Math.min(w, h) * 0.065);
    drawMiniCompass(x + w * 0.76, y + h * 0.46, Math.min(w, h) * 0.055);

    // Sea labels
    cctx.save();
    cctx.font = 'italic 600 15px Georgia, "Times New Roman", serif';
    cctx.fillStyle = "rgba(44, 58, 58, 0.48)";
    cctx.textAlign = "center";
    cctx.fillText("M A R E   C O M P A S S U M", x + w * 0.5, y + h * 0.22);
    cctx.font = 'italic 500 12px Georgia, "Times New Roman", serif';
    cctx.fillText("GREAT SOUNDING CHANNEL", x + w * 0.5, y + h * 0.78);
    cctx.restore();

    // Dashed voyage route with waypoints
    const routePts = toChartPts(
      [
        [0.15, 0.3],
        [0.32, 0.38],
        [0.5, 0.5],
        [0.64, 0.42],
        [0.72, 0.26],
      ],
      rect
    );
    cctx.save();
    cctx.strokeStyle = "rgba(130, 56, 36, 0.58)";
    cctx.lineWidth = 1.6;
    cctx.setLineDash([6, 6]);
    cctx.beginPath();
    routePts.forEach(([rx, ry], i) => {
      if (i === 0) cctx.moveTo(rx, ry);
      else cctx.lineTo(rx, ry);
    });
    cctx.stroke();
    cctx.setLineDash([]);

    for (const [rx, ry] of routePts) {
      cctx.beginPath();
      cctx.arc(rx, ry, 3, 0, Math.PI * 2);
      cctx.fillStyle = "#8a3c28";
      cctx.fill();
    }
    cctx.restore();

    // Scattered fathom depth soundings
    cctx.save();
    cctx.font = '500 10px Georgia, "Times New Roman", serif';
    cctx.fillStyle = "rgba(38, 50, 48, 0.44)";
    cctx.textAlign = "center";
    for (let i = 0; i < 42; i++) {
      const sx = x + 36 + rand() * (w - 72);
      const sy = y + 36 + rand() * (h - 72);
      const depth = 12 + Math.floor(rand() * 88);
      cctx.fillText(String(depth), sx, sy);
    }
    cctx.restore();

    // Scale bar in bottom-left inside chart
    const sbX = x + 28;
    const sbY = y + h - 30;
    const sbW = 120;
    cctx.save();
    cctx.strokeStyle = "rgba(52, 36, 20, 0.78)";
    cctx.lineWidth = 1.2;
    cctx.strokeRect(sbX, sbY, sbW, 6);
    for (let i = 0; i < 4; i++) {
      cctx.fillStyle = i % 2 === 0 ? "rgba(52, 36, 20, 0.8)" : "rgba(235, 218, 178, 0.8)";
      cctx.fillRect(sbX + i * (sbW / 4), sbY, sbW / 4, 6);
    }
    cctx.font = '600 9px Georgia, "Times New Roman", serif';
    cctx.fillStyle = "rgba(52, 36, 20, 0.82)";
    cctx.textAlign = "center";
    cctx.fillText("NAUTICAL MILES", sbX + sbW * 0.5, sbY - 6);
    cctx.restore();

    // Subtle latitude/longitude labels along edges
    cctx.save();
    cctx.font = '600 9px Georgia, "Times New Roman", serif';
    cctx.fillStyle = "rgba(52, 36, 20, 0.65)";
    cctx.textAlign = "center";
    for (let i = 1; i < cols; i++) {
      const gx = x + (w * i) / cols;
      const deg = 20 + i * 5;
      cctx.fillText(`${deg}\u00B0W`, gx, y + 18);
    }
    cctx.textAlign = "left";
    for (let j = 1; j < rows; j++) {
      const gy = y + (h * j) / rows;
      const deg = 45 - j * 5;
      cctx.fillText(`${deg}\u00B0N`, x + 12, gy - 4);
    }
    cctx.restore();

    // End clip
    cctx.restore();

    // Draw chart border & brass rivets on top
    drawChartBorder(rect);

    // Draw pinned miniature engineering blueprint on top-right of chart
    drawMiniatureBlueprint(rect);

    // Draw large realistic drawing wall frame beside the pantograph
    drawDrawingWallFrame(rect);
  }

  function getDrawingWallRect(rect) {
    const wallW = Math.min(340, Math.max(190, rect.w * 0.27));
    const wallH = Math.min(rect.h * 0.62, 360);
    const wallX = rect.x + rect.w - wallW - 22;
    const wallY = rect.y + rect.h - wallH - 22;
    return { x: wallX, y: wallY, w: wallW, h: wallH };
  }

  function drawDrawingWallFrame(rect) {
    const w = getDrawingWallRect(rect);

    cctx.save();
    // Cast shadow onto parchment chart
    cctx.shadowColor = "rgba(12, 8, 4, 0.52)";
    cctx.shadowBlur = 20;
    cctx.shadowOffsetX = -4;
    cctx.shadowOffsetY = 8;

    // Dark walnut outer drafting wall frame
    const frameGrad = cctx.createLinearGradient(w.x, w.y, w.x + w.w, w.y + w.h);
    frameGrad.addColorStop(0, "#4a301c");
    frameGrad.addColorStop(0.5, "#332012");
    frameGrad.addColorStop(1, "#22150b");
    cctx.fillStyle = frameGrad;
    cctx.beginPath();
    cctx.roundRect(w.x, w.y, w.w, w.h, 6);
    cctx.fill();
    cctx.restore();

    // Frame outer trim
    cctx.strokeStyle = "#170e07";
    cctx.lineWidth = 2;
    cctx.beginPath();
    cctx.roundRect(w.x, w.y, w.w, w.h, 6);
    cctx.stroke();

    // Inner brass inlay strip
    cctx.strokeStyle = "rgba(217, 164, 65, 0.55)";
    cctx.lineWidth = 1.2;
    cctx.strokeRect(w.x + 8, w.y + 8, w.w - 16, w.h - 16);

    // Enlarged blueprint sheet background
    const bx = w.x + 12;
    const by = w.y + 12;
    const bw = w.w - 24;
    const bh = w.h - 24;

    const bpGrad = cctx.createLinearGradient(bx, by, bx + bw, by + bh);
    bpGrad.addColorStop(0, "#155185");
    bpGrad.addColorStop(0.6, "#0e3b63");
    bpGrad.addColorStop(1, "#092742");
    cctx.fillStyle = bpGrad;
    cctx.fillRect(bx, by, bw, bh);

    // Crisp engineering grid
    const minor = 16;
    const major = 64;
    cctx.lineWidth = 0.6;
    cctx.strokeStyle = "rgba(180, 224, 255, 0.13)";
    cctx.beginPath();
    for (let gx = bx + minor; gx < bx + bw; gx += minor) {
      cctx.moveTo(gx, by);
      cctx.lineTo(gx, by + bh);
    }
    for (let gy = by + minor; gy < by + bh; gy += minor) {
      cctx.moveTo(bx, gy);
      cctx.lineTo(bx + bw, gy);
    }
    cctx.stroke();

    cctx.lineWidth = 0.9;
    cctx.strokeStyle = "rgba(195, 232, 255, 0.24)";
    cctx.beginPath();
    for (let gx = bx + major; gx < bx + bw; gx += major) {
      cctx.moveTo(gx, by);
      cctx.lineTo(gx, by + bh);
    }
    for (let gy = by + major; gy < by + bh; gy += major) {
      cctx.moveTo(bx, gy);
      cctx.lineTo(bx + bw, gy);
    }
    cctx.stroke();

    // Double white border
    cctx.strokeStyle = "rgba(224, 244, 255, 0.85)";
    cctx.lineWidth = 1.4;
    cctx.strokeRect(bx + 6, by + 6, bw - 12, bh - 12);
    cctx.strokeStyle = "rgba(224, 244, 255, 0.35)";
    cctx.lineWidth = 0.8;
    cctx.strokeRect(bx + 10, by + 10, bw - 20, bh - 20);

    // Brass corner brackets
    const brackets = [
      [w.x + 6, w.y + 6],
      [w.x + w.w - 6, w.y + 6],
      [w.x + 6, w.y + w.h - 6],
      [w.x + w.w - 6, w.y + w.h - 6],
    ];
    for (const [cx, cy] of brackets) {
      cctx.beginPath();
      cctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
      const rg = cctx.createRadialGradient(cx - 1, cy - 1, 0.4, cx, cy, 3.5);
      rg.addColorStop(0, "#fae29e");
      rg.addColorStop(1, "#825518");
      cctx.fillStyle = rg;
      cctx.fill();
      cctx.strokeStyle = "#1a1006";
      cctx.lineWidth = 0.8;
      cctx.stroke();
    }

    // Header label (scale ratio updated live in drawEnlargedBlueprintLive)
    cctx.fillStyle = "rgba(224, 244, 255, 0.9)";
    cctx.font = '600 10px "Segoe UI", system-ui, sans-serif';
    cctx.textAlign = "left";
    cctx.fillText("DRAWING WALL \u2022 ENLARGED BLUEPRINT", bx + 16, by + 24);
  }

  function drawEnlargedBlueprintLive(rect) {
    const w = getDrawingWallRect(rect);
    const bx = w.x + 12;
    const by = w.y + 12;
    const bw = w.w - 24;
    const bh = w.h - 24;

    const cx = bx + bw * 0.5;
    const cy = by + bh * 0.52;
    const baseR = Math.min(bw, bh) * 0.26;
    const r = baseR * (0.62 + state.scaleRatio * 0.28);

    // Live scale ratio badge inside wall header
    ctx.save();
    ctx.fillStyle = "rgba(248, 220, 140, 0.92)";
    ctx.font = '600 9px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = "right";
    ctx.fillText(`SCALE ${state.scaleRatio.toFixed(1)}:1`, bx + bw - 16, by + 24);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(bx + 10, by + 30, bw - 20, bh - 44);
    ctx.clip();

    // Enlarged concentric reference rings
    ctx.strokeStyle = "rgba(224, 244, 255, 0.78)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(140, 210, 255, 0.5)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.65, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Enlarged inscribed hexagon & triangle
    ctx.strokeStyle = "rgba(224, 244, 255, 0.75)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - Math.PI / 6;
      const hx = cx + Math.cos(a) * r;
      const hy = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.stroke();

    ctx.strokeStyle = "rgba(140, 224, 255, 0.85)";
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3 - Math.PI / 2;
      const tx = cx + Math.cos(a) * r;
      const ty = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(tx, ty);
      else ctx.lineTo(tx, ty);
    }
    ctx.closePath();
    ctx.stroke();

    // Center crosshairs & rhumb diagonals
    ctx.strokeStyle = "rgba(224, 244, 255, 0.35)";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(cx - r * 1.25, cy);
    ctx.lineTo(cx + r * 1.25, cy);
    ctx.moveTo(cx, cy - r * 1.25);
    ctx.lineTo(cx, cy + r * 1.25);
    ctx.stroke();

    // Live azimuth vector synced with magnetic compass needle
    const vx = cx + Math.cos(state.compass.angle) * r;
    const vy = cy + Math.sin(state.compass.angle) * r;
    ctx.strokeStyle = "rgba(248, 220, 140, 0.9)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(vx, vy);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(vx, vy, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = "#f8dc8c";
    ctx.fill();

    // Live enlarged stylus echo trail
    if (state.trail.length > 1) {
      const mapCx = state.width * 0.5;
      const mapCy = state.height * 0.5;
      const scale = 0.26 * state.scaleRatio;
      ctx.strokeStyle = "rgba(130, 232, 255, 0.72)";
      ctx.lineWidth = 1.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (let i = 0; i < state.trail.length; i++) {
        const pt = state.trail[i];
        const px = cx + (pt.x - mapCx) * scale;
        const py = cy + (pt.y - mapCy) * scale;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawMiniatureBlueprint(rect) {
    const bpW = Math.min(200, Math.max(132, rect.w * 0.2));
    const bpH = Math.round(bpW * 0.68);
    const bpX = rect.x + rect.w - bpW - 24;
    const bpY = rect.y + 22;

    cctx.save();
    cctx.translate(bpX + bpW * 0.5, bpY + bpH * 0.5);
    cctx.rotate(0.045);
    cctx.translate(-bpW * 0.5, -bpH * 0.5);

    // Soft cast shadow on parchment
    cctx.save();
    cctx.shadowColor = "rgba(10, 12, 18, 0.5)";
    cctx.shadowBlur = 14;
    cctx.shadowOffsetX = 3;
    cctx.shadowOffsetY = 6;
    cctx.fillStyle = "#0e3a61";
    cctx.fillRect(0, 0, bpW, bpH);
    cctx.restore();

    // Prussian-blue blueprint base gradient
    const bgGrad = cctx.createLinearGradient(0, 0, bpW, bpH);
    bgGrad.addColorStop(0, "#124978");
    bgGrad.addColorStop(1, "#0b2e4d");
    cctx.fillStyle = bgGrad;
    cctx.fillRect(0, 0, bpW, bpH);

    // Fine engineering grid
    const step = 12;
    cctx.strokeStyle = "rgba(180, 224, 255, 0.14)";
    cctx.lineWidth = 0.6;
    cctx.beginPath();
    for (let gx = step; gx < bpW; gx += step) {
      cctx.moveTo(gx, 0);
      cctx.lineTo(gx, bpH);
    }
    for (let gy = step; gy < bpH; gy += step) {
      cctx.moveTo(0, gy);
      cctx.lineTo(bpW, gy);
    }
    cctx.stroke();

    // Double white drafting border
    cctx.strokeStyle = "rgba(224, 244, 255, 0.8)";
    cctx.lineWidth = 1.2;
    cctx.strokeRect(5, 5, bpW - 10, bpH - 10);
    cctx.strokeStyle = "rgba(224, 244, 255, 0.38)";
    cctx.lineWidth = 0.7;
    cctx.strokeRect(8, 8, bpW - 16, bpH - 16);

    // Left diagram: Concentric circles + inscribed hexagon & triangle
    const gcx = bpW * 0.32;
    const gcy = bpH * 0.46;
    const gr = Math.min(bpW, bpH) * 0.27;

    cctx.strokeStyle = "rgba(224, 244, 255, 0.78)";
    cctx.lineWidth = 0.9;
    cctx.beginPath();
    cctx.arc(gcx, gcy, gr, 0, Math.PI * 2);
    cctx.stroke();

    cctx.strokeStyle = "rgba(140, 210, 255, 0.55)";
    cctx.setLineDash([2.5, 2.5]);
    cctx.beginPath();
    cctx.arc(gcx, gcy, gr * 0.62, 0, Math.PI * 2);
    cctx.stroke();
    cctx.setLineDash([]);

    // Inscribed hexagon
    cctx.strokeStyle = "rgba(224, 244, 255, 0.82)";
    cctx.lineWidth = 0.85;
    cctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - Math.PI / 6;
      const hx = gcx + Math.cos(a) * gr;
      const hy = gcy + Math.sin(a) * gr;
      if (i === 0) cctx.moveTo(hx, hy);
      else cctx.lineTo(hx, hy);
    }
    cctx.closePath();
    cctx.stroke();

    // Inscribed triangle
    cctx.strokeStyle = "rgba(140, 224, 255, 0.9)";
    cctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3 - Math.PI / 2;
      const tx = gcx + Math.cos(a) * gr;
      const ty = gcy + Math.sin(a) * gr;
      if (i === 0) cctx.moveTo(tx, ty);
      else cctx.lineTo(tx, ty);
    }
    cctx.closePath();
    cctx.stroke();

    // Center crosshairs
    cctx.strokeStyle = "rgba(224, 244, 255, 0.45)";
    cctx.lineWidth = 0.6;
    cctx.beginPath();
    cctx.moveTo(gcx - gr * 1.2, gcy);
    cctx.lineTo(gcx + gr * 1.2, gcy);
    cctx.moveTo(gcx, gcy - gr * 1.2);
    cctx.lineTo(gcx, gcy + gr * 1.2);
    cctx.stroke();

    // Right diagram: Navigation pattern (square, rhumb rays & bearing arc)
    const rx = bpW * 0.56;
    const ry = bpH * 0.2;
    const rw = bpW * 0.34;
    const rh = bpH * 0.48;

    cctx.strokeStyle = "rgba(224, 244, 255, 0.72)";
    cctx.lineWidth = 0.85;
    cctx.strokeRect(rx, ry, rw, rh);

    // Rhumb diagonals
    cctx.strokeStyle = "rgba(140, 210, 255, 0.48)";
    cctx.beginPath();
    cctx.moveTo(rx, ry);
    cctx.lineTo(rx + rw, ry + rh);
    cctx.moveTo(rx + rw, ry);
    cctx.lineTo(rx, ry + rh);
    cctx.stroke();

    // Bearing arc & vector arrow
    const vcx = rx + rw * 0.5;
    const vcy = ry + rh * 0.5;
    cctx.strokeStyle = "rgba(245, 222, 160, 0.82)";
    cctx.lineWidth = 0.9;
    cctx.beginPath();
    cctx.arc(vcx, vcy, Math.min(rw, rh) * 0.34, -Math.PI * 0.85, -Math.PI * 0.15);
    cctx.stroke();

    cctx.strokeStyle = "rgba(224, 244, 255, 0.92)";
    cctx.beginPath();
    cctx.moveTo(vcx, vcy);
    cctx.lineTo(vcx + rw * 0.34, vcy - rh * 0.34);
    cctx.stroke();

    // Title block at bottom
    cctx.fillStyle = "rgba(224, 244, 255, 0.85)";
    cctx.font = '600 7px "Segoe UI", system-ui, sans-serif';
    cctx.textAlign = "left";
    cctx.fillText("FIG. IV \u2022 NAV & GEOMETRY SPEC", 13, bpH - 13);

    // Two tiny brass pushpins holding the blueprint
    const pins = [
      [14, 12],
      [bpW - 14, 12],
    ];
    for (const [px, py] of pins) {
      cctx.beginPath();
      cctx.arc(px, py, 3.2, 0, Math.PI * 2);
      const pg = cctx.createRadialGradient(px - 1, py - 1, 0.4, px, py, 3.2);
      pg.addColorStop(0, "#fae09c");
      pg.addColorStop(1, "#8a5c18");
      cctx.fillStyle = pg;
      cctx.fill();
      cctx.strokeStyle = "#1b1206";
      cctx.lineWidth = 0.7;
      cctx.stroke();
    }

    cctx.restore();
  }

  function normalizeAngleDiff(target, current) {
    let diff = (target - current) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
  }

  function updateCompass(dt) {
    const cx = state.width * 0.5;
    const cy = state.height * 0.5;

    if (state.pointer.active) {
      state.compass.targetAngle =
        Math.atan2(state.pointer.y - cy, state.pointer.x - cx) +
        state.manualCompassOffset +
        state.declinationOffset;
    } else {
      // Gentle magnetic drift around North when idle
      state.compass.targetAngle =
        -Math.PI / 2 +
        Math.sin(state.time * 0.65) * 0.22 +
        Math.sin(state.time * 1.4) * 0.05 +
        state.manualCompassOffset +
        state.declinationOffset;
    }

    // Spring-damped magnetic needle physics for smooth rotation & settle
    const diff = normalizeAngleDiff(state.compass.targetAngle, state.compass.angle);
    const stiffness = 18;
    const damping = 5.6;
    const accel = diff * stiffness - state.compass.velocity * damping;
    state.compass.velocity += accel * dt;
    state.compass.angle += state.compass.velocity * dt;
  }

  function drawAzimuthCompass(cx, cy, radius) {
    const bezelOuter = radius * 1.04;
    const dialR = radius * 0.92;

    ctx.save();
    ctx.translate(cx, cy);

    // Cast shadow on chart parchment
    ctx.save();
    ctx.shadowColor = "rgba(18, 10, 4, 0.42)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetX = 4;
    ctx.shadowOffsetY = 8;
    ctx.beginPath();
    ctx.arc(0, 0, bezelOuter, 0, Math.PI * 2);
    ctx.fillStyle = "#3a2612";
    ctx.fill();
    ctx.restore();

    // Brushed brass outer bezel
    const bezelGrad = ctx.createLinearGradient(-bezelOuter, -bezelOuter, bezelOuter, bezelOuter);
    bezelGrad.addColorStop(0, "#f2d68a");
    bezelGrad.addColorStop(0.28, "#b8842e");
    bezelGrad.addColorStop(0.55, "#e6c36c");
    bezelGrad.addColorStop(0.82, "#7d5318");
    bezelGrad.addColorStop(1, "#c79438");
    ctx.beginPath();
    ctx.arc(0, 0, bezelOuter, 0, Math.PI * 2);
    ctx.fillStyle = bezelGrad;
    ctx.fill();

    // Outer engraved bezel rim
    ctx.strokeStyle = "rgba(38, 22, 8, 0.72)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Inner recessed ring
    ctx.beginPath();
    ctx.arc(0, 0, dialR + 4, 0, Math.PI * 2);
    ctx.fillStyle = "#2b1b0c";
    ctx.fill();

    // Ivory parchment azimuth dial face
    const dialGrad = ctx.createRadialGradient(-dialR * 0.2, -dialR * 0.2, dialR * 0.08, 0, 0, dialR);
    dialGrad.addColorStop(0, "#f7eed6");
    dialGrad.addColorStop(0.75, "#e9d9b4");
    dialGrad.addColorStop(1, "#cbb382");
    ctx.beginPath();
    ctx.arc(0, 0, dialR, 0, Math.PI * 2);
    ctx.fillStyle = dialGrad;
    ctx.fill();

    // Concentric guide rings
    ctx.strokeStyle = "rgba(58, 40, 20, 0.55)";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(0, 0, dialR * 0.96, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(58, 40, 20, 0.35)";
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(0, 0, dialR * 0.82, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, dialR * 0.64, 0, Math.PI * 2);
    ctx.stroke();

    // Full 360° degree ticks & azimuth numerals
    for (let d = 0; d < 360; d += 2) {
      const a = ((d - 90) * Math.PI) / 180;
      const is30 = d % 30 === 0;
      const is10 = d % 10 === 0;
      const is5 = d % 5 === 0;
      const outer = dialR * 0.96;
      const inner = is30
        ? dialR * 0.84
        : is10
        ? dialR * 0.87
        : is5
        ? dialR * 0.9
        : dialR * 0.925;

      ctx.strokeStyle = is30
        ? "rgba(44, 28, 12, 0.9)"
        : is10
        ? "rgba(44, 28, 12, 0.65)"
        : "rgba(58, 40, 20, 0.38)";
      ctx.lineWidth = is30 ? 1.8 : is10 ? 1.2 : 0.8;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
      ctx.stroke();

      if (is30 && d % 90 !== 0) {
        const tx = Math.cos(a) * (dialR * 0.74);
        const ty = Math.sin(a) * (dialR * 0.74);
        ctx.save();
        ctx.translate(tx, ty);
        ctx.rotate(a + Math.PI / 2);
        ctx.font = `600 ${Math.max(8, Math.round(dialR * 0.068))}px Georgia, "Times New Roman", serif`;
        ctx.fillStyle = "rgba(44, 28, 12, 0.82)";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(d), 0, 0);
        ctx.restore();
      }
    }

    // Center 8-point mariner's star rose
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 - Math.PI / 2;
      const isCard = i % 2 === 0;
      const len = isCard ? dialR * 0.62 : dialR * 0.44;
      const side = dialR * 0.11;

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a - 0.38) * side, Math.sin(a - 0.38) * side);
      ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      ctx.closePath();
      ctx.fillStyle = isCard ? "#2f2114" : "#8f6524";
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a + 0.38) * side, Math.sin(a + 0.38) * side);
      ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      ctx.closePath();
      ctx.fillStyle = isCard ? "#f1e2be" : "#e3c992";
      ctx.fill();
      ctx.strokeStyle = "rgba(44, 28, 12, 0.55)";
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }

    // Cardinal & intercardinal labels
    const cardinals = [
      { label: "N", angle: -Math.PI / 2, color: "#9c2d1f", size: 0.125 },
      { label: "E", angle: 0, color: "#2c1e10", size: 0.1 },
      { label: "S", angle: Math.PI / 2, color: "#2c1e10", size: 0.1 },
      { label: "W", angle: Math.PI, color: "#2c1e10", size: 0.1 },
    ];
    for (const c of cardinals) {
      const r = dialR * 0.73;
      ctx.font = `700 ${Math.max(11, Math.round(dialR * c.size))}px Georgia, "Times New Roman", serif`;
      ctx.fillStyle = c.color;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(c.label, Math.cos(c.angle) * r, Math.sin(c.angle) * r);
    }

    const inters = [
      { label: "NE", angle: -Math.PI / 4 },
      { label: "SE", angle: Math.PI / 4 },
      { label: "SW", angle: (3 * Math.PI) / 4 },
      { label: "NW", angle: (-3 * Math.PI) / 4 },
    ];
    ctx.font = `600 ${Math.max(8, Math.round(dialR * 0.058))}px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = "rgba(58, 40, 20, 0.72)";
    for (const ic of inters) {
      const r = dialR * 0.53;
      ctx.fillText(ic.label, Math.cos(ic.angle) * r, Math.sin(ic.angle) * r);
    }

    // Fixed lubber line marker at top of bezel
    ctx.beginPath();
    ctx.moveTo(0, -dialR + 2);
    ctx.lineTo(-5, -bezelOuter + 2);
    ctx.lineTo(5, -bezelOuter + 2);
    ctx.closePath();
    ctx.fillStyle = "#9c2d1f";
    ctx.fill();

    // Smoothly rotating magnetic needle
    ctx.save();
    ctx.rotate(state.compass.angle);

    // Needle drop shadow
    ctx.save();
    ctx.translate(2, 4);
    ctx.beginPath();
    ctx.moveTo(dialR * 0.78, 0);
    ctx.lineTo(0, -dialR * 0.068);
    ctx.lineTo(-dialR * 0.58, 0);
    ctx.lineTo(0, dialR * 0.068);
    ctx.closePath();
    ctx.fillStyle = "rgba(24, 14, 6, 0.28)";
    ctx.fill();
    ctx.restore();

    // North (crimson) half
    ctx.beginPath();
    ctx.moveTo(dialR * 0.78, 0);
    ctx.lineTo(0, -dialR * 0.065);
    ctx.lineTo(0, dialR * 0.065);
    ctx.closePath();
    const northGrad = ctx.createLinearGradient(0, -dialR * 0.065, 0, dialR * 0.065);
    northGrad.addColorStop(0, "#c83b28");
    northGrad.addColorStop(0.5, "#9c2618");
    northGrad.addColorStop(1, "#6b170e");
    ctx.fillStyle = northGrad;
    ctx.fill();

    // South (blued steel / silver) half
    ctx.beginPath();
    ctx.moveTo(-dialR * 0.58, 0);
    ctx.lineTo(0, -dialR * 0.065);
    ctx.lineTo(0, dialR * 0.065);
    ctx.closePath();
    const southGrad = ctx.createLinearGradient(0, -dialR * 0.065, 0, dialR * 0.065);
    southGrad.addColorStop(0, "#64758a");
    southGrad.addColorStop(0.5, "#313d4b");
    southGrad.addColorStop(1, "#1e2732");
    ctx.fillStyle = southGrad;
    ctx.fill();

    // Needle outline highlight
    ctx.beginPath();
    ctx.moveTo(dialR * 0.78, 0);
    ctx.lineTo(0, -dialR * 0.065);
    ctx.lineTo(-dialR * 0.58, 0);
    ctx.lineTo(0, dialR * 0.065);
    ctx.closePath();
    ctx.strokeStyle = "rgba(24, 14, 6, 0.55)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.restore();

    // Central brass pivot cap
    const capR = Math.max(6, dialR * 0.058);
    const capGrad = ctx.createRadialGradient(-capR * 0.3, -capR * 0.3, 1, 0, 0, capR);
    capGrad.addColorStop(0, "#fff0bd");
    capGrad.addColorStop(0.5, "#c99638");
    capGrad.addColorStop(1, "#5c3d12");
    ctx.beginPath();
    ctx.arc(0, 0, capR, 0, Math.PI * 2);
    ctx.fillStyle = capGrad;
    ctx.fill();
    ctx.strokeStyle = "#2b1b0c";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Subtle glass dome specular reflection
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, dialR, 0, Math.PI * 2);
    ctx.clip();
    const glassGrad = ctx.createRadialGradient(
      -dialR * 0.32,
      -dialR * 0.36,
      dialR * 0.05,
      -dialR * 0.25,
      -dialR * 0.3,
      dialR * 0.85
    );
    glassGrad.addColorStop(0, "rgba(255, 255, 255, 0.24)");
    glassGrad.addColorStop(0.55, "rgba(255, 255, 255, 0.04)");
    glassGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glassGrad;
    ctx.fillRect(-dialR, -dialR, dialR * 2, dialR * 2);
    ctx.restore();

    ctx.restore();
  }

  function solveTwoLinkIK(ax, ay, tx, ty, l1, l2, bendDir = 1) {
    const dx = tx - ax;
    const dy = ty - ay;
    const rawDist = Math.hypot(dx, dy);
    const maxDist = Math.max(1, l1 + l2 - 0.5);
    const minDist = Math.abs(l1 - l2) + 0.5;
    const dist = Math.min(maxDist, Math.max(minDist, rawDist));

    const baseAngle = Math.atan2(dy, dx);
    const cosAngle = (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist);
    const clampedCos = Math.max(-1, Math.min(1, cosAngle));
    const elbowOffset = Math.acos(clampedCos) * bendDir;

    const jx = ax + Math.cos(baseAngle + elbowOffset) * l1;
    const jy = ay + Math.sin(baseAngle + elbowOffset) * l1;

    const ex = ax + (dx / (rawDist || 1)) * dist;
    const ey = ay + (dy / (rawDist || 1)) * dist;

    return { jx, jy, ex, ey };
  }

  function drawArm(x1, y1, x2, y2, width = 12, tone = "brass") {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 1) return;
    const angle = Math.atan2(dy, dx);
    const halfW = width * 0.5;

    ctx.save();
    ctx.translate(x1, y1);
    ctx.rotate(angle);

    // Cast shadow on parchment
    ctx.save();
    ctx.translate(3, 5);
    ctx.fillStyle = "rgba(18, 10, 4, 0.28)";
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfW, len + width, width, halfW);
    ctx.fill();
    ctx.restore();

    // Brushed metallic bar gradient
    const grad = ctx.createLinearGradient(0, -halfW, 0, halfW);
    if (tone === "steel") {
      grad.addColorStop(0, "#cfd8e2");
      grad.addColorStop(0.32, "#8f9dad");
      grad.addColorStop(0.68, "#5f6c7b");
      grad.addColorStop(1, "#3d4652");
    } else {
      grad.addColorStop(0, "#f5dc95");
      grad.addColorStop(0.3, "#c99636");
      grad.addColorStop(0.68, "#9c6c20");
      grad.addColorStop(1, "#664310");
    }

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfW, len + width, width, halfW);
    ctx.fill();

    // Crisp outer rim
    ctx.strokeStyle = "rgba(32, 20, 8, 0.65)";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Recessed center slot
    if (len > 36) {
      const slotPad = Math.max(14, halfW + 7);
      const slotH = Math.max(2.4, width * 0.26);
      ctx.fillStyle = "rgba(28, 18, 8, 0.42)";
      ctx.beginPath();
      ctx.roundRect(slotPad, -slotH * 0.5, len - slotPad * 2, slotH, slotH * 0.5);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 232, 175, 0.22)";
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }

    // Subtle engraved ruler ticks along top edge
    if (len > 48 && width >= 10) {
      ctx.strokeStyle = "rgba(42, 26, 10, 0.42)";
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (let tx = 20; tx < len - 18; tx += 10) {
        const th = tx % 20 === 0 ? 3.2 : 1.8;
        ctx.moveTo(tx, -halfW + 1);
        ctx.lineTo(tx, -halfW + 1 + th);
      }
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawJoint(x, y, r, style = "pivot") {
    ctx.save();
    ctx.translate(x, y);

    // Subtle drop shadow
    ctx.beginPath();
    ctx.arc(1.5, 2.5, r + 1.5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(18, 10, 4, 0.3)";
    ctx.fill();

    // Outer brass washer
    const washerGrad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 0.5, 0, 0, r);
    washerGrad.addColorStop(0, "#fae4a4");
    washerGrad.addColorStop(0.6, "#b8842a");
    washerGrad.addColorStop(1, "#5c3b10");
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = washerGrad;
    ctx.fill();
    ctx.strokeStyle = "#261608";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Inner steel bearing collar
    const innerR = r * 0.62;
    ctx.beginPath();
    ctx.arc(0, 0, innerR, 0, Math.PI * 2);
    ctx.fillStyle = style === "stylus" ? "#8a2f20" : "#3a4552";
    ctx.fill();
    ctx.strokeStyle = "rgba(18, 10, 4, 0.7)";
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Slotted brass screw head
    const screwR = r * 0.36;
    ctx.beginPath();
    ctx.arc(0, 0, screwR, 0, Math.PI * 2);
    ctx.fillStyle = style === "stylus" ? "#f2d282" : "#cfd8e2";
    ctx.fill();

    if (style !== "stylus") {
      ctx.strokeStyle = "rgba(28, 18, 10, 0.75)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-screwR * 0.75, -screwR * 0.35);
      ctx.lineTo(screwR * 0.75, screwR * 0.35);
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawAnchorBase(ax, ay, r) {
    ctx.save();
    ctx.translate(ax, ay);

    // Shadow
    ctx.beginPath();
    ctx.arc(2, 5, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(18, 10, 4, 0.42)";
    ctx.fill();

    // Cast brass base plate
    const baseGrad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 2, 0, 0, r);
    baseGrad.addColorStop(0, "#e8c46c");
    baseGrad.addColorStop(0.55, "#8f6220");
    baseGrad.addColorStop(1, "#4a2e0b");
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = baseGrad;
    ctx.fill();
    ctx.strokeStyle = "#1f1206";
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // 4 mounting bolts around perimeter
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const bx = Math.cos(a) * (r * 0.72);
      const by = Math.sin(a) * (r * 0.72);
      ctx.beginPath();
      ctx.arc(bx, by, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = "#cfd8e2";
      ctx.fill();
      ctx.strokeStyle = "#1f1206";
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawPantograph(cx, cy, radius) {
    let targetX = state.pointer.x;
    let targetY = state.pointer.y;

    // Compass needle tip coordinates for synchronized mechanical coupling
    const dialR = radius * 0.92;
    const needleTipR = dialR * 0.72;
    const needleX = cx + Math.cos(state.compass.angle) * needleTipR;
    const needleY = cy + Math.sin(state.compass.angle) * needleTipR;

    if (!state.pointer.active) {
      // Smoothly sweep the stylus along the compass bearing arc when idle
      const orbitR = radius * (0.42 + Math.sin(state.time * 0.55) * 0.08);
      targetX = cx + Math.cos(state.compass.angle) * orbitR;
      targetY = cy + Math.sin(state.compass.angle) * orbitR;
    }

    // Subtle anchor pivot sway synchronized with compass needle rotation
    const anchorAngle = Math.PI * 0.84 + Math.sin(state.compass.angle + Math.PI * 0.5) * 0.14;
    const anchorDist = radius * 1.15;
    const anchorX = cx + Math.cos(anchorAngle) * anchorDist;
    const anchorY = cy + Math.sin(anchorAngle) * anchorDist;
    const l1 = radius * 1.08;
    const l2 = radius * 1.08;

    // Solve primary 2-link IK (A -> B -> D)
    const arm = solveTwoLinkIK(anchorX, anchorY, targetX, targetY, l1, l2, -1);
    const bx = arm.jx;
    const by = arm.jy;
    const dx = arm.ex;
    const dy = arm.ey;

    // Parallelogram linkage joints dynamically adjusted by scale ratio
    const ratio = Math.min(0.82, Math.max(0.28, 0.25 + state.scaleRatio * 0.16));
    const px = anchorX + (bx - anchorX) * ratio;
    const py = anchorY + (by - anchorY) * ratio;
    const ex = bx + (dx - bx) * ratio;
    const ey = by + (dy - by) * ratio;
    const qx = px + (ex - bx);
    const qy = py + (ey - by);

    // Record stylus ink trail at D
    checkCollisions(dx, dy);
    checkTraceProgress(dx, dy);
    state.trail.push({ x: dx, y: dy });
    if (state.trail.length > 110) {
      state.trail.shift();
    }

    // Draw sepia/crimson ink stylus trail
    if (state.trail.length > 1) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(state.trail[0].x, state.trail[0].y);
      for (let i = 1; i < state.trail.length; i++) {
        ctx.lineTo(state.trail[i].x, state.trail[i].y);
      }
      ctx.strokeStyle = "rgba(138, 47, 32, 0.46)";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.restore();
    }

    // Synchronized bearing coupling rod linking compass needle to pantograph joint Q
    ctx.save();
    ctx.strokeStyle = "rgba(18, 10, 4, 0.22)";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(needleX + 1.5, needleY + 2.5);
    ctx.lineTo(qx + 1.5, qy + 2.5);
    ctx.stroke();

    ctx.strokeStyle = "rgba(143, 157, 173, 0.85)";
    ctx.lineWidth = 2.6;
    ctx.setLineDash([6, 3]);
    ctx.beginPath();
    ctx.moveTo(needleX, needleY);
    ctx.lineTo(qx, qy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Small brass collar on the compass needle coupling point
    drawJoint(needleX, needleY, 4.2, "pivot");

    // Weighted brass anchor base
    drawAnchorBase(anchorX, anchorY, 20);

    // Secondary steel parallelogram linkage arms (underneath primary bars)
    drawArm(px, py, qx, qy, 9, "steel");
    drawArm(ex, ey, qx, qy, 9, "steel");

    // Primary brass pantograph arms
    drawArm(anchorX, anchorY, bx, by, 13, "brass");
    drawArm(bx, by, dx, dy, 12, "brass");

    // Connected joints & pivot points
    drawJoint(anchorX, anchorY, 9, "pivot");
    drawJoint(px, py, 6, "pivot");
    drawJoint(ex, ey, 6, "pivot");
    drawJoint(qx, qy, 7, "pivot");
    drawJoint(bx, by, 8.5, "pivot");
    drawJoint(dx, dy, 7.5, "stylus");
  }

  function updatePressure(dt) {
    const px = state.pointer.x;
    const py = state.pointer.y;
    let speed = 0;
    if (state.pressure.prevStylus) {
      speed = Math.hypot(px - state.pressure.prevStylus.x, py - state.pressure.prevStylus.y) / Math.max(dt, 0.008);
    }
    state.pressure.prevStylus = { x: px, y: py };

    // Pantograph movement consumes pressure; pausing or holding Space recharges it
    const recharging = state.keys.has(" ");
    const scaleFactor = 0.7 + state.scaleRatio * 0.28;
    // Level 1 uses gentler pressure drain for beginners
    const levelDrain = state.level === 1 ? 0.65 : 1 + (state.level - 1) * 0.08;
    const consume = state.pointer.active ? Math.min(34, speed * 0.055 * scaleFactor * levelDrain) : 0;
    const regen = recharging ? 46 : speed < 18 ? 18 : 6;

    state.pressure.value = Math.min(100, Math.max(0, state.pressure.value + (regen - consume) * dt));
    state.pressure.display += (state.pressure.value - state.pressure.display) * Math.min(1, dt * 10);

    if (state.pressure.value <= 0.5) state.pressure.depleted = true;
    else if (state.pressure.value >= 18) state.pressure.depleted = false;

    if (state.pressure.value <= 1) {
      state.criticalTimer += dt;
      if (state.criticalTimer >= 3.0) {
        triggerGameOver();
      }
    } else {
      state.criticalTimer = Math.max(0, state.criticalTimer - dt * 1.5);
    }

    if (state.pressure.display <= 22) state.pressure.zone = "CRITICAL";
    else if (state.pressure.display <= 48) state.pressure.zone = "WARNING";
    else state.pressure.zone = "SAFE";
  }

  function drawPressureGauge(cx, bottomY) {
    const r = Math.min(68, Math.max(52, state.width * 0.055));
    const gy = bottomY - 12;
    const val = Math.min(100, Math.max(0, state.pressure.display));
    const pct = val / 100;

    ctx.save();
    ctx.translate(cx, gy);

    // Shadow
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 5;
    ctx.beginPath();
    ctx.arc(0, 0, r + 10, Math.PI, 0, false);
    ctx.lineTo(r + 10, 14);
    ctx.lineTo(-(r + 10), 14);
    ctx.closePath();
    ctx.fillStyle = "#26180c";
    ctx.fill();
    ctx.restore();

    // Brushed brass housing
    const bezelGrad = ctx.createLinearGradient(-r, -r, r, 10);
    bezelGrad.addColorStop(0, "#f2d68a");
    bezelGrad.addColorStop(0.5, "#b8842e");
    bezelGrad.addColorStop(1, "#6b4714");
    ctx.beginPath();
    ctx.arc(0, 0, r + 10, Math.PI, 0, false);
    ctx.lineTo(r + 10, 14);
    ctx.lineTo(-(r + 10), 14);
    ctx.closePath();
    ctx.fillStyle = bezelGrad;
    ctx.fill();
    ctx.strokeStyle = "#1c1208";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Dial face
    ctx.beginPath();
    ctx.arc(0, 0, r + 3, Math.PI, 0, false);
    ctx.lineTo(r + 3, 10);
    ctx.lineTo(-(r + 3), 10);
    ctx.closePath();
    ctx.fillStyle = "#141d26";
    ctx.fill();

    // Arc zones: SAFE (0-55%), WARNING (55-80%), CRITICAL (80-100%)
    const arcR = r - 6;
    const lw = 9;
    ctx.lineWidth = lw;
    ctx.lineCap = "butt";

    ctx.strokeStyle = "#2ecc71";
    ctx.beginPath();
    ctx.arc(0, 0, arcR, Math.PI, Math.PI + Math.PI * 0.55, false);
    ctx.stroke();

    ctx.strokeStyle = "#f1a92a";
    ctx.beginPath();
    ctx.arc(0, 0, arcR, Math.PI + Math.PI * 0.55, Math.PI + Math.PI * 0.8, false);
    ctx.stroke();

    ctx.strokeStyle = "#e04a3a";
    ctx.beginPath();
    ctx.arc(0, 0, arcR, Math.PI + Math.PI * 0.8, Math.PI * 2, false);
    ctx.stroke();

    // Needle
    const angle = Math.PI + pct * Math.PI;
    ctx.save();
    ctx.rotate(angle);
    ctx.strokeStyle = "#f5e6c8";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-6, 0);
    ctx.lineTo(arcR - 2, 0);
    ctx.stroke();
    ctx.restore();

    // Center hub
    ctx.beginPath();
    ctx.arc(0, 0, 6, 0, Math.PI * 2);
    ctx.fillStyle = "#d9a441";
    ctx.fill();
    ctx.strokeStyle = "#1a110b";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Zone & PSI readout
    const zoneColor =
      state.pressure.zone === "CRITICAL"
        ? "#ff6b5c"
        : state.pressure.zone === "WARNING"
        ? "#ffc14a"
        : "#5ee89c";

    ctx.font = '700 9px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = zoneColor;
    ctx.textAlign = "center";
    ctx.fillText(state.pressure.zone, 0, -r * 0.34);

    ctx.font = '600 9px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = "#e8f1f8";
    ctx.fillText(`${Math.round(val)} PSI`, 0, -r * 0.14);

    if (state.pressure.zone !== "SAFE") {
      ctx.font = '700 8px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = zoneColor;
      ctx.fillText(
        state.pressure.depleted ? "DEPLETED \u2022 HOLD SPACE" : "HOLD SPACE TO RECHARGE",
        0,
        24
      );
    }

    ctx.restore();
  }

  function render() {
    const cx = state.width * 0.5;
    const cy = state.height * 0.5;
    const radius = Math.min(state.width, state.height) * 0.31;

    ctx.drawImage(chartCache, 0, 0, state.width, state.height);
    drawStorms();
    drawAzimuthCompass(cx, cy, radius);
    drawTraceTargetOnChart();
    drawPantograph(cx, cy, radius);
    drawEnlargedBlueprintLive(state.chartRect);
    drawPressureGauge(cx, state.height - 92);
    drawFeedbackBanner();
    updateAndDrawParticles(state.lastDt || 0.016);
  }

  function loop(timestamp) {
    if (!state.lastFrame) state.lastFrame = timestamp;
    const dt = Math.min((timestamp - state.lastFrame) / 1000, 0.05);
    state.lastFrame = timestamp;
    state.lastDt = dt;
    state.time += dt;

    if (!state.gameOver) {
      updateKeyboardControls(dt);
      state.scaleRatio += (state.targetScaleRatio - state.scaleRatio) * Math.min(1, dt * 10);
      updateStorms(dt);
      updateCompass(dt);
      updatePressure(dt);
      updateHUDStats();
      if (state.feedback.timer > 0) {
        state.feedback.timer = Math.max(0, state.feedback.timer - dt);
      }
      if (state.hitCooldown > 0) {
        state.hitCooldown = Math.max(0, state.hitCooldown - dt);
      }
    }
    render();
    requestAnimationFrame(loop);
  }

  resize();
  requestAnimationFrame(loop);
})();
