# Mediačný priestor

Mobilná a webová aplikácia pre pokojnú komunikáciu a riešenie konfliktov vytvorená pomocou **Vite**, **Capacitor (Android)**, **Firebase (Authentication + Cloud Firestore + FCM)** a **Node.js / Express + Google Gemini API**.

## Architektúra

- **Frontend (`src/`, `index.html`)**: SPA v čistom JavaScripte + CSS s podporou PWA a Android Capacitor (`com.pipinky.chat`). Webová verzia beží na GitHub Pages (`https://lucia-danielova.github.io/pipinky-chat/`).
- V každej miestnosti je dostupný panel **Súkromie**, ktorý vysvetľuje aktuálny stav E2EE a čo sa odosiela pri použití AI. Ak používateľ skúsi odoslať správu bez pripojenia, aplikácia ju ponechá v rozpísanom poli a po obnovení spojenia ponúkne ručné opätovné odoslanie.
- Ukážkový rozhovor obsahuje krátkeho interaktívneho sprievodcu a každý účastník môže požiadať mediátora o kontrolu nestrannosti.
- **Databáza a autentifikácia (`Firebase`)**:
  - Prihlasovanie cez Google (`@capacitor-firebase/authentication` na Androide, Firebase Auth Popup na webe) a rýchly anonymný vstup cez prezývku (`signInAnonymously`) pre pozvaných účastníkov.
  - Real-time synchronizácia miestností, správ, dohôd a členov v **Cloud Firestore** s offline lokálnou cache (`persistentLocalCache`) a voliteľným koncovým šifrovaním E2EE (`AES-256-GCM`, kľúč v `#` fragmente pozvánky).
  - Prístupové pravidlá v `firestore.rules` vyžadujú prihlásenú reláciu (`request.auth != null`) a členstvo v miestnosti (`cases/{caseId}/members/{uid}` + `joinProof`) s ochranou proti falošným poliam a expiráciou (TTL).
- **AI a Push server (`server.ts` na Renderi)**:
  - Verejná adresa API sa konfiguruje cez GitHub Secret `VITE_MEDIATOR_API_URL` (`https://mediacny-priestor.onrender.com`).
  - `POST /api/mediate`, `POST /api/voice-to-calm`, `POST /api/blind-sync/submit`: kryptograficky overujú Firebase ID Token (`verifyFirebaseIdToken`), overujú členstvo v miestnosti, držia in-flight zámok proti dvojkliku, komprimujú históriu na posledných 12 správ + pamäť prípadu, izolujú vstup v XML tagoch a spúšťajú deterministický SK/CZ krízový istič.
  - `POST /api/invites/token` & `POST /api/invites/claim`: jednorazové 24h pozvánky bez hesla v URL a serverové Seat Locking.
  - `POST /api/cases/:caseId/ttl`: nastavenie automatického vymazania prípadu v Firestore (`expiresAt`).
  - `POST /api/report-ai`: ukladá hlásenia nevhodných odpovedí AI do kolekcie `ai_reports` (požiadavka Google Play AIGC Policy).
  - `POST /api/push/register` & `POST /api/push/notify`: registrácia a odosielanie push notifikácií cez Firebase Cloud Messaging.

## Ochrana súkromia a krízové zásady

- Aplikácia používa platený Gemini API účet (Pay-as-you-go s mesačným stropom), pri ktorom sa dáta používateľov nepoužívajú na trénovanie modelov.
- Pri zachytení signálov fyzického násilia, vyhrážok alebo sebapoškodzovania systém okamžite zastaví mediáciu a zobrazí tiesňové kontakty:
  - Tiesňová linka v EÚ: **112**
  - Slovensko – Národná linka pre ženy zažívajúce násilie: **0800 212 212**
  - Linka dôvery IPčko: **0800 500 333**

## Lokálne spustenie

```powershell
npm install
npm run dev
```

Lokálne testovanie backendu vyžaduje premenné prostredia v `.env.local`:
- `GEMINI_API_KEY` — kľúč pre Gemini API
- `FIREBASE_SERVICE_ACCOUNT_JSON` — JSON kľúč servisného účtu Firebase (pre FCM push notifikácie, serverovú verifikáciu členstva a `ai_reports`)

## Kontrola kvality a testy

```powershell
npm run check
```

Spustí `eslint src server-lib tests playwright.config.js`, jednotkové testy `node --test "tests/*.test.js"` (vrátane bezpečnostnej sady *Dirty Dozen* pre AI mediátora) a produkčný build `vite build`.

Prehliadačový smoke test ukážkového rozhovoru:

```powershell
npm run build
npx playwright install chromium
npm run test:e2e
```

## Android zostavenie (Capacitor)

```powershell
npm run android:sync
```

Podpísané `app-release.apk` a `app-release.aab` sa zostavujú automaticky v GitHub Actions workflowe **Build Android APK & Release AAB**.
