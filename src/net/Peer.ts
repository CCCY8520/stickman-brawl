/**
 * WebRTC 点对点连接 + 「连接码」信令（不需要任何服务器）。
 *
 * 流程：房主 createInvite() 得到邀请码 → 发给客人 → 客人 acceptInvite(邀请码) 得到回复码 → 发回房主 → 房主 finish(回复码)。
 * 两边各开两条数据通道：ctl（可靠、有序）和 fast（不重传、不保序，用于每帧输入）。
 */
import type { Link } from './Lockstep';
import type { NetMsg } from './protocol';

const CODE_PREFIX = 'SB1';
/** 收集本机地址最多等多久（局域网一般几十毫秒就够） */
const GATHER_TIMEOUT = 2500;

export class PeerLink implements Link {
  onMessage: ((msg: NetMsg) => void) | null = null;
  onClose: (() => void) | null = null;
  /** 两条通道都打开后触发 */
  onOpen: (() => void) | null = null;
  /** 连接状态变化（界面显示用） */
  onState: (() => void) | null = null;
  /** 开始尝试连接的时间（拿到对方的码之后） */
  startedAt = 0;
  private ctl: RTCDataChannel;
  private fast: RTCDataChannel;
  private closed = false;

  constructor(readonly pc: RTCPeerConnection) {
    // negotiated 通道：两边用相同 id 直接创建，不需要额外协商
    this.ctl = pc.createDataChannel('ctl', { negotiated: true, id: 0, ordered: true });
    this.fast = pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    for (const ch of [this.ctl, this.fast]) {
      ch.onmessage = (e) => {
        try {
          this.onMessage?.(JSON.parse(e.data as string) as NetMsg);
        } catch {
          /* 忽略坏消息 */
        }
      };
      ch.onopen = () => {
        if (this.open) this.onOpen?.();
      };
      ch.onclose = () => this.handleClose();
    }
    pc.oniceconnectionstatechange = () => this.onState?.();
    pc.onconnectionstatechange = () => {
      this.onState?.();
      if (pc.connectionState === 'closed') this.handleClose();
    };
  }

  /** 连接进度：idle（还没拿到对方的码）/ checking / connected / failed */
  get progress(): 'idle' | 'checking' | 'connected' | 'failed' {
    if (this.open) return 'connected';
    const st = this.pc.connectionState;
    if (st === 'failed' || this.pc.iceConnectionState === 'failed') return 'failed';
    if (!this.startedAt) return 'idle';
    // 超过 15 秒还没连上基本就是连不通了
    if (performance.now() - this.startedAt > 15000) return 'failed';
    return 'checking';
  }

  get open(): boolean {
    return !this.closed && this.ctl.readyState === 'open' && this.fast.readyState === 'open';
  }

  send(msg: NetMsg, fast = false): void {
    const ch = fast ? this.fast : this.ctl;
    if (ch.readyState !== 'open') return;
    // 积压太多（对方卡住）时丢掉快速通道消息，反正下一帧会重发
    if (fast && ch.bufferedAmount > 64 * 1024) return;
    try {
      ch.send(JSON.stringify(msg));
    } catch {
      /* 通道正在关闭 */
    }
  }

  close(): void {
    if (this.closed) return;
    try {
      if (this.ctl.readyState === 'open') this.ctl.send(JSON.stringify({ t: 'bye' } satisfies NetMsg));
    } catch {
      /* ignore */
    }
    this.handleClose();
  }

  private handleClose(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.pc.close();
    } catch {
      /* ignore */
    }
    this.onClose?.();
  }
}

/**
 * STUN 只用来多拿一个「公网映射地址」候选：同一路由器下的两台电脑有时靠它（NAT 回环）也能连上。
 * 选了国内能访问的几个，连不上也不影响局域网地址。
 */
const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.miwifi.com:3478', 'stun:stun.chat.bilibili.com:3478'] },
  { urls: 'stun:stun.l.google.com:19302' },
];

function newPeer(): RTCPeerConnection {
  return new RTCPeerConnection({ iceServers: ICE_SERVERS });
}

