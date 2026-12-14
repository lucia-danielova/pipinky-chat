export function wrapCanvasLines(text, maxCharsPerLine = 42) {
  const paragraphs = String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const result = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxCharsPerLine) {
        current += ` ${word}`;
      } else {
        result.push(current);
        current = word;
      }
    }
    if (current) result.push(current);
  }
  return result;
}

export async function renderAgreementCardPng({
  title = 'Dohoda',
  caseCode = '',
  proposalText = '',
  acceptedBy = [],
  sealHash = '',
  dateLabel = '',
} = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Vykreslenie PNG karty nie je v tomto prehliadači dostupné.');
  }

  // Calm off-white canvas background (#F4F5F7)
  ctx.fillStyle = '#F4F5F7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Top terracotta -> sage gradient ribbon
  const ribbon = ctx.createLinearGradient(0, 0, canvas.width, 0);
  ribbon.addColorStop(0, '#CE6D51');
  ribbon.addColorStop(0.5, '#1B5C78');
  ribbon.addColorStop(1, '#436850');
  ctx.fillStyle = ribbon;
  ctx.fillRect(0, 0, canvas.width, 20);

  // Inner card surface
  const cardX = 72;
  const cardY = 84;
  const cardW = canvas.width - 144;
  const cardH = canvas.height - 168;
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#DCE2E8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, 36);
  ctx.fill();
  ctx.stroke();

  // Header badge
  ctx.fillStyle = '#E8F2EE';
  ctx.beginPath();
  ctx.roundRect(cardX + 64, cardY + 58, 300, 48, 24);
  ctx.fill();
  ctx.fillStyle = '#2B5B45';
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('ZAPEČATENÁ DOHODA', cardX + 90, cardY + 90);

  // Brand & Case Code
  ctx.fillStyle = '#64748B';
  ctx.font = '600 24px system-ui, -apple-system, sans-serif';
  const codeText = caseCode ? `Mediačný priestor · ${caseCode}` : 'Mediačný priestor';
  ctx.fillText(codeText, cardX + 64, cardY + 150);

  // Case Title
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 44px system-ui, -apple-system, sans-serif';
  const titleLines = wrapCanvasLines(title || 'Spoločná dohoda', 28).slice(0, 2);
  let y = cardY + 216;
  for (const line of titleLines) {
    ctx.fillText(line, cardX + 64, y);
    y += 54;
  }

  // Divider line
  y += 14;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cardX + 64, y);
  ctx.lineTo(cardX + cardW - 64, y);
  ctx.stroke();
  y += 52;

  // Agreement lines box
  const bodyLines = wrapCanvasLines(proposalText || 'Dohoda schválená všetkými účastníkmi.', 40).slice(0, 14);
  ctx.fillStyle = '#1E293B';
  ctx.font = '500 30px system-ui, -apple-system, sans-serif';
  for (const line of bodyLines) {
    ctx.fillText(line, cardX + 64, y);
    y += 46;
  }

  // Footer section pinned near bottom of card
  const footerY = cardY + cardH - 220;
  ctx.fillStyle = '#F8FAFC';
  ctx.beginPath();
  ctx.roundRect(cardX + 56, footerY, cardW - 112, 164, 22);
  ctx.fill();

  const namesText =
    Array.isArray(acceptedBy) && acceptedBy.length ? acceptedBy.join(' · ') : 'Všetci účastníci';
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 24px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Potvrdili: ${namesText.slice(0, 52)}`, cardX + 86, footerY + 48);

  const whenText = dateLabel || new Date().toLocaleDateString('sk-SK');
  ctx.fillStyle = '#475569';
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Dátum: ${whenText}`, cardX + 86, footerY + 88);

  if (sealHash) {
    ctx.fillStyle = '#1B5C78';
    ctx.font = '700 20px monospace';
    ctx.fillText(`SHA-256: ${String(sealHash).slice(0, 24).toUpperCase()}…`, cardX + 86, footerY + 130);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Nepodarilo sa vytvoriť PNG obrázok dohody.'));
    }, 'image/png');
  });
}
