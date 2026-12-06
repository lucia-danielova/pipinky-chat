import { createFirebaseClient } from './firebase-backend.js';
import { buildInviteUrl, parseInviteFromLocation, parseInviteInput } from './invite-link.js';
import { parseMediatorError } from './mediator-error.js';
import conflictVortexBg from './assets/images/conflict_vortex_bg_1796518956610.jpg';
import harmonyWavesBg from './assets/images/harmony_waves_bg_1796518972792.jpg';
import './styles.css';

try {
  const bgUrl = new URL('assets/aistudio/Canva_-_download__22__b46bb7aa.jpg', document.baseURI).href;
  document.documentElement.style.setProperty('--app-bg-image', `url("${bgUrl}")`);
} catch {
  // Fall back to default CSS url.
}
document.documentElement.style.setProperty('--conflict-bg-image', `url("${conflictVortexBg}")`);
document.documentElement.style.setProperty('--harmony-bg-image', `url("${harmonyWavesBg}")`);

const usingLocalFallback = false;
const supabase = createFirebaseClient();

function isNetworkFetchError() {
  return false;
}

function switchToLocalFallback() {
  return false;
}

let pendingInviteFromLink = null;

function setGoogleButtonLabel(label) {
  const button = $('#google-signin-button');
  if (!button) return;
  const arrow = document.createElement('span');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '→';
  button.replaceChildren(document.createTextNode(`${label} `), arrow);
}

function resetAuthPrompt() {
  const heading = $('#auth-heading');
  const promptText = $('#auth-prompt-text');
  if (heading) heading.textContent = 'Prihláste sa a začnite';
  if (promptText) promptText.textContent = 'Jeden klik cez Google — žiadne heslá ani zložité nastavovanie.';
  setGoogleButtonLabel('Pokračovať cez Google');
}

function setAuthInvitePrompt() {
  const heading = $('#auth-heading');
  const promptText = $('#auth-prompt-text');
  if (heading) heading.textContent = 'Pozvánka do rozhovoru';
  if (promptText) promptText.textContent = 'Prihláste sa cez Google a hneď vstúpite priamo do miestnosti.';
  setGoogleButtonLabel('Prihlásiť sa a vstúpiť');
}

function defaultCreatorName(user = currentUser) {
  const raw = user?.user_metadata?.display_name || user?.email?.split('@')[0] || '';
  const firstWord = String(raw).trim().split(/\s+/)[0] || '';
  return firstWord.slice(0, 40) || 'Ja';
}

function updateAuthBar(user) {
  const signedOutCard = $('#lobby-signed-out');
  const signedInCard = $('#lobby-signed-in');
  const userLabel = $('#auth-user-label');
  if (!signedOutCard || !signedInCard || !userLabel) return;
  if (user) {
    currentUser = user;
    signedOutCard.hidden = true;
    signedInCard.hidden = false;
    userLabel.textContent = user.email || user.user_metadata?.display_name || 'Prihlásený Google účet';
    const firstInput = participantsInputs?.querySelector('input');
    if (firstInput && (!firstInput.value.trim() || firstInput.value.trim() === 'Ja')) {
      firstInput.value = defaultCreatorName(user);
    }
  } else {
    signedOutCard.hidden = false;
    signedInCard.hidden = true;
    userLabel.textContent = '';
    if (!pendingInviteFromLink) resetAuthPrompt();
  }
}

function bindAuthStateListener() {
  supabase.auth.onAuthStateChange((_event, session) => {
    const user = session?.user ?? null;
    updateAuthBar(user);
    if (user && pendingInviteFromLink && !currentCase) {
      const invite = pendingInviteFromLink;
      pendingInviteFromLink = null;
      resetAuthPrompt();
      void verifyAndPreviewJoin(invite.code, invite.password, { fromLink: true });
    }
    if (!user && currentCase) void closeCase().catch((error) => showError(loginError, error));
  });
}

const $ = (selector) => document.querySelector(selector);
const loginView = $('#login-view');
const chatView = $('#chat-view');
const loginError = $('#login-error');
const chatError = $('#chat-error');
const chatNotice = $('#chat-notice');
const createForm = $('#create-room-form');
const joinForm = $('#join-room-form');
const rolePicker = $('#join-role-picker');
const roleButtons = $('#join-role-buttons');
const joinPinForm = $('#join-pin-form');
const joinPinInput = $('#join-pin-input');
const participantsInputs = $('#participants-inputs');
const messagesElement = $('#chat-messages');
const messageInput = $('#message-input');
const coachDrawer = $('#coach-drawer');
const coachResult = $('#coach-result');
const coachUse = $('#coach-use');
const memoryPanel = $('#memory-panel');
const memoryButton = $('#memory-button');
const timeoutOverlay = $('#timeout-overlay');
const inviteDialog = $('#invite-dialog');
const agreementDialog = $('#agreement-dialog');
const exportDialog = $('#export-dialog');
const deleteDialog = $('#delete-dialog');
const modeSelect = $('#mediator-mode-select');
const headerMoreToggle = $('#header-more-toggle');

const sessionCaseKey = 'mediation-active-case';
const recentCasesKey = 'mediation-recent-cases-v1';
const safetyNotice = 'Možné ohrozenie: uprednostnite bezpečie. Pri bezprostrednom nebezpečenstve kontaktujte miestne tiesňové služby.';
const timeFormatter = new Intl.DateTimeFormat('sk-SK', { hour: '2-digit', minute: '2-digit' });
const passwordWords = ['pokoj', 'most', 'cesta', 'slovo', 'dohoda', 'ticho', 'svetlo', 'dovera', 'krok', 'voda'];

let currentUser;
let currentCase;
let currentParticipant;
let casePassword;
let inviteVersion = 0;
let channel;
let previewCase;
let selectedJoinName = '';
let selectedJoinProtected = false;
let coachSuggestion = '';
let timeoutTimer;
let selectedPauseMinutes = 1;
let pauseAnnounced = false;
let caseVersion = 0;
let lobbyBusy = false;
let participantCount = 2;
let mediateCooldownUntil = 0;
let coachCooldownUntil = 0;
let mediateInFlight = false;
let coachInFlight = false;
let cooldownInterval;
let shareBarDismissed = false;
let shareBarPinnedOpen = false;
let manualChatMood = null;
let copyLabelResetTimer;
let inlineCopyResetTimer;
const onlineParticipants = new Set();
const messages = new Map();
const agreements = new Map();

class CaseUnavailableError extends Error {}

const errorMessages = new Map([
  ['Posielaš správy príliš rýchlo. Počkaj chvíľu.', 'Správy odosielate príliš rýchlo. Počkajte, prosím, chvíľu.'],
  ['Prihlás sa do chatu.', 'Prihláste sa do chatu.'],
  ['Mediátora môžeš požiadať znova o chvíľu.', 'Mediátora môžete požiadať znova o chvíľu.'],
  ['Mediátor momentálne neodpovedá. Skús neskôr.', 'Mediátor momentálne neodpovedá. Skúste to neskôr.'],
  ['Mediátor vrátil neplatnú odpoveď. Skús neskôr.', 'Mediátor vrátil neplatnú odpoveď. Skúste to neskôr.'],
  ['Invalid case code or password', 'Kód prípadu alebo heslo nie sú správne.'],
  ['Invalid personal PIN', 'Osobný PIN nie je správny. Skúste to znova.'],
  ['PIN must be between 4 and 12 characters', 'Osobný PIN musí mať 4 až 12 znakov.'],
  ['Participant name is not listed in this case', 'Zvolené meno nie je uvedené v tomto prípade.'],
  ['Authentication required', 'Prihláste sa, prosím, do prípadu.'],
  ['Password must be between 1 and 72 bytes', 'Heslo musí mať 1 až 72 bajtov.'],
  ['Participants must have distinct, non-empty names and include the creator', 'Zadajte jedinečné mená všetkých účastníkov vrátane zakladateľa.'],
  ['Case membership is required to send messages', 'Na odoslanie správy musíte byť členom prípadu.'],
  ['Case membership is required', 'Na túto operáciu musíte byť členom prípadu.'],
  ['Agreement not found', 'Dohoda sa nenašla.'],
  ['Agreement is no longer pending', 'Dohodu už nie je možné potvrdiť ani odmietnuť.'],
  ['Agreement proposal must be between 5 and 4000 characters', 'Návrh dohody musí mať aspoň 5 znakov.'],
]);

function showError(element, error) {
  if (isNetworkFetchError(error)) {
    element.textContent = 'Nepodarilo sa pripojiť k serveru. Skontrolujte pripojenie alebo skúste znova.';
    element.hidden = false;
    return;
  }
  const rawMessage = String(error?.message || '');
  if (/quota exceeded/i.test(rawMessage)) {
    element.textContent = 'Denný bezplatný limit databázy bol prekročený. Skúste to znova zajtra.';
    element.hidden = false;
    return;
  }
  if (rawMessage.startsWith('{') && rawMessage.includes('"operationType"')) {
    element.textContent = 'Prístup k tomuto prípadu bol zamietnutý alebo nie ste prihlásený cez overený Google účet.';
    element.hidden = false;
    return;
  }
  element.textContent =
    errorMessages.get(rawMessage) || rawMessage || 'Operáciu sa nepodarilo dokončiť. Skúste to znova.';
  element.hidden = false;
}

function clearMessage(element) {
  element.hidden = true;
  element.textContent = '';
}

function showNotice(text) {
  chatNotice.textContent = text;
  chatNotice.hidden = false;
}

function generateRoomPassword() {
  const bytes = new Uint32Array(2);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    bytes[0] = Math.floor(Math.random() * 10000);
    bytes[1] = Math.floor(Math.random() * 10000);
  }
  const word = passwordWords[bytes[0] % passwordWords.length];
  const digits = String(1000 + (bytes[1] % 9000));
  return `${word}-${digits}`;
}

function safeStorageGet(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(storage, key, value) {
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage errors in restricted iframes.
  }
}

function safeStorageRemove(storage, key) {
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage errors in restricted iframes.
  }
}

function loadRecentCases() {
  try {
    const raw = safeStorageGet(localStorage, recentCasesKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item) => item && typeof item.id === 'string' && typeof item.case_code === 'string')
      : [];
  } catch {
    return [];
  }
}

function saveRecentCase(caseData, participantName, password = '') {
  const existing = loadRecentCases().find((item) => item.id === caseData.id);
  const rememberedPassword = password || casePassword || existing?.password || '';
  const list = loadRecentCases().filter((item) => item.id !== caseData.id);
  list.unshift({
    id: caseData.id,
    case_code: caseData.case_code,
    title: caseData.title,
    participantName,
    ...(rememberedPassword ? { password: rememberedPassword } : {}),
    updatedAt: Date.now(),
  });
  safeStorageSet(localStorage, recentCasesKey, JSON.stringify(list.slice(0, 6)));
  renderRecentCases();
}

function getRememberedCasePassword(caseId) {
  return loadRecentCases().find((item) => item.id === caseId)?.password || '';
}

