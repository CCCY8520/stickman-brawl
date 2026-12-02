import type { EventBus } from '../core/events';
import type { CanvasRenderer } from '../render/CanvasRenderer';

/**
 * TODO(task T4): hit sparks, blood in player color, dust on land/jump, screen shake, hit-stop flash.
 * Subscribe to bus, draw via renderer.overlays. Visual only, must not affect simulation.
 */
export function attachEffects(_bus: EventBus, _renderer: CanvasRenderer): void {}
