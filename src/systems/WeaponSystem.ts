import { RAPIER } from '../physics/rapier';
import type { Fighter, PartName } from '../entities/stickman/Fighter';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { EventBus, GameEvents } from '../core/events';
import type { Rng } from '../core/rng';
import type { MapDef, WeaponDef } from '../data/types';
import type { PlayerInput } from '../core/input/types';
import { G_ALL, G_PROJECTILE, G_WEAPON, G_WORLD, QUERY_WORLD_ONLY, fighterBit, groups } from '../physics/groups';
import { Weapon } from './weapons/Weapon';
type Collider = InstanceType<typeof RAPIER.Collider>;
import { Spawner } from './weapons/Spawner';
import { reflect, segmentHit, snakeOffset, spunCooldown, tracerStyle, type V2 } from './weapons/projectiles';

export const WEAPON_TUNING = {
  autoPickupRange: 0.75,
  interactPickupRange: 1.4,
  throwSpeed: 15,
  throwSpin: 14,
  thrownDamage: 40,
  thrownMinSpeed: 6,
  thrownKnockback: 6,
  pickupBlock: 0.5,
  knockAwayChance: 0.3, // punch/melee hit not on the weapon arm
  meleeTime: 0.3,
  meleeActive: [0.05, 0.22] as [number, number],
  grenadeFuse: 2.2,
  grenadeRadius: 0.12,
  rocketArm: 0.08, // s before a rocket can hit its owner's own body (never) / walls
  tracerTtl: 0.07,
  blastTtl: 0.35,
  /** 首件空投提前预告秒数：给双方从出生点跑到落点的时间 */
  firstDropTelegraph: 1.2,
};
const W = WEAPON_TUNING;

const ALL_FIGHTERS = fighterBit(0) | fighterBit(1) | fighterBit(2) | fighterBit(3);
/** ray/shape query groups: hit world + every fighter except `owner` */
const hitGroups = (owner: number) => groups(G_ALL, G_WORLD | (ALL_FIGHTERS & ~(owner >= 0 ? fighterBit(owner) : 0)));

export interface Tracer {
  x1: number; y1: number; x2: number; y2: number;
  ttl: number; ttl0: number; // 剩余 / 初始停留时间（渲染按比例淡出变细）
  color: string; width: number;
}
export interface Projectile {
  kind: 'rocket' | 'grenade' | 'bullet' | 'snake';
  def: WeaponDef;
  owner: number;
  x: number; y: number; vx: number; vy: number;
  t: number;
  body?: InstanceType<typeof RAPIER.RigidBody>; // grenades are real bodies
  dead: boolean;
  /** 上一个固定步的位置（渲染插值） */
  px?: number;
  py?: number;
  // ---- T9 弹道 ----
  dist: number; maxDist: number; // 已飞行 / 最大距离
  bounces: number; pierce: number;
  hitSet: Set<number>; // 已穿透过的玩家，避免重复命中
  gravity: number;
  base?: { x: number; y: number }; // 蛇形弹的基准线位置
  trail: number[]; // 最近几个位置 [x0,y0,x1,y1,...]，渲染拖尾
  color: string; width: number;
}
export interface Blast {
  x: number; y: number; r: number; ttl: number;
}
/** 天空掉落的落点提示：预告阶段先画落点，武器落下后继续标到落地为止。 */
export interface DropHint {
  x: number; y: number; // 落点（世界坐标）
  name: string; // 武器名（中文，直接画给玩家看）
  t: number; // 已存在时长（模拟秒；暂停时不增长，动画也随之冻结）
  ttl: number; // 剩余显示时长（秒）
  falling: boolean; // false = 还没掉下来（预告），true = 武器正在下落
  first: boolean; // 是否首件空投
  weapon?: Weapon; // 已生成的武器，用于落地后收起提示
}

/**
 * M2: weapons fall from the sky, get picked up (auto on touch or interact key), fired, thrown,
 * knocked out of hands, and vanish when out of ammo.
 */
export class WeaponSystem {
  readonly weapons: Weapon[] = [];
  readonly projectiles: Projectile[] = [];
  readonly tracers: Tracer[] = [];
  readonly blasts: Blast[] = [];
  /** 落点提示（渲染层只读；首件空投会提前预告） */
  readonly dropHints: DropHint[] = [];
  private spawner: Spawner;
  /** 子弹 / 射线打到非火柴人的碰撞体时回调（HazardSystem 用来点燃油桶） */
  onWorldHit: ((c: Collider, x: number, y: number) => void) | null = null;
  private map: MapDef | null = null;
  private pendingHits: GameEvents['hit'][] = [];
  private unsub: () => void;
  private fighters: Fighter[] = [];
  /** 本回合首件空投尚未落下 */
  private firstDropPending = false;
  /** 预告阶段就抽好的首件空投（保证提示上的武器名与实际掉落一致） */
  private pendingFirst: { def: WeaponDef; x: number; y: number; top: number } | null = null;

