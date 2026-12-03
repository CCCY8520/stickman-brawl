import type { EventBus, GameEvents } from '../core/events';

/**
 * T1 程序化音效：不加载任何音频文件，全部用 WebAudio 合成（振荡器 + 白噪声 + 包络 + 滤波）。
 *
 * 对外接口：
 * - attachAudio(bus)：订阅 game.bus 并播放音效，返回取消订阅函数；
 * - setVolume(v) / getVolume()：主音量（0–1），写入 localStorage；
 * - toggleMute() / isMuted()：静音开关，写入 localStorage。
 *
 * 约定：音频只订阅事件、读取事件坐标，绝不修改模拟。
 */

type SoundKind =
  | 'jump'
  | 'punch'
  | 'hit'
  | 'block'
  | 'death'
  | 'roundStart'
  | 'roundEnd'
  | 'matchEnd'
  | 'fire'
  | 'explosion'
  | 'pickup'
  | 'throw';

interface AudioSettings {
  volume: number;
  muted: boolean;
}

interface Voice {
  kind: SoundKind;
  /** AudioContext.currentTime 下的结束时刻，用于回收与同类限流 */
  end: number;
}

interface FilterOptions {
  type: BiquadFilterType;
  freq: number;
  to?: number;
  q?: number;
}

interface ToneOptions {
  type: OscillatorType;
  from: number;
  to?: number;
  dur: number;
  gain: number;
  pan: number;
  delay?: number;
  filter?: FilterOptions;
}

interface NoiseOptions {
  dur: number;
  gain: number;
  pan: number;
  delay?: number;
  rate?: number;
  filter: FilterOptions;
}

const STORAGE_KEY = 'stickman-brawl:audio';
const DEFAULT_VOLUME = 0.7;
/** 全局同时发声上限，避免团战时爆音 / 卡顿 */
const MAX_VOICES = 24;
/** 同类音效默认同时发声上限 */
const MAX_PER_KIND = 4;
/** 事件 x 坐标约定范围（米），映射到左右声像 */
const WORLD_WIDTH = 32;
/** RoundSystem 默认倒计时 1.5 秒（Game 未覆盖），用于判断补播提示音是否还有效 */
const COUNTDOWN_SECONDS = 1.5;

let settings = loadSettings();
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let unlockBound = false;
/** 音频未解锁时最近一次 roundStart 的墙钟起点（performance.now），解锁后按剩余倒计时补播 */
let pendingRoundStartAt: number | null = null;
let currentDetach: (() => void) | null = null;
const voices: Voice[] = [];

/** 部分音效可限制更严（爆炸/死亡不宜叠太多） */
const KIND_LIMITS: Partial<Record<SoundKind, number>> = {
  hit: 4,
  block: 4,
  death: 2,
  explosion: 2,
};

// ---------------------------------------------------------------------------
// 设置持久化
// ---------------------------------------------------------------------------

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function loadSettings(): AudioSettings {
  const fallback: AudioSettings = { volume: DEFAULT_VOLUME, muted: false };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AudioSettings>;
    return {
      volume: typeof parsed.volume === 'number' ? clamp(parsed.volume, 0, 1) : fallback.volume,
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : fallback.muted,
    };
  } catch {
    // localStorage 不可用（隐私模式）时用默认值，不影响发声
    return fallback;
  }
}

function saveSettings(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 忽略写入失败
  }
}

export function getVolume(): number {
  return settings.volume;
}

export function setVolume(v: number): void {
  settings.volume = clamp(v, 0, 1);
  saveSettings();
  applyMasterGain();
}

export function isMuted(): boolean {
  return settings.muted;
}

/** 切换静音，返回切换后的状态 */
export function toggleMute(): boolean {
  settings.muted = !settings.muted;
  saveSettings();
  applyMasterGain();
  return settings.muted;
}

// ---------------------------------------------------------------------------
// AudioContext / 解锁
// ---------------------------------------------------------------------------

