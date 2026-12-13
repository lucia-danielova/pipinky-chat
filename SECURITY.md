# Bezpečnostná politika (Security Policy)

## Nahlásenie zraniteľnosti

Ak nájdete bezpečnostnú chybu alebo problém s ochranou súkromia v aplikácii **Mediačný priestor**, prosíme o zodpovedné nahlásenie pred verejným zverejnením:

- **Kontakt:** `luciadanielova1@gmail.com`
- **GitHub Security Advisories:** cez záložku *Security → Advisories* v repozitári `lucia-danielova/pipinky-chat`.

Na hlásenia odpovedáme spravidla do 48 hodín a kritické opravy nasadzujeme bezodkladne po overení.

## Rozsah ochrany

- Neposielajte do hlásenia cudzie osobné údaje ani prístupové kľúče.
- Obsah súkromných konverzácií je chránený pravidlami Cloud Firestore (`isCaseMember`) a všetky serverové API koncové body (`/api/mediate`, `/api/report-ai`, `/api/push/*`) vyžadujú platný Firebase ID Token.
