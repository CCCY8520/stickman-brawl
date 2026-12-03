import { PhysicsWorld } from './physics/PhysicsWorld';
import { Fighter } from './entities/stickman/Fighter';
import { EventBus } from './core/events';
import { Rng } from './core/rng';
import { RoundSystem } from './systems/RoundSystem';
import { WeaponSystem } from './systems/WeaponSystem';
import type { InputSource, PlayerInput } from './core/input/types';
import { emptyInput } from './core/input/types';
import type { MapDef, WeaponDef } from './data/types';
import { mergeWeaponDefs } from './systems/weapons/builtin';

export interface GameOptions {
  maps: MapDef[];
  weapons: WeaponDef[];
  inputs: InputSource[]; // one per player (2..4)
  seed?: number;
  winScore?: number;
}

/** Pure simulation: no DOM, no rendering. Runs headless in scripts/sim.ts too. */
export class Game {
  readonly bus = new EventBus();
  readonly rng: Rng;
  rounds: RoundSystem;
  phys!: PhysicsWorld;
  map!: MapDef;
  fighters: Fighter[] = [];
  weapons!: WeaponSystem;
  private mapIndex = 0;
  private lastInputs: PlayerInput[] = [];
  time = 0;
  /** set by UI (pause menu, title screen). Simulation does not advance while true. */
  paused = false;

  constructor(private opts: GameOptions) {
    this.rng = new Rng(opts.seed ?? 12345);
    this.rounds = new RoundSystem(opts.inputs.length, opts.winScore ?? 5);
    this.loadRound();
  }

  get playerCount(): number {
    return this.opts.inputs.length;
  }

  private loadRound(): void {
    const maps = this.opts.maps;
    this.map = maps[this.mapIndex % maps.length];
    if (this.phys) this.phys.world.free();
    this.phys = new PhysicsWorld(this.map.gravity ?? -22);
    this.phys.buildMap(this.map);
    this.fighters = [];
    for (let i = 0; i < this.playerCount; i++) {
      this.fighters.push(new Fighter(i, this.phys, this.bus, this.map.spawns[i % this.map.spawns.length]));
    }
    this.weapons?.destroy();
    this.weapons = new WeaponSystem(this.phys, this.bus, this.rng, mergeWeaponDefs(this.opts.weapons));
    this.weapons.resetRound(this.map);
    this.bus.emit('roundStart', { round: this.rounds.round });
  }

  fixedUpdate(dt: number): void {
    if (this.paused) return;
    this.time += dt;
    const fighting = this.rounds.phase === 'fight' || this.rounds.phase === 'roundOver';
    const inputs = this.opts.inputs.map((src) => src.poll());
    this.lastInputs = inputs;
    for (const f of this.fighters) {
      // during countdown players stand still but stay upright
      f.update(dt, fighting ? inputs[f.index] : emptyInput(), this.fighters);
    }
    if (fighting) this.weapons.update(dt, this.fighters, inputs);
    this.phys.step();

    // out of bounds
    for (const f of this.fighters) {
      if (!f.alive) continue;
      const p = f.position;
      const kx = this.map.killX;
      if (p.y < this.map.killY || (kx && (p.x < kx[0] || p.x > kx[1]))) f.kill('fall');
    }

    const alive = this.fighters.filter((f) => f.alive);
    const action = this.rounds.update(dt, alive.length, alive[0]?.index ?? null);
    if (action === 'end') this.bus.emit('roundEnd', { winner: this.rounds.lastWinner, scores: [...this.rounds.scores] });
    if (action === 'reset') {
      this.mapIndex++;
      this.loadRound();
    }
    if (action === 'match') this.bus.emit('matchEnd', { winner: this.rounds.lastWinner!, scores: [...this.rounds.scores] });
  }

  /** 开局前换一组玩家（2–4 人）；下一次 restartMatch 按新人数生成火柴人。 */
  setInputs(inputs: InputSource[]): void {
    if (inputs.length === this.opts.inputs.length && inputs.every((s, i) => s === this.opts.inputs[i])) return;
    this.opts.inputs = inputs;
    const old = this.rounds;
    this.rounds = new RoundSystem(inputs.length, old.winScore, old.countdown, old.endDelay);
  }

  restartMatch(): void {
    this.rounds.restartMatch();
    this.mapIndex = 0;
    this.loadRound();
  }

  get inputs(): PlayerInput[] {
    return this.lastInputs;
  }
}
