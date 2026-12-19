import { createFirebaseClient, warmUpMediatorApi } from './firebase-backend.js';
import {
  buildInviteUrl,
  parseInviteFromLocation,
  parseInviteInput,
  resolvePublicShareBase,
} from './invite-link.js';
import { generateE2eeKey, loadRoomE2eeKey, saveRoomE2eeKey } from './e2ee.js';
import { parseMediatorError } from './mediator-error.js';
import {
  createSoundDebouncer,
  playWarmTone,
  registerServiceWorker,
  shouldNotify,
  showSystemNotification,
} from './notify.js';
import {
  getPushPermissionStatus,
  initPushForCase,
  notifyCasePush,
  requestPushPermission,
} from './push.js';
import { loadProfile, resolveProfileDisplay, saveProfile } from './profile.js';
import {
  MAX_ATTACHMENT_DATA_URL_LENGTH,
  MAX_DOCUMENT_BYTES,
  dataUrlToBlob,
  encodeAttachmentLabel,
  formatFileSize,
  isAllowedDocumentFile,
  isDefaultAttachmentLabel,
  parseAttachmentMessage,
  sanitizeFileName,
} from './attachments.js';
import {
  canRestoreSessionCase,
  clearLegacyRecentCases,
  clearRecentCasesForUser,
  loadRecentCasesForUser,
  readLegacyRecentCases,
  saveRecentCasesForUser,
} from './recent-cases.js';
import {
  MAX_VOICE_DATA_URL_LENGTH,
  MAX_VOICE_SECONDS,
  blobToDataUrl,
  encodeVoiceLabel,
  formatVoiceDuration,
  parseVoiceMessage,
  pickSupportedAudioMimeType,
} from './voice.js';
import {
  buildInitialParticipantSlots,
  clearInviteTarget,
  computeRoomParticipantStatus,
  loadInviteTarget,
  markInviteSent,
  shouldAutoCloseShareBar,
} from './room-participants.js';
import {
  buildDemoMediatorReply,
  buildDemoPartnerReply,
  buildDemoTranscriptAnalysis,
  createDemoScenario,
  softenDemoDraft,
} from './demo-mode.js';
import {
  formatChatTime,
  getAvatarInitials,
  getAvatarVariant,
  summarizeLastMessage,
} from './chat-list-format.js';
import {
  PERIMETER_STICKERS,
  STICKERS_BY_ID,
  STICKER_PACKS,
  describeStickerMessage,
  encodeStickerMessage,
  getStickerUrl,
  parseStickerMessage,
} from './stickers.js';
import conflictVortexBg from './assets/images/conflict_vortex_bg_1796518956610.jpg';
import harmonyWavesBg from './assets/images/harmony_waves_bg_1796518972792.jpg';
import './styles.css';
import './effects.css';
import './effects-bold.css';
import './effects-max.css';
import './chats-home.css';
import './scene-chat.css';
import './theme.css';
import { buildSceneStageModel } from './scene-stage.js';
import { computeAgreementSeal, shortSealHash } from './agreement-seal.js';
import { renderAgreementCardPng } from './agreement-card-png.js';
import {
  EMPTY_COMPOSER_STARTERS,
  QUICK_REACTIONS,
  SCENARIO_TEMPLATES,
  analyzeMessageTone,
  buildReplyQuotePrefix,
  buildWarmInviteMessage,
  clearLocalDraft,
  computeBridgeProgress,
  computeTemperatureSignal,
  detectActivePause,
  detectClientCrisisSignal,
  formatCharCounter,
  formatPauseAnnouncement,
  formatPauseMinutesSk,
  formatPhaseDividerLabel,
  formatRoomCodeInput,
  formatUnreadPillLabel,
  getPhaseMicrocopy,
  loadLocalDraft,
  parseReactionMessage,
  parseReplyQuote,
  saveLocalDraft,
  shouldApplySlowDownFriction,
  shouldCollapseLongMessage,
} from './conflict-tools.js';
import { applyThemeToDocument, loadTheme, saveTheme } from './theme.js';
import { burstFromElement } from './fx.js';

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
registerServiceWorker();

function isNetworkFetchError() {
  return false;
}

function switchToLocalFallback() {
  return false;
}

let pendingInviteFromLink = null;
let pendingInviteDisplayName = '';
let currentInviteToken = '';
let inviteTokenFetchInFlight = null;
let pendingInviteE2eeKey = '';
let currentSlotName = '';
let isDemoMode = false;
let demoNextMessageId = 100;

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
  const inviteCard = $('#invite-landing-card');
  const tryDemoBtn = $('#try-demo-button');
  const privacyNote = $('#invite-privacy-note');
  if (inviteCard) inviteCard.hidden = true;
  if (tryDemoBtn) tryDemoBtn.hidden = false;
  if (privacyNote) privacyNote.hidden = true;
  if (heading) {
    heading.hidden = false;
    heading.textContent = 'Začni chat';
  }
  if (promptText) {
    promptText.hidden = false;
    promptText.textContent = 'Prihlás sa cez Google a píš.';
  }
  setGoogleButtonLabel('Začať cez Google');
  const gBtn = $('#google-signin-button');
  if (gBtn) {
    gBtn.classList.add('button-primary');
    gBtn.classList.remove('button-outline');
  }
}

function setAuthInvitePrompt(invite = pendingInviteFromLink) {
  const heading = $('#auth-heading');
  const promptText = $('#auth-prompt-text');
  const inviteCard = $('#invite-landing-card');
  const inviteTitle = $('#invite-landing-title');
  const inviteMeta = $('#invite-landing-meta');
  const tryDemoBtn = $('#try-demo-button');
  const privacyNote = $('#invite-privacy-note');
  if (inviteCard) inviteCard.hidden = false;
  if (tryDemoBtn) tryDemoBtn.hidden = true;
  if (privacyNote) privacyNote.hidden = false;
  if (heading) heading.hidden = true;
  if (promptText) promptText.hidden = true;
  if (inviteTitle) {
    inviteTitle.textContent = invite?.title || 'Súkromný rozhovor';
  }
  const inviteTrust = $('#invite-trust-copy');
  if (inviteMeta) {
    const inviterPart = invite?.inviter
      ? `${invite.inviter} ťa pozýva na pokojný rozhovor`
      : 'Bol(a) si pozvaný/á do súkromného rozhovoru';
    inviteMeta.textContent = invite?.code ? `${inviterPart} · ${invite.code}` : inviterPart;
  }
  if (inviteTrust) {
    const who = invite?.inviter ? invite.inviter : 'Druhá strana';
    const topic = invite?.title && invite.title !== 'Súkromný rozhovor' ? ` k téme „${invite.title}“` : '';
    inviteTrust.textContent = `${who} ťa pozval/a do neutrálneho priestoru${topic}. AI mediátor nikoho nesúdi ani neurčuje vinníka. Tvoj súkromný kouč zostáva viditeľný iba tebe.`;
  }
  setGoogleButtonLabel('Alebo pokračovať cez Google');
  const gBtn = $('#google-signin-button');
  if (gBtn) {
    gBtn.classList.remove('button-primary');
    gBtn.classList.add('button-outline');
  }
}

function defaultCreatorName(user = currentUser) {
  const savedName = loadProfile(user?.id).displayName;
  const raw = savedName || user?.user_metadata?.display_name || user?.email?.split('@')[0] || '';
  const firstWord = String(raw).trim().split(/\s+/)[0] || '';
  return firstWord.slice(0, 40) || 'Ja';
}

function updateAuthBar(user) {
  const signedOutCard = $('#lobby-signed-out');
  const signedInCard = $('#lobby-signed-in');
  const userLabel = $('#auth-user-label');
  if (!signedOutCard || !signedInCard || !userLabel) return;
  loginView.dataset.auth = user ? 'in' : 'out';
  if (user) {
    currentUser = user;
    signedOutCard.hidden = true;
    signedInCard.hidden = false;
    renderProfileUI({ syncInputs: true });
    if (!pendingInviteFromLink && !currentCase) {
      switchTab('chats');
      renderRecentCases();
    }
    void reconcileRecentCasesForUser(user);
  } else {
    currentUser = null;
    lastReconciledUid = '';
    safeStorageRemove(sessionStorage, sessionCaseKey);
    signedOutCard.hidden = false;
    signedInCard.hidden = true;
    userLabel.textContent = '';
    renderProfileUI({ syncInputs: true });
    renderRecentCases();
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
      void verifyAndPreviewJoin(invite.code, invite.password, {
        fromLink: true,
        token: invite.token || '',
        e2eeKey: invite.e2eeKey || '',
      });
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
const joinNameForm = $('#join-name-form');
const joinCustomNameInput = $('#join-custom-name');
const joinExistingRolesWrap = $('#join-existing-roles-wrap');
const joinPinForm = $('#join-pin-form');
const joinPinInput = $('#join-pin-input');
const blindSyncDialog = $('#blind-sync-dialog');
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
const analyzeDialog = $('#analyze-dialog');
const imagePreviewDialog = $('#image-preview-dialog');
const privacyDialog = $('#privacy-dialog');
const demoGuideDialog = $('#demo-guide-dialog');
const stickerDrawer = $('#sticker-drawer');
const stickerButton = $('#sticker-button');
const modeSelect = $('#mediator-mode-select');
const headerMoreToggle = $('#header-more-toggle');

const sessionCaseKey = 'mediation-active-case';
const proModeStorageKey = 'pipinky-pro-mode-v1';
const perimeterStickersKey = 'pipinky-perimeter-stickers-v1';
const safetyNotice = 'Možné ohrozenie: uprednostnite bezpečie. Pri bezprostrednom nebezpečenstve kontaktujte miestne tiesňové služby.';
const DEMO_GUIDE_STEPS = [
  {
    title: '1. Ukážkový chat',
    copy: 'Správy tu vytvárajú ukážkoví účastníci. Môžeš napísať vlastnú vetu a vyskúšať, ako sa rozhovor mení — v deme sa nič neukladá.',
  },
  {
    title: '2. Mediátor a nestrannosť',
    copy: 'Mediátora spúšťaš ručne. Tlačidlom Skontrolovať nestrannosť môže ktorýkoľvek účastník požiadať o vyvážený pohľad na obe strany.',
  },
  {
    title: '3. Súkromie a prestávka',
    copy: 'V reálnej miestnosti nájdeš vysvetlenie šifrovania pod Súkromie. Prestávka je najprv len pre teba; môžeš ju tiež oznámiť ostatným.',
  },
];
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
let offlineRetryAvailable = false;
let demoGuideIndex = 0;
let caseVersion = 0;
let lobbyBusy = false;
let joinedParticipants = [];
let lastReconciledUid = '';
let mediateCooldownUntil = 0;
let coachCooldownUntil = 0;
let mediateInFlight = false;
let coachInFlight = false;
let cooldownInterval;
let shareBarDismissed = false;
let shareBarPinnedOpen = false;
let manualChatMood = null;
let proModeEnabled = false;
let perimeterStickersEnabled = false;
let activeStickerPackId = STICKER_PACKS[0].id;
let selectedScenarioId = 'custom';
let lastRawDraft = '';
let softenInFlight = false;
let lastDismissedNudgeMsgId = '';
let lastTempLevel = 'green';
let sendCooldownTimer;
let bypassCooldownOnce = false;
let unreadBelowCount = 0;
let pendingReplyQuote = null;
let lastTypingAt = 0;
let sessionSentMessageCount = 0;
let deferredInstallPrompt = null;
let activeClosureAgreement = null;
let mediatorThinkingRow = null;
let mediatorThinkingTimer;
const soundDebouncer = createSoundDebouncer();
const pwaDismissedKey = 'pipinky-pwa-dismissed-v1';
let topicInfoOpen = false;
let latestRoomNotice = '';
let chatNoticeTimer;
let sceneStageExpanded = false;
let starterStripManualOpen = false;
let blindRoundActive = false;
let localPauseEndsAt = 0;
let activeBannerTimer;
let demoPartnerTyping = false;
let typingPeers = [];

function triggerHaptic(kind) {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    if (kind === 'light') navigator.vibrate(12);
    else if (kind === 'mediator') navigator.vibrate([14, 28, 14]);
    else if (kind === 'success') navigator.vibrate([18, 36, 18, 36, 30]);
  } catch {
    // Ignore vibration permission or unsupported platform errors.
  }
}
let stickerSending = false;
let copyLabelResetTimer;
let inlineCopyResetTimer;
let mediaRecorder = null;
let mediaStream = null;
let voiceChunks = [];
let voiceStartedAt = 0;
let voiceTimerInterval;
let voiceSending = false;
let voiceAction = 'cancel';
let activeVoicePlayer = null;
let pendingAttachment = null;
let previewImageData = null;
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
  ['Invalid case code or password', 'Kód miestnosti alebo heslo nesedia. Kód má tvar MED-XXXXXX (6 znakov za pomlčkou) — skontrolujte posledné znaky.'],
  ['Room is full', 'Miestnosť má už obsadených všetkých 8 miest. Zakladateľ môže založiť nový priestor.'],
  ['Invalid personal PIN', 'Osobný PIN nie je správny. Skúste to znova.'],
  ['PIN must be between 4 and 12 characters', 'Osobný PIN musí mať 4 až 12 znakov.'],
  ['Participant name is not listed in this case', 'Zvolené meno nie je uvedené v tomto prípade.'],
  ['Authentication required', 'Prihláste sa, prosím, do prípadu.'],
  ['Password must be between 1 and 72 bytes', 'Heslo musí mať 1 až 72 bajtov.'],
  ['Participants must have distinct, non-empty names and include the creator', 'Zadajte jedinečné mená všetkých účastníkov vrátane zakladateľa.'],
  ['Case membership is required to send messages', 'Prístup k miestnosti vypršal alebo bolo vaše meno prevzaté z iného zariadenia. Vstúpte prosím znova cez pozývací odkaz.'],
  ['Case membership is required', 'Prístup k miestnosti už nie je aktívny alebo bolo meno prevzaté z iného zariadenia.'],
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
  if (element === chatNotice) {
    clearTimeout(chatNoticeTimer);
    chatNoticeTimer = undefined;
  }
  element.hidden = true;
  element.textContent = '';
}

function showNotice(text) {
  const cleanText = String(text || '').trim();
  latestRoomNotice = cleanText;
  const topicNoticeEl = $('#topic-anchor-notice');
  if (topicNoticeEl) {
    topicNoticeEl.textContent = cleanText;
    topicNoticeEl.hidden = !cleanText;
  }
  const infoDot = $('#room-info-dot');
  if (infoDot && cleanText && !topicInfoOpen) {
    infoDot.hidden = false;
  }
  chatNotice.textContent = cleanText;
  chatNotice.hidden = !cleanText;
  clearTimeout(chatNoticeTimer);
  if (cleanText) {
    chatNoticeTimer = setTimeout(() => {
      clearMessage(chatNotice);
    }, 4500);
  }
}

chatNotice?.addEventListener('click', () => clearMessage(chatNotice));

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

function loadRecentCases(userId = currentUser?.id) {
  return loadRecentCasesForUser(userId);
}

function saveRecentCase(caseData, participantName, password = '', extra = {}) {
  const userId = currentUser?.id;
  if (!userId || !caseData?.id) return;
  const currentList = loadRecentCases(userId);
  const existing = currentList.find((item) => item.id === caseData.id);
  const rememberedPassword = password || casePassword || existing?.password || '';
  const lastMessage = extra.lastMessage ?? existing?.lastMessage ?? '';
  const updatedAt = extra.updatedAt ?? Date.now();
  const list = currentList.filter((item) => item.id !== caseData.id);
  list.unshift({
    id: caseData.id,
    case_code: caseData.case_code,
    title: caseData.title,
    participantName,
    ...(rememberedPassword ? { password: rememberedPassword } : {}),
    ...(lastMessage ? { lastMessage } : {}),
    updatedAt,
    ownerUid: userId,
  });
  saveRecentCasesForUser(userId, list);
  renderRecentCases();
}

function updateRecentCasePreview(caseId, message) {
  const userId = currentUser?.id;
  if (!userId || !caseId || !message) return;
  const list = loadRecentCases(userId);
  const index = list.findIndex((item) => item.id === caseId);
  if (index === -1) return;
  const summary = summarizeLastMessage(message);
  const parsedTime = Date.parse(message.created_at);
  const msgTime = Number.isFinite(parsedTime) ? parsedTime : Date.now();
  const updatedItem = {
    ...list[index],
    ...(summary ? { lastMessage: summary } : {}),
    updatedAt: Math.max(Number(list[index].updatedAt) || 0, msgTime),
    ownerUid: userId,
  };
  list.splice(index, 1);
  list.unshift(updatedItem);
  list.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  saveRecentCasesForUser(userId, list);
  renderRecentCases();
}

function getRememberedCasePassword(caseId) {
  return loadRecentCases().find((item) => item.id === caseId)?.password || '';
}

function removeRecentCase(caseId) {
  const userId = currentUser?.id;
  if (!userId) return;
  const list = loadRecentCases(userId).filter((item) => item.id !== caseId);
  saveRecentCasesForUser(userId, list);
  renderRecentCases();
}

async function reconcileRecentCasesForUser(user) {
  const userId = user?.id;
  if (!userId || lastReconciledUid === userId) return;
  lastReconciledUid = userId;

  try {
    let workingList = loadRecentCasesForUser(userId);
    const legacyItems = readLegacyRecentCases();
    if (legacyItems.length > 0) {
      const legacyResults = await Promise.all(
        legacyItems.map(async (item) => {
          const res = await supabase
            .from('case_members')
            .select('participant_name')
            .eq('case_id', item.id)
            .eq('user_id', userId)
            .maybeSingle();
          return { item, res };
        }),
      );
      const existingIds = new Set(workingList.map((i) => i.id));
      for (const { item, res } of legacyResults) {
        if (!res.error && res.data && !existingIds.has(item.id)) {
          workingList.push({
            ...item,
            participantName: res.data.participant_name || item.participantName || '',
            ownerUid: userId,
          });
          existingIds.add(item.id);
        }
      }
      if (legacyResults.every(({ res }) => !res.error)) {
        workingList = saveRecentCasesForUser(userId, workingList);
        clearLegacyRecentCases();
      }
    }

    if (workingList.length === 0) {
      if (currentUser?.id === userId) {
        renderRecentCases();
        renderProfileUI();
      }
      return;
    }

    const membershipChecks = await Promise.all(
      workingList.map(async (item) => {
        const res = await supabase
          .from('case_members')
          .select('participant_name')
          .eq('case_id', item.id)
          .eq('user_id', userId)
          .maybeSingle();
        return { item, res };
      }),
    );

    const verifiedList = membershipChecks
      .filter(({ res }) => Boolean(res.error || res.data))
      .map(({ item, res }) => ({
        ...item,
        ...(res.data?.participant_name ? { participantName: res.data.participant_name } : {}),
        ownerUid: userId,
      }));

    if (verifiedList.length !== workingList.length || legacyItems.length > 0) {
      saveRecentCasesForUser(userId, verifiedList);
    }
    if (currentUser?.id === userId) {
      renderRecentCases();
      renderProfileUI();
    }
  } catch {
    // Ignore background reconciliation errors cleanly.
  }
}

function renderRecentCases() {
  const container = $('#recent-cases');
  const listEl = $('#recent-cases-list');
  const searchWrap = $('#chat-search-wrap');
  const searchInput = $('#chat-search-input');
  const emptyState = $('#chats-empty-state');
  const emptyTitle = $('#chats-empty-title');
  const emptyCopy = $('#chats-empty-copy');
  if (!container || !listEl) return;

  const allItems = loadRecentCases().sort(
    (a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0),
  );
  const query = (searchInput?.value || '').trim().toLowerCase();
  const items = query
    ? allItems.filter((item) =>
        `${item.title || ''} ${item.case_code || ''} ${item.participantName || ''} ${item.lastMessage || ''}`
          .toLowerCase()
          .includes(query),
      )
    : allItems;

  if (searchWrap) searchWrap.hidden = allItems.length === 0;
  listEl.replaceChildren();
  container.hidden = items.length === 0;

  if (emptyState) {
    emptyState.hidden = items.length > 0;
    if (items.length === 0) {
      if (emptyTitle) {
        emptyTitle.textContent = query ? 'Nenašiel sa žiadny chat' : 'Zatiaľ žiadne chaty';
      }
      if (emptyCopy) {
        emptyCopy.textContent = query
          ? 'Skús iný názov alebo vymaž hľadanie.'
          : 'Vytvor nový rozhovor a pošli pozvánku druhej strane.';
      }
    }
  }

  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recent-item wa-chat-row';
    btn.setAttribute('role', 'listitem');

    const avatar = document.createElement('span');
    avatar.className = `wa-chat-avatar wa-av-${getAvatarVariant(item.case_code || item.id)}`;
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = getAvatarInitials(item.title || item.participantName);

    const main = document.createElement('div');
    main.className = 'wa-chat-main';

    const top = document.createElement('div');
    top.className = 'wa-chat-top';
    const title = document.createElement('strong');
    title.className = 'wa-chat-title';
    title.textContent = item.title || 'Súkromný rozhovor';
    const time = document.createElement('span');
    time.className = 'wa-chat-time';
    time.textContent = formatChatTime(item.updatedAt);
    top.append(title, time);

    const preview = document.createElement('span');
    preview.className = 'wa-chat-preview';
    preview.textContent = item.lastMessage || `${item.case_code} · ${item.participantName || 'Účastník'}`;

    main.append(top, preview);

    const chevron = document.createElement('span');
    chevron.className = 'wa-chat-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.textContent = '›';

    btn.append(avatar, main, chevron);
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
    const user = data.session?.user;
    if (!user?.id) {
      throw new Error('Najprv sa prihlás do svojho účtu.');
    }
    if (item.ownerUid && item.ownerUid !== user.id) {
      removeRecentCase(item.id);
      throw new Error('Tento rozhovor patrí inému účtu.');
    }
    try {
      await openCase(item.id, user);
      if (item.password) casePassword = item.password;
      return;
    } catch (openError) {
      if (openError instanceof CaseUnavailableError) {
        removeRecentCase(item.id);
        throw new Error('K tomuto rozhovoru už nemáš prístup alebo bol zmazaný.', {
          cause: openError,
        });
      }
      throw openError;
    }
  } catch (error) {
    showError(loginError, error);
  } finally {
    setLobbyBusy(false);
  }
}

function switchTab(tab = 'chats') {
  const target = tab === 'create' || tab === 'join' || tab === 'profile' ? tab : 'chats';
  const chatsHome = $('#chats-home-panel');
  if (chatsHome) chatsHome.hidden = target !== 'chats';
  $('#create-panel').hidden = target !== 'create';
  $('#join-panel').hidden = target !== 'join';
  const profilePanel = $('#profile-panel');
  if (profilePanel) profilePanel.hidden = target !== 'profile';
  if (target === 'join') {
    joinForm.hidden = false;
    $('#join-panel-title').textContent = 'Pripojiť sa cez odkaz';
  } else if (target === 'profile') {
    renderProfileUI({ syncInputs: true });
    const statusEl = $('#profile-saved-status');
    if (statusEl) statusEl.textContent = '';
  }
  clearMessage(loginError);
}

function setLobbyBusy(busy) {
  lobbyBusy = busy;
  document
    .querySelectorAll(
      '#google-signin-button, #invite-guest-join-button, #invite-guest-name, #google-signout-button, #profile-button, #back-from-profile-button, #profile-save-button, #profile-photo-button, #profile-photo-remove, #open-join-button, #back-to-create-button, #back-from-create-button, #open-create-fab, #empty-create-button, #empty-join-button, #create-room-form input, #create-room-form button, #join-room-form input, #join-room-form button, #join-name-form input, #join-name-form button, #join-pin-form input, #join-pin-form button, .recent-item',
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

function getActiveParticipants() {
  if (joinedParticipants.length > 0) return [...joinedParticipants];
  if (currentParticipant) return [currentParticipant];
  return (currentCase?.participants || []).slice(0, 1);
}

function recordInviteSent() {
  if (!currentCase?.id) return;
  markInviteSent(currentCase.id, getActiveParticipants().length);
  updateRoomSubtitle();
}

function syncEmptyRoomCta() {
  const emptyCopy = $('#chat-empty-copy');
  const emptyShareBtn = $('#chat-empty-share-btn');
  const aloneInRealRoom = Boolean(currentCase && !isDemoMode && getActiveParticipants().length <= 1);
  if (emptyCopy) {
    emptyCopy.textContent = aloneInRealRoom
      ? 'Miestnosť je pripravená — zatiaľ si tu sám/sama.'
      : 'Napíš správu alebo zavolaj mediátora.';
  }
  if (emptyShareBtn) {
    emptyShareBtn.hidden = !aloneInRealRoom;
  }
}

function syncHeaderSoundButton() {
  const btn = $('#header-sound-toggle');
  if (!btn) return;
  const enabled = loadProfile(currentUser?.id).soundEnabled !== false;
  btn.textContent = enabled ? '🔊 Zvuky správ: Zap' : '🔇 Zvuky správ: Vyp';
  btn.setAttribute('aria-pressed', String(enabled));
  btn.title = enabled ? 'Zvuky správ: Zapnuté (klikni pre stíšenie)' : 'Zvuky správ: Stíšené';
}

function setTopicInfoOpen(open) {
  topicInfoOpen = Boolean(open) && Boolean(currentCase);
  const bar = $('#topic-anchor-bar');
  const toggleBtn = $('#room-info-toggle');
  const infoDot = $('#room-info-dot');
  if (bar) bar.hidden = !topicInfoOpen;
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(topicInfoOpen));
  if (topicInfoOpen && infoDot) infoDot.hidden = true;
}

function setSceneStageExpanded(expanded) {
  sceneStageExpanded = Boolean(expanded);
  const stage = $('#mediation-scene-stage');
  const toggleBtn = $('#scene-compact-toggle');
  const menuBtn = $('#menu-toggle-scene');
  if (stage) stage.hidden = !sceneStageExpanded;
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', String(sceneStageExpanded));
    toggleBtn.textContent = sceneStageExpanded ? 'Skryť ▴' : 'Kruh ▾';
  }
  if (menuBtn) {
    menuBtn.setAttribute('aria-expanded', String(sceneStageExpanded));
    menuBtn.textContent = sceneStageExpanded ? '🌉 Kruh porozumenia: Skryť' : '🌉 Kruh porozumenia: Zobraziť';
  }
}

