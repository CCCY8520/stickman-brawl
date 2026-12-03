import { initPhysics } from './physics/rapier';
import { Game } from './game';
import { startLoop } from './core/loop';
import { KeyboardState } from './core/input/KeyboardState';
import { KeyboardSource } from './core/input/KeyboardSource';
import { loadBindings } from './core/input/bindings';
import { CanvasRenderer } from './render/CanvasRenderer';
import { ITEMS, MAPS, WEAPONS } from './data/registry';
import { attachAudio, getVolume, setVolume, toggleMute } from './audio/Audio';
import { attachEffects } from './fx/Effects';
import { mountUI } from './ui/mountUI';
import { mountInputSettings, openInputSettings, GamepadSource } from './ui/input';
import { BotSource } from './ai/BotSource';
import type { InputSource } from './core/input/types';
import { gamepadHeldActions, readGamepad } from './core/input/GamepadSource';
import { NetSession, type NetDeps } from './net/NetSession';
import { maskOf } from './net/protocol';
import { NetLobby } from './ui/net/NetLobby';
import { startNetTicker } from './net/ticker';

async function boot() {
  await initPhysics();
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  canvas.focus();

  const kb = new KeyboardState();
  const bindings = loadBindings();
  const keyboards = [new KeyboardSource(kb, bindings[0]), new KeyboardSource(kb, bindings[1])];
  let inputs: InputSource[] = [...keyboards];

  const game = new Game({ maps: MAPS, weapons: WEAPONS, items: ITEMS, inputs, seed: Date.now() & 0xffff });
  const renderer = new CanvasRenderer(canvas);
  attachAudio(game.bus);
  attachEffects(game.bus, renderer);

  const clearInput = () => {
    kb.down.clear();
    for (const source of inputs) source.poll();
  };
  // ---------------------------------------------------------------- 局域网联机
  let net: NetSession | null = null;
  const netActive = () => net?.state === 'game';
  const sampleLocal = (): number => {
    // 本机玩家：两套键位和第一个手柄都能操作
    const held = new Set([...keyboards[0].poll().held, ...keyboards[1].poll().held]);
    const pad = readGamepad(0);
    if (pad) for (const a of gamepadHeldActions(pad)) held.add(a);
    return maskOf(held);
  };
  const netDeps: NetDeps = {
    game,
    sampleLocal,
    onMatchStart: () => {
      lobby.hide();
      ui.enterGame();
    },
    onEnded: (reason) => {
      net = null;
      lobby.ended(reason);
      if (ui.screen !== 'title') ui.toTitle();
    },
    onChange: () => lobby.refresh(),
    toast: (text) => lobby.toast(text),
  };
  const lobby = new NetLobby(document.body, {
    host: () => (net = NetSession.host(netDeps)),
    join: async (invite) => {
      const r = await NetSession.join(netDeps, invite);
      net = r.session;
      return r;
    },
    onBack: () => canvas.focus(),
  });
  // 联机模拟由独立计时器驱动：切到后台标签页也不会停，否则别人都得等你
  startNetTicker(() => net?.tick());

  const ui = mountUI(document.body, game, {
    openLan: () => lobby.open(),
    net: {
      active: netActive,
      isHost: () => net?.role === 'host',
      rematch: () => net?.rematch(),
      leave: () => net?.leave(),
    },
    hud: true,
    clearInput,
    volume: getVolume(),
    setVolume,
    openInputSettings: () => openInputSettings(game, { tab: 'bind' }),
    // P1/P2 固定键盘，加入的手柄依次成为 P3/P4
    setPlayers: (pads) => {
      inputs = [...keyboards, ...pads.slice(0, 2).map((i) => new GamepadSource(i))];
      game.setInputs(inputs);
    },
    // 人机：P1 用键盘（P1 键位），其余是电脑
    startPve: (mode, level) => {
      const seed = Date.now() & 0xffff;
      if (mode === '1v1') {
        inputs = [keyboards[0]];
        inputs.push(new BotSource(game, 1, level, seed));
        game.configure({ inputs, playerNames: ['P1', '电脑'], sideNames: ['P1', '电脑'] });
      } else {
        inputs = [keyboards[0]];
        for (let i = 1; i < 4; i++) inputs.push(new BotSource(game, i, level, seed));
        game.configure({
          inputs,
          teams: [0, 0, 1, 1],
          spawnOrder: [0, 2, 1, 3],
          colors: ['#ff5a5a', '#ffa25a', '#4fa8ff', '#6fd0ff'],
          playerNames: ['P1', '队友', '电脑 A', '电脑 B'],
          sideNames: ['红队', '蓝队'],
        });
      }
    },
  });
  // 切出窗口自动暂停（键盘状态已由 KeyboardState 清空）
  window.addEventListener('blur', () => {
    if (ui.screen === 'game' && !netActive()) ui.pause();
  });
  // F1 随时打开按键测试页；M 静音
  window.addEventListener('keydown', (e) => {
    if (e.code === 'F1') {
      e.preventDefault();
      if (ui.screen === 'game') ui.pause();
      openInputSettings(game, { tab: 'test' });
    } else if (e.code === 'KeyM' && !e.repeat && ui.screen !== 'game') {
      toggleMute();
    }
  });
  mountInputSettings(game, { keyboard: kb, clearInput, onClose: () => ui.refreshBindings() });

  startLoop({
    fixedUpdate: (dt) => {
      if (!net || net.state === 'closed') game.fixedUpdate(dt);
    },
    render: (alpha) => renderer.render(game, netActive() ? net!.alpha(performance.now()) : alpha),
  });
  (window as any).game = game; // debug handle
}

boot();
