import type { EventBus, GameEvents } from '../core/events';
import type { CanvasRenderer } from '../render/CanvasRenderer';
import type { Camera } from '../render/Camera';
import type { Game } from '../game';
import type { Fighter } from '../entities/stickman/Fighter';
import { PLAYER_COLORS } from '../entities/stickman/Fighter';

/**
 * T4 打击感特效：纯视觉，只订阅 game.bus 和读取 Game，不改模拟状态。
 * 粒子全部走对象池（同屏上限 600），通过 renderer.overlays 在场景之后绘制。
 */

const MAX_PARTICLES = 600;
const TAU = Math.PI * 2;
const GRAVITY = -22; // 与默认地图重力一致，只用于视觉粒子

type ParticleShape = 'dot' | 'line' | 'square' | 'star' | 'ring';

interface Particle {
  active: boolean;
  shape: ParticleShape;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  grow: number; // 半径/边长每秒增长量（负值收缩）
  color: string;
  alpha: number;
  gravity: number;
  drag: number;
  rot: number;
  vr: number;
  additive: boolean;
}

interface SpawnOptions {
  x: number;
  y: number;
  shape?: ParticleShape;
  vx?: number;
  vy?: number;
  life?: number;
  size?: number;
  grow?: number;
  color?: string;
  alpha?: number;
  gravity?: number;
  drag?: number;
  rot?: number;
  vr?: number;
  additive?: boolean;
}

const pool: Particle[] = [];
const free: number[] = [];
for (let i = 0; i < MAX_PARTICLES; i++) {
  pool.push({
    active: false,
    shape: 'dot',
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    maxLife: 1,
    size: 0,
    grow: 0,
    color: '#fff',
    alpha: 1,
    gravity: 0,
    drag: 0,
    rot: 0,
    vr: 0,
    additive: false,
  });
  free.push(i);
}

// ---------- 模块状态 ----------
let enabled = true;
let attached = false;
let camRef: Camera | null = null;
let lastFrame = 0;
/** 屏幕震动能量 0..1，实际偏移按 trauma² 计算 */
let trauma = 0;
/** 死亡慢动作的纯视觉计时（秒），不改模拟时间 */
let slowMo = 0;
/** 爆炸白闪计时（秒） */
let blastFlash = 0;
/** 受击闪白：玩家索引 → 剩余绘制帧数（只闪一帧） */
const flashFrames = new Map<number, number>();

// 事件在 fixedUpdate 中触发，此时拿不到 Game；先入队，绘制时再解析颜色和位置。
const pendingHits: GameEvents['hit'][] = [];
const pendingDeaths: GameEvents['death'][] = [];
const pendingRoundEnds: (number | null)[] = [];

// ---------- 小工具 ----------
const rand = (a: number, b: number): number => a + Math.random() * (b - a);

function fighterAt(game: Game, index: number): Fighter | undefined {
  return game.fighters.find((f) => f.index === index);
}

function spawn(o: SpawnOptions): void {
  const idx = free.pop();
  if (idx === undefined) return; // 同屏上限
  const p = pool[idx];
  p.active = true;
  p.shape = o.shape ?? 'dot';
  p.x = o.x;
  p.y = o.y;
  p.vx = o.vx ?? 0;
  p.vy = o.vy ?? 0;
  p.life = o.life ?? 0.4;
  p.maxLife = p.life;
  p.size = o.size ?? 0.06;
  p.grow = o.grow ?? 0;
  p.color = o.color ?? '#ffffff';
  p.alpha = o.alpha ?? 1;
  p.gravity = o.gravity ?? 0;
  p.drag = o.drag ?? 0;
  p.rot = o.rot ?? 0;
  p.vr = o.vr ?? 0;
  p.additive = o.additive ?? false;
}

function addTrauma(v: number): void {
  trauma = Math.min(1, trauma + v);
}

