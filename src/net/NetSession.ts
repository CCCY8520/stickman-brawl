/**
 * 联机会话：大厅（谁连上了、几分获胜）+ 对局（锁步驱动 Game）。
 * 不碰 DOM，UI 通过回调和只读状态展示。
 */
import type { Game } from '../game';
import { LockstepGuest, LockstepHost } from './Lockstep';
import type { Bundle, NetEvent, NetMsg } from './protocol';
import { NetInputSource, PROTOCOL } from './protocol';
import { PeerLink, acceptInvite, createInvite, describeCandidates } from './Peer';
import { DT } from '../core/loop';

export const MAX_NET_PLAYERS = 4;
/** 卡住超过这么多 tick 才提示「等待…」，避免一闪而过 */
const STALL_HINT_TICKS = 20;

export interface NetDeps {
  game: Game;
  /** 本机玩家此刻按住的键（掩码） */
  sampleLocal(): number;
  /** 对局开始 / 再来一局已在所有机器上生效：切到对局画面 */
  onMatchStart(): void;
  /** 会话结束（自己离开、房主断开、连接失败），reason 为空表示自己离开 */
  onEnded(reason: string): void;
  /** 大厅或连接状态变化，刷新界面 */
  onChange(): void;
  /** 一条短提示（掉线、重新同步） */
  toast(text: string): void;
}

export type NetRole = 'host' | 'guest';
export type NetState = 'lobby' | 'game' | 'closed';

/** 当前构建的标识：不同版本不能连在一起（模拟逻辑可能不同） */
export function buildId(): string {
  return `${PROTOCOL}-${typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'}`;
}

interface Pending {
  link: PeerLink;
  code: string;
  finish(answer: string): Promise<void>;
}

export class NetSession {
  state: NetState = 'lobby';
  winScore = 5;
  /** 本机槽位（房主 0） */
  slot = 0;
  /** 对局人数 */
  players = 1;
  /** 已连上的客人（大厅中，按加入顺序） */
  guests: PeerLink[] = [];
  /** 房主正在发出的邀请 */
  pending: Pending | null = null;
  /** 客人：是否已和房主握手 */
  connected = false;
  private host: LockstepHost | null = null;
  private guest: LockstepGuest | null = null;
  private hostLink: PeerLink | null = null;
  private slotOf = new Map<PeerLink, number>();
  private sources: NetInputSource[] = [];
  /** 本机连接码里的地址候选统计 */
  localInfo: { lan: number; mdns: number; stun: number } | null = null;
  /** 上一次推进模拟的时间（渲染插值用） */
  lastStepAt = 0;

  private constructor(
    readonly role: NetRole,
    private deps: NetDeps,
  ) {}

  // ---------------------------------------------------------------- 房主

  static host(deps: NetDeps): NetSession {
    return new NetSession('host', deps);
  }

  /** 生成一张邀请码（同一时间只有一张） */
  async invite(): Promise<string> {
    if (this.role !== 'host' || this.state !== 'lobby') throw new Error('只有房主在大厅里能邀请');
    if (this.guests.length >= MAX_NET_PLAYERS - 1) throw new Error('人满了（最多 4 人）');
    this.pending?.link.close();
    const inv = await createInvite();
    const pending: Pending = inv;
    this.pending = pending;
    this.localInfo = describeCandidates(inv.local);
    const link = inv.link;
    link.onState = () => this.deps.onChange();
    link.onMessage = (msg) => this.hostOnMessage(link, msg);
    link.onClose = () => this.hostOnClose(link);
    this.deps.onChange();
    return inv.code;
  }

  /** 填入客人的回复码，连接建立后客人会发 hello */
  async acceptReply(answer: string): Promise<void> {
    if (!this.pending) throw new Error('请先生成邀请码');
    await this.pending.finish(answer);
  }

  cancelInvite(): void {
    const p = this.pending;
    this.pending = null;
    p?.link.close();
    this.deps.onChange();
  }