function applyMasterGain(immediate = false): void {
  if (!ctx || !master) return;
  // 平方映射更接近人耳对音量的感受
  const target = settings.muted ? 0 : settings.volume * settings.volume;
  if (immediate) master.gain.setValueAtTime(target, ctx.currentTime);
  else master.gain.setTargetAtTime(target, ctx.currentTime, 0.02);
}

function ensureContext(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;

  ctx = new Ctor();
  master = ctx.createGain();
  applyMasterGain(true);

  // 轻压缩，防止多音叠加时削波爆音
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 24;
  comp.ratio.value = 8;
  comp.attack.value = 0.003;
  comp.release.value = 0.2;
  master.connect(comp);
  comp.connect(ctx.destination);
  return ctx;
}

function flushPending(): void {
  if (pendingRoundStartAt === null || !ctx || !master || ctx.state !== 'running') return;
  const elapsed = (performance.now() - pendingRoundStartAt) / 1000;
  pendingRoundStartAt = null;
  // 真实倒计时已经结束：不再补播，避免战斗中突然响起完整 3-2-1
  if (elapsed >= COUNTDOWN_SECONDS) return;
  emitSound('roundStart', () => sfxRoundStart(elapsed));
}

/** 首次 keydown / pointerdown（含触摸）时解锁 AudioContext */
function unlock(): void {
  const ac = ensureContext();
  if (!ac) return;
  if (ac.state === 'running') {
    flushPending();
    return;
  }
  void ac
    .resume()
    .then(() => {
      if (ac.state === 'running') flushPending();
    })
    .catch(() => {
      // 某些浏览器拒绝恢复，等下一次手势再试
    });
}

function bindUnlock(): void {
  if (unlockBound) return;
  unlockBound = true;
  // capture 阶段监听，避免画布或 UI 阻止冒泡导致解不了锁
  window.addEventListener('keydown', unlock, { capture: true });
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('touchstart', unlock, { capture: true, passive: true });
}

// ---------------------------------------------------------------------------
// 声像与限流
// ---------------------------------------------------------------------------

/** 事件 x（0–32 米）映射到 [-1, 1]；无坐标事件居中 */
function panFor(x: number | undefined): number {
  if (x === undefined) return 0;
  return clamp((x / WORLD_WIDTH) * 2 - 1, -1, 1);
}

function pruneVoices(now: number): void {
  for (let i = voices.length - 1; i >= 0; i--) {
    if (voices[i].end <= now) voices.splice(i, 1);
  }
}

function canPlay(kind: SoundKind): boolean {
  if (!ctx || !master) return false;
  const now = ctx.currentTime;
  pruneVoices(now);
  if (voices.length >= MAX_VOICES) return false;
  const cap = KIND_LIMITS[kind] ?? MAX_PER_KIND;
  let same = 0;
  for (const v of voices) if (v.kind === kind) same++;
  return same < cap;
}

/** 限流 + 发声，`build` 返回该音效总时长（秒） */
function emitSound(kind: SoundKind, build: () => number): void {
  if (!ctx || !master) return;
  if (!canPlay(kind)) return;
  const dur = build();
  if (dur <= 0) return; // 没有可播的提示音（例如倒计时提示已全部错过）
  voices.push({ kind, end: ctx.currentTime + dur });
}

function output(pan: number): AudioNode {
  const p = ctx!.createStereoPanner();
  p.pan.value = clamp(pan, -1, 1);
  p.connect(master!);
  return p;
}

// ---------------------------------------------------------------------------
// 合成基元
// ---------------------------------------------------------------------------

function envelope(param: AudioParam, t0: number, dur: number, peak: number): void {
  const attack = Math.min(0.012, dur * 0.3);
  const p = Math.max(0.0002, peak);
  param.setValueAtTime(0.0001, t0);
  param.exponentialRampToValueAtTime(p, t0 + attack);
  param.exponentialRampToValueAtTime(0.0001, t0 + dur);
}

