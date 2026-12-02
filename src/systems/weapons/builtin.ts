import type { WeaponDef } from '../../data/types';

/**
 * Built-in fallback weapons so the game is playable before the content set (task T3,
 * src/data/weapons/*.json) lands. A JSON def with the same id overrides the built-in one.
 * Numbers are on the 100 HP scale (see docs/research-mechanics.md).
 */
export const BUILTIN_WEAPONS: WeaponDef[] = [
  {
    id: 'pistol', name: '手枪', kind: 'gun', weight: 10,
    body: { shape: 'box', w: 0.42, h: 0.16, density: 2 }, grip: [-0.12, -0.04], muzzle: [0.21, 0.03],
    ammo: 12,
    fire: { mode: 'semi', cooldown: 0.18, projectile: 'hitscan', range: 30, damage: 20, knockback: 4 },
    recoil: { impulse: 1.2, torque: 0.4 }, color: '#c9ced8',
  },
  {
    id: 'ak', name: 'AK', kind: 'gun', weight: 6,
    body: { shape: 'box', w: 0.85, h: 0.16, density: 2 }, grip: [-0.15, -0.05], muzzle: [0.42, 0.03],
    ammo: 30,
    fire: { mode: 'auto', cooldown: 0.09, spreadDeg: 4, projectile: 'hitscan', range: 30, damage: 23, knockback: 3.5 },
    recoil: { impulse: 1.0, torque: 0.6 }, color: '#8b6b4a',
  },
  {
    id: 'shotgun', name: '短管霰弹', kind: 'gun', weight: 6,
    body: { shape: 'box', w: 0.6, h: 0.17, density: 2 }, grip: [-0.12, -0.05], muzzle: [0.3, 0.03],
    ammo: 4,
    fire: { mode: 'semi', cooldown: 0.6, pellets: 7, spreadDeg: 22, projectile: 'hitscan', range: 9, damage: 14, knockback: 4 },
    recoil: { impulse: 6, torque: 1.5 }, color: '#a7562e',
  },
  {
    id: 'sniper', name: '狙击枪', kind: 'gun', weight: 2,
    body: { shape: 'box', w: 1.1, h: 0.15, density: 2 }, grip: [-0.2, -0.05], muzzle: [0.55, 0.03],
    ammo: 5,
    fire: { mode: 'semi', cooldown: 1.0, projectile: 'hitscan', range: 60, damage: 75, knockback: 12 },
    recoil: { impulse: 5, torque: 1.2 }, color: '#4b5d3a',
  },
  {
    id: 'grenade', name: '手雷', kind: 'throwable', weight: 5,
    body: { shape: 'box', w: 0.2, h: 0.24, density: 3 }, grip: [0, 0],
    ammo: 3,
    fire: {
      mode: 'semi', cooldown: 0.5, projectile: 'grenade', speed: 13, damage: 0, knockback: 0,
      explosion: { radius: 2.6, damage: 60, impulse: 14 },
    },
    color: '#5c7c3a',
  },
  {
    id: 'rpg', name: '火箭筒', kind: 'gun', weight: 2,
    body: { shape: 'box', w: 1.0, h: 0.2, density: 2 }, grip: [-0.1, -0.06], muzzle: [0.5, 0],
    ammo: 2,
    fire: {
      mode: 'semi', cooldown: 1.0, projectile: 'rocket', speed: 20, damage: 0, knockback: 0,
      explosion: { radius: 3, damage: 80, impulse: 18 },
    },
    recoil: { impulse: 7, torque: 0.8 }, color: '#556b2f',
  },
  {
    id: 'sword', name: '剑', kind: 'melee', weight: 5,
    body: { shape: 'box', w: 1.0, h: 0.07, density: 1.5 }, grip: [-0.42, 0],
    ammo: 40,
    melee: { damage: 34, knockback: 9, lunge: 3, reflectsBullets: true },
    color: '#dfe6ee',
  },
];

export function mergeWeaponDefs(fromJson: WeaponDef[]): WeaponDef[] {
  const byId = new Map(BUILTIN_WEAPONS.map((w) => [w.id, w] as const));
  for (const w of fromJson) byId.set(w.id, w);
  return [...byId.values()];
}