function setReplyQuote(senderName, snippet) {
  const flat = String(snippet || '')
    .replace(/^>\s*@[^:]+:\s*[^\r\n]+\r?\n*/u, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  if (!flat) return;
  pendingReplyQuote = { senderName: senderName || 'Účastník', snippet: flat };
  const bar = $('#reply-quote-bar');
  const authorEl = $('#reply-quote-author');
  const snippetEl = $('#reply-quote-snippet');
  if (authorEl) authorEl.textContent = `Odpovedáš pre ${pendingReplyQuote.senderName}`;
  if (snippetEl) snippetEl.textContent = pendingReplyQuote.snippet;
  if (bar) bar.hidden = false;
  messageInput.focus();
}

function clearReplyQuote() {
  pendingReplyQuote = null;
  const bar = $('#reply-quote-bar');
  if (bar) bar.hidden = true;
}

function updateTopicAnchorBar(data = currentCase) {
  const bar = $('#topic-anchor-bar');
  const textEl = $('#topic-anchor-text');
  const membersEl = $('#topic-anchor-members');
  const noticeEl = $('#topic-anchor-notice');
  if (!bar || !textEl) return;
  if (!data) {
    bar.hidden = true;
    return;
  }
  const starter = safeStorageGet(sessionStorage, `pipinky_starter_prompt:${data.id}`) || '';
  textEl.textContent = starter ? `${data.title} — ${starter}` : data.title || 'Súkromný rozhovor';
  if (membersEl) {
    const onlineCount = getActiveParticipants().filter(
      (n) => n === currentParticipant || onlineParticipants.has(n),
    ).length;
    membersEl.textContent = `${onlineCount}/${Math.max(getActiveParticipants().length, 1)} online`;
  }
  if (noticeEl) {
    noticeEl.textContent = latestRoomNotice;
    noticeEl.hidden = !latestRoomNotice;
  }
  bar.hidden = !topicInfoOpen;
}

function renderPresence() {
  if (!currentCase) return;
  const bar = $('#presence-bar');
  if (bar) {
    bar.replaceChildren();
    for (const name of getActiveParticipants()) {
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
  }
  updateTopicAnchorBar(currentCase);
  syncEmptyRoomCta();
  syncInlineShareBar();
  renderSceneStage();
}

function renderSceneStage() {
  if (!currentCase) return;
  const stage = $('#mediation-scene-stage');
  if (!stage) return;

  const allMessages = [...messages.values()];
  const activeParticipants = getActiveParticipants();
  const inviteTarget = loadInviteTarget(currentCase.id);
  const invitePending = Boolean(inviteTarget && inviteTarget > activeParticipants.length);
  const model = buildSceneStageModel({
    participants: activeParticipants,
    onlineParticipants,
    currentParticipant,
    currentUserId: currentUser?.id || '',
    messages: allMessages,
    invitePending,
    mood: chatView.dataset.mood || 'default',
    mediateInFlight,
  });

  const activePause = detectActivePause(allMessages, currentParticipant);
  const bridge = computeBridgeProgress(currentCase.phase);
  const tempSignal = computeTemperatureSignal({
    mood: chatView.dataset.mood || 'default',
    paceStatus: currentCase.pace_status,
    messages: allMessages,
  });
  lastTempLevel = tempSignal.level;

  const otherSeat = $('#scene-seat-other');
  const otherAvatar = $('#scene-other-avatar');
  const otherDot = $('#scene-other-dot');
  const otherNameEl = $('#scene-other-name');
  const otherBubble = $('#scene-other-bubble');
  if (otherSeat) {
    otherSeat.classList.toggle('is-waiting', model.otherSeat.isWaiting);
    otherSeat.classList.toggle('is-speaking', model.otherSeat.isLatestSpeaker);
    otherSeat.classList.toggle('is-pausing', Boolean(activePause));
  }
  if (otherAvatar) {
    otherAvatar.textContent = model.otherSeat.isWaiting ? '?' : getAvatarInitials(model.otherSeat.name);
  }
  if (otherDot) {
    otherDot.classList.toggle('is-online', model.otherSeat.isOnline);
  }
  if (otherNameEl) {
    otherNameEl.textContent = model.otherSeat.displayLabel;
    if (model.otherSeat.extraCount > 0) {
      otherNameEl.title = [model.otherSeat.name, ...model.otherSeat.extraNames].join(', ');
    } else {
      otherNameEl.removeAttribute('title');
    }
  }
  if (otherBubble) {
    const bubbleText = activePause
      ? `🫧 Upokojuje sa (${activePause.minutes} min)`
      : model.otherSeat.latestSnippet;
    otherBubble.textContent = bubbleText;
    otherBubble.hidden = !bubbleText;
  }

  const selfSeat = $('#scene-seat-self');
  const selfNameEl = $('#scene-self-name');
  const selfBubble = $('#scene-self-bubble');
  const selfDot = $('#scene-self-dot');
  if (selfSeat) {
    selfSeat.classList.toggle('is-speaking', model.selfSeat.isLatestSpeaker);
  }
  if (selfDot) {
    selfDot.classList.toggle('is-online', model.selfSeat.isOnline);
  }
  if (selfNameEl) {
    selfNameEl.textContent = model.selfSeat.name;
  }
  if (selfBubble) {
    selfBubble.textContent = model.selfSeat.latestSnippet;
    selfBubble.hidden = !model.selfSeat.latestSnippet;
  }
  const profileDisplay = resolveProfileDisplay(currentUser, loadProfile(currentUser?.id));
  applyAvatarElement($('#scene-self-avatar'), $('#scene-self-img'), $('#scene-self-label'), profileDisplay);

  const mediatorNode = $('#scene-mediator-node');
  const mediatorStatus = $('#scene-mediator-status');
  if (mediatorNode) {
    mediatorNode.classList.toggle('is-thinking', model.mediatorNode.isThinking);
    mediatorNode.classList.toggle('is-speaking', model.mediatorNode.isLatestSpeaker);
    mediatorNode.disabled = Boolean(mediateInFlight || Date.now() < mediateCooldownUntil);
  }
  if (mediatorStatus) {
    mediatorStatus.textContent = model.mediatorNode.statusLabel;
  }

  const tempDot = $('#scene-temp-dot');
  if (tempDot) {
    tempDot.dataset.temp = tempSignal.level;
    tempDot.title = tempSignal.label;
    tempDot.setAttribute('aria-label', `Tón rozhovoru: ${tempSignal.label}`);
  }

  stage.querySelectorAll('[data-bridge-stone]').forEach((stoneEl) => {
    const step = Number(stoneEl.dataset.bridgeStone) || 1;
    stoneEl.classList.toggle('is-lit', step <= bridge.completedStones);
  });
  stage.querySelectorAll('[data-bridge-pip]').forEach((pipEl) => {
    const step = Number(pipEl.dataset.bridgePip) || 1;
    pipEl.classList.toggle('is-lit', step <= bridge.completedStones);
  });
  const phaseLabelEl = $('#scene-bridge-phase-label');
  if (phaseLabelEl) phaseLabelEl.textContent = bridge.phaseLabel;

  const compactParticipants = $('#scene-compact-participants');
  if (compactParticipants) {
    compactParticipants.textContent = model.otherSeat.isWaiting
      ? `${model.selfSeat.name} · Čaká sa na druhú stranu`
      : `${model.selfSeat.name} · ${model.otherSeat.displayLabel}`;
  }
  const compactTempDot = $('#scene-compact-temp-dot');
  if (compactTempDot) {
    compactTempDot.dataset.temp = tempSignal.level;
    compactTempDot.title = tempSignal.label;
  }
  const compactPhase = $('#scene-compact-phase');
  if (compactPhase) {
    const phaseName = bridge.phaseLabel.replace(/^\d+\.\s*/, '');
    compactPhase.textContent = `${bridge.completedStones}/4 ${phaseName}`;
  }
  document.querySelectorAll('[data-compact-pip]').forEach((pipEl) => {
    const step = Number(pipEl.dataset.compactPip) || 1;
    pipEl.classList.toggle('is-lit', step <= bridge.completedStones);
  });
  syncActiveModeBanner();

  const nudgeBar = $('#mediator-nudge-bar');
  if (nudgeBar) {
    const dismissed =
      Boolean(tempSignal.latestTriggerId) && tempSignal.latestTriggerId === lastDismissedNudgeMsgId;
    nudgeBar.hidden = !(tempSignal.shouldNudge && !dismissed && !mediateInFlight);
    nudgeBar.dataset.triggerId = tempSignal.latestTriggerId || '';
  }

  const extraContainer = $('#scene-extra-participants');
  if (extraContainer) {
    if (model.otherSeat.extraNames.length === 0) {
      extraContainer.hidden = true;
      extraContainer.replaceChildren();
    } else {
      const chips = model.otherSeat.extraNames.map((name) => {
        const chip = document.createElement('span');
        chip.className = 'scene-extra-chip';
        const dot = document.createElement('span');
        dot.className = `scene-extra-chip-dot${onlineParticipants.has(name) ? ' is-online' : ''}`;
        dot.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.textContent = name;
        chip.append(dot, label);
        return chip;
      });
      extraContainer.replaceChildren(...chips);
      extraContainer.hidden = false;
    }
  }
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

  const prevKey = joinedParticipants.join('\0');
  const prevJoinedCount = joinedParticipants.length;
  const memberSet = new Set();
  const nextTypingPeers = [];
  if (typeof channel?.membersState === 'function') {
    for (const entry of channel.membersState() || []) {
      const name = String(entry?.participant_name || '').trim();
      if (name) {
        memberSet.add(name);
        if (entry?.typing && name !== currentParticipant && !nextTypingPeers.includes(name)) {
          nextTypingPeers.push(name);
        }
      }
    }
  }
  typingPeers = nextTypingPeers;
  syncTypingIndicator();
  if (currentParticipant) memberSet.add(currentParticipant);
  const nextJoined = [...memberSet];
  const changed = prevKey !== nextJoined.join('\0');
  joinedParticipants = nextJoined;

  if (shouldAutoCloseShareBar({ prevCount: prevJoinedCount, nextCount: nextJoined.length })) {
    shareBarPinnedOpen = false;
    shareBarDismissed = true;
    if (prevJoinedCount > 0 && currentCase) {
      showNotice('Druhá strana sa pripojila do rozhovoru.');
    }
  }

  updateRoomSubtitle();
  renderPresence();
  if (changed && currentCase) {
    renderMessages();
    renderMemoryPanel();
    renderCoachAgreements();
  }
}

function syncTypingIndicator() {
  const bar = $('#typing-indicator-bar');
  const textEl = $('#typing-indicator-text');
  if (!bar || !textEl) return;
  if (!currentCase) {
    bar.hidden = true;
    return;
  }
  if (demoPartnerTyping) {
    textEl.textContent = 'Peter práve píše…';
    bar.hidden = false;
    return;
  }
  if (typingPeers.length > 0) {
    textEl.textContent = `${typingPeers.join(', ')} práve píše…`;
    bar.hidden = false;
    return;
  }
  bar.hidden = true;
}

function getSharedPauseEndsAt() {
  const allMsgs = [...messages.values()];
  const detected = detectActivePause(allMsgs, '');
  if (!detected) return 0;
  const latestSystem = allMsgs
    .filter((m) => m && m.message_type === 'system')
    .sort((a, b) => Number(a.id) - Number(b.id))
    .reverse()
    .find((m) => detectActivePause([m], ''));
  const createdMs = Date.parse(latestSystem?.created_at || '');
  if (!Number.isFinite(createdMs)) return 0;
  const endsAt = createdMs + detected.minutes * 60_000;
  return endsAt > Date.now() ? endsAt : 0;
}

function syncActiveModeBanner() {
  const banner = $('#active-mode-banner');
  const blindChip = $('#active-blind-chip');
  const pauseChip = $('#active-pause-chip');
  const pauseLabel = $('#active-pause-label');
  if (!banner) return;
  clearTimeout(activeBannerTimer);
  activeBannerTimer = undefined;
  if (!currentCase) {
    banner.hidden = true;
    return;
  }
  const sharedEndsAt = getSharedPauseEndsAt();
  const effectivePauseEndsAt = Math.max(localPauseEndsAt || 0, sharedEndsAt);
  const remainingSec = effectivePauseEndsAt > Date.now()
    ? Math.max(0, Math.ceil((effectivePauseEndsAt - Date.now()) / 1000))
    : 0;
  if (blindChip) blindChip.hidden = !blindRoundActive;
  if (pauseChip) pauseChip.hidden = remainingSec <= 0;
  if (pauseLabel && remainingSec > 0) {
    const mins = String(Math.floor(remainingSec / 60)).padStart(2, '0');
    const secs = String(remainingSec % 60).padStart(2, '0');
    pauseLabel.textContent = `⏸️ Pauza · ${mins}:${secs}`;
  }
  banner.hidden = !blindRoundActive && remainingSec <= 0;
  if (remainingSec > 0) {
    activeBannerTimer = setTimeout(syncActiveModeBanner, 1000);
  } else if (localPauseEndsAt && Date.now() >= localPauseEndsAt) {
    localPauseEndsAt = 0;
  }
}

function setMemoryTab(tab) {
  const isOverview = tab === 'overview';
  const overviewTab = $('#memory-tab-overview');
  const agreementsTab = $('#memory-tab-agreements');
  const overviewPane = $('#memory-overview-pane');
  const agreementsPane = $('#memory-agreements-pane');
  if (!overviewTab || !agreementsTab || !overviewPane || !agreementsPane) return;
  overviewTab.classList.toggle('is-active', isOverview);
  overviewTab.setAttribute('aria-selected', String(isOverview));
  agreementsTab.classList.toggle('is-active', !isOverview);
  agreementsTab.setAttribute('aria-selected', String(!isOverview));
  overviewPane.hidden = !isOverview;
  agreementsPane.hidden = isOverview;
}

function renderMemoryPanel() {
  if (!currentCase) return;
  const memory =
    currentCase.case_memory && typeof currentCase.case_memory === 'object' && !Array.isArray(currentCase.case_memory)
      ? currentCase.case_memory
      : {};

  const fillList = (selector, items, emptyText) => {
    const el = $(selector);
    if (!el) return;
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
      li.className = 'memory-list-item';
      const span = document.createElement('span');
      span.textContent = text;
      const disputeBtn = document.createElement('button');
      disputeBtn.type = 'button';
      disputeBtn.className = 'memory-dispute-btn';
      disputeBtn.textContent = 'Toto nesedí';
      disputeBtn.addEventListener('click', () => {
        const shortText = text.length > 56 ? `${text.slice(0, 53)}…` : text;
        closeMemoryPanel();
        messageInput.value = `Upresnenie („${shortText}“): z môjho pohľadu je to takto — `;
        autoSizeMessageInput();
        updateToneCompass();
        messageInput.focus();
      });
      li.append(span, disputeBtn);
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

  const allAgreements = [...agreements.values()];
  const countBadge = $('#memory-agreements-count');
  if (countBadge) countBadge.textContent = String(allAgreements.length);

  const activeList = $('#memory-active-agreements');
  const acceptedList = $('#memory-accepted-agreements');
  const renderAgreementCards = (el, items, emptyText) => {
    if (!el) return;
    el.replaceChildren();
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'memory-empty';
      li.textContent = emptyText;
      el.append(li);
      return;
    }
    const statusMap = {
      pending: 'Čaká na hlasovanie',
      accepted: '✓ Schválená všetkými',
      rejected: 'Odmietnutá',
    };
    for (const ag of items) {
      const li = document.createElement('li');
      li.className = `memory-agreement-item${ag.status === 'accepted' ? ' is-accepted' : ''}`;
      const statusStrong = document.createElement('strong');
      statusStrong.textContent = statusMap[ag.status] || ag.status;
      const bodySpan = document.createElement('span');
      bodySpan.textContent = ag.proposal_text || 'Návrh dohody';
      li.append(statusStrong, bodySpan);
      el.append(li);
    }
  };
  renderAgreementCards(
    activeList,
    allAgreements.filter((ag) => ag.status === 'pending'),
    'Žiadne aktívne návrhy na hlasovanie.',
  );
  renderAgreementCards(
    acceptedList,
    allAgreements.filter((ag) => ag.status !== 'pending'),
    'Zatiaľ bez uzavretých dohôd.',
  );
}

function renderCase(data) {
  currentCase = data;
  if (!isDemoMode) {
    safeStorageSet(
      sessionStorage,
      sessionCaseKey,
      JSON.stringify({
        id: data.id,
        case_code: data.case_code,
        title: data.title,
        participantName: currentParticipant,
        ownerUid: currentUser?.id || '',
        ...(casePassword ? { password: casePassword } : {}),
        participants: data.participants,
        phase: data.phase,
        pace_status: data.pace_status,
      }),
    );
    if (currentParticipant) saveRecentCase(data, currentParticipant);
  }
  $('#case-title-display').textContent = data.title;
  $('#case-code-badge').textContent = data.case_code;
  $('#current-user').textContent = currentParticipant;
  syncPrivacyPanel();
  updateRoomSubtitle();
  const pace = {
    calm: 'Pokojné tempo',
    active: 'Aktívne tempo',
    slow_down: 'Spomaľme',
  }[data.pace_status];
  chatView.dataset.pace = data.pace_status || 'calm';
  $('#pace-indicator').dataset.pace = pace ? data.pace_status : 'unavailable';
  $('#tension-label').textContent = pace || 'Nedostupné';
  setPhase(data.phase);
  const phaseCopy = getPhaseMicrocopy(data.phase);
  messageInput.placeholder = phaseCopy.placeholder;
  syncHeaderSoundButton();
  updateTopicAnchorBar(data);
  updateCharCounter();
  updateEmptyStarterStrip();
  updateCooldownUI();
  const customStarter = safeStorageGet(sessionStorage, `pipinky_starter_prompt:${data.id}`);
  const firstStarterChip = document.querySelector('#chat-empty .starter-chip');
  if (customStarter && firstStarterChip) {
    firstStarterChip.dataset.starter = customStarter;
    firstStarterChip.textContent = `„${customStarter.length > 52 ? `${customStarter.slice(0, 49)}…` : customStarter}“`;
  }
  renderPresence();
  renderMemoryPanel();
  renderCoachAgreements();
  updateChatMood();
}

function updateCooldownUI() {
  const now = Date.now();
  const medLeft = Math.max(0, Math.ceil((mediateCooldownUntil - now) / 1000));
  const coachLeft = Math.max(0, Math.ceil((coachCooldownUntil - now) / 1000));

  const medBtn = $('#mediate-button');
  const medLabel = medBtn.querySelector('.mediator-label');
  const phaseCopy = getPhaseMicrocopy(currentCase?.phase);
  medBtn.classList.toggle('is-thinking', Boolean(mediateInFlight));
  if (mediateInFlight) {
    medBtn.disabled = true;
    medLabel.textContent = phaseCopy.thinkingLabel;
  } else if (medLeft > 0) {
    medBtn.disabled = true;
    medLabel.textContent = `Mediátor (${medLeft} s)`;
  } else {
    medBtn.disabled = false;
    medLabel.textContent = 'Vyvolať mediátora';
  }
  const modeToggle = $('#mediator-mode-toggle');
  if (modeToggle) modeToggle.disabled = medBtn.disabled;

  const coachBtn = $('#coach-button');
  const coachLabel = coachBtn.querySelector('.coach-label');
  if (coachInFlight) {
    coachBtn.disabled = true;
    coachLabel.textContent = 'Premýšľa…';
  } else if (coachLeft > 0) {
    coachBtn.disabled = true;
    coachLabel.textContent = `Kouč (${coachLeft} s)`;
  } else {
    coachBtn.disabled = false;
    coachLabel.textContent = 'Kouč';
  }

  if (medLeft === 0 && coachLeft === 0 && cooldownInterval) {
    clearInterval(cooldownInterval);
    cooldownInterval = undefined;
  }
  renderSceneStage();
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
  status.className = 'agreement-status-pill';
  if (!agreement) {
    status.textContent = 'Načítava sa stav dohody…';
    article.append(status);
    return;
  }
  const labels = {
    pending: 'Čaká na hlasovanie všetkých účastníkov',
    accepted: '✓ Dohoda je prijatá',
    rejected: 'Dohoda bola odmietnutá',
  };
  status.dataset.status = agreement.status || 'pending';
  status.textContent = labels[agreement.status] || agreement.status;
  article.append(status);

  const signatures = document.createElement('p');
  signatures.className = 'agreement-signatures';
  const participants = getActiveParticipants();
  const isVotedBy = (name) =>
    agreement.accepted_by.includes(name) ||
    (name === currentParticipant && currentSlotName && agreement.accepted_by.includes(currentSlotName));
  participants.forEach((name, idx) => {
    if (idx > 0) signatures.append(' · ');
    const accepted = isVotedBy(name);
    const span = document.createElement('span');
    if (accepted) span.className = 'is-accepted';
    const state = accepted ? 'súhlasí' : agreement.status === 'pending' ? 'čaká sa' : 'nepotvrdené';
    span.textContent = `${name} (${state})`;
    signatures.append(span);
  });
  article.append(signatures);

  if (agreement.status === 'accepted') {
    const sealBadge = document.createElement('p');
    sealBadge.className = 'agreement-seal-badge';
    sealBadge.textContent = '🔐 Overujem kryptografickú pečať…';
    article.append(sealBadge);
    void computeAgreementSeal({
      caseCode: currentCase?.case_code || '',
      agreementId: agreement.id || agreementId,
      proposalText: agreement.proposal_text || '',
      acceptedBy: agreement.accepted_by || [],
      createdAt: agreement.created_at || '',
    })
      .then((hash) => {
        if (!sealBadge.isConnected) return;
        sealBadge.textContent = `🔐 Zapečatené SHA-256: ${shortSealHash(hash)}`;
        sealBadge.title = `Úplný odtlačok (SHA-256): ${hash}`;
      })
      .catch(() => {
        if (sealBadge.isConnected) sealBadge.remove();
      });
  }

  if (agreement.status === 'rejected') {
    const rescueBtn = document.createElement('button');
    rescueBtn.type = 'button';
    rescueBtn.className = 'button button-quiet button-sm';
    rescueBtn.textContent = '✏️ Upraviť a navrhnúť novú verziu';
    rescueBtn.addEventListener('click', () => {
      if (!currentCase) return;
      clearMessage($('#agreement-error'));
      const proposalInput = $('#agreement-proposal-input');
      if (proposalInput) proposalInput.value = agreement.proposal_text || '';
      agreementDialog.showModal();
      proposalInput?.focus();
    });
    article.append(rescueBtn);
  }

  if (agreement.status !== 'pending') return;
  const controls = document.createElement('div');
  controls.className = 'agreement-actions';
  const acceptedCount = Array.isArray(agreement.accepted_by) ? agreement.accepted_by.length : 0;
  const totalCount = Math.max(acceptedCount, participants.length, 2);
  for (const [label, accept] of [
    [`✓ Súhlasím (${acceptedCount}/${totalCount})`, true],
    ['✕ Zamietnuť', false],
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = accept ? 'button button-primary' : 'button button-quiet';
    button.textContent = label;
    button.disabled =
      accept &&
      (agreement.accepted_by.includes(currentParticipant) ||
        Boolean(currentSlotName && agreement.accepted_by.includes(currentSlotName)));
    button.addEventListener('click', async () => {
      controls.querySelectorAll('button').forEach((item) => {
        item.disabled = true;
      });
      clearMessage(chatError);
      if (isDemoMode) {
        const result = voteDemoAgreement(agreement, accept);
        if (result.error) {
          showError(chatError, result.error);
          renderMessages();
        }
        return;
      }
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
      if (data?.status === 'accepted' && !isDemoMode && typeof supabase.applyCaseTtl === 'function') {
        void supabase.applyCaseTtl({
          caseId: currentCase.id,
          caseCode: currentCase.case_code,
          days: 14,
        }).catch(() => {});
      }
      renderMessages();
      renderMemoryPanel();
      renderCoachAgreements();
      await refreshCase().catch((err) => showError(currentCase ? chatError : loginError, err));
    });
    controls.append(button);
  }
  const suggest = document.createElement('button');
  suggest.type = 'button';
  suggest.className = 'button button-outline';
  suggest.textContent = '✎ Upraviť';
  suggest.addEventListener('click', () => {
    if (!currentCase) return;
    clearMessage($('#agreement-error'));
    const proposalInput = $('#agreement-proposal-input');
    if (proposalInput) proposalInput.value = agreement.proposal_text || '';
    agreementDialog.showModal();
    proposalInput?.focus();
  });
  controls.insertBefore(suggest, controls.lastElementChild);
  article.append(controls);
}

function avatarColorClass(name) {
  const list = currentCase?.participants || [];
  const idx = list.indexOf(name);
  if (idx >= 0) return `msg-avatar-${idx % 4}`;
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) % 4;
  return `msg-avatar-${Math.abs(hash) % 4}`;
}

function createMessageAvatar(name, isAiMediator) {
  const avatar = document.createElement('div');
  avatar.setAttribute('aria-hidden', 'true');
  if (isAiMediator) {
    avatar.className = 'msg-avatar msg-avatar-mediator';
    avatar.textContent = 'AI';
    return avatar;
  }
  avatar.className = `msg-avatar ${avatarColorClass(name)}`;
  avatar.textContent = String(name || '?').trim().charAt(0).toUpperCase() || '?';
  return avatar;
}

function appendMessageReactionsBar(article, message, targetReactions = [], { isOwn, isMediatorCard }) {
  if (isMediatorCard || message.message_type === 'system') return;

  const grouped = new Map();
  for (const item of targetReactions) {
    if (!item?.reaction_id) continue;
    const list = grouped.get(item.reaction_id) || [];
    list.push(item);
    grouped.set(item.reaction_id, list);
  }

  if (isOwn && grouped.size === 0) return;

  const bar = document.createElement('div');
  bar.className = 'message-reactions-bar';

  if (isOwn) {
    for (const def of QUICK_REACTIONS) {
      const items = grouped.get(def.id) || [];
      if (!items.length) continue;
      const badge = document.createElement('span');
      badge.className = 'reaction-badge';
      badge.textContent = `${def.short} · ${items.map((x) => x.sender_name).join(', ')}`;
      bar.append(badge);
    }
    article.append(bar);
    return;
  }

  for (const def of QUICK_REACTIONS) {
    const items = grouped.get(def.id) || [];
    const alreadySent = items.some((x) => x.sender_id && x.sender_id === currentUser?.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `reaction-btn${alreadySent ? ' is-active' : ''}`;
    btn.textContent = items.length > 0 ? `${def.short} (${items.length})` : def.short;
    btn.disabled = alreadySent;
    btn.title = def.label;
    btn.addEventListener('click', async () => {
      if (!currentCase || !currentUser || alreadySent) return;
      btn.disabled = true;
      clearMessage(chatError);
      if (isDemoMode) {
        const id = ++demoNextMessageId;
        messages.set(String(id), {
          id,
          case_id: currentCase.id,
          sender_id: currentUser.id,
          sender_name: currentParticipant || 'Lucia',
          message: def.label,
          is_mediator: false,
          message_type: 'chat',
          structured_data: {
            kind: 'reaction',
            target_message_id: String(message.id),
            reaction_id: def.id,
          },
          agreement_id: null,
          created_at: new Date().toISOString(),
        });
        renderMessages();
        return;
      }
      try {
        const { error } = await supabase.from('chat_messages').insert({
          case_id: currentCase.id,
          sender_id: currentUser.id,
          sender_name: currentParticipant || 'Účastník',
          message: def.label,
          structured_data: {
            kind: 'reaction',
            target_message_id: String(message.id),
            reaction_id: def.id,
          },
        });
        if (error) throw error;
        await loadCaseData(currentCase.id, caseVersion);
      } catch (error) {
        btn.disabled = false;
        showError(chatError, error);
      }
    });
    bar.append(btn);
  }
  article.append(bar);
}

function appendNeutralityButton(article, message) {
  const wrap = document.createElement('div');
  wrap.className = 'mediator-neutrality-bar';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mediator-neutrality-btn';
  btn.textContent = '⚖️ Pripadá mi to jednostranné';
  btn.addEventListener('click', () => {
    const speaker = currentParticipant || 'jeden z účastníkov';
    void mediate(
      `Účastník ${speaker} má pocit, že predchádzajúca odpoveď mediátora bola jednostranná. Prehodnoť prosím svoju reakciu úplne nestranne, uznaj pocity a potreby (${speaker}) a vytvor vyvážený priestor pre obe strany.`,
    );
  });

  const reportBtn = document.createElement('button');
  reportBtn.type = 'button';
  reportBtn.className = 'mediator-report-btn';
  reportBtn.textContent = '🚩 Nahlásiť';

  const reportOptions = document.createElement('div');
  reportOptions.className = 'mediator-report-bar';
  reportOptions.hidden = true;
  const reasons = [
    { id: 'biased', label: 'Jednostranná' },
    { id: 'harmful', label: 'Nevhodná' },
    { id: 'unsafe', label: 'Bezpečnosť' },
    { id: 'other', label: 'Iné' },
  ];
  reasons.forEach(({ id, label }) => {
    const optBtn = document.createElement('button');
    optBtn.type = 'button';
    optBtn.className = 'mediator-report-option';
    optBtn.textContent = label;
    optBtn.addEventListener('click', async () => {
      optBtn.disabled = true;
      try {
        if (!isDemoMode) {
          await supabase.reportAiMessage({
            caseId: currentCase?.id || '',
            messageId: String(message?.id || ''),
            reason: id,
          });
        }
        reportOptions.replaceChildren();
        const done = document.createElement('span');
        done.className = 'mediator-report-done';
        done.textContent = '✓ Nahlásené — ďakujeme za spätnú väzbu';
        reportOptions.append(done);
        reportBtn.hidden = true;
      } catch (err) {
        optBtn.disabled = false;
        showError(chatError, err);
      }
    });
    reportOptions.append(optBtn);
  });

  reportBtn.addEventListener('click', () => {
    reportOptions.hidden = !reportOptions.hidden;
  });

  wrap.append(btn, reportBtn, reportOptions);
  article.append(wrap);
}

function renderMessage(message, targetReactions = []) {
  if (message.structured_data?.kind === 'blind_entry') {
    const sealedNotice = document.createElement('div');
    sealedNotice.className = 'message-system is-blind-sealed';
    const author = message.structured_data.senderName || message.sender_name || 'Účastník';
    sealedNotice.textContent = `🤝 ${author} odoslal/a pohľad do kola naslepo (uzamknuté do odoslania oboch strán) · ${timeFormatter.format(new Date(message.created_at))}`;
    return sealedNotice;
  }

  if (message.message_type === 'system') {
    const notice = document.createElement('div');
    notice.className = 'message-system';
    notice.textContent = `${message.message} · ${timeFormatter.format(new Date(message.created_at))}`;
    return notice;
  }

  const data = message.structured_data;
  const voiceData =
    !message.is_mediator && message.message_type === 'chat' ? parseVoiceMessage(message) : null;
  const attachmentData =
    !message.is_mediator && message.message_type === 'chat' && !voiceData
      ? parseAttachmentMessage(message)
      : null;
  const structured =
    !voiceData && !attachmentData && data && typeof data === 'object' && !Array.isArray(data);
  const isAiMediator = message.is_mediator || message.message_type === 'mediator' || structured;
  const isAgreementOnly = !isAiMediator && (message.message_type === 'agreement' || Boolean(message.agreement_id));
  const isMediatorCard = isAiMediator || isAgreementOnly;
  const isOwn = message.sender_id === currentUser?.id && !isMediatorCard;

  const row = document.createElement('div');
  row.className = `message-row${isOwn ? ' is-own' : ''}${isAiMediator ? ' is-mediator' : ''}${isAgreementOnly ? ' is-agreement' : ''}`;

  const sticker = !isMediatorCard ? parseStickerMessage(message.message) : null;
  if (sticker) {
    const stickerArticle = document.createElement('article');
    stickerArticle.className = 'message-sticker-card';
    const stickerMeta = document.createElement('div');
    stickerMeta.className = 'message-sticker-meta';
    const sender = document.createElement('strong');
    sender.textContent = message.sender_name;
    const time = document.createElement('time');
    time.className = 'message-time';
    time.dateTime = message.created_at;
    time.textContent = timeFormatter.format(new Date(message.created_at));
    stickerMeta.append(sender, time);

    const img = document.createElement('img');
    img.className = 'message-sticker-img';
    img.src = sticker.url;
    img.alt = `Nálepka: ${sticker.label}`;
    img.title = sticker.label;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';

    stickerArticle.append(stickerMeta, img);
    appendMessageReactionsBar(stickerArticle, message, targetReactions, { isOwn, isMediatorCard });
    row.append(createMessageAvatar(message.sender_name, false), stickerArticle);
    return row;
  }

  const article = document.createElement('article');
  article.className = `message${isOwn ? ' message-own' : ''}${isAiMediator ? ' message-mediator mediator-card' : ''}${isAgreementOnly ? ' message-agreement-card' : ''}`;

  const meta = document.createElement('div');
  meta.className = 'message-meta';
  const sender = document.createElement('strong');
  sender.className = isAiMediator ? 'mediator-badge' : isAgreementOnly ? 'agreement-badge' : '';
  sender.textContent = isAiMediator ? 'AI Mediátor' : isAgreementOnly ? '🤝 Návrh dohody' : message.sender_name;
  const time = document.createElement('time');
  time.className = 'message-time';
  time.dateTime = message.created_at;
  time.textContent = timeFormatter.format(new Date(message.created_at));
  if (isAiMediator) {
    const aiBadge = document.createElement('span');
    aiBadge.className = 'ai-act-badge';
    aiBadge.textContent = 'AI · čl. 50';
    aiBadge.title = 'Transparentné označenie obsahu vytvoreného umelou inteligenciou (EU AI Act, čl. 50)';
    meta.append(sender, aiBadge, time);
  } else {
    meta.append(sender, time);
  }

  if (voiceData) {
    article.append(meta, createVoiceBubble(voiceData));
    appendMessageReactionsBar(article, message, targetReactions, { isOwn, isMediatorCard });
    row.append(createMessageAvatar(message.sender_name, isAiMediator), article);
    return row;
  }

  if (attachmentData) {
    article.append(meta, createAttachmentBubble(attachmentData, message.message));
    appendMessageReactionsBar(article, message, targetReactions, { isOwn, isMediatorCard });
    row.append(createMessageAvatar(message.sender_name, isAiMediator), article);
    return row;
  }

  const body = document.createElement('p');
  body.className = `message-body${isAiMediator ? ' mediator-block mediator-block-1' : ''}`;
  const rawBodyText = structured && typeof data.summary === 'string' ? data.summary : message.message;
  const parsedQuote = !isMediatorCard ? parseReplyQuote(rawBodyText) : null;
  const cleanBodyText = parsedQuote ? parsedQuote.body : rawBodyText;
  body.textContent = cleanBodyText;
  if (isAiMediator && structured) {
    const stepLabel = document.createElement('p');
    stepLabel.className = 'card-label mediator-step-tag mediator-block mediator-block-1';
    stepLabel.textContent = '1. Čo som zachytil';
    article.append(meta, stepLabel);
  } else {
    article.append(meta);
  }
  if (parsedQuote) {
    const quoteBox = document.createElement('div');
    quoteBox.className = 'message-reply-quote';
    const quoteAuthor = document.createElement('strong');
    quoteAuthor.textContent = parsedQuote.senderName;
    const quoteText = document.createElement('span');
    quoteText.textContent = parsedQuote.snippet;
    quoteBox.append(quoteAuthor, quoteText);
    article.append(quoteBox);
  }
  article.append(body);

  if (!isMediatorCard && shouldCollapseLongMessage(cleanBodyText)) {
    body.classList.add('is-clamped');
    const expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'expand-msg-btn';
    expandBtn.textContent = 'Rozbaliť celú správu';
    expandBtn.addEventListener('click', () => {
      const collapsed = body.classList.toggle('is-clamped');
      expandBtn.textContent = collapsed ? 'Rozbaliť celú správu' : 'Zbaliť správu';
    });
    article.append(expandBtn);
  }

  if (structured) {
    if (data.safety_alert === true) {
      article.append(createSafetyCard());
      row.append(createMessageAvatar(message.sender_name, isAiMediator), article);
      return row;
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
        heading.className = 'card-label mediator-block mediator-block-2';
        heading.textContent = '2. Spoločný bod & potreby';
        const grid = document.createElement('div');
        grid.className = 'needs-grid mediator-block mediator-block-2';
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
      box.className = 'reframe-box mediator-block mediator-block-3';
      const heading = document.createElement('p');
      heading.className = 'card-label';
      heading.textContent = '3. Otázka alebo pokojná formulácia';
      const text = document.createElement('p');
      text.className = 'reframe-text';
      text.textContent = data.suggested_reframe;
      const use = document.createElement('button');
      use.type = 'button';
      use.className = 'button button-quiet';
      use.textContent = 'Použiť formuláciu';
      use.addEventListener('click', () => {
        messageInput.value = data.suggested_reframe;
        updateToneCompass();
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
  appendMessageReactionsBar(article, message, targetReactions, { isOwn, isMediatorCard });
  if (!isMediatorCard && message.message_type === 'chat') {
    const replyBtn = document.createElement('button');
    replyBtn.type = 'button';
    replyBtn.className = 'msg-reply-btn';
    replyBtn.title = 'Citovať a odpovedať na túto správu';
    replyBtn.textContent = '↩ Citovať';
    replyBtn.addEventListener('click', () => {
      setReplyQuote(message.sender_name, cleanBodyText);
    });
    article.append(replyBtn);

    let touchStartX = 0;
    let touchStartY = 0;
    article.addEventListener(
      'touchstart',
      (ev) => {
        const pt = ev.touches?.[0];
        if (!pt) return;
        touchStartX = pt.clientX;
        touchStartY = pt.clientY;
      },
      { passive: true },
    );
    article.addEventListener(
      'touchend',
      (ev) => {
        const pt = ev.changedTouches?.[0];
        if (!pt || !touchStartX) return;
        const dx = pt.clientX - touchStartX;
        const dy = pt.clientY - touchStartY;
        touchStartX = 0;
        touchStartY = 0;
        if (dx >= 52 && Math.abs(dy) < 36) {
          setReplyQuote(message.sender_name, cleanBodyText);
        }
      },
      { passive: true },
    );
  }
  if (isAiMediator) appendNeutralityButton(article, message);
  row.append(createMessageAvatar(message.sender_name, isAiMediator), article);
  return row;
}

function renderMessages(newMessageId = null) {
  const nearBottom = messagesElement.scrollHeight - messagesElement.scrollTop - messagesElement.clientHeight < 120;
  const sorted = [...messages.values()].sort((a, b) => Number(a.id) - Number(b.id));
  const reactionsByTargetId = new Map();
  const visibleMessages = [];
  for (const message of sorted) {
    const reaction = parseReactionMessage(message);
    if (reaction) {
      const list = reactionsByTargetId.get(reaction.target_message_id) || [];
      list.push({
        reaction_id: reaction.reaction_id,
        sender_id: message.sender_id || '',
        sender_name: message.sender_name || 'Účastník',
      });
      reactionsByTargetId.set(reaction.target_message_id, list);
      continue;
    }
    visibleMessages.push(message);
  }

  const olderCutoff = Math.max(0, visibleMessages.length - 6);
  const renderedNodes = [];
  let lastPhaseShown = '';
  visibleMessages.forEach((message, index) => {
    const proposedPhase =
      message.structured_data && typeof message.structured_data === 'object'
        ? message.structured_data.suggested_phase
        : '';
    const effectivePhase =
      message.message_type === 'agreement' || message.agreement_id
        ? 'compromise'
        : proposedPhase;
    const dividerLabel = effectivePhase ? formatPhaseDividerLabel(effectivePhase) : '';
    if (dividerLabel && effectivePhase !== lastPhaseShown) {
      lastPhaseShown = effectivePhase;
      const divider = document.createElement('div');
      divider.className = 'phase-timeline-divider';
      divider.textContent = dividerLabel;
      renderedNodes.push(divider);
    }

    const targetReactions = reactionsByTargetId.get(String(message.id)) || [];
    const node = renderMessage(message, targetReactions);
    if (index < olderCutoff) node.classList.add('is-older');
    if (String(message.id) === newMessageId) node.classList.add('is-new');
    if (index > 0) {
      const prev = visibleMessages[index - 1];
      const sameAuthor =
        !message.is_mediator &&
        !prev.is_mediator &&
        message.message_type === 'chat' &&
        prev.message_type === 'chat' &&
        message.sender_name &&
        message.sender_name === prev.sender_name;
      const deltaMs = Date.parse(message.created_at) - Date.parse(prev.created_at);
      if (sameAuthor && Number.isFinite(deltaMs) && deltaMs >= 0 && deltaMs < 180_000) {
        node.classList.add('is-grouped');
      }
    }
    renderedNodes.push(node);
  });

  if (mediatorThinkingRow) renderedNodes.push(mediatorThinkingRow);
  messagesElement.replaceChildren(...renderedNodes);
  messagesElement.hidden = renderedNodes.length === 0;
  $('#chat-empty').hidden = renderedNodes.length > 0;
  updateChatMood();
  renderSceneStage();
  updateEmptyStarterStrip();

  const unreadPill = $('#new-messages-pill');
  if (nearBottom || !newMessageId) {
    unreadBelowCount = 0;
    if (unreadPill) unreadPill.hidden = true;
    messagesElement.scrollTop = messagesElement.scrollHeight;
  } else {
    unreadBelowCount += 1;
    if (unreadPill) {
      unreadPill.textContent = formatUnreadPillLabel(unreadBelowCount);
      unreadPill.hidden = false;
    }
  }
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
  currentSlotName = memberResponse.data.slot_name || memberResponse.data.participant_name;
  if (pendingInviteE2eeKey) {
    saveRoomE2eeKey(caseId, pendingInviteE2eeKey);
    pendingInviteE2eeKey = '';
  }
  const e2eeBadge = $('#e2ee-status-badge');
  if (e2eeBadge) e2eeBadge.hidden = !loadRoomE2eeKey(caseId);
  currentInviteToken = '';
  inviteTokenFetchInFlight = null;
  if (!isDemoMode) {
    warmUpMediatorApi();
    void refreshOneTimeInviteToken(caseId, caseResponse.data.case_code, caseResponse.data.title);
  }
  if (!casePassword) {
    const remembered = getRememberedCasePassword(caseId);
    if (remembered) casePassword = remembered;
  }
  messages.clear();
  agreements.clear();
  onlineParticipants.clear();
  onlineParticipants.add(currentParticipant);
  joinedParticipants = currentParticipant ? [currentParticipant] : [];
  renderCase(caseResponse.data);
  void initPushForCase(caseId);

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
  latestRoomNotice = '';
  starterStripManualOpen = false;
  blindRoundActive = false;
  localPauseEndsAt = 0;
  demoPartnerTyping = false;
  typingPeers = [];
  setTopicInfoOpen(false);
  setSceneStageExpanded(false);
  setMediatorModePopoverOpen(false);
  setMemoryTab('overview');
  syncTypingIndicator();
  syncActiveModeBanner();
  if (!isDemoMode && typeof supabase.getBlindSyncState === 'function') {
    void supabase
      .getBlindSyncState({ caseId })
      .then((state) => {
        if (version !== caseVersion) return;
        blindRoundActive = state?.status === 'open';
        syncActiveModeBanner();
      })
      .catch(() => {});
  }
  const infoDot = $('#room-info-dot');
  if (infoDot) infoDot.hidden = true;
  syncInlineShareBar();
  updateChatMood();
  clearMessage(loginError);
  clearMessage(chatError);
  clearMessage(chatNotice);
  const restoredDraft = loadLocalDraft(window.localStorage, caseId);
  if (restoredDraft) {
    messageInput.value = restoredDraft;
    autoSizeMessageInput();
    updateToneCompass();
    updateCharCounter();
    updateEmptyStarterStrip();
  } else {
    updateCharCounter();
    updateEmptyStarterStrip();
  }
  syncOfflineBanner();
  renderMessages();

  const receiveMessage = ({ eventType, new: message }) => {
    if (version !== caseVersion) return;
    const id = String(message.id);
    const isNew = eventType === 'INSERT' && !messages.has(id);
    if (isNew) {
      manualChatMood = null;
      if (!message.is_mediator && detectClientCrisisSignal(message.message).triggered) {
        showInlineCrisisBanner();
      }
    }
    if (isNew && shouldNotify(message, currentUser?.id)) {
      const soundOn = loadProfile(currentUser?.id).soundEnabled !== false;
      const isTyping = document.activeElement === messageInput && Date.now() - lastTypingAt < 4000;
      if (
        soundOn &&
        soundDebouncer.canPlay({
          isTyping,
          bypassDebounce: Boolean(message.is_mediator),
        })
      ) {
        playWarmTone(message.is_mediator ? 'mediator' : 'message');
        soundDebouncer.markPlayed();
      }
      showSystemNotification(message);
    }
    if (isNew && message.is_mediator && Date.now() - Date.parse(message.created_at) < 20000) {
      triggerHaptic('mediator');
    }
    if (isNew) updateRecentCasePreview(caseId, message);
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
        const prevStatus = agreement?.id ? agreements.get(agreement.id)?.status : '';
        if (eventType === 'DELETE') agreements.delete(old.id);
        else agreements.set(agreement.id, agreement);
        if (agreement?.status === 'accepted' && prevStatus !== 'accepted') {
          triggerHaptic('success');
          if (loadProfile(currentUser?.id).soundEnabled !== false) {
            playWarmTone('agreement');
          }
          void openClosureRitual(agreement);
        }
        renderMessages();
        renderMemoryPanel();
        renderCoachAgreements();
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
  const skeleton = $('#chat-loading-skeleton');
  if (skeleton && messages.size === 0) skeleton.hidden = false;
  const messageSnapshot = new Map(messages);
  const agreementSnapshot = new Map(agreements);
  let messageResponse;
  let agreementResponse;
  try {
    [messageResponse, agreementResponse] = await Promise.all([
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
  } finally {
    if (skeleton) skeleton.hidden = true;
  }
  if (version !== caseVersion) return;
  if (messageResponse.error || agreementResponse.error) {
    showError(chatError, messageResponse.error || agreementResponse.error);
    return;
  }
  messageResponse.data.forEach((message) => {
    const id = String(message.id);
    if (messages.get(id) === messageSnapshot.get(id)) messages.set(id, message);
  });
  if (messageResponse.data.length > 0) {
    const latest = [...messageResponse.data].sort((a, b) => Number(b.id) - Number(a.id))[0];
    if (latest) updateRecentCasePreview(caseId, latest);
  }
  agreementResponse.data.forEach((agreement) => {
    if (agreements.get(agreement.id) === agreementSnapshot.get(agreement.id)) {
      agreements.set(agreement.id, agreement);
    }
  });
  trimMessages();
  renderMessages();
  renderMemoryPanel();
  renderCoachAgreements();
}

function trimMessages() {
  const ids = [...messages.keys()].sort((a, b) => Number(a) - Number(b));
  while (ids.length > 150) messages.delete(ids.shift());
}

function closeCoach() {
  coachDrawer.hidden = true;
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
  localPauseEndsAt = 0;
  syncActiveModeBanner();
  timeoutOverlay.hidden = true;
  chatView.inert = false;
  $('#timeout-button').focus();
}

function startTimeoutCountdown(minutes) {
  selectedPauseMinutes = minutes;
  document.querySelectorAll('.duration-button').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.minutes) === minutes);
  });
  const notifyBtn = $('#timeout-notify');
  if (notifyBtn && !pauseAnnounced) {
    notifyBtn.textContent = `Oznámiť: Potrebujem ${formatPauseMinutesSk(minutes)} na vydýchnutie`;
  }
  clearInterval(timeoutTimer);
  const endsAt = Date.now() + minutes * 60_000;
  localPauseEndsAt = endsAt;
  syncActiveModeBanner();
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
  cancelVoiceRecording();
  stopActiveVoicePlayer();
  const wasDemo = isDemoMode;
  isDemoMode = false;
  const demoBanner = $('#demo-mode-banner');
  if (demoBanner) demoBanner.hidden = true;
  if (wasDemo) currentUser = null;
  currentCase = undefined;
  currentParticipant = undefined;
  currentSlotName = '';
  casePassword = undefined;
  currentInviteToken = '';
  inviteTokenFetchInFlight = null;
  joinedParticipants = [];
  shareBarDismissed = false;
  shareBarPinnedOpen = false;
  manualChatMood = null;
  latestRoomNotice = '';
  starterStripManualOpen = false;
  blindRoundActive = false;
  localPauseEndsAt = 0;
  demoPartnerTyping = false;
  typingPeers = [];
  clearTimeout(activeBannerTimer);
  activeBannerTimer = undefined;
  setTopicInfoOpen(false);
  setSceneStageExpanded(false);
  setMediatorModePopoverOpen(false);
  syncTypingIndicator();
  syncActiveModeBanner();
  const infoDot = $('#room-info-dot');
  if (infoDot) infoDot.hidden = true;
  chatView.dataset.mood = 'default';
  clearTimeout(copyLabelResetTimer);
  clearTimeout(inlineCopyResetTimer);
  copyLabelResetTimer = undefined;
  inlineCopyResetTimer = undefined;
  const inviteLabel = $('#copy-invite-button .invite-label');
  if (inviteLabel) inviteLabel.textContent = 'Pozvať odkazom';
  const inlineBar = $('#inline-share-bar');
  if (inlineBar) inlineBar.hidden = true;
  for (const dialog of [inviteDialog, agreementDialog, exportDialog, deleteDialog, analyzeDialog, blindSyncDialog, imagePreviewDialog]) {
    if (dialog?.open) dialog.close();
  }
  previewImageData = null;
  safeStorageRemove(sessionStorage, sessionCaseKey);
  closeCoach();
  closeMemoryPanel();
  closeStickerDrawer();
  closeAttachMenu();
  clearPendingAttachment();
  if (!timeoutOverlay.hidden) closeTimeout();
  const stopping = stopListening();
  messages.clear();
  agreements.clear();
  messagesElement.replaceChildren();
  messageInput.value = '';
  lastRawDraft = '';
  lastDismissedNudgeMsgId = '';
  clearSendCooldown();
  clearReplyQuote();
  removeMediatorThinkingCard();
  const closureOverlay = $('#closure-ritual-overlay');
  if (closureOverlay) closureOverlay.hidden = true;
  activeClosureAgreement = null;
  const skeleton = $('#chat-loading-skeleton');
  if (skeleton) skeleton.hidden = true;
  const crisisBanner = $('#crisis-inline-banner');
  if (crisisBanner) crisisBanner.hidden = true;
  const nudgeBar = $('#mediator-nudge-bar');
  if (nudgeBar) nudgeBar.hidden = true;
  updateToneCompass();
  updateCharCounter();
  updateEmptyStarterStrip();
  modeSelect.value = 'auto';
  syncModeBarUI();
  chatView.hidden = true;
  loginView.hidden = false;
  switchTab('chats');
  renderRecentCases();
  await stopping;
}

function pushDemoMessage(partial) {
  const id = ++demoNextMessageId;
  const message = {
    id,
    case_id: currentCase.id,
    sender_id: null,
    sender_name: 'Systém',
    message: '',
    is_mediator: false,
    message_type: 'system',
    structured_data: null,
    agreement_id: null,
    created_at: new Date().toISOString(),
    ...partial,
  };
  messages.set(String(id), message);
  return message;
}

function proposeDemoAgreement(text) {
  const name = currentParticipant || 'Lucia';
  const agreementId = `demo-ag-${demoNextMessageId + 1}`;
  const agreement = {
    id: agreementId,
    case_id: currentCase.id,
    proposal_text: text,
    accepted_by: [name],
    status: 'pending',
    created_at: new Date().toISOString(),
  };
  agreements.set(agreementId, agreement);
  pushDemoMessage({
    sender_name: name,
    message: `${name} navrhuje dohodu na spoločné posúdenie.`,
    message_type: 'agreement',
    agreement_id: agreementId,
  });
  if (currentCase.phase !== 'resolved') {
    currentCase = { ...currentCase, phase: 'compromise' };
  }
  renderCase(currentCase);
  renderMessages(String(demoNextMessageId));
  return agreement;
}

function voteDemoAgreement(agreement, accept) {
  if (!agreement || agreement.status !== 'pending') {
    return { error: new Error('Dohoda už nie je otvorená na hlasovanie.') };
  }
  const name = currentParticipant || 'Lucia';
  const acceptedBy = Array.isArray(agreement.accepted_by) ? [...agreement.accepted_by] : [];
  let status = 'pending';
  if (accept) {
    if (!acceptedBy.includes(name)) acceptedBy.push(name);
    const required = (currentCase?.participants || []).filter(Boolean);
    if (required.length > 0 && required.every((participant) => acceptedBy.includes(participant))) {
      status = 'accepted';
    }
  } else {
    status = 'rejected';
  }
  const next = { ...agreement, accepted_by: acceptedBy, status };
  agreements.set(agreement.id, next);
  if (status === 'accepted') {
    currentCase = { ...currentCase, phase: 'resolved', pace_status: 'calm' };
    renderCase(currentCase);
    void openClosureRitual(next);
  }
  renderMessages();
  renderMemoryPanel();
  renderCoachAgreements();
  return { data: next };
}

function demoExportCaseData() {
  return {
    title: currentCase.title,
    case_code: currentCase.case_code,
    participants: currentCase.participants,
    case_memory: currentCase.case_memory,
  };
}

function demoExportMessages() {
  return [...messages.values()]
    .filter((item) => item.case_id === currentCase.id)
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((item) => ({
      id: item.id,
      sender_name: item.sender_name,
      message: item.message,
      created_at: item.created_at,
      structured_data: item.structured_data,
    }));
}

function startDemoMode() {
  clearMessage(loginError);
  clearMessage(chatError);
  clearMessage(chatNotice);
  const demo = createDemoScenario();
  isDemoMode = true;
  demoNextMessageId = 100;
  currentUser = demo.user;
  currentParticipant = demo.participantName;
  casePassword = '';
  joinedParticipants = [...demo.caseData.participants];
  onlineParticipants.clear();
  demo.caseData.participants.forEach((name) => onlineParticipants.add(name));
  messages.clear();
  agreements.clear();
  demo.messages.forEach((msg) => messages.set(String(msg.id), msg));
  const demoBanner = $('#demo-mode-banner');
  if (demoBanner) demoBanner.hidden = false;
  loginView.hidden = true;
  chatView.hidden = false;
  starterStripManualOpen = false;
  blindRoundActive = false;
  localPauseEndsAt = 0;
  demoPartnerTyping = false;
  typingPeers = [];
  setTopicInfoOpen(false);
  setSceneStageExpanded(false);
  setMediatorModePopoverOpen(false);
  setMemoryTab('overview');
  renderCase(demo.caseData);
  renderMessages();
  syncTypingIndicator();
  syncActiveModeBanner();
  showNotice('Vyskúšaj napísať ostrú správu, kliknúť na ✨ Zjemniť tón alebo Vyvolať mediátora.');
  messageInput.focus();
}

function exitDemoMode({ startSignIn = false } = {}) {
  if (!isDemoMode) return;
  void closeCase().then(() => {
    if (startSignIn) $('#google-signin-button')?.click();
  });
}

function renderDemoGuideStep() {
  const step = DEMO_GUIDE_STEPS[demoGuideIndex];
  if (!step) return;
  $('#demo-guide-title').textContent = step.title;
  $('#demo-guide-copy').textContent = step.copy;
  $('#demo-guide-progress').textContent = `Krok ${demoGuideIndex + 1} z ${DEMO_GUIDE_STEPS.length}`;
  $('#demo-guide-previous').disabled = demoGuideIndex === 0;
  const isLastStep = demoGuideIndex === DEMO_GUIDE_STEPS.length - 1;
  $('#demo-guide-next').hidden = isLastStep;
  $('#demo-guide-done').hidden = !isLastStep;
}

function openDemoGuide() {
  demoGuideIndex = 0;
  renderDemoGuideStep();
  if (!demoGuideDialog.open) demoGuideDialog.showModal();
}

$('#demo-guide-button')?.addEventListener('click', openDemoGuide);
$('#demo-guide-close')?.addEventListener('click', () => demoGuideDialog.close());
$('#demo-guide-previous')?.addEventListener('click', () => {
  demoGuideIndex = Math.max(0, demoGuideIndex - 1);
  renderDemoGuideStep();
});
$('#demo-guide-next')?.addEventListener('click', () => {
  demoGuideIndex = Math.min(DEMO_GUIDE_STEPS.length - 1, demoGuideIndex + 1);
  renderDemoGuideStep();
});
$('#demo-guide-done')?.addEventListener('click', () => demoGuideDialog.close());

$('#lobby-demo-button')?.addEventListener('click', () => {
  startDemoMode();
});

$('#try-demo-button')?.addEventListener('click', () => {
  startDemoMode();
});

$('#demo-exit-btn')?.addEventListener('click', () => {
  exitDemoMode({ startSignIn: false });
});

$('#demo-exit-signin-btn')?.addEventListener('click', () => {
  exitDemoMode({ startSignIn: true });
});

async function startGuestInviteJoin() {
  if (lobbyBusy) return;
  const guestInput = $('#invite-guest-name');
  const nickname = String(guestInput?.value || '').trim().slice(0, 40);
  clearMessage(loginError);
  if (!nickname) {
    showError(loginError, new Error('Zadajte svoje meno alebo prezývku pre vstup do rozhovoru.'));
    guestInput?.focus();
    return;
  }
  if (!pendingInviteFromLink) {
    showError(loginError, new Error('Odkaz na pozvánku nie je k dispozícii.'));
    return;
  }
  const invite = pendingInviteFromLink;
  pendingInviteDisplayName = nickname;
  pendingInviteFromLink = null;
  setLobbyBusy(true);
  try {
    const { data, error } = await supabase.auth.signInAnonymously({
      options: { data: { display_name: nickname } },
    });
    if (error) {
      pendingInviteFromLink = invite;
      throw error;
    }
    if (!data?.user) {
      pendingInviteFromLink = invite;
      throw new Error('Nepodarilo sa vytvoriť hosťovskú reláciu.');
    }
    saveProfile({ displayName: nickname }, data.user.id);
    resetAuthPrompt();
    updateAuthBar(data.user);
    setLobbyBusy(false);
    await verifyAndPreviewJoin(invite.code, invite.password, {
      fromLink: true,
      token: invite.token || '',
      e2eeKey: invite.e2eeKey || '',
    });
  } catch (error) {
    showError(loginError, error);
  } finally {
    setLobbyBusy(false);
  }
}

$('#invite-guest-join-button')?.addEventListener('click', () => {
  void startGuestInviteJoin();
});

$('#invite-guest-name')?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void startGuestInviteJoin();
  }
});

/* Lobby Event Wiring */
$('#google-signin-button').addEventListener('click', async () => {
  if (lobbyBusy) return;
  pendingInviteDisplayName = $('#invite-guest-name')?.value.trim().slice(0, 40) || '';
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
        await verifyAndPreviewJoin(invite.code, invite.password, {
          fromLink: true,
          token: invite.token || '',
          e2eeKey: invite.e2eeKey || '',
        });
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
  lastReconciledUid = '';
  safeStorageRemove(sessionStorage, sessionCaseKey);
  if (currentCase) await closeCase();
  await supabase.auth.signOut();
  updateAuthBar(null);
});

function applyAvatarElement(containerEl, imgEl, labelEl, display) {
  if (!containerEl || !imgEl || !labelEl) return;
  for (let i = 0; i < 6; i += 1) {
    containerEl.classList.remove(`wa-av-${i}`);
  }
  containerEl.classList.add(`wa-av-${display.avatarColor}`);
  imgEl.dataset.fallbackLabel = display.label;
  imgEl.onerror = () => {
    imgEl.hidden = true;
    labelEl.textContent = imgEl.dataset.fallbackLabel || '?';
    labelEl.hidden = false;
  };
  if (display.usePhoto && display.photoUrl) {
    imgEl.src = display.photoUrl;
    imgEl.hidden = false;
    labelEl.hidden = true;
  } else {
    imgEl.hidden = true;
    imgEl.removeAttribute('src');
    labelEl.textContent = display.label;
    labelEl.hidden = false;
  }
}

function resizeImageToDataUrl(file, size = 160) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Obrázok sa nepodarilo načítať.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Neplatný formát obrázka.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Plátno nie je dostupné.'));
          return;
        }
        const side = Math.min(img.width, img.height);
        const sx = Math.max(0, (img.width - side) / 2);
        const sy = Math.max(0, (img.height - side) / 2);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function formatChatsBadge(count) {
  if (count === 1) return '1 chat';
  if (count >= 2 && count <= 4) return `${count} chaty`;
  return `${count} chatov`;
}

async function refreshProfileNotifUI() {
  const statusEl = $('#profile-notif-status');
  const btn = $('#profile-notif-button');
  if (!statusEl || !btn) return;
  const status = await getPushPermissionStatus();
  if (status === 'granted') {
    statusEl.textContent = 'Povolené';
    btn.hidden = true;
  } else if (status === 'denied') {
    statusEl.textContent = 'Blokované v nastaveniach';
    btn.hidden = true;
  } else if (status === 'prompt') {
    statusEl.textContent = 'Vypnuté';
    btn.hidden = false;
    btn.disabled = false;
    btn.textContent = 'Povoliť';
  } else {
    statusEl.textContent = 'Nepodporované v tomto prehliadači';
    btn.hidden = true;
  }
}

function renderProfileUI({ syncInputs = false } = {}) {
  const profile = loadProfile(currentUser?.id);
  const display = resolveProfileDisplay(currentUser, profile);

  const userLabel = $('#auth-user-label');
  if (userLabel && currentUser) {
    userLabel.textContent = display.email || display.displayName || 'Prihlásený Google účet';
  }

  const profileBtn = $('#profile-button');
  if (profileBtn) {
    applyAvatarElement(profileBtn, $('#profile-btn-img'), $('#profile-btn-label'), display);
    profileBtn.title = `Môj profil (${display.displayName})`;
    profileBtn.setAttribute('aria-label', `Otvoriť profil: ${display.displayName}`);
  }

  applyAvatarElement($('#profile-hero-avatar'), $('#profile-hero-img'), $('#profile-hero-label'), display);

  const heroName = $('#profile-hero-name');
  if (heroName) heroName.textContent = display.displayName;

  const heroEmail = $('#profile-hero-email');
  if (heroEmail) heroEmail.textContent = display.email || 'Lokálny profil';

  const heroStatus = $('#profile-hero-status');
  if (heroStatus) {
    heroStatus.textContent = display.statusText;
    heroStatus.hidden = !display.statusText;
  }

  const chatsCountEl = $('#profile-chats-count');
  if (chatsCountEl) chatsCountEl.textContent = formatChatsBadge(loadRecentCases().length);

  const removePhotoBtn = $('#profile-photo-remove');
  if (removePhotoBtn) removePhotoBtn.hidden = !display.hasCustomPhoto;

  if (syncInputs) {
    const nameInput = $('#profile-display-name');
    if (nameInput && document.activeElement !== nameInput) {
      nameInput.value = profile.displayName || '';
      nameInput.placeholder = display.displayName || 'Ako sa máš zobrazovať';
    }
    const statusInput = $('#profile-status');
    if (statusInput && document.activeElement !== statusInput) {
      statusInput.value = profile.statusText || '';
    }
  }

  document.querySelectorAll('#profile-color-picker [data-color]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.color) === display.avatarColor));
  });
  document.querySelectorAll('#profile-avatar-picker [data-mode]').forEach((btn) => {
    const mode = btn.dataset.mode;
    if (mode === 'custom') btn.hidden = !display.hasCustomPhoto;
    if (mode === 'auto') btn.textContent = display.hasGooglePhoto ? 'Google fotka' : 'Predvolený';
    btn.setAttribute('aria-pressed', String(mode === display.avatarMode));
  });

  const soundToggle = $('#profile-sound-toggle');
  if (soundToggle) soundToggle.checked = display.soundEnabled;
  const proToggle = $('#profile-pro-toggle');
  if (proToggle) proToggle.checked = proModeEnabled;
  const stickersToggle = $('#profile-stickers-toggle');
  if (stickersToggle) stickersToggle.checked = perimeterStickersEnabled;

  if (currentCase) renderSceneStage();
  void refreshProfileNotifUI();
}

$('#profile-button')?.addEventListener('click', () => {
  switchTab('profile');
});

$('#back-from-profile-button')?.addEventListener('click', () => {
  switchTab('chats');
  renderRecentCases();
});

$('#profile-photo-button')?.addEventListener('click', () => {
  $('#profile-photo-input')?.click();
});

$('#profile-photo-input')?.addEventListener('change', async (event) => {
  const input = event.target;
  const file = input?.files?.[0];
  if (!file) return;
  clearMessage(loginError);
  try {
    const customPhoto = await resizeImageToDataUrl(file, 160);
    saveProfile({ customPhoto, avatarMode: 'custom' }, currentUser?.id);
    renderProfileUI();
    const statusEl = $('#profile-saved-status');
    if (statusEl) statusEl.textContent = 'Vlastné logo uložené ✓';
  } catch (error) {
    showError(loginError, error);
  } finally {
    input.value = '';
  }
});

$('#profile-photo-remove')?.addEventListener('click', () => {
  saveProfile({ customPhoto: '', avatarMode: 'auto' }, currentUser?.id);
  renderProfileUI();
  const statusEl = $('#profile-saved-status');
  if (statusEl) statusEl.textContent = 'Vlastné logo odstránené';
});

$('#profile-color-picker')?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-color]');
  if (!btn) return;
  saveProfile({ avatarColor: Number(btn.dataset.color) }, currentUser?.id);
  renderProfileUI();
});

