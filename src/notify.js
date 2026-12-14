const FRESH_WINDOW_MS = 20_000;

/** True when a message is new, comes from someone else and is not just loaded history. */
export function shouldNotify(message, currentUserId, now = Date.now()) {
  if (!message || message.sender_id === currentUserId) return false;
  const created = Date.parse(message.created_at);
  if (Number.isNaN(created)) return false;
  return now - created <= FRESH_WINDOW_MS;
}

let audioContext = null;

export const SOUND_DEBOUNCE_MS = 8_000;

export function createSoundDebouncer(minIntervalMs = SOUND_DEBOUNCE_MS, now = () => Date.now()) {
  let lastPlayedAt = 0;
  return {
    canPlay({ isTyping = false, bypassDebounce = false } = {}) {
      if (bypassDebounce) return true;
      if (isTyping) return false;
      const current = now();
      if (lastPlayedAt > 0 && current - lastPlayedAt < minIntervalMs) {
        return false;
      }
      return true;
    },
    markPlayed() {
      lastPlayedAt = now();
    },
    reset() {
      lastPlayedAt = 0;
    },
  };
}

function scheduleTone(ctx, { freq, delay = 0, duration = 0.18, peak = 0.12, type = 'sine' }) {
  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.016);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

/**
 * Generates three soft organic acoustic tones strictly below 800 Hz
 * so conflict notifications never trigger sharp high-frequency stress.
 */
export function playWarmTone(kind = 'message') {
  try {
    const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctx) return;
    audioContext = audioContext || new Ctx();
    if (audioContext.state === 'suspended') void audioContext.resume();

    if (kind === 'agreement') {
      // Deep warm harmonic triad (C4 - E4 - G4)
      scheduleTone(audioContext, { freq: 261.63, delay: 0, duration: 0.42, peak: 0.11, type: 'sine' });
      scheduleTone(audioContext, { freq: 329.63, delay: 0.09, duration: 0.45, peak: 0.1, type: 'sine' });
      scheduleTone(audioContext, { freq: 392.0, delay: 0.18, duration: 0.52, peak: 0.12, type: 'sine' });
      return;
    }

    if (kind === 'mediator') {
      // Gentle two-note calm interval (G4 -> C5)
      scheduleTone(audioContext, { freq: 392.0, delay: 0, duration: 0.22, peak: 0.1, type: 'sine' });
      scheduleTone(audioContext, { freq: 523.25, delay: 0.11, duration: 0.26, peak: 0.11, type: 'triangle' });
      return;
    }

    // Soft marimba-like wooden tap (A4 + warm A3 undertone)
    scheduleTone(audioContext, { freq: 440.0, delay: 0, duration: 0.16, peak: 0.1, type: 'sine' });
    scheduleTone(audioContext, { freq: 220.0, delay: 0, duration: 0.18, peak: 0.05, type: 'sine' });
  } catch {
    /* Autoplay can be blocked until the first user interaction. */
  }
}

/** Short soft notification tone generated with Web Audio (backward-compatible alias). */
export function playPing() {
  playWarmTone('message');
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
