/**
 * Data contracts. Content (weapons, items, maps, poses) is pure JSON matching these types.
 * Units: meters, seconds, y-up. 1 m ≈ 40 px at the default zoom.
 */

export interface StaticBlock {
  pos: [number, number]; // center
  size: [number, number]; // full width/height
  angle?: number; // radians
  friction?: number;
  oneWay?: boolean; // TODO: jump-through platforms
  color?: string;
}

export interface HazardDef {
  type: 'spikes' | 'saw' | 'lava' | 'laser' | 'barrel';
  pos: [number, number];
  size?: [number, number];
  radius?: number;
  path?: [number, number][]; // kinematic waypoints
  speed?: number;
  damage?: number; // per hit / per tick; 999 = instant kill
}

export interface MapDef {
  id: string;
  name: string;
  size: [number, number]; // world extents used for camera framing
  gravity?: number; // default -22
  killY: number; // below this = dead
  killX?: [number, number]; // outside = dead
  spawns: [number, number][]; // at least 4 (feet position)
  static: StaticBlock[];
  dynamic?: (StaticBlock & { density?: number })[];
  hazards?: HazardDef[];
  weaponSpawns?: {
    interval?: [number, number];
    firstDrop?: number | [number, number]; // 旧地图可指定固定秒数
    maxLoose?: number;
    maxPerRound?: number;
    armedIntervalScale?: number; // 部分存活玩家持有武器时的间隔倍率
    pool?: string[]; // weapon ids; default = all
    area: [[number, number], [number, number]]; // [minX,y] .. [maxX,y] drop line/area
  };
  background?: string;
}

export type FireMode = 'semi' | 'auto' | 'burst' | 'charge';

export interface WeaponDef {
  id: string;
  name: string; // display name (zh)
  kind: 'gun' | 'melee' | 'throwable';
  weight: number; // spawn weight (rarer = lower)
  body: { shape: 'box' | 'capsule'; w: number; h: number; density: number };
  grip: [number, number]; // local point the hand holds
  muzzle?: [number, number]; // local point bullets leave (guns)
  ammo: number; // shots / swings / uses; weapon vanishes at 0
  fire?: {
    mode: FireMode;
    cooldown: number; // s between shots
    burst?: number;
    pellets?: number;
    spreadDeg?: number;
    projectile: 'hitscan' | 'bullet' | 'grenade' | 'rocket' | 'snake' | 'laser';
    speed?: number; // m/s for physical projectiles
    range?: number; // m for hitscan
    damage: number;
    knockback: number; // impulse on victim
    explosion?: { radius: number; damage: number; impulse: number };
    // ---- 弹道与外观（T9，均可选）----
    tracer?: { color?: string; width?: number; ttl?: number }; // 曳光颜色、粗细（米）、停留秒数
    gravity?: number; // 实体子弹下坠加速度 m/s²
    bounces?: number; // 碰墙反弹次数（子弹、激光）
    pierce?: number; // 穿透人数（子弹、激光）
    waveAmp?: number; // 蛇形弹横向振幅（米）
    waveFreq?: number; // 蛇形弹摆动频率（Hz）
    spinUp?: number; // 加特林预热到满速的秒数
    rangeJitter?: number; // 每颗弹丸射程随机 ±比例（霰弹）
  };
  recoil?: { impulse: number; torque?: number }; // on weapon/holder
  melee?: { damage: number; knockback: number; lunge?: number; reflectsBullets?: boolean };
  sfx?: Record<string, string>;
  color?: string;
}

export interface ItemDef {
  id: string;
  name: string;
  weight: number;
  effect: 'heal' | 'shield' | 'speed' | 'lowGravity' | 'bigFist' | string;
  duration?: number;
  params?: Record<string, number>;
  color?: string;
}
