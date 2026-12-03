import { drawHazards } from './hazardArt';
import { drawItems } from './itemArt';
import { drawWeapon } from './weaponArt';
import type { Game } from '../game';
import { Camera } from './Camera';
import type { Fighter } from '../entities/stickman/Fighter';

/**
 * Canvas2D renderer (prototype). Read-only view of Game state.
 * Swap for a PixiJS renderer later behind the same `render(game)` call.
 * TODO: interpolate between prev/curr physics states using alpha.
 */
export class CanvasRenderer {
  private ctx: CanvasRenderingContext2D;
  readonly cam = new Camera();
  /** extra draw passes (fx particles, debug overlays) registered by other modules */
  readonly overlays: ((ctx: CanvasRenderingContext2D, cam: Camera, game: Game) => void)[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(canvas.clientWidth * dpr);
      canvas.height = Math.floor(canvas.clientHeight * dpr);
    };
    window.addEventListener('resize', resize);
    resize();
  }

  render(game: Game, alpha: number): void {
    // 暂停时不插值（停在当前步）
    game.renderAlpha = game.paused ? 1 : alpha;
    this.game = game;
    const { ctx, canvas, cam } = this;
    const [mw, mh] = game.map.size;
    cam.fit(canvas.width, canvas.height, mw, mh);
    ctx.fillStyle = game.map.background ?? '#1b1e27';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // map
    for (const s of game.map.static) {
      ctx.save();
      ctx.translate(cam.x(s.pos[0]), cam.y(s.pos[1]));
      ctx.rotate(-(s.angle ?? 0));
      ctx.fillStyle = s.color ?? '#3a4152';
      const w = cam.len(s.size[0]);
      const h = cam.len(s.size[1]);
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.restore();
    }

    drawHazards(ctx, cam, game);
    for (const f of game.fighters) this.drawFighter(f);
    this.drawWeapons(game);
    drawItems(ctx, cam, game);
    for (const o of this.overlays) o(ctx, cam, game);
  }

  private game: Game | null = null;

  private drawFighter(f: Fighter): void {
    const { ctx, cam } = this;
    ctx.lineCap = 'round';
    ctx.strokeStyle = f.alive ? f.color : '#6b6f7a';
    ctx.fillStyle = ctx.strokeStyle;
    for (const p of f.parts.values()) {
      const t = this.game!.pose(p.body);
      const a = t.a;
      if (p.halfLen === 0) {
        ctx.beginPath();
        ctx.arc(cam.x(t.x), cam.y(t.y), cam.len(p.radius), 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      const dx = -Math.sin(a) * p.halfLen;
      const dy = Math.cos(a) * p.halfLen;
      ctx.lineWidth = cam.len(p.radius * 2);
      ctx.beginPath();
      ctx.moveTo(cam.x(t.x - dx), cam.y(t.y - dy));
      ctx.lineTo(cam.x(t.x + dx), cam.y(t.y + dy));
      ctx.stroke();
    }
    if (f.blocking) {
      const h = this.game!.pose(f.parts.get('head')!.body);
      // 盾的大小和亮度随格挡耐久变小（T13）
      const k = Math.max(0, f.blockHp / 100);
      ctx.strokeStyle = k < 0.3 ? `rgba(255,140,120,${0.4 + 0.4 * k})` : `rgba(255,255,255,${0.35 + 0.35 * k})`;
      ctx.lineWidth = cam.len(0.04 + 0.05 * k);
      ctx.beginPath();
      ctx.arc(cam.x(h.x + f.facing * 0.35), cam.y(h.y - 0.25), cam.len(0.25 + 0.3 * k), -0.9, 0.9);
      ctx.stroke();
    }
  }

  /** Weapons (art from render/weaponArt.ts), tracers, projectiles, explosions. */
  private drawWeapons(game: Game): void {
    const { ctx, cam } = this;
    const ws = game.weapons;
    for (const w of ws.weapons) {
      const q = game.pose(w.body);
      const p = q;
      // weaponArt mirrors local x when flip=true; rotating by π as well turns that into a local-y mirror
      if (w.flip < 0) drawWeapon(ctx, cam, w.def, p.x, p.y, q.a + Math.PI, true);
      else drawWeapon(ctx, cam, w.def, p.x, p.y, q.a, false);
      if (w.holder < 0 && w.thrownBy < 0) {
        // floating label so players know what it is
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.font = `${Math.max(10, cam.len(0.3))}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(w.def.name, cam.x(p.x), cam.y(p.y + 0.35));
      }
    }
    ctx.lineCap = 'round';
    // 曳光 / 光束：按剩余时间淡出并变细；外圈加一层半透明光晕
    for (const t of ws.tracers) {
      const k = Math.max(0, Math.min(1, t.ttl / t.ttl0));
      ctx.strokeStyle = t.color;
      ctx.beginPath();
      ctx.moveTo(cam.x(t.x1), cam.y(t.y1));
      ctx.lineTo(cam.x(t.x2), cam.y(t.y2));
      ctx.globalAlpha = 0.25 * k;
      ctx.lineWidth = cam.len(t.width * 2.6 * (0.4 + 0.6 * k));
      ctx.stroke();
      ctx.globalAlpha = Math.min(1, 0.3 + k);
      ctx.lineWidth = cam.len(t.width * (0.3 + 0.7 * k));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const k = game.renderAlpha;
    for (const p0 of ws.projectiles) {
      // 弹丸位置在上一步与当前步之间插值
      const p = p0.px === undefined || p0.dead ? p0 : { ...p0, x: p0.px + (p0.x - p0.px) * k, y: p0.py! + (p0.y - p0.py!) * k };
      if (p.kind === 'grenade') {
        ctx.fillStyle = '#5c7c3a';
        ctx.beginPath();
        ctx.arc(cam.x(p.x), cam.y(p.y), cam.len(0.13), 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      // 拖尾：从旧到新逐渐变亮变粗
      const tr = p.trail;
      const n = tr.length / 2;
      ctx.strokeStyle = p.color;
      for (let i = 1; i < n; i++) {
        const k = i / (n - 1 || 1);
        ctx.globalAlpha = p.kind === 'snake' ? 0.25 + 0.6 * k : 0.15 + 0.5 * k;
        ctx.lineWidth = cam.len(p.width * (0.4 + 0.6 * k));
        ctx.beginPath();
        ctx.moveTo(cam.x(tr[i * 2 - 2]), cam.y(tr[i * 2 - 1]));
        ctx.lineTo(cam.x(tr[i * 2]), cam.y(tr[i * 2 + 1]));
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // 弹头：沿速度方向的短线段（火箭画粗一些、带尾焰）
      const sp = Math.hypot(p.vx, p.vy) || 1;
      const len = p.kind === 'rocket' ? 0.35 : 0.22;
      const hx = (p.vx / sp) * len;
      const hy = (p.vy / sp) * len;
      if (p.kind === 'rocket') {
        ctx.strokeStyle = '#ff9a3c';
        ctx.lineWidth = cam.len(0.1);
        ctx.beginPath();
        ctx.moveTo(cam.x(p.x - hx * 0.5), cam.y(p.y - hy * 0.5));
        ctx.lineTo(cam.x(p.x - hx * 1.4), cam.y(p.y - hy * 1.4));
        ctx.stroke();
      }
      ctx.strokeStyle = p.kind === 'rocket' ? '#e0e0e0' : '#fffbe8';
      ctx.lineWidth = cam.len(p.width);
      ctx.beginPath();
      ctx.moveTo(cam.x(p.x - hx * 0.5), cam.y(p.y - hy * 0.5));
      ctx.lineTo(cam.x(p.x + hx * 0.5), cam.y(p.y + hy * 0.5));
      ctx.stroke();
    }
    for (const b of ws.blasts) {
      const k = b.ttl / 0.35;
      ctx.fillStyle = `rgba(255,170,60,${0.5 * k})`;
      ctx.beginPath();
      ctx.arc(cam.x(b.x), cam.y(b.y), cam.len(b.r * (1.1 - k * 0.4)), 0, Math.PI * 2);
      ctx.fill();
    }
  }

}
