/**
 * T10 机关：尖刺、岩浆、锯片、定时激光、爆炸桶。
 *
 * - 尖刺 / 岩浆 / 锯片是传感器：每步用 intersectionsWithShape 查询重叠的火柴人（先收集再处理，不在回调里改刚体）。
 * - 锯片是运动学刚体，沿 path 往返。
 * - 激光按 on/off 周期开关，开之前闪烁预警；开启时射线扫到的火柴人受伤。
 * - 爆炸桶是动态刚体（算作地形，子弹会打到它）；被子弹命中或在爆炸范围内，0.3 秒后爆炸，复用 WeaponSystem.explode。
 * 所有伤害走 Fighter.takeHit(-1, …, 'hazard')，死亡原因为 'hazard'。
 */
import { RAPIER } from '../physics/rapier';
import type { Body, Collider, PhysicsWorld } from '../physics/PhysicsWorld';
import { G_ALL, G_HAZARD, G_WORLD, fighterBit, groups } from '../physics/groups';
import type { EventBus } from '../core/events';
import type { Fighter, PartName } from '../entities/stickman/Fighter';
import type { HazardDef, MapDef } from '../data/types';
import type { WeaponSystem } from './WeaponSystem';

const ALL_FIGHTERS = fighterBit(0) | fighterBit(1) | fighterBit(2) | fighterBit(3);
/** 传感器只和火柴人重叠 */
const SENSOR_GROUPS = groups(G_HAZARD, ALL_FIGHTERS);
const QUERY_FIGHTERS = groups(G_ALL, ALL_FIGHTERS);

export const HAZARD_TUNING = {
  lavaTick: 0.5,
  lavaDamage: 35,
  lavaLift: 9,
  sawCooldown: 0.4,
  sawKnockback: 7.5,
  spikeDamage: 999,
  laserOn: 2,
  laserOff: 2,
  laserWarn: 0.5,
  laserDamage: 40,
  laserTick: 0.25,
  barrelFuse: 0.3,
  barrelRadius: 3.2,
  barrelImpulse: 14,
};
const H = HAZARD_TUNING;

export interface Hazard {
  def: HazardDef;
  body: Body;
  collider: Collider;
  /** 当前位置（渲染读） */
  x: number;
  y: number;
  /** 锯片：路径进度（米）与方向；激光：周期计时 */
  t: number;
  dir: 1 | -1;
  /** 每个火柴人的伤害冷却 */
  cool: Map<number, number>;
  /** 爆炸桶：倒计时（-1 = 未点燃） */
  fuse: number;
  removed: boolean;
  /** 激光：是否开启 / 是否在预警 */
  on: boolean;
  warn: boolean;
  /** 激光终点（射线被地形挡住的位置） */
  ex: number;
  ey: number;
  angle: number;
}

export class HazardSystem {
  readonly hazards: Hazard[] = [];
  private fighters: Fighter[] = [];
  private unsub: () => void;

  constructor(
    private phys: PhysicsWorld,
    bus: EventBus,
    private weapons: WeaponSystem,
  ) {
    // 爆炸波及的油桶也会被点燃（连锁）
    this.unsub = bus.on('explosion', (e) => {
      for (const h of this.hazards) {
        if (h.def.type !== 'barrel' || h.removed || h.fuse >= 0) continue;
        if (Math.hypot(h.x - e.x, h.y - e.y) < e.radius + (h.def.radius ?? 0.45)) h.fuse = H.barrelFuse;
      }
    });
    weapons.onWorldHit = (c) => this.onShot(c);
  }

  destroy(): void {
    this.unsub();
  }

  reset(map: MapDef): void {
    this.hazards.length = 0;
    for (const def of map.hazards ?? []) {
      const h = this.build(def);
      if (h) this.hazards.push(h);
    }
  }

