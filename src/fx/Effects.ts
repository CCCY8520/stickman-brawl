import type { EventBus, GameEvents } from '../core/events';
import type { CanvasRenderer } from '../render/CanvasRenderer';
import type { Camera } from '../render/Camera';
import type { Game } from '../game';
import type { Fighter } from '../entities/stickman/Fighter';
import { PLAYER_COLORS } from '../entities/stickman/Fighter';

/**
 * T4 打击感特效：纯视觉，只订阅 game.bus 和读取 Game，不改模拟状态。
 * 粒子全部走对象池（同屏上限 600），通过 renderer.overlays 在场景之后绘制。
 */