// ---------- 具体特效 ----------
function spawnDust(x: number, y: number, count: number, spread: number): void {
  for (let i = 0; i < count; i++) {
    const a = rand(0, TAU);
    const sp = rand(0.4, 1.8);
    spawn({
      x: x + rand(-0.18, 0.18),
      y: y + rand(-0.05, 0.1),
      vx: Math.cos(a) * sp * spread,
      vy: Math.abs(Math.sin(a)) * sp * 0.6 + rand(0.2, 0.9),
      life: rand(0.3, 0.65),
      size: rand(0.05, 0.1),
      grow: 0.55,
      color: '#c9d0dc',
      alpha: 0.32,
      gravity: -1.2,
      drag: 3.2,
    });
  }
}

/** 受击：火花 + 玩家颜色血粒子；格挡时换成白色火花和护盾环。 */
function spawnHit(e: GameEvents['hit'], game: Game): void {
  const victim = fighterAt(game, e.victim);
  const attacker = fighterAt(game, e.attacker);
  const color = victim?.color ?? PLAYER_COLORS[e.victim % PLAYER_COLORS.length];
  // 受击方向：从攻击者指向命中点；拿不到攻击者时用受击者朝向兜底。
  let dx = e.x - (attacker?.position.x ?? e.x - 1);
  let dy = e.y - (attacker?.position.y ?? e.y);
  const len = Math.hypot(dx, dy);
  if (len < 0.001) {
    dx = victim?.facing ?? 1;
    dy = 0.2;
  } else {
    dx /= len;
    dy /= len;
  }
  const base = Math.atan2(dy, dx);

  if (e.blocked) {
    for (let i = 0; i < 9; i++) {
      const a = base + rand(-1.1, 1.1);
      const sp = rand(3, 9);
      spawn({
        x: e.x + rand(-0.05, 0.05),
        y: e.y + rand(-0.05, 0.05),
        shape: 'line',
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: rand(0.14, 0.28),
        size: rand(0.02, 0.035),
        color: Math.random() < 0.5 ? '#ffffff' : '#dff3ff',
        gravity: -14,
        drag: 0.8,
        additive: true,
      });
    }
    // 护盾环
    spawn({
      x: e.x,
      y: e.y,
      shape: 'ring',
      size: 0.08,
      grow: 2.2,
      life: 0.22,
      color: '#eaf6ff',
      alpha: 0.8,
      additive: true,
    });
    return;
  }

  const heavy = e.damage / 12 < 0.6 ? 0.6 : e.damage / 12 > 2 ? 2 : e.damage / 12;
  // 火花（往受击方向喷）
  const sparks = Math.round(9 * heavy);
  for (let i = 0; i < sparks; i++) {
    const a = base + rand(-0.9, 0.9);
    const sp = rand(4, 10) * Math.sqrt(heavy);
    spawn({
      x: e.x + rand(-0.05, 0.05),
      y: e.y + rand(-0.05, 0.05),
      shape: 'line',
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      life: rand(0.15, 0.34),
      size: rand(0.02, 0.04),
      color: Math.random() < 0.5 ? '#ffd27a' : '#ff9a3c',
      gravity: -16,
      drag: 0.7,
      additive: true,
    });
  }
  // 血粒子（玩家颜色）
  const blood = Math.round(8 * heavy);
  for (let i = 0; i < blood; i++) {
    const a = base + rand(-0.55, 0.55);
    const sp = rand(1.5, 5) * Math.sqrt(heavy);
    spawn({
      x: e.x + rand(-0.04, 0.04),
      y: e.y + rand(-0.04, 0.04),
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp + rand(0.5, 2.2),
      life: rand(0.3, 0.7),
      size: rand(0.035, 0.085),
      color,
      alpha: 0.9,
      gravity: GRAVITY * 0.9,
      drag: 0.35,
    });
  }
}