  constructor(
    private phys: PhysicsWorld,
    private bus: EventBus,
    private rng: Rng,
    private defs: WeaponDef[],
  ) {
    this.unsub = bus.on('hit', (e) => this.pendingHits.push(e));
    this.spawner = new Spawner(rng, defs, this.spawn.bind(this));
    this.spawner.dropFirst = () => this.dropPlannedFirst();
  }

  destroy(): void {
    this.unsub();
  }

  resetRound(map: MapDef): void {
    this.map = map;
    this.spawner.reset(map.weaponSpawns);
    this.firstDropPending = !!map.weaponSpawns && this.defs.length > 0;
    this.pendingFirst = null;
    this.dropHints.length = 0;
  }

  /** Spawn a weapon by id at a position (debug, tests, map-placed weapons). */
  spawn(id: string, x: number, y: number, angle = 0): Weapon | null {
    const def = this.defs.find((d) => d.id === id);
    if (!def) return null;
    const w = new Weapon(def, this.phys, x, y, angle);
    this.weapons.push(w);
    this.bus.emit('weaponSpawn', { weapon: def.id, x, y });
    return w;
  }

  held(f: Fighter): Weapon | undefined {
    return this.weapons.find((w) => w.holder === f.index && !w.removed);
  }

  update(dt: number, fighters: Fighter[], inputs: PlayerInput[]): void {
    this.fighters = fighters;
    this.updateSpawner(dt);
    this.updateDropHints(dt);
    this.processHits();

    for (const f of fighters) {
      const w = this.held(f);
      if (w && !f.alive) {
        this.drop(f, w, 'death');
        continue;
      }
      if (!f.alive) continue;
      const input = inputs[f.index];
      if (!input) continue;
      if (w) this.updateHeld(dt, f, w, input);
      else this.tryPickup(f, input);
    }

    for (const w of this.weapons) {
      if (w.removed) continue;
      w.pickupBlockT = Math.max(0, w.pickupBlockT - dt);
      if (w.holder < 0) {
        if (w.thrownBy >= 0) this.updateThrown(w);
        if (this.map && w.position.y < this.map.killY - 2) w.destroy();
      }
    }
    this.updateProjectiles(dt);

    for (const t of this.tracers) t.ttl -= dt;
    for (const b of this.blasts) b.ttl -= dt;
    prune(this.tracers, (t) => t.ttl > 0);
    prune(this.blasts, (b) => b.ttl > 0);
    prune(this.weapons, (w) => !w.removed);
    prune(this.projectiles, (p) => !p.dead);
  }

  // ---------------------------------------------------------------- spawning
  // 掉落计时与上限在 Spawner；这里只负责首件空投的预告和落点。
  private updateSpawner(dt: number): void {
    const ws = this.map?.weaponSpawns;
    if (!ws || this.defs.length === 0) return;
    if (this.firstDropPending && !this.pendingFirst && this.spawner.dropCount === 0 && this.spawner.timeLeft <= W.firstDropTelegraph) {
      this.pendingFirst = this.planFirstDrop(ws);
      if (this.pendingFirst) {
        this.dropHints.push({
          x: this.pendingFirst.x, y: this.pendingFirst.y, name: this.pendingFirst.def.name,
          t: 0, ttl: W.firstDropTelegraph + 2.4, falling: false, first: true,
        });
      } else {
        this.firstDropPending = false; // 没有可用落点就退回普通随机掉落
      }
    }
    this.spawner.update(dt, this.fighters, this.weapons);
  }

  /** Spawner 到点时调用：把预告好的首件武器从落点正上方垂直放下。 */
  private dropPlannedFirst(): Weapon | null {
    const planned = this.pendingFirst;
    this.firstDropPending = false;
    this.pendingFirst = null;
    if (!planned) return null;
    const w = this.spawn(planned.def.id, planned.x, planned.top, 0);
    if (!w) return null;
    w.body.setAngvel(0, true);
    const hint = this.dropHints.find((h) => h.first && !h.falling);
    if (hint) {
      hint.falling = true;
      hint.weapon = w;
      hint.t = 0; // 下落阶段重新计时：落地判定要等真正开始下坠后再生效
      hint.ttl = 2.6;
    }
    return w;
  }

