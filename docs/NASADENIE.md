# Nasadenie Mediačného priestoru

## Ako appka naozaj funguje
- **Databáza a prihlásenie:** Firebase, projekt `gen-lang-client-0714281297` (Firestore + Google prihlásenie).
- **AI mediátor:** súbor `server.ts` (Express, `POST /api/mediate`). Kľúč `GEMINI_API_KEY` je **len na tomto serveri**, nikdy v appke ani v GitHube.
- **Supabase sa už nepoužíva.** Priečinok `supabase/` je pozostatok, nastavovať tam kľúč nemá zmysel.
- **GitHub Pages** je len statický web, preto potrebuje adresu servera v secrete `VITE_MEDIATOR_API_URL`.

## 1. Nový Gemini kľúč (nie tvoj osobný Pro)
1. Otvor https://aistudio.google.com pod **druhým Google účtom**.
2. Get API key → Create API key → **Create API key in new project**.
3. (Odporúčané) V Google Cloud Console → APIs & Services → Credentials → kľúč → API restrictions → Restrict key → len **Generative Language API**.

Kľúč z iného účtu funguje bez problémov. Google Play ho vôbec nerieši.

## 2. Nasadenie servera (Google Cloud Run)
Potrebuješ Google Cloud projekt s fakturáciou (Cloud Run má bezplatnú mesačnú kvótu). Nainštaluj `gcloud` a v priečinku projektu spusti:

```
gcloud run deploy mediacny-priestor --source . --region europe-west1 --allow-unauthenticated --set-env-vars GEMINI_API_KEY=TVOJ_NOVY_KLUC
```

Na konci vypíše adresu `https://mediacny-priestor-xxxx.run.app`. Presnejšie je kľúč uložiť do Secret Manageru (`--set-secrets`).
Alternatíva: Render alebo Railway, stačí Dockerfile z tohto repozitára a premenná `GEMINI_API_KEY`.

## 3. Prepojenie s webom
GitHub → repozitár → Settings → Secrets and variables → Actions → New repository secret:
- Name: `VITE_MEDIATOR_API_URL`
- Value: adresa zo kroku 2 **bez** `/api/mediate`

Potom Actions → Deploy to GitHub Pages → Re-run all jobs.
Pre Android build daj tú istú adresu do `.env.local`: `VITE_MEDIATOR_API_URL=...`.

## 4. Firebase
- Authentication → Sign-in method: zapni **Google**. Authorized domains: pridaj `lucia-danielova.github.io`.
- Pravidlá databázy: `firebase deploy --only firestore:rules` (`.firebaserc` už smeruje na správny projekt).

## 5. Android (`google-services.json`)
- Názov balíka je **`sk.pipinky.chat`** (nie `com.pipinky.chat`). Skontroluj to v registrácii Android appky vo Firebase.
  Ak si ju zaregistrovala pod iným názvom, zaregistruj novú s `sk.pipinky.chat` a stiahni súbor znova.
- Súbor ulož ako `android/app/google-services.json`. Je v `.gitignore`, takže sa nenahrá na GitHub.
- Potom: `npm run android:sync` a `npm run android:open` → Build → Generate Signed App Bundle.

## 6. Overenie
1. Otvor web, prihlás sa, založ miestnosť, napíš správu a zavolaj mediátora.
2. F12 → Network: `api/mediate` má vrátiť 200. 401 = zlé prihlásenie, 429 = príliš časté volania alebo vyčerpaná kvóta kľúča, 405 = chýba `VITE_MEDIATOR_API_URL`.
