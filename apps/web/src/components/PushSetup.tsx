import { useState } from 'react';
import { enablePush, needsHomeScreenInstall, permissionState } from '../push.ts';

/**
 * The notification onboarding, which on iOS has an extra step most users will
 * not discover on their own.
 */
export function PushSetup({
  vapidPublicKey,
  onEnabled,
}: {
  vapidPublicKey: string | null;
  onEnabled: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(permissionState() === 'denied');

  // iOS Safari has no push APIs at all until the site is on the home screen, so
  // asking for permission here would fail. Explain the install step instead.
  if (needsHomeScreenInstall()) {
    return (
      <section className="card card-instruction">
        <h2>Læg appen på hjemmeskærmen</h2>
        <p>
          På iPhone og iPad kan notifikationer kun leveres til en app der ligger på
          hjemmeskærmen. Det tager ti sekunder:
        </p>
        <ol>
          <li>
            Tryk på <strong>Del</strong>-ikonet i Safari
          </li>
          <li>
            Vælg <strong>Føj til hjemmeskærm</strong>
          </li>
          <li>Åbn RoguePlanner fra hjemmeskærmen og slå notifikationer til</li>
        </ol>
      </section>
    );
  }

  if (permissionState() === 'unsupported') {
    return (
      <section className="card card-instruction">
        <h2>Notifikationer understøttes ikke</h2>
        <p>
          Denne browser kan ikke modtage push-notifikationer. Du kan stadig svare
          herinde — men du bliver ikke mindet om det mandag.
        </p>
      </section>
    );
  }

  if (denied) {
    return (
      <section className="card card-instruction">
        <h2>Notifikationer er blokeret</h2>
        <p>
          Du har afvist notifikationer for denne app. Slå dem til igen i browserens
          indstillinger for dette websted, og genindlæs siden.
        </p>
      </section>
    );
  }

  const handleEnable = async (): Promise<void> => {
    if (!vapidPublicKey) {
      setError('Serveren har ikke sat push-nøgler op endnu.');
      return;
    }

    setBusy(true);
    setError(null);

    const result = await enablePush(vapidPublicKey);
    setBusy(false);

    switch (result.status) {
      case 'enabled':
        onEnabled();
        return;
      case 'denied':
        setDenied(true);
        return;
      case 'needs-install':
        setError('Læg appen på hjemmeskærmen først.');
        return;
      case 'unsupported':
        setError('Denne browser understøtter ikke notifikationer.');
        return;
      case 'error':
        setError(result.message);
        return;
    }
  };

  return (
    <section className="card card-instruction">
      <h2>Slå notifikationer til</h2>
      <p>
        Hele idéen er at du får et spørgsmål mandag og et svar tirsdag. Uden
        notifikationer skal du selv huske at åbne appen.
      </p>
      <button
        type="button"
        className="button button-primary"
        onClick={() => void handleEnable()}
        disabled={busy}
      >
        {busy ? 'Slår til …' : 'Slå notifikationer til'}
      </button>
      {error && <p className="notice notice-warning">{error}</p>}
    </section>
  );
}
