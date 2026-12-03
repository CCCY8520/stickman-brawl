/**
 * T11 道具：从天上掉下的小方块，碰到就吃掉，效果通过 fighter.mods 生效，到期恢复。
 *
 * - 掉落：独立计时（比武器间隔长），每回合最多 2 个，场上同时最多 1 个。
 * - 效果：heal 立即回血；其余按 duration 持续，同种道具再吃会刷新时间。
 * - 每步按「当前生效的效果」重算 mods（乘起来），所以到期 / 新回合自然恢复默认值。
 * - 回合重开时 Game 会新建 ItemSystem，火柴人也是新的，所以效果全部清空。
 */
import { RAPIER } from '../physics/rapier';
import type { Body, PhysicsWorld } from '../physics/PhysicsWorld';
import { G_WEAPON, G_WORLD, groups } from '../physics/groups';
import type { EventBus } from '../core/events';
import type { Rng } from '../core/rng';
import type { Fighter } from '../entities/stickman/Fighter';
import { defaultMods } from '../entities/stickman/Fighter';
import type { ItemDef, MapDef } from '../data/types';

export const ITEM_TUNING = {
  firstDrop: [6, 10] as [number, number],
  interval: [10, 16] as [number, number],
  maxPerRound: 2,
  maxLoose: 1,
  pickupRadius: 0.75,
  size: 0.42,
  lifetime: 20, // 掉下来没人吃，20 秒后消失
};
const I = ITEM_TUNING;

/** 道具方块上的字 */
export const ITEM_GLYPH: Record<string, string> = {
  heal: '血',
  shield: '盾',
  speed: '速',
  lowGravity: '轻',
  bigFist: '拳',
  jumpBoost: '跳',
};

export interface LooseItem {
  def: ItemDef;
  body: Body;
  age: number;
  removed: boolean;
}

export interface ActiveEffect {
  def: ItemDef;
  left: number; // 剩余秒数
}

export class ItemSystem {
  readonly items: LooseItem[] = [];
  /** 每个玩家身上的效果 */
  readonly active = new Map<number, ActiveEffect[]>();
  private timer: number;
  private dropped = 0;
  private area: [[number, number], [number, number]] | null;

  constructor(
    private phys: PhysicsWorld,
    private bus: EventBus,
    private rng: Rng,
    private defs: ItemDef[],
    map: MapDef,
  ) {
    this.timer = rng.range(I.firstDrop[0], I.firstDrop[1]);
    this.area = map.weaponSpawns?.area ?? null;
  }

  update(dt: number, fighters: Fighter[]): void {
    this.spawnTick(dt);
    // 散落道具：寿命与拾取
    for (const it of this.items) {
      if (it.removed) continue;
      it.age += dt;
      const p = it.body.translation();
      if (it.age > I.lifetime || p.y < -20) {
        this.remove(it);
        continue;
      }
      for (const f of fighters) {
        if (!f.alive) continue;
        if (this.touching(f, p)) {
          this.apply(f, it.def);
          this.bus.emit('itemPickup', { player: f.index, item: it.def.id, x: p.x, y: p.y });
          this.remove(it);
          break;
        }
      }
    }
    // 效果倒计时 + 重算 mods
    for (const f of fighters) {
      const list = this.active.get(f.index) ?? [];
      for (const e of list) {
        e.left -= dt;
        if (e.left <= 0) this.bus.emit('itemExpire', { player: f.index, item: e.def.id });
      }
      const live = list.filter((e) => e.left > 0);
      this.active.set(f.index, live);
      const m = defaultMods();
      for (const e of live) {
        const q = e.def.params ?? {};
        switch (e.def.effect) {
          case 'shield':
            m.damageTaken *= q.damageScale ?? 0.35;
            m.knockbackTaken *= q.knockbackScale ?? 0.5;
            break;
          case 'speed':
            m.moveScale *= q.moveScale ?? 1.5;
            m.jumpScale *= q.jumpScale ?? 1;
            break;
          case 'lowGravity':
            m.gravityScale *= q.gravityScale ?? 0.45;
            break;
          case 'bigFist':
            m.punchDamageScale *= q.punchDamageScale ?? 2;
            m.punchKnockbackScale *= q.punchKnockbackScale ?? 1.8;
            m.punchRangeScale *= q.punchRangeScale ?? 1.3;
            break;
          case 'jumpBoost':
            m.jumpScale *= q.jumpScale ?? 1.35;
            m.extraAirJumps += q.extraAirJumps ?? 1;
            break;
        }
      }
      f.mods = m;
      if (f.alive) f.setGravityScale(m.gravityScale);
    }
  }

  private touching(f: Fighter, p: { x: number; y: number }): boolean {
    for (const part of f.parts.values()) {
      const t = part.body.translation();
      if (Math.hypot(t.x - p.x, t.y - p.y) < I.pickupRadius) return true;
    }
    return false;
  }

  private apply(f: Fighter, def: ItemDef): void {
    if (def.effect === 'heal') {
      f.hp = Math.min(100, f.hp + (def.params?.amount ?? 40));
      return;
    }
    const list = this.active.get(f.index) ?? [];
    const same = list.find((e) => e.def.id === def.id);
    if (same) same.left = def.duration ?? 8;
    else list.push({ def, left: def.duration ?? 8 });
    this.active.set(f.index, list);
  }

  private spawnTick(dt: number): void {
    if (!this.area || this.defs.length === 0 || this.dropped >= I.maxPerRound) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = this.rng.range(I.interval[0], I.interval[1]);
    if (this.items.filter((i) => !i.removed).length >= I.maxLoose) return;
    const def = this.rng.weighted(this.defs);
    const [[x0, y0], [x1, y1]] = this.area;
    const t = this.rng.range(0.15, 0.85);
    this.spawnAt(def, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    this.dropped++;
  }

  /** 生成一个道具（测试、调试也用） */
  spawnAt(def: ItemDef, x: number, y: number): LooseItem {
    const body = this.phys.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y).setLinearDamping(1.5).setGravityScale(0.6));
    const h = I.size / 2;
    this.phys.world.createCollider(
      RAPIER.ColliderDesc.cuboid(h, h).setDensity(0.5).setRestitution(0.3).setCollisionGroups(groups(G_WEAPON, G_WORLD)),
      body,
    );
    body.lockRotations(true, true);
    const it: LooseItem = { def, body, age: 0, removed: false };
    this.items.push(it);
    this.bus.emit('itemSpawn', { item: def.id, x, y });
    return it;
  }

  private remove(it: LooseItem): void {
    it.removed = true;
    this.phys.removeBody(it.body);
  }
}
