/**
 * Collision groups (Rapier InteractionGroups = membership << 16 | filter).
 * bit 0       : static world (ground, platforms)
 * bit 1..4    : fighter 0..3 bodies (a fighter never collides with itself)
 * bit 5       : weapons / pickups
 * bit 6       : projectiles (physical ones; hitscan uses ray queries)
 * bit 7       : hazards
 */
export const G_WORLD = 1 << 0;
export const G_WEAPON = 1 << 5;
export const G_PROJECTILE = 1 << 6;
export const G_HAZARD = 1 << 7;
export const G_ALL = 0xffff;

export const fighterBit = (i: number) => 1 << (1 + i);
export const groups = (membership: number, filter: number) => ((membership & 0xffff) << 16) | (filter & 0xffff);

export const WORLD_GROUPS = groups(G_WORLD, G_ALL);
export const fighterGroups = (i: number) => groups(fighterBit(i), G_ALL & ~fighterBit(i));
/** Query filter: only hit static world */
export const QUERY_WORLD_ONLY = groups(G_ALL, G_WORLD);