  /**
   * 首件空投的固定落点：两名主出生点连线的中点，向地图下方投射找到第一块地面。
   * 基础擂台上正好是中央高台，双方路程相同，可走侧台普通跳或平地二段跳上去。
   */
  private planFirstDrop(ws: NonNullable<MapDef['weaponSpawns']>): { def: WeaponDef; x: number; y: number; top: number } | null {
    const pool = ws.pool ? this.defs.filter((d) => ws.pool!.includes(d.id)) : this.defs;
    if (pool.length === 0) return null;
    const def = this.rng.weighted(pool);
    const [[x0, y0], [x1, y1]] = ws.area;
    const spawns = this.map?.spawns ?? [];
    const ax = spawns[0]?.[0];
    const bx = spawns[1]?.[0];
    const mid = ax !== undefined && bx !== undefined ? (ax + bx) / 2 : (x0 + x1) / 2;
    const x = Math.min(Math.max(mid, Math.min(x0, x1)), Math.max(x0, x1));
    const top = Math.max(y1, y0);
    const y = this.findLanding(x, top);
    return { def, x, y, top: Math.max(top, y + 1) };
  }

  /** 从 (x, fromY) 向下找第一块静态地面，返回其顶面高度。 */
  private findLanding(x: number, fromY: number): number {
    const map = this.map;
    if (!map) return fromY;
    const start = fromY + 0.05;
    const range = start - (map.killY - 1);
    if (range <= 0) return fromY;
    const hit = this.phys.world.castRay(new RAPIER.Ray({ x, y: start }, { x: 0, y: -1 }), range, true, undefined, QUERY_WORLD_ONLY);
    return hit ? start - hit.timeOfImpact : Math.max(map.killY + 1, 0);
  }

  private updateDropHints(dt: number): void {
    for (const h of this.dropHints) {
      h.t += dt;
      h.ttl -= dt;
      const w = h.weapon;
      if (w && (w.removed || w.holder >= 0)) h.ttl = Math.min(h.ttl, 0.15); // 已被捡起 / 消失，快速淡出
      else if (w && h.t > 0.6 && w.speed < 0.6) h.ttl = Math.min(h.ttl, 0.15); // 已落地
    }
    prune(this.dropHints, (h) => h.ttl > 0);
  }

  // ---------------------------------------------------------------- pickup / drop / throw
  private tryPickup(f: Fighter, input: PlayerInput): void {
    const wants = input.pressed.has('interact');
    const hand = f.fistPos();
    const torso = f.position;
    let best: Weapon | null = null;
    let bestD = Infinity;
    for (const w of this.weapons) {
      if (w.removed || w.holder >= 0) continue;
      if (w.pickupBlockBy === f.index && w.pickupBlockT > 0) continue;
      if (w.thrownBy >= 0 && w.speed > W.thrownMinSpeed) continue; // can't catch a flying weapon
      const p = w.position;
      const d = Math.min(Math.hypot(p.x - hand.x, p.y - hand.y), Math.hypot(p.x - torso.x, p.y - torso.y));
      const range = wants ? W.interactPickupRange : W.autoPickupRange;
      if (d < range && d < bestD) {
        best = w;
        bestD = d;
      }
    }
    if (!best) return;
    best.grab(f.index);
    f.weapon = { def: best.def };
    this.bus.emit('pickup', { player: f.index, weapon: best.def.id });
  }

  private drop(f: Fighter, w: Weapon, reason: 'knocked' | 'death' | 'empty', vx = 0, vy = 2): void {
    f.weapon = null;
    f.armOverride = null;
    if (reason === 'empty') {
      w.destroy();
    } else {
      const v = f.torso.linvel();
      w.release(v.x + vx, v.y + vy, this.rng.range(-6, 6));
      w.pickupBlockBy = f.index;
      w.pickupBlockT = W.pickupBlock;
    }
    this.bus.emit('weaponDrop', { player: f.index, weapon: w.def.id, reason });
  }

  private throwWeapon(f: Fighter, w: Weapon): void {
    f.weapon = null;
    f.armOverride = null;
    const v = f.torso.linvel();
    w.release(v.x + f.aim.x * W.throwSpeed, v.y + f.aim.y * W.throwSpeed + 1.5, -f.facing * W.throwSpin);
    w.thrownBy = f.index;
    w.thrownHit.clear();
    w.pickupBlockBy = f.index;
    w.pickupBlockT = W.pickupBlock;
    this.bus.emit('throw', { player: f.index, weapon: w.def.id });
  }