/** 死亡：碎屑爆散 + 玩家颜色血，并触发 0.3 秒纯视觉慢动作。 */
function spawnDeath(e: GameEvents['death'], game: Game): void {
  const victim = fighterAt(game, e.player);
  const color = victim?.color ?? PLAYER_COLORS[e.player % PLAYER_COLORS.length];
  for (let i = 0; i < 18; i++) {
    const a = rand(0, TAU);
    const sp = rand(3, 10);
    spawn({
      x: e.x + rand(-0.15, 0.15),
      y: e.y + rand(-0.15, 0.15),
      shape: 'square',
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp + rand(1, 3),
      life: rand(0.5, 1.1),
      size: rand(0.05, 0.12),
      color: i % 3 === 0 ? color : '#555b68',
      gravity: GRAVITY,
      drag: 0.25,
      rot: rand(0, TAU),
      vr: rand(-10, 10),
    });
  }
  for (let i = 0; i < 12; i++) {
    const a = rand(0, TAU);
    const sp = rand(2, 6);
    spawn({
      x: e.x + rand(-0.1, 0.1),
      y: e.y + rand(-0.1, 0.1),
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp + rand(0.5, 2),
      life: rand(0.35, 0.8),
      size: rand(0.04, 0.08),
      color,
      gravity: GRAVITY * 0.9,
      drag: 0.3,
    });
  }
  spawn({
    x: e.x,
    y: e.y,
    shape: 'ring',
    size: 0.2,
    grow: 3,
    life: 0.35,
    color,
    alpha: 0.4,
    additive: true,
  });
  slowMo = Math.max(slowMo, 0.3);
}

/** 爆炸：冲击波圆环 + 烟 + 火花 + 碎屑。 */
function spawnExplosion(x: number, y: number, radius: number): void {
  spawn({
    x,
    y,
    shape: 'ring',
    size: 0.25,
    grow: radius * 1.8,
    life: 0.42,
    color: '#ffcf8a',
    alpha: 0.9,
    additive: true,
  });
  spawn({
    x,
    y,
    shape: 'ring',
    size: 0.15,
    grow: radius * 1.25,
    life: 0.28,
    color: '#fff6dd',
    alpha: 0.8,
    additive: true,
  });
  for (let i = 0; i < 14; i++) {
    const a = rand(0, TAU);
    const sp = rand(1, 4);
    spawn({
      x: x + rand(-0.3, 0.3),
      y: y + rand(-0.3, 0.3),
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp + rand(0.5, 2.2),
      life: rand(0.8, 1.4),
      size: rand(0.2, 0.35),
      grow: 0.5,
      color: i % 2 === 0 ? '#6a6f7a' : '#8b8f99',
      alpha: 0.5,
      gravity: 0.9,
      drag: 2.2,
    });
  }
  for (let i = 0; i < 18; i++) {
    const a = rand(0, TAU);
    const sp = rand(6, 16);
    spawn({
      x,
      y,
      shape: 'line',
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      life: rand(0.2, 0.5),
      size: rand(0.025, 0.045),
      color: Math.random() < 0.5 ? '#ffd27a' : '#ff9a3c',
      gravity: -18,
      drag: 0.6,
      additive: true,
    });
  }
  for (let i = 0; i < 10; i++) {
    const a = rand(0, TAU);
    const sp = rand(3, 9);
    spawn({
      x,
      y,
      shape: 'square',
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp + rand(1, 3),
      life: rand(0.5, 1),
      size: rand(0.05, 0.11),
      color: i % 2 === 0 ? '#3a3f4a' : '#7a5a3a',
      gravity: GRAVITY,
      drag: 0.3,
      rot: rand(0, TAU),
      vr: rand(-10, 10),
    });
  }
  addTrauma(0.45 + Math.min(0.3, radius * 0.08));
  blastFlash = Math.max(blastFlash, 0.12);
}

