import { initPhysics } from './physics/rapier';
import { Game } from './game';
import { startLoop } from './core/loop';
import { KeyboardState } from './core/input/KeyboardState';
import { KeyboardSource } from './core/input/KeyboardSource';
import { loadBindings } from './core/input/bindings';
import { CanvasRenderer } from './render/CanvasRenderer';
import { MAPS, WEAPONS } from './data/registry';
import { attachAudio, getVolume, setVolume } from './audio/Audio';
import { attachEffects } from './fx/Effects';
import { mountUI } from './ui/mountUI';
import { mountInputSettings, openInputSettings } from './ui/input';

async function boot() {
  await initPhysics();
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  canvas.focus();

  const kb = new KeyboardState();
  const bindings = loadBindings();
  const inputs = [new KeyboardSource(kb, bindings[0]), new KeyboardSource(kb, bindings[1])];

  const game = new Game({ maps: MAPS, weapons: WEAPONS, inputs, seed: Date.now() & 0xffff });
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
  });
  mountInputSettings(game, { keyboard: kb, clearInput, onClose: () => ui.refreshBindings() });

  startLoop({
    fixedUpdate: (dt) => game.fixedUpdate(dt),
    render: (alpha) => renderer.render(game, alpha),
  });
  (window as any).game = game; // debug handle
}

boot();