  private updateThrown(w: Weapon): void {
    if (w.speed < W.thrownMinSpeed) {
      if (w.speed < 2) w.thrownBy = -1;
      return;
    }
    const shape = w.collider.shape;
    const found = this.queryFighters(w.position, w.angle, shape, w.thrownBy, w.thrownHit);
    const v = w.body.linvel();
    const sp = Math.hypot(v.x, v.y) || 1;
    for (const { f, part } of found) {
      w.thrownHit.add(f.index);
      const kb = W.thrownKnockback;
      f.takeHit(w.thrownBy, W.thrownDamage, { x: (v.x / sp) * kb, y: (v.y / sp) * kb + 1 }, w.position, part, 'thrown');
      w.body.setLinvel({ x: v.x * 0.3, y: v.y * 0.3 }, true);
    }
  }

  /** Knock weapons out of hands when hit on the weapon arm (or by chance) with punches/melee. */
  private processHits(): void {
    const hits = this.pendingHits;
    this.pendingHits = [];
    for (const h of hits) {
      if (h.blocked || (h.source !== 'punch' && h.source !== 'melee' && h.source !== 'thrown')) continue;
      const victim = this.fighters.find((f) => f.index === h.victim);
      if (!victim?.alive) continue;
      const w = this.held(victim);
      if (!w) continue;
      if ((h.part && victim.isFrontArm(h.part)) || this.rng.next() < W.knockAwayChance) {
        const dir = Math.sign(victim.position.x - h.x) || 1;
        this.drop(victim, w, 'knocked', dir * 4, 4);
      }
    }
  }

  // ---------------------------------------------------------------- held weapon
  private updateHeld(dt: number, f: Fighter, w: Weapon, input: PlayerInput): void {
    w.cooldown = Math.max(0, w.cooldown - dt);
    // weapon angle follows the physical forearm (wobble + recoil feel like Stick Fight)
    const fore = f.parts.get(f.facing > 0 ? 'lowerArmR' : 'lowerArmL')!.body;
    const angle = fore.rotation() - Math.PI / 2;
    w.holdAt(f.fistPos(), angle, f.facing);

    if (input.pressed.has('interact')) {
      this.throwWeapon(f, w);
      return;
    }
    const def = w.def;
    if (def.kind === 'melee') {
      this.updateMelee(dt, f, w, input);
      return;
    }
    const fire = def.fire;
    if (!fire) return;
    let trigger = false;
    if (fire.spinUp) {
      // 加特林：按住先预热，松开慢慢停转
      const holding = input.held.has('attack');
      w.spin = holding ? Math.min(1, w.spin + dt / fire.spinUp) : Math.max(0, w.spin - (dt / fire.spinUp) * 1.5);
    }
    if (fire.mode === 'auto') trigger = input.held.has('attack') && (!fire.spinUp || w.spin > 0.2);
    else if (fire.mode === 'burst') {
      if (input.pressed.has('attack') && w.burstLeft === 0) w.burstLeft = fire.burst ?? 3;
      trigger = w.burstLeft > 0;
    } else trigger = input.pressed.has('attack');
    if (!trigger || w.cooldown > 0 || w.ammo <= 0) return;

    w.cooldown = fire.spinUp ? spunCooldown(fire.cooldown, w.spin) : fire.cooldown;
    if (w.burstLeft > 0) w.burstLeft--;
    w.ammo--;
    if (def.kind === 'throwable') this.launchGrenade(f, w);
    else this.shoot(f, w, angle);
    if (w.ammo <= 0) this.drop(f, w, 'empty');
  }