/** 回合结束：胜者周围星星与金色光环。 */
function spawnRoundStars(winner: number | null, game: Game): void {
  if (winner === null) return;
  // 组队模式下 winner 是队伍号：取该队一名存活队员
  const f = game.fighters.find((x) => x.alive && x.team === winner) ?? fighterAt(game, winner);
  const cx = f?.position.x ?? game.map.size[0] / 2;
  const cy = f?.position.y ?? game.map.size[1] / 2;
  for (let i = 0; i < 20; i++) {
    const a = rand(0, TAU);
    const r = rand(0.3, 1);
    spawn({
      x: cx + Math.cos(a) * r,
      y: cy + Math.sin(a) * r * 0.8,
      shape: 'star',
      vx: Math.cos(a) * rand(0.4, 1.6),
      vy: rand(0.6, 2.2),
      life: rand(1, 1.8),
      size: rand(0.07, 0.14),
      grow: -0.02,
      color: i % 2 === 0 ? '#ffe27a' : '#fff4b8',
      alpha: 0.95,
      gravity: 0.8,
      drag: 1.4,
      rot: rand(0, TAU),
      vr: rand(-4, 4),
      additive: true,
    });
  }
  spawn({
    x: cx,
    y: cy,
    shape: 'ring',
    size: 0.4,
    grow: 2.2,
    life: 0.5,
    color: '#ffe27a',
    alpha: 0.7,
    additive: true,
  });
}

// ---------- 更新与绘制 ----------
function updateParticles(dt: number): void {
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const p = pool[i];
    if (!p.active) continue;
    p.life -= dt;
    if (p.life <= 0) {
      p.active = false;
      free.push(i);
      continue;
    }
    p.vy += p.gravity * dt;
    const damp = Math.max(0, 1 - p.drag * dt);
    p.vx *= damp;
    p.vy *= damp;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.size = Math.max(0, p.size + p.grow * dt);
    p.rot += p.vr * dt;
  }
}

function drawParticles(ctx: CanvasRenderingContext2D, cam: Camera): void {
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const p = pool[i];
    if (!p.active) continue;
    const sx = cam.x(p.x);
    const sy = cam.y(p.y);
    const fade = p.life / p.maxLife;
    const alpha = p.alpha * Math.min(1, fade * 2.5);
    if (alpha <= 0) continue;
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = p.additive ? 'lighter' : 'source-over';
    switch (p.shape) {
      case 'dot': {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(0.5, cam.len(p.size)), 0, TAU);
        ctx.fill();
        break;
      }
      case 'line': {
        const k = 0.025;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, cam.len(p.size));
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - cam.len(p.vx * k), sy + cam.len(p.vy * k));
        ctx.stroke();
        break;
      }
      case 'square': {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        const s = cam.len(p.size);
        ctx.fillRect(-s / 2, -s / 2, s, s);
        ctx.restore();
        break;
      }
      case 'star': {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const r = k % 2 === 0 ? cam.len(p.size) : cam.len(p.size) * 0.42;
          const a = (k * Math.PI) / 4;
          const px = Math.cos(a) * r;
          const py = Math.sin(a) * r;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        break;
      }
      case 'ring': {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, cam.len(0.035));
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(0.5, cam.len(p.size)), 0, TAU);
        ctx.stroke();
        break;
      }
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

/** 受击闪白：在正常火柴人之上叠一层白色剪影，只画一帧。 */
function drawFlash(ctx: CanvasRenderingContext2D, cam: Camera, f: Fighter): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (const p of f.parts.values()) {
    const t = p.body.translation();
    const a = p.body.rotation();
    if (p.halfLen === 0) {
      ctx.beginPath();
      ctx.arc(cam.x(t.x), cam.y(t.y), cam.len(p.radius), 0, TAU);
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
  ctx.restore();
}

function drawSlowMo(ctx: CanvasRenderingContext2D): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const k = Math.min(1, slowMo / 0.3);
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.28, w / 2, h / 2, Math.max(w, h) * 0.72);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(10,12,22,${0.5 * k})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}
/**
 * 天空武器落点提示：预告阶段青色脉冲圈，落下后金色圈 + 下落虚线 + 武器名。
 * 只读 game.weapons.dropHints；计时来自模拟时间，暂停时自动冻结。
 */
