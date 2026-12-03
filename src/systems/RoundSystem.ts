/**
 * Round flow: countdown -> fight -> (≤1 side alive) -> end delay -> next round. First to `winScore` wins.
 * 「方」(side) 是计分单位：个人赛每人一方，组队赛每队一方。
 */
export type RoundPhase = 'countdown' | 'fight' | 'roundOver' | 'matchOver';

export class RoundSystem {
  phase: RoundPhase = 'countdown';
  timer = 0;
  round = 1;
  scores: number[];
  lastWinner: number | null = null;

  constructor(
    /** 计分方数量（个人赛 = 人数，组队赛 = 队伍数） */
    public playerCount: number,
    public winScore = 5,
    public countdown = 1.5,
    public endDelay = 2.2,
  ) {
    this.scores = new Array(playerCount).fill(0);
    this.timer = countdown;
  }

  /** returns an action the Game should perform */
  update(dt: number, aliveCount: number, lastAlive: number | null /* 最后存活的一方 */): 'none' | 'start' | 'end' | 'reset' | 'match' {
    this.timer -= dt;
    switch (this.phase) {
      case 'countdown':
        if (this.timer <= 0) {
          this.phase = 'fight';
          return 'start';
        }
        return 'none';
      case 'fight':
        if (aliveCount <= 1) {
          this.lastWinner = aliveCount === 1 ? lastAlive : null;
          if (this.lastWinner !== null) this.scores[this.lastWinner]++;
          this.phase = 'roundOver';
          this.timer = this.endDelay;
          return 'end';
        }
        return 'none';
      case 'roundOver':
        if (this.timer <= 0) {
          if (this.lastWinner !== null && this.scores[this.lastWinner] >= this.winScore) {
            this.phase = 'matchOver';
            return 'match';
          }
          this.round++;
          this.phase = 'countdown';
          this.timer = this.countdown;
          return 'reset';
        }
        return 'none';
      case 'matchOver':
        return 'none';
    }
  }

  restartMatch(): void {
    this.scores.fill(0);
    this.round = 1;
    this.phase = 'countdown';
    this.timer = this.countdown;
    this.lastWinner = null;
  }
}
