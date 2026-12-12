const COLORS = ['#ff6e87', '#f05d74', '#7263a2', '#8d7cc4', '#2fc4a4', '#ffd666', '#ffb347'];
const SHAPES = ['\u2726', '\u2665', '\u2605', '\u25CF', '\u2728'];

function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Bursts coloured particles from a point. kind: 'sparkle' (send) or 'confetti' (mediator reply). */
export function burst(x, y, { count = 14, spread = 90, kind = 'sparkle' } = {}) {
  if (typeof document === 'undefined' || prefersReducedMotion()) return;
  const layer = document.createElement('div');
  layer.className = 'fx-layer';
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < count; i += 1) {
    const p = document.createElement('span');
    p.className = `fx-particle fx-${kind}`;
    p.textContent = SHAPES[Math.floor(Math.random() * SHAPES.length)];
    const angle = Math.random() * Math.PI * 2;
    const dist = spread * (0.4 + Math.random() * 0.9);
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    p.style.color = COLORS[Math.floor(Math.random() * COLORS.length)];
    p.style.fontSize = `${12 + Math.random() * 14}px`;
    p.style.setProperty('--fx-x', `${Math.cos(angle) * dist}px`);
    p.style.setProperty('--fx-y', `${Math.sin(angle) * dist + (kind === 'confetti' ? 60 : -10)}px`);
    p.style.setProperty('--fx-rot', `${(Math.random() - 0.5) * 540}deg`);
    p.style.animationDuration = `${0.8 + Math.random() * 0.7}s`;
    layer.append(p);
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 1800);
}

export function burstFromElement(element, options) {
  if (!element) return;
  const rect = element.getBoundingClientRect();
  burst(rect.left + rect.width / 2, rect.top + rect.height / 2, options);
}

export function confettiShower() {
  if (typeof window === 'undefined') return;
  const w = window.innerWidth;
  burst(w * 0.25, 90, { count: 18, spread: 140, kind: 'confetti' });
  burst(w * 0.75, 90, { count: 18, spread: 140, kind: 'confetti' });
}
