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
  const ui = mountUI(document.body, game, {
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
    if (ui.screen === 'game') ui.pause();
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
    fixedUpdate: (dt) => game.fixedUpdate(dt),
    render: (alpha) => renderer.render(game, alpha),
  });
  (window as any).game = game; // debug handle
}

boot();