function drawDropHints(ctx: CanvasRenderingContext2D, cam: Camera, game: Game): void {
  const hints = game.weapons?.dropHints;
  if (!hints || hints.length === 0) return;
  for (const h of hints) {
    const fade = Math.min(1, h.ttl / 0.3);
    if (fade <= 0) continue;
    const sx = cam.x(h.x);
    const sy = cam.y(h.y);
    const rgb = h.falling ? '255,206,96' : '110,214,255';
    const pulse = 0.5 + 0.5 * Math.sin(h.t * (h.falling ? 10 : 6));
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    // 落点圈：外圈脉冲扩散，内圈固定，保证落点一眼可读
    ctx.strokeStyle = `rgba(${rgb},${0.35 + 0.4 * (1 - pulse)})`;
    ctx.lineWidth = Math.max(1.5, cam.len(0.04));
    ctx.beginPath();
    ctx.arc(sx, sy, cam.len(0.55 + 0.35 * pulse), 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = `rgba(${rgb},0.95)`;
    ctx.beginPath();
    ctx.arc(sx, sy, cam.len(0.5), 0, TAU);
    ctx.stroke();
    // 中心点 + 指向落点的箭头
    ctx.fillStyle = `rgba(${rgb},0.95)`;
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(1, cam.len(0.06)), 0, TAU);
    ctx.fill();
    const arrowY = sy - cam.len(0.9 + 0.25 * pulse);
    ctx.strokeStyle = `rgba(${rgb},0.95)`;
    ctx.lineWidth = Math.max(2, cam.len(0.06));
    ctx.beginPath();
    ctx.moveTo(sx - cam.len(0.16), arrowY - cam.len(0.14));
    ctx.lineTo(sx, arrowY);
    ctx.lineTo(sx + cam.len(0.16), arrowY - cam.len(0.14));
    ctx.stroke();
    // 落点上方虚线光柱
    const beamH = h.falling ? 2.4 : 1.2;
    ctx.setLineDash([cam.len(0.16), cam.len(0.12)]);
    ctx.strokeStyle = `rgba(${rgb},0.3)`;
    ctx.lineWidth = Math.max(1, cam.len(0.035));
    ctx.beginPath();
    ctx.moveTo(sx, sy - cam.len(0.35));
    ctx.lineTo(sx, sy - cam.len(beamH));
    ctx.stroke();
    ctx.setLineDash([]);
    // 武器名（带深色描边，任何背景都可读）
    ctx.globalCompositeOperation = 'source-over';
    const fs = Math.max(11, cam.len(0.34));
    ctx.font = `bold ${fs}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = Math.max(2, fs * 0.18);
    ctx.strokeStyle = 'rgba(12,16,26,0.85)';
    ctx.strokeText(h.name, sx, sy - cam.len(beamH) - cam.len(0.08));
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.fillText(h.name, sx, sy - cam.len(beamH) - cam.len(0.08));
    ctx.restore();
  }
}

// ---------- 挂载 ----------
export function attachEffects(bus: EventBus, renderer: CanvasRenderer): void {
  if (attached) return;
  attached = true;
  camRef = renderer.cam;

  // 记录上一帧的落地状态，用来在着地瞬间扬尘（落地没有专门事件）。
  const lastFighters = new Map<number, Fighter>();
  const wasGrounded = new Map<number, boolean>();

  bus.on('hit', (e) => {
    if (!enabled) return;
    pendingHits.push(e);
    flashFrames.set(e.victim, 1);
    addTrauma(e.blocked ? 0.12 : 0.3 + Math.min(0.25, e.damage / 120));
  });

  bus.on('jump', (e) => {
    if (!enabled) return;
    // 事件坐标是躯干位置，脚底大约再低 0.9 米。
    spawnDust(e.x, e.y - 0.9, e.air ? 4 : 6, 1.2);
  });

  bus.on('guardBreak', (e) => {
    if (!enabled) return;
    // 破盾：一圈白色碎片
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      spawn({ x: e.x + Math.cos(a) * 0.5, y: e.y + 0.4 + Math.sin(a) * 0.5, shape: 'dot', vx: Math.cos(a) * 4, vy: Math.sin(a) * 4 + 1, life: 0.4, size: 0.06, color: '#e8f0ff', alpha: 0.9, gravity: 4, drag: 2 });
    }
    addTrauma(0.35);
  });

  bus.on('knockdown', (e) => {
    if (!enabled) return;
    spawnDust(e.x, e.y - 0.9, 8, 1.6);
  });

  bus.on('death', (e) => {
    if (!enabled) return;
    pendingDeaths.push(e);
    addTrauma(0.4);
  });

  bus.on('explosion', (e) => {
    if (!enabled) return;
    spawnExplosion(e.x, e.y, e.radius);
  });

  bus.on('roundEnd', (e) => {
    if (!enabled) return;
    pendingRoundEnds.push(e.winner);
  });

  renderer.overlays.push((ctx, cam, game) => {
    const now = performance.now();
    const dt = lastFrame === 0 ? 0 : Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;

    if (!enabled) {
      cam.shakeX = 0;
      cam.shakeY = 0;
      return;
    }

    // 1. 把 fixedUpdate 期间记录的事件解析成粒子
    for (const e of pendingHits) spawnHit(e, game);
    pendingHits.length = 0;
    for (const e of pendingDeaths) spawnDeath(e, game);
    pendingDeaths.length = 0;
    for (const w of pendingRoundEnds) spawnRoundStars(w, game);
    pendingRoundEnds.length = 0;

    // 2. 落地扬尘（按 Fighter 实例区分，换回合后重置）
    for (const f of game.fighters) {
      const prev = lastFighters.get(f.index);
      if (prev !== f) {
        lastFighters.set(f.index, f);
        wasGrounded.set(f.index, f.grounded);
        flashFrames.delete(f.index);
        continue;
      }
      const grounded = wasGrounded.get(f.index) ?? f.grounded;
      if (!grounded && f.grounded && f.alive) {
        spawnDust(f.position.x, f.position.y - 0.9, 7, 1.1);
      }
      wasGrounded.set(f.index, f.grounded);
    }

    // 3. 粒子更新：慢动作只影响特效自身的视觉速度
    const timeScale = slowMo > 0 ? 0.35 : 1;
    updateParticles(dt * timeScale);
    slowMo = Math.max(0, slowMo - dt);
    blastFlash = Math.max(0, blastFlash - dt);

    // 4. 震屏：trauma² 模型，能量线性衰减
    trauma = Math.max(0, trauma - dt * 2.2);
    const amp = trauma * trauma * 22 * (window.devicePixelRatio || 1);
    cam.shakeX = amp > 0.01 ? rand(-amp, amp) : 0;
    cam.shakeY = amp > 0.01 ? rand(-amp, amp) : 0;

    // 5. 闪白剪影（画完即清，保证只有一帧）
    for (const [index, frames] of flashFrames) {
      if (frames <= 0) continue;
      const f = fighterAt(game, index);
      if (f) drawFlash(ctx, cam, f);
    }
    flashFrames.clear();

    // 6. 天空武器落点提示
    drawDropHints(ctx, cam, game);
    // 7. 粒子与全屏效果
    drawParticles(ctx, cam);
    if (blastFlash > 0) {
      ctx.fillStyle = `rgba(255,240,200,${0.22 * (blastFlash / 0.12)})`;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
    if (slowMo > 0) drawSlowMo(ctx);
  });
}

/** 关闭后不再产生或绘制任何特效（已存在的粒子立即清空，震屏归零）。 */
export function setFxEnabled(value: boolean): void {
  enabled = value;
  if (value) return;
  for (const p of pool) p.active = false;
  free.length = 0;
  for (let i = 0; i < MAX_PARTICLES; i++) free.push(i);
  pendingHits.length = 0;
  pendingDeaths.length = 0;
  pendingRoundEnds.length = 0;
  flashFrames.clear();
  trauma = 0;
  slowMo = 0;
  blastFlash = 0;
  if (camRef) {
    camRef.shakeX = 0;
    camRef.shakeY = 0;
  }
}
