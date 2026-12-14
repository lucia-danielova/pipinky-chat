import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createRateLimiter } from './server-lib/rate-limit.js';
import { loadKnowledgeBase, selectRelevantKnowledge } from './server-lib/knowledge.js';
import {
  buildFcmPayload,
  deletePushToken,
  isCaseMemberServer,
  listOtherPushTokens,
  parseServiceAccount,
  saveAiReport,
  savePushToken,
  sendFcmNotification,
} from './server-lib/fcm.js';
import {
  applyCaseTtl,
  buildBlindSyncPrompt,
  claimOneTimeInviteToken,
  closeBlindRound,
  getBlindRoundState,
  parseBlindSynthesis,
  storeOneTimeInviteToken,
  submitBlindEntry,
} from './server-lib/case-security.js';
import {
  buildHardenedSystemInstruction,
  buildMediatorPrompt,
  buildStopMediationOutput,
  compressRecentMessages,
  computePowerDynamics,
  createInFlightLock,
  detectCrisisSignal,
} from './server-lib/mediator-guard.js';
import { evaluatePhaseTransition } from './server-lib/mediator-fsm.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

for (const envFile of ['.env.local', '.env']) {
  const envPath = path.resolve(__dirname, envFile);
  if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
}

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
};
const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';

const ALLOWED_MODES = new Set(['auto', 'facilitate', 'reframe', 'needs', 'reality_check', 'agreement']);
const ALLOWED_ACTIONS = new Set(['mediate', 'private_coach', 'analyze_transcript']);
const ALLOWED_ORIGINS = new Set([
  'https://lucia-danielova.github.io',
  'https://localhost',
  'capacitor://localhost',
]);

const MEDIATOR_MODEL = (process.env.GEMINI_MODEL || '').trim() || 'gemini-4-hydrogen';

const rateLimiter = createRateLimiter();
const inFlightLock = createInFlightLock(60_000);
const CASE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const ALLOWED_REPORT_REASONS = new Set(['biased', 'harmful', 'unsafe', 'inaccurate', 'other']);
const knowledgeDir = path.resolve(__dirname, 'knowledge');
const knowledgeChunks = loadKnowledgeBase(knowledgeDir);
console.log(`[knowledge] Loaded ${knowledgeChunks.length} sections from ${knowledgeDir}`);

interface IncomingMessage {
  sender_name?: unknown;
  message?: unknown;
  is_mediator?: unknown;
}

interface IncomingCaseMemory {
  facts?: unknown;
  open_questions?: unknown;
}

interface MediatePayload {
  caseId?: unknown;
  action?: unknown;
  mode?: unknown;
  currentPhase?: unknown;
  title?: unknown;
  participants?: unknown;
  messages?: unknown;
  userQuestion?: unknown;
  draftMessage?: unknown;
  transcriptText?: unknown;
  caseMemory?: unknown;
}

