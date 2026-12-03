/**
 * 机关与动态箱子的画法（Canvas2D，世界坐标 y 朝上，经 Camera 转换）。
 */
import type { Camera } from './Camera';
import type { Game } from '../game';
import type { Hazard } from '../systems/HazardSystem';

export function drawHazards(ctx: CanvasRenderingContext2D, cam: Camera, game: Game): void {
  // 箱子
  for (const c of game.phys.crates) {
    const p = game.pose(c.body);
    ctx.save();
    ctx.translate(cam.x(p.x), cam.y(p.y));
    ctx.rotate(-p.a);
    const w = cam.len(c.w);
    const h = cam.len(c.h);
    ctx.fillStyle = c.color;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = cam.len(0.06);
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h / 2);
    ctx.lineTo(w / 2, h / 2);
    ctx.moveTo(w / 2, -h / 2);
    ctx.lineTo(-w / 2, h / 2);
    ctx.stroke();
    ctx.restore();
  }
  const t = game.time;
  for (const h of game.hazards?.hazards ?? []) {
    if (h.removed) continue;
    switch (h.def.type) {
      case 'spikes':
        drawSpikes(ctx, cam, h);
        break;
      case 'lava':
        drawLava(ctx, cam, h, t);
        break;
      case 'saw':
        drawSaw(ctx, cam, h, game);
        break;
      case 'laser':
        drawLaser(ctx, cam, h, t);
        break;
      case 'barrel':
        drawBarrel(ctx, cam, h, t, game);
        break;
    }
  }
}

function drawSpikes(ctx: CanvasRenderingContext2D, cam: Camera, h: Hazard): void {
  const [w, hh] = h.def.size ?? [2, 0.5];
  const n = Math.max(3, Math.round(w / 0.35));
  const x0 = h.x - w / 2;
  const y0 = h.y - hh / 2;
  ctx.fillStyle = '#c9ced8';
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = x0 + (w / n) * i;
    ctx.moveTo(cam.x(a), cam.y(y0));
    ctx.lineTo(cam.x(a + w / n / 2), cam.y(y0 + hh));
    ctx.lineTo(cam.x(a + w / n), cam.y(y0));
  }
  ctx.fill();
  ctx.fillStyle = '#7a1f1f';
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const tip = x0 + (w / n) * (i + 0.5);
    ctx.moveTo(cam.x(tip - 0.05), cam.y(y0 + hh * 0.75));
    ctx.lineTo(cam.x(tip), cam.y(y0 + hh));
    ctx.lineTo(cam.x(tip + 0.05), cam.y(y0 + hh * 0.75));
  }
  ctx.fill();
}

function drawLava(ctx: CanvasRenderingContext2D, cam: Camera, h: Hazard, t: number): void {
  const [w, hh] = h.def.size ?? [2, 0.5];
  const x0 = h.x - w / 2;
  const top = h.y + hh / 2;
  const g = ctx.createLinearGradient(0, cam.y(top), 0, cam.y(h.y - hh / 2));
  g.addColorStop(0, '#ffb13b');
  g.addColorStop(0.4, '#ff5a1f');
  g.addColorStop(1, '#8a1a0a');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(cam.x(x0), cam.y(h.y - hh / 2));
  const steps = Math.max(8, Math.round(w * 4));
  for (let i = 0; i <= steps; i++) {
    const x = x0 + (w / steps) * i;
    ctx.lineTo(cam.x(x), cam.y(top + Math.sin(x * 2.1 + t * 3) * 0.06));
  }
  ctx.lineTo(cam.x(x0 + w), cam.y(h.y - hh / 2));
  ctx.closePath();
  ctx.fill();
  // 气泡
  ctx.fillStyle = 'rgba(255,220,120,0.8)';
  for (let i = 0; i < Math.round(w); i++) {
    const ph = (t * 0.7 + i * 0.37) % 1;
    const bx = x0 + ((i * 7.31) % w);
    ctx.beginPath();
    ctx.arc(cam.x(bx), cam.y(top - 0.1 + ph * 0.25), cam.len(0.05 + ph * 0.05), 0, Math.PI * 2);
    ctx.globalAlpha = 1 - ph;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawSaw(ctx: CanvasRenderingContext2D, cam: Camera, h: Hazard, game: Game): void {
  const q = game.pose(h.body);
  const r = h.def.radius ?? 0.6;
  // 轨道
  const path = h.def.path;
  if (path && path.length >= 2) {
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = cam.len(0.08);
    ctx.beginPath();
    ctx.moveTo(cam.x(path[0][0]), cam.y(path[0][1]));
    for (const p of path.slice(1)) ctx.lineTo(cam.x(p[0]), cam.y(p[1]));
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(cam.x(q.x), cam.y(q.y));
  ctx.rotate(-h.angle);
  const teeth = 14;
  ctx.fillStyle = '#d7dbe3';
  ctx.beginPath();
  for (let i = 0; i < teeth * 2; i++) {
    const a = (i / (teeth * 2)) * Math.PI * 2;
    const rr = cam.len(i % 2 === 0 ? r : r * 0.82);
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#5b6170';
  ctx.beginPath();
  ctx.arc(0, 0, cam.len(r * 0.25), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLaser(ctx: CanvasRenderingContext2D, cam: Camera, h: Hazard, t: number): void {
  ctx.fillStyle = '#3d4352';
  ctx.fillRect(cam.x(h.x - 0.2), cam.y(h.y + 0.2), cam.len(0.4), cam.len(0.4));
  if (!h.on && !h.warn) return;
  ctx.lineCap = 'round';
  if (h.warn) {
    // 预警：细红线闪烁
    ctx.globalAlpha = Math.sin(t * 40) > 0 ? 0.7 : 0.15;
    ctx.strokeStyle = '#ff4d4d';
    ctx.lineWidth = cam.len(0.03);
  } else {
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = '#ff3355';
    ctx.lineWidth = cam.len(0.35);
    ctx.beginPath();
    ctx.moveTo(cam.x(h.x), cam.y(h.y));
    ctx.lineTo(cam.x(h.ex), cam.y(h.ey));
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#ffe0e6';
    ctx.lineWidth = cam.len(0.1);
  }
  ctx.beginPath();
  ctx.moveTo(cam.x(h.x), cam.y(h.y));
  ctx.lineTo(cam.x(h.ex), cam.y(h.ey));
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawBarrel(ctx: CanvasRenderingContext2D, cam: Camera, h: Hazard, t: number, game: Game): void {
  const r = h.def.radius ?? 0.45;
  const q = game.pose(h.body);
  ctx.save();
  ctx.translate(cam.x(q.x), cam.y(q.y));
  ctx.rotate(-q.a);
  const lit = h.fuse >= 0 && Math.sin(t * 50) > 0;
  ctx.fillStyle = lit ? '#ffef9a' : '#c4372b';
  const w = cam.len(r * 1.6);
  const hh = cam.len(r * 2);
  ctx.fillRect(-w / 2, -hh / 2, w, hh);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(-w / 2, -hh * 0.22, w, hh * 0.08);
  ctx.fillRect(-w / 2, hh * 0.14, w, hh * 0.08);
  // 危险标志
  ctx.fillStyle = '#ffd23f';
  ctx.beginPath();
  ctx.moveTo(0, -hh * 0.12);
  ctx.lineTo(w * 0.22, hh * 0.1);
  ctx.lineTo(-w * 0.22, hh * 0.1);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