$('#profile-avatar-picker')?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-mode]');
  if (!btn) return;
  saveProfile({ avatarMode: btn.dataset.mode }, currentUser?.id);
  renderProfileUI();
});

$('#profile-form')?.addEventListener('submit', (event) => {
  event.preventDefault();
  const displayName = $('#profile-display-name')?.value || '';
  const statusText = $('#profile-status')?.value || '';
  saveProfile({ displayName, statusText }, currentUser?.id);
  renderProfileUI({ syncInputs: true });
  const statusEl = $('#profile-saved-status');
  if (statusEl) statusEl.textContent = 'Profil uložený ✓';
});

$('#profile-sound-toggle')?.addEventListener('change', (event) => {
  saveProfile({ soundEnabled: event.target.checked }, currentUser?.id);
  syncHeaderSoundButton();
});

$('#header-sound-toggle')?.addEventListener('click', () => {
  const current = loadProfile(currentUser?.id).soundEnabled !== false;
  saveProfile({ soundEnabled: !current }, currentUser?.id);
  const toggle = $('#profile-sound-toggle');
  if (toggle) toggle.checked = !current;
  syncHeaderSoundButton();
});

$('#profile-test-ping')?.addEventListener('click', () => {
  playWarmTone('message');
});

$('#profile-notif-button')?.addEventListener('click', async () => {
  const btn = $('#profile-notif-button');
  if (btn) btn.disabled = true;
  await requestPushPermission();
  await refreshProfileNotifUI();
});

