/**
 * 锁步同步核心：与传输层（WebRTC / 测试用假连接）和游戏都解耦，便于无头测试。
 *
 * 帧号约定：
 * - 第 0..INPUT_DELAY-1 帧所有人输入都视为空，大家都知道，不用传。
 * - 每个本地 tick 采样一次本地按键，记作第 localFrame 帧的输入（localFrame 比模拟帧超前 INPUT_DELAY）。
 * - 拿到第 simFrame 帧的帧包才推进一帧；落后较多时一次 tick 推进两帧追上。
 */
import type { Bundle, NetEvent, NetMsg } from './protocol';
import { HASH_EVERY, INPUT_DELAY, SEND_WINDOW } from './protocol';

/** 一条到对端的连接 */
export interface Link {
  /** fast = true 走不重传不保序的通道（输入 / 帧包），否则走可靠有序通道 */
  send(msg: NetMsg, fast?: boolean): void;
  onMessage: ((msg: NetMsg) => void) | null;
  onClose: (() => void) | null;
  readonly open: boolean;
  close(): void;
}

export interface LockstepHooks {
  /** 本地玩家此刻按住的键（掩码） */
  sampleLocal(): number;
  /** 用帧包推进一帧模拟（先执行事件，再写入输入、推进） */
  step(bundle: Bundle, frame: number): void;
  /** 当前模拟状态摘要 */
  hash(): number;
  /** 发现不同步（只在房主触发） */
  onDesync?(frame: number): void;
}

/** 落后多少帧开始加速追赶 */
const CATCH_UP = INPUT_DELAY + 2;

abstract class LockstepBase {
  /** 下一个要推进的模拟帧 */
  simFrame = 0;
  /** 下一个要采样的本地输入帧 */
  localFrame = INPUT_DELAY;
  /** 最近一次因为缺帧包而停住的连续 tick 数（UI 显示「等待…」用） */
  stalledTicks = 0;
  protected bundles = new Map<number, Bundle>();

  constructor(
    readonly slot: number,
    protected hooks: LockstepHooks,
  ) {}

  /** 已拿到（可以推进）的最后一帧 + 1 */
  protected abstract get readyFrame(): number;

  protected sample(): number | null {
    // 卡住时不再往前采样，避免输入越积越多造成延迟
    if (this.localFrame - this.simFrame >= INPUT_DELAY + 2) return null;
    return this.hooks.sampleLocal();
  }

  protected advance(): number {
    const backlog = this.readyFrame - this.simFrame;
    const steps = backlog > CATCH_UP ? 2 : 1;
    let done = 0;
    for (; done < steps && this.simFrame < this.readyFrame; done++) {
      const f = this.simFrame;
      const b = this.bundles.get(f)!;
      this.hooks.step(b, f);
      this.simFrame++;
      this.afterStep(f);
    }
    this.stalledTicks = done === 0 ? this.stalledTicks + 1 : 0;
    // 丢掉很早以前的帧包
    this.bundles.delete(this.simFrame - SEND_WINDOW * 4);
    return done;
  }

  protected afterStep(_frame: number): void {}
}

interface GuestSlot {
  slot: number;
  link: Link;
  /** 对方需要的下一个帧包 */
  ack: number;
  /** 我需要对方的下一个输入帧 */
  need: number;
  inputs: Map<number, number>;
  connected: boolean;
}

/** 房主：收集输入、打包、广播，并检查各机器是否同步 */
export class LockstepHost extends LockstepBase {
  private local = new Map<number, number>();
  private guests: GuestSlot[] = [];
  private nextBundle = 0;
  private pending: NetEvent | null = null;
  private myHashes = new Map<number, number>();
  private theirHashes = new Map<number, number[]>();
  /** 已报告过不同步的帧，避免重复补救 */
  private desyncAt = -1;

  constructor(
    readonly players: number,
    links: { slot: number; link: Link }[],
    hooks: LockstepHooks,
  ) {
    super(0, hooks);
    for (let f = 0; f < INPUT_DELAY; f++) this.local.set(f, 0);
    for (const { slot, link } of links) {
      const g: GuestSlot = { slot, link, ack: 0, need: INPUT_DELAY, inputs: new Map(), connected: true };
      for (let f = 0; f < INPUT_DELAY; f++) g.inputs.set(f, 0);
      this.guests.push(g);
    }
  }

  protected get readyFrame(): number {
    return this.nextBundle;
  }

  /** 下一个帧包带上事件（再来一局 / 补救） */
  schedule(e: NetEvent): void {
    this.pending = e;
  }

  /** 某位客人断线：之后缺的输入一律按空输入打包，其他人继续玩 */
  dropGuest(slot: number): void {
    const g = this.guests.find((x) => x.slot === slot);
    if (g) g.connected = false;
  }

