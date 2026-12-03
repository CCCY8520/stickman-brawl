import { PhysicsWorld } from './physics/PhysicsWorld';
import { Fighter } from './entities/stickman/Fighter';
import { EventBus } from './core/events';
import { Rng } from './core/rng';
import { RoundSystem } from './systems/RoundSystem';
import { WeaponSystem } from './systems/WeaponSystem';
import { HazardSystem } from './systems/HazardSystem';
import { ItemSystem } from './systems/ItemSystem';
import type { InputSource, PlayerInput } from './core/input/types';
import { emptyInput } from './core/input/types';
import type { ItemDef, MapDef, WeaponDef } from './data/types';
import { mergeWeaponDefs } from './systems/weapons/builtin';

export interface GameOptions {
  maps: MapDef[];
  weapons: WeaponDef[];
  /** 道具定义（T11）；不传就没有道具 */
  items?: ItemDef[];
  inputs: InputSource[]; // one per player (2..4)
  seed?: number;
  winScore?: number;
  /** 每名玩家所属队伍（默认每人一队）。队伍号从 0 连续编号。 */
  teams?: number[];
  /** 每名玩家用地图的第几个出生点（默认 0,1,2,3） */
  spawnOrder?: number[];
  /** 每名玩家的颜色覆盖 */
  colors?: (string | null)[];
}

/** 开局配置（标题菜单选模式后调用 Game.configure） */
export interface MatchSetup {
  inputs: InputSource[];
  teams?: number[];
  spawnOrder?: number[];
  colors?: (string | null)[];
  /** 每一方的显示名（结算、横幅用），默认 P1、P2… */
  sideNames?: string[];
  /** 每名玩家的显示名（HUD 用），默认 P1、P2… */
  playerNames?: string[];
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
  hazards!: HazardSystem;
  items!: ItemSystem;
  private mapIndex = 0;
  private lastInputs: PlayerInput[] = [];
  time = 0;
  /** set by UI (pause menu, title screen). Simulation does not advance while true. */
  paused = false;
  /** 每一方的显示名 */
  sideNames: string[] = [];
  /** 渲染插值：每个刚体上一个固定步的位姿（handle -> [x, y, angle]） */
  private prevPose = new Map<number, [number, number, number]>();
  /** 渲染层在每帧开始时写入的插值系数（0..1） */
  renderAlpha = 1;

  /** 插值后的刚体位姿：上一步与当前步之间按 renderAlpha 混合 */
  pose(body: { handle: number; translation(): { x: number; y: number }; rotation(): number }): { x: number; y: number; a: number } {
    const t = body.translation();
    const a = body.rotation();
    const prev = this.prevPose.get(body.handle);
    const k = this.renderAlpha;
    if (!prev || k >= 1) return { x: t.x, y: t.y, a };
    let da = a - prev[2];
    if (da > Math.PI) da -= Math.PI * 2;
    else if (da < -Math.PI) da += Math.PI * 2;
    // 一步里跳太远（传送、重生）就不插值
    if (Math.abs(t.x - prev[0]) + Math.abs(t.y - prev[1]) > 3) return { x: t.x, y: t.y, a };
    return { x: prev[0] + (t.x - prev[0]) * k, y: prev[1] + (t.y - prev[1]) * k, a: prev[2] + da * k };
  }

  private snapshotPoses(): void {
    const m = this.prevPose;
    m.clear();
    this.phys.world.bodies.forEach((b) => {
      if (b.isFixed()) return;
      const t = b.translation();
      m.set(b.handle, [t.x, t.y, b.rotation()]);
    });
  }
  /** 每名玩家的显示名 */
  playerNames: string[] = [];
  /** 玩家颜色（考虑组队配色） */
  colorOf(i: number): string | null {
    return this.opts.colors?.[i] ?? null;
  }

  constructor(private opts: GameOptions) {
    this.rng = new Rng(opts.seed ?? 12345);
    this.rounds = new RoundSystem(this.sideCount, opts.winScore ?? 5);
    this.sideNames = Array.from({ length: this.sideCount }, (_, i) => `P${i + 1}`);
    this.playerNames = opts.inputs.map((_, i) => `P${i + 1}`);
    this.loadRound();
  }

  /** 玩家 i 属于哪一方（个人赛就是 i） */
  sideOf(i: number): number {
    return this.opts.teams?.[i] ?? i;
  }

  get sideCount(): number {
    const t = this.opts.teams;
    return t ? Math.max(...t) + 1 : this.opts.inputs.length;
  }

  get teamMode(): boolean {
    return !!this.opts.teams;
  }

  get playerCount(): number {
    return this.opts.inputs.length;
  }

  private loadRound(): void {
    const maps = this.opts.maps;
    this.map = maps[this.mapIndex % maps.length];
    if (this.phys) this.phys.world.free();
    this.phys = new PhysicsWorld(this.map.gravity ?? -22);
    this.prevPose.clear();
    this.phys.buildMap(this.map);
    this.fighters = [];
    for (let i = 0; i < this.playerCount; i++) {
      const si = this.opts.spawnOrder?.[i] ?? i;
      const f = new Fighter(i, this.phys, this.bus, this.map.spawns[si % this.map.spawns.length]);
      f.team = this.sideOf(i);
      f.colorOverride = this.opts.colors?.[i] ?? null;
      if (this.opts.teams) f.isAlly = (a) => a !== i && this.sideOf(a) === f.team;
      this.fighters.push(f);
    }
    this.weapons?.destroy();
    this.weapons = new WeaponSystem(this.phys, this.bus, this.rng, mergeWeaponDefs(this.opts.weapons));
    this.weapons.resetRound(this.map);
    this.hazards?.destroy();
    this.hazards = new HazardSystem(this.phys, this.bus, this.weapons);
    this.hazards.reset(this.map);
    this.items = new ItemSystem(this.phys, this.bus, this.rng, this.opts.items ?? [], this.map);
    this.bus.emit('roundStart', { round: this.rounds.round });
  }

