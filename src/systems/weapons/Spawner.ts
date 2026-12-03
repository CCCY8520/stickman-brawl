import type { Rng } from '../../core/rng';
import type { MapDef, WeaponDef } from '../../data/types';
import type { Fighter } from '../../entities/stickman/Fighter';
import type { Weapon } from './Weapon';

type SpawnRules = MapDef['weaponSpawns'];
type DropWeapon = (id: string, x: number, y: number, angle: number) => Weapon | null;
/** 首件空投钩子：返回 null 表示没有预先规划，走普通随机掉落 */
type DropFirst = () => Weapon | null;

export class Spawner {
  private rules: SpawnRules;
  private pool: WeaponDef[] = [];
  private remaining = 0;
  private drops = 0;
  /** 本回合已掉落数量 */
  get dropCount(): number {
    return this.drops;
  }
  /** 距下一次掉落的剩余秒数（未缩放） */
  get timeLeft(): number {
    return this.remaining;
  }
  /** WeaponSystem 设置：首件空投用预告好的落点 */
  dropFirst: DropFirst | null = null;

  constructor(private rng: Rng, private defs: WeaponDef[], private drop: DropWeapon) {}

  reset(rules: SpawnRules): void {
    this.rules = rules;
    this.drops = 0;
    const ids = rules?.pool;
    this.pool = ids ? this.defs.filter((def) => ids.includes(def.id)) : this.defs;
    if (!rules) return;
    const first = rules.firstDrop ?? [3, 5];
    this.remaining = typeof first === 'number' ? first : this.rng.range(...first);
  }

  update(dt: number, fighters: readonly Fighter[], weapons: readonly Weapon[]): void {
    const rules = this.rules;
    if (!rules || !this.pool.length || this.drops >= (rules.maxPerRound ?? 5)) return;

    let alive = 0;
    let armed = 0;
    for (const fighter of fighters) {
      if (!fighter.alive) continue;
      alive++;
      if (weapons.some((weapon) => !weapon.removed && weapon.holder === fighter.index)) armed++;
    }
    if (alive === armed) return;
    this.remaining -= dt / (armed > 0 ? (rules.armedIntervalScale ?? 1.5) : 1);
    if (this.remaining > 0) return;

    let loose = 0;
    for (const weapon of weapons) if (!weapon.removed && weapon.holder < 0) loose++;
    if (loose >= (rules.maxLoose ?? 2)) return;

    let weapon = this.drops === 0 && this.dropFirst ? this.dropFirst() : null;
    if (!weapon) {
      const def = this.rng.weighted(this.pool);
      const [[x0, y0], [x1, y1]] = rules.area;
      const t = this.rng.next();
      weapon = this.drop(def.id, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, this.rng.range(-0.5, 0.5));
      weapon?.body.setAngvel(this.rng.range(-3, 3), true);
    }
    if (weapon) {
      this.drops++;
      this.remaining = this.rng.range(...(rules.interval ?? [10, 16]));
    }
  }
}