  private build(def: HazardDef): Hazard | null {
    const [x, y] = def.pos;
    const world = this.phys.world;
    let body: Body;
    let desc: InstanceType<typeof RAPIER.ColliderDesc>;
    switch (def.type) {
      case 'spikes':
      case 'lava': {
        const [w, h] = def.size ?? [2, 0.5];
        body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y));
        desc = RAPIER.ColliderDesc.cuboid(w / 2, h / 2).setSensor(true).setCollisionGroups(SENSOR_GROUPS);
        break;
      }
      case 'saw': {
        body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y));
        desc = RAPIER.ColliderDesc.ball(def.radius ?? 0.6).setSensor(true).setCollisionGroups(SENSOR_GROUPS);
        break;
      }
      case 'laser': {
        // 激光发射器本身是一个小方块地形
        body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y));
        desc = RAPIER.ColliderDesc.cuboid(0.2, 0.2).setCollisionGroups(groups(G_WORLD, G_ALL));
        break;
      }
      case 'barrel': {
        body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y));
        desc = RAPIER.ColliderDesc.ball(def.radius ?? 0.45)
          .setDensity(1.2)
          .setFriction(0.8)
          .setCollisionGroups(groups(G_WORLD | G_HAZARD, G_ALL));
        break;
      }
      default:
        return null;
    }
    const collider = world.createCollider(desc, body);
    const hz: Hazard = {
      def, body, collider, x, y, t: 0, dir: 1, cool: new Map(), fuse: -1, removed: false,
      on: false, warn: false, ex: x, ey: y, angle: 0,
    };
    this.phys.tag(collider, { kind: 'hazard', ref: hz });
    if (def.type === 'laser') {
      // path 最后一个点是激光指向的点；默认朝下
      const to = def.path?.[def.path.length - 1] ?? [x, y - 10];
      hz.angle = Math.atan2(to[1] - y, to[0] - x);
    }
    return hz;
  }

  /** 子弹 / 射线打到地形时由 WeaponSystem 回调：命中油桶就点燃。 */
  onShot(c: Collider): void {
    const tag = this.phys.tagOf(c);
    if (tag?.kind !== 'hazard') return;
    const h = tag.ref as Hazard;
    if (h.def.type === 'barrel' && h.fuse < 0 && !h.removed) h.fuse = H.barrelFuse;
  }

  update(dt: number, fighters: Fighter[]): void {
    this.fighters = fighters;
    for (const h of this.hazards) {
      if (h.removed) continue;
      for (const [k, v] of h.cool) h.cool.set(k, v - dt);
      switch (h.def.type) {
        case 'saw':
          this.moveSaw(h, dt);
          break;
        case 'barrel': {
          const p = h.body.translation();
          h.x = p.x;
          h.y = p.y;
          if (h.fuse >= 0) {
            h.fuse -= dt;
            if (h.fuse <= 0) this.blowBarrel(h);
          }
          continue;
        }
        case 'laser':
          this.updateLaser(h, dt);
          continue;
      }
      // 传感器：收集重叠的火柴人再处理
      const hit = new Set<number>();
      const pos = h.body.translation();
      this.phys.world.intersectionsWithShape(pos, h.body.rotation(), h.collider.shape, (c) => {
        const tag = this.phys.tagOf(c);
        if (tag?.kind === 'fighter' && tag.owner !== undefined) hit.add(tag.owner);
        return true;
      }, undefined, QUERY_FIGHTERS);
      for (const idx of hit) this.touch(h, idx);
    }
  }

  private touch(h: Hazard, idx: number): void {
    const f = this.fighters.find((x) => x.index === idx);
    if (!f?.alive || (h.cool.get(idx) ?? 0) > 0) return;
    const p = f.position;
    const dmg = h.def.damage;
    switch (h.def.type) {
      case 'spikes':
        f.takeHit(-1, dmg ?? H.spikeDamage, { x: 0, y: 6 }, p, 'torso', 'hazard');
        h.cool.set(idx, 0.5);
        break;
      case 'lava':
        f.takeHit(-1, dmg ?? H.lavaDamage, { x: 0, y: H.lavaLift }, p, 'torso', 'hazard');
        h.cool.set(idx, H.lavaTick);
        break;
      case 'saw': {
        const dx = p.x - h.x;
        const dy = p.y - h.y;
        const d = Math.hypot(dx, dy) || 1;
        const kb = H.sawKnockback;
        f.takeHit(-1, dmg ?? 30, { x: (dx / d) * kb, y: (dy / d) * kb + 4 }, { x: h.x, y: h.y }, 'torso', 'hazard');
        h.cool.set(idx, H.sawCooldown);
        break;
      }
    }
  }

  private moveSaw(h: Hazard, dt: number): void {
    const path = h.def.path;
    if (!path || path.length < 2) return;
    // 只支持两点往返（地图里都是两点）；多点时取首尾
    const a = path[0];
    const b = path[path.length - 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    h.t += h.dir * (h.def.speed ?? 2) * dt;
    if (h.t >= len) {
      h.t = len;
      h.dir = -1;
    } else if (h.t <= 0) {
      h.t = 0;
      h.dir = 1;
    }
    const k = h.t / len;
    h.x = a[0] + (b[0] - a[0]) * k;
    h.y = a[1] + (b[1] - a[1]) * k;
    h.body.setNextKinematicTranslation({ x: h.x, y: h.y });
    h.angle -= dt * 14 * h.dir;
  }

  private updateLaser(h: Hazard, dt: number): void {
    const on = H.laserOn;
    const off = H.laserOff;
    h.t = (h.t + dt) % (on + off);
    h.on = h.t >= off;
    h.warn = !h.on && h.t >= off - H.laserWarn;
    const dir = { x: Math.cos(h.angle), y: Math.sin(h.angle) };
    const from = { x: h.x + dir.x * 0.25, y: h.y + dir.y * 0.25 };
    const wall = this.phys.world.castRay(new RAPIER.Ray(from, dir), 40, true, undefined, groups(G_ALL, G_WORLD), h.collider);
    const len = wall ? wall.timeOfImpact : 40;
    h.ex = from.x + dir.x * len;
    h.ey = from.y + dir.y * len;
    if (!h.on) return;
    // 激光扫到的火柴人（可能不止一个）
    const hit = new Set<number>();
    this.phys.world.intersectionsWithRay(new RAPIER.Ray(from, dir), len, true, (inter) => {
      const tag = this.phys.tagOf(inter.collider);
      if (tag?.kind === 'fighter' && tag.owner !== undefined) hit.add(tag.owner);
      return true;
    }, undefined, QUERY_FIGHTERS);
    for (const idx of hit) {
      const f = this.fighters.find((x) => x.index === idx);
      if (!f?.alive || (h.cool.get(idx) ?? 0) > 0) continue;
      f.takeHit(-1, h.def.damage ?? H.laserDamage, { x: dir.y * 3, y: 3 }, f.position, 'torso' as PartName, 'hazard');
      h.cool.set(idx, H.laserTick);
    }
  }

  private blowBarrel(h: Hazard): void {
    h.removed = true;
    const { x, y } = h;
    this.phys.removeBody(h.body);
    this.weapons.explode(x, y, H.barrelRadius, h.def.damage ?? 55, H.barrelImpulse, -1);
  }

  /** AI 用：某点附近是否危险（尖刺 / 岩浆区域、锯片轨道、开启或即将开启的激光） */
  dangerAt(x: number, y: number, margin = 0.6): boolean {
    for (const h of this.hazards) {
      if (h.removed) continue;
      const d = h.def;
      if (d.type === 'spikes' || d.type === 'lava') {
        const [w, hh] = d.size ?? [2, 0.5];
        if (Math.abs(x - d.pos[0]) < w / 2 + margin && y - d.pos[1] < hh / 2 + 2.2 && y > d.pos[1] - hh) return true;
      } else if (d.type === 'saw' && d.path) {
        const a = d.path[0];
        const b = d.path[d.path.length - 1];
        const minX = Math.min(a[0], b[0]) - (d.radius ?? 0.6) - margin;
        const maxX = Math.max(a[0], b[0]) + (d.radius ?? 0.6) + margin;
        // 整条锯片轨道都算危险（锯片来回很快，电脑来不及躲）
        if (x > minX && x < maxX && Math.abs(y - h.y) < 1.8) return true;
      } else if (d.type === 'laser' && (h.on || h.warn || h.t > H.laserOff - 1.2)) {
        // 点到激光线段的距离
        const vx = h.ex - h.x;
        const vy = h.ey - h.y;
        const l2 = vx * vx + vy * vy || 1;
        const k = Math.max(0, Math.min(1, ((x - h.x) * vx + (y - h.y) * vy) / l2));
        if (Math.hypot(x - (h.x + vx * k), y - (h.y + vy * k)) < 0.6 + margin) return true;
      }
    }
    return false;
  }
}