interface StructuredMediatorOutput {
  summary: string;
  pace_status: 'calm' | 'active' | 'slow_down';
  safety_alert: boolean;
  stop_mediation: boolean;
  detected_patterns: string[];
  participant_perspectives: Array<{ name: string; underlying_need: string }>;
  suggested_reframe: string;
  agreement_proposal: string | null;
  balance_check: 'balanced' | 'leaned_first' | 'leaned_second';
  suggested_phase: '' | 'exploration' | 'needs' | 'compromise' | 'resolved';
  updated_memory: {
    facts: string[];
    open_questions: string[];
  };
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    ...(apiKey.startsWith('AQ.') && process.env.GEMINI_USE_VERTEX !== 'false' ? { vertexai: true } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function verifyFirebaseIdToken(idToken: string): Promise<string | null> {
  const webApiKey = firebaseConfig.apiKey;
  if (!webApiKey || !idToken || idToken.length > 4096) return null;
  try {
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(webApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!response.ok) return null;
    const data = (await response.json()) as { users?: Array<{ localId?: string }> };
    const uid = data.users?.[0]?.localId;
    return typeof uid === 'string' && uid.length > 0 ? uid : null;
  } catch {
    return null;
  }
}

const mediatorResponseSchema = {
  type: Type.OBJECT,
  properties: {
    summary: {
      type: Type.STRING,
      description: 'Hlavná odpoveď mediátora alebo súkromného kouča v slovenčine (2–4 vety).',
    },
    pace_status: {
      type: Type.STRING,
      enum: ['calm', 'active', 'slow_down'],
      description: 'Aktuálne tempo a napätie rozhovoru: calm, active alebo slow_down.',
    },
    safety_alert: {
      type: Type.BOOLEAN,
      description: 'True iba pri signáloch násilia, vyhrážok alebo bezprostredného ohrozenia.',
    },
    stop_mediation: {
      type: Type.BOOLEAN,
      description: 'True iba ak je potrebné mediáciu okamžite ukončiť pre ohrozenie bezpečia alebo násilie.',
    },
    detected_patterns: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Stručné komunikačné vzorce (napr. Zovšeobecňovanie, Obviňovanie), max 4 položky.',
    },
    participant_perspectives: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          underlying_need: { type: Type.STRING },
        },
        required: ['name', 'underlying_need'],
      },
      description: 'Možné potreby jednotlivých účastníkov.',
    },
    suggested_reframe: {
      type: Type.STRING,
      description: 'Návrh formulácie v podobe pokojného Ja-výroku (alebo prázdny reťazec, ak netreba).',
    },
    agreement_proposal: {
      type: Type.STRING,
      description: 'Návrh mikro-dohody v 3 riadkoch (Akcia, Kedy, Plán B), alebo prázdny reťazec.',
    },
    balance_check: {
      type: Type.STRING,
      enum: ['balanced', 'leaned_first', 'leaned_second'],
      description: 'Kontrola vyváženosti priestoru pre obe strany.',
    },
    suggested_phase: {
      type: Type.STRING,
      enum: ['', 'exploration', 'needs', 'compromise', 'resolved'],
      description: 'Odporúčaná fáza rozhovoru alebo prázdny reťazec.',
    },
    updated_memory: {
      type: Type.OBJECT,
      properties: {
        facts: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Stručné zaznamenané fakty z rozhovoru (max 8).',
        },
        open_questions: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Otvorené otázky na doriešenie (max 6).',
        },
      },
      required: ['facts', 'open_questions'],
    },
  },
  required: [
    'summary',
    'pace_status',
    'safety_alert',
    'stop_mediation',
    'detected_patterns',
    'participant_perspectives',
    'suggested_reframe',
    'agreement_proposal',
    'balance_check',
    'suggested_phase',
    'updated_memory',
  ],
};

function sanitizeMediatorOutput(raw: unknown, fallbackFacts: string[], fallbackQuestions: string[]): StructuredMediatorOutput {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const paceRaw = obj.pace_status;
  const pace_status: 'calm' | 'active' | 'slow_down' =
    paceRaw === 'calm' || paceRaw === 'active' || paceRaw === 'slow_down' ? paceRaw : 'active';

  const summary =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim().slice(0, 2000)
      : 'Ďakujem za príspevky. Skúsme si pokojne pomenovať, čo je pre každú stranu najdôležitejšie.';

  const stop_mediation = obj.stop_mediation === true;
  const safety_alert = obj.safety_alert === true || stop_mediation;
  const balanceRaw = obj.balance_check;
  const balance_check: 'balanced' | 'leaned_first' | 'leaned_second' =
    balanceRaw === 'leaned_first' || balanceRaw === 'leaned_second' ? balanceRaw : 'balanced';
  const phaseRaw = obj.suggested_phase;
  const suggested_phase: '' | 'exploration' | 'needs' | 'compromise' | 'resolved' =
    phaseRaw === 'exploration' || phaseRaw === 'needs' || phaseRaw === 'compromise' || phaseRaw === 'resolved'
      ? phaseRaw
      : '';
  const detected_patterns = Array.isArray(obj.detected_patterns)
    ? obj.detected_patterns
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 120))
        .slice(0, 6)
    : [];

  const participant_perspectives = Array.isArray(obj.participant_perspectives)
    ? obj.participant_perspectives
        .filter(
          (item): item is { name: string; underlying_need: string } =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as Record<string, unknown>).name === 'string' &&
            typeof (item as Record<string, unknown>).underlying_need === 'string',
        )
        .map((item) => ({
          name: item.name.trim().slice(0, 60),
          underlying_need: item.underlying_need.trim().slice(0, 300),
        }))
        .filter((item) => item.name && item.underlying_need)
        .slice(0, 8)
    : [];

  const suggested_reframe =
    typeof obj.suggested_reframe === 'string' ? obj.suggested_reframe.trim().slice(0, 1000) : '';

  const agreementRaw = typeof obj.agreement_proposal === 'string' ? obj.agreement_proposal.trim() : '';
  const agreement_proposal = agreementRaw.length >= 5 ? agreementRaw.slice(0, 4000) : null;

  const memObj =
    obj.updated_memory && typeof obj.updated_memory === 'object'
      ? (obj.updated_memory as Record<string, unknown>)
      : {};

  const facts = Array.isArray(memObj.facts)
    ? memObj.facts
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 400))
        .slice(0, 10)
    : fallbackFacts.slice(0, 10);

  const open_questions = Array.isArray(memObj.open_questions)
    ? memObj.open_questions
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 400))
        .slice(0, 10)
    : fallbackQuestions.slice(0, 10);

  return {
    summary,
    pace_status: safety_alert ? 'slow_down' : pace_status,
    safety_alert,
    stop_mediation,
    detected_patterns: safety_alert ? [] : detected_patterns,
    participant_perspectives: safety_alert ? [] : participant_perspectives,
    suggested_reframe: safety_alert ? '' : suggested_reframe,
    agreement_proposal: safety_alert ? null : agreement_proposal,
    balance_check,
    suggested_phase: safety_alert ? '' : suggested_phase,
    updated_memory: { facts, open_questions },
  };
}

