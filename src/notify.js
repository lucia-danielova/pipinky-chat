const FRESH_WINDOW_MS = 20_000;

/** True when a message is new, comes from someone else and is not just loaded history. */
export function shouldNotify(message, currentUserId, now = Date.now()) {
  if (!message || message.sender_id === currentUserId) return false;
  const created = Date.parse(message.created_at);
  if (Number.isNaN(created)) return false;
  return now - created <= FRESH_WINDOW_MS;
}

let audioContext = null;

/** Short two-tone "ping" generated with Web Audio (no audio file needed). */
export function playPing() {
  try {
    const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctx) return;
    audioContext = audioContext || new Ctx();
    if (audioContext.state === 'suspended') void audioContext.resume();
    const start = audioContext.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = audioContext.createOscillator();
      const gain = audioContext.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = start + i * 0.12;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.connect(gain).connect(audioContext.destination);
      osc.start(t);
      osc.stop(t + 0.22);
    });
  } catch {
    /* Autoplay can be blocked until the first user interaction. */
  }
}

/** Shows a system notification when the tab is hidden and permission is granted. */
export function showSystemNotification(message) {
  try {
    if (typeof document === 'undefined' || !document.hidden) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const title = message.sender_name || 'Mediačný priestor';
    const options = {
      body: String(message.message || '').slice(0, 120),
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      tag: 'mediacny-priestor-message',
    };
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.ready) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, options))
        .catch(() => new Notification(title, options));
      return;
    }
    new Notification(title, options);
  } catch {
    /* Notifications are best-effort. */
  }
}

export function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}