$('#profile-pro-toggle')?.addEventListener('change', (event) => {
  applyProMode(event.target.checked);
});

$('#profile-stickers-toggle')?.addEventListener('change', (event) => {
  applyPerimeterStickers(event.target.checked);
});

$('#profile-clear-history')?.addEventListener('click', () => {
  if (!window.confirm('Naozaj vymazať lokálny zoznam chatov z tohto zariadenia?')) return;
  clearRecentCasesForUser(currentUser?.id);
  clearLegacyRecentCases();
  renderRecentCases();
  renderProfileUI();
  const statusEl = $('#profile-saved-status');
  if (statusEl) statusEl.textContent = 'História vymazaná';
});

$('#open-create-fab')?.addEventListener('click', () => {
  switchTab('create');
  $('#create-title')?.focus();
});

$('#empty-create-button')?.addEventListener('click', () => {
  switchTab('create');
  $('#create-title')?.focus();
});

$('#empty-join-button')?.addEventListener('click', () => {
  resetJoinPreview();
  switchTab('join');
  $('#join-case-code')?.focus();
});

$('#back-from-create-button')?.addEventListener('click', () => {
  switchTab('chats');
  renderRecentCases();
});

$('#open-join-button').addEventListener('click', () => {
  resetJoinPreview();
  switchTab('join');
  $('#join-case-code').focus();
});

$('#back-to-create-button').addEventListener('click', () => {
  resetJoinPreview();
  switchTab('chats');
  renderRecentCases();
});

$('#chat-search-input')?.addEventListener('input', () => {
  renderRecentCases();
});

function bindPasswordToggle(buttonSelector, inputSelector) {
  $(buttonSelector).addEventListener('click', () => {
    const input = $(inputSelector);
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    $(buttonSelector).textContent = showing ? 'Zobraziť' : 'Skryť';
  });
}
bindPasswordToggle('#toggle-join-password', '#join-password');

$('#clear-recent-button')?.addEventListener('click', () => {
  clearRecentCasesForUser(currentUser?.id);
  clearLegacyRecentCases();
  renderRecentCases();
});

$('#join-case-code').addEventListener('input', (event) => {
  const inputEl = event.target;
  const formatted = formatRoomCodeInput(inputEl.value);
  if (formatted !== inputEl.value) inputEl.value = formatted;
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
  if (joinNameForm) joinNameForm.hidden = true;
  if (joinCustomNameInput) joinCustomNameInput.value = '';
  if (joinExistingRolesWrap) joinExistingRolesWrap.hidden = false;
  joinPinForm.hidden = true;
  joinPinInput.value = '';
}

let activeTheme = applyThemeToDocument(loadTheme());

function syncThemeUI(theme = activeTheme) {
  document.querySelectorAll('[data-theme-mode]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.themeMode === theme.mode));
  });
  document.querySelectorAll('[data-theme-accent]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.themeAccent === theme.accent));
  });
}

function setThemePopoverOpen(open) {
  const popover = $('#theme-popover');
  if (!popover) return;
  const isOpen = Boolean(open);
  popover.hidden = !isOpen;
  $('#home-theme-toggle')?.setAttribute('aria-expanded', String(isOpen));
  $('#chat-theme-toggle')?.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) {
    headerMoreToggle.setAttribute('aria-expanded', 'false');
    syncThemeUI();
  }
}

syncThemeUI();

['#home-theme-toggle', '#chat-theme-toggle'].forEach((selector) => {
  $(selector)?.addEventListener('click', (event) => {
    event.stopPropagation();
    const popover = $('#theme-popover');
    setThemePopoverOpen(Boolean(popover?.hidden));
  });
});

$('#theme-popover-close')?.addEventListener('click', () => {
  setThemePopoverOpen(false);
});

document.querySelectorAll('[data-theme-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTheme = applyThemeToDocument(saveTheme({ mode: btn.dataset.themeMode }));
    syncThemeUI(activeTheme);
  });
});

document.querySelectorAll('[data-theme-accent]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTheme = applyThemeToDocument(saveTheme({ accent: btn.dataset.themeAccent }));
    syncThemeUI(activeTheme);
  });
});

headerMoreToggle.addEventListener('click', () => {
  const expanded = headerMoreToggle.getAttribute('aria-expanded') === 'true';
  if (!expanded) setThemePopoverOpen(false);
  headerMoreToggle.setAttribute('aria-expanded', String(!expanded));
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('.header-more')) headerMoreToggle.setAttribute('aria-expanded', 'false');
  if (
    !$('#theme-popover')?.hidden &&
    !event.target.closest('#theme-popover') &&
    !event.target.closest('.theme-toggle-btn')
  ) {
    setThemePopoverOpen(false);
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#theme-popover')?.hidden) {
    setThemePopoverOpen(false);
    return;
  }
  if (event.key === 'Escape' && headerMoreToggle.getAttribute('aria-expanded') === 'true') {
    headerMoreToggle.setAttribute('aria-expanded', 'false');
    headerMoreToggle.focus();
  }
});

renderRecentCases();

document.querySelectorAll('#scenario-template-picker [data-scenario]').forEach((chip) => {
  chip.addEventListener('click', () => {
    const id = chip.dataset.scenario || 'custom';
    selectedScenarioId = id;
    document.querySelectorAll('#scenario-template-picker [data-scenario]').forEach((btn) => {
      const active = btn.dataset.scenario === id;
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-checked', String(active));
    });
    const template = SCENARIO_TEMPLATES.find((item) => item.id === id);
    const titleInput = $('#create-title');
    if (titleInput && template) {
      const currentVal = titleInput.value.trim();
      const wasTemplateTitle = SCENARIO_TEMPLATES.some(
        (item) => item.defaultTitle && item.defaultTitle === currentVal,
      );
      if (!currentVal || wasTemplateTitle) {
        titleInput.value = template.defaultTitle || '';
      }
    }
  });
});

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (lobbyBusy) return;
  clearMessage(loginError);
  setLobbyBusy(true);
  try {
    let user = await ensureUser();
    const creatorName = defaultCreatorName(user);
    const names = buildInitialParticipantSlots(creatorName);
    const rawTitle = $('#create-title').value.trim();
    const title = rawTitle.length >= 2 ? rawTitle : 'Súkromný rozhovor';
    const password = generateRoomPassword();

    const useE2ee = $('#create-e2ee-toggle')?.checked !== false;
    const roomE2eeKey = useE2ee ? generateE2eeKey() : '';
    const rpcPayload = {
      p_title: title,
      p_password: password,
      p_participants: names,
      p_creator_name: names[0],
    };
    let { data, error } = await supabase.rpc('create_conflict_case', rpcPayload);
    if (error && isNetworkFetchError(error) && switchToLocalFallback()) {
      user = await ensureUser(names[0]);
      ({ data, error } = await supabase.rpc('create_conflict_case', rpcPayload));
    }
    if (error) throw error;
    if (roomE2eeKey && data?.id) {
      saveRoomE2eeKey(data.id, roomE2eeKey);
    }
    try {
      const chosenTemplate = SCENARIO_TEMPLATES.find((item) => item.id === selectedScenarioId);
      if (chosenTemplate?.starterPrompt) {
        safeStorageSet(sessionStorage, `pipinky_starter_prompt:${data.id}`, chosenTemplate.starterPrompt);
      }
      casePassword = password;
      await openCase(data.id, user);
      if (currentCase?.id === data.id) {
        casePassword = password;
        saveRecentCase(currentCase, currentParticipant, password);
        shareBarDismissed = false;
        shareBarPinnedOpen = false;
        syncInlineShareBar();
        showNotice('Miestnosť je pripravená — klikni na + Pozvať pre zdieľací odkaz.');
      }
    } catch {
      throw new Error(
        `Prípad bol vytvorený s kódom ${data.case_code}, ale nepodarilo sa ho otvoriť. Použite kód a heslo na opätovný vstup.`,
      );
    }
    createForm.reset();
    selectedScenarioId = 'custom';
    document.querySelectorAll('#scenario-template-picker [data-scenario]').forEach((btn) => {
      const active = btn.dataset.scenario === 'custom';
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-checked', String(active));
    });
  } catch (error) {
    showError(loginError, error);
  } finally {
    setLobbyBusy(false);
  }
});

joinForm.addEventListener('input', resetJoinPreview);

async function completeTokenJoin(token, explicitCustomName = '') {
  if (lobbyBusy || !token) return;
  clearMessage(loginError);
  setLobbyBusy(true);
  try {
    const user = await ensureUser();
    const typedName = String(
      explicitCustomName ||
        joinCustomNameInput?.value.trim() ||
        pendingInviteDisplayName ||
        defaultCreatorName(user),
    )
      .trim()
      .slice(0, 40);
    if (typeof supabase.claimInviteToken !== 'function') {
      throw new Error('Jednorazový pozývací odkaz vyžaduje pripojenie k serveru.');
    }
    const claimed = await supabase.claimInviteToken({
      token,
      displayName: typedName,
    });
    if (pendingInviteE2eeKey && claimed?.caseId) {
      saveRoomE2eeKey(claimed.caseId, pendingInviteE2eeKey);
    }
    pendingInviteDisplayName = '';
    const guestInput = $('#invite-guest-name');
    if (guestInput) guestInput.value = '';
    await openCase(claimed.caseId, user);
    if (currentCase?.id === claimed.caseId) {
      saveRecentCase(currentCase, currentParticipant, '');
    }
    resetJoinPreview();
    joinForm.reset();
    $('#join-manual-details').open = false;
  } catch (error) {
    showError(loginError, error);
  } finally {
    setLobbyBusy(false);
  }
}

