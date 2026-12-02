import { initPhysics } from './physics/rapier';
import { Game } from './game';
import { startLoop } from './core/loop';
import { KeyboardState } from './core/input/KeyboardState';
import { KeyboardSource } from './core/input/KeyboardSource';
import { loadBindings } from './core/input/bindings';
import { CanvasRenderer } from './render/CanvasRenderer';
import { MAPS, WEAPONS } from './data/registry';
import { attachAudio } from './audio/Audio';
import { attachEffects } from './fx/Effects';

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

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Enter' && game.rounds.phase === 'matchOver') game.restartMatch();
  });

  startLoop({
    fixedUpdate: (dt) => game.fixedUpdate(dt),
    render: (alpha) => renderer.render(game, alpha),
  });
  (window as any).game = game; // debug handle
}

boot();