/**
 * Chrome / Edge 默认把本机局域网 IP 藏成 xxx.local 匿名名，两台真实电脑之间常常解析不了。
 * 页面持有麦克风权限时浏览器会直接给出真实局域网 IP。连接建立前一直保持（不录音、不发送），
 * 开局或离开大厅时 releaseLocalAddresses() 关掉。
 */
let held: MediaStream | null = null;

export async function revealLocalAddresses(): Promise<boolean> {
  if (held) return true;
  try {
    held = await navigator.mediaDevices.getUserMedia({ audio: true });
    return true;
  } catch {
    return false;
  }
}

export function releaseLocalAddresses(): void {
  for (const t of held?.getTracks() ?? []) t.stop();
  held = null;
}

/** 连接码里的地址候选统计（帮助判断为什么连不上） */
export function describeCandidates(sdp: string): { lan: number; mdns: number; stun: number } {
  const r = { lan: 0, mdns: 0, stun: 0 };
  for (const line of sdp.split(/\r?\n/)) {
    const m = /^a=candidate:\S+ \d+ udp \d+ (\S+) \d+ typ (\w+)/i.exec(line);
    if (!m) continue;
    if (m[2] === 'srflx') r.stun++;
    else if (m[2] === 'host') {
      if (m[1].endsWith('.local')) r.mdns++;
      else r.lan++;
    }
  }
  return r;
}

function waitGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = setTimeout(done, GATHER_TIMEOUT);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

/** 房主：生成一张邀请。finish(回复码) 后连接建立。 */
export async function createInvite(): Promise<{ link: PeerLink; code: string; local: string; finish(answer: string): Promise<void> }> {
  const pc = newPeer();
  const link = new PeerLink(pc);
  await pc.setLocalDescription(await pc.createOffer());
  await waitGathering(pc);
  const local = pc.localDescription!.sdp;
  const code = await encodeCode('o', local);
  return {
    link,
    code,
    local,
    finish: async (answer: string) => {
      const { kind, sdp } = await decodeCode(answer);
      if (kind !== 'a') throw new Error('这不是回复码（看起来是邀请码）');
      if (pc.signalingState !== 'have-local-offer') throw new Error('这张邀请已经用过了，请重新邀请');
      await pc.setRemoteDescription({ type: 'answer', sdp });
      link.startedAt = performance.now();
      link.onState?.();
    },
  };
}

/** 客人：用邀请码生成回复码，房主填入后自动连上。 */
export async function acceptInvite(invite: string): Promise<{ link: PeerLink; code: string; local: string }> {
  const { kind, sdp } = await decodeCode(invite);
  if (kind !== 'o') throw new Error('这不是邀请码（看起来是回复码）');
  const pc = newPeer();
  const link = new PeerLink(pc);
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await waitGathering(pc);
  const local = pc.localDescription!.sdp;
  const code = await encodeCode('a', local);
  return { link, code, local };
}

// ---------------------------------------------------------------- 连接码编解码

/** SDP 压缩后转 base64url，前缀 SB1o.（邀请）/ SB1a.（回复） */
export async function encodeCode(kind: 'o' | 'a', sdp: string): Promise<string> {
  const bytes = await pipe(new TextEncoder().encode(sdp), new CompressionStream('deflate-raw'));
  return `${CODE_PREFIX}${kind}.${toB64(bytes)}`;
}

export async function decodeCode(code: string): Promise<{ kind: 'o' | 'a'; sdp: string }> {
  const clean = code.replace(/\s+/g, '');
  const m = /^SB1([oa])\.([A-Za-z0-9_-]+)$/.exec(clean);
  if (!m) throw new Error('连接码格式不对，请完整复制');
  try {
    const bytes = await pipe(fromB64(m[2]), new DecompressionStream('deflate-raw'));
    return { kind: m[1] as 'o' | 'a', sdp: new TextDecoder().decode(bytes) };
  } catch {
    throw new Error('连接码不完整或已损坏，请重新复制');
  }
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
