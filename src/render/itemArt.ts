/**
 * T11 道具画法：散落的发光小方块（带一个字），以及玩家身上的效果光圈和剩余时间环。
 */
import type { Camera } from './Camera';
import type { Game } from '../game';
import { ITEM_GLYPH } from '../systems/ItemSystem';

export function drawItems(ctx: CanvasRenderingContext2D, cam: Camera, game: Game): void {
  const sys = game.items;
  if (!sys) return;
  const t = game.time;
  for (const it of sys.items) {
    if (it.removed) continue;
    const p = game.pose(it.body);
    const color = it.def.color ?? '#ffffff';
    const s = cam.len(0.42);
    const bob = Math.sin(t * 4 + p.x) * cam.len(0.04);
    const cx = cam.x(p.x);
    const cy = cam.y(p.y) + bob;
    // 光晕
    const g = ctx.createRadialGradient(cx, cy, s * 0.2, cx, cy, s * 1.4);
    g.addColorStop(0, color + 'aa');
    g.addColorStop(1, color + '00');
    ctx.fillStyle = g;
    ctx.fillRect(cx - s * 1.4, cy - s * 1.4, s * 2.8, s * 2.8);
    // 方块
    ctx.fillStyle = '#12151c';
    ctx.strokeStyle = color;
    ctx.lineWidth = cam.len(0.05);
    ctx.beginPath();
    ctx.roundRect(cx - s / 2, cy - s / 2, s, s, s * 0.2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = `bold ${Math.max(10, s * 0.62)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ITEM_GLYPH[it.def.effect] ?? '?', cx, cy + s * 0.03);
    // 快消失时闪烁
    if (it.age > 16 && Math.sin(t * 20) > 0) {
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(cx - s / 2, cy - s / 2, s, s);
    }
  }

  // 生效中的效果：每个效果一圈彩色环，环的长度 = 剩余时间比例
  for (const f of game.fighters) {
    if (!f.alive) continue;
    const list = sys.active.get(f.index);
    if (!list || list.length === 0) continue;
    const p = game.pose(f.torso);
    const cx = cam.x(p.x);
    const cy = cam.y(p.y);
    list.forEach((e, i) => {
      const color = e.def.color ?? '#fff';
      const r = cam.len(1.05 + i * 0.14);
      const k = Math.max(0, e.left / (e.def.duration || 1));
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.18;
      ctx.lineWidth = cam.len(0.08);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = e.left < 2 && Math.sin(game.time * 18) > 0 ? 0.35 : 0.9;
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (e.def.effect === 'bigFist') {
        const fp = f.fistPos();
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.arc(cam.x(fp.x), cam.y(fp.y), cam.len(0.2 * (e.def.params?.punchRangeScale ?? 1.3)), 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (e.def.effect === 'shield') {
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.12;
        ctx.beginPath();
        ctx.arc(cx, cy, cam.len(0.95), 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    });
  }
}
