# Zverejnenie aplikácie Mediačný priestor na Google Play

Tento návod obsahuje presné kroky na aktiváciu push upozornení na zamknutom telefóne a vydanie podpísaného balíka `.aab` na Google Play.

---

## 1. Push upozornenia na zamknutom telefóne (Render + Firebase)

Aplikácia už má pripravené odosielanie aj prijímanie FCM upozornení. Chýba už len vložiť kľúč servisného účtu na Render:

1. Otvor [Firebase Console](https://console.firebase.google.com) → projekt **Projekt Gemini 2** (`gen-lang-client-0714281297`).
2. Vľavo hore klikni na **ozubené koliesko → Project settings → Service accounts**.
3. Klikni na **Generate new private key → Generate key**. Stiahne sa súbor `.json`.
4. Otvor tento stiahnutý `.json` súbor (napr. v Poznámkovom bloku) a skopíruj **celý jeho obsah** (od `{` až po `}`).
5. Otvor [Render Dashboard](https://dashboard.render.com) → služba `mediacny-priestor` → **Environment**.
6. Pridaj novú premennú prostredia:
   - **Key:** `FIREBASE_SERVICE_ACCOUNT_JSON`
   - **Value:** vložený obsah `.json` súboru
7. Klikni na **Save, rebuild, and deploy**.

*(Tento `.json` súbor si bezpečne ulož u seba a nikdy ho nenahrávaj na GitHub ani do chatu.)*

---

## 2. Súbor `google-services.json` pre Android

1. Vo Firebase Console → **Project settings → Your apps** over, že tam máš registrovanú Android aplikáciu s presným názvom balíka **`com.pipinky.chat`** a pridané odtlačky **SHA-1** aj **SHA-256** tvojho podpisového kľúča (a po prvom nahratí na Google Play aj odtlačok *Play App Signing* z Play Console → *Nastavenie → Podpisovanie aplikácií*, aby fungovalo natívne prihlasovanie cez Google).
2. Stiahni `google-services.json` a v počítači ho ulož presne na cestu:
   `pipinky-chat/android/app/google-services.json`
3. *(Ak budeš balík `.aab` zostavovať cez GitHub Actions, zakóduj ho v PowerShelli do base64 a vlož do GitHub Secret `ANDROID_GOOGLE_SERVICES_JSON_BASE64`:)*
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("android\app\google-services.json")) | Set-Clipboard
   ```

---

## 3. Podpisový kľúč (`.jks`) a vytvorenie `.aab` pre Google Play

Najrýchlejšia cesta bez inštalácie Android Studia je nechať GitHub Actions vyrobiť podpísaný `.aab` automaticky:

1. Vygeneruj podpisový kľúč v PowerShelli (potrebuješ mať nainštalovanú Javu / JDK; heslo si dobre zapíš a zálohuj súbor `mediacny-release.jks`):
   ```powershell
   keytool -genkey -v -keystore mediacny-release.jks -alias mediacny -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Zakóduj kľúč do schránky:
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("mediacny-release.jks")) | Set-Clipboard
   ```
3. V GitHub repozitári otvor **Settings → Secrets and variables → Actions** a pridaj tieto 4 secrets:
   - `ANDROID_KEYSTORE_BASE64` = obsah zo schránky
   - `ANDROID_KEYSTORE_PASSWORD` = tvoje heslo ku keystore
   - `ANDROID_KEY_ALIAS` = `mediacny`
   - `ANDROID_KEY_PASSWORD` = tvoje heslo ku kľúču
4. V záložke **Actions → Build Android APK & Release AAB** klikni na **Run workflow**.
5. Po dokončení zíď dole do **Artifacts** a stiahni `pipinky-chat-android-release-aab` (vnútri je `app-release.aab`).

*(Alternatíva cez Android Studio: `npm.cmd run android:sync`, potom `npm.cmd run android:open` → Build → Generate Signed App Bundle / APK → Android App Bundle.)*

---

## 4. Hotové texty do Google Play Console

### Záznam v obchode
- **Názov aplikácie:** `Mediačný priestor – AI mediátor`
- **Krátky popis (76 / 80 znakov):** `Súkromný chat s AI mediátorom a koučom pre pokojné riešenie sporov a dohody.`
- **Úplný popis:**
```text
Mediačný priestor je súkromné a bezpečné miesto pre rozhovory, v ktorých si chcete porozumieť a dospieť k férovej dohode — či už ide o partnerské nedorozumenie, rodinu, spolubývajúcich alebo pracovný tím.

Čo aplikácia ponúka:
• Súkromná miestnosť na 1 klik: Pošli pozývací odkaz cez WhatsApp alebo správu a píšte spolu okamžite.
• AI Mediátor: Nestranný pomocník založený na princípoch nenásilnej komunikácie (NVC), ktorý pomôže pomenovať fakty, emócie a potreby oboch strán a navrhne konkrétnu dohodu.
• Súkromný kouč: Osobný priestor, ktorý vidíš iba ty — pomôže ti pokojne preformulovať správu predtým, než ju odošleš do spoločného chatu.
• Návrhy a hlasovanie o dohodách: Zaznamenajte si spoločné riešenia a potvrďte ich jedným klepnutím.
• Zápisnica a úplné zmazanie: Rozhovor si môžeš kedykoľvek exportovať do PDF alebo celú miestnosť navždy zmazať.
• Okamžité upozornenia: Pípnutie a push notifikácie pri novej správe.

Upozornenie: Aplikácia nenahrádza lekársku, psychologickú, právnu ani krízovú pomoc.
```

### Povinné nastavenia v Play Console
- **Zásady ochrany osobných údajov (Privacy Policy URL):**
  `https://lucia-danielova.github.io/pipinky-chat/privacy.html`
- **Prístup k aplikácii (App access):**
  Vyber *All or some functionality is restricted* a zadaj testovací Google účet (e-mail a heslo testovacieho účtu) + poznámku pre kontrolóra, ako si vytvorí miestnosť jedným klikom.
- **Zabezpečenie údajov (Data safety):**
  - Zbierané údaje: E-mailová adresa, Meno, Identifikátory používateľa (UID), Správy v aplikácii (účet a funkcionalita aplikácie), Token zariadenia pre notifikácie.
  - Údaje sú šifrované pri prenose (HTTPS).
  - Používatelia môžu požiadať o zmazanie údajov (v aplikácii cez „Zmazať chat“ alebo e-mailom).
  - Údaje sa nezdieľajú s tretími stranami na reklamu.
- **Uzavreté testovanie (pre osobný vývojársky účet):**
  Nahraj `app-release.aab` do **Testovanie → Uzavreté testovanie**, pridaj aspoň 12 testerov a nechaj ich aplikáciu aktívne používať 14 dní pred spustením do produkcie.
