import type { Fighter } from '../entities/stickman/Fighter';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { EventBus } from '../core/events';
import type { Rng } from '../core/rng';
import type { MapDef, WeaponDef } from '../data/types';
import type { PlayerInput } from '../core/input/types';

/**
 * TODO(M2, core owner): weapons falling from sky, pickup (touch / interact key), throw, fire,
 * hitscan via world.castRay, recoil on the weapon body, ammo -> vanish.
 * Weapon CONTENT lives in src/data/weapons/*.json (task T3) and is loaded via registry below.
 */
export class WeaponSystem {
  constructor(
    private phys: PhysicsWorld,
    private bus: EventBus,
    private rng: Rng,
    private defs: WeaponDef[],
  ) {}

  resetRound(_map: MapDef): void {}
  update(_dt: number, _fighters: Fighter[], _inputs: PlayerInput[]): void {
    void this.phys;
    void this.bus;
    void this.rng;
    void this.defs;
  }
}