  private shoot(f: Fighter, w: Weapon, angle: number): void {
    const def = w.def;
    const fire = def.fire!;
    const [mx, my] = def.muzzle ?? [def.body.w / 2, 0];
    const muzzle = w.toWorld(mx, my);
    const pellets = fire.pellets ?? 1;
    const spread = ((fire.spreadDeg ?? 0) * Math.PI) / 180;
    this.bus.emit('fire', { player: f.index, weapon: def.id, x: muzzle.x, y: muzzle.y });

    const style = tracerStyle(def);
    for (let i = 0; i < pellets; i++) {
      // 霰弹在扩散角内随机分布；单发也在扩散角内随机
      const a = angle + this.rng.range(-spread / 2, spread / 2);
      const dir = { x: Math.cos(a), y: Math.sin(a) };
      const jitter = fire.rangeJitter ?? (pellets > 1 ? 0.2 : 0);
      const range = (fire.range ?? 30) * (1 + this.rng.range(-jitter, jitter));
      const p = fire.projectile;
      if (p === 'rocket' || p === 'bullet' || p === 'snake') {
        const sp = fire.speed ?? 20;
        this.projectiles.push({
          kind: p, def, owner: f.index,
          x: muzzle.x, y: muzzle.y, vx: dir.x * sp, vy: dir.y * sp, t: 0, dead: false,
          dist: 0, maxDist: p === 'rocket' ? 80 : range,
          bounces: fire.bounces ?? 0, pierce: fire.pierce ?? 0, hitSet: new Set(),
          gravity: fire.gravity ?? 0,
          base: p === 'snake' ? { x: muzzle.x, y: muzzle.y } : undefined,
          trail: [muzzle.x, muzzle.y], color: style.color, width: style.width,
        });
      } else {
        this.beam(f.index, muzzle, dir, range, def, p === 'laser');
      }
    }
    // recoil: push the shooter + kick the forearm up
    const r = def.recoil;
    if (r) {
      const back = { x: -Math.cos(angle) * r.impulse, y: -Math.sin(angle) * r.impulse };
      f.torso.applyImpulse({ x: back.x * 0.6, y: back.y * 0.6 }, true);
      const fore = f.parts.get(f.facing > 0 ? 'lowerArmR' : 'lowerArmL')!.body;
      fore.applyImpulse({ x: back.x * 0.15, y: back.y * 0.15 }, true);
      fore.applyTorqueImpulse((r.torque ?? 0) * 0.02 * f.facing, true);
    }
  }

  /** 当前正在挥砍、能反弹子弹的剑：剑身线段（世界坐标）。 */
  private reflectingBlades(): { owner: number; a: V2; d: V2 }[] {
    const out: { owner: number; a: V2; d: V2 }[] = [];
    for (const w of this.weapons) {
      if (w.removed || w.holder < 0 || w.swingT < 0 || !w.def.melee?.reflectsBullets) continue;
      const half = w.def.body.w / 2 + 0.15; // 稍微放宽判定，手感更好
      const a = w.toWorld(-half, 0);
      const b = w.toWorld(half, 0);
      out.push({ owner: w.holder, a, d: { x: b.x - a.x, y: b.y - a.y } });
    }
    return out;
  }

  /** 子弹 / 射线从正面打到格挡中的玩家时反弹。 */
  private blocksBullet(victim: Fighter, at: V2): boolean {
    return victim.blocking && Math.sign(at.x - victim.position.x) === victim.facing;
  }

  private emitDeflect(attacker: number, victim: number, at: V2, part: PartName): void {
    this.bus.emit('hit', { attacker, victim, x: at.x, y: at.y, damage: 0, blocked: true, part, source: 'bullet' });
  }

