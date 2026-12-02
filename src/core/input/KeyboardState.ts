/**
 * Global raw keyboard state, keyed by KeyboardEvent.code.
 * One instance for the whole page; each KeyboardSource reads from it.
 */
export class KeyboardState {
  readonly down = new Set<string>();
  /** codes the game uses: preventDefault only for these (arrows, numpad, space...) */
  private captured = new Set<string>();

  constructor(target: Window = window) {
    target.addEventListener('keydown', (e) => {
      if (e.isComposing || e.key === 'Process') {
        // Chinese/Japanese IME is eating keys. TODO(ui): show "switch to English input" hint.
        return;
      }
      if (this.captured.has(e.code)) e.preventDefault();
      if (!e.repeat) this.down.add(e.code);
    });
    target.addEventListener('keyup', (e) => {
      if (this.captured.has(e.code)) e.preventDefault();
      this.down.delete(e.code);
    });
    const clear = () => this.down.clear();
    target.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', clear);
  }

  capture(codes: Iterable<string>): void {
    for (const c of codes) this.captured.add(c);
    this.captured.add('Space');
  }
}