async function completeJoinAsRole(name, pin = '', explicitCustomName = '') {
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
    if (joiningCase.token && !joiningCase.password) {
      setLobbyBusy(false);
      await completeTokenJoin(joiningCase.token, explicitCustomName);
      return;
    }
    const cleanExplicit = String(explicitCustomName || '').trim().slice(0, 40);
    const preferredDisplayName =
      cleanExplicit ||
      pendingInviteDisplayName ||
      (/^Účastník \d+$/i.test(name) ? defaultCreatorName(joiningCase.user) : '');
    const rpcPayload = {
      p_case_code: joiningCase.code,
      p_password: joiningCase.password,
      p_participant_name: name,
      ...(preferredDisplayName ? { p_display_name: preferredDisplayName } : {}),
      ...(pin ? { p_participant_pin: pin } : {}),
    };
    const { error: joinError } = await supabase.rpc('join_conflict_case', rpcPayload);
    if (joinError) throw joinError;
    if ((joiningCase.e2eeKey || pendingInviteE2eeKey) && joiningCase.data?.id) {
      saveRoomE2eeKey(joiningCase.data.id, joiningCase.e2eeKey || pendingInviteE2eeKey);
    }
    pendingInviteDisplayName = '';
    const guestInput = $('#invite-guest-name');
    if (guestInput) guestInput.value = '';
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

async function verifyAndPreviewJoin(
  rawCodeInput,
  rawPasswordInput,
  { fromLink = false, token = '', e2eeKey = '' } = {},
) {
  if (lobbyBusy) return;
  clearMessage(loginError);
  setLobbyBusy(true);
  resetJoinPreview();
  try {
    const rawCode = String(rawCodeInput || '').trim();
    const extracted = parseInviteInput(rawCode);
    const code = (extracted.code || rawCode).toUpperCase();
    const effectiveToken = String(token || extracted.token || '').trim();
    const effectiveE2eeKey = String(e2eeKey || extracted.e2eeKey || '').trim();
    if (effectiveE2eeKey) pendingInviteE2eeKey = effectiveE2eeKey;

    if (!/^MED-[A-F0-9]{6}$/.test(code)) {
      throw new Error('Vložte platný zdieľací odkaz alebo kód vo formáte MED-A1B2C3.');
    }
    $('#join-case-code').value = code;
    const password = rawPasswordInput || extracted.password || '';
    if (!password && !effectiveToken) {
      $('#join-manual-details').open = true;
      $('#join-password').focus();
      throw new Error('Ak nemáte zdieľací odkaz, zadajte aj heslo miestnosti nižšie.');
    }
    $('#join-password').value = password;

    let user = await ensureUser();
    if (!password && effectiveToken) {
      previewCase = {
        data: {
          id: '',
          case_code: code,
          title: 'Súkromný rozhovor',
          participants: ['Účastník 2'],
          occupied_names: [],
          protected_names: [],
        },
        user,
        code,
        password: '',
        token: effectiveToken,
        e2eeKey: effectiveE2eeKey,
      };
      if (pendingInviteDisplayName) {
        setLobbyBusy(false);
        await completeTokenJoin(effectiveToken, pendingInviteDisplayName);
        return;
      }
      switchTab('join');
      joinForm.hidden = true;
      $('#join-panel-title').textContent = 'Voľba mena';
      $('#join-case-heading').textContent = 'Kto vstupuje do rozhovoru?';
      if (joinNameForm) joinNameForm.hidden = false;
      if (joinExistingRolesWrap) joinExistingRolesWrap.hidden = true;
      roleButtons.replaceChildren();
      rolePicker.hidden = false;
      setLobbyBusy(false);
      if (joinCustomNameInput) {
        joinCustomNameInput.value = defaultCreatorName(user);
        joinCustomNameInput.focus();
        joinCustomNameInput.select?.();
      }
      return;
    }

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

    previewCase = { data, user, code, password, token: '', e2eeKey: effectiveE2eeKey };
    const occupiedSet = new Set(Array.isArray(data.occupied_names) ? data.occupied_names : []);
    const protectedSet = new Set(Array.isArray(data.protected_names) ? data.protected_names : []);
    const freeUnprotected = (data.participants || []).filter(
      (name) => !occupiedSet.has(name) && !protectedSet.has(name),
    );
    const isDirectLink = Boolean(fromLink || extracted.password);

    if (pendingInviteDisplayName && freeUnprotected.length >= 1) {
      selectedJoinName = freeUnprotected[0];
      selectedJoinProtected = false;
      setLobbyBusy(false);
      await completeJoinAsRole(freeUnprotected[0], '', pendingInviteDisplayName);
      return;
    }

    switchTab('join');
    if (isDirectLink) {
      joinForm.hidden = true;
      $('#join-panel-title').textContent = 'Voľba mena';
    }
    $('#join-case-heading').textContent = data.title;
    if (joinNameForm) joinNameForm.hidden = false;
    if (joinExistingRolesWrap) joinExistingRolesWrap.hidden = false;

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
          const typedCustom = /^Účastník \d+$/i.test(name) ? joinCustomNameInput?.value.trim() || '' : name;
          void completeJoinAsRole(name, '', typedCustom);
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
    setLobbyBusy(false);
    if (joinCustomNameInput) {
      joinCustomNameInput.value = pendingInviteDisplayName || defaultCreatorName(user);
      joinCustomNameInput.focus();
      joinCustomNameInput.select?.();
    }
    rolePicker.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    if (
      fromLink &&
      currentUser?.is_anonymous &&
      /permission|insufficient|prihlás|verified/i.test(String(error?.message || ''))
    ) {
      pendingInviteFromLink = {
        code: String(rawCodeInput || '').trim().toUpperCase(),
        password: String(rawPasswordInput || ''),
        ...(token ? { token } : {}),
        ...(e2eeKey ? { e2eeKey } : {}),
      };
      void supabase.auth.signOut().catch(() => {});
      setAuthInvitePrompt(pendingInviteFromLink);
      showError(
        loginError,
        new Error(
          'Vstup bez Google účtu vyžaduje mať publikované aktualizované firestore.rules vo Firebase Console. Zatiaľ použite tlačidlo „Alebo pokračovať cez Google“ nižšie.',
        ),
      );
      return;
    }
    showError(loginError, error);
  } finally {
    setLobbyBusy(false);
  }
}

joinNameForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  if (lobbyBusy || !previewCase) return;
  const typedName = String(joinCustomNameInput?.value || '').trim().slice(0, 40);
  if (!typedName) {
    showError(loginError, new Error('Zadajte svoje meno pre vstup do rozhovoru.'));
    joinCustomNameInput?.focus();
    return;
  }
  if (previewCase.token && !previewCase.password) {
    void completeTokenJoin(previewCase.token, typedName);
    return;
  }
  const participants = Array.isArray(previewCase.data?.participants) ? previewCase.data.participants : [];
  const occupiedSet = new Set(Array.isArray(previewCase.data?.occupied_names) ? previewCase.data.occupied_names : []);
  const protectedSet = new Set(Array.isArray(previewCase.data?.protected_names) ? previewCase.data.protected_names : []);
  const matchingExisting = participants.find(
    (item) => item.toLowerCase() === typedName.toLowerCase(),
  );
  if (matchingExisting && protectedSet.has(matchingExisting)) {
    selectedJoinName = matchingExisting;
    selectedJoinProtected = true;
    $('#join-pin-title').textContent = `Meno ${matchingExisting} je chránené osobným PIN kódom`;
    $('#join-pin-label').textContent = 'Zadajte svoj osobný PIN';
    $('#join-pin-hint').textContent = 'Pre vstup pod týmto menom zadajte PIN nastavený pri prvom prihlásení.';
    joinPinInput.required = true;
    joinPinInput.value = '';
    joinPinForm.hidden = false;
    joinPinInput.focus();
    return;
  }
  const slotToUse =
    matchingExisting ||
    participants.find((item) => !occupiedSet.has(item) && !protectedSet.has(item)) ||
    participants.find((item) => !protectedSet.has(item)) ||
    participants[0] ||
    'Účastník 2';
  selectedJoinName = slotToUse;
  selectedJoinProtected = false;
  void completeJoinAsRole(slotToUse, '', typedName);
});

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

function showMediatorThinkingCard() {
  removeMediatorThinkingCard();
  const row = document.createElement('div');
  row.className = 'message-row is-mediator is-thinking-card';
  const card = document.createElement('article');
  card.className = 'message message-mediator mediator-card';
  const meta = document.createElement('div');
  meta.className = 'message-meta';
  const badge = document.createElement('strong');
  badge.className = 'mediator-badge';
  badge.textContent = 'AI Mediátor';
  meta.append(badge);
  const body = document.createElement('p');
  body.className = 'message-body thinking-card-copy';
  body.textContent = getPhaseMicrocopy(currentCase?.phase).thinkingLabel;
  card.append(meta, body);
  row.append(createMessageAvatar('Mediátor', true), card);
  mediatorThinkingRow = row;
  renderMessages();
  messagesElement.scrollTop = messagesElement.scrollHeight;
  mediatorThinkingTimer = setTimeout(() => {
    if (mediatorThinkingRow && body.isConnected) {
      body.textContent = 'Hľadá spoločný bod a neutrálne zhrnutie…';
    }
  }, 2500);
}

function removeMediatorThinkingCard() {
  clearTimeout(mediatorThinkingTimer);
  mediatorThinkingTimer = undefined;
  if (mediatorThinkingRow) {
    mediatorThinkingRow.remove();
    mediatorThinkingRow = null;
  }
}

async function mediate(userQuestion = '') {
  if (!currentCase || mediateInFlight || Date.now() < mediateCooldownUntil) return;
  if (isDemoMode) {
    const reply = buildDemoMediatorReply({
      messages: [...messages.values()],
      mode: modeSelect.value,
      userQuestion,
      currentPhase: currentCase.phase,
    });
    currentCase = {
      ...currentCase,
      phase: reply.nextPhase,
      pace_status: reply.paceStatus,
    };
    const id = ++demoNextMessageId;
    messages.set(String(id), {
      id,
      case_id: currentCase.id,
      sender_id: null,
      sender_name: 'AI Mediátor',
      message: reply.structured_data.summary,
      is_mediator: true,
      message_type: 'mediator',
      structured_data: reply.structured_data,
      agreement_id: null,
      created_at: new Date().toISOString(),
    });
    renderCase(currentCase);
    renderMessages(String(id));
    if (loadProfile(currentUser?.id).soundEnabled !== false) playWarmTone('mediator');
    triggerHaptic('mediator');
    return;
  }
  const version = caseVersion;
  mediateInFlight = true;
  updateCooldownUI();
  clearMessage(chatError);
  showMediatorThinkingCard();
  try {
    try {
      await invokeMediator({ caseId: currentCase.id, action: 'mediate', mode: modeSelect.value, userQuestion });
    } catch (firstErr) {
      if (firstErr?.retryAfter > 0 || version !== caseVersion) throw firstErr;
      const thinkingCopy = mediatorThinkingRow?.querySelector('.thinking-card-copy');
      if (thinkingCopy) thinkingCopy.textContent = 'Pripájam sa k serveru AI mediátora…';
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (version !== caseVersion) return;
      await invokeMediator({ caseId: currentCase.id, action: 'mediate', mode: modeSelect.value, userQuestion });
    }
    void notifyCasePush(currentCase.id, 'AI Mediátor', 'Mediátor pridal odpoveď do rozhovoru.');
    startCooldown('mediate', 20);
    if (version === caseVersion) {
      await Promise.all([loadCaseData(currentCase.id, version), refreshCase()]);
    }
  } catch (error) {
    if (error?.retryAfter > 0) startCooldown('mediate', error.retryAfter);
    if (version === caseVersion) {
      if (error?.retryAfter > 0) {
        showError(chatError, error);
      } else {
        chatError.replaceChildren();
        const msgSpan = document.createElement('span');
        msgSpan.textContent = `${error?.message || 'Mediátor si nestihol načítať odpoveď. Tvoje správy ostali uložené.'} `;
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'button button-quiet button-sm error-retry-btn';
        retryBtn.textContent = 'Skúsiť znova';
        retryBtn.addEventListener('click', () => {
          clearMessage(chatError);
          void mediate(userQuestion);
        });
        chatError.append(msgSpan, retryBtn);
        chatError.hidden = false;
      }
    }
  } finally {
    removeMediatorThinkingCard();
    mediateInFlight = false;
    modeSelect.value = 'auto';
    syncModeBarUI();
    updateCooldownUI();
  }
}

function setMediatorModePopoverOpen(open) {
  const popover = $('#mediator-mode-popover');
  const toggle = $('#mediator-mode-toggle');
  if (!popover || !toggle) return;
  const isOpen = Boolean(open);
  popover.hidden = !isOpen;
  toggle.setAttribute('aria-expanded', String(isOpen));
}

$('#mediate-button').addEventListener('click', () => {
  setMediatorModePopoverOpen(false);
  modeSelect.value = 'auto';
  syncModeBarUI();
  void mediate();
});

$('#mediator-mode-toggle')?.addEventListener('click', (event) => {
  event.stopPropagation();
  const popover = $('#mediator-mode-popover');
  setMediatorModePopoverOpen(Boolean(popover?.hidden));
});

document.querySelectorAll('.mediator-mode-option[data-mode]').forEach((option) => {
  option.addEventListener('click', () => {
    const mode = option.dataset.mode || 'auto';
    modeSelect.value = mode;
    syncModeBarUI();
    setMediatorModePopoverOpen(false);
    void mediate();
  });
});

document.addEventListener('click', (event) => {
  const popover = $('#mediator-mode-popover');
  if (popover && !popover.hidden && !event.target.closest('.mediator-split-group')) {
    setMediatorModePopoverOpen(false);
  }
});

$('#neutrality-check-button').addEventListener('click', () => {
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  void mediate('Skontroluj, či je doterajšie zhrnutie jednostranné, a vyvážene zachyť potreby oboch strán.');
});

function syncPrivacyPanel() {
  const e2eeActive = Boolean(currentCase?.id && loadRoomE2eeKey(currentCase.id));
  const status = $('#privacy-e2ee-state');
  const detail = $('#privacy-e2ee-detail');
  const aiDetail = $('#privacy-ai-detail');
  if (!status || !detail || !aiDetail) return;

  if (isDemoMode) {
    status.textContent = 'Ukážkový rozhovor — šifrovanie a ukladanie sa nepoužívajú.';
    detail.textContent = 'Dáta v deme sú len ukážkové a zostávajú v tejto ukážke.';
    aiDetail.textContent = 'Odpovede mediátora v deme sú nasimulované v zariadení; nič sa neposiela na AI server.';
    return;
  }

  status.textContent = e2eeActive ? 'Koncové šifrovanie je zapnuté.' : 'Koncové šifrovanie nie je zapnuté.';
  detail.textContent = e2eeActive
    ? 'Text správ sa šifruje v zariadení pred uložením. Kľúč je súčasťou pozývacieho odkazu — zdieľaj ho len s účastníkom rozhovoru.'
    : 'Text správ sa ukladá v databáze bez dodatočného koncového šifrovania.';
  aiDetail.textContent =
    'Keď ručne zavoláš AI mediátora, použije sa najviac posledných 12 správ a kontext prípadu; súkromný kouč spracuje návrh, ktorý mu odošleš. Obsah požiadavky sa odošle na server mediátora a AI službu. E2EE chráni uložené správy, nie obsah odoslaný na spracovanie AI.';
}

$('#privacy-button').addEventListener('click', () => {
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  syncPrivacyPanel();
  if (!privacyDialog.open) privacyDialog.showModal();
});
$('#privacy-close').addEventListener('click', () => privacyDialog.close());
$('#privacy-done').addEventListener('click', () => privacyDialog.close());

function showInlineCrisisBanner() {
  const banner = $('#crisis-inline-banner');
  if (banner) banner.hidden = false;
}

function syncOfflineBanner() {
  const banner = $('#offline-status-banner');
  if (!banner) return;
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const copy = $('#offline-status-copy');
  const retry = $('#offline-send-retry');
  const hasDraft = Boolean(messageInput.value.trim() || pendingAttachment);
  const showRetry = !isOffline && offlineRetryAvailable && hasDraft;
  banner.hidden = !isOffline && !showRetry;
  if (copy) {
    copy.textContent = isOffline
      ? '📡 Ste offline. Správy neboli odoslané; rozpísaný text zostáva v poli správy.'
      : 'Pripojenie je späť. Skontroluj rozpísanú správu a odošli ju znova.';
  }
  if (retry) retry.hidden = !showRetry;
}

$('#offline-send-retry').addEventListener('click', () => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  offlineRetryAvailable = false;
  syncOfflineBanner();
  $('#message-form').requestSubmit();
});

messageInput.addEventListener('input', () => {
  if (!messageInput.value.trim() && !pendingAttachment) offlineRetryAvailable = false;
  syncOfflineBanner();
});

function clearSendCooldown() {
  clearInterval(sendCooldownTimer);
  sendCooldownTimer = undefined;
  const bar = $('#send-cooldown-bar');
  if (bar) bar.hidden = true;
}

function startSendCooldown(onProceed) {
  clearSendCooldown();
  const bar = $('#send-cooldown-bar');
  const label = $('#send-cooldown-text');
  if (!bar || !label) {
    onProceed();
    return;
  }
  let remaining = 4;
  label.textContent = `Odosielam o ${remaining} s — krátky nádych`;
  bar.hidden = false;
  sendCooldownTimer = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearSendCooldown();
      onProceed();
      return;
    }
    label.textContent = `Odosielam o ${remaining} s — krátky nádych`;
  }, 1000);
}

$('#crisis-inline-dismiss')?.addEventListener('click', () => {
  const banner = $('#crisis-inline-banner');
  if (banner) banner.hidden = true;
});

$('#send-cooldown-cancel')?.addEventListener('click', () => {
  clearSendCooldown();
  messageInput.focus();
});

$('#send-cooldown-soften')?.addEventListener('click', () => {
  clearSendCooldown();
  void runInlineDraftTransform();
});

$('#send-cooldown-now')?.addEventListener('click', () => {
  clearSendCooldown();
  bypassCooldownOnce = true;
  $('#message-form').requestSubmit();
});

if (typeof window !== 'undefined') {
  window.addEventListener('online', syncOfflineBanner);
  window.addEventListener('offline', syncOfflineBanner);
}
syncOfflineBanner();

function updateCharCounter() {
  const pill = $('#char-counter-pill');
  if (!pill) return;
  const info = formatCharCounter(messageInput.value.length);
  if (!info) {
    pill.hidden = true;
    return;
  }
  pill.textContent = info.text;
  pill.dataset.level = info.level;
  pill.hidden = false;
}

function updateEmptyStarterStrip() {
  const strip = $('#empty-starter-strip');
  const toggle = $('#starter-toggle-button');
  if (!strip) return;
  if (!currentCase) {
    starterStripManualOpen = false;
    strip.hidden = true;
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    return;
  }
  const empty = !messageInput.value.trim();
  const hasChatMessages = [...messages.values()].some(
    (msg) => msg.message_type === 'chat' || msg.message_type === 'mediator',
  );
  const shouldShow = starterStripManualOpen || (empty && !hasChatMessages);
  strip.hidden = !shouldShow;
  if (toggle) toggle.setAttribute('aria-expanded', String(shouldShow));
}

function isIosSafari() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iP(ad|hone|od)/i.test(ua) && /WebKit/i.test(ua) && !/CriOS|FxiOS/i.test(ua);
}

function maybeShowPwaInstallBanner() {
  if (sessionSentMessageCount < 2) return;
  if (safeStorageGet(localStorage, pwaDismissedKey) === '1') return;
  const standalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true;
  if (standalone) return;
  const banner = $('#pwa-install-banner');
  const textEl = $('#pwa-install-text');
  const acceptBtn = $('#pwa-install-accept');
  if (!banner || !textEl || !acceptBtn) return;

  if (deferredInstallPrompt) {
    textEl.textContent = 'Pridať Mediačný priestor na plochu pre okamžité upozornenia?';
    acceptBtn.hidden = false;
    banner.hidden = false;
  } else if (isIosSafari()) {
    textEl.textContent = 'Tip pre iPhone: ťukni dole na Zdieľať → Pridať na plochu.';
    acceptBtn.hidden = true;
    banner.hidden = false;
  }
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  maybeShowPwaInstallBanner();
});

$('#pwa-install-accept')?.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  try {
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
  } finally {
    deferredInstallPrompt = null;
    const banner = $('#pwa-install-banner');
    if (banner) banner.hidden = true;
  }
});

$('#pwa-install-dismiss')?.addEventListener('click', () => {
  safeStorageSet(localStorage, pwaDismissedKey, '1');
  const banner = $('#pwa-install-banner');
  if (banner) banner.hidden = true;
});

$('#reply-quote-cancel')?.addEventListener('click', clearReplyQuote);

$('#room-info-toggle')?.addEventListener('click', () => {
  setTopicInfoOpen(!topicInfoOpen);
});

$('#topic-anchor-close')?.addEventListener('click', () => {
  setTopicInfoOpen(false);
});

$('#scene-compact-toggle')?.addEventListener('click', () => {
  setSceneStageExpanded(!sceneStageExpanded);
});

$('#menu-toggle-scene')?.addEventListener('click', () => {
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  setSceneStageExpanded(!sceneStageExpanded);
});

$('#starter-toggle-button')?.addEventListener('click', () => {
  const strip = $('#empty-starter-strip');
  if (!strip || !currentCase) return;
  if (!strip.hidden) {
    starterStripManualOpen = false;
    strip.hidden = true;
    $('#starter-toggle-button')?.setAttribute('aria-expanded', 'false');
  } else {
    starterStripManualOpen = true;
    updateEmptyStarterStrip();
  }
});

const emptyStarterStrip = $('#empty-starter-strip');
if (emptyStarterStrip) {
  emptyStarterStrip.querySelectorAll('.empty-starter-chip').forEach((btn, idx) => {
    const phrase = EMPTY_COMPOSER_STARTERS[idx] || btn.dataset.prefix || '';
    if (phrase) btn.dataset.prefix = phrase;
    btn.addEventListener('click', () => {
      const prefix = btn.dataset.prefix || '';
      if (!prefix) return;
      starterStripManualOpen = false;
      messageInput.value = prefix;
      autoSizeMessageInput();
      updateToneCompass();
      updateCharCounter();
      updateEmptyStarterStrip();
      messageInput.focus();
      messageInput.setSelectionRange(prefix.length, prefix.length);
    });
  });
}

