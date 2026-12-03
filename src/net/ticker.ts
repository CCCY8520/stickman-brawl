/**
 * 联机用的 60 Hz 计时器：放在 Web Worker 里，后台标签页也不会被浏览器降频到 1 Hz。
 * 每次唤醒按真实经过的时间补足固定步数（最多一次补 4 步）。
 */
import { DT } from '../core/loop';

export function startNetTicker(tick: () => void): () => void {
  let last = performance.now();
  let acc = 0;
  const onWake = () => {
    const now = performance.now();
    acc = Math.min(acc + (now - last) / 1000, DT * 4);
    last = now;
    while (acc >= DT) {
      acc -= DT;
      tick();
    }
  };
  let worker: Worker | null = null;
  let timer = 0;
  try {
    const src = 'setInterval(() => postMessage(0), 4);';
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    worker.onmessage = onWake;
  } catch {
    timer = window.setInterval(onWake, 4);
  }
  return () => {
    worker?.terminate();
    clearInterval(timer);
  };
}
