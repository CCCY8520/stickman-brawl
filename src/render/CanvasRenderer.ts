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

  render(game: Game, _alpha: number): void {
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

    for (const f of game.fighters) this.drawFighter(f);
    this.drawWeapons(game);
    for (const o of this.overlays) o(ctx, cam, game);
    this.drawHud(game);
  }

  private drawFighter(f: Fighter): void {
    const { ctx, cam } = this;
    ctx.lineCap = 'round';
    ctx.strokeStyle = f.alive ? f.color : '#6b6f7a';
    ctx.fillStyle = ctx.strokeStyle;
    for (const p of f.parts.values()) {
      const t = p.body.translation();
      const a = p.body.rotation();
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
      const h = f.parts.get('head')!.body.translation();
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = cam.len(0.06);
      ctx.beginPath();
      ctx.arc(cam.x(h.x + f.facing * 0.35), cam.y(h.y - 0.25), cam.len(0.5), -0.9, 0.9);
      ctx.stroke();
    }
  }

  /** Placeholder weapon art (rectangles). Task T3 provides render/weaponArt.ts to replace this. */
  private drawWeapons(game: Game): void {
    const { ctx, cam } = this;
    const ws = game.weapons;
    for (const w of ws.weapons) {
      const p = w.position;
      const { w: bw, h: bh } = w.def.body;
      ctx.save();
      ctx.translate(cam.x(p.x), cam.y(p.y));
      ctx.rotate(-w.angle);
      ctx.fillStyle = w.def.color ?? '#ccc';
      ctx.fillRect(-cam.len(bw / 2), -cam.len(bh / 2), cam.len(bw), cam.len(bh));
      if (w.def.muzzle) {
        ctx.fillStyle = '#111';
        const [mx] = w.def.muzzle;
        ctx.fillRect(cam.len(mx - 0.06), -cam.len(0.03), cam.len(0.06), cam.len(0.06));
      }
      ctx.restore();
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
    for (const t of ws.tracers) {
      ctx.strokeStyle = t.color;
      ctx.globalAlpha = Math.min(1, t.ttl / 0.07);
      ctx.lineWidth = cam.len(0.05);
      ctx.beginPath();
      ctx.moveTo(cam.x(t.x1), cam.y(t.y1));
      ctx.lineTo(cam.x(t.x2), cam.y(t.y2));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (const p of ws.projectiles) {
      ctx.fillStyle = p.kind === 'grenade' ? '#5c7c3a' : p.kind === 'rocket' ? '#e0e0e0' : '#ffe08a';
      ctx.beginPath();
      ctx.arc(cam.x(p.x), cam.y(p.y), cam.len(p.kind === 'bullet' ? 0.06 : 0.13), 0, Math.PI * 2);
      ctx.fill();
    }
    for (const b of ws.blasts) {
      const k = b.ttl / 0.35;
      ctx.fillStyle = `rgba(255,170,60,${0.5 * k})`;
      ctx.beginPath();
      ctx.arc(cam.x(b.x), cam.y(b.y), cam.len(b.r * (1.1 - k * 0.4)), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawHud(game: Game): void {
    const { ctx, canvas } = this;
    const pad = 16 * (window.devicePixelRatio || 1);
    const barW = canvas.width * 0.22;
    const barH = 12 * (window.devicePixelRatio || 1);
    ctx.font = `${14 * (window.devicePixelRatio || 1)}px system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    game.fighters.forEach((f, i) => {
      const right = i % 2 === 1;
      const x = right ? canvas.width - pad - barW : pad;
      const y = pad + Math.floor(i / 2) * (barH * 3);
      ctx.fillStyle = '#00000088';
      ctx.fillRect(x, y, barW, barH);
      ctx.fillStyle = f.color;
      ctx.fillRect(x, y, (barW * Math.max(0, f.hp)) / 100, barH);
      ctx.fillStyle = '#fff';
      ctx.textAlign = right ? 'right' : 'left';
      const held = game.weapons.held(f);
      const wtxt = held ? `  ${held.def.name} ${held.ammo}` : '';
      ctx.fillText(`P${i + 1}  ★${game.rounds.scores[i]}${wtxt}`, right ? x + barW : x, y + barH + 4);
    });

    const r = game.rounds;
    let msg = '';
    if (r.phase === 'countdown') msg = `第 ${r.round} 回合  ${Math.ceil(r.timer)}`;
    if (r.phase === 'roundOver') msg = r.lastWinner === null ? '平局' : `P${r.lastWinner + 1} 赢下本回合`;
    if (r.phase === 'matchOver') msg = `P${(r.lastWinner ?? 0) + 1} 获胜！按 Enter 再来一局`;
    if (msg) {
      ctx.textAlign = 'center';
      ctx.font = `bold ${36 * (window.devicePixelRatio || 1)}px system-ui, sans-serif`;
      ctx.fillStyle = '#fff';
      ctx.fillText(msg, canvas.width / 2, canvas.height * 0.18);
    }
  }
}