function removeRecentCase(caseId) {
  const list = loadRecentCases().filter((item) => item.id !== caseId);
  safeStorageSet(localStorage, recentCasesKey, JSON.stringify(list));
  renderRecentCases();
}

function renderRecentCases() {
  const container = $('#recent-cases');
  const listEl = $('#recent-cases-list');
  const items = loadRecentCases();
  listEl.replaceChildren();
  container.hidden = items.length === 0;
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recent-item';
    const main = document.createElement('div');
    main.className = 'recent-item-main';
    const title = document.createElement('strong');
    title.textContent = item.title;
    const meta = document.createElement('span');
    meta.className = 'recent-item-meta';
    meta.textContent = `${item.case_code} · ${item.participantName}`;
    main.append(title, meta);
    const action = document.createElement('span');
    action.className = 'recent-item-action';
    action.textContent = 'Otvoriť →';
    btn.append(main, action);
    btn.addEventListener('click', () => {
      void resumeRecentCase(item);
    });
    listEl.append(btn);
  }
}

async function resumeRecentCase(item) {
  if (lobbyBusy) return;
  clearMessage(loginError);
  setLobbyBusy(true);
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (data.session?.user) {
      try {
        await openCase(item.id, data.session.user);
        if (item.password) casePassword = item.password;
        return;
      } catch (openError) {
        if (!(openError instanceof CaseUnavailableError)) throw openError;
      }
    }
    switchTab('join');
    $('#join-case-code').value = item.case_code;
    $('#join-password').value = item.password || '';
    if (item.password) {
      setLobbyBusy(false);
      await verifyAndPreviewJoin(item.case_code, item.password, { fromLink: true });
      return;
    }
    $('#join-manual-details').open = true;
    $('#join-password').focus();
    showError(loginError, new Error(`Pre opätovný vstup do ${item.case_code} zadajte heslo miestnosti.`));
  } catch (error) {
    showError(loginError, error);
  } finally {
    setLobbyBusy(false);
  }
}

function switchTab(tab) {
  const isCreate = tab === 'create';
  $('#create-panel').hidden = !isCreate;
  $('#join-panel').hidden = isCreate;
  if (!isCreate) {
    joinForm.hidden = false;
    $('#join-panel-title').textContent = 'Pripojiť sa cez odkaz';
  }
  clearMessage(loginError);
}

