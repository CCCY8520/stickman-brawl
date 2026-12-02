import type { MapDef, WeaponDef, ItemDef } from './types';

// Vite glob imports: drop a JSON file in the folder and it is picked up automatically.
const mapMods = import.meta.glob<{ default: MapDef }>('./maps/*.json', { eager: true });
const weaponMods = import.meta.glob<{ default: WeaponDef }>('./weapons/*.json', { eager: true });
const itemMods = import.meta.glob<{ default: ItemDef }>('./items/*.json', { eager: true });

export const MAPS: MapDef[] = Object.values(mapMods).map((m) => m.default);
export const WEAPONS: WeaponDef[] = Object.values(weaponMods).map((m) => m.default);
export const ITEMS: ItemDef[] = Object.values(itemMods).map((m) => m.default);