  private hostOnMessage(link: PeerLink, msg: NetMsg): void {
    if (msg.t === 'hello') {
      if (this.state !== 'lobby') return link.send({ t: 'reject', reason: '对局已经开始了' });
      if (msg.proto !== PROTOCOL || msg.ver !== buildId()) {
        link.send({ t: 'reject', reason: '双方游戏版本不同，请都刷新页面后再试' });
        setTimeout(() => link.close(), 300);
        return;
      }
      if (this.guests.length >= MAX_NET_PLAYERS - 1) return link.send({ t: 'reject', reason: '房间已满' });
      if (this.pending?.link === link) this.pending = null;
      this.guests.push(link);
      link.send({ t: 'welcome', slot: this.guests.length });
      this.broadcastLobby();
      this.deps.onChange();
      return;
    }
    if (msg.t === 'bye') return link.close();
    const slot = this.slotOf.get(link);
    if (slot !== undefined) this.host?.receive(slot, msg);
  }

  private hostOnClose(link: PeerLink): void {
    if (this.pending?.link === link) this.pending = null;
    if (this.state === 'lobby') {
      this.guests = this.guests.filter((g) => g !== link);
      this.broadcastLobby();
    } else if (this.state === 'game') {
      const slot = this.slotOf.get(link);
      if (slot !== undefined) {
        this.host?.dropGuest(slot);
        this.deps.toast(`P${slot + 1} 掉线了，之后按不操作处理`);
      }
    }
    this.deps.onChange();
  }

  setWinScore(score: number): void {
    this.winScore = score;
    this.broadcastLobby();
    this.deps.onChange();
  }

  private broadcastLobby(): void {
    for (const g of this.guests) g.send({ t: 'lobby', players: this.guests.length + 1, winScore: this.winScore });
  }

  /** 房主开局 */
  start(): void {
    if (this.role !== 'host' || this.state !== 'lobby') return;
    const live = this.guests.filter((g) => g.open);
    if (live.length === 0) throw new Error('至少要有一位客人');
    this.pending?.link.close();
    this.pending = null;
    this.players = live.length + 1;
    const seed = (Math.random() * 0x7fffffff) | 0; // 只决定种子，之后的随机都来自 game.rng
    live.forEach((link, i) => {
      this.slotOf.set(link, i + 1);
      link.send({ t: 'start', seed, players: this.players, winScore: this.winScore, slot: i + 1 });
    });
    this.host = new LockstepHost(
      this.players,
      live.map((link, i) => ({ slot: i + 1, link })),
      {
        sampleLocal: () => this.deps.sampleLocal(),
        step: (b, f) => this.step(b, f),
        hash: () => this.deps.game.stateHash(),
        onDesync: () => this.resync(),
      },
    );
    this.beginGame(seed);
  }

  /** 房主：再来一局（所有机器在同一帧重开） */
  rematch(): void {
    if (this.role !== 'host' || this.state !== 'game') return;
    this.host?.schedule({ k: 'restart', seed: (Math.random() * 0x7fffffff) | 0 });
  }

  private resync(): void {
    const g = this.deps.game;
    this.host?.schedule({
      k: 'resync',
      seed: (Math.random() * 0x7fffffff) | 0,
      mapIndex: g.mapCursor,
      round: g.rounds.round,
      scores: [...g.rounds.scores],
    });
  }

  // ---------------------------------------------------------------- 客人

  /** 用邀请码加入，返回要发回给房主的回复码 */
  static async join(deps: NetDeps, inviteCode: string): Promise<{ session: NetSession; reply: string }> {
    const s = new NetSession('guest', deps);
    const { link, code, local } = await acceptInvite(inviteCode);
    s.hostLink = link;
    s.localInfo = describeCandidates(local);
    link.onState = () => deps.onChange();
    link.onOpen = () => link.send({ t: 'hello', ver: buildId(), proto: PROTOCOL });
    link.onMessage = (msg) => s.guestOnMessage(msg);
    link.onClose = () => {
      if (s.state === 'closed') return;
      s.end(s.state === 'game' ? '房主断开了连接' : '和房主的连接断开了');
    };
    return { session: s, reply: code };
  }

