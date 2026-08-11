import { signInWith, type Provider } from '../authClient.ts';

const providerLabels: Record<Provider, string> = {
  google: 'Fortsæt med Google',
  facebook: 'Fortsæt med Facebook',
};

export function LoginScreen({ providers }: { providers: Provider[] }) {
  return (
    <div className="login">
      <div className="mark" aria-hidden="true">
        <span className="mark-disc mark-disc-light" />
        <span className="mark-bar" />
        <span className="mark-disc mark-disc-accent" />
      </div>

      <h1>RoguePlanner</h1>
      <p className="lede">
        Svar mandag på om du er med onsdag. Tirsdag aften får du at vide hvem du skal
        spille imod.
      </p>

      {providers.length === 0 ? (
        <p className="notice notice-warning">
          Der er ingen login-metoder konfigureret endnu. Sæt Google- eller
          Facebook-nøgler op på serveren.
        </p>
      ) : (
        <div className="login-buttons">
          {providers.map((provider) => (
            <button
              key={provider}
              type="button"
              className={`button button-provider button-${provider}`}
              onClick={() => void signInWith(provider)}
            >
              {providerLabels[provider]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