function tone(o: ToneOptions): void {
  if (!ctx) return;
  const t0 = ctx.currentTime + (o.delay ?? 0);
  const osc = ctx.createOscillator();
  osc.type = o.type;
  osc.frequency.setValueAtTime(o.from, t0);
  if (o.to !== undefined && o.to !== o.from) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t0 + o.dur);
  }

  let node: AudioNode = osc;
  if (o.filter) {
    const f = ctx.createBiquadFilter();
    f.type = o.filter.type;
    f.frequency.setValueAtTime(o.filter.freq, t0);
    if (o.filter.to !== undefined) {
      f.frequency.exponentialRampToValueAtTime(Math.max(10, o.filter.to), t0 + o.dur);
    }
    f.Q.value = o.filter.q ?? 1;
    node.connect(f);
    node = f;
  }

  const g = ctx.createGain();
  envelope(g.gain, t0, o.dur, o.gain);
  node.connect(g);
  g.connect(output(o.pan));
  osc.start(t0);
  osc.stop(t0 + o.dur + 0.03);
}

function ensureNoise(): AudioBuffer {
  if (noiseBuffer) return noiseBuffer;
  const ac = ctx!;
  const length = Math.floor(ac.sampleRate); // 1 秒白噪声，按需截取
  const buffer = ac.createBuffer(1, length, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffer = buffer;
  return buffer;
}

function noiseBurst(o: NoiseOptions): void {
  if (!ctx) return;
  const t0 = ctx.currentTime + (o.delay ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = ensureNoise();
  src.playbackRate.value = o.rate ?? 1;

  const f = ctx.createBiquadFilter();
  f.type = o.filter.type;
  f.frequency.setValueAtTime(o.filter.freq, t0);
  if (o.filter.to !== undefined) {
    f.frequency.exponentialRampToValueAtTime(Math.max(10, o.filter.to), t0 + o.dur);
  }
  f.Q.value = o.filter.q ?? 0.8;

  const g = ctx.createGain();
  envelope(g.gain, t0, o.dur, o.gain);
  src.connect(f);
  f.connect(g);
  g.connect(output(o.pan));

  // 每次从白噪声里取不同起点，避免同音效听起来像复读
  const offset = Math.random() * Math.max(0, 1 - o.dur);
  src.start(t0, offset);
  src.stop(t0 + o.dur + 0.02);
}

// ---------------------------------------------------------------------------
// 各事件音色（返回值：总时长，秒）
// ---------------------------------------------------------------------------

function sfxJump(pan: number, air: boolean): number {
  const base = air ? 330 : 240;
  tone({ type: 'square', from: base, to: base * 2.2, dur: 0.12, gain: 0.07, pan });
  tone({ type: 'triangle', from: base * 0.75, to: base * 1.6, dur: 0.1, gain: 0.09, pan, delay: 0.01 });
  return 0.16;
}

function sfxPunch(pan: number): number {
  // 挥空：带通噪声快速下扫，像拳风
  noiseBurst({ dur: 0.13, gain: 0.1, pan, filter: { type: 'bandpass', freq: 1200, to: 350, q: 1.2 } });
  tone({ type: 'triangle', from: 200, to: 110, dur: 0.08, gain: 0.05, pan });
  return 0.16;
}

function sfxHit(pan: number, heavy: number): number {
  // 拳拳到肉：低频冲击 + 短噪声；伤害越高越低沉、越响
  const dur = 0.14 + heavy * 0.1;
  tone({ type: 'sine', from: 170 - heavy * 60, to: 42, dur, gain: 0.22 + heavy * 0.12, pan });
  noiseBurst({
    dur: 0.08,
    gain: 0.12 + heavy * 0.16,
    pan,
    filter: { type: 'lowpass', freq: 1400 - heavy * 700, to: 220, q: 0.7 },
  });
  return dur + 0.03;
}

function sfxBlock(pan: number, heavy: number): number {
  // 格挡：清脆的高频噪声 + 金属短音
  noiseBurst({ dur: 0.05, gain: 0.13, pan, filter: { type: 'highpass', freq: 2600, q: 0.6 } });
  tone({ type: 'square', from: 1500 + heavy * 400, to: 900, dur: 0.07, gain: 0.05, pan });
  return 0.1;
}

function sfxDeath(pan: number, cause: 'damage' | 'fall' | 'hazard'): number {
  const base = cause === 'fall' ? 130 : 95;
  tone({ type: 'sine', from: base, to: 26, dur: 0.65, gain: 0.28, pan });
  noiseBurst({ dur: 0.3, gain: 0.09, pan, filter: { type: 'lowpass', freq: 420, to: 90, q: 0.6 } });
  return 0.72;
}

function sfxRoundStart(elapsed = 0): number {
  // 三声倒数 + 一声短「开始」，时间轴与 1.5 秒真实倒计时对齐；
  // elapsed > 0 表示解锁延迟了，只排还没错过的提示音。
  const notes = [523.25, 523.25, 523.25, 783.99];
  const times = [0, 0.5, 1.0, 1.3];
  let end = 0;
  notes.forEach((freq, i) => {
    const delay = times[i] - elapsed;
    if (delay < -0.05) return; // 已经该响过的提示音不再补
    const last = i === notes.length - 1;
    const dur = last ? 0.18 : 0.1;
    tone({
      type: 'triangle',
      from: freq,
      dur,
      gain: last ? 0.14 : 0.1,
      pan: 0,
      delay: Math.max(0, delay),
    });
    end = Math.max(end, Math.max(0, delay) + dur);
  });
  return end;
}

function sfxRoundEnd(): number {
  tone({ type: 'triangle', from: 660, to: 620, dur: 0.14, gain: 0.12, pan: 0 });
  tone({ type: 'triangle', from: 440, dur: 0.3, gain: 0.12, pan: 0, delay: 0.16 });
  return 0.5;
}

function sfxMatchEnd(): number {
  // 胜利小旋律：C-E-G-C 上行
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((freq, i) => {
    const last = i === notes.length - 1;
    tone({
      type: 'triangle',
      from: freq,
      dur: last ? 0.45 : 0.14,
      gain: 0.12,
      pan: 0,
      delay: i * 0.13,
    });
  });
  tone({ type: 'sine', from: 1568, dur: 0.3, gain: 0.04, pan: 0, delay: 0.42 });
  return 0.95;
}

function sfxFire(pan: number): number {
  noiseBurst({ dur: 0.12, gain: 0.22, pan, filter: { type: 'lowpass', freq: 2400, to: 300, q: 0.7 } });
  tone({ type: 'sine', from: 210, to: 50, dur: 0.11, gain: 0.18, pan });
  tone({ type: 'square', from: 900, to: 200, dur: 0.03, gain: 0.03, pan });
  return 0.2;
}

function sfxExplosion(pan: number, radius: number): number {
  const power = clamp(radius / 4, 0.5, 1.6);
  noiseBurst({
    dur: 0.5,
    gain: 0.26 * power,
    pan,
    filter: { type: 'lowpass', freq: 1500, to: 60, q: 0.8 },
  });
  tone({ type: 'sine', from: 90, to: 22, dur: 0.55, gain: 0.28 * power, pan });
  return 0.65;
}

function sfxPickup(): number {
  tone({ type: 'triangle', from: 880, dur: 0.07, gain: 0.09, pan: 0 });
  tone({ type: 'triangle', from: 1320, dur: 0.1, gain: 0.09, pan: 0, delay: 0.07 });
  return 0.2;
}

function sfxThrow(): number {
  noiseBurst({ dur: 0.16, gain: 0.09, pan: 0, filter: { type: 'bandpass', freq: 500, to: 1600, q: 1.4 } });
  tone({ type: 'triangle', from: 300, to: 520, dur: 0.14, gain: 0.04, pan: 0 });
  return 0.2;
}

// ---------------------------------------------------------------------------
// 挂载
// ---------------------------------------------------------------------------

/**
 * 订阅事件总线并启动音频。返回取消订阅函数（页面只有一个 Game 时通常不用）。
 * 注意：Game 构造时就会 emit 首局 roundStart；若本函数在那之后才调用，
 * 解锁音频时只会补播仍在 1.5 秒倒计时内的提示音，超过则跳过。
 */
export function attachAudio(bus: EventBus): () => void {
  if (currentDetach) return currentDetach;

  bindUnlock();

  const offs: Array<() => void> = [];
  let sawRoundStart = false;

  const sub = <K extends keyof GameEvents>(type: K, fn: (payload: GameEvents[K]) => void): void => {
    offs.push(bus.on(type, fn));
  };

  sub('jump', (e) => {
    const pan = panFor(e.x);
    emitSound('jump', () => sfxJump(pan, e.air));
  });

  sub('guardBreak', (e) => {
    const pan = panFor(e.x);
    emitSound('block', () => sfxBlock(pan, 1));
    emitSound('hit', () => sfxHit(pan, 0.8));
  });

  sub('punch', (e) => {
    const pan = panFor(e.x);
    emitSound('punch', () => sfxPunch(pan));
  });

  sub('hit', (e) => {
    const pan = panFor(e.x);
    const heavy = clamp(e.damage / 30, 0, 1);
    if (e.blocked) emitSound('block', () => sfxBlock(pan, heavy));
    else emitSound('hit', () => sfxHit(pan, heavy));
  });

  sub('death', (e) => {
    const pan = panFor(e.x);
    emitSound('death', () => sfxDeath(pan, e.cause));
  });

  sub('roundStart', () => {
    sawRoundStart = true;
    pendingRoundStartAt = null;
    if (ctx?.state === 'running') {
      emitSound('roundStart', () => sfxRoundStart(0));
    } else {
      // 音频未解锁：记下真实倒计时起点，解锁后只补播还来得及的提示音
      pendingRoundStartAt = performance.now();
    }
  });

  sub('roundEnd', () => {
    emitSound('roundEnd', () => sfxRoundEnd());
  });

  sub('matchEnd', () => {
    emitSound('matchEnd', () => sfxMatchEnd());
  });

  sub('fire', (e) => {
    const pan = panFor(e.x);
    emitSound('fire', () => sfxFire(pan));
  });

  sub('explosion', (e) => {
    const pan = panFor(e.x);
    emitSound('explosion', () => sfxExplosion(pan, e.radius));
  });

  // pickup / throw 没有坐标：声像固定居中，不猜位置
  sub('pickup', () => {
    emitSound('pickup', () => sfxPickup());
  });
  sub('itemPickup', () => {
    emitSound('pickup', () => sfxPickup());
  });

  sub('throw', () => {
    emitSound('throw', () => sfxThrow());
  });

  // 首局 roundStart 已在 attachAudio 之前 emit：同一 tick 内没再收到就按 attach 时刻补记倒计时起点。
  // 解锁时只补播仍有效的提示音，超过 1.5 秒倒计时则跳过，避免战斗中途突然播完整 3-2-1。
  const attachedAt = performance.now();
  window.setTimeout(() => {
    if (sawRoundStart) return;
    pendingRoundStartAt = attachedAt;
    if (ctx?.state === 'running') flushPending();
  }, 0);

  const detach = (): void => {
    offs.forEach((off) => off());
    offs.length = 0;
    pendingRoundStartAt = null;
    if (currentDetach === detach) currentDetach = null;
  };
  currentDetach = detach;
  return detach;
}
