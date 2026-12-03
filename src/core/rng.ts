/** Seeded PRNG (mulberry32). ALL gameplay randomness must come from here (determinism, future netplay). */
export class Rng {
  private s: number;
  constructor(seed = 0x9e3779b9) {
    this.s = seed >>> 0;
  }
  /** 重新播种（联机开局 / 再来一局时所有机器同步调用） */
  reset(seed: number): void {
    this.s = seed >>> 0;
  }
  /** 当前内部状态（联机校验用） */
  get state(): number {
    return this.s;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1));
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
  /** Weighted pick: items with { weight } */
  weighted<T extends { weight: number }>(arr: readonly T[]): T {
    const total = arr.reduce((s, a) => s + a.weight, 0);
    let r = this.next() * total;
    for (const a of arr) if ((r -= a.weight) <= 0) return a;
    return arr[arr.length - 1];
  }
}
