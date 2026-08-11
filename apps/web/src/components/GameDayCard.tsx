import { formatSlot, type GameDayDto } from '@rogueplanner/shared';
import { useEffect, useState } from 'react';
import { describeMeetings, formatDeadline, formatPlayDate } from '../format.ts';

interface Props {
  gameDay: GameDayDto;
  onAnswer: (attending: boolean, arrivalSlot: number | null) => Promise<void>;
  error: string | null;
  /** The club's timezone, so deadlines read the same for everyone. */
  timezone: string;
}

export function GameDayCard({ gameDay, onAnswer, error, timezone }: Props) {
  if (gameDay.status === 'matched') {
    return <MatchedCard gameDay={gameDay} />;
  }
  if (gameDay.status === 'locked') {
    return <LockedCard gameDay={gameDay} />;
  }
  if (gameDay.status === 'cancelled') {
    return (
      <section className="card">
        <h2>{formatPlayDate(gameDay.playDate)}</h2>
        <p className="notice">Denne spilledag er aflyst.</p>
      </section>
    );
  }
  return <AnswerCard gameDay={gameDay} onAnswer={onAnswer} error={error} timezone={timezone} />;
}

/** The Monday question: are you in, and when do you arrive? */
function AnswerCard({ gameDay, onAnswer, error, timezone }: Props) {
  const answered = gameDay.ownSignup !== null;
  const attending = gameDay.ownSignup?.attending ?? null;

  // Local draft state so the slot grid responds instantly, before the round
  // trip. Re-synced whenever the server's view changes.
  const [draftAttending, setDraftAttending] = useState<boolean | null>(attending);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(
    gameDay.ownSignup?.arrivalSlot ?? null,
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDraftAttending(gameDay.ownSignup?.attending ?? null);
    setSelectedSlot(gameDay.ownSignup?.arrivalSlot ?? null);
  }, [gameDay.ownSignup?.attending, gameDay.ownSignup?.arrivalSlot]);

  const submit = async (isAttending: boolean, slot: number | null): Promise<void> => {
    setBusy(true);
    try {
      await onAnswer(isAttending, slot);
    } finally {
      setBusy(false);
    }
  };

  const handleDecline = (): void => {
    setDraftAttending(false);
    setSelectedSlot(null);
    void submit(false, null);
  };

  const handleSlot = (slot: number): void => {
    setSelectedSlot(slot);
    void submit(true, slot);
  };

  return (
    <section className="card">
      <p className="eyebrow">Spilledag</p>
      <h2>{formatPlayDate(gameDay.playDate)}</h2>

      <p className="muted">
        Svar inden {formatDeadline(gameDay.respondDeadline, timezone)}. {gameDay.respondedCount} har
        svaret, {gameDay.attendingCount} er med.
      </p>

      <div className="choice-row">
        <button
          type="button"
          className={`button button-choice ${draftAttending === true ? 'is-selected' : ''}`}
          onClick={() => setDraftAttending(true)}
          disabled={busy}
        >
          Ja, jeg er med
        </button>
        <button
          type="button"
          className={`button button-choice ${draftAttending === false ? 'is-selected' : ''}`}
          onClick={handleDecline}
          disabled={busy}
        >
          Nej tak
        </button>
      </div>

      {draftAttending === true && (
        <div className="slots">
          <p className="slots-label">Hvornår møder du op?</p>
          <div className="slot-grid">
            {gameDay.slots.map((slot) => (
              <button
                key={slot}
                type="button"
                className={`slot ${selectedSlot === slot ? 'is-selected' : ''}`}
                onClick={() => handleSlot(slot)}
                disabled={busy}
                aria-pressed={selectedSlot === slot}
              >
                {formatSlot(slot)}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && <p className="notice notice-warning">{error}</p>}

      {!error && answered && attending === true && selectedSlot !== null && (
        <p className="notice notice-success">
          Du er tilmeldt kl. {formatSlot(selectedSlot)}. Du kan ændre det indtil
          tirsdag.
        </p>
      )}
      {!error && answered && attending === false && (
        <p className="notice">Du er ikke med onsdag. Du kan stadig skifte mening.</p>
      )}
      {!error && answered && attending === true && selectedSlot === null && (
        <p className="notice notice-warning">Vælg et tidspunkt for at være tilmeldt.</p>
      )}
    </section>
  );
}

function LockedCard({ gameDay }: { gameDay: GameDayDto }) {
  return (
    <section className="card">
      <p className="eyebrow">Spilledag</p>
      <h2>{formatPlayDate(gameDay.playDate)}</h2>
      <p className="notice">
        Tilmeldingen er lukket. Kampene bliver fordelt om et øjeblik — du får en
        notifikation.
      </p>
      <p className="muted">{gameDay.attendingCount} er med.</p>
    </section>
  );
}

/** The Tuesday answer: who you are up against. */
function MatchedCard({ gameDay }: { gameDay: GameDayDto }) {
  if (gameDay.ownMatch) {
    const { opponent, scheduledSlot, previousMeetings } = gameDay.ownMatch;
    return (
      <section className="card card-match">
        <p className="eyebrow">{formatPlayDate(gameDay.playDate)}</p>
        <p className="muted">Du skal spille imod</p>

        <div className="opponent">
          {opponent.image ? (
            <img className="avatar avatar-large" src={opponent.image} alt="" />
          ) : (
            <span className="avatar avatar-large avatar-fallback" aria-hidden="true">
              {opponent.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <h2>{opponent.name}</h2>
        </div>

        <p className="match-time">kl. {formatSlot(scheduledSlot)}</p>
        <p className="muted">{describeMeetings(previousMeetings)}.</p>
      </section>
    );
  }

  if (gameDay.ownBye) {
    return (
      <section className="card">
        <p className="eyebrow">{formatPlayDate(gameDay.playDate)}</p>
        <h2>Du sidder over</h2>
        <p className="muted">
          Der var et ulige antal tilmeldte. Du bliver prioriteret næste gang der skal
          sidde en over.
        </p>
      </section>
    );
  }

  return (
    <section className="card">
      <p className="eyebrow">{formatPlayDate(gameDay.playDate)}</p>
      <h2>Kampene er fordelt</h2>
      <p className="muted">
        Du var ikke tilmeldt denne uge. Vi spørger igen på mandag.
      </p>
    </section>
  );
}