  /** 正在等谁（槽位列表） */
  waitingFor(): number[] {
    return this.guests.filter((g) => g.connected && !g.inputs.has(this.nextBundle)).map((g) => g.slot);
  }

  tick(): number {
    const m = this.sample();
    if (m !== null) this.local.set(this.localFrame++, m);
    this.build();
    for (const g of this.guests) {
      if (!g.connected || !g.link.open) continue;
      const from = Math.max(g.ack, this.nextBundle - SEND_WINDOW);
      const b: Bundle[] = [];
      for (let f = from; f < this.nextBundle && b.length < SEND_WINDOW; f++) b.push(this.bundles.get(f)!);
      g.link.send({ t: 'b', ack: g.need, from, b }, true);
    }
    return this.advance();
  }

  private build(): void {
    for (;;) {
      const f = this.nextBundle;
      if (!this.local.has(f)) return;
      const m = new Array<number>(this.players).fill(0);
      m[0] = this.local.get(f)!;
      for (const g of this.guests) {
        const v = g.inputs.get(f);
        if (v === undefined && g.connected) return;
        m[g.slot] = v ?? 0;
      }
      const bundle: Bundle = { m };
      if (this.pending) {
        bundle.e = this.pending;
        this.pending = null;
      }
      this.bundles.set(f, bundle);
      this.local.delete(f - SEND_WINDOW * 4);
      for (const g of this.guests) g.inputs.delete(f - SEND_WINDOW * 4);
      this.nextBundle++;
    }
  }

  /** 收到某位客人的消息（会话层转交 i / h） */
  receive(slot: number, msg: NetMsg): void {
    const g = this.guests.find((x) => x.slot === slot);
    if (!g) return;
    if (msg.t === 'i') {
      g.ack = Math.max(g.ack, msg.ack);
      msg.m.forEach((v, k) => {
        const f = msg.from + k;
        if (f >= g.need && !g.inputs.has(f)) g.inputs.set(f, v);
      });
      while (g.inputs.has(g.need)) g.need++;
    } else if (msg.t === 'h') {
      const list = this.theirHashes.get(msg.f) ?? [];
      list.push(msg.h);
      this.theirHashes.set(msg.f, list);
      this.compare(msg.f);
    }
  }

  protected afterStep(frame: number): void {
    if (frame % HASH_EVERY !== HASH_EVERY - 1) return;
    this.myHashes.set(frame, this.hooks.hash());
    this.myHashes.delete(frame - HASH_EVERY * 20);
    this.theirHashes.delete(frame - HASH_EVERY * 20);
    this.compare(frame);
  }

  private compare(frame: number): void {
    const mine = this.myHashes.get(frame);
    const theirs = this.theirHashes.get(frame);
    if (mine === undefined || !theirs) return;
    if (theirs.some((h) => h !== mine) && frame > this.desyncAt) {
      this.desyncAt = this.simFrame + INPUT_DELAY * 4;
      this.hooks.onDesync?.(frame);
    }
  }
}

/** 客人：上传本地输入，按房主的帧包推进 */
export class LockstepGuest extends LockstepBase {
  private mine = new Map<number, number>();
  /** 房主已经收到的我的输入（之前的不用再发） */
  private hostNeed = INPUT_DELAY;
  /** 连续收到的下一个帧包 */
  private recvNext = 0;

  constructor(
    slot: number,
    private link: Link,
    hooks: LockstepHooks,
  ) {
    super(slot, hooks);
  }

  protected get readyFrame(): number {
    return this.recvNext;
  }

  tick(): number {
    const m = this.sample();
    if (m !== null) this.mine.set(this.localFrame++, m);
    if (this.link.open) {
      const from = this.hostNeed;
      const list: number[] = [];
      for (let f = from; f < this.localFrame && list.length < SEND_WINDOW; f++) list.push(this.mine.get(f) ?? 0);
      this.link.send({ t: 'i', ack: this.recvNext, from, m: list }, true);
    }
    return this.advance();
  }

  /** 收到房主的消息（会话层转交 b） */
  receive(msg: NetMsg): void {
    if (msg.t !== 'b') return;
    if (msg.ack > this.hostNeed) {
      for (let f = this.hostNeed; f < msg.ack; f++) this.mine.delete(f);
      this.hostNeed = msg.ack;
    }
    msg.b.forEach((b, k) => {
      const f = msg.from + k;
      if (f >= this.simFrame && !this.bundles.has(f)) this.bundles.set(f, b);
    });
    while (this.bundles.has(this.recvNext)) this.recvNext++;
  }

  protected afterStep(frame: number): void {
    if (frame % HASH_EVERY === HASH_EVERY - 1 && this.link.open) {
      this.link.send({ t: 'h', f: frame, h: this.hooks.hash() });
    }
  }
}
