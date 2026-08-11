import type {
  GameDayDto,
  HistoryEntryDto,
  MeDto,
  OpponentTallyDto,
} from '@rogueplanner/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  getConfig,
  getCurrentGameDay,
  getHistory,
  getMe,
  getOpponents,
  submitSignup,
  type AppConfig,
} from './api.ts';
import { authClient, signOut } from './authClient.ts';
import { GameDayCard } from './components/GameDayCard.tsx';
import { History } from './components/History.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { PushSetup } from './components/PushSetup.tsx';
import { currentSubscription, permissionState } from './push.ts';

export function App() {
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  useEffect(() => {
    getConfig()
      .then(setConfig)
      .catch((error: unknown) =>
        setConfigError(error instanceof Error ? error.message : 'ukendt fejl'),
      );
  }, []);

  if (configError) {
    return (
      <main className="shell">
        <p className="notice notice-warning">
          Kunne ikke få kontakt til serveren: {configError}
        </p>
      </main>
    );
  }

  if (sessionPending || !config) {
    return (
      <main className="shell">
        <p className="muted">Indlæser …</p>
      </main>
    );
  }

  if (!session?.user) {
    return (
      <main className="shell">
        <LoginScreen providers={config.providers} />
      </main>
    );
  }

  return <SignedIn config={config} />;
}

function SignedIn({ config }: { config: AppConfig }) {
  const [me, setMe] = useState<MeDto | null>(null);
  const [gameDay, setGameDay] = useState<GameDayDto | null>(null);
  const [history, setHistory] = useState<HistoryEntryDto[]>([]);
  const [opponents, setOpponents] = useState<OpponentTallyDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [pushReady, setPushReady] = useState<boolean | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoadError(null);
    try {
      const [meDto, gameDayDto, historyList, opponentList] = await Promise.all([
        getMe(),
        getCurrentGameDay(),
        getHistory(),
        getOpponents(),
      ]);
      setMe(meDto);
      setGameDay(gameDayDto);
      setHistory(historyList);
      setOpponents(opponentList);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'ukendt fejl');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Whether this device is actually set up to receive notifications. The server
   * knowing about *a* subscription is not enough — it might be someone else's
   * phone — so this checks the local one too.
   */
  useEffect(() => {
    void (async () => {
      if (permissionState() !== 'granted') {
        setPushReady(false);
        return;
      }
      const subscription = await currentSubscription();
      setPushReady(subscription !== null);
    })();
  }, [me?.pushEnabled]);

  // The service worker can change the answer from a notification, so refresh
  // when the user comes back to the app.
  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  const handleAnswer = useCallback(
    async (attending: boolean, arrivalSlot: number | null): Promise<void> => {
      if (!gameDay) return;
      setAnswerError(null);
      try {
        const updated = await submitSignup(gameDay.id, { attending, arrivalSlot });
        if (updated) setGameDay(updated);
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          setAnswerError('Tilmeldingen er lukket — kampene er ved at blive fordelt.');
          await load();
          return;
        }
        setAnswerError(error instanceof Error ? error.message : 'ukendt fejl');
      }
    },
    [gameDay, load],
  );

  return (
    <main className="shell">
      <header className="topbar">
        <span className="brand">RoguePlanner</span>
        {me && (
          <span className="user">
            {me.image ? (
              <img className="avatar" src={me.image} alt="" />
            ) : (
              <span className="avatar avatar-fallback" aria-hidden="true">
                {me.name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <button type="button" className="button-link" onClick={() => void signOut()}>
              Log ud
            </button>
          </span>
        )}
      </header>

      {loadError && <p className="notice notice-warning">{loadError}</p>}

      {pushReady === false && (
        <PushSetup
          vapidPublicKey={config.vapidPublicKey}
          onEnabled={() => {
            setPushReady(true);
            void load();
          }}
        />
      )}

      {loading ? (
        <p className="muted">Indlæser …</p>
      ) : gameDay ? (
        <GameDayCard
          gameDay={gameDay}
          onAnswer={handleAnswer}
          error={answerError}
          timezone={config.timezone}
        />
      ) : (
        <section className="card">
          <h2>Ingen spilledag endnu</h2>
          <p className="muted">
            Den første invitation bliver sendt mandag morgen. Så snart den er sendt,
            kan du svare her.
          </p>
        </section>
      )}

      <History entries={history} opponents={opponents} />

      <footer className="footer">
        <p className="muted">
          Kampene fordeles tirsdag aften, så du møder nogen der kommer på omtrent samme
          tid som dig — og helst en du ikke lige har spillet imod.
        </p>
      </footer>
    </main>
  );
}
