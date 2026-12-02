/** Fixed-timestep loop (Gaffer "Fix Your Timestep"). Physics always steps at DT. */
export const DT = 1 / 60;
const MAX_FRAME = 0.25;

export interface LoopHooks {
  fixedUpdate(dt: number): void;
  /** alpha in [0,1): fraction of the next step already accumulated (for interpolation) */
  render(alpha: number): void;
}

export function startLoop(hooks: LoopHooks): () => void {
  let acc = 0;
  let last = performance.now();
  let raf = 0;
  let running = true;

  const frame = (now: number) => {
    if (!running) return;
    let ft = (now - last) / 1000;
    last = now;
    if (ft > MAX_FRAME) ft = MAX_FRAME;
    acc += ft;
    while (acc >= DT) {
      hooks.fixedUpdate(DT);
      acc -= DT;
    }
    hooks.render(acc / DT);
    raf = requestAnimationFrame(frame);
  };

  const onVis = () => {
    last = performance.now();
    acc = 0;
  };
  document.addEventListener('visibilitychange', onVis);
  raf = requestAnimationFrame(frame);
  return () => {
    running = false;
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', onVis);
  };
}
