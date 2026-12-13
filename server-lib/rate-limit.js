export const COOLDOWNS_MS = {
  private_coach: 4_000,
  analyze_transcript: 6_000,
  push_notify: 1_500,
  report_ai: 5_000,
  voice_to_calm: 6_000,
  default: 10_000,
};

export function cooldownFor(action) {
  return COOLDOWNS_MS[action] ?? COOLDOWNS_MS.default;
}

export function createRateLimiter(now = () => Date.now()) {
  const last = new Map();
  return {
    /** Returns { allowed: true } or { allowed: false, retryAfter } (seconds). */
    check(uid, action) {
      const key = `${uid}:${action}`;
      const cooldown = cooldownFor(action);
      const elapsed = now() - (last.get(key) || 0);
      if (elapsed < cooldown) {
        return { allowed: false, retryAfter: Math.max(1, Math.ceil((cooldown - elapsed) / 1000)) };
      }
      return { allowed: true };
    },
    mark(uid, action) {
      last.set(`${uid}:${action}`, now());
    },
    release(uid, action) {
      last.delete(`${uid}:${action}`);
    },
  };
}