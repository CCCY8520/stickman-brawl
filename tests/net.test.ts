/**
 * 局域网联机（锁步）：假网络（延迟、丢包、乱序）下多台「机器」逐帧一致。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics } from '../src/physics/rapier';
import { Game } from '../src/game';
import { DT } from '../src/core/loop';
import { Rng } from '../src/core/rng';
import type { MapDef, WeaponDef } from '../src/data/types';
import { LockstepGuest, LockstepHost, type Link, type LockstepHooks } from '../src/net/Lockstep';
import { NetInputSource, inputOf, maskOf, type Bundle, type NetMsg } from '../src/net/protocol';
import { MAPS, WEAPONS, ITEMS } from '../src/data/registry';

/** 一对假连接：消息按 tick 延迟送达，fast 通道可能丢包和乱序 */
class FakeNet {
  private queue: { at: number; to: FakeLink; msg: NetMsg }[] = [];
  now = 0;
  constructor(
    private rng: Rng,
    private loss = 0,
    private maxDelay = 2,
  ) {}
  pair(): [FakeLink, FakeLink] {
    const a = new FakeLink(this);
    const b = new FakeLink(this);
    a.peer = b;
    b.peer = a;
    return [a, b];
  }
  push(to: FakeLink, msg: NetMsg, fast: boolean): void {
    if (fast && this.rng.next() < this.loss) return;
    const delay = fast ? this.rng.int(0, this.maxDelay) : this.maxDelay;
    this.queue.push({ at: this.now + delay, to, msg: JSON.parse(JSON.stringify(msg)) });
  }
  pump(): void {
    this.now++;
    const due = this.queue.filter((q) => q.at <= this.now);
    this.queue = this.queue.filter((q) => q.at > this.now);
    for (const q of due) if (q.to.open) q.to.onMessage?.(q.msg);
  }
}

class FakeLink implements Link {
  peer!: FakeLink;
  open = true;
  onMessage: ((msg: NetMsg) => void) | null = null;
  onClose: (() => void) | null = null;
  constructor(private net: FakeNet) {}
  send(msg: NetMsg, fast = false): void {
    if (this.open && this.peer.open) this.net.push(this.peer, msg, fast);
  }
  close(): void {
    this.open = false;
    this.peer.open = false;
    this.peer.onClose?.();
  }
}

/** 一台「机器」：自己的 Game + 输入源 + 随机按键 */
function machine(players: number, slot: number, seed: number) {
  const sources = Array.from({ length: players }, () => new NetInputSource());
  const game = new Game({
    maps: MAPS as MapDef[],
    weapons: WEAPONS as WeaponDef[],
    items: ITEMS,
    inputs: sources,
    seed: 777 + slot * 31, // 故意每台不同：联机开局会统一重播种
  });
  // 先各自「随便玩」一会儿，模拟进联机前玩过别的模式
  for (let i = 0; i < 30 * (slot + 1); i++) game.fixedUpdate(DT);
  game.configure({ inputs: sources });
  game.rounds.winScore = 99;
  game.netRestart(seed);
  game.paused = false;
  const keys = new Rng(1000 + slot);
  let held = 0;
  const hashes = new Map<number, number>();
  const hooks: LockstepHooks = {
    sampleLocal: () => {
      // 每 8 帧随机换一组按键
      if (keys.next() < 0.125) held = keys.int(0, 127);
      return held;
    },
    step: (b: Bundle, f: number) => {
      if (b.e?.k === 'restart') game.netRestart(b.e.seed);
      sources.forEach((s, i) => (s.mask = b.m[i] ?? 0));
      game.fixedUpdate(DT);
      hashes.set(f, game.stateHash());
    },
    hash: () => game.stateHash(),
  };
  return { game, hooks, hashes };
}

describe('联机协议', () => {
  it('掩码与输入互转，pressed / released 由前后两帧推出', () => {
    const m = maskOf(new Set(['left', 'attack']));
    const input = inputOf(m, maskOf(new Set(['left', 'block'])));
    expect([...input.held].sort()).toEqual(['attack', 'left']);
    expect([...input.pressed]).toEqual(['attack']);
    expect([...input.released]).toEqual(['block']);
  });
});

