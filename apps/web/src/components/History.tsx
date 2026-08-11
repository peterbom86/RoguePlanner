import { formatSlot, type HistoryEntryDto, type OpponentTallyDto } from '@rogueplanner/shared';
import { formatShortDate } from '../format.ts';

export function History({
  entries,
  opponents,
}: {
  entries: HistoryEntryDto[];
  opponents: OpponentTallyDto[];
}) {
  if (entries.length === 0 && opponents.length === 0) {
    return null;
  }

  return (
    <>
      {entries.length > 0 && (
        <section className="card">
          <h2>Tidligere uger</h2>
          <ul className="list">
            {entries.map((entry) => (
              <li key={`${entry.gameDayId}-${entry.bye ? 'bye' : entry.opponent?.id}`}>
                <span className="list-date">{formatShortDate(entry.playDate)}</span>
                <span className="list-main">
                  {entry.bye ? <em>sad over</em> : (entry.opponent?.name ?? 'ukendt')}
                </span>
                <span className="list-meta">
                  {entry.scheduledSlot === null ? '' : `kl. ${formatSlot(entry.scheduledSlot)}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {opponents.length > 0 && (
        <section className="card">
          <h2>Hvem du har mødt</h2>
          <p className="muted">
            Systemet foretrækker modstandere du sjældent har mødt, så listen bør jævne
            sig ud over tid.
          </p>
          <ul className="list">
            {opponents.map((tally) => (
              <li key={tally.opponent.id}>
                <span className="list-main">{tally.opponent.name}</span>
                <span className="list-meta">
                  {tally.timesPlayed} {tally.timesPlayed === 1 ? 'gang' : 'gange'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
