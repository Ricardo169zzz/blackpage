/**
 * Lightweight 60fps Background Effects (22 Animated Modes + Off)
 * - Capped DPR <= 1.5 for zero-lag mobile WebView performance
 * - Stops rAF completely when mode === "none" or document is hidden
 */

export const BG_EFFECT_MODES = [
  "none",
  "stars",
  "rain",
  "snow",
  "fireflies",
  "sakura",
  "matrix",
  "embers",
  "bubbles",
  "confetti",
  "bokeh",
  "grid",
  "waves",
  "aurora",
  "dust",
  "meteors",
  "hex",
  "neon",
  "petals",
  "leaves",
  "sparks",
  "orbits",
  "scanlines",
];

export function createBgEffects(canvas) {
  let mode = "none";
  let brightness = 100;
  let speed = 100;
  let rafId = null;
  let w = 0;
  let h = 0;
  let dpr = 1;
  let items = [];
  const ctx = canvas ? canvas.getContext("2d", { alpha: true }) : null;

  const isDark = () => document.documentElement.dataset.theme === "dark";

  function resize() {
    if (!canvas || !ctx) return;
    const rect = canvas.parentElement?.getBoundingClientRect();
    w = Math.max(320, Math.round(rect?.width || window.innerWidth));
    h = Math.max(480, Math.round(rect?.height || window.innerHeight));
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function initParticles() {
    const countMap = {
      stars: 28, rain: 42, snow: 38, fireflies: 24, sakura: 26, matrix: 28,
      embers: 34, bubbles: 24, confetti: 32, bokeh: 16, meteors: 10, dust: 40,
      petals: 24, leaves: 18, sparks: 32, orbits: 16,
    };
    const count = countMap[mode] || 24;
    const palette = ["#D93829", "#1D569E", "#F2B705", "#2EAD6D", "#E0483E"];
    items = Array.from({ length: count }, (_, i) => ({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.6,
      vy: 0.6 + Math.random() * 1.8,
      r: 1.5 + Math.random() * 3.5,
      len: 10 + Math.random() * 14,
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.04,
      color: palette[i % palette.length],
      char: String.fromCharCode(0x30A0 + (i % 64)),
      orbitR: 28 + (i % 8) * 22,
    }));
  }

  function draw(now) {
    ctx.clearRect(0, 0, w, h);
    const dark = isDark();
    const bScale = Math.max(0.2, Math.min(2, brightness / 100));
    const sScale = Math.max(0.2, Math.min(2, speed / 100));
    const baseAlpha = Math.min(0.95, (dark ? 0.55 : 0.42) * bScale);
    const inkRgb = dark ? "250, 247, 240" : "20, 20, 22";
    const t = now * 0.001 * sScale;

    if (mode === "stars") {
      ctx.fillStyle = `rgba(${inkRgb}, ${baseAlpha.toFixed(3)})`;
      for (const s of items) {
        s.x = (s.x + s.vx * sScale + w) % w;
        s.y = (s.y + (s.vy - 1.5) * 0.25 * sScale + h) % h;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = `rgba(${dark ? "250,247,240" : "29,86,158"}, ${(baseAlpha * 0.45).toFixed(3)})`;
      ctx.beginPath();
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const dx = items[i].x - items[j].x;
          const dy = items[i].y - items[j].y;
          if (dx * dx + dy * dy < 9200) {
            ctx.moveTo(items[i].x, items[i].y);
            ctx.lineTo(items[j].x, items[j].y);
          }
        }
      }
      ctx.stroke();
      return;
    }

    if (mode === "rain" || mode === "meteors") {
      const isMeteor = mode === "meteors";
      ctx.strokeStyle = isMeteor
        ? `rgba(217, 56, 41, ${baseAlpha.toFixed(3)})`
        : `rgba(${inkRgb}, ${(baseAlpha * 0.65).toFixed(3)})`;
      ctx.lineWidth = isMeteor ? 1.8 : 1.1;
      ctx.beginPath();
      for (const d of items) {
        const spd = (isMeteor ? 4.5 : 3.2) * d.vy * sScale;
        d.x -= spd * (isMeteor ? 0.65 : 0.16);
        d.y += spd;
        if (d.y > h + 20 || d.x < -30) {
          d.x = Math.random() * (w + 60);
          d.y = -20;
        }
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x + d.len * (isMeteor ? 1.2 : 0.2), d.y - d.len * (isMeteor ? 1.8 : 1));
      }
      ctx.stroke();
      return;
    }

    if (mode === "grid" || mode === "hex") {
      const step = mode === "hex" ? 44 : 36;
      const offset = (t * 22) % step;
      ctx.strokeStyle = `rgba(${inkRgb}, ${(baseAlpha * 0.25).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = -step + offset; x < w + step; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(mode === "hex" ? x + 16 : x, h);
      }
      for (let y = -step + offset; y < h + step; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
      return;
    }

    if (mode === "waves" || mode === "aurora") {
      const bands = mode === "aurora" ? 4 : 3;
      for (let b = 0; b < bands; b++) {
        ctx.strokeStyle = mode === "aurora"
          ? `rgba(${b % 2 ? "29, 86, 158" : "46, 173, 109"}, ${(baseAlpha * 0.45).toFixed(3)})`
          : `rgba(${inkRgb}, ${(baseAlpha * 0.32).toFixed(3)})`;
        ctx.lineWidth = mode === "aurora" ? 14 : 1.5;
        ctx.beginPath();
        const baseY = h * (0.28 + b * 0.18);
        for (let x = 0; x <= w; x += 18) {
          const y = baseY + Math.sin(x * 0.015 + t * (1 + b * 0.3) + b) * (mode === "aurora" ? 28 : 18);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      return;
    }

    if (mode === "scanlines") {
      const scanY = (t * 90) % h;
      ctx.fillStyle = `rgba(${inkRgb}, ${(baseAlpha * 0.12).toFixed(3)})`;
      for (let y = 0; y < h; y += 6) {
        ctx.fillRect(0, y, w, 1);
      }
      ctx.fillStyle = `rgba(217, 56, 41, ${(baseAlpha * 0.35).toFixed(3)})`;
      ctx.fillRect(0, scanY, w, 3);
      return;
    }

    if (mode === "orbits") {
      const cx = w * 0.5;
      const cy = h * 0.48;
      ctx.strokeStyle = `rgba(${inkRgb}, ${(baseAlpha * 0.22).toFixed(3)})`;
      ctx.lineWidth = 1;
      for (let r = 36; r < Math.min(w, h) * 0.46; r += 34) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = `rgba(217, 56, 41, ${baseAlpha.toFixed(3)})`;
      for (const o of items) {
        const ang = o.phase + t * (0.4 + (o.r % 2) * 0.25);
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * o.orbitR, cy + Math.sin(ang) * o.orbitR, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    if (mode === "matrix") {
      ctx.font = "bold 12px monospace";
      ctx.fillStyle = `rgba(${dark ? "46, 204, 113" : "29, 86, 158"}, ${baseAlpha.toFixed(3)})`;
      for (const m of items) {
        m.y += m.vy * 1.9 * sScale;
        if (m.y > h + 20) {
          m.y = -15;
          m.x = Math.random() * w;
        }
        ctx.fillText(m.char, m.x, m.y);
      }
      return;
    }

    // Particle modes: snow, fireflies, sakura, embers, bubbles, confetti, bokeh, dust, neon, petals, leaves, sparks
    for (const p of items) {
      const rise = mode === "embers" || mode === "bubbles" || mode === "sparks";
      const drift = Math.sin(t * 1.4 + p.phase) * 0.65 * sScale;
      p.x = (p.x + drift + (mode === "dust" || mode === "fireflies" ? p.vx * sScale : 0) + w) % w;
      p.y += (rise ? -p.vy : p.vy) * (mode === "dust" ? 0.35 : 0.85) * sScale;
      p.rot += p.vrot * sScale;
      if (rise && p.y < -20) { p.y = h + 15; p.x = Math.random() * w; }
      if (!rise && p.y > h + 20) { p.y = -15; p.x = Math.random() * w; }

      ctx.save();
      ctx.globalAlpha = mode === "bokeh" ? baseAlpha * 0.25 : baseAlpha;
      if (mode === "sakura" || mode === "petals") {
        ctx.fillStyle = mode === "sakura" ? "#F48FB1" : "#D93829";
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.beginPath();
        ctx.ellipse(0, 0, p.r * 1.4, p.r * 0.75, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (mode === "leaves" || mode === "confetti") {
        ctx.fillStyle = mode === "leaves" ? "#2EAD6D" : p.color;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.r, -p.r * 0.6, p.r * 2, p.r * 1.2);
      } else if (mode === "bubbles") {
        ctx.strokeStyle = `rgba(${inkRgb}, ${baseAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 1.8, 0, Math.PI * 2);
        ctx.stroke();
      } else if (mode === "embers" || mode === "sparks" || mode === "fireflies" || mode === "neon") {
        ctx.fillStyle = mode === "fireflies" ? "#F2B705" : mode === "neon" ? p.color : "#E0483E";
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 0.9, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = `rgba(${inkRgb}, ${baseAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, mode === "bokeh" ? p.r * 4.5 : p.r * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function tick(now) {
    if (mode === "none" || document.visibilityState !== "visible") {
      rafId = null;
      return;
    }
    draw(now);
    rafId = requestAnimationFrame(tick);
  }

  function start() {
    if (!canvas || !ctx || mode === "none") return;
    canvas.hidden = false;
    resize();
    if (!items.length) initParticles();
    if (!rafId && document.visibilityState === "visible") {
      rafId = requestAnimationFrame(tick);
    }
  }

  function stop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (ctx) ctx.clearRect(0, 0, w, h);
    if (canvas) canvas.hidden = true;
  }

  function setMode(nextMode) {
    const clean = BG_EFFECT_MODES.includes(nextMode) ? nextMode : "none";
    if (clean === mode && (clean === "none" || rafId)) return;
    mode = clean;
    items = [];
    if (mode === "none") stop();
    else start();
  }

  window.addEventListener("resize", () => {
    if (mode !== "none") resize();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && mode !== "none") start();
    else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  });

  function setConfig(cfg = {}) {
    if (typeof cfg.brightness === "number" && Number.isFinite(cfg.brightness)) {
      brightness = Math.max(20, Math.min(200, cfg.brightness));
    }
    if (typeof cfg.speed === "number" && Number.isFinite(cfg.speed)) {
      speed = Math.max(20, Math.min(200, cfg.speed));
    }
  }

  return { setMode, setConfig, getMode: () => mode };
}
