import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { auth } from './firebase-backend.js';
import { playPing } from './notify.js';

const apiBase = (import.meta.env?.VITE_MEDIATOR_API_URL || '').replace(/\/+$/, '');

let activeCaseId = '';
let cachedNativeToken = '';
let cachedWebToken = '';
let nativeListenersBound = false;

async function postPushApi(path, payload) {
  try {
    const idToken = await auth.currentUser?.getIdToken?.();
    if (!idToken) return;
    const endpoint = apiBase ? `${apiBase}${path}` : path;
    await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    /* Push notifications are best-effort and must never interrupt chat UX. */
  }
}

async function registerTokenForActiveCase(token, platform) {
  if (!activeCaseId || !token) return;
  await postPushApi('/api/push/register', {
    caseId: activeCaseId,
    token,
    platform,
  });
}

async function setupNativePush(caseId) {
  try {
    if (!nativeListenersBound) {
      nativeListenersBound = true;
      await PushNotifications.addListener('registration', (tokenObj) => {
        if (!tokenObj?.value) return;
        cachedNativeToken = tokenObj.value;
        void registerTokenForActiveCase(cachedNativeToken, 'android');
      });
      await PushNotifications.addListener('pushNotificationReceived', () => {
        playPing();
      });
    }

    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt') {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== 'granted') return;

    await PushNotifications.createChannel?.({
      id: 'messages',
      name: 'Správy v chate',
      description: 'Upozornenia na nové správy a odpovede mediátora',
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
    }).catch(() => {});

    if (cachedNativeToken) {
      await postPushApi('/api/push/register', {
        caseId,
        token: cachedNativeToken,
        platform: 'android',
      });
    } else {
      await PushNotifications.register();
    }
  } catch {
    /* Ignore native push setup failures on unsupported emulators or missing google-services.json. */
  }
}

async function setupWebPush(caseId) {
  try {
    const vapidKey = (import.meta.env?.VITE_FIREBASE_VAPID_KEY || '').trim();
    if (!vapidKey) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (typeof navigator === 'undefined' || !navigator.serviceWorker?.ready) return;

    if (cachedWebToken) {
      await postPushApi('/api/push/register', {
        caseId,
        token: cachedWebToken,
        platform: 'web',
      });
      return;
    }

    const [{ getMessaging, getToken }, swRegistration] = await Promise.all([
      import('firebase/messaging'),
      navigator.serviceWorker.ready,
    ]);
    const messaging = getMessaging(auth.app);
    const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: swRegistration });
    if (token) {
      cachedWebToken = token;
      await registerTokenForActiveCase(token, 'web');
    }
  } catch {
    /* Web push is optional when VAPID or FCM is unavailable. */
  }
}

export async function initPushForCase(caseId) {
  if (!caseId) return;
  activeCaseId = String(caseId);
  if (Capacitor?.isNativePlatform?.()) {
    await setupNativePush(activeCaseId);
  } else {
    await setupWebPush(activeCaseId);
  }
}

export async function notifyCasePush(caseId, senderName, messageText) {
  if (!caseId || !senderName || !messageText) return;
  await postPushApi('/api/push/notify', {
    caseId: String(caseId),
    senderName: String(senderName).trim().slice(0, 60),
    messageText: String(messageText).trim().slice(0, 300),
  });
}

export async function getPushPermissionStatus() {
  try {
    if (Capacitor?.isNativePlatform?.()) {
      const perm = await PushNotifications.checkPermissions();
      if (perm?.receive === 'granted') return 'granted';
      if (perm?.receive === 'denied') return 'denied';
      return 'prompt';
    }
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission === 'default' ? 'prompt' : Notification.permission;
  } catch {
    return 'unsupported';
  }
}

export async function requestPushPermission() {
  try {
    if (Capacitor?.isNativePlatform?.()) {
      const perm = await PushNotifications.requestPermissions();
      if (perm?.receive === 'granted') {
        await PushNotifications.createChannel?.({
          id: 'messages',
          name: 'Správy v chate',
          description: 'Upozornenia na nové správy a odpovede mediátora',
          importance: 5,
          visibility: 1,
          sound: 'default',
          vibration: true,
        }).catch(() => {});
        await PushNotifications.register().catch(() => {});
        return 'granted';
      }
      return perm?.receive === 'denied' ? 'denied' : 'prompt';
    }
    if (typeof Notification === 'undefined') return 'unsupported';
    const result = await Notification.requestPermission();
    return result === 'default' ? 'prompt' : result;
  } catch {
    return 'unsupported';
  }
}