function renderParticipantInputs(existingValues = null) {
  const values =
    existingValues ?? [...participantsInputs.querySelectorAll('input')].map((input) => input.value);
  participantsInputs.replaceChildren();
  for (let index = 0; index < participantCount; index += 1) {
    const field = document.createElement('div');
    field.className = 'participant-field';
    const head = document.createElement('div');
    head.className = 'participant-field-head';
    const label = document.createElement('label');
    label.htmlFor = `participant-${index + 1}`;
    label.textContent = index === 0 ? 'Vaše meno' : index === 1 ? 'Druhá strana' : `Účastník ${index + 1}`;
    head.append(label);
    if (index >= 2) {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'participant-remove';
      removeBtn.setAttribute('aria-label', `Odstrániť účastníka ${index + 1}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        const current = [...participantsInputs.querySelectorAll('input')].map((el) => el.value);
        current.splice(index, 1);
        participantCount = Math.max(2, participantCount - 1);
        renderParticipantInputs(current);
      });
      head.append(removeBtn);
    }
    const input = document.createElement('input');
    input.id = label.htmlFor;
    input.autocomplete = 'off';
    input.maxLength = 60;
    input.placeholder = index === 0 ? defaultCreatorName() : index === 1 ? 'Druhá strana' : `Účastník ${index + 1}`;
    input.value = values[index] ?? (index === 0 ? defaultCreatorName() : index === 1 ? 'Druhá strana' : '');
    field.append(head, input);
    participantsInputs.append(field);
  }
  $('#add-participant-button').hidden = participantCount >= 8;
}

function setLobbyBusy(busy) {
  lobbyBusy = busy;
  document
    .querySelectorAll(
      '#google-signin-button, #google-signout-button, #toggle-advanced-button, #open-join-button, #back-to-create-button, #create-room-form input, #create-room-form button, #join-room-form input, #join-room-form button, #join-pin-form input, #join-pin-form button, .recent-item',
    )
    .forEach((element) => {
      element.disabled = busy;
    });
}

async function ensureUser(name = '') {
  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (sessionData.session?.user) return sessionData.session.user;
    const { data, error } = await supabase.auth.signInAnonymously({
      options: { data: { display_name: name || 'Účastník' } },
    });
    if (error) throw error;
    if (!data.user) throw new Error('Nepodarilo sa vytvoriť reláciu.');
    return data.user;
  } catch (error) {
    if (isNetworkFetchError(error) && switchToLocalFallback()) {
      return ensureUser(name);
    }
    throw error;
  }
}

async function stopListening() {
  if (!channel) return;
  const oldChannel = channel;
  channel = undefined;
  onlineParticipants.clear();
  await supabase.removeChannel(oldChannel);
}

function setPhase(phase) {
  const phaseIndex = { intake: 0, exploration: 0, needs: 1, compromise: 2, resolved: 3 }[phase] ?? 0;
  document.querySelectorAll('[data-phase-step]').forEach((step, index) => {
    step.classList.toggle('is-active', index === phaseIndex);
    step.classList.toggle('is-complete', index < phaseIndex);
    if (index === phaseIndex) step.setAttribute('aria-current', 'step');
    else step.removeAttribute('aria-current');
  });
}

function renderPresence() {
  const bar = $('#presence-bar');
  if (!bar || !currentCase) return;
  bar.replaceChildren();
  for (const name of currentCase.participants || []) {
    const isOnline = name === currentParticipant || onlineParticipants.has(name);
    const item = document.createElement('span');
    item.className = `presence-item${isOnline ? ' is-online' : ''}`;
    const dot = document.createElement('span');
    dot.className = 'presence-dot';
    dot.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = isOnline ? `${name} (aktívny)` : name;
    item.append(dot, label);
    bar.append(item);
  }
  syncInlineShareBar();
}

function syncPresenceFromChannel() {
  onlineParticipants.clear();
  if (currentParticipant) onlineParticipants.add(currentParticipant);
  if (typeof channel?.presenceState === 'function') {
    const state = channel.presenceState();
    for (const entries of Object.values(state || {})) {
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (typeof entry?.participant_name === 'string') {
          onlineParticipants.add(entry.participant_name);
        }
      }
    }
  }
  renderPresence();
}

function renderMemoryPanel() {
  if (!currentCase) return;
  const memory =
    currentCase.case_memory && typeof currentCase.case_memory === 'object' && !Array.isArray(currentCase.case_memory)
      ? currentCase.case_memory
      : {};

  const fillList = (selector, items, emptyText) => {
    const el = $(selector);
    el.replaceChildren();
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'memory-empty';
      li.textContent = emptyText;
      el.append(li);
      return;
    }
    for (const text of items) {
      const li = document.createElement('li');
      li.textContent = text;
      el.append(li);
    }
  };

  fillList('#memory-facts', Array.isArray(memory.facts) ? memory.facts : [], 'Zatiaľ bez zaznamenaných faktov.');
  const needsList =
    memory.needs && typeof memory.needs === 'object' && !Array.isArray(memory.needs)
      ? Object.entries(memory.needs).map(([name, value]) => {
          const description = typeof value === 'string' ? value : JSON.stringify(value);
          return `${name}: ${description}`;
        })
      : [];
  fillList('#memory-needs', needsList, 'Zatiaľ bez zaznamenaných potrieb.');
  fillList(
    '#memory-questions',
    Array.isArray(memory.open_questions) ? memory.open_questions : [],
    'Žiadne otvorené otázky.',
  );

  const agreementLabels = {
    pending: 'Čaká na potvrdenie',
    accepted: 'Prijatá',
    rejected: 'Odmietnutá',
  };
  const agreementItems = [...agreements.values()].map((ag, idx) => {
    const firstLine = (ag.proposal_text || '').split(/\r?\n/)[0]?.trim() || 'Návrh dohody';
    const preview = firstLine.length > 65 ? `${firstLine.slice(0, 62)}…` : firstLine;
    return `Dohoda ${idx + 1} (${agreementLabels[ag.status] || ag.status}): ${preview}`;
  });
  fillList('#memory-agreements', agreementItems, 'Zatiaľ nebola navrhnutá žiadna dohoda.');
}

function renderCase(data) {
  currentCase = data;
  safeStorageSet(
    sessionStorage,
    sessionCaseKey,
    JSON.stringify({
      id: data.id,
      case_code: data.case_code,
      title: data.title,
      participantName: currentParticipant,
      ...(casePassword ? { password: casePassword } : {}),
      participants: data.participants,
      phase: data.phase,
      pace_status: data.pace_status,
    }),
  );
  if (currentParticipant) saveRecentCase(data, currentParticipant);
  $('#case-title-display').textContent = data.title;
  $('#case-code-badge').textContent = data.case_code;
  $('#current-user').textContent = currentParticipant;
  const pace = {
    calm: 'Pokojné tempo',
    active: 'Aktívne tempo',
    slow_down: 'Spomaľme',
  }[data.pace_status];
  $('#pace-indicator').dataset.pace = pace ? data.pace_status : 'unavailable';
  $('#tension-label').textContent = pace || 'Nedostupné';
  setPhase(data.phase);
  renderPresence();
  renderMemoryPanel();
  updateChatMood();
}

function updateCooldownUI() {
  const now = Date.now();
  const medLeft = Math.max(0, Math.ceil((mediateCooldownUntil - now) / 1000));
  const coachLeft = Math.max(0, Math.ceil((coachCooldownUntil - now) / 1000));

  const medBtn = $('#mediate-button');
  const medLabel = medBtn.querySelector('.mediator-label');
  if (mediateInFlight) {
    medBtn.disabled = true;
    medLabel.textContent = 'Mediátor premýšľa…';
  } else if (medLeft > 0) {
    medBtn.disabled = true;
    medLabel.textContent = `Zavolať mediátora (${medLeft} s)`;
  } else {
    medBtn.disabled = false;
    medLabel.textContent = 'Zavolať mediátora';
  }

  const coachBtn = $('#coach-button');
  const coachLabel = coachBtn.querySelector('.coach-label');
  if (coachInFlight) {
    coachBtn.disabled = true;
    coachLabel.textContent = 'Kouč premýšľa…';
  } else if (coachLeft > 0) {
    coachBtn.disabled = true;
    coachLabel.textContent = `Súkromný kouč (${coachLeft} s)`;
  } else {
    coachBtn.disabled = false;
    coachLabel.textContent = 'Súkromný kouč';
  }

  if (medLeft === 0 && coachLeft === 0 && cooldownInterval) {
    clearInterval(cooldownInterval);
    cooldownInterval = undefined;
  }
}

function startCooldown(kind, seconds) {
  const target = Date.now() + Math.max(1, seconds) * 1000;
  if (kind === 'mediate') mediateCooldownUntil = Math.max(mediateCooldownUntil, target);
  else coachCooldownUntil = Math.max(coachCooldownUntil, target);
  updateCooldownUI();
  if (!cooldownInterval) {
    cooldownInterval = setInterval(updateCooldownUI, 250);
  }
}

function createSafetyCard() {
  const card = document.createElement('section');
  card.className = 'safety-card';
  const heading = document.createElement('h3');
  heading.textContent = 'Bezpečie je na prvom mieste';
  const notice = document.createElement('p');
  notice.textContent = safetyNotice;
  const contacts = document.createElement('ul');
  const entries = [
    { label: 'Pri bezprostrednom ohrození v EÚ: 112', href: 'tel:112' },
    { label: 'Slovensko – linka pre ženy zažívajúce násilie: 0800 212 212', href: 'tel:0800212212' },
  ];
  entries.forEach(({ label, href }) => {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    item.append(link);
    contacts.append(item);
  });
  const location = document.createElement('p');
  location.textContent =
    'Mimo EÚ kontaktujte miestne tiesňové služby. Linka pre ženy na Slovensku je bezplatná a dostupná nonstop.';
  card.append(heading, notice, contacts, location);
  return card;
}

function addAgreementControls(article, agreementId) {
  const agreement = agreements.get(agreementId);
  const status = document.createElement('p');
  status.className = 'agreement-status';
  if (!agreement) {
    status.textContent = 'Načítava sa stav dohody…';
    article.append(status);
    return;
  }
  const labels = {
    pending: 'Čaká na potvrdenie všetkých účastníkov',
    accepted: 'Dohoda je prijatá',
    rejected: 'Dohoda bola odmietnutá',
  };
  status.textContent = labels[agreement.status] || agreement.status;
  article.append(status);

  const signatures = document.createElement('p');
  signatures.className = 'agreement-signatures';
  const participants = currentCase?.participants || [];
  participants.forEach((name, idx) => {
    if (idx > 0) signatures.append(' · ');
    const accepted = agreement.accepted_by.includes(name);
    const span = document.createElement('span');
    if (accepted) span.className = 'is-accepted';
    const state = accepted ? 'súhlasí' : agreement.status === 'pending' ? 'čaká sa' : 'nepotvrdené';
    span.textContent = `${name} (${state})`;
    signatures.append(span);
  });
  article.append(signatures);

  if (agreement.status !== 'pending') return;
  const controls = document.createElement('div');
  controls.className = 'agreement-actions';
  for (const [label, accept] of [
    ['Súhlasím s dohodou', true],
    ['Odmietnuť', false],
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = accept ? 'button button-primary' : 'button button-quiet';
    button.textContent = label;
    button.disabled = accept && agreement.accepted_by.includes(currentParticipant);
    button.addEventListener('click', async () => {
      controls.querySelectorAll('button').forEach((item) => {
        item.disabled = true;
      });
      clearMessage(chatError);
      const { data, error } = await supabase.rpc('respond_to_agreement', {
        p_case_id: currentCase?.id,
        p_agreement_id: agreementId,
        p_accept: accept,
      });
      if (error) {
        showError(chatError, error);
        renderMessages();
        return;
      }
      if (currentCase?.id !== agreement.case_id) return;
      agreements.set(agreementId, data);
      renderMessages();
      renderMemoryPanel();
      await refreshCase().catch((err) => showError(currentCase ? chatError : loginError, err));
    });
    controls.append(button);
  }
  const suggest = document.createElement('button');
  suggest.type = 'button';
  suggest.className = 'button button-quiet';
  suggest.textContent = 'Navrhnúť úpravu';
  suggest.addEventListener('click', () => {
    if (!messageInput.value.trim()) messageInput.value = 'Navrhujem upraviť dohodu: ';
    showNotice('Napíšte a odošlite svoju navrhovanú úpravu do rozhovoru.');
    messageInput.focus();
  });
  controls.insertBefore(suggest, controls.lastElementChild);
  article.append(controls);
}

function renderMessage(message) {
  if (message.message_type === 'system') {
    const notice = document.createElement('div');
    notice.className = 'message-system';
    notice.textContent = `${message.message} · ${timeFormatter.format(new Date(message.created_at))}`;
    return notice;
  }

  const article = document.createElement('article');
  const data = message.structured_data;
  const structured = data && typeof data === 'object' && !Array.isArray(data);
  const isMediatorCard =
    message.is_mediator || message.message_type === 'mediator' || message.message_type === 'agreement' || structured;
  const isAiMediator = message.is_mediator || message.message_type === 'mediator' || structured;
  article.className = `message${message.sender_id === currentUser?.id && !isMediatorCard ? ' message-own' : ''}${isMediatorCard ? ' message-mediator mediator-card' : ''}`;

  const meta = document.createElement('div');
  meta.className = 'message-meta';
  const sender = document.createElement('strong');
  sender.className = isAiMediator ? 'mediator-badge' : '';
  sender.textContent = isAiMediator ? '✳ AI Mediátor' : message.sender_name;
  const time = document.createElement('time');
  time.className = 'message-time';
  time.dateTime = message.created_at;
  time.textContent = timeFormatter.format(new Date(message.created_at));
  meta.append(sender, time);

  const body = document.createElement('p');
  body.className = 'message-body';
  body.textContent = structured && typeof data.summary === 'string' ? data.summary : message.message;
  article.append(meta, body);

  if (structured) {
    if (data.safety_alert === true) {
      article.append(createSafetyCard());
      return article;
    }
    if (Array.isArray(data.detected_patterns) && data.detected_patterns.length) {
      const cleanPatterns = data.detected_patterns.filter((item) => typeof item === 'string');
      if (cleanPatterns.length) {
        const patternLine = document.createElement('p');
        patternLine.className = 'pattern-line';
        const strong = document.createElement('strong');
        strong.textContent = 'Všimnuté vzorce: ';
        patternLine.append(strong, cleanPatterns.join(' · '));
        article.append(patternLine);
      }
    }
    if (Array.isArray(data.participant_perspectives) && data.participant_perspectives.length) {
      const perspectives = data.participant_perspectives.filter(
        (item) => item && typeof item.name === 'string' && typeof item.underlying_need === 'string',
      );
      if (perspectives.length) {
        const heading = document.createElement('p');
        heading.className = 'card-label';
        heading.textContent = 'Možné potreby účastníkov';
        const grid = document.createElement('div');
        grid.className = 'needs-grid';
        perspectives.forEach((item) => {
          const box = document.createElement('div');
          box.className = 'need-item';
          const name = document.createElement('strong');
          name.textContent = item.name;
          const need = document.createElement('p');
          need.textContent = item.underlying_need;
          box.append(name, need);
          grid.append(box);
        });
        article.append(heading, grid);
      }
    }
    if (typeof data.suggested_reframe === 'string' && data.suggested_reframe) {
      const box = document.createElement('div');
      box.className = 'reframe-box';
      const heading = document.createElement('p');
      heading.className = 'card-label';
      heading.textContent = 'Odporúčaný Ja-výrok';
      const text = document.createElement('p');
      text.className = 'reframe-text';
      text.textContent = data.suggested_reframe;
      const use = document.createElement('button');
      use.type = 'button';
      use.className = 'button button-quiet';
      use.textContent = 'Použiť formuláciu';
      use.addEventListener('click', () => {
        messageInput.value = data.suggested_reframe;
        messageInput.focus();
      });
      box.append(heading, text, use);
      article.append(box);
    }
  }

  const agreement = message.agreement_id && agreements.get(message.agreement_id);
  const proposal = agreement?.proposal_text || data?.agreement_proposal;
  if ((typeof proposal === 'string' && proposal) || message.agreement_id || message.message_type === 'agreement') {
    const card = document.createElement('section');
    card.className = 'agreement-card';
    const title = document.createElement('h3');
    title.textContent = 'Návrh dohody';
    card.append(title);
    if (typeof proposal === 'string' && proposal) {
      const list = document.createElement('ul');
      list.className = 'agreement-points';
      proposal
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .forEach((line) => {
          const item = document.createElement('li');
          item.textContent = line.replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, '');
          list.append(item);
        });
      card.append(list);
    }
    if (message.agreement_id) addAgreementControls(card, message.agreement_id);
    else if (message.message_type === 'agreement') {
      const status = document.createElement('p');
      status.className = 'agreement-status';
      status.textContent = 'Stav dohody nie je dostupný.';
      card.append(status);
    }
    article.append(card);
  }
  return article;
}

function renderMessages(newMessageId = null) {
  const nearBottom = messagesElement.scrollHeight - messagesElement.scrollTop - messagesElement.clientHeight < 100;
  const sorted = [...messages.values()].sort((a, b) => Number(a.id) - Number(b.id));
  messagesElement.replaceChildren(
    ...sorted.map((message) => {
      const node = renderMessage(message);
      if (String(message.id) === newMessageId) node.classList.add('is-new');
      return node;
    }),
  );
  messagesElement.hidden = sorted.length === 0;
  $('#chat-empty').hidden = sorted.length > 0;
  updateChatMood();
  if (nearBottom) messagesElement.scrollTop = messagesElement.scrollHeight;
}

async function refreshCase() {
  if (!currentCase) return;
  const caseId = currentCase.id;
  const version = caseVersion;
  const { data, error } = await supabase
    .from('conflict_cases')
    .select('id, case_code, title, participants, phase, pace_status, case_memory')
    .eq('id', caseId)
    .maybeSingle();
  if (version !== caseVersion) return;
  if (error) showError(chatError, error);
  else if (data) renderCase(data);
  else {
    removeRecentCase(caseId);
    await closeCase();
    showError(loginError, new Error('Prípad bol zmazaný alebo už nie je dostupný.'));
  }
}

async function openCase(caseId, user) {
  const version = ++caseVersion;
  const [caseResponse, memberResponse] = await Promise.all([
    supabase
      .from('conflict_cases')
      .select('id, case_code, title, participants, phase, pace_status, case_memory')
      .eq('id', caseId)
      .maybeSingle(),
    supabase
      .from('case_members')
      .select('participant_name')
      .eq('case_id', caseId)
      .eq('user_id', user.id)
      .maybeSingle(),
  ]);
  if (version !== caseVersion) return;
  if (caseResponse.error) throw caseResponse.error;
  if (memberResponse.error) throw memberResponse.error;
  if (!caseResponse.data || !memberResponse.data) throw new CaseUnavailableError('Prípad nie je dostupný.');

  await stopListening();
  if (version !== caseVersion) return;
  currentUser = user;
  currentParticipant = memberResponse.data.participant_name;
  if (!casePassword) {
    const remembered = getRememberedCasePassword(caseId);
    if (remembered) casePassword = remembered;
  }
  messages.clear();
  agreements.clear();
  onlineParticipants.clear();
  onlineParticipants.add(currentParticipant);
  renderCase(caseResponse.data);

  const pageUrl = new URL(window.location.href);
  if (pageUrl.searchParams.has('case')) {
    pageUrl.searchParams.delete('case');
    window.history.replaceState(window.history.state, '', pageUrl);
  }
  loginView.hidden = true;
  chatView.hidden = false;
  shareBarDismissed = false;
  shareBarPinnedOpen = false;
  manualChatMood = null;
  syncInlineShareBar();
  updateChatMood();
  clearMessage(loginError);
  clearMessage(chatError);
  clearMessage(chatNotice);
  renderMessages();

  const receiveMessage = ({ eventType, new: message }) => {
    if (version !== caseVersion) return;
    const id = String(message.id);
    const isNew = eventType === 'INSERT' && !messages.has(id);
    if (isNew) manualChatMood = null;
    messages.set(id, message);
    trimMessages();
    renderMessages(isNew ? id : null);
  };

  channel = supabase
    .channel(`case:${caseId}`, { config: { presence: { key: user.id } } })
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `case_id=eq.${caseId}` },
      receiveMessage,
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'chat_messages', filter: `case_id=eq.${caseId}` },
      receiveMessage,
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'case_agreements', filter: `case_id=eq.${caseId}` },
      ({ eventType, new: agreement, old }) => {
        if (version !== caseVersion) return;
        if (eventType === 'DELETE') agreements.delete(old.id);
        else agreements.set(agreement.id, agreement);
        renderMessages();
        renderMemoryPanel();
      },
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'conflict_cases', filter: `id=eq.${caseId}` },
      () => {
        if (version === caseVersion) {
          void refreshCase().catch((err) => showError(currentCase ? chatError : loginError, err));
        }
      },
    )
    .on(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: 'conflict_cases', filter: `id=eq.${caseId}` },
      () => {
        if (version === caseVersion) {
          removeRecentCase(caseId);
          void closeCase().then(() => {
            showError(loginError, new Error('Tento prípad bol natrvalo zmazaný.'));
          });
        }
      },
    )
    .on('presence', { event: 'sync' }, () => {
      if (version === caseVersion) syncPresenceFromChannel();
    })
    .subscribe((status) => {
      if (version !== caseVersion) return;
      if (status === 'SUBSCRIBED') {
        if (typeof channel?.track === 'function') {
          void channel.track({ participant_name: currentParticipant });
        }
        void loadCaseData(caseId, version).catch((error) => showError(chatError, error));
        void refreshCase().catch((err) => showError(currentCase ? chatError : loginError, err));
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        showError(chatError, new Error('Pripojenie k živému prípadu zlyhalo.'));
      }
    });
  void loadCaseData(caseId, version).catch((error) => showError(chatError, error));
}

async function loadCaseData(caseId, version) {
  const messageSnapshot = new Map(messages);
  const agreementSnapshot = new Map(agreements);
  const [messageResponse, agreementResponse] = await Promise.all([
    supabase
      .from('chat_messages')
      .select(
        'id, case_id, sender_id, sender_name, message, is_mediator, message_type, structured_data, agreement_id, created_at',
      )
      .eq('case_id', caseId)
      .order('id', { ascending: false })
      .limit(100),
    supabase
      .from('case_agreements')
      .select('id, case_id, proposal_text, accepted_by, status, created_at')
      .eq('case_id', caseId),
  ]);
  if (version !== caseVersion) return;
  if (messageResponse.error || agreementResponse.error) {
    showError(chatError, messageResponse.error || agreementResponse.error);
    return;
  }
  messageResponse.data.forEach((message) => {
    const id = String(message.id);
    if (messages.get(id) === messageSnapshot.get(id)) messages.set(id, message);
  });
  agreementResponse.data.forEach((agreement) => {
    if (agreements.get(agreement.id) === agreementSnapshot.get(agreement.id)) {
      agreements.set(agreement.id, agreement);
    }
  });
  trimMessages();
  renderMessages();
  renderMemoryPanel();
}

function trimMessages() {
  const ids = [...messages.keys()].sort((a, b) => Number(a) - Number(b));
  while (ids.length > 150) messages.delete(ids.shift());
}

function closeCoach() {
  coachDrawer.hidden = true;
  coachResult.textContent = '';
  coachSuggestion = '';
  coachUse.hidden = true;
}

function closeMemoryPanel() {
  memoryPanel.hidden = true;
  memoryButton.setAttribute('aria-expanded', 'false');
}

function closeTimeout() {
  clearInterval(timeoutTimer);
  timeoutTimer = undefined;
  timeoutOverlay.hidden = true;
  chatView.inert = false;
  $('#timeout-button').focus();
}

function startTimeoutCountdown(minutes) {
  selectedPauseMinutes = minutes;
  document.querySelectorAll('.duration-button').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.minutes) === minutes);
  });
  clearInterval(timeoutTimer);
  const endsAt = Date.now() + minutes * 60_000;
  const update = () => {
    const remaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    $('#timeout-countdown').textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
    if (remaining === 0) closeTimeout();
  };
  update();
  timeoutTimer = setInterval(update, 250);
}

async function closeCase() {
  caseVersion += 1;
  currentCase = undefined;
  currentParticipant = undefined;
  casePassword = undefined;
  shareBarDismissed = false;
  shareBarPinnedOpen = false;
  manualChatMood = null;
  chatView.dataset.mood = 'default';
  clearTimeout(copyLabelResetTimer);
  clearTimeout(inlineCopyResetTimer);
  copyLabelResetTimer = undefined;
  inlineCopyResetTimer = undefined;
  const inviteLabel = $('#copy-invite-button .invite-label');
  if (inviteLabel) inviteLabel.textContent = 'Pozvať';
  const inlineBar = $('#inline-share-bar');
  if (inlineBar) inlineBar.hidden = true;
  for (const dialog of [inviteDialog, agreementDialog, exportDialog, deleteDialog]) {
    if (dialog?.open) dialog.close();
  }
  safeStorageRemove(sessionStorage, sessionCaseKey);
  closeCoach();
  closeMemoryPanel();
  if (!timeoutOverlay.hidden) closeTimeout();
  const stopping = stopListening();
  messages.clear();
  agreements.clear();
  messagesElement.replaceChildren();
  messageInput.value = '';
  modeSelect.value = 'auto';
  chatView.hidden = true;
  loginView.hidden = false;
  switchTab('create');
  renderRecentCases();
  await stopping;
}

/* Lobby Event Wiring */
$('#google-signin-button').addEventListener('click', async () => {
  if (lobbyBusy) return;
  clearMessage(loginError);
  setLobbyBusy(true);
  try {
    const { data, error } = await supabase.auth.signInWithGoogle();
    if (error) throw error;
    if (data?.user) {
      updateAuthBar(data.user);
      if (pendingInviteFromLink) {
        const invite = pendingInviteFromLink;
        pendingInviteFromLink = null;
        resetAuthPrompt();
        setLobbyBusy(false);
        await verifyAndPreviewJoin(invite.code, invite.password, { fromLink: true });
        return;
      }
    }
  } catch (error) {
    showError(loginError, error);
  } finally {
    setLobbyBusy(false);
  }
});

$('#google-signout-button').addEventListener('click', async () => {
  clearMessage(loginError);
  pendingInviteFromLink = null;
  if (currentCase) await closeCase();
  await supabase.auth.signOut();
  updateAuthBar(null);
});

$('#toggle-advanced-button').addEventListener('click', () => {
  const panel = $('#create-advanced-panel');
  const opening = panel.hidden;
  panel.hidden = !opening;
  $('#toggle-advanced-button').setAttribute('aria-expanded', String(opening));
  $('#toggle-advanced-button').textContent = opening ? 'Skryť možnosti' : 'Upraviť mená';
});

$('#open-join-button').addEventListener('click', () => {
  resetJoinPreview();
  switchTab('join');
  $('#join-case-code').focus();
});

$('#back-to-create-button').addEventListener('click', () => {
  resetJoinPreview();
  switchTab('create');
});

$('#add-participant-button').addEventListener('click', () => {
  if (participantCount >= 8) return;
  participantCount += 1;
  renderParticipantInputs();
  const inputs = participantsInputs.querySelectorAll('input');
  inputs[inputs.length - 1]?.focus();
});

$('#regenerate-password').addEventListener('click', () => {
  const input = $('#create-password');
  input.value = generateRoomPassword();
  input.type = 'text';
  $('#toggle-create-password').textContent = 'Skryť';
});

function bindPasswordToggle(buttonSelector, inputSelector) {
  $(buttonSelector).addEventListener('click', () => {
    const input = $(inputSelector);
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    $(buttonSelector).textContent = showing ? 'Zobraziť' : 'Skryť';
  });
}
bindPasswordToggle('#toggle-create-password', '#create-password');
bindPasswordToggle('#toggle-join-password', '#join-password');

$('#clear-recent-button').addEventListener('click', () => {
  safeStorageRemove(localStorage, recentCasesKey);
  renderRecentCases();
});

/* Smart invite paste on Join tab (auto-verifies shareable links immediately) */
$('#join-case-code').addEventListener('paste', (event) => {
  const pasted = event.clipboardData?.getData('text') || '';
  const parsed = parseInviteInput(pasted);
  if (parsed.code && (parsed.password || pasted.trim().length > 10)) {
    event.preventDefault();
    $('#join-case-code').value = parsed.code;
    resetJoinPreview();
    if (parsed.password) {
      $('#join-password').value = parsed.password;
      void verifyAndPreviewJoin(parsed.code, parsed.password, { fromLink: true });
    } else {
      $('#join-manual-details').open = true;
      $('#join-password').focus();
    }
  }
});

function resetJoinPreview() {
  previewCase = undefined;
  selectedJoinName = '';
  selectedJoinProtected = false;
  rolePicker.hidden = true;
  roleButtons.replaceChildren();
  joinPinForm.hidden = true;
  joinPinInput.value = '';
}

headerMoreToggle.addEventListener('click', () => {
  const expanded = headerMoreToggle.getAttribute('aria-expanded') === 'true';
  headerMoreToggle.setAttribute('aria-expanded', String(!expanded));
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('.header-more')) headerMoreToggle.setAttribute('aria-expanded', 'false');
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && headerMoreToggle.getAttribute('aria-expanded') === 'true') {
    headerMoreToggle.setAttribute('aria-expanded', 'false');
    headerMoreToggle.focus();
  }
});

$('#create-password').value = generateRoomPassword();
renderParticipantInputs();
renderRecentCases();

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (lobbyBusy) return;
  clearMessage(loginError);
  setLobbyBusy(true);
  try {
    let user = await ensureUser();
    const rawInputs = [...participantsInputs.querySelectorAll('input')].map((input) => input.value.trim());
    const fallbackFirst = defaultCreatorName(user);
    const names = rawInputs.map((name, index) => {
      if (name) return name;
      if (index === 0) return fallbackFirst;
      if (index === 1) return fallbackFirst === 'Druhá strana' ? 'Účastník 2' : 'Druhá strana';
      return `Účastník ${index + 1}`;
    });
    const rawTitle = $('#create-title').value.trim();
    const title = rawTitle.length >= 2 ? rawTitle : 'Súkromný rozhovor';
    const password = $('#create-password').value.trim() || generateRoomPassword();
    const creatorPin = $('#create-pin').value.trim();

    if (new Set(names).size !== names.length) {
      throw new Error('Mená účastníkov musia byť odlišné.');
    }
    if (new TextEncoder().encode(password).length > 72) {
      throw new Error('Heslo môže mať najviac 72 bajtov.');
    }
    if (creatorPin && (creatorPin.length < 4 || creatorPin.length > 12)) {
      throw new Error('Osobný PIN musí mať 4 až 12 znakov.');
    }

    const rpcPayload = {
      p_title: title,
      p_password: password,
      p_participants: names,
      p_creator_name: names[0],
      ...(creatorPin ? { p_creator_pin: creatorPin } : {}),
    };
    let { data, error } = await supabase.rpc('create_conflict_case', rpcPayload);
    if (error && isNetworkFetchError(error) && switchToLocalFallback()) {
      user = await ensureUser(names[0]);
      ({ data, error } = await supabase.rpc('create_conflict_case', rpcPayload));
    }
    if (error) throw error;
    try {
      casePassword = password;
      await openCase(data.id, user);
      if (currentCase?.id === data.id) {
        casePassword = password;
        saveRecentCase(currentCase, currentParticipant, password);
        shareBarDismissed = false;
        shareBarPinnedOpen = true;
        syncInlineShareBar();
        showNotice('Miestnosť je pripravená — skopírujte odkaz vyššie a pošlite ho ďalšiemu členovi.');
      }
    } catch {
      throw new Error(
        `Prípad bol vytvorený s kódom ${data.case_code}, ale nepodarilo sa ho otvoriť. Použite kód a heslo na opätovný vstup.`,
      );
    }
    createForm.reset();
    $('#create-advanced-panel').hidden = true;
    $('#toggle-advanced-button').setAttribute('aria-expanded', 'false');
    $('#toggle-advanced-button').textContent = 'Upraviť mená';
    participantCount = 2;
    $('#create-password').value = generateRoomPassword();
    renderParticipantInputs([defaultCreatorName(user), 'Druhá strana']);
  } catch (error) {
    showError(loginError, error);
  } finally {
    setLobbyBusy(false);
  }
});

joinForm.addEventListener('input', resetJoinPreview);

async function completeJoinAsRole(name, pin = '') {
  if (lobbyBusy || !previewCase || !name) return;
  clearMessage(loginError);
  if (selectedJoinProtected && !pin) {
    showError(loginError, new Error('Zadajte osobný PIN pre zvolené meno.'));
    joinPinInput.focus();
    return;
  }
  if (pin && (pin.length < 4 || pin.length > 12)) {
    showError(loginError, new Error('Osobný PIN musí mať 4 až 12 znakov.'));
    joinPinInput.focus();
    return;
  }
  setLobbyBusy(true);
  try {
    const joiningCase = previewCase;
    const rpcPayload = {
      p_case_code: joiningCase.code,
      p_password: joiningCase.password,
      p_participant_name: name,
      ...(pin ? { p_participant_pin: pin } : {}),
    };
    const { error: joinError } = await supabase.rpc('join_conflict_case', rpcPayload);
    if (joinError) throw joinError;
    casePassword = joiningCase.password;
    await openCase(joiningCase.data.id, joiningCase.user);
    if (currentCase?.id === joiningCase.data.id) {
      casePassword = joiningCase.password;
      saveRecentCase(currentCase, currentParticipant, joiningCase.password);
    }
    resetJoinPreview();
    joinForm.reset();
    $('#join-manual-details').open = false;
  } catch (joinError) {
    showError(loginError, joinError);
    if (joinError?.message === 'Invalid personal PIN') {
      joinPinInput.select();
    }
  } finally {
    setLobbyBusy(false);
  }
}

async function verifyAndPreviewJoin(rawCodeInput, rawPasswordInput, { fromLink = false } = {}) {
  if (lobbyBusy) return;
  clearMessage(loginError);
  setLobbyBusy(true);
  resetJoinPreview();
  try {
    const rawCode = String(rawCodeInput || '').trim();
    const extracted = parseInviteInput(rawCode);
    const code = (extracted.code || rawCode).toUpperCase();
    if (!/^MED-[A-F0-9]{6}$/.test(code)) {
      throw new Error('Vložte platný zdieľací odkaz alebo kód vo formáte MED-A1B2C3.');
    }
    $('#join-case-code').value = code;
    const password = rawPasswordInput || extracted.password || '';
    if (!password) {
      $('#join-manual-details').open = true;
      $('#join-password').focus();
      throw new Error('Ak nemáte zdieľací odkaz, zadajte aj heslo miestnosti nižšie.');
    }
    $('#join-password').value = password;

    let user = await ensureUser();
    let { data, error } = await supabase.rpc('join_conflict_case', {
      p_case_code: code,
      p_password: password,
    });
    if (error && isNetworkFetchError(error) && switchToLocalFallback()) {
      user = await ensureUser();
      ({ data, error } = await supabase.rpc('join_conflict_case', {
        p_case_code: code,
        p_password: password,
      }));
    }
    if (error) {
      if (fromLink && usingLocalFallback && /invalid case code/i.test(String(error.message || ''))) {
        throw new Error(
          'Miestnosť sa v tomto prehliadači nenašla. V lokálnom režime funguje zdieľací odkaz v rámci tohto istého prehliadača (aj v novom okne).',
        );
      }
      throw error;
    }

    try {
      casePassword = password;
      await openCase(data.id, user);
      if (currentCase?.id === data.id) {
        casePassword = password;
        saveRecentCase(currentCase, currentParticipant, password);
        resetJoinPreview();
        joinForm.reset();
        return;
      }
    } catch (alreadyMemberError) {
      casePassword = undefined;
      if (!(alreadyMemberError instanceof CaseUnavailableError)) throw alreadyMemberError;
    }

    previewCase = { data, user, code, password };
    const occupiedSet = new Set(Array.isArray(data.occupied_names) ? data.occupied_names : []);
    const protectedSet = new Set(Array.isArray(data.protected_names) ? data.protected_names : []);
    const freeUnprotected = (data.participants || []).filter(
      (name) => !occupiedSet.has(name) && !protectedSet.has(name),
    );
    const isDirectLink = Boolean(fromLink || extracted.password);

    if (isDirectLink && freeUnprotected.length === 1) {
      selectedJoinName = freeUnprotected[0];
      selectedJoinProtected = false;
      setLobbyBusy(false);
      await completeJoinAsRole(freeUnprotected[0], '');
      return;
    }

    switchTab('join');
    if (isDirectLink) {
      joinForm.hidden = true;
      $('#join-panel-title').textContent = 'Vyberte si meno';
    }
    $('#join-case-heading').textContent = data.title;

    roleButtons.replaceChildren();
    data.participants.forEach((name) => {
      const role = document.createElement('button');
      role.type = 'button';
      role.className = 'role-button';
      const roleName = document.createElement('strong');
      roleName.textContent = name;
      const statusParts = [];
      if (occupiedSet.has(name)) statusParts.push('Aktívne');
      else statusParts.push('Voľné');
      if (protectedSet.has(name)) statusParts.push('Chránené PIN');
      const roleMeta = document.createElement('span');
      roleMeta.className = 'role-meta';
      roleMeta.textContent = statusParts.join(' · ');
      role.append(roleName, roleMeta);
      role.addEventListener('click', () => {
        if (lobbyBusy) return;
        clearMessage(loginError);
        selectedJoinName = name;
        selectedJoinProtected = protectedSet.has(name);
        roleButtons.querySelectorAll('.role-button').forEach((btn) => {
          btn.classList.toggle('is-selected', btn === role);
        });
        if (!selectedJoinProtected) {
          void completeJoinAsRole(name, '');
          return;
        }
        $('#join-pin-title').textContent = `Meno ${name} je chránené osobným PIN kódom`;
        $('#join-pin-label').textContent = 'Zadajte svoj osobný PIN';
        $('#join-pin-hint').textContent = 'Pre vstup pod týmto menom zadajte PIN nastavený pri prvom prihlásení.';
        joinPinInput.required = true;
        joinPinInput.value = '';
        joinPinForm.hidden = false;
        joinPinInput.focus();
      });
      roleButtons.append(role);
    });
    rolePicker.hidden = false;
    rolePicker.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    showError(loginError, error);
  } finally {
    setLobbyBusy(false);
  }
}

joinForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void verifyAndPreviewJoin($('#join-case-code').value, $('#join-password').value);
});

$('#join-pin-cancel').addEventListener('click', () => {
  selectedJoinName = '';
  selectedJoinProtected = false;
  joinPinForm.hidden = true;
  joinPinInput.value = '';
  roleButtons.querySelectorAll('.role-button').forEach((btn) => btn.classList.remove('is-selected'));
});

joinPinForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void completeJoinAsRole(selectedJoinName, joinPinInput.value.trim());
});

/* Mediator & Messaging */
async function invokeMediator(body) {
  const { data, error } = await supabase.functions.invoke('mediate', { body });
  if (error) {
    const parsed = await parseMediatorError(error);
    const err = new Error(parsed.message);
    err.retryAfter = parsed.retryAfter;
    throw err;
  }
  if (!data?.ok) throw new Error(data?.error || 'Mediátor nevrátil platnú odpoveď.');
  return data;
}

async function mediate(userQuestion = '') {
  if (!currentCase || mediateInFlight || Date.now() < mediateCooldownUntil) return;
  const version = caseVersion;
  mediateInFlight = true;
  updateCooldownUI();
  clearMessage(chatError);
  try {
    await invokeMediator({ caseId: currentCase.id, action: 'mediate', mode: modeSelect.value, userQuestion });
    startCooldown('mediate', 20);
    if (version === caseVersion) {
      await Promise.all([loadCaseData(currentCase.id, version), refreshCase()]);
      showNotice('Vstup mediátora bol pridaný do rozhovoru.');
    }
  } catch (error) {
    if (error?.retryAfter > 0) startCooldown('mediate', error.retryAfter);
    if (version === caseVersion) showError(chatError, error);
  } finally {
    mediateInFlight = false;
    updateCooldownUI();
  }
}

$('#mediate-button').addEventListener('click', () => {
  void mediate();
});

$('#message-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearMessage(chatError);
  clearMessage(chatNotice);
  const message = messageInput.value.trim();
  if (!message || !currentCase || !currentUser) return;
  const mentionsMediator = /@(mediator|mediátor|ai)\b/i.test(message);
  const userQuestion = mentionsMediator
    ? message.replace(/@(mediator|mediátor|ai)\b/gi, '').trim() || message
    : '';
  if (userQuestion.length > 500) {
    showError(chatError, new Error('Otázka pre mediátora môže mať najviac 500 znakov.'));
    return;
  }
  const version = caseVersion;
  const button = $('#send-button');
  button.disabled = true;
  try {
    const { error } = await supabase.from('chat_messages').insert({
      case_id: currentCase.id,
      sender_id: currentUser.id,
      message,
    });
    if (error) throw error;
    if (version !== caseVersion) return;
    if (messageInput.value.trim() === message) messageInput.value = '';
    await Promise.all([loadCaseData(currentCase.id, version), refreshCase()]);
    if (version !== caseVersion) return;
    if (mentionsMediator) await mediate(userQuestion);
  } catch (error) {
    if (version === caseVersion) showError(chatError, error);
  } finally {
    button.disabled = false;
    if (version === caseVersion) messageInput.focus();
  }
});

messageInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $('#message-form').requestSubmit();
  }
});

$('#coach-button').addEventListener('click', async () => {
  if (!currentCase || coachInFlight || Date.now() < coachCooldownUntil) return;
  const draft = messageInput.value.trim();
  if (!draft) {
    showError(chatError, new Error('Najprv napíšte návrh správy, ktorý chcete súkromne skonzultovať.'));
    messageInput.focus();
    return;
  }
  const version = caseVersion;
  coachInFlight = true;
  updateCooldownUI();
  clearMessage(chatError);
  coachDrawer.hidden = false;
  coachUse.hidden = true;
  coachSuggestion = '';
  coachResult.textContent = 'Kouč premýšľa nad vašou správou…';
  try {
    const data = await invokeMediator({
      caseId: currentCase.id,
      action: 'private_coach',
      mode: 'reframe',
      draftMessage: draft,
    });
    startCooldown('coach', 5);
    if (version !== caseVersion || coachDrawer.hidden) return;
    if (typeof data.coaching?.summary !== 'string' || typeof data.coaching?.suggested_reframe !== 'string') {
      throw new Error('Kouč nevrátil platný návrh.');
    }
    coachSuggestion = data.coaching.suggested_reframe;
    const analysis = [data.coaching.summary];
    if (Array.isArray(data.coaching.detected_patterns) && data.coaching.detected_patterns.length) {
      analysis.push(`Komunikačné vzorce: ${data.coaching.detected_patterns.join(', ')}`);
    }
    if (Array.isArray(data.coaching.participant_perspectives)) {
      const perspectives = data.coaching.participant_perspectives
        .filter((item) => item && typeof item.name === 'string' && typeof item.underlying_need === 'string')
        .map((item) => `${item.name}: ${item.underlying_need}`);
      if (perspectives.length) analysis.push(`Možné potreby: ${perspectives.join(' · ')}`);
    }
    if (coachSuggestion) analysis.push(`Návrh: ${coachSuggestion}`);
    coachResult.textContent = analysis.join('\n\n');
    if (data.coaching.safety_alert === true) coachResult.append(createSafetyCard());
    coachUse.hidden = !coachSuggestion;
  } catch (error) {
    if (error?.retryAfter > 0) startCooldown('coach', error.retryAfter);
    if (version === caseVersion && !coachDrawer.hidden) {
      coachResult.textContent = '';
      showError(chatError, error);
    }
  } finally {
    coachInFlight = false;
    updateCooldownUI();
  }
});

$('#coach-close').addEventListener('click', closeCoach);
coachUse.addEventListener('click', () => {
  if (!coachSuggestion) return;
  messageInput.value = coachSuggestion;
  closeCoach();
  messageInput.focus();
});

/* Case Memory Panel */
memoryButton.addEventListener('click', () => {
  const opening = memoryPanel.hidden;
  memoryPanel.hidden = !opening;
  memoryButton.setAttribute('aria-expanded', String(opening));
  if (opening) renderMemoryPanel();
});
$('#memory-close').addEventListener('click', closeMemoryPanel);

/* Custom Agreement Proposal */
$('#propose-agreement-button').addEventListener('click', () => {
  if (!currentCase) return;
  $('#agreement-form').reset();
  clearMessage($('#agreement-error'));
  agreementDialog.showModal();
  $('#agreement-proposal-input').focus();
});
$('#agreement-cancel').addEventListener('click', () => agreementDialog.close());
$('#agreement-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!currentCase) return;
  const text = $('#agreement-proposal-input').value.trim();
  if (text.length < 5) {
    showError($('#agreement-error'), new Error('Návrh dohody musí mať aspoň 5 znakov.'));
    return;
  }
  const version = caseVersion;
  const button = $('#agreement-submit');
  button.disabled = true;
  clearMessage($('#agreement-error'));
  try {
    const { data, error } = await supabase.rpc('propose_agreement', {
      p_case_id: currentCase.id,
      p_proposal_text: text,
    });
    if (error) throw error;
    if (version !== caseVersion) return;
    if (data?.id) agreements.set(data.id, data);
    agreementDialog.close();
    await Promise.all([loadCaseData(currentCase.id, version), refreshCase()]);
    showNotice('Váš návrh dohody bol pridaný na spoločné hlasovanie.');
  } catch (error) {
    showError($('#agreement-error'), error);
  } finally {
    button.disabled = false;
  }
});

/* Invite & Clipboard */
async function writeClipboardText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand when iframe Permissions-Policy blocks async clipboard.
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.append(textarea);
  textarea.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

function currentShareUrl(password) {
  if (!currentCase) return '';
  return buildInviteUrl(window.location.origin, window.location.pathname, currentCase.case_code, password);
}

function showInviteStatus(message) {
  const statusEl = $('#invite-copied-status');
  statusEl.textContent = message;
  statusEl.hidden = false;
}

function renderShareLinkView(password) {
  if (!currentCase) return;
  casePassword = password;
  if (currentParticipant) saveRecentCase(currentCase, currentParticipant, password);
  const shareUrl = currentShareUrl(password);
  $('#invite-form').hidden = true;
  $('#invite-share-section').hidden = false;
  $('#invite-link-input').value = shareUrl;
  $('#invite-code-preview').textContent = currentCase.case_code;
  $('#invite-password-preview').textContent = password;
  $('#invite-native-share').hidden = typeof navigator.share !== 'function';
  $('#invite-local-note').hidden = !usingLocalFallback;
  clearMessage($('#invite-error'));
  clearMessage($('#invite-copied-status'));
  syncInlineShareBar();
  $('#invite-copy-link').focus();
}

function syncInlineShareBar() {
  const bar = $('#inline-share-bar');
  if (!bar) return;
  const shouldShow = Boolean(
    currentCase &&
      casePassword &&
      !shareBarDismissed &&
      (shareBarPinnedOpen || onlineParticipants.size < 2),
  );
  bar.hidden = !shouldShow;
  if (!shouldShow) return;
  const urlInput = $('#inline-share-url');
  if (urlInput) urlInput.value = currentShareUrl(casePassword);
  const canNativeShare = typeof navigator.share === 'function';
  const nativeBtn = $('#inline-native-share');
  const copyBtn = $('#inline-copy-link');
  nativeBtn.hidden = !canNativeShare;
  if (!inlineCopyResetTimer) {
    copyBtn.textContent = 'Skopírovať odkaz';
  }
}

async function copyShareLinkQuick({ flashButton, defaultLabel = 'Skopírovať odkaz' } = {}) {
  if (!currentCase || !casePassword) {
    openInviteDialog();
    return;
  }
  const url = currentShareUrl(casePassword);
  const copied = await writeClipboardText(url);
  if (!copied) {
    shareBarDismissed = false;
    shareBarPinnedOpen = true;
    syncInlineShareBar();
    const urlInput = $('#inline-share-url');
    if (urlInput) {
      urlInput.focus();
      urlInput.select();
      showNotice('Odkaz je označený vyššie — skopírujte ho pomocou Ctrl+C / Cmd+C.');
      return;
    }
    openInviteDialog();
    return;
  }
  if (flashButton) {
    clearTimeout(inlineCopyResetTimer);
    flashButton.textContent = '✓ Odkaz skopírovaný';
    inlineCopyResetTimer = setTimeout(() => {
      inlineCopyResetTimer = undefined;
      if (currentCase) flashButton.textContent = defaultLabel;
    }, 2500);
  } else {
    const label = $('#copy-invite-button .invite-label');
    if (label) {
      clearTimeout(copyLabelResetTimer);
      label.textContent = '✓ Skopírované';
      copyLabelResetTimer = setTimeout(() => {
        copyLabelResetTimer = undefined;
        label.textContent = 'Pozvať';
      }, 2500);
    }
  }
  showNotice('Pozývací odkaz je skopírovaný — pošlite ho ďalšiemu členovi.');
}

function openInviteDialog() {
  if (!currentCase) return;
  inviteVersion += 1;
  clearMessage($('#invite-error'));
  clearMessage($('#invite-copied-status'));
  if (casePassword) {
    renderShareLinkView(casePassword);
  } else {
    $('#invite-form').reset();
    $('#invite-password').disabled = false;
    $('#invite-verify').disabled = false;
    $('#invite-form').hidden = false;
    $('#invite-share-section').hidden = true;
  }
  if (!inviteDialog.open) inviteDialog.showModal();
  if (!casePassword) $('#invite-password').focus();
}

function handleInviteAction() {
  if (!currentCase) return;
  if (!casePassword) {
    openInviteDialog();
    return;
  }
  shareBarDismissed = false;
  shareBarPinnedOpen = true;
  syncInlineShareBar();
  void copyShareLinkQuick({ flashButton: $('#inline-copy-link') });
}

$('#copy-invite-button').addEventListener('click', handleInviteAction);
$('#header-invite-button').addEventListener('click', handleInviteAction);

$('#inline-share-url').addEventListener('click', (event) => {
  event.currentTarget.select();
});

$('#inline-copy-link').addEventListener('click', () => {
  void copyShareLinkQuick({ flashButton: $('#inline-copy-link') });
});

$('#inline-native-share').addEventListener('click', async () => {
  if (!currentCase || !casePassword || typeof navigator.share !== 'function') return;
  const url = currentShareUrl(casePassword);
  try {
    await navigator.share({
      title: `Pozvánka: ${currentCase.title}`,
      text: `Pridaj sa do rozhovoru „${currentCase.title}“ cez tento odkaz:`,
      url,
    });
    showNotice('Pozvánka bola odoslaná.');
  } catch (error) {
    if (error?.name !== 'AbortError') {
      void copyShareLinkQuick({ flashButton: $('#inline-copy-link') });
    }
  }
});

$('#inline-share-dismiss').addEventListener('click', () => {
  shareBarDismissed = true;
  shareBarPinnedOpen = false;
  syncInlineShareBar();
});

const conflictSignalPattern =
  /(konflikt|hádka|hadka|hnev|krič|kric|tvoja vina|kvôli tebe|kvoli tebe|nikdy ma|vždy len|vzdy len|klameš|klames|dosť bolo|dost bolo|nenávid|nenavid|neschopn|nezaujíma|nezaujima|!{2,})/i;
const harmonySignalPattern =
  /(harmóni|harmoni|ďakujem|dakujem|rozumiem|prepáč|prepac|ospravedlň|ospravedln|dohodli|súhlasím|suhlasim|pokoj|máš pravdu|mas pravdu|vážim si|vazim si|teší ma|tesi ma|spolu to zvládneme|dobrá dohoda)/i;

function detectConversationMood() {
  if (!currentCase) return 'default';
  const sorted = [...messages.values()].sort((a, b) => Number(a.id) - Number(b.id));
  const recentMessages = sorted.slice(-3);
  const hasSafetyAlert = recentMessages.some((m) => m.structured_data?.safety_alert === true);
  if (hasSafetyAlert || currentCase.pace_status === 'slow_down') return 'conflict';

  const latestUserMsg = [...sorted].reverse().find((m) => !m.is_mediator && m.message_type === 'chat');
  if (latestUserMsg) {
    const text = String(latestUserMsg.message || '');
    const isShouting = /[A-ZÁÄČĎÉÍĹĽŇÓÔŔŠŤÚÝŽ]{6,}/.test(text);
    if (isShouting || conflictSignalPattern.test(text)) return 'conflict';
  }

  const hasAcceptedAgreement = [...agreements.values()].some((ag) => ag.status === 'accepted');
  if (currentCase.phase === 'resolved' || hasAcceptedAgreement) return 'harmony';

  if (latestUserMsg && harmonySignalPattern.test(String(latestUserMsg.message || ''))) {
    return 'harmony';
  }
  return 'default';
}

function applyChatMood(mood) {
  const normalized = mood === 'conflict' || mood === 'harmony' ? mood : 'default';
  chatView.dataset.mood = normalized;
  document.querySelectorAll('#mood-switcher .mood-button').forEach((btn) => {
    const active = btn.dataset.moodChoice === normalized;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function updateChatMood() {
  applyChatMood(manualChatMood ?? detectConversationMood());
}

document.querySelectorAll('#mood-switcher .mood-button').forEach((button) => {
  button.addEventListener('click', () => {
    const choice = button.dataset.moodChoice || 'default';
    manualChatMood = choice;
    applyChatMood(choice);
  });
});

$('#invite-link-input').addEventListener('click', (event) => {
  event.currentTarget.select();
});

$('#invite-copy-link').addEventListener('click', async () => {
  if (!currentCase || !casePassword) return;
  const url = currentShareUrl(casePassword);
  const copied = await writeClipboardText(url);
  if (copied) {
    showInviteStatus('Zdieľací odkaz bol skopírovaný do schránky.');
    showNotice('Zdieľací odkaz na pozvánku bol skopírovaný.');
  } else {
    $('#invite-link-input').select();
    showInviteStatus('Označili sme odkaz vyššie — skopírujte ho pomocou Ctrl+C / Cmd+C.');
  }
});

$('#invite-copy-details').addEventListener('click', async () => {
  if (!currentCase || !casePassword) return;
  const url = currentShareUrl(casePassword);
  const inviteText = `Pozvánka do mediačného prípadu „${currentCase.title}“\nZdieľací odkaz: ${url}\nKód prípadu: ${currentCase.case_code}\nHeslo: ${casePassword}`;
  const copied = await writeClipboardText(inviteText);
  if (copied) {
    showInviteStatus('Text pozvánky s odkazom, kódom a heslom bol skopírovaný.');
    showNotice('Pozvánka s kódom a heslom bola skopírovaná.');
  } else {
    showInviteStatus(`Kód: ${currentCase.case_code} · Heslo: ${casePassword}`);
  }
});

$('#invite-native-share').addEventListener('click', async () => {
  if (!currentCase || !casePassword || typeof navigator.share !== 'function') return;
  const url = currentShareUrl(casePassword);
  try {
    await navigator.share({
      title: `Pozvánka: ${currentCase.title}`,
      text: `Pridaj sa do mediačného rozhovoru „${currentCase.title}“ cez tento odkaz:`,
      url,
    });
    showInviteStatus('Odkaz bol odoslaný na zdieľanie.');
  } catch (error) {
    if (error?.name !== 'AbortError') {
      showError($('#invite-error'), error);
    }
  }
});

$('#invite-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!currentCase) return;
  const button = $('#invite-verify');
  if (button.disabled) return;
  const password = $('#invite-password').value;
  const caseId = currentCase.id;
  const version = caseVersion;
  const dialogVersion = inviteVersion;
  button.disabled = true;
  $('#invite-password').disabled = true;
  clearMessage($('#invite-error'));
  try {
    const { data, error } = await supabase.rpc('join_conflict_case', {
      p_case_code: currentCase.case_code,
      p_password: password,
    });
    if (error) throw error;
    if (!data || data.id !== caseId) throw new Error('Prípad sa nepodarilo overiť.');
    if (version !== caseVersion || dialogVersion !== inviteVersion || !inviteDialog.open) return;
    $('#invite-password').value = '';
    renderShareLinkView(password);
  } catch (error) {
    if (version === caseVersion && dialogVersion === inviteVersion && inviteDialog.open) {
      showError($('#invite-error'), error);
    }
  } finally {
    if (dialogVersion === inviteVersion) {
      button.disabled = false;
      if (!casePassword) $('#invite-password').disabled = false;
    }
  }
});

$('#invite-cancel').addEventListener('click', () => inviteDialog.close());
$('#invite-done').addEventListener('click', () => inviteDialog.close());
$('#invite-close-x').addEventListener('click', () => inviteDialog.close());
inviteDialog.addEventListener('close', () => {
  inviteVersion += 1;
  $('#invite-password').value = '';
});

/* Enhanced Pause (1 / 3 / 5 min + optional chat announcement) */
$('#timeout-button').addEventListener('click', () => {
  pauseAnnounced = false;
  $('#timeout-notify').disabled = false;
  $('#timeout-notify').textContent = 'Oznámiť prestávku v chate';
  $('#timeout-hint').textContent = 'Táto prestávka je viditeľná iba vám.';
  timeoutOverlay.hidden = false;
  chatView.inert = true;
  startTimeoutCountdown(selectedPauseMinutes);
  $('#timeout-close').focus();
});

document.querySelectorAll('.duration-button').forEach((btn) => {
  btn.addEventListener('click', () => {
    startTimeoutCountdown(Number(btn.dataset.minutes) || 1);
  });
});

$('#timeout-notify').addEventListener('click', async () => {
  if (!currentCase || pauseAnnounced) return;
  const button = $('#timeout-notify');
  button.disabled = true;
  try {
    const { error } = await supabase.rpc('announce_pause', {
      p_case_id: currentCase.id,
      p_minutes: selectedPauseMinutes,
    });
    if (error) throw error;
    pauseAnnounced = true;
    button.textContent = 'Prestávka bola oznámená';
    $('#timeout-hint').textContent = 'Ostatní účastníci v rozhovore vedia, že si dávate krátku pauzu.';
    await loadCaseData(currentCase.id, caseVersion);
  } catch {
    button.disabled = false;
    $('#timeout-hint').textContent = 'Oznámenie sa nepodarilo odoslať, prestávka pokračuje lokálne.';
  }
});

$('#timeout-close').addEventListener('click', closeTimeout);
timeoutOverlay.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeTimeout();
});

/* Export Minutes (Markdown + Safe Printable PDF) */
function markdownText(value) {
  return String(value).replace(/[\\`*_{}[\]()#+.!|<>~-]/g, '\\$&');
}

function markdownInline(value) {
  return markdownText(value).replace(/\r\n?|\n/g, ' ');
}

function markdownQuote(value) {
  return String(value)
    .split(/\r\n?|\n/)
    .map((line) => `> ${markdownText(line)}`)
    .join('\n');
}

async function loadExportMessages(caseId) {
  const newest = await supabase
    .from('chat_messages')
    .select('id')
    .eq('case_id', caseId)
    .order('id', { ascending: false })
    .limit(1);
  if (newest.error) throw newest.error;
  if (!newest.data.length) return [];

  const maximumId = newest.data[0].id;
  const allMessages = [];
  let cursor;
  while (true) {
    let query = supabase
      .from('chat_messages')
      .select('id, sender_name, message, created_at, structured_data')
      .eq('case_id', caseId)
      .lte('id', maximumId)
      .order('id', { ascending: true })
      .limit(500);
    if (cursor !== undefined) query = query.gt('id', cursor);
    const { data, error } = await query;
    if (error) throw error;
    if (!data.length) return allMessages;
    const next = data[data.length - 1].id;
    if (String(next) === String(cursor)) throw new Error('Zápisnicu sa nepodarilo stránkovať.');
    allMessages.push(...data);
    cursor = next;
  }
}

async function loadConfirmedAgreements(caseId) {
  const result = [];
  let cursor;
  while (true) {
    let query = supabase
      .from('case_agreements')
      .select('id, proposal_text, accepted_by')
      .eq('case_id', caseId)
      .eq('status', 'accepted')
      .order('id', { ascending: true })
      .limit(500);
    if (cursor !== undefined) query = query.gt('id', cursor);
    const { data, error } = await query;
    if (error) throw error;
    if (!data.length) return result;
    const next = data[data.length - 1].id;
    if (String(next) === String(cursor)) throw new Error('Dohody sa nepodarilo stránkovať.');
    result.push(...data);
    cursor = next;
  }
}

function createMinutes(caseData, allMessages, confirmedAgreements) {
  const memory =
    caseData.case_memory && typeof caseData.case_memory === 'object' && !Array.isArray(caseData.case_memory)
      ? caseData.case_memory
      : {};
  const lines = [
    `# Zápisnica: ${markdownInline(caseData.title)}`,
    '',
    `**Kód prípadu:** ${markdownInline(caseData.case_code)}`,
    `**Dátum exportu:** ${markdownInline(new Date().toLocaleString('sk-SK'))}`,
    `**Účastníci:** ${caseData.participants.map(markdownInline).join(', ')}`,
    '',
    '## Pamäť prípadu',
  ];
  const appendList = (heading, values) => {
    lines.push('', `### ${heading}`);
    if (!values.length) lines.push('- Nie sú zaznamenané.');
    else values.forEach((value) => lines.push(`- ${markdownInline(value)}`));
  };
  appendList('Fakty', Array.isArray(memory.facts) ? memory.facts : []);
  const needs =
    memory.needs && typeof memory.needs === 'object' && !Array.isArray(memory.needs)
      ? Object.entries(memory.needs).map(([name, value]) => {
          const description = typeof value === 'string' ? value : JSON.stringify(value);
          return `${name}: ${description}`;
        })
      : [];
  appendList('Potreby', needs);
  appendList('Otvorené otázky', Array.isArray(memory.open_questions) ? memory.open_questions : []);
  lines.push('', '## Potvrdené dohody', '');
  if (!confirmedAgreements.length) lines.push('Zatiaľ nie sú potvrdené žiadne dohody.', '');
  confirmedAgreements.forEach((agreement, index) => {
    lines.push(
      `### Dohoda ${index + 1}`,
      '',
      markdownQuote(agreement.proposal_text),
      '',
      `**Potvrdili:** ${agreement.accepted_by.map(markdownInline).join(', ')}`,
      '',
    );
  });
  lines.push('## História konverzácie', '');
  if (!allMessages.length) lines.push('Zatiaľ nie sú žiadne správy.', '');
  allMessages.forEach((message) => {
    lines.push(
      `### ${markdownInline(new Date(message.created_at).toLocaleString('sk-SK'))} · ${markdownInline(message.sender_name)}`,
      '',
      markdownQuote(message.message),
      '',
    );
    const data = message.structured_data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    if (typeof data.summary === 'string' && data.summary !== message.message) {
      lines.push('**Zhrnutie mediátora:**', '', markdownQuote(data.summary), '');
    }
    if (data.safety_alert === true) lines.push('**Bezpečnostné upozornenie:**', '', markdownQuote(safetyNotice), '');
    if (Array.isArray(data.detected_patterns) && data.detected_patterns.length) {
      lines.push(`**Komunikačné vzorce:** ${data.detected_patterns.map(markdownInline).join(', ')}`, '');
    }
    if (Array.isArray(data.participant_perspectives)) {
      const perspectives = data.participant_perspectives.filter(
        (item) => item && typeof item.name === 'string' && typeof item.underlying_need === 'string',
      );
      if (perspectives.length) {
        lines.push('**Možné potreby:**');
        perspectives.forEach((item) =>
          lines.push(`- ${markdownInline(item.name)}: ${markdownInline(item.underlying_need)}`),
        );
        lines.push('');
      }
    }
    if (typeof data.suggested_reframe === 'string' && data.suggested_reframe) {
      lines.push('**Odporúčaná formulácia:**', '', markdownQuote(data.suggested_reframe), '');
    }
    if (typeof data.agreement_proposal === 'string' && data.agreement_proposal) {
      lines.push('**Návrh dohody:**', '', markdownQuote(data.agreement_proposal), '');
    }
  });
  return lines.join('\n');
}

function printMinutesAsPdf(caseData, allMessages, confirmedAgreements) {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.append(iframe);

  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    iframe.remove();
    throw new Error('Tlač nie je v tomto prehliadači dostupná.');
  }

  const style = doc.createElement('style');
  style.textContent = `
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 32px; line-height: 1.55; font-size: 13px; }
    h1 { font-size: 22px; margin: 0 0 8px; }
    h2 { font-size: 15px; margin: 22px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #cbd5e1; }
    h3 { font-size: 13px; margin: 14px 0 4px; color: #334155; }
    p, li { margin: 4px 0; }
    .meta { color: #475569; font-size: 12px; margin-bottom: 18px; }
    .entry { margin: 10px 0; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 6px; page-break-inside: avoid; }
    .entry-head { font-size: 11px; color: #475569; font-weight: 600; margin-bottom: 4px; }
    .entry-body { white-space: pre-wrap; }
    @media print { body { margin: 16mm; } }
  `;
  doc.head.append(style);
  doc.title = `Zapisnica-${caseData.case_code}`;

  const el = (tag, text, className = '') => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  doc.body.append(
    el('h1', `Zápisnica: ${caseData.title}`),
    el(
      'p',
      `Kód prípadu: ${caseData.case_code} · Dátum exportu: ${new Date().toLocaleString('sk-SK')} · Účastníci: ${caseData.participants.join(', ')}`,
      'meta',
    ),
  );

  const memory =
    caseData.case_memory && typeof caseData.case_memory === 'object' && !Array.isArray(caseData.case_memory)
      ? caseData.case_memory
      : {};
  doc.body.append(el('h2', 'Pamäť prípadu'));
  const appendList = (title, items) => {
    doc.body.append(el('h3', title));
    const ul = doc.createElement('ul');
    if (!items.length) ul.append(el('li', 'Nie sú zaznamenané.'));
    else items.forEach((v) => ul.append(el('li', v)));
    doc.body.append(ul);
  };
  appendList('Fakty', Array.isArray(memory.facts) ? memory.facts : []);
  const needs =
    memory.needs && typeof memory.needs === 'object' && !Array.isArray(memory.needs)
      ? Object.entries(memory.needs).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      : [];
  appendList('Potreby', needs);
  appendList('Otvorené otázky', Array.isArray(memory.open_questions) ? memory.open_questions : []);

  doc.body.append(el('h2', 'Potvrdené dohody'));
  if (!confirmedAgreements.length) {
    doc.body.append(el('p', 'Zatiaľ nie sú potvrdené žiadne dohody.'));
  } else {
    confirmedAgreements.forEach((ag, index) => {
      const box = el('div', undefined, 'entry');
      box.append(
        el('div', `Dohoda ${index + 1} · Potvrdili: ${ag.accepted_by.join(', ')}`, 'entry-head'),
        el('div', ag.proposal_text, 'entry-body'),
      );
      doc.body.append(box);
    });
  }

  doc.body.append(el('h2', 'História konverzácie'));
  if (!allMessages.length) {
    doc.body.append(el('p', 'Zatiaľ nie sú žiadne správy.'));
  } else {
    allMessages.forEach((msg) => {
      const box = el('div', undefined, 'entry');
      box.append(
        el('div', `${new Date(msg.created_at).toLocaleString('sk-SK')} · ${msg.sender_name}`, 'entry-head'),
        el('div', msg.message, 'entry-body'),
      );
      doc.body.append(box);
    });
  }

  const cleanup = () => setTimeout(() => iframe.remove(), 500);
  win.addEventListener('afterprint', cleanup, { once: true });
  win.focus();
  win.print();
  setTimeout(() => {
    if (iframe.isConnected) iframe.remove();
  }, 60_000);
}

async function runExport(format) {
  if (!currentCase) return;
  const caseId = currentCase.id;
  const version = caseVersion;
  const buttons = exportDialog.querySelectorAll('button');
  buttons.forEach((b) => {
    b.disabled = true;
  });
  clearMessage(chatError);
  try {
    const [caseResponse, allMessages, confirmedAgreements] = await Promise.all([
      supabase
        .from('conflict_cases')
        .select('title, case_code, participants, case_memory')
        .eq('id', caseId)
        .maybeSingle(),
      loadExportMessages(caseId),
      loadConfirmedAgreements(caseId),
    ]);
    if (caseResponse.error) throw caseResponse.error;
    if (!caseResponse.data) throw new Error('Prípad už nie je dostupný.');
    if (version !== caseVersion) return;

    exportDialog.close();
    if (format === 'pdf') {
      printMinutesAsPdf(caseResponse.data, allMessages, confirmedAgreements);
      showNotice('Otvoril sa dialóg tlače — zvoľte „Uložiť ako PDF“.');
    } else {
      const minutes = createMinutes(caseResponse.data, allMessages, confirmedAgreements);
      const url = URL.createObjectURL(new Blob([minutes], { type: 'text/markdown;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `Zapisnica-${caseResponse.data.case_code}.md`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showNotice('Zápisnica v Markdown formáte bola stiahnutá.');
    }
  } catch (error) {
    if (exportDialog.open) exportDialog.close();
    if (version === caseVersion) showError(chatError, error);
  } finally {
    buttons.forEach((b) => {
      b.disabled = false;
    });
  }
}

$('#export-button').addEventListener('click', () => {
  if (!currentCase) return;
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  exportDialog.showModal();
});
$('#export-pdf-button').addEventListener('click', () => {
  void runExport('pdf');
});
$('#export-md-button').addEventListener('click', () => {
  void runExport('md');
});
$('#export-cancel').addEventListener('click', () => exportDialog.close());

/* Permanent Case Deletion */
$('#delete-case-button').addEventListener('click', () => {
  if (!currentCase) return;
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  clearMessage($('#delete-error'));
  deleteDialog.showModal();
});
$('#delete-cancel').addEventListener('click', () => deleteDialog.close());
$('#delete-confirm').addEventListener('click', async () => {
  if (!currentCase) return;
  const caseId = currentCase.id;
  const button = $('#delete-confirm');
  button.disabled = true;
  clearMessage($('#delete-error'));
  try {
    const { error } = await supabase.rpc('delete_conflict_case', { p_case_id: caseId });
    if (error) throw error;
    removeRecentCase(caseId);
    deleteDialog.close();
    await closeCase();
    showError(loginError, new Error('Prípad bol natrvalo zmazaný.'));
  } catch (error) {
    showError($('#delete-error'), error);
  } finally {
    button.disabled = false;
  }
});

$('#logout-button').addEventListener('click', () => {
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  void closeCase().catch((error) => showError(loginError, error));
});

bindAuthStateListener();

async function applyIncomingInvite(invite) {
  if (!invite) return;
  try {
    window.history.replaceState(null, '', window.location.pathname);
  } catch {
    // Ignore history API restrictions inside sandboxed iframes.
  }
  if (currentCase) {
    await closeCase();
  }
  $('#join-case-code').value = invite.code;
  $('#join-password').value = invite.password || '';
  if (invite.code && invite.password) {
    const { data } = await supabase.auth.getSession();
    if (!data?.session?.user) {
      pendingInviteFromLink = invite;
      setAuthInvitePrompt();
      $('#google-signin-button').focus();
      return;
    }
    await verifyAndPreviewJoin(invite.code, invite.password, { fromLink: true });
  } else {
    switchTab('join');
    $('#join-manual-details').open = true;
    $('#join-password').focus();
  }
}

const initialInvite = parseInviteFromLocation(window.location);
if (initialInvite) {
  void applyIncomingInvite(initialInvite);
}

window.addEventListener('hashchange', () => {
  const hashInvite = parseInviteFromLocation(window.location);
  if (hashInvite) {
    void applyIncomingInvite(hashInvite);
  }
});

const storedCase = safeStorageGet(sessionStorage, sessionCaseKey);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let savedCaseId;
let savedCasePassword = '';
if (storedCase) {
  try {
    const saved = JSON.parse(storedCase);
    if (saved && typeof saved.id === 'string' && uuidPattern.test(saved.id)) {
      savedCaseId = saved.id;
      if (typeof saved.password === 'string' && saved.password) savedCasePassword = saved.password;
    }
  } catch {
    if (uuidPattern.test(storedCase)) savedCaseId = storedCase;
  }
  if (!savedCaseId) {
    safeStorageRemove(sessionStorage, sessionCaseKey);
    showError(loginError, new Error('Uložený prípad sa nepodarilo obnoviť.'));
  }
}

if (savedCaseId && !initialInvite) {
  setLobbyBusy(true);
  void (async () => {
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      updateAuthBar(data.session?.user ?? null);
      if (!data.session?.user) {
        safeStorageRemove(sessionStorage, sessionCaseKey);
        return;
      }
      if (savedCasePassword) casePassword = savedCasePassword;
      await openCase(savedCaseId, data.session.user);
    } catch (error) {
      if (error instanceof CaseUnavailableError) safeStorageRemove(sessionStorage, sessionCaseKey);
      showError(loginError, error);
    } finally {
      setLobbyBusy(false);
    }
  })();
} else {
  void supabase.auth.getSession().then(({ data }) => {
    updateAuthBar(data.session?.user ?? null);
  });
}
