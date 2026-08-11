import { registerPushSubscription, removePushSubscription } from './api.ts';

/**
 * Web push, and the platform caveats that come with it.
 *
 * On Android and desktop this is straightforward. On iOS, Safari only delivers
 * push to a site the user has added to their home screen and opened from there —
 * so the app has to detect that situation and ask, rather than showing a
 * permission button that could never work.
 */

export function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  const isIosDevice =
    /iPad|iPhone|iPod/.test(ua) ||
    // iPadOS 13+ reports itself as a Mac, distinguishable by touch support.
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return isIosDevice;
}

/** Whether the app is running as an installed app rather than a browser tab. */
export function isStandalone(): boolean {
  const iosStandalone = (navigator as { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia('(display-mode: standalone)').matches;
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/**
 * On iOS the push APIs only exist once installed, so an un-installed iPhone
 * needs the install instructions rather than a permission prompt.
 */
export function needsHomeScreenInstall(): boolean {
  return isIosSafari() && !isStandalone();
}

export function permissionState(): NotificationPermission | 'unsupported' {
  if (!pushSupported()) return 'unsupported';
  return Notification.permission;
}

/**
 * VAPID keys travel as base64url; `pushManager.subscribe` wants raw bytes.
 *
 * Backed by an explicit ArrayBuffer so the result is a `Uint8Array<ArrayBuffer>`
 * — the plain constructor yields `ArrayBufferLike`, which the BufferSource
 * parameter will not accept.
 */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalised = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalised);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

async function readyRegistration(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.ready;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await readyRegistration();
  return registration.pushManager.getSubscription();
}

export type EnableResult =
  | { status: 'enabled' }
  | { status: 'denied' }
  | { status: 'needs-install' }
  | { status: 'unsupported' }
  | { status: 'error'; message: string };

/**
 * Asks for permission, subscribes, and registers the subscription with the
 * server. Idempotent: re-running with an existing subscription just re-registers
 * it, which also repairs the case where the server lost the row.
 */
export async function enablePush(vapidPublicKey: string): Promise<EnableResult> {
  if (needsHomeScreenInstall()) return { status: 'needs-install' };
  if (!pushSupported()) return { status: 'unsupported' };

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return { status: 'denied' };

    const registration = await readyRegistration();
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        // Web push requires this to be true; a silent push is not allowed.
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      }));

    await registerPushSubscription(subscription);
    return { status: 'enabled' };
  } catch (error) {
    return {
      status: 'error',
      message: error instanceof Error ? error.message : 'ukendt fejl',
    };
  }
}

export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;

  const { endpoint } = subscription;
  await subscription.unsubscribe();
  // Tell the server too, so it stops trying to reach a dead endpoint.
  await removePushSubscription(endpoint);
}
