/**
 * 地图数据校验：npm run validate:maps
 *
 * npm script 用 Node fs 扫描 src/data/maps/*.json 并调用 validateMaps；
 * 新增地图不用改本文件。
 * 静态校验通过后，使用游戏角色、输入和 Rapier 验证出生点与平台通路。
 * 校验项：id 唯一、尺寸/边界、出生点位置与脚下地面、方块越界、
 * 机关与武器掉落区，以及地图特性覆盖（机关 / 动态箱子 / 斜面）。
 */
import type { HazardDef, MapDef, StaticBlock } from '../src/data/types';
import { Fighter } from '../src/entities/stickman/Fighter';
import { TUNING } from '../src/entities/stickman/tuning';
import { EventBus } from '../src/core/events';
import { emptyInput } from '../src/core/input/types';
import { DT } from '../src/core/loop';
import { PhysicsWorld } from '../src/physics/PhysicsWorld';
import { initPhysics } from '../src/physics/rapier';

const errors: string[] = [];
const warnings: string[] = [];

type Block = StaticBlock & { density?: number };

const EPS = 1e-6;
const SPAWN_GROUND_LIMIT = 3; // 出生点下方 3 米内必须有地面
const SPAWN_PLATFORM_LIMIT = 0.5; // 设计规范：站在平台上方 0.5 米内
const WORLD_MARGIN = 1; // 方块允许贴边/略超出相机范围
const MIN_MAPS = 6;
const HAZARD_TYPES: Record<HazardDef['type'], true> = {
  spikes: true,
  saw: true,
  lava: true,
  laser: true,
  barrel: true,
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function check(ok: boolean, map: MapDef, message: string): void {
  if (!ok) errors.push(`[${typeof map.id === 'string' ? map.id : '(无 id)'}] ${message}`);
}

function blockCorners(b: StaticBlock): [number, number][] {
  const a = b.angle ?? 0;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const hw = b.size[0] / 2;
  const hh = b.size[1] / 2;
  const local: [number, number][] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  return local.map(([x, y]) => [b.pos[0] + x * c - y * s, b.pos[1] + x * s + y * c]);
}

/** 世界坐标点是否落在方块内部（表面不算）。 */
function pointInBlock(x: number, y: number, b: StaticBlock): boolean {
  const a = b.angle ?? 0;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const dx = x - b.pos[0];
  const dy = y - b.pos[1];
  const lx = dx * c + dy * s;
  const ly = -dx * s + dy * c;
  return Math.abs(lx) < b.size[0] / 2 - EPS && Math.abs(ly) < b.size[1] / 2 - EPS;
}

/** 取方块顶面在给定 x 处的表面高度；x 不在顶面范围内返回 null。 */
function topSurfaceY(x: number, b: StaticBlock): number | null {
  const a = b.angle ?? 0;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const hw = b.size[0] / 2;
  const hh = b.size[1] / 2;
  const x0 = b.pos[0] - hw * c - hh * s;
  const y0 = b.pos[1] - hw * s + hh * c;
  const x1 = b.pos[0] + hw * c - hh * s;
  const y1 = b.pos[1] + hw * s + hh * c;
  if (x < Math.min(x0, x1) - EPS || x > Math.max(x0, x1) + EPS) return null;
  if (Math.abs(x1 - x0) < EPS) return Math.max(y0, y1);
  const t = (x - x0) / (x1 - x0);
  return y0 + t * (y1 - y0);
}

function validPoint(p: unknown): p is [number, number] {
  return Array.isArray(p) && p.length === 2 && p.every(isNum);
}

function validateBlock(map: MapDef, b: Block, label: string): void {
  check(validPoint(b.pos), map, `${label} 的 pos 必须是两个有限数字`);
  check(validPoint(b.size), map, `${label} 的 size 必须是两个有限数字`);
  if (!validPoint(b.pos) || !validPoint(b.size)) return;

  check(b.size[0] > 0 && b.size[1] > 0, map, `${label} 的宽高必须大于 0`);
  check(b.size[0] <= map.size[0] && b.size[1] <= map.size[1], map, `${label} 的尺寸超出地图尺寸`);
  if (b.angle !== undefined) {
    check(isNum(b.angle) && Math.abs(b.angle) <= Math.PI / 2 + EPS, map, `${label} 的 angle 必须是 [-90°, 90°] 内的有限弧度`);
  }
  if (b.density !== undefined) check(isNum(b.density) && b.density > 0, map, `${label} 的 density 必须大于 0`);
  if (b.friction !== undefined) check(isNum(b.friction) && b.friction >= 0, map, `${label} 的 friction 不能为负`);

  const corners = blockCorners(b);
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  check(
    minX >= -WORLD_MARGIN &&
      maxX <= map.size[0] + WORLD_MARGIN &&
      minY >= -WORLD_MARGIN &&
      maxY <= map.size[1] + WORLD_MARGIN,
    map,
    `${label} 超出地图范围（x ${minX.toFixed(2)}..${maxX.toFixed(2)}, y ${minY.toFixed(2)}..${maxY.toFixed(2)}）`,
  );
}

function validateSpawn(map: MapDef, spawn: unknown, index: number, blocks: Block[]): void {
  if (!validPoint(spawn)) {
    check(false, map, `出生点 #${index + 1} 必须是两个有限数字`);
    return;
  }
  const [x, y] = spawn;
  check(
    x >= 0 && x <= map.size[0] && y >= map.killY && y <= map.size[1],
    map,
    `出生点 #${index + 1} (${x}, ${y}) 超出地图范围`,
  );

  for (const b of blocks) {
    if (pointInBlock(x, y, b)) {
      check(false, map, `出生点 #${index + 1} (${x}, ${y}) 在方块内部`);
      break;
    }
  }

  let groundGap = Number.POSITIVE_INFINITY;
  for (const b of blocks) {
    const surface = topSurfaceY(x, b);
    if (surface === null) continue;
    const gap = y - surface;
    if (gap >= -EPS && gap < groundGap) groundGap = gap;
  }

  if (!Number.isFinite(groundGap)) {
    check(false, map, `出生点 #${index + 1} (${x}, ${y}) 下方没有地面`);
  } else if (groundGap > SPAWN_GROUND_LIMIT) {
    check(false, map, `出生点 #${index + 1} (${x}, ${y}) 下方 ${groundGap.toFixed(2)} 米才有地面（上限 ${SPAWN_GROUND_LIMIT} 米）`);
  } else if (groundGap > SPAWN_PLATFORM_LIMIT + EPS) {
    warnings.push(
      `[${map.id}] 出生点 #${index + 1} (${x}, ${y}) 离地 ${groundGap.toFixed(2)} 米，超过建议的 ${SPAWN_PLATFORM_LIMIT} 米`,
    );
  }
}

function validateHazard(map: MapDef, h: HazardDef, index: number): void {
  const label = `机关 #${index + 1}（${String(h.type)}）`;
  check(HAZARD_TYPES[h.type] === true, map, `${label} 的类型未知`);
  check(validPoint(h.pos), map, `${label} 的 pos 必须是两个有限数字`);
  if (validPoint(h.pos)) {
    check(
      h.pos[0] >= 0 && h.pos[0] <= map.size[0] && h.pos[1] >= 0 && h.pos[1] <= map.size[1],
      map,
      `${label} 的位置超出地图范围`,
    );
  }
  if (h.size !== undefined) {
    check(validPoint(h.size) && h.size[0] > 0 && h.size[1] > 0, map, `${label} 的 size 必须为正数`);
  }
  if (h.radius !== undefined) check(isNum(h.radius) && h.radius > 0, map, `${label} 的 radius 必须大于 0`);
  if (h.speed !== undefined) check(isNum(h.speed) && h.speed > 0, map, `${label} 的 speed 必须大于 0`);
  check(isNum(h.damage) && h.damage > 0, map, `${label} 的 damage 必须大于 0`);

  if (h.path !== undefined) {
    check(Array.isArray(h.path) && h.path.length >= 2, map, `${label} 的 path 至少需要 2 个路径点`);
    for (const [i, p] of (h.path ?? []).entries()) {
      check(validPoint(p), map, `${label} 的 path[${i}] 必须是两个有限数字`);
      if (!validPoint(p)) continue;
      check(
        p[0] >= -WORLD_MARGIN && p[0] <= map.size[0] + WORLD_MARGIN && p[1] >= -WORLD_MARGIN && p[1] <= map.size[1] + WORLD_MARGIN,
        map,
        `${label} 的 path[${i}] 超出地图范围`,
      );
    }
  }

  if (h.type === 'saw') {
    check(h.path !== undefined && h.path.length >= 2, map, `${label} 必须提供移动路径 path`);
    check(h.radius !== undefined && h.radius > 0, map, `${label} 必须提供 radius`);
  }
  if (h.type === 'spikes' || h.type === 'lava') {
    check(h.size !== undefined && validPoint(h.size) && h.size[0] > 0 && h.size[1] > 0, map, `${label} 必须提供 size`);
  }
  if (h.type === 'barrel') {
    check(h.radius !== undefined || h.size !== undefined, map, `${label} 必须提供 radius 或 size`);
  }
}

function validateWeaponSpawns(map: MapDef): void {
  const ws = map.weaponSpawns;
  check(ws !== undefined, map, '缺少 weaponSpawns');
  if (!ws) return;

  check(Array.isArray(ws.area) && ws.area.length === 2, map, 'weaponSpawns.area 必须包含两个角点');
  if (!validPoint(ws.area?.[0]) || !validPoint(ws.area?.[1])) {
    check(false, map, 'weaponSpawns.area 的角点必须是两个有限数字');
  } else {
    const [[x0, y0], [x1, y1]] = ws.area;
    check(x0 <= x1 && y0 <= y1, map, 'weaponSpawns.area 需要按 [minX, minY] .. [maxX, maxY] 排列');
    check(
      x0 >= 0 && x1 <= map.size[0] && y0 >= 0 && y1 <= map.size[1],
      map,
      'weaponSpawns.area 超出地图范围',
    );
    check(
      Math.min(y0, y1) >= map.size[1] * 0.75,
      map,
      `weaponSpawns.area 必须位于地图顶部（y ≥ ${(map.size[1] * 0.75).toFixed(1)}）`,
    );
  }

  if (ws.interval !== undefined) {
    const r = ws.interval;
    check(validPoint(r) && r[0] > 0 && r[1] >= r[0], map, 'weaponSpawns.interval 必须是有序的正数区间');
  }
  if (ws.firstDrop !== undefined) {
    const r = ws.firstDrop;
    check(isNum(r) ? r >= 0 : validPoint(r) && r[0] >= 0 && r[1] >= r[0], map, 'weaponSpawns.firstDrop 必须是非负秒数或有序的非负区间');
  }
  for (const key of ['maxLoose', 'maxPerRound'] as const) {
    const cap = ws[key];
    if (cap !== undefined) check(Number.isInteger(cap) && cap >= 0, map, 'weaponSpawns.' + key + ' 必须是非负整数');
  }
  if (ws.armedIntervalScale !== undefined) {
    check(isNum(ws.armedIntervalScale) && ws.armedIntervalScale >= 1, map, 'weaponSpawns.armedIntervalScale 必须至少为 1');
  }
  if (ws.pool !== undefined) {
    check(Array.isArray(ws.pool) && ws.pool.length > 0 && ws.pool.every((id) => typeof id === 'string' && id.length > 0), map, 'weaponSpawns.pool 必须是非空字符串数组');
  }
}

function validateMap(map: MapDef): void {
  if (!map || typeof map !== 'object') {
    errors.push('发现非对象地图数据');
    return;
  }
  check(typeof map.id === 'string' && map.id.length > 0, map, 'id 不能为空');
  check(typeof map.name === 'string' && map.name.length > 0, map, 'name 不能为空');
  check(validPoint(map.size) && map.size[0] > 0 && map.size[1] > 0, map, 'size 必须是两个正数');
  if (!validPoint(map.size)) return;

  const [w, h] = map.size;
  check(w >= 24 && w <= 40 && h >= 14 && h <= 22, map, `尺寸 ${w}×${h} 偏离设计基准 32×18 米`);

  const blocks: Block[] = [...(map.static ?? []), ...(map.dynamic ?? [])];
  check(blocks.length > 0, map, '至少需要一个方块');
  for (const [i, b] of (map.static ?? []).entries()) validateBlock(map, b, `静态方块 #${i + 1}`);
  for (const [i, b] of (map.dynamic ?? []).entries()) validateBlock(map, b, `动态方块 #${i + 1}`);

  check(isNum(map.killY), map, 'killY 必须是有限数字');
  const blockBottoms = blocks.map((b) => Math.min(...blockCorners(b).map((p) => p[1])));
  const lowestBlock = blockBottoms.length > 0 ? Math.min(...blockBottoms) : Number.POSITIVE_INFINITY;
  if (isNum(map.killY)) {
    check(map.killY < 0, map, 'killY 必须在地图下方');
    check(map.killY < lowestBlock, map, 'killY 必须低于所有方块，留出掉落空间');
  }

  if (map.killX !== undefined) {
    check(validPoint(map.killX), map, 'killX 必须是两个有限数字');
    if (validPoint(map.killX)) {
      check(map.killX[0] < 0 && map.killX[1] > w, map, 'killX 必须覆盖地图两侧（左 < 0，右 > 宽度）');
      check(map.killX[0] < map.killX[1], map, 'killX 的左边界必须小于右边界');
    }
  }

  check(Array.isArray(map.spawns) && map.spawns.length >= 4, map, '至少需要 4 个出生点');
  for (const [i, spawn] of (map.spawns ?? []).entries()) validateSpawn(map, spawn, i, blocks);
  for (let i = 0; i < (map.spawns ?? []).length; i++) {
    for (let j = i + 1; j < (map.spawns ?? []).length; j++) {
      const a = map.spawns[i];
      const b = map.spawns[j];
      if (!validPoint(a) || !validPoint(b)) continue;
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      check(d > 0.5, map, `出生点 #${i + 1} 与 #${j + 1} 距离过近（${d.toFixed(2)} 米）`);
    }
  }

  for (const [i, hazard] of (map.hazards ?? []).entries()) validateHazard(map, hazard, i);
  validateWeaponSpawns(map);

  if (map.background !== undefined) {
    check(typeof map.background === 'string' && map.background.length > 0, map, 'background 必须是非空颜色字符串');
  }
}

type Landing = { x: number; y: number; block: number };

/** 在宽地面上保留多个落脚点，避免把遮挡两侧错误地视为天然连通。 */
function landingPoints(map: MapDef): Landing[] {
  const points: Landing[] = [];
  for (const [x, y] of map.spawns) {
    const block = map.static.findIndex((b) => Math.abs((topSurfaceY(x, b) ?? -Infinity) - y) < SPAWN_PLATFORM_LIMIT + EPS);
    if (block < 0) throw new Error(`${map.id}：出生点 (${x}, ${y}) 没有静态落脚处`);
    points.push({ x, y, block });
  }
  for (const [block, platform] of map.static.entries()) {
    const [, , right, left] = blockCorners(platform);
    const count = Math.max(1, Math.ceil(Math.abs(right[0] - left[0]) / 3));
    for (let i = 0; i < count; i++) {
      const x = left[0] + (right[0] - left[0]) * (i + 0.5) / count;
      const y = topSurfaceY(x, platform)!;
      if (map.static.some((b, j) => j !== block && [0.15, 0.7, 1.3, 1.9].some((h) => pointInBlock(x, y + h, b)))) continue;
      if (!points.some((p) => p.block === block && Math.abs(p.x - x) < 0.8)) points.push({ x, y, block });
    }
  }
  return points;
}

/** 每条边从站稳开始，只发送方向和跳跃输入，落回指定顶面并站稳才计成功。 */
function cross(map: MapDef, from: Landing, to: Landing, takeoff: number, double: boolean): boolean {
  const world = new PhysicsWorld(map.gravity);
  try {
    // 通路只看静态平台：动态箱子能被推开，T10 起会真的生成刚体，这里不放进去，免得箱子挡路导致误报
    world.buildMap({ ...map, dynamic: undefined });
    const fighter = new Fighter(0, world, new EventBus(), [from.x, from.y]);
    const fighters = [fighter];
    const input = emptyInput();
    const dir = Math.sign(to.x - from.x);
    const [, , right, left] = blockCorners(map.static[to.block]);
    const edge = dir > 0 ? left[0] : right[0];
    let airborne = -100;
    let stable = 0;
    for (let frame = -35; frame < 165; frame++) {
      const hip = fighter.hipPos();
      if (hip.y < map.killY) return false;
      if (frame === 0 && (!fighter.grounded || Math.abs(hip.y - from.y - TUNING.rideHeight) > 0.35)) return false;
      input.held.clear();
      input.pressed.clear();
      if (frame >= 0) {
        const surface = topSurfaceY(hip.x, map.static[to.block]);
        const atTarget = Math.abs(hip.x - to.x) < 0.48 && surface !== null && fighter.grounded &&
          Math.abs(hip.y - surface - TUNING.rideHeight) < 0.27 && Math.abs(fighter.torso.linvel().y) < 0.6;
        stable = atTarget ? stable + 1 : 0;
        if (stable >= 8) return true;
        const offset = to.x - hip.x - fighter.torso.linvel().x * 0.12;
        if (Math.abs(offset) > 0.14) input.held.add(offset > 0 ? 'right' : 'left');
        if (takeoff > 0 && airborne < 0 && fighter.grounded && (edge - hip.x) * dir <= takeoff) airborne = frame;
        if (frame === airborne || (double && frame === airborne + 19 && airborne >= 0)) {
          input.held.add('up');
          input.pressed.add('up');
        }
      }
      fighter.update(DT, input, fighters);
      world.step();
    }
    return false;
  } finally {
    world.world.free();
  }
}

function validateRoutes(map: MapDef): void {
  const points = landingPoints(map);
  const passed = new Map<string, boolean>();
  function connects(i: number, j: number, allowDouble: boolean): boolean {
    const key = `${i}/${j}/${allowDouble}`;
    const previous = passed.get(key);
    if (previous !== undefined) return previous;
    const a = points[i], b = points[j];
    const reachable = allowDouble
      ? connects(i, j, false) || cross(map, a, b, 3.4, true) || cross(map, a, b, 1.3, true)
      : ((a.block === b.block || b.y < a.y + 0.25) && cross(map, a, b, 0, false)) || cross(map, a, b, 2.1, false);
    passed.set(key, reachable);
    return reachable;
  }
  function traverse(reverse: boolean, allowDouble: boolean) {
    const visited = new Set([0]);
    const queue = [0];
    const blocks = new Set([points[0].block]);
    for (const i of queue) {
      if (blocks.size === map.static.length && map.spawns.every((_, n) => visited.has(n))) break;
      const candidates = points.map((p, j) => ({ j, distance: Math.hypot(p.x - points[i].x, p.y - points[i].y) }))
        .filter(({ j, distance }) => !visited.has(j) && distance < 7.5).sort((a, b) => a.distance - b.distance);
      for (const { j } of candidates) {
        if (!(reverse ? connects(j, i, allowDouble) : connects(i, j, allowDouble))) continue;
        visited.add(j);
        blocks.add(points[j].block);
        queue.push(j);
      }
    }
    const missing = map.static.flatMap((_, i) => blocks.has(i) ? [] : [i + 1]);
    const spawns = map.spawns.flatMap((_, i) => visited.has(i) ? [] : [i + 1]);
    return { missing, spawns };
  }
  const ordinary = traverse(false, false);
  const requiresDouble = map.id === 'sky_temple' || map.id === 'crate_warehouse';
  if (map.id === 'arena_01' && ordinary.missing.length) throw new Error('基础擂台必须能用普通跳登上每座平台');
  if (requiresDouble && !ordinary.missing.includes(map.static.length)) throw new Error(`${map.id}：奖励台应保留给二段跳`);
  for (const reverse of [false, true]) {
    const { missing, spawns } = traverse(reverse, true);
    if (missing.length || spawns.length) throw new Error(`${map.id} ${reverse ? '返回' : '前往'}：未连通平台 [${missing}]，出生点 [${spawns}]`);
  }
  console.log(`[通路] ${map.id}：${map.spawns.length} 个出生点、${map.static.length} 个静态平台均可往返；普通跳可达 ${map.static.length - ordinary.missing.length} 个，二段跳补足 [${ordinary.missing}]`);
}

export async function validateMaps(maps: MapDef[]): Promise<void> {
  errors.length = 0;
  warnings.length = 0;

  const first = maps[0] ?? ({} as MapDef);
  check(maps.length >= MIN_MAPS, first, `地图数量不足 ${MIN_MAPS} 张（当前 ${maps.length} 张）`);

  const ids = new Map<string, number>();
  for (const map of maps) {
    const id = map.id;
    if (typeof id === 'string') {
      ids.set(id, (ids.get(id) ?? 0) + 1);
    }
  }
  for (const [id, count] of ids) {
    if (count > 1) errors.push(`地图 id 重复：${id}（出现 ${count} 次）`);
  }
  for (const map of maps) validateMap(map);

  const hazardMaps = maps.filter((m) => (m.hazards?.length ?? 0) > 0);
  const dynamicMaps = maps.filter((m) => (m.dynamic?.length ?? 0) >= 3);
  const slopeMaps = maps.filter((m) =>
    [...(m.static ?? []), ...(m.dynamic ?? [])].some((b) => typeof b.angle === 'number' && Math.abs(b.angle) > 0.05),
  );

  check(hazardMaps.length >= 2, first, `至少需要 2 张带机关的地图（当前 ${hazardMaps.length} 张）`);
  check(dynamicMaps.length >= 1, first, '至少需要 1 张带动态箱子堆的地图（单图至少 3 个箱子）');
  check(slopeMaps.length >= 1, first, '至少需要 1 张带斜面的地图');

  for (const warning of warnings) console.warn(`[WARN] ${warning}`);

  if (errors.length > 0) {
    console.error(`[FAIL] 地图校验失败，共 ${errors.length} 个问题：`);
    for (const error of errors) console.error(`  - ${error}`);
    throw new Error('地图校验失败');
  }

  const hazardTypes = [...new Set(hazardMaps.flatMap((m) => (m.hazards ?? []).map((h) => h.type)))].join('/');
  console.log(
    `[OK] ${maps.length} 张地图通过校验：机关 ${hazardMaps.length} 张（${hazardTypes || '无'}），动态箱子 ${dynamicMaps.length} 张，斜面 ${slopeMaps.length} 张`,
  );
  await initPhysics();
  for (const map of maps) validateRoutes(map);
}
