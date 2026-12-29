(() => {
  "use strict";

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");
  const coordsReadout = document.getElementById("coords-readout");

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
  };

  function resize() {
    const rect = canvas.getBoundingClientRect();
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = Math.max(1, Math.floor(rect.width));
    state.height = Math.max(1, Math.floor(rect.height));

    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

    if (!state.pointer.active) {
      state.pointer.x = state.width * 0.5;
      state.pointer.y = state.height * 0.5;
    }
  }

  function updatePointer(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    state.pointer.x = clientX - rect.left;
    state.pointer.y = clientY - rect.top;
    state.pointer.active = true;

    const dx = Math.round(state.pointer.x - state.width * 0.5);
    const dy = Math.round(state.height * 0.5 - state.pointer.y);
    coordsReadout.textContent = `X: ${dx} \u00A0 Y: ${dy}`;
  }

  window.addEventListener("resize", resize);
  canvas.addEventListener("pointermove", (e) => updatePointer(e.clientX, e.clientY));
  canvas.addEventListener("pointerdown", (e) => updatePointer(e.clientX, e.clientY));
  canvas.addEventListener("pointerleave", () => {
    state.pointer.active = false;
  });

  function drawBackground() {
    const { width, height } = state;
    const cx = width * 0.5;
    const cy = height * 0.5;

    const grad = ctx.createRadialGradient(
      cx,
      cy,
      Math.min(width, height) * 0.05,
      cx,
      cy,
      Math.max(width, height) * 0.72
    );
    grad.addColorStop(0, "#14273e");
    grad.addColorStop(1, "#0b1320");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Minor blueprint grid
    const minor = 32;
    const major = 128;
    ctx.lineWidth = 1;

    ctx.strokeStyle = "rgba(142, 168, 195, 0.06)";
    ctx.beginPath();
    for (let x = cx % minor; x < width; x += minor) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = cy % minor; y < height; y += minor) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    // Major blueprint grid
    ctx.strokeStyle = "rgba(142, 168, 195, 0.13)";
    ctx.beginPath();
    for (let x = cx % major; x < width; x += major) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = cy % major; y < height; y += major) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    // Center axes
    ctx.strokeStyle = "rgba(87, 199, 212, 0.2)";
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(width, cy);
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, height);
    ctx.stroke();
  }

  function drawCompassRose(cx, cy, radius) {
    ctx.save();
    ctx.translate(cx, cy);

    // Outer calibrated rings
    ctx.strokeStyle = "rgba(217, 164, 65, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(142, 168, 195, 0.2)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.82, 0, Math.PI * 2);
    ctx.stroke();

    // Degree ticks
    for (let i = 0; i < 36; i++) {
      const angle = (i * Math.PI) / 18;
      const isCardinal = i % 9 === 0;
      const inner = isCardinal ? radius * 0.88 : i % 3 === 0 ? radius * 0.91 : radius * 0.94;
      ctx.strokeStyle = isCardinal
        ? "rgba(217, 164, 65, 0.8)"
        : "rgba(142, 168, 195, 0.32)";
      ctx.lineWidth = isCardinal ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
      ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
      ctx.stroke();
    }

    // Subtle rotating inner compass star
    ctx.rotate(state.time * 0.08);
    ctx.strokeStyle = "rgba(217, 164, 65, 0.22)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      const len = i % 2 === 0 ? radius * 0.72 : radius * 0.38;
      ctx.lineTo(Math.cos(angle) * len, Math.sin(angle) * len);
    }
    ctx.closePath();
    ctx.stroke();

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

  function drawArm(x1, y1, x2, y2, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(11, 19, 32, 0.55)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  function drawJoint(x, y, r, fill) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = "#0b1320";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = fill;
    ctx.stroke();
  }

  function drawPantograph(cx, cy, radius) {
    let targetX = state.pointer.x;
    let targetY = state.pointer.y;

    if (!state.pointer.active) {
      targetX = cx + Math.cos(state.time * 0.7) * radius * 0.45;
      targetY = cy + Math.sin(state.time * 1.1) * radius * 0.35;
    }

    const anchorX = cx - radius * 0.78;
    const anchorY = cy + radius * 0.58;
    const l1 = radius * 0.92;
    const l2 = radius * 0.92;

    const arm = solveTwoLinkIK(anchorX, anchorY, targetX, targetY, l1, l2, -1);

    // Record stylus trail
    state.trail.push({ x: arm.ex, y: arm.ey });
    if (state.trail.length > 90) {
      state.trail.shift();
    }

    // Draw trail
    if (state.trail.length > 1) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(state.trail[0].x, state.trail[0].y);
      for (let i = 1; i < state.trail.length; i++) {
        ctx.lineTo(state.trail[i].x, state.trail[i].y);
      }
      ctx.strokeStyle = "rgba(87, 199, 212, 0.35)";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.restore();
    }

    // Secondary mirrored linkage for pantograph silhouette
    const midX = (anchorX + arm.jx) * 0.5;
    const midY = (anchorY + arm.jy) * 0.5;
    const mid2X = (arm.jx + arm.ex) * 0.5;
    const mid2Y = (arm.jy + arm.ey) * 0.5;

    drawArm(anchorX, anchorY, arm.jx, arm.jy, "#d9a441");
    drawArm(arm.jx, arm.jy, arm.ex, arm.ey, "#d9a441");
    drawArm(midX, midY, mid2X, mid2Y, "rgba(217, 164, 65, 0.65)");

    drawJoint(anchorX, anchorY, 7, "#d9a441");
    drawJoint(arm.jx, arm.jy, 6, "#d9a441");
    drawJoint(midX, midY, 4, "#8ea8c3");
    drawJoint(mid2X, mid2Y, 4, "#8ea8c3");
    drawJoint(arm.ex, arm.ey, 6, "#57c7d4");
  }

  function render() {
    const cx = state.width * 0.5;
    const cy = state.height * 0.5;
    const radius = Math.min(state.width, state.height) * 0.34;

    drawBackground();
    drawCompassRose(cx, cy, radius);
    drawPantograph(cx, cy, radius);
  }

  function loop(timestamp) {
    if (!state.lastFrame) state.lastFrame = timestamp;
    const dt = Math.min((timestamp - state.lastFrame) / 1000, 0.05);
    state.lastFrame = timestamp;
    state.time += dt;

    render();
    requestAnimationFrame(loop);
  }

  resize();
  requestAnimationFrame(loop);
})();
