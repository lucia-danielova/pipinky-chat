# Mediačný priestor

Mobilná a webová aplikácia pre pokojnú komunikáciu a riešenie konfliktov vytvorená pomocou **Vite**, **Capacitor (Android)**, **Firebase (Authentication + Cloud Firestore + FCM)** a **Node.js / Express + Google Gemini API**.

## Architektúra

- **Frontend (`src/`, `index.html`)**: SPA v čistom JavaScripte + CSS s podporou PWA a Android Capacitor (`com.pipinky.chat`). Webová verzia beží na GitHub Pages (`https://lucia-danielova.github.io/pipinky-chat/`).
- **Databáza a autentifikácia (`Firebase`)**:
  - Prihlasovanie cez Google (`@capacitor-firebase/authentication` na Androide, Firebase Auth Popup na webe).
  - Real-time synchronizácia miestností, správ, dohôd a členov v **Cloud Firestore** s offline lokálnou cache (`persistentLocalCache`).
  - Prístupové pravidlá v `firestore.rules` vyžadujú overený Google účet a členstvo v miestnosti (`cases/{caseId}/members/{uid}`).
- **AI a Push server (`server.ts` na Renderi)**:
  - `POST /api/mediate`: kryptograficky overuje Firebase ID Token (`verifyFirebaseIdToken`), overuje členstvo v miestnosti (ak je konfigurovaný service account), drží in-flight zámok proti dvojkliku, komprimuje históriu správ na posledných 10 správ + štruktúrovanú pamäť, izoluje používateľský vstup v XML tagoch proti prompt injection, uplatňuje deterministický SK/CZ krízový istič (`Stop Mediating` pri násilí/sebapoškodení) a komunikuje s Gemini API.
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

Spustí `eslint src server-lib tests`, jednotkové testy `node --test "tests/*.test.js"` (vrátane bezpečnostnej sady *Dirty Dozen* pre AI mediátora) a produkčný build `vite build`.

## Android zostavenie (Capacitor)

```powershell
npm run android:sync
```

Podpísané `app-release.apk` a `app-release.aab` sa zostavujú automaticky v GitHub Actions workflowe **Build Android APK & Release AAB**.
