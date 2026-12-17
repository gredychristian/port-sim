// Game over screen (Career, GDD 2.3.3): bankrupt, or the operating license
// revoked for a low reputation. The sim stays paused and refuses commands;
// the only way on is a new game.
import { formatGameDate, gameTimeToDate } from '../../shared/time';
import { formatMoney } from '../../shared/units';
import { useGameStore } from '../store';

export function GameOverScreen() {
  const gameOver = useGameStore((s) => s.gameOver);
  const newGameOpen = useGameStore((s) => s.newGameOpen);
  const rules = useGameStore((s) => s.reputationRules);
  const startDate = useGameStore((s) => s.startDate);
  const gameTime = useGameStore((s) => s.gameTime);
  const money = useGameStore((s) => s.money);
  const reputation = useGameStore((s) => s.reputation);
  if (!gameOver || newGameOpen || !rules) return null;

  const reason =
    gameOver === 'bankrupt'
      ? 'Terminal bangkrut: uang habis sampai di bawah Rp 0.'
      : `Izin operasi dicabut: reputasi di bawah ${rules.warnBelow} selama ${rules.loseAfterMonths} bulan game berturut-turut.`;

  return (
    <div className="screen-backdrop">
      <div className="screen-card" role="dialog" aria-label="Permainan berakhir">
        <h1>Permainan berakhir</h1>
        <p className="screen-reason">{reason}</p>
        <dl className="screen-stats">
          <dt>Tanggal</dt>
          <dd>{startDate ? formatGameDate(gameTimeToDate(gameTime, startDate)) : '…'}</dd>
          <dt>Uang</dt>
          <dd>{formatMoney(money)}</dd>
          <dt>Reputasi</dt>
          <dd>{Math.round(reputation)}</dd>
        </dl>
        <button
          type="button"
          className="screen-primary"
          onClick={() => useGameStore.setState({ newGameOpen: true })}
        >
          Game baru
        </button>
      </div>
    </div>
  );
}