describe('锁步同步', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('同种子重开后与之前玩过什么无关', () => {
    const a = machine(2, 0, 42).game;
    const b = machine(2, 1, 42).game;
    expect(a.stateHash()).toBe(b.stateHash());
    for (let i = 0; i < 120; i++) {
      a.fixedUpdate(DT);
      b.fixedUpdate(DT);
    }
    expect(a.stateHash()).toBe(b.stateHash());
  });

  it('3 人、丢包 20%、乱序延迟下逐帧一致，并能同步再来一局', () => {
    const net = new FakeNet(new Rng(9), 0.2, 3);
    const players = 3;
    const ms = [0, 1, 2].map((slot) => machine(players, slot, 2024));
    const [h1, g1] = net.pair();
    const [h2, g2] = net.pair();
    const desyncs: number[] = [];
    const host = new LockstepHost(players, [{ slot: 1, link: h1 }, { slot: 2, link: h2 }], {
      ...ms[0].hooks,
      onDesync: (f) => desyncs.push(f),
    });
    h1.onMessage = (msg) => host.receive(1, msg);
    h2.onMessage = (msg) => host.receive(2, msg);
    const guests = [new LockstepGuest(1, g1, ms[1].hooks), new LockstepGuest(2, g2, ms[2].hooks)];
    g1.onMessage = (msg) => guests[0].receive(msg);
    g2.onMessage = (msg) => guests[1].receive(msg);

    for (let t = 0; t < 900; t++) {
      if (t === 500) host.schedule({ k: 'restart', seed: 99 });
      host.tick();
      for (const g of guests) g.tick();
      net.pump();
    }
    expect(host.simFrame).toBeGreaterThan(600);
    for (const g of guests) expect(g.simFrame).toBeGreaterThan(600);
    const upto = Math.min(host.simFrame, ...guests.map((g) => g.simFrame));
    for (let f = 0; f < upto; f++) {
      const h = ms[0].hashes.get(f);
      expect(ms[1].hashes.get(f), `第 ${f} 帧`).toBe(h);
      expect(ms[2].hashes.get(f), `第 ${f} 帧`).toBe(h);
    }
    expect(desyncs).toEqual([]);
    // 确实有人在动、有回合进行
    expect(ms[0].game.fighters.some((f) => Math.abs(f.position.x - ms[0].game.map.spawns[f.index][0]) > 0.5)).toBe(true);
  });

  it('客人掉线后房主按空输入继续，不会卡住', () => {
    const net = new FakeNet(new Rng(3), 0, 1);
    const ms = [0, 1].map((slot) => machine(2, slot, 7));
    const [h1, g1] = net.pair();
    const host = new LockstepHost(2, [{ slot: 1, link: h1 }], ms[0].hooks);
    h1.onMessage = (msg) => host.receive(1, msg);
    const guest = new LockstepGuest(1, g1, ms[1].hooks);
    g1.onMessage = (msg) => guest.receive(msg);
    for (let t = 0; t < 120; t++) {
      host.tick();
      guest.tick();
      net.pump();
    }
    const before = host.simFrame;
    g1.close();
    host.dropGuest(1);
    for (let t = 0; t < 120; t++) host.tick();
    expect(host.simFrame).toBeGreaterThan(before + 100);
  });

  it('状态不一致时房主能发现', () => {
    const net = new FakeNet(new Rng(5), 0, 1);
    const ms = [0, 1].map((slot) => machine(2, slot, 11));
    const [h1, g1] = net.pair();
    const desyncs: number[] = [];
    const host = new LockstepHost(2, [{ slot: 1, link: h1 }], { ...ms[0].hooks, onDesync: (f) => desyncs.push(f) });
    h1.onMessage = (msg) => host.receive(1, msg);
    // 客人那台故意算错摘要
    const guest = new LockstepGuest(1, g1, { ...ms[1].hooks, hash: () => 123 });
    g1.onMessage = (msg) => guest.receive(msg);
    for (let t = 0; t < 200; t++) {
      host.tick();
      guest.tick();
      net.pump();
    }
    expect(desyncs.length).toBeGreaterThan(0);
  });
});