$('#message-form').addEventListener('submit', async (event) => {
  burstFromElement($('#send-button'));
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    void Notification.requestPermission().catch(() => {});
  }
  event.preventDefault();
  clearMessage(chatError);
  clearMessage(chatNotice);
  closeAttachMenu();
  const message = messageInput.value.trim();
  const attachment = pendingAttachment;
  if ((!message && !attachment) || !currentCase || !currentUser) return;
  const quotePrefix = pendingReplyQuote
    ? buildReplyQuotePrefix(pendingReplyQuote.senderName, pendingReplyQuote.snippet)
    : '';
  const textToSend =
    (message ? `${quotePrefix}${message}` : '') ||
    encodeAttachmentLabel({ kind: attachment.kind, fileName: attachment.file_name });
  if (!isDemoMode && typeof navigator !== 'undefined' && navigator.onLine === false) {
    offlineRetryAvailable = true;
    syncOfflineBanner();
    return;
  }
  if (detectClientCrisisSignal(textToSend).triggered) {
    showInlineCrisisBanner();
  }
  const tone = analyzeMessageTone(message);
  if (
    !bypassCooldownOnce &&
    message &&
    shouldApplySlowDownFriction({
      paceStatus: currentCase.pace_status,
      temperatureLevel: lastTempLevel,
      toneLevel: tone?.level || 'calm',
    })
  ) {
    startSendCooldown(() => {
      bypassCooldownOnce = true;
      $('#message-form').requestSubmit();
    });
    return;
  }
  bypassCooldownOnce = false;
  clearSendCooldown();
  const mentionsMediator = message ? /@(mediator|mediátor|ai)\b/i.test(message) : false;
  const userQuestion = mentionsMediator
    ? message.replace(/@(mediator|mediátor|ai)\b/gi, '').trim() || message
    : '';
  if (userQuestion.length > 500) {
    showError(chatError, new Error('Otázka pre mediátora môže mať najviac 500 znakov.'));
    return;
  }
  const version = caseVersion;
  if (isDemoMode) {
    const id = ++demoNextMessageId;
    messages.set(String(id), {
      id,
      case_id: currentCase.id,
      sender_id: currentUser.id,
      sender_name: currentParticipant || 'Lucia',
      message: textToSend,
      is_mediator: false,
      message_type: 'chat',
      structured_data: attachment || null,
      agreement_id: null,
      created_at: new Date().toISOString(),
    });
    messageInput.value = '';
    messageInput.style.height = '42px';
    lastRawDraft = '';
    clearReplyQuote();
    updateToneCompass();
    updateCharCounter();
    updateEmptyStarterStrip();
    if (attachment) clearPendingAttachment();
    renderMessages(String(id));
    if (mentionsMediator) {
      await mediate(userQuestion);
      return;
    }
    demoPartnerTyping = true;
    syncTypingIndicator();
    setTimeout(() => {
      demoPartnerTyping = false;
      syncTypingIndicator();
      if (!isDemoMode || version !== caseVersion || !currentCase) return;
      const replyId = ++demoNextMessageId;
      messages.set(String(replyId), {
        id: replyId,
        case_id: currentCase.id,
        sender_id: 'demo-partner',
        sender_name: 'Peter',
        message: buildDemoPartnerReply(textToSend),
        is_mediator: false,
        message_type: 'chat',
        structured_data: null,
        agreement_id: null,
        created_at: new Date().toISOString(),
      });
      renderMessages(String(replyId));
    }, 650);
    return;
  }
  const button = $('#send-button');
  button.disabled = true;
  try {
    const { error } = await supabase.from('chat_messages').insert({
      case_id: currentCase.id,
      sender_id: currentUser.id,
      sender_name: currentParticipant || 'Účastník',
      message: textToSend,
      ...(attachment ? { structured_data: attachment } : {}),
    });
    if (error) throw error;
    offlineRetryAvailable = false;
    syncOfflineBanner();
    triggerHaptic('light');
    sessionSentMessageCount += 1;
    maybeShowPwaInstallBanner();
    clearReplyQuote();
    void notifyCasePush(currentCase.id, currentParticipant || 'Účastník', textToSend);
    if (version !== caseVersion) return;
    if (messageInput.value.trim() === message) {
      messageInput.value = '';
      messageInput.style.height = '42px';
      lastRawDraft = '';
      clearLocalDraft(window.localStorage, currentCase.id);
      updateToneCompass();
      updateCharCounter();
      updateEmptyStarterStrip();
    }
    if (attachment) clearPendingAttachment();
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

function downloadDataUrl(dataUrl, fileName = 'subor') {
  const blob = dataUrlToBlob(dataUrl);
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = sanitizeFileName(fileName, 'subor');
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

function openImagePreview(attachmentData) {
  if (!imagePreviewDialog || !attachmentData?.data_url) return;
  previewImageData = attachmentData;
  const titleEl = $('#image-preview-title');
  const fullImg = $('#image-preview-full');
  if (titleEl) titleEl.textContent = attachmentData.file_name || 'Obrázok';
  if (fullImg) {
    fullImg.src = attachmentData.data_url;
    fullImg.alt = attachmentData.file_name || 'Obrázok';
  }
  if (!imagePreviewDialog.open) imagePreviewDialog.showModal();
}

function createAttachmentBubble(attachmentData, messageText) {
  const container = document.createElement('div');
  if (attachmentData.kind === 'image') {
    const wrap = document.createElement('div');
    wrap.className = 'chat-image-wrap';
    const img = document.createElement('img');
    img.className = 'chat-image-thumb';
    img.src = attachmentData.data_url;
    img.alt = attachmentData.file_name || 'Obrázok';
    img.loading = 'lazy';
    img.addEventListener('click', () => {
      openImagePreview(attachmentData);
    });
    wrap.append(img);
    container.append(wrap);
  } else {
    const card = document.createElement('div');
    card.className = 'chat-file-card';

    const icon = document.createElement('span');
    icon.className = 'chat-file-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '📄';

    const info = document.createElement('div');
    info.className = 'chat-file-info';
    const nameEl = document.createElement('strong');
    nameEl.textContent = attachmentData.file_name || 'Dokument';
    const sizeEl = document.createElement('span');
    sizeEl.textContent = formatFileSize(attachmentData.size_bytes);
    info.append(nameEl, sizeEl);

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'chat-file-download';
    downloadBtn.textContent = 'Stiahnuť';
    downloadBtn.addEventListener('click', () => {
      downloadDataUrl(attachmentData.data_url, attachmentData.file_name);
    });

    card.append(icon, info, downloadBtn);
    container.append(card);
  }

  if (messageText && !isDefaultAttachmentLabel(messageText, attachmentData)) {
    const caption = document.createElement('p');
    caption.className = 'message-body chat-attachment-caption';
    caption.textContent = messageText;
    container.append(caption);
  }
  return container;
}

function closeAttachMenu() {
  const menu = $('#attach-menu');
  const btn = $('#attach-button');
  if (menu) menu.hidden = true;
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function setPendingAttachment(att) {
  pendingAttachment = att;
  const bar = $('#attachment-preview-bar');
  const thumb = $('#attachment-preview-thumb');
  const icon = $('#attachment-preview-icon');
  const nameEl = $('#attachment-preview-name');
  const sizeEl = $('#attachment-preview-size');
  if (!bar) return;
  if (!att) {
    bar.hidden = true;
    if (thumb) {
      thumb.hidden = true;
      thumb.removeAttribute('src');
    }
    if (icon) icon.hidden = true;
    if (nameEl) nameEl.textContent = '';
    if (sizeEl) sizeEl.textContent = '';
    return;
  }
  if (att.kind === 'image') {
    if (thumb) {
      thumb.src = att.data_url;
      thumb.hidden = false;
    }
    if (icon) icon.hidden = true;
  } else {
    if (thumb) {
      thumb.hidden = true;
      thumb.removeAttribute('src');
    }
    if (icon) icon.hidden = false;
  }
  if (nameEl) nameEl.textContent = att.file_name;
  if (sizeEl) sizeEl.textContent = formatFileSize(att.size_bytes);
  bar.hidden = false;
}

function clearPendingAttachment() {
  setPendingAttachment(null);
}

function prepareImageAttachment(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Obrázok sa nepodarilo načítať.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Nepodporovaný formát obrázka. Použi PNG, JPG alebo WebP.'));
      img.onload = () => {
        const passes = [
          { maxDim: 1400, quality: 0.82 },
          { maxDim: 1200, quality: 0.72 },
          { maxDim: 960, quality: 0.62 },
        ];
        for (const { maxDim, quality } of passes) {
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const width = Math.max(1, Math.round((img.width || 1) * scale));
          const height = Math.max(1, Math.round((img.height || 1) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Obrázok sa nepodarilo spracovať.'));
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          if (dataUrl.length <= MAX_ATTACHMENT_DATA_URL_LENGTH) {
            resolve({
              kind: 'image',
              data_url: dataUrl,
              file_name: sanitizeFileName(file?.name, 'screenshot.jpg'),
              mime_type: 'image/jpeg',
              width,
              height,
              size_bytes: Math.round(dataUrl.length * 0.75),
            });
            return;
          }
        }
        reject(new Error('Obrázok je príliš veľký aj po zmenšení. Skús menší výrez.'));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

async function prepareDocumentAttachment(file) {
  if (!file) throw new Error('Nevybral(a) si žiadny súbor.');
  if (!isAllowedDocumentFile(file.name, file.type)) {
    throw new Error('Podporované sú len dokumenty PDF, Word, Excel, TXT, CSV, ODT alebo RTF.');
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new Error('Dokument je príliš veľký (max. 500 KB). Skús ho zmenšiť alebo poslať ako screenshot.');
  }
  const dataUrl = await blobToDataUrl(file);
  if (dataUrl.length > MAX_ATTACHMENT_DATA_URL_LENGTH) {
    throw new Error('Dokument je príliš veľký na odoslanie do chatu.');
  }
  return {
    kind: 'file',
    data_url: dataUrl,
    file_name: sanitizeFileName(file.name, 'dokument'),
    mime_type: file.type || 'application/octet-stream',
    size_bytes: file.size,
  };
}

$('#attach-button')?.addEventListener('click', () => {
  const menu = $('#attach-menu');
  const btn = $('#attach-button');
  if (!menu || !btn) return;
  const opening = menu.hidden;
  if (opening) {
    closeStickerDrawer();
    closeCoach();
  }
  menu.hidden = !opening;
  btn.setAttribute('aria-expanded', String(opening));
});

$('#attach-image-option')?.addEventListener('click', () => {
  closeAttachMenu();
  $('#attach-image-input')?.click();
});

$('#attach-file-option')?.addEventListener('click', () => {
  closeAttachMenu();
  $('#attach-file-input')?.click();
});

$('#attach-image-input')?.addEventListener('change', async (event) => {
  const input = event.target;
  const file = input?.files?.[0];
  if (!file) return;
  clearMessage(chatError);
  try {
    const prepared = await prepareImageAttachment(file);
    setPendingAttachment(prepared);
    messageInput.focus();
  } catch (error) {
    showError(chatError, error);
  } finally {
    input.value = '';
  }
});

$('#attach-file-input')?.addEventListener('change', async (event) => {
  const input = event.target;
  const file = input?.files?.[0];
  if (!file) return;
  clearMessage(chatError);
  try {
    const prepared = await prepareDocumentAttachment(file);
    setPendingAttachment(prepared);
    messageInput.focus();
  } catch (error) {
    showError(chatError, error);
  } finally {
    input.value = '';
  }
});

$('#attachment-preview-remove')?.addEventListener('click', () => {
  clearPendingAttachment();
  messageInput.focus();
});

messageInput.addEventListener('paste', async (event) => {
  const items = [...(event.clipboardData?.items || [])];
  const imageItem = items.find((item) => item.kind === 'file' && item.type.startsWith('image/'));
  if (!imageItem) return;
  const file = imageItem.getAsFile();
  if (!file) return;
  event.preventDefault();
  clearMessage(chatError);
  try {
    const prepared = await prepareImageAttachment(file);
    setPendingAttachment(prepared);
  } catch (error) {
    showError(chatError, error);
  }
});

$('#image-preview-close')?.addEventListener('click', () => {
  imagePreviewDialog?.close();
});

$('#image-preview-download')?.addEventListener('click', () => {
  if (!previewImageData?.data_url) return;
  downloadDataUrl(previewImageData.data_url, previewImageData.file_name);
});

imagePreviewDialog?.addEventListener('click', (event) => {
  if (event.target === imagePreviewDialog) imagePreviewDialog.close();
});

messageInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $('#message-form').requestSubmit();
  }
});

function autoSizeMessageInput() {
  messageInput.style.height = 'auto';
  messageInput.style.height = `${Math.min(112, Math.max(42, messageInput.scrollHeight))}px`;
}

function updateToneCompass() {
  const tone = analyzeMessageTone(messageInput.value);
  const softenBtn = $('#soften-tone-button');
  const compassBar = $('#tone-compass-bar');
  const pill = $('#tone-compass-pill');
  const hint = $('#tone-compass-hint');
  const compassSoften = $('#compass-soften-btn');
  const compassSplit = $('#compass-split-btn');
  const compassUndo = $('#compass-undo-btn');

  if (softenBtn) {
    softenBtn.hidden = false;
    softenBtn.disabled = Boolean(softenInFlight);
    softenBtn.classList.toggle(
      'is-highlighted',
      Boolean(tone && (tone.level === 'sharp' || tone.level === 'defensive' || tone.isLong)),
    );
  }
  if (!compassBar) return;
  if (!tone) {
    compassBar.hidden = true;
    return;
  }
  compassBar.hidden = false;
  if (pill) {
    pill.dataset.tone = tone.level;
    pill.textContent = tone.label;
  }
  if (hint) {
    hint.textContent = tone.isLong
      ? 'Dlhšia správa môže druhú stranu zahltiť'
      : tone.hint;
  }
  if (compassSoften) {
    compassSoften.hidden = tone.level !== 'sharp' && tone.level !== 'defensive';
    compassSoften.disabled = Boolean(softenInFlight);
  }
  if (compassSplit) {
    compassSplit.hidden = !tone.isLong;
    compassSplit.disabled = Boolean(softenInFlight);
  }
  if (compassUndo) {
    compassUndo.hidden = !lastRawDraft || messageInput.value.trim() === lastRawDraft.trim();
  }
}

async function runInlineDraftTransform(instructionPrefix = '') {
  const originalText = messageInput.value.trim();
  if (!originalText || !currentCase || softenInFlight || Date.now() < coachCooldownUntil) return;
  if (isDemoMode) {
    const promptText = instructionPrefix ? `${instructionPrefix}\n\n${originalText}` : originalText;
    const rewritten = softenDemoDraft(promptText);
    if (!rewritten) return;
    lastRawDraft = originalText;
    messageInput.value = rewritten;
    autoSizeMessageInput();
    updateToneCompass();
    showNotice('Návrh bol zjemnený — pred odoslaním si ho ešte môžeš upraviť.');
    messageInput.focus();
    return;
  }
  softenInFlight = true;
  updateToneCompass();
  clearMessage(chatError);
  try {
    const promptText = instructionPrefix ? `${instructionPrefix}\n\n${originalText}` : originalText;
    const data = await invokeMediator({
      caseId: currentCase.id,
      action: 'private_coach',
      mode: 'reframe',
      draftMessage: promptText.slice(0, 2000),
    });
    startCooldown('coach', 5);
    const rewritten =
      (typeof data.coaching?.suggested_reframe === 'string' && data.coaching.suggested_reframe.trim()) ||
      (typeof data.coaching?.summary === 'string' && data.coaching.summary.trim());
    if (!rewritten) throw new Error('Nepodarilo sa navrhnúť zjemnenie.');
    lastRawDraft = originalText;
    messageInput.value = rewritten;
    autoSizeMessageInput();
    showNotice('Návrh bol zjemnený — pred odoslaním si ho ešte môžeš upraviť.');
    messageInput.focus();
  } catch (error) {
    if (error?.retryAfter > 0) startCooldown('coach', error.retryAfter);
    showError(chatError, error);
  } finally {
    softenInFlight = false;
    updateToneCompass();
  }
}

$('#soften-tone-button')?.addEventListener('click', () => {
  if (!messageInput.value.trim()) {
    messageInput.focus();
    showNotice('Napíš najprv správu do poľa — jedným klikom potom zjemním jej tón.');
    return;
  }
  void runInlineDraftTransform();
});
$('#compass-soften-btn')?.addEventListener('click', () => {
  void runInlineDraftTransform();
});
$('#compass-split-btn')?.addEventListener('click', () => {
  void runInlineDraftTransform(
    'Zhrň prosím tento koncept do najviac 3 prehľadných, pokojných bodov ako Ja-výroky:',
  );
});
$('#compass-undo-btn')?.addEventListener('click', () => {
  if (!lastRawDraft) return;
  messageInput.value = lastRawDraft;
  lastRawDraft = '';
  autoSizeMessageInput();
  updateToneCompass();
  messageInput.focus();
});

$('#mediator-nudge-accept')?.addEventListener('click', () => {
  const bar = $('#mediator-nudge-bar');
  if (bar?.dataset.triggerId) lastDismissedNudgeMsgId = bar.dataset.triggerId;
  if (bar) bar.hidden = true;
  void mediate();
});
$('#mediator-nudge-dismiss')?.addEventListener('click', () => {
  const bar = $('#mediator-nudge-bar');
  if (bar?.dataset.triggerId) lastDismissedNudgeMsgId = bar.dataset.triggerId;
  if (bar) bar.hidden = true;
});

messageInput.addEventListener('input', () => {
  lastTypingAt = Date.now();
  autoSizeMessageInput();
  updateToneCompass();
  updateCharCounter();
  updateEmptyStarterStrip();
  if (!isDemoMode && currentCase?.id) {
    saveLocalDraft(window.localStorage, currentCase.id, messageInput.value);
    if (messageInput.value.trim()) {
      void channel?.sendTypingPulse?.();
    }
  }
});

function setVoicePlayIcon(buttonEl, playing) {
  buttonEl.replaceChildren();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute(
    'd',
    playing
      ? 'M5.5 4.25a.75.75 0 0 1 .75-.75h2a.75.75 0 0 1 .75.75v11.5a.75.75 0 0 1-.75.75h-2a.75.75 0 0 1-.75-.75V4.25Zm5.5 0a.75.75 0 0 1 .75-.75h2a.75.75 0 0 1 .75.75v11.5a.75.75 0 0 1-.75.75h-2a.75.75 0 0 1-.75-.75V4.25Z'
      : 'M6.2 4.3a.8.8 0 0 1 1.2-.68l9.2 5.7a.8.8 0 0 1 0 1.36l-9.2 5.7a.8.8 0 0 1-1.2-.68V4.3Z',
  );
  svg.append(path);
  buttonEl.append(svg);
  buttonEl.setAttribute('aria-label', playing ? 'Pozastaviť hlasovú správu' : 'Prehrať hlasovú správu');
}

function stopActiveVoicePlayer() {
  if (!activeVoicePlayer) return;
  try {
    activeVoicePlayer.audio.pause();
  } catch {
    // Ignore pause errors on detached audio.
  }
  activeVoicePlayer.resetUI();
  activeVoicePlayer = null;
}

function createVoiceBubble(voiceData) {
  const wrap = document.createElement('div');
  wrap.className = 'voice-bubble';

  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'voice-play-btn';
  setPlayIconAndLabel(playBtn, false);

  const trackWrap = document.createElement('div');
  trackWrap.className = 'voice-track-wrap';

  const seek = document.createElement('input');
  seek.type = 'range';
  seek.className = 'voice-seek';
  seek.min = '0';
  seek.max = '100';
  seek.value = '0';
  seek.setAttribute('aria-label', 'Posuvník hlasovej správy');

  const metaRow = document.createElement('div');
  metaRow.className = 'voice-meta-row';
  const kindLabel = document.createElement('span');
  kindLabel.textContent = 'Hlasová správa';
  const durationEl = document.createElement('span');
  durationEl.className = 'voice-duration tabular-nums';
  durationEl.textContent = formatVoiceDuration(voiceData.duration_sec);
  metaRow.append(kindLabel, durationEl);

  trackWrap.append(seek, metaRow);
  wrap.append(playBtn, trackWrap);

  let audio = null;
  const getTotalDuration = () =>
    Number.isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : voiceData.duration_sec;

  const resetUI = () => {
    setPlayIconAndLabel(playBtn, false);
    seek.value = '0';
    durationEl.textContent = formatVoiceDuration(voiceData.duration_sec);
  };

  function ensureAudio() {
    if (audio) return audio;
    audio = new Audio(voiceData.audio_data_url);
    audio.preload = 'metadata';
    audio.addEventListener('timeupdate', () => {
      const total = getTotalDuration();
      if (total > 0) {
        seek.value = String(Math.min(100, Math.round((audio.currentTime / total) * 100)));
      }
      durationEl.textContent = formatVoiceDuration(audio.currentTime);
    });
    audio.addEventListener('ended', () => {
      if (activeVoicePlayer?.audio === audio) activeVoicePlayer = null;
      audio.currentTime = 0;
      resetUI();
    });
    audio.addEventListener('error', () => {
      if (activeVoicePlayer?.audio === audio) activeVoicePlayer = null;
      resetUI();
      showError(chatError, new Error('Hlasovú správu sa nepodarilo prehrať.'));
    });
    return audio;
  }

  playBtn.addEventListener('click', async () => {
    const player = ensureAudio();
    if (!player.paused) {
      player.pause();
      setPlayIconAndLabel(playBtn, false);
      if (activeVoicePlayer?.audio === player) activeVoicePlayer = null;
      return;
    }
    if (activeVoicePlayer && activeVoicePlayer.audio !== player) {
      stopActiveVoicePlayer();
    }
    try {
      await player.play();
      setPlayIconAndLabel(playBtn, true);
      activeVoicePlayer = { audio: player, resetUI };
    } catch {
      resetUI();
      showError(chatError, new Error('Hlasovú správu sa nepodarilo prehrať.'));
    }
  });

  seek.addEventListener('input', () => {
    const player = ensureAudio();
    const total = getTotalDuration();
    if (total > 0) {
      player.currentTime = (Number(seek.value) / 100) * total;
      durationEl.textContent = formatVoiceDuration(player.currentTime);
    }
  });

  return wrap;
}

function setPlayIconAndLabel(buttonEl, playing) {
  setVoicePlayIcon(buttonEl, playing);
}

async function transcribeVoiceToCalm(blob, version) {
  if (!currentCase || !currentUser || version !== caseVersion) return;
  voiceSending = true;
  showNotice('Prepisujem hlas do pokojného textu (zvuk sa neodosiela)…');
  try {
    if (isDemoMode) {
      const sample = 'Cítim sa teraz pod veľkým tlakom a potrebujem, aby sme sa na tom dohodli pokojne krok za krokom.';
      messageInput.value = sample;
      autoSizeMessageInput();
      updateToneCompass();
      closeCoach();
      messageInput.focus();
      showNotice('Hlas bol prepísaný na pokojný text (ukážka) — zvuková nahrávka nebola odoslaná.');
      return;
    }
    const dataUrl = await blobToDataUrl(blob);
    if (dataUrl.length > MAX_VOICE_DATA_URL_LENGTH) {
      throw new Error('Hlasová nahrávka je na prepis príliš dlhá (max ~35 sekúnd).');
    }
    const res = await supabase.voiceToCalmText({
      audioDataUrl: dataUrl,
      title: currentCase?.title || '',
    });
    if (version !== caseVersion) return;
    messageInput.value = res.text;
    autoSizeMessageInput();
    updateToneCompass();
    if (res.crisis || detectClientCrisisSignal(res.text).triggered) {
      showInlineCrisisBanner();
    }
    messageInput.focus();
    showNotice('Hlas bol prepísaný na pokojný text — zvuková nahrávka nebola odoslaná.');
  } catch (error) {
    if (version === caseVersion) showError(chatError, error);
  } finally {
    voiceSending = false;
  }
}

function stopVoiceHardware() {
  clearInterval(voiceTimerInterval);
  voiceTimerInterval = undefined;
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore track cleanup errors.
      }
    });
    mediaStream = null;
  }
  const recBar = $('#voice-recorder-bar');
  const msgForm = $('#message-form');
  const sendBtn = $('#voice-send-button');
  const calmBtn = $('#voice-calm-button');
  const cancelBtn = $('#voice-cancel-button');
  const timerEl = $('#voice-timer');
  if (recBar) recBar.hidden = true;
  if (msgForm) msgForm.hidden = false;
  if (sendBtn) {
    sendBtn.disabled = false;
    sendBtn.textContent = 'Odoslať';
  }
  if (calmBtn) {
    calmBtn.disabled = false;
    calmBtn.textContent = '✨ Prepísať pokojne';
  }
  if (cancelBtn) cancelBtn.disabled = false;
  if (timerEl) timerEl.textContent = '0:00';
}

function cancelVoiceRecording() {
  voiceAction = 'cancel';
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try {
      mediaRecorder.stop();
    } catch {
      mediaRecorder = null;
      voiceChunks = [];
      stopVoiceHardware();
    }
  } else {
    mediaRecorder = null;
    voiceChunks = [];
    stopVoiceHardware();
  }
}

async function sendVoiceRecording(blob, actualMime, durationSec, version) {
  if (!currentCase || !currentUser || version !== caseVersion) return;
  voiceSending = true;
  try {
    const dataUrl = await blobToDataUrl(blob);
    if (dataUrl.length > MAX_VOICE_DATA_URL_LENGTH) {
      throw new Error('Hlasová správa je príliš dlhá. Skús kratšiu nahrávku.');
    }
    const label = encodeVoiceLabel(durationSec);
    const { error } = await supabase.from('chat_messages').insert({
      case_id: currentCase.id,
      sender_id: currentUser.id,
      sender_name: currentParticipant || 'Účastník',
      message: label,
      structured_data: {
        kind: 'voice',
        audio_data_url: dataUrl,
        duration_sec: durationSec,
        mime_type: actualMime || 'audio/webm',
      },
    });
    if (error) throw error;
    void notifyCasePush(currentCase.id, currentParticipant || 'Účastník', label);
    if (version !== caseVersion) return;
    await Promise.all([loadCaseData(currentCase.id, version), refreshCase()]);
  } catch (error) {
    if (version === caseVersion) showError(chatError, error);
  } finally {
    voiceSending = false;
  }
}

async function startVoiceRecording() {
  if (!currentCase || !currentUser || voiceSending || mediaRecorder) return;
  clearMessage(chatError);
  clearMessage(chatNotice);
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    showError(chatError, new Error('Tento prehliadač alebo zariadenie nepodporuje nahrávanie zvuku.'));
    return;
  }

  const version = caseVersion;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    showError(
      chatError,
      new Error('Nepodarilo sa získať prístup k mikrofónu. Povoľ mikrofón v nastaveniach.'),
    );
    return;
  }
  if (version !== caseVersion) {
    stream.getTracks().forEach((t) => t.stop());
    return;
  }

  mediaStream = stream;
  voiceChunks = [];
  voiceAction = 'cancel';
  const preferredMime = pickSupportedAudioMimeType();
  try {
    mediaRecorder = new MediaRecorder(stream, {
      ...(preferredMime ? { mimeType: preferredMime } : {}),
      audioBitsPerSecond: 16000,
    });
  } catch {
    try {
      mediaRecorder = new MediaRecorder(stream);
    } catch {
      stopVoiceHardware();
      showError(chatError, new Error('Nahrávanie hlasovej správy nie je na tomto zariadení dostupné.'));
      return;
    }
  }

  const recorder = mediaRecorder;
  const recordedMime = recorder.mimeType || preferredMime || 'audio/webm';
  voiceStartedAt = Date.now();

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) voiceChunks.push(event.data);
  };
  recorder.onstop = () => {
    const actionMode = voiceAction;
    const chunks = [...voiceChunks];
    const durationSec = Math.max(
      1,
      Math.min(MAX_VOICE_SECONDS, Math.round((Date.now() - voiceStartedAt) / 1000)),
    );
    mediaRecorder = null;
    voiceChunks = [];
    stopVoiceHardware();

    if (version !== caseVersion || chunks.length === 0) return;
    const blob = new Blob(chunks, { type: recordedMime });
    if (actionMode === 'send') {
      void sendVoiceRecording(blob, recordedMime, durationSec, version);
    } else if (actionMode === 'calm_text') {
      void transcribeVoiceToCalm(blob, version);
    }
  };

  recorder.start(250);
  const recBar = $('#voice-recorder-bar');
  const msgForm = $('#message-form');
  const timerEl = $('#voice-timer');
  if (msgForm) msgForm.hidden = true;
  if (recBar) recBar.hidden = false;
  if (timerEl) timerEl.textContent = '0:00';

  voiceTimerInterval = setInterval(() => {
    const elapsedSec = Math.max(0, Math.floor((Date.now() - voiceStartedAt) / 1000));
    if (timerEl) timerEl.textContent = formatVoiceDuration(elapsedSec);
    if (elapsedSec >= MAX_VOICE_SECONDS) {
      finishVoiceRecording(true);
    }
  }, 250);
}

function finishVoiceRecording(mode) {
  if (!mediaRecorder || mediaRecorder.state === 'inactive') {
    stopVoiceHardware();
    mediaRecorder = null;
    return;
  }
  const normalized = mode === true ? 'send' : mode === false ? 'cancel' : String(mode || 'cancel');
  voiceAction = normalized;
  if (normalized === 'send' || normalized === 'calm_text') {
    const sendBtn = $('#voice-send-button');
    const calmBtn = $('#voice-calm-button');
    const cancelBtn = $('#voice-cancel-button');
    if (sendBtn) {
      sendBtn.disabled = true;
      if (normalized === 'send') sendBtn.textContent = 'Odosielam…';
    }
    if (calmBtn) {
      calmBtn.disabled = true;
      if (normalized === 'calm_text') calmBtn.textContent = 'Prepisujem…';
    }
    if (cancelBtn) cancelBtn.disabled = true;
  }
  mediaRecorder.stop();
}

$('#voice-button')?.addEventListener('click', () => {
  void startVoiceRecording();
});

$('#voice-cancel-button')?.addEventListener('click', () => {
  finishVoiceRecording('cancel');
});

$('#voice-calm-button')?.addEventListener('click', () => {
  finishVoiceRecording('calm_text');
});

$('#voice-send-button')?.addEventListener('click', () => {
  finishVoiceRecording('send');
});

document.querySelectorAll('.starter-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const text = chip.dataset.starter || '';
    if (!text) return;
    messageInput.value = text;
    messageInput.dispatchEvent(new Event('input'));
    messageInput.focus();
    messageInput.setSelectionRange(text.length, text.length);
  });
});

