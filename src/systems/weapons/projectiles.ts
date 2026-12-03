import type { WeaponDef } from '../../data/types';

/** 二维向量小工具（弹道计算用，避免到处写 {x, y} 运算）。 */
export interface V2 {
  x: number;
  y: number;
}

/** 曳光 / 光束的外观。 */
export interface TracerStyle {
  color: string;
  width: number; // 米
  ttl: number; // 秒
}

/** 不同弹种的默认外观；武器 JSON 的 fire.tracer 可覆盖。 */
const DEFAULT_STYLE: Record<string, TracerStyle> = {
  hitscan: { color: '#ffe08a', width: 0.05, ttl: 0.08 },
  bullet: { color: '#ffd27a', width: 0.06, ttl: 0.08 },
  snake: { color: '#7be08f', width: 0.09, ttl: 0.08 },
  laser: { color: '#5ff3ff', width: 0.12, ttl: 0.35 },
  rocket: { color: '#e0e0e0', width: 0.12, ttl: 0.08 },
  grenade: { color: '#5c7c3a', width: 0.1, ttl: 0.08 },
};

export function tracerStyle(def: WeaponDef): TracerStyle {
  const fire = def.fire;
  const base = DEFAULT_STYLE[fire?.projectile ?? 'hitscan'] ?? DEFAULT_STYLE.hitscan;
  const t = fire?.tracer;
  return {
    color: t?.color ?? base.color,
    width: t?.width ?? base.width,
    ttl: t?.ttl ?? base.ttl,
  };
}

/** 按法线镜面反射方向（n 需为单位向量）。 */
export function reflect(d: V2, n: V2): V2 {
  const k = 2 * (d.x * n.x + d.y * n.y);
  return { x: d.x - k * n.x, y: d.y - k * n.y };
}

/**
 * 线段 p→p+r 与线段 q→q+s 的交点参数 t（0..1，沿第一条线段），不相交返回 null。
 * 用于判断子弹 / 射线是否扫过正在挥舞的剑。
 */
export function segmentHit(p: V2, r: V2, q: V2, s: V2): number | null {
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-9) return null;
  const qp = { x: q.x - p.x, y: q.y - p.y };
  const t = (qp.x * s.y - qp.y * s.x) / den;
  const u = (qp.x * r.y - qp.y * r.x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

/** 蛇形弹：沿基准方向前进，横向按正弦摆动。返回相对基准线的横向偏移。 */
export function snakeOffset(t: number, amp: number, freq: number): number {
  return amp * Math.sin(2 * Math.PI * freq * t);
}

/** 加特林预热：spin 在 0..1 之间，返回当前射击间隔（spin 越低越慢）。 */
export function spunCooldown(base: number, spin: number): number {
  return base / Math.max(0.15, spin);
}