function classifyGeminiError(error: unknown): { status: number; message: string } {
  const errObj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const statusCode = Number(errObj.status ?? errObj.code ?? 0);
  const rawMessage = String(errObj.message || '');

  if (statusCode === 401 || statusCode === 403 || /API_KEY_INVALID|PERMISSION_DENIED|invalid api key/i.test(rawMessage)) {
    return {
      status: 403,
      message:
        'Gemini API kľúč bol odmietnutý. Skontrolujte alebo aktualizujte GEMINI_API_KEY v nastaveniach Settings > Secrets.',
    };
  }
  if (statusCode === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return {
      status: 429,
      message: 'Bol dosiahnutý limit požiadaviek pre Gemini API. Skúste to znova o chvíľu alebo skontrolujte kvótu v Settings > Secrets.',
    };
  }
  if (statusCode === 404 || /NOT_FOUND/i.test(rawMessage)) {
    return {
      status: 502,
      message: 'Požadovaný Gemini model nie je momentálne dostupný pre zvolený API kľúč.',
    };
  }
  return {
    status: 502,
    message: 'AI mediátor momentálne neodpovedá. Skúste to prosím o chvíľu znova.',
  };
}

function buildFastThinkingConfig(model: string) {
  if (/gemini-2\.5-flash/i.test(model)) {
    return { thinkingBudget: 0 };
  }
  return { thinkingLevel: ThinkingLevel.MINIMAL };
}