  fixedUpdate(dt: number): void {
    if (this.paused) return;
    this.snapshotPoses();
    this.time += dt;
    const fighting = this.rounds.phase === 'fight' || this.rounds.phase === 'roundOver';
    const inputs = this.opts.inputs.map((src) => src.poll());
    this.lastInputs = inputs;
    for (const f of this.fighters) {
      // during countdown players stand still but stay upright
      f.update(dt, fighting ? inputs[f.index] : emptyInput(), this.fighters);
    }
    if (fighting) this.weapons.update(dt, this.fighters, inputs);
    this.hazards.update(dt, this.fighters);
    if (fighting) this.items.update(dt, this.fighters);
    this.phys.step();

    // out of bounds
    for (const f of this.fighters) {
      if (!f.alive) continue;
      const p = f.position;
      const kx = this.map.killX;
      if (p.y < this.map.killY || (kx && (p.x < kx[0] || p.x > kx[1]))) f.kill('fall');
    }

    const alive = this.fighters.filter((f) => f.alive);
    const sides = new Set(alive.map((f) => f.team));
    const action = this.rounds.update(dt, sides.size, alive[0]?.team ?? null);
    if (action === 'end') this.bus.emit('roundEnd', { winner: this.rounds.lastWinner, scores: [...this.rounds.scores] });
    if (action === 'reset') {
      this.mapIndex++;
      this.loadRound();
    }
    if (action === 'match') this.bus.emit('matchEnd', { winner: this.rounds.lastWinner!, scores: [...this.rounds.scores] });
  }

  /** 开局前换一组玩家（2–4 人）；下一次 restartMatch 按新人数生成火柴人。 */
  setInputs(inputs: InputSource[]): void {
    this.configure({ inputs });
  }

  /** 开局前换模式：玩家、队伍、出生点、配色。之后调用 restartMatch 生效。 */
  configure(setup: MatchSetup): void {
    this.opts.inputs = setup.inputs;
    this.opts.teams = setup.teams;
    this.opts.spawnOrder = setup.spawnOrder;
    this.opts.colors = setup.colors;
    const old = this.rounds;
    this.rounds = new RoundSystem(this.sideCount, old.winScore, old.countdown, old.endDelay);
    this.sideNames = setup.sideNames ?? Array.from({ length: this.sideCount }, (_, i) => `P${i + 1}`);
    this.playerNames = setup.playerNames ?? setup.inputs.map((_, i) => `P${i + 1}`);
  }

  restartMatch(): void {
    this.rounds.restartMatch();
    this.mapIndex = 0;
    this.loadRound();
  }

  /**
   * 联机开局 / 再来一局：所有机器在同一模拟帧以同一种子调用，之后的模拟逐帧一致。
   * 会把时间、随机数、地图顺序全部归零，与这台机器之前玩过什么无关。
   */
  netRestart(seed: number): void {
    this.rng.reset(seed);
    this.time = 0;
    this.restartMatch();
  }

  /**
   * 联机不同步后的补救：所有机器在同一帧用房主的比分、回合、地图序号重开当前回合。
   */
  netResync(meta: { seed: number; mapIndex: number; round: number; scores: number[] }): void {
    this.rng.reset(meta.seed);
    this.time = 0;
    this.rounds.restartMatch();
    this.rounds.round = meta.round;
    for (let i = 0; i < this.rounds.scores.length; i++) this.rounds.scores[i] = meta.scores[i] ?? 0;
    this.mapIndex = meta.mapIndex;
    this.loadRound();
  }

  /** 当前地图在轮换里的序号（联机补救用） */
  get mapCursor(): number {
    return this.mapIndex;
  }

  /**
   * 模拟状态摘要（32 位）：所有非固定刚体的位置/角度/速度、血量、回合计时、随机数状态。
   * 联机时各机器定期比对，不一致就说明不同步了。
   */
  stateHash(): number {
    let h = 0x811c9dc5;
    const f64 = new Float64Array(1);
    const u32 = new Uint32Array(f64.buffer);
    const mix = (x: number) => {
      f64[0] = x;
      h = Math.imul(h ^ u32[0], 0x01000193);
      h = Math.imul(h ^ u32[1], 0x01000193);
    };
    this.phys.world.bodies.forEach((b) => {
      if (b.isFixed()) return;
      const t = b.translation();
      const v = b.linvel();
      mix(t.x);
      mix(t.y);
      mix(b.rotation());
      mix(v.x);
      mix(v.y);
    });
    for (const f of this.fighters) mix(f.hp);
    mix(this.rounds.timer);
    mix(this.rounds.round);
    mix(this.rng.state);
    return h >>> 0;
  }

  get inputs(): PlayerInput[] {
    return this.lastInputs;
  }
}