  /**
   * 瞬发射线（普通 hitscan 与激光）：可被剑和格挡反弹，激光还能穿透 pierce 人、碰墙镜面反射 bounces 次。
   * 每一段都留下一条曳光。
   */
  private beam(owner: number, from: V2, dir: V2, range: number, def: WeaponDef, isLaser: boolean): void {
    const fire = def.fire!;
    const style = tracerStyle(def);
    let pierce = fire.pierce ?? 0;
    let bounces = fire.bounces ?? 0;
    let left = range;
    let pos = { ...from };
    let d = { ...dir };
    let shooter = owner;
    const hitSet = new Set<number>();
    const blades = this.reflectingBlades();
    for (let seg = 0; seg < 8 && left > 0.01; seg++) {
      const ray = new RAPIER.Ray(pos, d);
      const pred = (c: Collider) => {
        const tag = this.phys.tagOf(c);
        return !(tag?.kind === 'fighter' && hitSet.has(tag.owner!));
      };
      const hit = this.phys.world.castRayAndGetNormal(ray, left, true, undefined, hitGroups(shooter), undefined, undefined, pred);
      let toi = hit ? hit.timeOfImpact : left;
      // 剑在射线路径上更近：反弹回去，归挥剑者所有
      let blade: { owner: number; t: number } | null = null;
      for (const b of blades) {
        if (b.owner === shooter) continue;
        const t = segmentHit(pos, { x: d.x * toi, y: d.y * toi }, b.a, b.d);
        if (t !== null && (!blade || t < blade.t)) blade = { owner: b.owner, t };
      }
      if (blade) toi *= blade.t;
      const end = { x: pos.x + d.x * toi, y: pos.y + d.y * toi };
      this.pushTracer(pos, end, style);
      left -= toi;
      if (blade) {
        this.bus.emit('melee', { player: blade.owner, weapon: 'deflect', x: end.x, y: end.y });
        shooter = blade.owner;
        d = { x: -d.x, y: -d.y };
        pos = { x: end.x + d.x * 0.05, y: end.y + d.y * 0.05 };
        hitSet.clear();
        continue;
      }
      if (!hit) return;
      const tag = this.phys.tagOf(hit.collider);
      if (tag?.kind === 'fighter') {
        const victim = this.fighters.find((x) => x.index === tag.owner);
        if (!victim) return;
        if (this.blocksBullet(victim, end)) {
          this.emitDeflect(shooter, victim.index, end, tag.part as PartName);
          shooter = victim.index;
          d = { x: -d.x, y: -d.y };
          pos = { x: end.x + d.x * 0.05, y: end.y + d.y * 0.05 };
          hitSet.clear();
          continue;
        }
        victim.takeHit(shooter, fire.damage, { x: d.x * fire.knockback, y: d.y * fire.knockback }, end, tag.part as PartName, 'bullet');
        if (pierce <= 0) return;
        pierce--;
        hitSet.add(victim.index);
        pos = end;
        continue;
      }
      // 打到墙或箱子
      this.onWorldHit?.(hit.collider, end.x, end.y);
      if (!isLaser || bounces <= 0) return;
      bounces--;
      d = reflect(d, hit.normal);
      pos = { x: end.x + hit.normal.x * 0.02, y: end.y + hit.normal.y * 0.02 };
    }
  }

