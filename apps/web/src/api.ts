import type {
  GameDayDto,
  HistoryEntryDto,
  MeDto,
  OpponentTallyDto,
  SignupInput,
} from '@rogueplanner/shared';
import type { Provider } from './authClient.ts';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface AppConfig {
  providers: Provider[];
  vapidPublicKey: string | null;
  pushConfigured: boolean;
  slots: number[];
  timezone: string;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    // The session lives in a first-party cookie; without this it is not sent.
    credentials: 'include',
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as { message?: string; error?: string };
      message = body.message ?? body.error ?? message;
    } catch {
      // Response had no JSON body; the status line is the best we have.
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as T;
}

export function getConfig(): Promise<AppConfig> {
  return request<AppConfig>('/config');
}

export function getMe(): Promise<MeDto> {
  return request<MeDto>('/me');
}

export async function getCurrentGameDay(): Promise<GameDayDto | null> {
  const { gameDay } = await request<{ gameDay: GameDayDto | null }>('/game-day/current');
  return gameDay;
}

export async function submitSignup(
  gameDayId: string,
  input: SignupInput,
): Promise<GameDayDto | null> {
  const { gameDay } = await request<{ gameDay: GameDayDto | null }>(
    `/game-day/${gameDayId}/signup`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return gameDay;
}

export async function getHistory(limit = 20): Promise<HistoryEntryDto[]> {
  const { history } = await request<{ history: HistoryEntryDto[] }>(`/history?limit=${limit}`);
  return history;
}

export async function getOpponents(): Promise<OpponentTallyDto[]> {
  const { opponents } = await request<{ opponents: OpponentTallyDto[] }>('/opponents');
  return opponents;
}

export function registerPushSubscription(subscription: PushSubscription): Promise<{ ok: true }> {
  return request<{ ok: true }>('/push/subscribe', {
    method: 'POST',
    body: JSON.stringify(subscription.toJSON()),
  });
}

export function removePushSubscription(endpoint: string): Promise<{ ok: true }> {
  return request<{ ok: true }>('/push/unsubscribe', {
    method: 'POST',
    body: JSON.stringify({ endpoint }),
  });
}
