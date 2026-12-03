import type { Rng } from '../../core/rng';
import type { MapDef, WeaponDef } from '../../data/types';
import type { Fighter } from '../../entities/stickman/Fighter';
import type { Weapon } from './Weapon';

type SpawnRules = MapDef['weaponSpawns'];
type DropWeapon = (id: string, x: number, y: number, angle: number) => Weapon | null;

export class Spawner {
  private rules: SpawnRules;
  private pool: WeaponDef[] = [];
  private remaining = 0;
  private drops = 0;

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

    const def = this.rng.weighted(this.pool);
    const [[x0, y0], [x1, y1]] = rules.area;
    const t = this.rng.next();
    const weapon = this.drop(def.id, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, this.rng.range(-0.5, 0.5));
    if (weapon) {
      weapon.body.setAngvel(this.rng.range(-3, 3), true);
      this.drops++;
      this.remaining = this.rng.range(...(rules.interval ?? [10, 16]));
    }
  }
}