function syncModeBarUI() {
  const selected = modeSelect.value;
  document.querySelectorAll('#mediator-mode-bar .mode-chip[data-mode]').forEach((chip) => {
    const active = chip.dataset.mode === selected;
    chip.classList.toggle('is-active', active);
    chip.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('.mediator-mode-option[data-mode]').forEach((option) => {
    const active = option.dataset.mode === selected;
    option.classList.toggle('is-active', active);
    option.setAttribute('aria-checked', String(active));
  });
}

modeSelect.addEventListener('change', syncModeBarUI);
document.querySelectorAll('#mediator-mode-bar .mode-chip[data-mode]').forEach((chip) => {
  chip.addEventListener('click', () => {
    const mode = chip.dataset.mode || 'auto';
    modeSelect.value = modeSelect.value === mode ? 'auto' : mode;
    syncModeBarUI();
    showNotice(
      modeSelect.value === 'auto'
        ? 'Režim AI mediátora: Automaticky.'
        : `Zvolený režim AI mediátora: ${chip.textContent?.trim()}. Klikni na „Zavolať mediátora“.`,
    );
  });
});

function setCoachTab(tab) {
  const isConsult = tab === 'consult';
  const consultTab = $('#coach-tab-consult');
  const agreementsTab = $('#coach-tab-agreements');
  const consultPane = $('#coach-consult-pane');
  const agreementsPane = $('#coach-agreements-pane');
  if (!consultTab || !agreementsTab || !consultPane || !agreementsPane) return;
  consultTab.classList.toggle('is-active', isConsult);
  consultTab.setAttribute('aria-selected', String(isConsult));
  agreementsTab.classList.toggle('is-active', !isConsult);
  agreementsTab.setAttribute('aria-selected', String(!isConsult));
  consultPane.hidden = !isConsult;
  agreementsPane.hidden = isConsult;
  if (!isConsult) renderCoachAgreements();
}

function renderCoachAgreements() {
  const listEl = $('#coach-agreements-list');
  const pinnedEl = $('#coach-pinned-agreement');
  const pinnedTitle = $('#coach-pinned-agreement-title');
  const pinnedStatus = $('#coach-pinned-agreement-status');
  if (!listEl || !pinnedEl || !pinnedTitle || !pinnedStatus) return;

  const statusLabels = {
    pending: 'Čaká na potvrdenie',
    accepted: 'Potvrdené',
    rejected: 'Odmietnuté',
  };
  const all = [...agreements.values()];
  listEl.replaceChildren();
  if (!all.length) {
    const empty = document.createElement('p');
    empty.className = 'privacy-note';
    empty.textContent = 'Zatiaľ nie sú navrhnuté žiadne dohody. Môžeš navrhnúť vlastnú alebo požiadať AI Mediátora v režime Dohoda.';
    listEl.append(empty);
    pinnedEl.hidden = true;
    return;
  }

  all.forEach((ag, idx) => {
    const card = document.createElement('div');
    card.className = 'coach-agreement-item';
    const firstLine = (ag.proposal_text || '').split(/\r?\n/)[0]?.trim() || 'Návrh dohody';
    const title = document.createElement('strong');
    title.textContent = `Dohoda #${idx + 1}: ${firstLine}`;
    const meta = document.createElement('span');
    meta.textContent = `${statusLabels[ag.status] || ag.status} · Súhlasili: ${(ag.accepted_by || []).join(', ') || 'nikto zatiaľ'}`;
    card.append(title, meta);
    listEl.append(card);
  });

  const accepted = all.filter((ag) => ag.status === 'accepted');
  const featured = accepted[accepted.length - 1] || all[all.length - 1];
  const featuredIdx = all.indexOf(featured) + 1;
  const featuredLine = (featured.proposal_text || '').split(/\r?\n/)[0]?.trim() || 'Návrh dohody';
  pinnedTitle.textContent = `Dohoda #${featuredIdx}: ${featuredLine}`;
  pinnedStatus.textContent = `(${statusLabels[featured.status] || featured.status})`;
  pinnedEl.hidden = false;
}

function openCoachDrawer({ tab = 'consult' } = {}) {
  if (!currentCase) return;
  coachDrawer.hidden = false;
  setCoachTab(tab);
  renderCoachAgreements();
  const draft = messageInput.value.trim();
  const draftBubble = $('#coach-draft-bubble');
  const draftText = $('#coach-draft-text');
  if (draft && draftBubble && draftText) {
    draftText.textContent = draft;
    draftBubble.hidden = false;
  }
}

async function runPrivateCoach(draftTextInput, mode = 'reframe') {
  if (!currentCase || coachInFlight || Date.now() < coachCooldownUntil) return;
  const draft = String(draftTextInput || '').trim();
  if (!draft) {
    openCoachDrawer({ tab: 'consult' });
    $('#coach-direct-input')?.focus();
    return;
  }
  const version = caseVersion;
  coachInFlight = true;
  updateCooldownUI();
  clearMessage(chatError);
  openCoachDrawer({ tab: 'consult' });
  const draftBubble = $('#coach-draft-bubble');
  const draftTextEl = $('#coach-draft-text');
  if (draftBubble && draftTextEl) {
    draftTextEl.textContent = draft;
    draftBubble.hidden = false;
  }
  coachUse.hidden = true;
  coachSuggestion = '';
  if (!isDemoMode) coachResult.textContent = 'Kouč premýšľa nad vašou správou…';
  try {
    if (isDemoMode) {
      coachSuggestion = softenDemoDraft(draft);
      coachResult.textContent = `Pokojnejší návrh (ukážka):\n\n${coachSuggestion}`;
      coachUse.hidden = !coachSuggestion;
      return;
    }
    const data = await invokeMediator({
      caseId: currentCase.id,
      action: 'private_coach',
      mode,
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
      coachResult.textContent = 'Kouč momentálne neodpovedal. Skús to znova o chvíľu.';
      showError(chatError, error);
    }
  } finally {
    coachInFlight = false;
    updateCooldownUI();
  }
}

$('#coach-button').addEventListener('click', () => {
  const draft = messageInput.value.trim();
  if (draft) void runPrivateCoach(draft, 'reframe');
  else {
    openCoachDrawer({ tab: 'consult' });
    $('#coach-direct-input')?.focus();
  }
});

$('#mode-bar-coach-button')?.addEventListener('click', () => {
  const draft = messageInput.value.trim();
  if (draft) void runPrivateCoach(draft, 'reframe');
  else {
    openCoachDrawer({ tab: 'consult' });
    $('#coach-direct-input')?.focus();
  }
});

$('#crisis-card-button')?.addEventListener('click', () => {
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  showInlineCrisisBanner();
});

$('#scene-mediator-node')?.addEventListener('click', () => {
  void mediate();
});

$('#header-back-button')?.addEventListener('click', () => {
  void closeCase().catch((error) => showError(loginError, error));
});

$('#coach-tab-consult')?.addEventListener('click', () => setCoachTab('consult'));
$('#coach-tab-agreements')?.addEventListener('click', () => setCoachTab('agreements'));

$('#coach-direct-form')?.addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('#coach-direct-input');
  const question = input?.value.trim() || '';
  if (!question) return;
  input.value = '';
  void runPrivateCoach(question, 'reframe');
});

$('#coach-quick-reframe')?.addEventListener('click', () => {
  const draft = messageInput.value.trim() || $('#coach-draft-text')?.textContent?.trim() || '';
  if (!draft) {
    $('#coach-direct-input')?.focus();
    showNotice('Napíš návrh správy do poľa a kouč ti ju pokojne preformuluje.');
    return;
  }
  void runPrivateCoach(draft, 'reframe');
});

$('#coach-quick-calm')?.addEventListener('click', () => {
  const draft =
    messageInput.value.trim() ||
    $('#coach-draft-text')?.textContent?.trim() ||
    'Cítim veľké napätie a nechcem vybuchnúť. Ako môžem pokojne spomaliť tento rozhovor?';
  void runPrivateCoach(draft, 'facilitate');
});

$('#coach-quick-invite')?.addEventListener('click', () => {
  const inviteCard = $('#coach-invite-card');
  const inviteTextEl = $('#coach-invite-text');
  const whatsappLink = $('#coach-invite-whatsapp');
  if (!inviteCard || !inviteTextEl || !currentCase) return;
  const rawSummary = messageInput.value.trim() || $('#coach-direct-input')?.value.trim() || '';
  const warmText = buildWarmInviteMessage({
    title: currentCase.title,
    inviterName: currentParticipant || '',
    situationSummary: rawSummary,
    shareUrl: isDemoMode ? '' : currentShareUrl(),
  });
  inviteTextEl.value = warmText;
  if (whatsappLink) {
    whatsappLink.href = `https://wa.me/?text=${encodeURIComponent(warmText)}`;
  }
  inviteCard.hidden = false;
  inviteTextEl.focus();
});

$('#coach-invite-text')?.addEventListener('input', () => {
  const whatsappLink = $('#coach-invite-whatsapp');
  const text = $('#coach-invite-text')?.value || '';
  if (whatsappLink) {
    whatsappLink.href = `https://wa.me/?text=${encodeURIComponent(text)}`;
  }
});

$('#coach-invite-copy')?.addEventListener('click', async () => {
  const text = $('#coach-invite-text')?.value?.trim() || '';
  if (!text) return;
  const copied = await writeClipboardText(text);
  if (copied) {
    const btn = $('#coach-invite-copy');
    if (btn) {
      btn.textContent = 'Skopírované ✓';
      setTimeout(() => {
        if (btn) btn.textContent = 'Skopírovať pozvánku';
      }, 2000);
    }
  } else {
    showNotice('Skopírujte text pozvánky manuálne.');
  }
});

$('#coach-quick-steelman')?.addEventListener('click', () => {
  const recentOther = [...messages.values()]
    .filter(
      (m) =>
        m &&
        !m.is_mediator &&
        m.message_type === 'chat' &&
        m.sender_name &&
        m.sender_name !== currentParticipant,
    )
    .sort((a, b) => Number(a.id) - Number(b.id))
    .pop();
  const snippet = recentOther?.message
    ? String(describeStickerMessage(recentOther.message)).replace(/\s+/g, ' ').trim().slice(0, 90)
    : 'to, čo si práve spomenul/a';
  const partnerLabel = recentOther?.sender_name ? ` (${recentOther.sender_name})` : '';
  const template = `Ak ti dobre rozumiem${partnerLabel}, je pre teba teraz dôležité: „${snippet}“ — pochopil/a som tvoj pohľad správne?`;
  messageInput.value = template;
  autoSizeMessageInput();
  updateToneCompass();
  closeCoach();
  messageInput.focus();
});

$('#coach-quick-agreements')?.addEventListener('click', () => setCoachTab('agreements'));
$('#coach-new-agreement-trigger')?.addEventListener('click', () => {
  closeCoach();
  $('#propose-agreement-button')?.click();
});
$('#coach-export-trigger')?.addEventListener('click', () => {
  closeCoach();
  $('#export-button')?.click();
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
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  const opening = memoryPanel.hidden;
  memoryPanel.hidden = !opening;
  memoryButton.setAttribute('aria-expanded', String(opening));
  if (opening) renderMemoryPanel();
});
$('#memory-close').addEventListener('click', closeMemoryPanel);
$('#memory-tab-overview')?.addEventListener('click', () => setMemoryTab('overview'));
$('#memory-tab-agreements')?.addEventListener('click', () => setMemoryTab('agreements'));
$('#memory-new-agreement-btn')?.addEventListener('click', () => {
  closeMemoryPanel();
  $('#propose-agreement-button')?.click();
});
$('#memory-export-png-btn')?.addEventListener('click', () => {
  closeMemoryPanel();
  void downloadAgreementPng().catch((err) => showError(chatError, err));
});

/* Custom Agreement Proposal */
$('#propose-agreement-button').addEventListener('click', () => {
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  closeAttachMenu();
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
    if (isDemoMode) {
      proposeDemoAgreement(text);
      agreementDialog.close();
      showNotice('Váš návrh dohody bol pridaný na spoločné hlasovanie.');
      return;
    }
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

async function refreshOneTimeInviteToken(caseId, caseCode, title) {
  if (!caseId || !caseCode || isDemoMode || typeof supabase.requestInviteToken !== 'function') {
    return '';
  }
  if (currentInviteToken) return currentInviteToken;
  if (inviteTokenFetchInFlight) return inviteTokenFetchInFlight;
  inviteTokenFetchInFlight = (async () => {
    try {
      const res = await supabase.requestInviteToken({ caseId, caseCode, title });
      if (res?.token && currentCase?.id === caseId) {
        currentInviteToken = res.token;
        syncInlineShareBar();
        if (inviteDialog.open && !$('#invite-share-section').hidden) {
          const shareUrl = currentShareUrl(casePassword);
          $('#invite-link-input').value = shareUrl;
          const inviteWaLink = $('#invite-whatsapp-share');
          if (inviteWaLink) inviteWaLink.href = buildWhatsAppShareUrl(shareUrl);
        }
        return currentInviteToken;
      }
    } catch {
      // Silently fall back to hash password invite link when offline or server not yet updated.
    } finally {
      inviteTokenFetchInFlight = null;
    }
    return '';
  })();
  return inviteTokenFetchInFlight;
}

function currentShareUrl(password) {
  if (!currentCase) return '';
  const base = resolvePublicShareBase(window.location.origin, window.location.pathname, {
    publicBaseUrl: import.meta.env?.VITE_PUBLIC_APP_URL,
  });
  const e2eeKey = loadRoomE2eeKey(currentCase.id);
  return buildInviteUrl(base.origin, base.pathname, currentCase.case_code, password, {
    title: currentCase.title,
    inviter: currentParticipant,
    ...(currentInviteToken ? { token: currentInviteToken } : {}),
    ...(e2eeKey ? { e2eeKey } : {}),
  });
}

async function ensureFreshShareUrl(password) {
  if (!currentCase) return '';
  if (!currentInviteToken && !isDemoMode) {
    await refreshOneTimeInviteToken(currentCase.id, currentCase.case_code, currentCase.title);
  }
  return currentShareUrl(password);
}

function showInviteStatus(message) {
  const statusEl = $('#invite-copied-status');
  statusEl.textContent = message;
  statusEl.hidden = false;
}

function buildWhatsAppShareUrl(url) {
  const title = currentCase?.title || 'súkromný rozhovor';
  const text = `Ahoj, poďme sa porozprávať v Mediačnom priestore (${title}) — stačí kliknúť na tento odkaz: ${url}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

function renderShareLinkView(password) {
  if (!currentCase) return;
  casePassword = password;
  if (currentParticipant) saveRecentCase(currentCase, currentParticipant, password);
  const shareUrl = currentShareUrl(password);
  $('#invite-form').hidden = true;
  $('#invite-share-section').hidden = false;
  $('#invite-link-input').value = shareUrl;
  const inviteWaLink = $('#invite-whatsapp-share');
  if (inviteWaLink) inviteWaLink.href = buildWhatsAppShareUrl(shareUrl);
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
  const joinedCount = getActiveParticipants().length;
  const shouldShow = Boolean(
    currentCase &&
      casePassword &&
      !shareBarDismissed &&
      shareBarPinnedOpen,
  );
  bar.hidden = !shouldShow;
  if (!shouldShow) return;
  const headingEl = bar.querySelector('.inline-share-copy strong');
  if (headingEl) {
    headingEl.textContent = joinedCount <= 1 ? 'Pozvi druhú stranu' : 'Pozvi ďalšieho účastníka';
  }
  const shareUrl = currentShareUrl(casePassword);
  const urlInput = $('#inline-share-url');
  if (urlInput) urlInput.value = shareUrl;
  const waLink = $('#inline-whatsapp-share');
  if (waLink) waLink.href = buildWhatsAppShareUrl(shareUrl);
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
  const url = await ensureFreshShareUrl(casePassword);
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
  recordInviteSent();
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
  if (isDemoMode) {
    if (!casePassword) casePassword = 'ukazka';
    openInviteDialog();
    showNotice('V ukážke je odkaz len na skúšku — neotvorí skutočný rozhovor.');
    return;
  }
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
$('#chat-empty-share-btn')?.addEventListener('click', handleInviteAction);

$('#new-messages-pill')?.addEventListener('click', () => {
  unreadBelowCount = 0;
  const pill = $('#new-messages-pill');
  if (pill) pill.hidden = true;
  messagesElement.scrollTo({ top: messagesElement.scrollHeight, behavior: 'smooth' });
});

messagesElement?.addEventListener('scroll', () => {
  const nearBottom = messagesElement.scrollHeight - messagesElement.scrollTop - messagesElement.clientHeight < 120;
  if (nearBottom && unreadBelowCount > 0) {
    unreadBelowCount = 0;
    const pill = $('#new-messages-pill');
    if (pill) pill.hidden = true;
  }
});

const bridgeStepsBtn = $('#scene-bridge-steps');
if (bridgeStepsBtn) {
  bridgeStepsBtn.addEventListener('click', () => {
    memoryButton?.click();
  });
  bridgeStepsBtn.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      memoryButton?.click();
    }
  });
}

function triggerHeaderInvite() {
  if (shareBarPinnedOpen && !shareBarDismissed && !$('#inline-share-bar')?.hidden) {
    shareBarPinnedOpen = false;
    syncInlineShareBar();
    return;
  }
  handleInviteAction();
}

$('#header-invite-button').addEventListener('click', triggerHeaderInvite);
$('#menu-invite-button')?.addEventListener('click', () => {
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  triggerHeaderInvite();
});
$('#scene-seat-other')?.addEventListener('click', () => {
  if (currentCase && $('#scene-seat-other')?.classList.contains('is-waiting')) {
    handleInviteAction();
  }
});

$('#inline-share-url').addEventListener('click', (event) => {
  event.currentTarget.select();
});

$('#inline-copy-link').addEventListener('click', () => {
  void copyShareLinkQuick({ flashButton: $('#inline-copy-link') });
});

$('#inline-native-share').addEventListener('click', async () => {
  if (!currentCase || !casePassword || typeof navigator.share !== 'function') return;
  const url = await ensureFreshShareUrl(casePassword);
  try {
    await navigator.share({
      title: `Pozvánka: ${currentCase.title}`,
      text: `Pridaj sa do rozhovoru „${currentCase.title}“ cez tento odkaz:`,
      url,
    });
    recordInviteSent();
    showNotice('Pozvánka bola odoslaná.');
  } catch (error) {
    if (error?.name !== 'AbortError') {
      void copyShareLinkQuick({ flashButton: $('#inline-copy-link') });
    }
  }
});

$('#inline-whatsapp-share')?.addEventListener('click', () => {
  recordInviteSent();
});

$('#invite-whatsapp-share')?.addEventListener('click', () => {
  recordInviteSent();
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
  renderSceneStage();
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

$('#copy-code-icon-btn')?.addEventListener('click', async () => {
  if (!currentCase?.case_code) return;
  const copied = await writeClipboardText(currentCase.case_code);
  const btn = $('#copy-code-icon-btn');
  if (copied) {
    if (btn) {
      btn.dataset.copied = 'true';
      setTimeout(() => {
        if (btn) delete btn.dataset.copied;
      }, 1600);
    }
    showNotice(`Kód miestnosti ${currentCase.case_code} bol skopírovaný.`);
  } else {
    showNotice(`Kód miestnosti: ${currentCase.case_code}`);
  }
});

$('#active-blind-open')?.addEventListener('click', () => {
  $('#blind-sync-button')?.click();
});

$('#invite-link-input').addEventListener('click', (event) => {
  event.currentTarget.select();
});

$('#invite-copy-link').addEventListener('click', async () => {
  if (!currentCase || !casePassword) return;
  const url = await ensureFreshShareUrl(casePassword);
  const copied = await writeClipboardText(url);
  if (copied) {
    recordInviteSent();
    showInviteStatus('Zdieľací odkaz bol skopírovaný do schránky.');
    showNotice('Zdieľací odkaz na pozvánku bol skopírovaný.');
  } else {
    $('#invite-link-input').select();
    showInviteStatus('Označili sme odkaz vyššie — skopírujte ho pomocou Ctrl+C / Cmd+C.');
  }
});

$('#invite-copy-details').addEventListener('click', async () => {
  if (!currentCase || !casePassword) return;
  const url = await ensureFreshShareUrl(casePassword);
  const inviteText = `Pozvánka do mediačného prípadu „${currentCase.title}“\nZdieľací odkaz: ${url}\nKód prípadu: ${currentCase.case_code}\nHeslo: ${casePassword}`;
  const copied = await writeClipboardText(inviteText);
  if (copied) {
    recordInviteSent();
    showInviteStatus('Text pozvánky s odkazom, kódom a heslom bol skopírovaný.');
    showNotice('Pozvánka s kódom a heslom bola skopírovaná.');
  } else {
    showInviteStatus(`Kód: ${currentCase.case_code} · Heslo: ${casePassword}`);
  }
});

$('#invite-native-share').addEventListener('click', async () => {
  if (!currentCase || !casePassword || typeof navigator.share !== 'function') return;
  const url = await ensureFreshShareUrl(casePassword);
  try {
    await navigator.share({
      title: `Pozvánka: ${currentCase.title}`,
      text: `Pridaj sa do mediačného rozhovoru „${currentCase.title}“ cez tento odkaz:`,
      url,
    });
    recordInviteSent();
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
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  pauseAnnounced = false;
  $('#timeout-notify').disabled = false;
  $('#timeout-notify').textContent = `Oznámiť: Potrebujem ${formatPauseMinutesSk(selectedPauseMinutes)} na vydýchnutie`;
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
    if (isDemoMode) {
      pushDemoMessage({
        message: formatPauseAnnouncement(currentParticipant || 'Lucia', selectedPauseMinutes),
      });
      pauseAnnounced = true;
      button.textContent = 'Prestávka bola oznámená';
      $('#timeout-hint').textContent = 'Ostatní účastníci v rozhovore vedia, že si dávate krátku pauzu.';
      renderMessages(String(demoNextMessageId));
      return;
    }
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

async function createMinutes(caseData, allMessages, confirmedAgreements) {
  const memory =
    caseData.case_memory && typeof caseData.case_memory === 'object' && !Array.isArray(caseData.case_memory)
      ? caseData.case_memory
      : {};
  const lines = [
    `# Zápisnica: ${markdownInline(caseData.title)}`,
    '',
    `**Kód prípadu:** ${markdownInline(caseData.case_code)}`,
    `**Dátum exportu:** ${markdownInline(new Date().toLocaleString('sk-SK'))}`,
    `**Účastníci:** ${(getActiveParticipants().length ? getActiveParticipants() : caseData.participants).map(markdownInline).join(', ')}`,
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
  for (let index = 0; index < confirmedAgreements.length; index += 1) {
    const agreement = confirmedAgreements[index];
    const sealHash = await computeAgreementSeal({
      caseCode: caseData.case_code || '',
      agreementId: agreement.id || '',
      proposalText: agreement.proposal_text || '',
      acceptedBy: agreement.accepted_by || [],
      createdAt: agreement.created_at || '',
    });
    lines.push(
      `### Dohoda ${index + 1}`,
      '',
      markdownQuote(agreement.proposal_text),
      '',
      `**Potvrdili:** ${agreement.accepted_by.map(markdownInline).join(', ')}`,
      `**Kryptografická pečať (SHA-256):** \`${sealHash}\``,
      '',
    );
  }
  lines.push('## História konverzácie', '');
  if (!allMessages.length) lines.push('Zatiaľ nie sú žiadne správy.', '');
  allMessages.forEach((message) => {
    const readableMessage = describeStickerMessage(message.message);
    lines.push(
      `### ${markdownInline(new Date(message.created_at).toLocaleString('sk-SK'))} · ${markdownInline(message.sender_name)}`,
      '',
      markdownQuote(readableMessage),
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
  lines.push(
    '## Protokol transparentnosti (EU AI Act, čl. 50)',
    '',
    '- Všetky vstupy asistované umelou inteligenciou sú v aplikácii viditeľne označené štítkom `AI Mediátor (AI · čl. 50)`.',
    '- Každú záväznú dohodu schválili výlučne ľudskí účastníci a jej znenie je chránené odtlačkom SHA-256.',
  );
  return lines.join('\n');
}

async function printMinutesAsPdf(caseData, allMessages, confirmedAgreements) {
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
      `Kód prípadu: ${caseData.case_code} · Dátum exportu: ${new Date().toLocaleString('sk-SK')} · Účastníci: ${(getActiveParticipants().length ? getActiveParticipants() : caseData.participants).join(', ')}`,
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
    for (let index = 0; index < confirmedAgreements.length; index += 1) {
      const ag = confirmedAgreements[index];
      const sealHash = await computeAgreementSeal({
        caseCode: caseData.case_code || '',
        agreementId: ag.id || '',
        proposalText: ag.proposal_text || '',
        acceptedBy: ag.accepted_by || [],
        createdAt: ag.created_at || '',
      });
      const box = el('div', undefined, 'entry');
      box.append(
        el('div', `Dohoda ${index + 1} · Potvrdili: ${ag.accepted_by.join(', ')}`, 'entry-head'),
        el('div', ag.proposal_text, 'entry-body'),
        el('p', `Kryptografická pečať (SHA-256): ${sealHash}`, 'meta'),
      );
      doc.body.append(box);
    }
  }

  doc.body.append(el('h2', 'História konverzácie'));
  if (!allMessages.length) {
    doc.body.append(el('p', 'Zatiaľ nie sú žiadne správy.'));
  } else {
    allMessages.forEach((msg) => {
      const box = el('div', undefined, 'entry');
      box.append(
        el('div', `${new Date(msg.created_at).toLocaleString('sk-SK')} · ${msg.sender_name}`, 'entry-head'),
        el('div', describeStickerMessage(msg.message), 'entry-body'),
      );
      doc.body.append(box);
    });
  }

  doc.body.append(
    el('h2', 'Protokol transparentnosti (EU AI Act, čl. 50)'),
    el(
      'p',
      'Všetky vstupy asistované umelou inteligenciou sú viditeľne označené štítkom AI Mediátor (AI · čl. 50). Každú dohodu schválili výlučne ľudskí účastníci.',
      'meta',
    ),
  );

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
    if (isDemoMode) {
      const caseData = demoExportCaseData();
      const allMessages = demoExportMessages();
      const confirmedAgreements = [...agreements.values()].filter((item) => item.status === 'accepted');
      exportDialog.close();
      if (format === 'pdf') {
        await printMinutesAsPdf(caseData, allMessages, confirmedAgreements);
        showNotice('Otvoril sa dialóg tlače — zvoľte „Uložiť ako PDF“.');
      } else {
        const minutes = await createMinutes(caseData, allMessages, confirmedAgreements);
        const url = URL.createObjectURL(new Blob([minutes], { type: 'text/markdown;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `Zapisnica-${caseData.case_code}.md`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showNotice('Zápisnica v Markdown formáte bola stiahnutá.');
      }
      return;
    }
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
      await printMinutesAsPdf(caseResponse.data, allMessages, confirmedAgreements);
      showNotice('Otvoril sa dialóg tlače — zvoľte „Uložiť ako PDF“.');
    } else {
      const minutes = await createMinutes(caseResponse.data, allMessages, confirmedAgreements);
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

async function downloadAgreementPng(agreement) {
  if (!currentCase) return;
  const target =
    agreement ||
    [...agreements.values()].filter((a) => a.status === 'accepted').pop() ||
    [...agreements.values()].pop();
  if (!target) {
    showNotice('Zatiaľ nie je dostupná žiadna dohoda na uloženie ako obrázok.');
    return;
  }
  const sealHash = await computeAgreementSeal({
    caseCode: currentCase.case_code || '',
    agreementId: target.id || '',
    proposalText: target.proposal_text || '',
    acceptedBy: target.accepted_by || [],
    createdAt: target.created_at || '',
  });
  const pngBlob = await renderAgreementCardPng({
    title: currentCase.title || 'Dohoda',
    caseCode: currentCase.case_code || '',
    proposalText: target.proposal_text || '',
    acceptedBy: target.accepted_by || [],
    sealHash,
    dateLabel: new Date(target.created_at || Date.now()).toLocaleDateString('sk-SK'),
  });
  const url = URL.createObjectURL(pngBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Dohoda-${currentCase.case_code || 'karta'}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  showNotice('Karta dohody (PNG) bola uložená.');
}

async function openClosureRitual(agreement) {
  const overlay = $('#closure-ritual-overlay');
  const summaryEl = $('#closure-ritual-summary');
  const sealEl = $('#closure-ritual-seal');
  if (!overlay || !agreement || !currentCase) return;
  activeClosureAgreement = agreement;
  if (summaryEl) {
    const firstLine = (agreement.proposal_text || '').split(/\r?\n/)[0]?.trim() || '';
    summaryEl.textContent = firstLine;
  }
  if (sealEl) {
    sealEl.textContent = '🔐 Pečatím dohodu (SHA-256)…';
    try {
      const hash = await computeAgreementSeal({
        caseCode: currentCase.case_code || '',
        agreementId: agreement.id || '',
        proposalText: agreement.proposal_text || '',
        acceptedBy: agreement.accepted_by || [],
        createdAt: agreement.created_at || '',
      });
      sealEl.textContent = `🔐 SHA-256: ${shortSealHash(hash)}`;
      sealEl.title = hash;
    } catch {
      sealEl.textContent = '';
    }
  }
  overlay.hidden = false;
}

$('#closure-save-png')?.addEventListener('click', () => {
  void downloadAgreementPng(activeClosureAgreement).catch((err) => showError(chatError, err));
});

$('#closure-export-pdf')?.addEventListener('click', () => {
  const overlay = $('#closure-ritual-overlay');
  if (overlay) overlay.hidden = true;
  void runExport('pdf');
});

$('#closure-close')?.addEventListener('click', () => {
  const overlay = $('#closure-ritual-overlay');
  if (overlay) overlay.hidden = true;
});

$('#export-button').addEventListener('click', () => {
  if (!currentCase) return;
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  exportDialog.showModal();
});
$('#export-png-button')?.addEventListener('click', () => {
  exportDialog.close();
  void downloadAgreementPng().catch((err) => showError(chatError, err));
});
$('#export-pdf-button').addEventListener('click', () => {
  void runExport('pdf');
});
$('#export-md-button').addEventListener('click', () => {
  void runExport('md');
});
$('#export-cancel').addEventListener('click', () => exportDialog.close());

/* TTL Auto-Delete Controls & Blind Sync (Kyvadlová diplomacia) */
async function updateCaseTtlDays(days) {
  if (!currentCase) return;
  const statusEl = $('#ttl-status-label');
  if (isDemoMode) {
    if (statusEl) statusEl.textContent = `🛡️ Auto-vymazanie (TTL): ${days} dní (ukážka)`;
    showNotice(`V ostrej miestnosti sa dáta po ${days} dňoch nezvratne vymažú.`);
    return;
  }
  try {
    await supabase.applyCaseTtl?.({
      caseId: currentCase.id,
      caseCode: currentCase.case_code,
      days,
    });
    if (statusEl) statusEl.textContent = `🛡️ Auto-vymazanie (TTL): ${days} dní`;
    showNotice(`Automatické vymazanie nastavené na ${days} dní.`);
  } catch (error) {
    showError(chatError, error);
  }
}

$('#ttl-7d-button')?.addEventListener('click', () => void updateCaseTtlDays(7));
$('#ttl-14d-button')?.addEventListener('click', () => void updateCaseTtlDays(14));

function renderBlindSynthesisCard(synthesis, topic) {
  const resultEl = $('#blind-sync-result');
  if (!resultEl) return;
  resultEl.replaceChildren();
  const title = document.createElement('h3');
  title.textContent = `Spoločná karta porozumenia · ${topic || 'Téma'}`;
  const cards = [
    { label: 'Kde sa zhodujete', text: synthesis.shared_ground, cls: 'is-shared' },
    { label: 'Jadro rozdielu', text: synthesis.core_difference, cls: 'is-diff' },
    { label: 'Prvý kompromis', text: synthesis.first_compromise, cls: 'is-compromise' },
  ];
  resultEl.append(title);
  for (const item of cards) {
    const box = document.createElement('div');
    box.className = `blind-sync-card ${item.cls}`;
    const strong = document.createElement('strong');
    strong.textContent = item.label;
    const p = document.createElement('p');
    p.textContent = item.text;
    box.append(strong, p);
    resultEl.append(box);
  }
  const shareBtn = document.createElement('button');
  shareBtn.type = 'button';
  shareBtn.className = 'button button-outline full-width';
  shareBtn.textContent = 'Pripnúť prvý kompromis do poľa správy';
  shareBtn.addEventListener('click', () => {
    messageInput.value = `K prvému kompromisu: ${synthesis.first_compromise}`;
    autoSizeMessageInput();
    updateToneCompass();
    blindSyncDialog?.close();
    messageInput.focus();
  });
  resultEl.append(shareBtn);
  resultEl.hidden = false;
}

$('#blind-sync-button')?.addEventListener('click', async () => {
  if (!currentCase || !blindSyncDialog) return;
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  clearMessage($('#blind-sync-error'));
  const statusEl = $('#blind-sync-status');
  const resultEl = $('#blind-sync-result');
  if (resultEl) resultEl.hidden = true;
  const topicInput = $('#blind-sync-topic');
  if (topicInput && !topicInput.value.trim()) {
    topicInput.value = currentCase.title || 'Spoločná téma';
  }
  if (statusEl) {
    statusEl.hidden = true;
    statusEl.textContent = '';
  }
  blindSyncDialog.showModal();
  if (!isDemoMode && typeof supabase.getBlindSyncState === 'function') {
    try {
      const state = await supabase.getBlindSyncState({ caseId: currentCase.id });
      if (state?.status === 'open') {
        blindRoundActive = true;
        syncActiveModeBanner();
        if (statusEl) {
          if (state.topic && topicInput) topicInput.value = state.topic;
          statusEl.textContent = state.selfSubmitted
            ? 'Tvoj pohľad je už odoslaný — čaká sa na druhú stranu.'
            : 'Druhá strana už odoslala svoj pohľad naslepo. Pridaj teraz svoj, aby sa odhalila spoločná karta.';
          statusEl.hidden = false;
        }
      }
    } catch {
      // Non-fatal state check.
    }
  }
});

$('#blind-sync-cancel')?.addEventListener('click', () => blindSyncDialog?.close());
$('#blind-sync-close-x')?.addEventListener('click', () => blindSyncDialog?.close());

$('#blind-sync-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!currentCase) return;
  const errorEl = $('#blind-sync-error');
  const statusEl = $('#blind-sync-status');
  const submitBtn = $('#blind-sync-submit');
  const topic = String($('#blind-sync-topic')?.value || currentCase.title || 'Spoločná téma').trim();
  const text = String($('#blind-sync-input')?.value || '').trim();
  clearMessage(errorEl);
  if (text.length < 3) {
    showError(errorEl, new Error('Napíšte aspoň pár slov k svojmu pohľadu.'));
    return;
  }
  submitBtn.disabled = true;
  submitBtn.textContent = 'Spracúvam naslepo…';
  try {
    if (isDemoMode) {
      const synthesis = {
        shared_ground: 'Obom záleží na tom, aby ste mali v tejto téme pokoj, predvídateľnosť a jasnú dohodu bez zbytočných výčitiek.',
        core_difference: 'Jedna strana potrebuje okamžitú istotu a plán, kým druhá potrebuje priestor a pocit, že nie je pod tlakom.',
        first_compromise: 'Skúste si nastaviť jedno konkrétne 15-minútové okno týždenne (napr. v nedeľu o 18:00), kde veci pokojne zladíte.',
      };
      renderBlindSynthesisCard(synthesis, topic);
      if (statusEl) {
        statusEl.textContent = '✓ Pohľady oboch strán boli spojené do spoločnej karty.';
        statusEl.hidden = false;
      }
      const id = ++demoNextMessageId;
      messages.set(String(id), {
        id,
        case_id: currentCase.id,
        sender_id: null,
        sender_name: 'AI Mediátor',
        message: `Spoločná karta naslepo (${topic}): ${synthesis.shared_ground}`,
        is_mediator: true,
        message_type: 'mediator',
        structured_data: {
          summary: `${synthesis.shared_ground}\nJadro rozdielu: ${synthesis.core_difference}`,
          pace_status: 'calm',
          detected_patterns: [],
          participant_perspectives: [],
          suggested_reframe: synthesis.first_compromise,
          agreement_proposal: null,
        },
        agreement_id: null,
        created_at: new Date().toISOString(),
      });
      renderMessages(String(id));
      return;
    }

    const res = await supabase.submitBlindSync({
      caseId: currentCase.id,
      topic,
      senderName: currentParticipant || 'Účastník',
      text,
    });
    if (!res.revealed) {
      blindRoundActive = true;
      syncActiveModeBanner();
      if (statusEl) {
        statusEl.textContent = '🔒 Tvoj pohľad je bezpečne uložený naslepo. Zobrazí sa spoločne, hneď ako odošle svoj pohľad aj druhá strana.';
        statusEl.hidden = false;
      }
      $('#blind-sync-input').value = '';
      showNotice('Pohľad do kola naslepo bol bezpečne uložený.');
      return;
    }

    blindRoundActive = false;
    syncActiveModeBanner();
    renderBlindSynthesisCard(res.synthesis, res.topic || topic);
    if (statusEl) {
      statusEl.textContent = '✓ Obe strany odoslali pohľad — spoločná karta porozumenia je pripravená.';
      statusEl.hidden = false;
    }
    $('#blind-sync-input').value = '';
  } catch (error) {
    showError(errorEl, error);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Odoslať pohľad naslepo';
  }
});

/* VisualViewport stability & Hierarchical Back Button */
function syncVisualViewportHeight() {
  if (!window.visualViewport) return;
  document.documentElement.style.setProperty('--vv-height', `${Math.round(window.visualViewport.height)}px`);
}
if (typeof window !== 'undefined' && window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncVisualViewportHeight);
  syncVisualViewportHeight();
}

function closeTopChatLayer() {
  for (const dialog of [inviteDialog, agreementDialog, exportDialog, deleteDialog, analyzeDialog, blindSyncDialog, imagePreviewDialog]) {
    if (dialog?.open) {
      dialog.close();
      return true;
    }
  }
  const closureOverlay = $('#closure-ritual-overlay');
  if (closureOverlay && !closureOverlay.hidden) {
    closureOverlay.hidden = true;
    return true;
  }
  if (!timeoutOverlay.hidden) {
    closeTimeout();
    return true;
  }
  if (!coachDrawer.hidden) {
    closeCoach();
    return true;
  }
  const modePopover = $('#mediator-mode-popover');
  if (modePopover && !modePopover.hidden) {
    setMediatorModePopoverOpen(false);
    return true;
  }
  if (headerMoreToggle.getAttribute('aria-expanded') === 'true') {
    headerMoreToggle.setAttribute('aria-expanded', 'false');
    return true;
  }
  if (topicInfoOpen) {
    setTopicInfoOpen(false);
    return true;
  }
  if (!memoryPanel.hidden) {
    closeMemoryPanel();
    return true;
  }
  if (currentCase) {
    void closeCase();
    return true;
  }
  return false;
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !chatView.hidden) {
    const activeDialogOpen = [inviteDialog, agreementDialog, exportDialog, deleteDialog, analyzeDialog, blindSyncDialog, imagePreviewDialog].some((d) => d?.open);
    if (!activeDialogOpen) closeTopChatLayer();
  }
});

if (typeof window !== 'undefined' && window.Capacitor?.Plugins?.App?.addListener) {
  window.Capacitor.Plugins.App.addListener('backButton', ({ canGoBack }) => {
    if (closeTopChatLayer()) return;
    if (!canGoBack && typeof window.Capacitor.Plugins.App.exitApp === 'function') {
      window.Capacitor.Plugins.App.exitApp();
    }
  });
}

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
    if (isDemoMode) {
      deleteDialog.close();
      await closeCase();
      showError(loginError, new Error('Ukážkový rozhovor bol ukončený. Nič sa neukladalo.'));
      return;
    }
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

/* Classic vs PRO Mode, Perimeter Stickers, Sticker Picker & Copied Conversation Analyzer */
function updateRoomSubtitle() {
  const countEl = $('#room-participant-count');
  if (!countEl || !currentCase) return;
  const joinedCount = getActiveParticipants().length;
  let inviteTarget = loadInviteTarget(currentCase.id);
  if (inviteTarget && joinedCount >= inviteTarget) {
    clearInviteTarget(currentCase.id);
    inviteTarget = null;
  }
  const status = computeRoomParticipantStatus({ joinedCount, inviteTarget });
  countEl.textContent = status.countLabel;
  const badge = $('#room-invited-badge');
  if (badge) {
    badge.hidden = !status.hasPendingInvite;
    badge.title = status.invitedTitle;
    badge.setAttribute('aria-label', status.invitedTitle);
  }
  const headerInviteBtn = $('#header-invite-button');
  if (headerInviteBtn) {
    headerInviteBtn.hidden = joinedCount >= 2 || !status.canInviteMore;
  }
  const menuInviteBtn = $('#menu-invite-button');
  if (menuInviteBtn) {
    menuInviteBtn.hidden = !status.canInviteMore;
  }
  renderSceneStage();
}

function applyProMode(enabled, { announce = false } = {}) {
  proModeEnabled = Boolean(enabled);
  chatView.dataset.pro = String(proModeEnabled);
  safeStorageSet(localStorage, proModeStorageKey, proModeEnabled ? '1' : '0');
  const toggleBtn = $('#pro-mode-toggle');
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-pressed', String(proModeEnabled));
    const label = toggleBtn.querySelector('.pro-toggle-label');
    if (label) {
      label.textContent = proModeEnabled ? '✨ Lišta 4 fáz: Zap' : '✨ Lišta 4 fáz: Vyp';
    }
  }
  const profileProToggle = $('#profile-pro-toggle');
  if (profileProToggle) profileProToggle.checked = proModeEnabled;
  const phaseCopy = getPhaseMicrocopy(currentCase?.phase);
  messageInput.placeholder = phaseCopy.placeholder;
  syncEmptyRoomCta();
  updateCooldownUI();
  updateRoomSubtitle();
  if (!proModeEnabled) {
    closeCoach();
  }
  if (announce && currentCase) {
    showNotice(proModeEnabled ? 'Lišta 4 fáz zapnutá.' : 'Lišta 4 fáz skrytá.');
  }
}

$('#pro-mode-toggle')?.addEventListener('click', () => {
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  applyProMode(!proModeEnabled, { announce: true });
});

function applyPerimeterStickers(enabled) {
  perimeterStickersEnabled = Boolean(enabled);
  chatView.dataset.stickers = perimeterStickersEnabled ? 'on' : 'off';
  safeStorageSet(localStorage, perimeterStickersKey, perimeterStickersEnabled ? 'on' : 'off');
  const btn = $('#toggle-perimeter-stickers');
  if (btn) {
    btn.setAttribute('aria-pressed', String(perimeterStickersEnabled));
    btn.textContent = perimeterStickersEnabled ? 'Nálepky okolo: Zap' : 'Nálepky okolo: Vyp';
  }
  const profileStickersToggle = $('#profile-stickers-toggle');
  if (profileStickersToggle) profileStickersToggle.checked = perimeterStickersEnabled;
}

function initPerimeterStickers() {
  const container = $('#chat-perimeter-stickers');
  if (!container) return;
  container.replaceChildren();
  PERIMETER_STICKERS.forEach((item, idx) => {
    const sticker = STICKERS_BY_ID.get(item.id);
    if (!sticker) return;
    const img = document.createElement('img');
    img.className = 'perimeter-sticker';
    img.src = getStickerUrl(sticker.file);
    img.alt = '';
    img.loading = 'eager';
    img.referrerPolicy = 'no-referrer';
    img.dataset.side = item.side;
    img.dataset.slot = String(item.slot);
    img.style.setProperty('--sticker-w', `${item.size}px`);
    img.style.setProperty('--sticker-rot', `${item.rotate}deg`);
    img.style.setProperty('--sticker-dur', `${7.2 + (idx % 4) * 1.1}s`);
    img.style.setProperty('--sticker-delay', `${-(idx * 0.9)}s`);
    container.append(img);
  });
}

$('#toggle-perimeter-stickers')?.addEventListener('click', () => {
  applyPerimeterStickers(!perimeterStickersEnabled);
  headerMoreToggle.setAttribute('aria-expanded', 'false');
});

function closeStickerDrawer() {
  if (!stickerDrawer || !stickerButton) return;
  stickerDrawer.hidden = true;
  stickerButton.setAttribute('aria-expanded', 'false');
}

async function sendSticker(stickerId) {
  if (!currentCase || !currentUser || stickerSending || !STICKERS_BY_ID.has(stickerId)) return;
  clearMessage(chatError);
  clearMessage(chatNotice);
  const version = caseVersion;
  stickerSending = true;
  closeStickerDrawer();
  try {
    const { error } = await supabase.from('chat_messages').insert({
      case_id: currentCase.id,
      sender_id: currentUser.id,
      sender_name: currentParticipant || 'Účastník',
      message: encodeStickerMessage(stickerId),
    });
    if (error) throw error;
    if (version !== caseVersion) return;
    await Promise.all([loadCaseData(currentCase.id, version), refreshCase()]);
  } catch (error) {
    if (version === caseVersion) showError(chatError, error);
  } finally {
    stickerSending = false;
  }
}

function renderStickerDrawer() {
  const tabsEl = $('#sticker-pack-tabs');
  const gridEl = $('#sticker-grid');
  if (!tabsEl || !gridEl) return;

  tabsEl.replaceChildren();
  for (const pack of STICKER_PACKS) {
    const tab = document.createElement('button');
    tab.type = 'button';
    const isActive = pack.id === activeStickerPackId;
    tab.className = `sticker-tab${isActive ? ' is-active' : ''}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(isActive));
    tab.textContent = pack.label;
    tab.addEventListener('click', () => {
      activeStickerPackId = pack.id;
      renderStickerDrawer();
    });
    tabsEl.append(tab);
  }

  const activePack = STICKER_PACKS.find((p) => p.id === activeStickerPackId) || STICKER_PACKS[0];
  gridEl.replaceChildren();
  for (const sticker of activePack.stickers) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sticker-option';
    btn.title = sticker.label;
    btn.setAttribute('aria-label', `Poslať nálepku: ${sticker.label}`);
    const img = document.createElement('img');
    img.src = getStickerUrl(sticker.file);
    img.alt = sticker.label;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    btn.append(img);
    btn.addEventListener('click', () => {
      void sendSticker(sticker.id);
    });
    gridEl.append(btn);
  }
}

stickerButton?.addEventListener('click', () => {
  if (!stickerDrawer) return;
  const opening = stickerDrawer.hidden;
  if (opening) {
    closeCoach();
    renderStickerDrawer();
  }
  stickerDrawer.hidden = !opening;
  stickerButton.setAttribute('aria-expanded', String(opening));
});

$('#sticker-drawer-close')?.addEventListener('click', closeStickerDrawer);

document.addEventListener('click', (event) => {
  if (
    stickerDrawer &&
    !stickerDrawer.hidden &&
    !stickerDrawer.contains(event.target) &&
    !stickerButton?.contains(event.target)
  ) {
    closeStickerDrawer();
  }
  const attachMenu = $('#attach-menu');
  const attachBtn = $('#attach-button');
  if (
    attachMenu &&
    !attachMenu.hidden &&
    !attachMenu.contains(event.target) &&
    !attachBtn?.contains(event.target)
  ) {
    closeAttachMenu();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && stickerDrawer && !stickerDrawer.hidden) {
    closeStickerDrawer();
    stickerButton?.focus();
  }
  const attachMenu = $('#attach-menu');
  if (event.key === 'Escape' && attachMenu && !attachMenu.hidden) {
    closeAttachMenu();
    $('#attach-button')?.focus();
  }
});

function renderTranscriptAnalysis(analysis) {
  const container = $('#analyze-result');
  if (!container) return;
  container.replaceChildren();

  const summary = document.createElement('p');
  summary.className = 'analyze-result-summary';
  summary.textContent = analysis.summary || '';
  container.append(summary);

  if (analysis.safety_alert === true) {
    container.append(createSafetyCard());
    container.hidden = false;
    return;
  }

  if (Array.isArray(analysis.detected_patterns) && analysis.detected_patterns.length) {
    const patternLine = document.createElement('p');
    patternLine.className = 'pattern-line';
    const strong = document.createElement('strong');
    strong.textContent = 'Všimnuté vzorce v konverzácii: ';
    patternLine.append(strong, analysis.detected_patterns.join(' · '));
    container.append(patternLine);
  }

  if (Array.isArray(analysis.participant_perspectives) && analysis.participant_perspectives.length) {
    const heading = document.createElement('p');
    heading.className = 'card-label';
    heading.textContent = 'Skryté potreby strán';
    const grid = document.createElement('div');
    grid.className = 'needs-grid';
    analysis.participant_perspectives.forEach((item) => {
      if (!item?.name || !item?.underlying_need) return;
      const box = document.createElement('div');
      box.className = 'need-item';
      const name = document.createElement('strong');
      name.textContent = item.name;
      const need = document.createElement('p');
      need.textContent = item.underlying_need;
      box.append(name, need);
      grid.append(box);
    });
    if (grid.childElementCount > 0) container.append(heading, grid);
  }

  if (typeof analysis.suggested_reframe === 'string' && analysis.suggested_reframe.trim()) {
    const box = document.createElement('div');
    box.className = 'reframe-box';
    const heading = document.createElement('p');
    heading.className = 'card-label';
    heading.textContent = 'Odporúčaná pokojná odpoveď';
    const text = document.createElement('p');
    text.className = 'reframe-text';
    text.textContent = analysis.suggested_reframe.trim();

    const actions = document.createElement('div');
    actions.className = 'analyze-reply-actions';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'button button-primary';
    copyBtn.textContent = 'Skopírovať odpoveď';
    copyBtn.addEventListener('click', async () => {
      const ok = await writeClipboardText(analysis.suggested_reframe.trim());
      copyBtn.textContent = ok ? 'Skopírované ✓' : 'Označ a skopíruj text vyššie';
      setTimeout(() => {
        copyBtn.textContent = 'Skopírovať odpoveď';
      }, 2200);
    });
    actions.append(copyBtn);

    if (currentCase) {
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'button button-quiet';
      useBtn.textContent = 'Vložiť do chatu';
      useBtn.addEventListener('click', () => {
        messageInput.value = analysis.suggested_reframe.trim();
        messageInput.dispatchEvent(new Event('input'));
        analyzeDialog.close();
        messageInput.focus();
      });
      actions.append(useBtn);
    }

    box.append(heading, text, actions);
    container.append(box);
  }

  if (typeof analysis.agreement_proposal === 'string' && analysis.agreement_proposal.trim()) {
    const card = document.createElement('section');
    card.className = 'agreement-card';
    const title = document.createElement('h3');
    title.textContent = 'Navrhované kroky k dohode';
    const list = document.createElement('ul');
    list.className = 'agreement-points';
    analysis.agreement_proposal
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .forEach((line) => {
        const li = document.createElement('li');
        li.textContent = line.replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, '');
        list.append(li);
      });
    if (list.childElementCount > 0) {
      card.append(title, list);
      container.append(card);
    }
  }

  container.hidden = false;
}

function openAnalyzeDialog() {
  headerMoreToggle.setAttribute('aria-expanded', 'false');
  clearMessage($('#analyze-error'));
  if (!analyzeDialog.open) analyzeDialog.showModal();
  $('#analyze-text-input')?.focus();
}

$('#lobby-analyze-button')?.addEventListener('click', openAnalyzeDialog);
$('#menu-analyze-button')?.addEventListener('click', openAnalyzeDialog);
$('#mode-bar-analyze-button')?.addEventListener('click', openAnalyzeDialog);
$('#analyze-close-x')?.addEventListener('click', () => analyzeDialog.close());
$('#analyze-clear')?.addEventListener('click', () => {
  $('#analyze-form')?.reset();
  clearMessage($('#analyze-error'));
  const result = $('#analyze-result');
  if (result) {
    result.replaceChildren();
    result.hidden = true;
  }
  $('#analyze-text-input')?.focus();
});

$('#analyze-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const textEl = $('#analyze-text-input');
  const questionEl = $('#analyze-question-input');
  const errorEl = $('#analyze-error');
  const submitBtn = $('#analyze-submit');
  const transcriptText = textEl?.value.trim() || '';
  const userQuestion = questionEl?.value.trim() || '';
  clearMessage(errorEl);
  if (transcriptText.length < 10) {
    showError(errorEl, new Error('Vlož prosím aspoň krátky úryvok konverzácie (min. 10 znakov).'));
    return;
  }
  submitBtn.disabled = true;
  const originalLabel = submitBtn.textContent;
  submitBtn.textContent = 'Analyzujem rozhovor…';
  try {
    if (isDemoMode) {
      renderTranscriptAnalysis(buildDemoTranscriptAnalysis(transcriptText));
      return;
    }
    const data = await invokeMediator({
      action: 'analyze_transcript',
      transcriptText,
      userQuestion,
    });
    if (!data?.analysis) throw new Error('Analýza sa nevrátila v očakávanom tvare.');
    renderTranscriptAnalysis(data.analysis);
  } catch (error) {
    showError(errorEl, error);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = originalLabel;
  }
});

initPerimeterStickers();
applyPerimeterStickers(safeStorageGet(localStorage, perimeterStickersKey) === 'on');
applyProMode(safeStorageGet(localStorage, proModeStorageKey) === '1');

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
  if (invite.e2eeKey) {
    pendingInviteE2eeKey = invite.e2eeKey;
  }
  $('#join-case-code').value = invite.code;
  $('#join-password').value = invite.password || '';
  if (invite.code && (invite.password || invite.token)) {
    const { data } = await supabase.auth.getSession();
    if (!data?.session?.user) {
      pendingInviteFromLink = invite;
      setAuthInvitePrompt(invite);
      ($('#invite-guest-name') || $('#google-signin-button'))?.focus();
      return;
    }
    await verifyAndPreviewJoin(invite.code, invite.password, {
      fromLink: true,
      token: invite.token || '',
      e2eeKey: invite.e2eeKey || '',
    });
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
let savedCaseObj = null;
let savedCasePassword = '';
if (storedCase) {
  try {
    const saved = JSON.parse(storedCase);
    if (saved && typeof saved.id === 'string' && uuidPattern.test(saved.id)) {
      savedCaseId = saved.id;
      savedCaseObj = saved;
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
      if (!data.session?.user || !canRestoreSessionCase(savedCaseObj, data.session.user.id)) {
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
