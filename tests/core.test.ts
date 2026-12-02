import { describe, expect, it, vi } from 'vitest';
import { Rng } from '../src/core/rng';
import { EventBus } from '../src/core/events';
import type { KeyboardState } from '../src/core/input/KeyboardState';
import { KeyboardSource } from '../src/core/input/KeyboardSource';
import type { KeyBinding } from '../src/core/input/types';
import { RoundSystem } from '../src/systems/RoundSystem';

/** 只实现 KeyboardSource 需要的 down / capture，避免测试依赖真实 DOM。 */
class FakeKeyboardState {
  readonly down = new Set<string>();
  readonly captured: string[] = [];

  capture(codes: Iterable<string>): void {
    for (const code of codes) this.captured.push(code);
  }
}

function makeSource(binding: KeyBinding) {
  const kb = new FakeKeyboardState();
  const source = new KeyboardSource(kb as unknown as KeyboardState, binding);
  return { kb, source };
}

describe('Rng', () => {
  it('同一种子产生完全相同的随机序列', () => {
    const a = new Rng(12345);
    const b = new Rng(12345);
    const seqA = Array.from({ length: 32 }, () => a.next());
    const seqB = Array.from({ length: 32 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('不同种子产生不同的随机序列', () => {
    const a = new Rng(1);
    const b = new Rng(2);
    expect(a.next()).not.toBe(b.next());
  });

  it('next 始终落在 [0, 1) 区间', () => {
    const rng = new Rng(7);
    for (let i = 0; i < 1000; i++) {
      const v = rng.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('weighted 按权重比例分布', () => {
    const rng = new Rng(2024);
    const items = [
      { name: 'common', weight: 3 },
      { name: 'rare', weight: 1 },
    ];
    const counts = { common: 0, rare: 0 };
    const draws = 8000;
    for (let i = 0; i < draws; i++) {
      const picked = rng.weighted(items);
      expect(items).toContain(picked);
      counts[picked.name as keyof typeof counts]++;
    }
    // 权重 3:1 => rare 占比约 25%，允许 4 个百分点误差（固定种子，结果可复现）
    expect(counts.rare / draws).toBeGreaterThan(0.21);
    expect(counts.rare / draws).toBeLessThan(0.29);
  });

  it('weighted 同种子重复抽样结果一致', () => {
    const items = [
      { id: 'a', weight: 2 },
      { id: 'b', weight: 5 },
      { id: 'c', weight: 1 },
    ];
    const seqA = Array.from({ length: 20 }, () => new Rng(99).weighted(items).id);
    // 每次新建同种子实例，应得到同一个首抽结果
    expect(new Set(seqA).size).toBe(1);
    expect(seqA[0]).toBe(new Rng(99).weighted(items).id);
  });

  it('weighted 只有一个条目时总是返回它', () => {
    const rng = new Rng(3);
    const only = { name: 'only', weight: 0.5 };
    for (let i = 0; i < 50; i++) expect(rng.weighted([only])).toBe(only);
  });
});

describe('RoundSystem', () => {
  it('初始为倒计时阶段，比分清零', () => {
    const rounds = new RoundSystem(3, 5, 1.5, 2.2);
    expect(rounds.phase).toBe('countdown');
    expect(rounds.round).toBe(1);
    expect(rounds.timer).toBe(1.5);
    expect(rounds.scores).toEqual([0, 0, 0]);
    expect(rounds.lastWinner).toBeNull();
  });

  it('倒计时结束返回 start 并进入战斗阶段', () => {
    const rounds = new RoundSystem(2, 5, 1.5, 2.2);
    expect(rounds.update(0.5, 2, null)).toBe('none');
    expect(rounds.timer).toBe(1);
    expect(rounds.phase).toBe('countdown');
    expect(rounds.update(1, 2, null)).toBe('start');
    expect(rounds.phase).toBe('fight');
  });

  it('战斗中剩一人时给胜者加分并返回 end', () => {
    const rounds = new RoundSystem(2, 5, 0, 2.2);
    rounds.update(0, 2, null); // 进入 fight
    expect(rounds.update(0.016, 2, null)).toBe('none');
    expect(rounds.update(0.016, 1, 1)).toBe('end');
    expect(rounds.phase).toBe('roundOver');
    expect(rounds.lastWinner).toBe(1);
    expect(rounds.scores).toEqual([0, 1]);
    expect(rounds.timer).toBe(2.2);
  });

  it('平局（全员死亡）不加分且 lastWinner 为空', () => {
    const rounds = new RoundSystem(2, 5, 0, 2.2);
    rounds.update(0, 2, null);
    expect(rounds.update(0.016, 0, null)).toBe('end');
    expect(rounds.lastWinner).toBeNull();
    expect(rounds.scores).toEqual([0, 0]);
    // 平局后照常进入下一回合
    expect(rounds.update(2.2, 0, null)).toBe('reset');
    expect(rounds.round).toBe(2);
    expect(rounds.phase).toBe('countdown');
  });

  it('回合结束延迟后进入下一回合倒计时', () => {
    const rounds = new RoundSystem(2, 5, 1.5, 2.2);
    rounds.update(1.5, 2, null); // start
    rounds.update(0.1, 1, 0); // end
    expect(rounds.update(2, 1, 0)).toBe('none');
    expect(rounds.timer).toBeCloseTo(0.2);
    expect(rounds.update(rounds.timer, 1, 0)).toBe('reset');
    expect(rounds.round).toBe(2);
    expect(rounds.phase).toBe('countdown');
    expect(rounds.timer).toBe(1.5);
  });

  it('先到 N 胜后进入 matchOver，之后不再产生动作', () => {
    const rounds = new RoundSystem(2, 2, 0, 1);
    rounds.update(0, 2, null); // start

    rounds.update(0, 1, 0); // 第 1 胜
    expect(rounds.scores).toEqual([1, 0]);
    expect(rounds.update(1, 1, 0)).toBe('reset');

    rounds.update(0, 2, null); // 第 2 回合 start
    expect(rounds.update(0, 1, 0)).toBe('end');
    expect(rounds.scores).toEqual([2, 0]);
    expect(rounds.update(1, 1, 0)).toBe('match');
    expect(rounds.phase).toBe('matchOver');

    expect(rounds.update(10, 0, null)).toBe('none');
    expect(rounds.phase).toBe('matchOver');
  });

  it('restartMatch 清空比分并回到第一回合倒计时', () => {
    const rounds = new RoundSystem(2, 1, 1.5, 2.2);
    rounds.update(1.5, 2, null); // start
    rounds.update(0, 1, 0); // end，比分 1:0
    rounds.update(2.2, 1, 0); // match
    expect(rounds.phase).toBe('matchOver');

    rounds.restartMatch();
    expect(rounds.phase).toBe('countdown');
    expect(rounds.round).toBe(1);
    expect(rounds.timer).toBe(1.5);
    expect(rounds.scores).toEqual([0, 0]);
    expect(rounds.lastWinner).toBeNull();
  });
});

describe('KeyboardSource', () => {
  const binding: KeyBinding = { KeyA: 'left', KeyD: 'right', Space: 'attack' };

  it('构造时把绑定的按键交给 KeyboardState 捕获', () => {
    const { kb } = makeSource(binding);
    expect(kb.captured).toEqual(['KeyA', 'KeyD', 'Space']);
  });

  it('按下瞬间产生 pressed 与 held，持续按住不再重复 pressed', () => {
    const { kb, source } = makeSource(binding);
    expect(source.poll()).toEqual({ held: new Set(), pressed: new Set(), released: new Set() });

    kb.down.add('KeyA');
    const first = source.poll();
    expect(first.held).toEqual(new Set(['left']));
    expect(first.pressed).toEqual(new Set(['left']));
    expect(first.released).toEqual(new Set());

    const second = source.poll();
    expect(second.held).toEqual(new Set(['left']));
    expect(second.pressed).toEqual(new Set());
    expect(second.released).toEqual(new Set());
  });

  it('松开瞬间只产生一次 released，之后恢复为空', () => {
    const { kb, source } = makeSource(binding);
    kb.down.add('Space');
    source.poll(); // 按下这一帧
    kb.down.delete('Space');

    const up = source.poll();
    expect(up.held).toEqual(new Set());
    expect(up.pressed).toEqual(new Set());
    expect(up.released).toEqual(new Set(['attack']));

    const idle = source.poll();
    expect(idle.released).toEqual(new Set());
  });

  it('同一帧内按下多个键时全部进入 pressed', () => {
    const { kb, source } = makeSource(binding);
    kb.down.add('KeyA');
    kb.down.add('KeyD');
    const input = source.poll();
    expect(input.held).toEqual(new Set(['left', 'right']));
    expect(input.pressed).toEqual(new Set(['left', 'right']));
  });

  it('同一动作绑定多个键时，全部松开才触发 released', () => {
    const { kb, source } = makeSource({ KeyA: 'left', ArrowLeft: 'left' });
    kb.down.add('KeyA');
    kb.down.add('ArrowLeft');
    expect(source.poll().pressed).toEqual(new Set(['left']));

    kb.down.delete('KeyA');
    const stillHeld = source.poll();
    expect(stillHeld.held).toEqual(new Set(['left']));
    expect(stillHeld.released).toEqual(new Set());

    kb.down.delete('ArrowLeft');
    const up = source.poll();
    expect(up.held).toEqual(new Set());
    expect(up.released).toEqual(new Set(['left']));
  });

  it('未绑定的按键不影响输入', () => {
    const { kb, source } = makeSource(binding);
    kb.down.add('KeyQ');
    const input = source.poll();
    expect(input.held).toEqual(new Set());
    expect(input.pressed).toEqual(new Set());
  });
});

describe('EventBus', () => {
  it('订阅后 emit 会收到对应事件与负载', () => {
    const bus = new EventBus();
    const handler = vi.fn();
    bus.on('jump', handler);
    const payload = { player: 0, x: 1, y: 2, air: true };
    bus.emit('jump', payload);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(payload);
  });

  it('不同事件类型互不干扰', () => {
    const bus = new EventBus();
    const jumpHandler = vi.fn();
    const punchHandler = vi.fn();
    bus.on('jump', jumpHandler);
    bus.on('punch', punchHandler);
    bus.emit('punch', { player: 1, x: 0, y: 0 });
    expect(punchHandler).toHaveBeenCalledTimes(1);
    expect(jumpHandler).not.toHaveBeenCalled();
  });

  it('取消订阅后不再收到事件，重复取消也安全', () => {
    const bus = new EventBus();
    const handler = vi.fn();
    const off = bus.on('death', handler);
    bus.emit('death', { player: 0, x: 0, y: 0, cause: 'fall' });
    expect(handler).toHaveBeenCalledTimes(1);

    off();
    off();
    bus.emit('death', { player: 0, x: 0, y: 0, cause: 'fall' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('取消一个订阅不影响同类型的其他订阅', () => {
    const bus = new EventBus();
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = bus.on('roundStart', first);
    bus.on('roundStart', second);

    offFirst();
    bus.emit('roundStart', { round: 2 });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith({ round: 2 });
  });

  it('取消订阅后重新订阅仍能收到事件', () => {
    const bus = new EventBus();
    const handler = vi.fn();
    const off = bus.on('matchEnd', handler);
    off();
    bus.on('matchEnd', handler);
    bus.emit('matchEnd', { winner: 1, scores: [0, 5] });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
