export const STICKER_PACKS = [
  {
    id: 'royal',
    label: 'Kráľovské',
    stickers: [
      { id: 'royal_kto_ma_pravdu', label: 'Kto má pravdu!? JA!!!!', file: 'royal_kto_ma_pravdu.png' },
      { id: 'royal_ticho_prosim', label: 'Ticho, prosím!', file: 'royal_ticho_prosim.png' },
      { id: 'royal_mam_vzdy_pravdu', label: 'Mám vždy pravdu', file: 'royal_mam_vzdy_pravdu.png' },
      { id: 'royal_bez_diskusie', label: 'Bez diskusie · Prípad uzavretý', file: 'royal_bez_diskusie.png' },
      { id: 'royal_viem_najlepsie', label: 'Ja to viem najlepšie.', file: 'royal_viem_najlepsie.png' },
      { id: 'royal_bez_komentara', label: 'Bez komentára', file: 'royal_bez_komentara.png' },
      { id: 'royal_psst_sukromne', label: 'Pšššt! Súkromné', file: 'royal_psst_sukromne.png' },
      { id: 'royal_moje_slovo', label: 'Moje slovo platí.', file: 'royal_moje_slovo.png' },
      { id: 'royal_100_pravda', label: '100% absolútna pravda', file: 'royal_100_pravda.png' },
    ],
  },
  {
    id: 'comic',
    label: 'Hravé',
    stickers: [
      { id: 'comic_kto_ma_pravdu', label: 'Kto má pravdu!? JA!!!!', file: 'comic_kto_ma_pravdu.png' },
      { id: 'comic_ticho', label: 'TICHO!', file: 'comic_ticho.png' },
      { id: 'comic_mam_vzdy_pravdu', label: 'Mám vždy pravdu!', file: 'comic_mam_vzdy_pravdu.png' },
      { id: 'comic_moje_slovo', label: 'Moje slovo platí!', file: 'comic_moje_slovo.png' },
      { id: 'comic_ja_vzdy', label: 'Ja?! Vždy!', file: 'comic_ja_vzdy.png' },
      { id: 'comic_psst', label: 'Pšššt!', file: 'comic_psst.png' },
      { id: 'comic_bez_komentara', label: 'Bez komentára', file: 'comic_bez_komentara.png' },
      { id: 'comic_viem_najlepsie', label: 'Ja to viem najlepšie!', file: 'comic_viem_najlepsie.png' },
      { id: 'comic_100_pravda', label: '100% pravda', file: 'comic_100_pravda.png' },
    ],
  },
];

export const STICKERS_BY_ID = new Map(
  STICKER_PACKS.flatMap((pack) => pack.stickers.map((sticker) => [sticker.id, { ...sticker, packId: pack.id }])),
);

export const PERIMETER_STICKERS = [
  { id: 'royal_kto_ma_pravdu', side: 'left', slot: 1, rotate: -9, size: 124 },
  { id: 'comic_ticho', side: 'left', slot: 2, rotate: 7, size: 118 },
  { id: 'royal_mam_vzdy_pravdu', side: 'left', slot: 3, rotate: -6, size: 102 },
  { id: 'comic_ja_vzdy', side: 'left', slot: 4, rotate: 8, size: 104 },
  { id: 'royal_psst_sukromne', side: 'left', slot: 5, rotate: -8, size: 96 },
  { id: 'royal_ticho_prosim', side: 'right', slot: 1, rotate: 8, size: 108 },
  { id: 'comic_mam_vzdy_pravdu', side: 'right', slot: 2, rotate: -7, size: 118 },
  { id: 'royal_bez_diskusie', side: 'right', slot: 3, rotate: 9, size: 112 },
  { id: 'comic_psst', side: 'right', slot: 4, rotate: -8, size: 104 },
  { id: 'royal_100_pravda', side: 'right', slot: 5, rotate: 7, size: 102 },
];

const STICKER_TOKEN_PATTERN = /^\[sticker:([a-z0-9_]+)\]$/i;

export function getStickerUrl(file) {
  try {
    return new URL(`assets/stickers/${file}`, document.baseURI).href;
  } catch {
    return `/assets/stickers/${file}`;
  }
}

export function encodeStickerMessage(stickerId) {
  return `[sticker:${stickerId}]`;
}

export function parseStickerMessage(text) {
  const match = String(text || '').trim().match(STICKER_TOKEN_PATTERN);
  if (!match) return null;
  const sticker = STICKERS_BY_ID.get(match[1]);
  if (!sticker) return null;
  return {
    ...sticker,
    url: getStickerUrl(sticker.file),
  };
}

export function describeStickerMessage(text) {
  const sticker = parseStickerMessage(text);
  return sticker ? `[Nálepka: ${sticker.label}]` : String(text || '');
}