  private pushTracer(a: V2, b: V2, style: { color: string; width: number; ttl: number }): void {
    this.tracers.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, ttl: style.ttl, ttl0: style.ttl, color: style.color, width: style.width });
  }

  private updateMelee(dt: number, f: Fighter, w: Weapon, input: PlayerInput): void {
    const m = w.def.melee!;
    if (w.swingT < 0) {
      f.armOverride = null;
      if (input.pressed.has('attack') && w.cooldown <= 0) {
        w.swingT = 0;
        w.swingHit.clear();
        w.ammo--;
        if (m.lunge) f.torso.applyImpulse({ x: f.aim.x * m.lunge, y: f.aim.y * m.lunge * 0.5 }, true);
        const p = w.toWorld(w.def.body.w / 2, 0);
        this.bus.emit('melee', { player: f.index, weapon: w.def.id, x: p.x, y: p.y });
      }
      return;
    }
    w.swingT += dt;
    const k = Math.min(1, w.swingT / W.meleeTime);
    const pointAng = f.aimAngle + f.facing * (1.4 - 2.4 * k);
    f.armOverride = pointAng + Math.PI / 2;
    if (w.swingT >= W.meleeActive[0] && w.swingT <= W.meleeActive[1]) {
      const found = this.queryFighters(w.position, w.angle, w.collider.shape, f.index, w.swingHit);
      for (const { f: victim, part } of found) {
        w.swingHit.add(victim.index);
        victim.takeHit(f.index, m.damage, { x: f.aim.x * m.knockback, y: f.aim.y * m.knockback + 2 }, w.toWorld(w.def.body.w / 2, 0), part, 'melee');
      }
    }
    if (w.swingT >= W.meleeTime) {
      w.swingT = -1;
      w.cooldown = 0.12;
      f.armOverride = null;
      if (w.ammo <= 0) this.drop(f, w, 'empty');
    }
  }

  /** Fighters overlapping a shape (excluding `exclude` and those in `skip`). Collected outside the Rapier callback. */
  private queryFighters(
    pos: { x: number; y: number },
    angle: number,
    shape: InstanceType<typeof RAPIER.Shape>,
    exclude: number,
    skip: Set<number>,
  ): { f: Fighter; part: PartName }[] {
    const hits = new Map<number, PartName>();
    this.phys.world.intersectionsWithShape(pos, angle, shape, (c) => {
      const tag = this.phys.tagOf(c);
      if (tag?.kind === 'fighter' && tag.owner !== exclude && !skip.has(tag.owner!) && !hits.has(tag.owner!)) {
        hits.set(tag.owner!, tag.part as PartName);
      }
      return true;
    });
    const out: { f: Fighter; part: PartName }[] = [];
    for (const [idx, part] of hits) {
      const f = this.fighters.find((x) => x.index === idx);
      if (f?.alive) out.push({ f, part });
    }
    return out;
  }

  // ---------------------------------------------------------------- projectiles & explosions
  private launchGrenade(f: Fighter, w: Weapon): void {
    const fire = w.def.fire!;
    const hand = f.fistPos();
    const sp = fire.speed ?? 12;
    const v = f.torso.linvel();
    const body = this.phys.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(hand.x + f.aim.x * 0.3, hand.y + f.aim.y * 0.3)
        .setLinvel(v.x + f.aim.x * sp, v.y + f.aim.y * sp + 3).setCcdEnabled(true),
    );
    const col = this.phys.world.createCollider(
      RAPIER.ColliderDesc.ball(W.grenadeRadius).setDensity(4).setRestitution(0.45).setFriction(0.6)
        .setCollisionGroups(groups(G_PROJECTILE, G_WORLD | G_WEAPON | (ALL_FIGHTERS & ~fighterBit(f.index)))),
      body,
    );
    this.phys.tag(col, { kind: 'projectile', owner: f.index });
    const p = body.translation();
    this.projectiles.push({
      kind: 'grenade', def: w.def, owner: f.index, x: p.x, y: p.y, vx: 0, vy: 0, t: 0, body, dead: false,
      dist: 0, maxDist: Infinity, bounces: 0, pierce: 0, hitSet: new Set(), gravity: 0, trail: [], color: '#5c7c3a', width: 0.1,
    });
    this.bus.emit('throw', { player: f.index, weapon: w.def.id });
  }

  private updateProjectiles(dt: number): void {
    for (const p of this.projectiles) {
      if (p.dead) continue;
      p.px = p.x;
      p.py = p.y;
      p.t += dt;
      if (p.kind === 'grenade') {
        const t = p.body!.translation();
        p.x = t.x;
        p.y = t.y;
        if (p.t >= W.grenadeFuse) this.detonate(p);
        continue;
      }
      this.stepBullet(p, dt);
    }
  }

  /** 实体子弹 / 火箭 / 蛇形弹的一步：下坠、蛇形摆动、扫掠检测、剑与格挡反弹、穿透、反弹。 */
  private stepBullet(p: Projectile, dt: number): void {
    const fire = p.def.fire!;
    if (p.gravity) p.vy -= p.gravity * dt;
    let nx: number;
    let ny: number;
    if (p.kind === 'snake' && p.base) {
      p.base.x += p.vx * dt;
      p.base.y += p.vy * dt;
      const sp = Math.hypot(p.vx, p.vy) || 1;
      const off = snakeOffset(p.t, fire.waveAmp ?? 0.5, fire.waveFreq ?? 3);
      nx = p.base.x + (-p.vy / sp) * off;
      ny = p.base.y + (p.vx / sp) * off;
    } else {
      nx = p.x + p.vx * dt;
      ny = p.y + p.vy * dt;
    }
    const mx = nx - p.x;
    const my = ny - p.y;
    const len = Math.hypot(mx, my);
    if (len < 1e-6) return;
    const dir = { x: mx / len, y: my / len };
    const pred = (c: Collider) => {
      const tag = this.phys.tagOf(c);
      return !(tag?.kind === 'fighter' && p.hitSet.has(tag.owner!));
    };
    const hit = this.phys.world.castRayAndGetNormal(new RAPIER.Ray({ x: p.x, y: p.y }, dir), len, true, undefined, hitGroups(p.owner), undefined, undefined, pred);
    let toi = hit ? hit.timeOfImpact : len;

    // 剑反弹（火箭也能被剑打回去）
    for (const b of this.reflectingBlades()) {
      if (b.owner === p.owner) continue;
      const t = segmentHit({ x: p.x, y: p.y }, { x: dir.x * toi, y: dir.y * toi }, b.a, b.d);
      if (t === null) continue;
      p.x += dir.x * toi * t;
      p.y += dir.y * toi * t;
      this.redirect(p, b.owner, -1);
      this.bus.emit('melee', { player: b.owner, weapon: 'deflect', x: p.x, y: p.y });
      return;
    }

    p.x += dir.x * toi;
    p.y += dir.y * toi;
    p.dist += toi;
    p.trail.push(p.x, p.y);
    if (p.trail.length > 16) p.trail.splice(0, 2);

    if (hit) {
      const tag = this.phys.tagOf(hit.collider);
      if (p.kind === 'rocket') {
        // 火箭被格挡也照样炸
        this.detonate(p);
        return;
      }
      if (tag?.kind === 'fighter') {
        const victim = this.fighters.find((x) => x.index === tag.owner);
        if (victim && this.blocksBullet(victim, p)) {
          this.emitDeflect(p.owner, victim.index, p, tag.part as PartName);
          this.redirect(p, victim.index, -1);
          return;
        }
        victim?.takeHit(p.owner, fire.damage, { x: dir.x * fire.knockback, y: dir.y * fire.knockback }, p, tag.part as PartName, 'bullet');
        if (p.pierce > 0 && victim) {
          p.pierce--;
          p.hitSet.add(victim.index);
          return;
        }
        p.dead = true;
        return;
      }
      // 墙：能反弹就反弹（蛇形弹不反弹）
      this.onWorldHit?.(hit.collider, p.x, p.y);
      if (p.bounces > 0 && p.kind === 'bullet') {
        p.bounces--;
        const v = reflect({ x: p.vx, y: p.vy }, hit.normal);
        p.vx = v.x * 0.85;
        p.vy = v.y * 0.85;
        p.x += hit.normal.x * 0.02;
        p.y += hit.normal.y * 0.02;
        p.hitSet.clear(); // 反弹后可以打到任何人，包括开枪者
        p.owner = -1;
        return;
      }
      p.dead = true;
      return;
    }
    if (p.t > 6 || p.dist > p.maxDist || (this.map && p.y < this.map.killY)) p.dead = true;
  }

  /** 弹丸改变归属并调头（剑 / 格挡反弹）。 */
  private redirect(p: Projectile, newOwner: number, scale: number): void {
    p.owner = newOwner;
    p.vx *= scale;
    p.vy *= scale;
    p.hitSet.clear();
    if (p.base) {
      p.base.x = p.x;
      p.base.y = p.y;
      p.t = 0;
    }
  }

  private detonate(p: Projectile): void {
    p.dead = true;
    if (p.body) {
      this.phys.removeBody(p.body);
      p.body = undefined;
    }
    const ex = p.def.fire?.explosion;
    if (ex) this.explode(p.x, p.y, ex.radius, ex.damage, ex.impulse, p.owner);
  }

  /** Radial damage (linear falloff) + impulse on every dynamic body in range. */
  explode(x: number, y: number, radius: number, damage: number, impulse: number, owner: number): void {
    const center = { x, y };
    const bodies = new Map<number, InstanceType<typeof RAPIER.RigidBody>>();
    const closest = new Map<number, { d: number; part: PartName }>();
    this.phys.world.intersectionsWithShape(center, 0, new RAPIER.Ball(radius), (c) => {
      const b = c.parent();
      if (b && b.isDynamic()) bodies.set(b.handle, b);
      const tag = this.phys.tagOf(c);
      if (tag?.kind === 'fighter' && b) {
        const t = b.translation();
        const d = Math.hypot(t.x - x, t.y - y);
        const prev = closest.get(tag.owner!);
        if (!prev || d < prev.d) closest.set(tag.owner!, { d, part: tag.part as PartName });
      }
      return true;
    }, undefined, groups(G_ALL, G_ALL & ~G_WORLD));
    for (const b of bodies.values()) {
      const t = b.translation();
      const dx = t.x - x;
      const dy = t.y - y;
      const d = Math.hypot(dx, dy) || 0.01;
      const k = Math.max(0, 1 - d / radius);
      const m = b.mass();
      b.applyImpulse({ x: (dx / d) * impulse * k * m * 0.5, y: ((dy / d) * impulse * k + impulse * 0.3 * k) * m * 0.5 }, true);
    }
    for (const [idx, { d, part }] of closest) {
      const f = this.fighters.find((x) => x.index === idx);
      if (!f?.alive) continue;
      const k = Math.max(0.15, 1 - d / radius);
      f.takeHit(owner, Math.round(damage * k), { x: 0, y: 0 }, center, part === 'head' ? 'torso' : part, 'explosion');
    }
    this.blasts.push({ x, y, r: radius, ttl: W.blastTtl });
    this.bus.emit('explosion', { x, y, radius });
  }
}

function prune<T>(arr: T[], keep: (t: T) => boolean): void {
  let j = 0;
  for (let i = 0; i < arr.length; i++) if (keep(arr[i])) arr[j++] = arr[i];
  arr.length = j;
}