  private guestOnMessage(msg: NetMsg): void {
    switch (msg.t) {
      case 'welcome':
        this.connected = true;
        this.deps.onChange();
        break;
      case 'reject':
        this.end(msg.reason);
        break;
      case 'lobby':
        this.players = msg.players;
        this.winScore = msg.winScore;
        this.deps.onChange();
        break;
      case 'start':
        if (this.state !== 'lobby') return;
        this.slot = msg.slot;
        this.players = msg.players;
        this.winScore = msg.winScore;
        this.guest = new LockstepGuest(msg.slot, this.hostLink!, {
          sampleLocal: () => this.deps.sampleLocal(),
          step: (b, f) => this.step(b, f),
          hash: () => this.deps.game.stateHash(),
        });
        this.beginGame(msg.seed);
        break;
      case 'bye':
        this.hostLink?.close();
        break;
      default:
        this.guest?.receive(msg);
    }
  }

  /** 正在建立的那条连接的进度（房主：当前邀请；客人：到房主） */
  linkProgress(): 'idle' | 'checking' | 'connected' | 'failed' {
    const link = this.role === 'host' ? this.pending?.link : this.hostLink;
    return link ? link.progress : 'idle';
  }

  // ---------------------------------------------------------------- 对局

  private beginGame(seed: number): void {
    const game = this.deps.game;
    this.sources = Array.from({ length: this.players }, () => new NetInputSource());
    game.configure({
      inputs: this.sources,
      playerNames: this.sources.map((_, i) => (i === this.slot ? `P${i + 1}（你）` : `P${i + 1}`)),
    });
    game.rounds.winScore = this.winScore;
    game.netRestart(seed);
    game.paused = false;
    this.state = 'game';
    this.lastStepAt = performance.now();
    this.deps.onMatchStart();
    this.deps.onChange();
  }

  private step(b: Bundle, _frame: number): void {
    const game = this.deps.game;
    if (b.e) this.applyEvent(b.e);
    this.sources.forEach((s, i) => (s.mask = b.m[i] ?? 0));
    // 联机时暂停菜单只是盖在上面，模拟照常推进，否则各机器会不同步
    const paused = game.paused;
    game.paused = false;
    game.fixedUpdate(DT);
    game.paused = paused;
    this.lastStepAt = performance.now();
  }

  private applyEvent(e: NetEvent): void {
    const game = this.deps.game;
    if (e.k === 'restart') {
      game.netRestart(e.seed);
      this.deps.onMatchStart();
    } else {
      game.netResync(e);
      this.deps.toast('画面不同步，已从本回合重新同步');
    }
  }

  /** 由驱动按 60 Hz 调用 */
  tick(): void {
    if (this.state !== 'game') return;
    if (this.host) this.host.tick();
    else this.guest?.tick();
  }

  /** 卡住时在等谁（没卡住返回 null） */
  waiting(): string | null {
    if (this.state !== 'game') return null;
    if (this.host) {
      if (this.host.stalledTicks < STALL_HINT_TICKS) return null;
      const who = this.host.waitingFor();
      return who.length ? `等待 ${who.map((s) => `P${s + 1}`).join('、')}…` : null;
    }
    if (this.guest && this.guest.stalledTicks >= STALL_HINT_TICKS) return '等待房主…';
    return null;
  }

  /** 渲染插值系数 */
  alpha(now: number): number {
    return Math.min(1, Math.max(0, (now - this.lastStepAt) / (DT * 1000)));
  }

  /** 自己离开（或结束会话） */
  leave(): void {
    this.end('');
  }

  private end(reason: string): void {
    if (this.state === 'closed') return;
    this.state = 'closed';
    this.pending?.link.close();
    for (const g of this.guests) g.close();
    this.hostLink?.close();
    this.deps.onEnded(reason);
    this.deps.onChange();
  }
}
