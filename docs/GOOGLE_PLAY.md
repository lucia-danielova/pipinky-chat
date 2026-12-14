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
3. *(Hlavná cesta bez manuálnej práce v Android Studiu je GitHub Actions workflow **Build Android APK & Release AAB** — pri každom pushi automaticky zvýši `versionCode` podľa `github.run_number`, napr. `59`, a nastaví `versionName` `1.0.<run_number>`. V GitHub repozitári otvor **Settings → Secrets and variables → Actions** a over tieto secrets:)*
   - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
   - `ANDROID_GOOGLE_SERVICES_JSON_BASE64`
   - `VITE_MEDIATOR_API_URL` (`https://mediacny-priestor.onrender.com`)
4. V záložke **Actions → Build Android APK & Release AAB** nájdeš po každom behu v **Artifacts** podpísaný `app-release.aab` (pre Google Play) aj `app-release.apk`.

*(Alternatíva cez Android Studio: `npm.cmd run android:sync`, potom `npm.cmd run android:open` → Build → Generate Signed App Bundle / APK → Android App Bundle.)*

---

## 4. Hotové texty do Google Play Console

### Záznam v obchode
- **Názov aplikácie:** `Mediačný priestor – AI mediátor`
- **Krátky popis (78 / 80 znakov):** `Súkromný chat s AI mediátorom, koučom a E2EE šifrovaním pre pokojné dohody.`
- **Úplný popis:**
```text
Mediačný priestor je súkromné a bezpečné miesto pre rozhovory, v ktorých si chcete porozumieť a dospieť k férovej dohode — či už ide o partnerské nedorozumenie, rodinu, spolubývajúcich alebo pracovný tím.

Čo aplikácia ponúka:
• Vstup cez pozývací odkaz za pár sekúnd: Pošli pozývací odkaz cez WhatsApp alebo správu — druhá strana sa môže pripojiť okamžite cez prezývku alebo Google účet.
• Zjemnenie tónu pred odoslaním & Súkromný kouč: Osobný priestor, ktorý vidíš iba ty — pomôže ti pokojne preformulovať ostrú vetu ešte predtým, než ju odošleš.
• AI Mediátor: Nestranný pomocník založený na princípoch nenásilnej komunikácie (NVC), ktorý pomôže pomenovať fakty a potreby oboch strán a navrhne konkrétnu dohodu.
• Kyvadlová diplomacia (Naslepo): Obaja napíšu svoj pohľad oddelene bez toho, aby videli text druhého, a AI vytvorí spoločnú kartu zhody.
• Koncové šifrovanie (E2EE) & Auto-vymazanie (TTL): Kľúč ostáva len v odkaze (#) a prípad sa po dohode automaticky vymaže po zvolenej lehote.
• Hlasový prepis do pokojného textu, prílohy & Karta dohody (PNG / PDF): Zaznamenajte si riešenia a stiahnite si čistú kartu schválenej dohody.
• Nahlásenie AI odpovedí a krízový istič: Každú AI odpoveď možno jedným klikom nahlásiť a pri hrozbe násilia aplikácia okamžite zobrazí tiesňové kontakty (112, 0800 212 212).

Upozornenie: Aplikácia nenahrádza lekársku, psychologickú, právnu ani krízovú pomoc.
```

### Povinné nastavenia v Play Console (AIGC & Prístup)
- **Zásady ochrany osobných údajov (Privacy Policy URL):**
  `https://lucia-danielova.github.io/pipinky-chat/privacy.html`
- **Prístup k aplikácii (App access):**
  Vyber *All or some functionality is restricted* a pre kontrolóra Googlu uveď oba spôsoby overenia:
  1. **Rýchle okamžité otestovanie bez účtu:** Na úvodnej obrazovke kliknite na *„✨ Vyskúšať ukážkový rozhovor bez prihlásenia“* — otvorí sa plne funkčný interaktívny ukážkový rozhovor (*Zjemniť tón*, *AI Mediátor*, *Súkromný kouč*, *Naslepo*).
  2. **Testovací prístup do živej miestnosti:** Vytvorte testovací Google účet (alebo testovací pozývací odkaz `#invite=MED-...` + heslo / vstup cez prezývku) a vložte e-mail a heslo testovacieho účtu do formulára Play Console.
- **Generatívna umelá inteligencia (AIGC Policy):**
  Každá správa od AI mediátora má viditeľný odznak **AI · čl. 50** a vstavané tlačidlo **🚩 Nahlásiť**, ktoré ukladá hlásenia na server (`ai_reports`).
- **Zabezpečenie údajov (Data safety):**
  - Zbierané údaje: E-mailová adresa a meno (pri Google prihlásení; pri vstupe hosťa iba prezývka), UID, správy v aplikácii (pri zapnutom E2EE šifrované v zariadení), technický token zariadenia pre FCM notifikácie.
  - Údaje sú šifrované pri prenose (HTTPS) a voliteľne šifrované E2EE (`AES-256-GCM`).
  - Používatelia môžu miestnosť natrvalo zmazať jedným kliknutím (*Zmazať miestnosť*) alebo nastaviť automatické TTL vymazanie (7 / 14 dní).
  - Údaje sa nezdieľajú s tretími stranami na reklamu ani na trénovanie AI modelov.
- **Uzavreté testovanie (pre osobný vývojársky účet):**
  Nahraj `app-release.aab` do **Testovanie → Uzavreté testovanie**, pridaj 14–15 reálnych testerov (rezerva nad povinných 12) a nechaj ich aplikáciu pravidne otvárať počas 14 po sebe idúcich dní.