async function generateWithRetry(
  ai: GoogleGenAI,
  contents: string,
  systemInstruction: string,
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await ai.models.generateContent({
        model: MEDIATOR_MODEL,
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: mediatorResponseSchema,
          maxOutputTokens: 700,
          thinkingConfig: buildFastThinkingConfig(MEDIATOR_MODEL),
        },
      });
      const text = response.text?.trim();
      if (!text) throw new Error('Empty response from Gemini model');
      return text;
    } catch (error) {
      lastError = error;
      const errObj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
      const status = Number(errObj.status ?? errObj.code ?? 0);
      const retryable = status === 0 || status >= 500;
      if (!retryable || attempt === 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use('/api', (req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Client-Version');
      res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  async function requireFirebaseUid(req: Request, res: Response): Promise<string | null> {
    const authHeader = String(req.headers.authorization || '');
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      res.status(401).json({ error: 'Vyžaduje sa prihlásenie.' });
      return null;
    }
    const uid = await verifyFirebaseIdToken(match[1].trim());
    if (!uid) {
      res.status(401).json({ error: 'Platnosť prihlásenia vypršala.' });
      return null;
    }
    return uid;
  }

  app.post('/api/voice-to-calm', express.json({ limit: '800kb' }), async (req: Request, res: Response) => {
    const uid = await requireFirebaseUid(req, res);
    if (!uid) return;

    const limit = rateLimiter.check(uid, 'voice_to_calm');
    if (!limit.allowed) {
      res.status(429).json({
        ok: false,
        error: 'Hlasový prepis môžete spustiť znova o chvíľu.',
        retry_after: limit.retryAfter,
      });
      return;
    }

    const body = (req.body || {}) as { audioDataUrl?: unknown; title?: unknown };
    const rawAudio = typeof body.audioDataUrl === 'string' ? body.audioDataUrl.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : 'Súkromný rozhovor';

    if (!rawAudio || rawAudio.length > 700_000) {
      res.status(400).json({ ok: false, error: 'Nahrávka je prázdna alebo príliš veľká (max ~35 sekúnd).' });
      return;
    }

    const audioMatch = rawAudio.match(/^data:(audio\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!audioMatch) {
      res.status(400).json({ ok: false, error: 'Neplatný formát hlasovej nahrávky.' });
      return;
    }

    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        ok: false,
        error: 'GEMINI_API_KEY nie je nastavený na serveri.',
      });
      return;
    }

    const mimeType = audioMatch[1].toLowerCase();
    const base64Data = audioMatch[2].replace(/\s+/g, '');

    rateLimiter.mark(uid, 'voice_to_calm');
    try {
      const response = await ai.models.generateContent({
        model: MEDIATOR_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: base64Data,
                },
              },
              {
                text: `Kontext rozhovoru: ${title}. Prepis nahratého hlasu do pokojného textu v prvej osobe:`,
              },
            ],
          },
        ],
        config: {
          systemInstruction:
            'Si empatický prekladač hlasovej správy do pokojného textu v slovenčine. Vypočuj si nahrávku, odstráň krik, útoky, hrubé slová či sarkazmus a zachovaj iba čistý vecný význam, pocit a konkrétnu prosbu autora v prvej osobe (1 až 4 vety, bez oslovenia typu „Ako AI...“). Ak je nahrávka nezrozumiteľná alebo prázdna, vráť prázdny reťazec "".',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              text: { type: Type.STRING },
            },
            required: ['text'],
          },
          maxOutputTokens: 320,
          thinkingConfig: buildFastThinkingConfig(MEDIATOR_MODEL),
        },
      });
      const parsed = JSON.parse((response.text || '{}').trim()) as { text?: unknown };
      const cleanText = typeof parsed.text === 'string' ? parsed.text.trim().slice(0, 1500) : '';
      if (!cleanText) {
        res.status(422).json({ ok: false, error: 'Z nahrávky sa nepodarilo rozpoznať zrozumiteľný text.' });
        return;
      }
      const crisis = detectCrisisSignal(cleanText);
      res.json({ ok: true, text: cleanText, crisis: crisis.triggered, schema_version: 1 });
    } catch (error) {
      rateLimiter.release(uid, 'voice_to_calm');
      const mapped = classifyGeminiError(error);
      console.error('[voice-to-calm] Gemini error:', mapped.status, error instanceof Error ? error.message : error);
      res.status(mapped.status).json({ ok: false, error: mapped.message });
    }
  });

  app.use(express.json({ limit: '96kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, schemaVersion: 1, minClientVersion: '2026.12.1' });
  });

  app.post('/api/mediate', async (req: Request, res: Response) => {
    const authHeader = String(req.headers.authorization || '');
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      res.status(401).json({ error: 'Pre použitie mediátora sa najprv prihláste cez Google.' });
      return;
    }

    const uid = await verifyFirebaseIdToken(match[1].trim());
    if (!uid) {
      res.status(401).json({ error: 'Platnosť prihlásenia vypršala. Prihláste sa prosím znova.' });
      return;
    }

    const body = (req.body || {}) as MediatePayload;
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '';
    const action = typeof body.action === 'string' ? body.action : '';
    const mode = typeof body.mode === 'string' ? body.mode : '';
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : 'Súkromný rozhovor';
    const userQuestion = typeof body.userQuestion === 'string' ? body.userQuestion.trim().slice(0, 500) : '';
    const draftMessage = typeof body.draftMessage === 'string' ? body.draftMessage.trim().slice(0, 2000) : '';
    const transcriptText = typeof body.transcriptText === 'string' ? body.transcriptText.trim().slice(0, 12000) : '';

    if (!ALLOWED_ACTIONS.has(action) || !ALLOWED_MODES.has(mode)) {
      res.status(400).json({ error: 'Neplatné parametre požiadavky mediátora.' });
      return;
    }
    if (caseId && !CASE_ID_RE.test(caseId)) {
      res.status(400).json({ error: 'Neplatný identifikátor miestnosti.' });
      return;
    }
    if (action === 'analyze_transcript' && transcriptText.length < 10) {
      res.status(400).json({ error: 'Vložte aspoň krátky úryvok rozhovoru (min. 10 znakov).' });
      return;
    }

    if (caseId && action !== 'analyze_transcript') {
      const sa = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
      if (sa) {
        try {
          const member = await isCaseMemberServer(sa, FIRESTORE_DATABASE_ID, caseId, uid);
          if (!member) {
            res.status(403).json({ error: 'Prístup zamietnutý.' });
            return;
          }
        } catch (err) {
          console.error('[mediate] Membership check error:', err instanceof Error ? err.message : err);
        }
      }
    }

    const limit = rateLimiter.check(uid, action);
    if (!limit.allowed) {
      res.status(429).json({
        error: 'Mediátora môžete požiadať znova o chvíľu.',
        retry_after: limit.retryAfter,
      });
      return;
    }

    const participants = Array.isArray(body.participants)
      ? body.participants
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim().slice(0, 60))
          .slice(0, 8)
      : [];

    const messages = compressRecentMessages(body.messages, 10);

    const memory = (body.caseMemory && typeof body.caseMemory === 'object' ? body.caseMemory : {}) as IncomingCaseMemory;
    const existingFacts = Array.isArray(memory.facts)
      ? memory.facts.filter((f): f is string => typeof f === 'string').slice(0, 10)
      : [];
    const existingQuestions = Array.isArray(memory.open_questions)
      ? memory.open_questions.filter((q): q is string => typeof q === 'string').slice(0, 10)
      : [];

    const recentUserTexts = messages
      .filter((m) => !m.isMediator)
      .slice(-4)
      .map((m) => m.text);
    const crisisSample = [...recentUserTexts, draftMessage, userQuestion, transcriptText]
      .filter(Boolean)
      .join('\n');
    const crisis = detectCrisisSignal(crisisSample);
    if (crisis.triggered) {
      res.json({
        ok: true,
        result: buildStopMediationOutput(crisis.category, existingFacts, existingQuestions),
      });
      return;
    }

    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY nie je nastavený na serveri. Pridajte ho v paneli Settings > Secrets.',
      });
      return;
    }

    const lockKey = `${uid}:${caseId || 'global'}:${action}`;
    if (!inFlightLock.acquire(lockKey)) {
      res.status(409).json({ error: 'Mediátor práve spracúva predchádzajúcu požiadavku…' });
      return;
    }

    const transcript = messages.length
      ? messages.map((m) => `${m.isMediator ? '[Mediátor]' : m.sender}: ${m.text}`).join('\n')
      : '(Zatiaľ bez správ v konverzácii)';

    const knowledgeQuery = [title, transcript, userQuestion, draftMessage, transcriptText]
      .filter(Boolean)
      .join('\n');
    const knowledgeContext = selectRelevantKnowledge(knowledgeChunks, {
      queryText: knowledgeQuery,
      mode,
      action,
    }).formatted;

    const promptText = buildMediatorPrompt({
      action,
      title,
      participants,
      existingFacts,
      existingQuestions,
      messages,
      userQuestion,
      draftMessage,
      transcriptText,
      knowledgeContext,
    });

    rateLimiter.mark(uid, action);

    const powerDynamics = computePowerDynamics(messages, participants);
    const currentPhase = typeof body.currentPhase === 'string' ? body.currentPhase.trim() : 'intake';

    try {
      const jsonText = await generateWithRetry(
        ai,
        promptText,
        buildHardenedSystemInstruction(action, mode),
      );
      const parsed = JSON.parse(jsonText) as unknown;
      const result = sanitizeMediatorOutput(parsed, existingFacts, existingQuestions);

      const mergedNeeds: Record<string, string> = {};
      if (memory && typeof (memory as Record<string, unknown>).needs === 'object' && (memory as Record<string, unknown>).needs) {
        for (const [k, v] of Object.entries((memory as Record<string, unknown>).needs as Record<string, unknown>)) {
          if (typeof v === 'string' && v.trim()) mergedNeeds[k] = v.trim();
        }
      }
      for (const item of result.participant_perspectives) {
        mergedNeeds[item.name] = item.underlying_need;
      }

      const fsm = evaluatePhaseTransition({
        currentPhase,
        proposedPhase: result.suggested_phase,
        participants,
        mergedNeeds,
        hasAgreementProposal: Boolean(result.agreement_proposal),
        messageCount: messages.length,
        stopMediation: result.stop_mediation,
      });

      res.json({
        ok: true,
        result,
        schema_version: 1,
        fsm_phase: fsm.nextPhase,
        fsm_blocked_reason: fsm.blockedReason,
        power_imbalance: powerDynamics.imbalanced,
      });
    } catch (error) {
      rateLimiter.release(uid, action);
      const mapped = classifyGeminiError(error);
      console.error('[mediate] Gemini error:', mapped.status, error instanceof Error ? error.message : error);
      res.status(mapped.status).json({ error: mapped.message });
    } finally {
      inFlightLock.release(lockKey);
    }
  });

  app.post('/api/push/register', async (req: Request, res: Response) => {
    const uid = await requireFirebaseUid(req, res);
    if (!uid) return;

    const body = (req.body || {}) as { caseId?: unknown; token?: unknown; platform?: unknown };
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '';
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const platform = body.platform === 'web' ? 'web' : body.platform === 'android' ? 'android' : '';

    if (!CASE_ID_RE.test(caseId) || token.length < 10 || token.length > 512 || !platform) {
      res.status(400).json({ ok: false, error: 'Neplatné parametre registrácie upozornení.' });
      return;
    }

    const sa = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!sa) {
      res.json({ ok: false, configured: false });
      return;
    }

    try {
      const member = await isCaseMemberServer(sa, FIRESTORE_DATABASE_ID, caseId, uid);
      if (!member) {
        res.status(403).json({ ok: false, error: 'Prístup zamietnutý.' });
        return;
      }
      await savePushToken(sa, FIRESTORE_DATABASE_ID, caseId, uid, token, platform);
      res.json({ ok: true });
    } catch (error) {
      console.error('[push] register error:', error instanceof Error ? error.message : error);
      res.status(502).json({ ok: false, error: 'Registrácia upozornení zlyhala.' });
    }
  });

  app.post('/api/push/notify', async (req: Request, res: Response) => {
    const uid = await requireFirebaseUid(req, res);
    if (!uid) return;

    const body = (req.body || {}) as { caseId?: unknown; senderName?: unknown; messageText?: unknown };
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '';
    const senderName = typeof body.senderName === 'string' ? body.senderName.trim().slice(0, 60) : '';
    const messageText = typeof body.messageText === 'string' ? body.messageText.trim().slice(0, 300) : '';

    if (!CASE_ID_RE.test(caseId) || !senderName || !messageText) {
      res.status(400).json({ ok: false, error: 'Neplatné parametre upozornenia.' });
      return;
    }

    const limit = rateLimiter.check(uid, 'push_notify');
    if (!limit.allowed) {
      res.status(429).json({ ok: false, retry_after: limit.retryAfter });
      return;
    }
    rateLimiter.mark(uid, 'push_notify');

    const sa = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!sa) {
      res.json({ ok: false, configured: false });
      return;
    }

    try {
      const member = await isCaseMemberServer(sa, FIRESTORE_DATABASE_ID, caseId, uid);
      if (!member) {
        res.status(403).json({ ok: false, error: 'Prístup zamietnutý.' });
        return;
      }
      const targets = await listOtherPushTokens(sa, FIRESTORE_DATABASE_ID, caseId, uid);
      if (targets.length === 0) {
        res.json({ ok: true, sent: 0 });
        return;
      }
      const results = await Promise.allSettled(
        targets.map(async (target) => {
          const payload = buildFcmPayload({
            token: target.token,
            title: senderName,
            body: messageText,
            caseId,
          });
          const outcome = await sendFcmNotification(sa, payload);
          if (outcome.unregistered) {
            await deletePushToken(sa, FIRESTORE_DATABASE_ID, caseId, target.uid);
          }
          return outcome.ok;
        }),
      );
      const sent = results.filter((r) => r.status === 'fulfilled' && r.value).length;
      res.json({ ok: true, sent });
    } catch (error) {
      console.error('[push] notify error:', error instanceof Error ? error.message : error);
      res.status(502).json({ ok: false, error: 'Odoslanie upozornenia zlyhalo.' });
    }
  });

  app.post('/api/report-ai', async (req: Request, res: Response) => {
    const uid = await requireFirebaseUid(req, res);
    if (!uid) return;

    const limit = rateLimiter.check(uid, 'report_ai');
    if (!limit.allowed) {
      res.status(429).json({ ok: false, retry_after: limit.retryAfter });
      return;
    }

    const body = (req.body || {}) as { caseId?: unknown; messageId?: unknown; reason?: unknown; details?: unknown };
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '';
    const messageId = typeof body.messageId === 'string' ? body.messageId.trim().slice(0, 64) : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    const details = typeof body.details === 'string' ? body.details.trim().slice(0, 400) : '';

    if (!messageId || !ALLOWED_REPORT_REASONS.has(reason) || (caseId && !CASE_ID_RE.test(caseId))) {
      res.status(400).json({ ok: false, error: 'Neplatné údaje nahlásenia odpovede AI.' });
      return;
    }

    rateLimiter.mark(uid, 'report_ai');
    const sa = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!sa) {
      res.json({ ok: true, persisted: false });
      return;
    }

    try {
      await saveAiReport(sa, FIRESTORE_DATABASE_ID, {
        reporterUid: uid,
        caseId,
        messageId,
        reason,
        details,
      });
      res.json({ ok: true, persisted: true });
    } catch (error) {
      rateLimiter.release(uid, 'report_ai');
      console.error('[report-ai] error:', error instanceof Error ? error.message : error);
      res.status(502).json({ ok: false, error: 'Uloženie nahlásenia zlyhalo.' });
    }
  });

  app.post('/api/invites/token', async (req: Request, res: Response) => {
    const uid = await requireFirebaseUid(req, res);
    if (!uid) return;
    const body = (req.body || {}) as { caseId?: unknown; caseCode?: unknown; title?: unknown };
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '';
    const caseCode = typeof body.caseCode === 'string' ? body.caseCode.trim().toUpperCase() : '';
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 100) : 'Súkromný rozhovor';

    if (!CASE_ID_RE.test(caseId) || !/^MED-[A-F0-9]{6}$/.test(caseCode)) {
      res.status(400).json({ ok: false, error: 'Neplatný identifikátor miestnosti.' });
      return;
    }

    const sa = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!sa) {
      res.status(501).json({ ok: false, error: 'Serverové pozvánky nie sú nakonfigurované.' });
      return;
    }

    try {
      const member = await isCaseMemberServer(sa, FIRESTORE_DATABASE_ID, caseId, uid);
      if (!member) {
        res.status(403).json({ ok: false, error: 'Prístup zamietnutý.' });
        return;
      }
      const created = await storeOneTimeInviteToken(sa, FIRESTORE_DATABASE_ID, {
        caseId,
        caseCode,
        title,
        creatorUid: uid,
      });
      res.json({ ok: true, token: created.token, expiresAt: created.expiresAt });
    } catch (error) {
      console.error('[invites/token] error:', error instanceof Error ? error.message : error);
      res.status(502).json({ ok: false, error: 'Nepodarilo sa vygenerovať jednorazový odkaz.' });
    }
  });

  app.post('/api/invites/claim', async (req: Request, res: Response) => {
    const uid = await requireFirebaseUid(req, res);
    if (!uid) return;
    const body = (req.body || {}) as { token?: unknown; displayName?: unknown };
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const displayName = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 40) : '';
    if (!token || token.length < 16 || token.length > 200) {
      res.status(400).json({ ok: false, error: 'Neplatný pozývací token.' });
      return;
    }

    const sa = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!sa) {
      res.status(501).json({ ok: false, error: 'Serverové pozvánky nie sú nakonfigurované.' });
      return;
    }

    try {
      const outcome = await claimOneTimeInviteToken(sa, FIRESTORE_DATABASE_ID, {
        token,
        uid,
        displayName,
      });
      if (!outcome.ok) {
        res.status(outcome.status || 400).json({ ok: false, error: outcome.error });
        return;
      }
      res.json(outcome);
    } catch (error) {
      console.error('[invites/claim] error:', error instanceof Error ? error.message : error);
      res.status(502).json({ ok: false, error: 'Nepodarilo sa overiť pozývací odkaz.' });
    }
  });

  app.post('/api/cases/:caseId/ttl', async (req: Request, res: Response) => {
    const uid = await requireFirebaseUid(req, res);
    if (!uid) return;
    const caseId = typeof req.params.caseId === 'string' ? req.params.caseId.trim() : '';
    if (!CASE_ID_RE.test(caseId)) {
      res.status(400).json({ ok: false, error: 'Neplatné ID miestnosti.' });
      return;
    }
    const body = (req.body || {}) as { caseCode?: unknown; days?: unknown };
    const caseCode = typeof body.caseCode === 'string' ? body.caseCode.trim().toUpperCase() : '';
    const days = Number(body.days) === 7 ? 7 : 14;

    const sa = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!sa) {
      res.json({ ok: true, persisted: false });
      return;
    }

    try {
      const member = await isCaseMemberServer(sa, FIRESTORE_DATABASE_ID, caseId, uid);
      if (!member) {
        res.status(403).json({ ok: false, error: 'Prístup zamietnutý.' });
        return;
      }
      const result = await applyCaseTtl(sa, FIRESTORE_DATABASE_ID, { caseId, caseCode, days });
      res.json({ ok: true, persisted: true, expiresAt: result.expiresAt, days });
    } catch (error) {
      console.error('[ttl] error:', error instanceof Error ? error.message : error);
      res.status(502).json({ ok: false, error: 'Nastavenie automatického vymazania zlyhalo.' });
    }
  });

  app.get('/api/blind-sync/:caseId', async (req: Request, res: Response) => {
    const uid = await requireFirebaseUid(req, res);
    if (!uid) return;
    const caseId = typeof req.params.caseId === 'string' ? req.params.caseId.trim() : '';
    if (!CASE_ID_RE.test(caseId)) {
      res.status(400).json({ ok: false, error: 'Neplatné ID miestnosti.' });
      return;
    }
    const sa = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!sa) {
      res.status(501).json({ ok: false, error: 'Serverový Blind Sync nie je dostupný.' });
      return;
    }
    try {
      const member = await isCaseMemberServer(sa, FIRESTORE_DATABASE_ID, caseId, uid);
      if (!member) {
        res.status(403).json({ ok: false, error: 'Prístup zamietnutý.' });
        return;
      }
      const state = await getBlindRoundState(sa, FIRESTORE_DATABASE_ID, caseId, uid);
      res.json({ ok: true, ...state });
    } catch (error) {
      console.error('[blind-sync/get] error:', error instanceof Error ? error.message : error);
      res.status(502).json({ ok: false, error: 'Načítanie stavu zlyhalo.' });
    }
  });

  app.post('/api/blind-sync/submit', async (req: Request, res: Response) => {
    const uid = await requireFirebaseUid(req, res);
    if (!uid) return;
    const body = (req.body || {}) as { caseId?: unknown; topic?: unknown; senderName?: unknown; text?: unknown };
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '';
    const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 120) : 'Spoločná téma';
    const senderName = typeof body.senderName === 'string' ? body.senderName.trim().slice(0, 60) : 'Účastník';
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 1800) : '';

    if (!CASE_ID_RE.test(caseId) || text.length < 3) {
      res.status(400).json({ ok: false, error: 'Napíšte aspoň krátky pohľad.' });
      return;
    }

    const sa = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!sa) {
      res.status(501).json({ ok: false, error: 'Serverový Blind Sync nie je dostupný.' });
      return;
    }

    try {
      const member = await isCaseMemberServer(sa, FIRESTORE_DATABASE_ID, caseId, uid);
      if (!member) {
        res.status(403).json({ ok: false, error: 'Prístup zamietnutý.' });
        return;
      }
      const state = await submitBlindEntry(sa, FIRESTORE_DATABASE_ID, {
        caseId,
        topic,
        uid,
        senderName,
        text,
      });

      if (state.submittedCount < 2) {
        res.json({
          ok: true,
          revealed: false,
          submittedCount: state.submittedCount,
          roundId: state.roundId,
          topic: state.topic,
        });
        return;
      }

      const ai = createGeminiClient();
      let synthesis = parseBlindSynthesis({});
      if (ai) {
        const prompt = buildBlindSyncPrompt(state.topic, state.entries);
        const blindSchema = {
          type: Type.OBJECT,
          properties: {
            shared_ground: { type: Type.STRING },
            core_difference: { type: Type.STRING },
            first_compromise: { type: Type.STRING },
            summary: { type: Type.STRING },
          },
          required: ['shared_ground', 'core_difference', 'first_compromise', 'summary'],
        };
        const aiRes = await ai.models.generateContent({
          model: MEDIATOR_MODEL,
          contents: prompt,
          config: {
            systemInstruction:
              'Si nestranný AI mediátor v režime kyvadlovej diplomacie (caucus). Píš láskavo, vecne a v slovenčine bez obviňovania.',
            responseMimeType: 'application/json',
            responseSchema: blindSchema,
            maxOutputTokens: 520,
            thinkingConfig: buildFastThinkingConfig(MEDIATOR_MODEL),
          },
        });
        synthesis = parseBlindSynthesis(aiRes.text || '{}');
      }
      await closeBlindRound(sa, FIRESTORE_DATABASE_ID, caseId);
      res.json({
        ok: true,
        revealed: true,
        submittedCount: state.submittedCount,
        topic: state.topic,
        synthesis,
      });
    } catch (error) {
      console.error('[blind-sync/submit] error:', error instanceof Error ? error.message : error);
      res.status(502).json({ ok: false, error: 'Kyvadlová diplomacia momentálne zlyhala.' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
