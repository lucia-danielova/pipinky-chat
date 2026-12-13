import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createRateLimiter } from './server-lib/rate-limit.js';
import { loadKnowledgeBase, selectRelevantKnowledge } from './server-lib/knowledge.js';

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
  action?: unknown;
  mode?: unknown;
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
  detected_patterns: string[];
  participant_perspectives: Array<{ name: string; underlying_need: string }>;
  suggested_reframe: string;
  agreement_proposal: string | null;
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

function buildSystemInstruction(action: string, mode: string): string {
  const roleContext =
    action === 'private_coach'
      ? 'Si empatický súkromný mediačný kouč (NVC — nenásilná komunikácia) v slovenčine. Používateľ ti posiela svoj nevydaný koncept správy. Pomôž mu jemne a vecne preložiť koncept do pokojného Ja-výroku bez obviňovania (pozorovanie, pocit, potreba, konkrétna prosba).'
      : action === 'analyze_transcript'
        ? 'Si empatický, nestranný a vysoko skúsený AI mediátor (NVC — nenásilná komunikácia) v slovenčine. Používateľ ti vložil skopírovaný text cudzej alebo vlastnej konverzácie (napr. z WhatsAppu, Messengera alebo SMS) a potrebuje v nej získať nadhľad a praktickú pomoc. Jasne a nestranne zhrň jadro nedorozumenia v summary, pomenuj komunikačné vzorce v detected_patterns, odokry nenaplnené potreby všetkých strán v participant_perspectives, napíš konkrétnu pokojnú a hneď použiteľnú odpoveď v suggested_reframe a ak je to vhodné, navrhni 2–3 praktické kroky na upokojenie alebo dohodu v agreement_proposal.'
        : 'Si neutrálny, pokojný a vysoko empatický certifikovaný mediátor (NVC — nenásilná komunikácia) v slovenčine. Nikdy nestojíš na jednej strane, nehodnotíš a neobviňuješ. Pomáhaš účastníkom pomenovať fakty, emócie, hlbšie potreby a nájsť realistickú obojstranne prijateľnú dohodu.';

  const modeInstructions: Record<string, string> = {
    auto: 'Zvoľ najužitočnejší krok podľa aktuálneho priebehu rozhovoru: pri vysokom napätí spomaľ a ponúkni Ja-výrok, pri rozdiele pohľadov odokry potreby, pri dostatku podkladov ponúkni stručný návrh dohody.',
    facilitate: 'Zhrň doterajší priebeh neutrálne a polož jednu jasnú otázku, ktorá pomôže obom stranám posunúť sa vpred.',
    reframe: 'Zameraj sa na preklad napätej formulácie do pokojného Ja-výroku v poli suggested_reframe.',
    needs: 'Zameraj sa na pomenovanie nenaplnených ľudských potrieb každého účastníka v poli participant_perspectives.',
    reality_check: 'Over uskutočniteľnosť doterajších návrhov v každodennom živote (termíny, konkrétne kroky, overenie).',
    agreement: 'Navrhni konkrétne, férové a uskutočniteľné body dohody (každý bod na nový riadok) v poli agreement_proposal.',
  };

  return [
    roleContext,
    modeInstructions[mode] || modeInstructions.auto,
    'Všetky výstupy píš prirodzenou, zdvorilou slovenčinou (vykanie).',
    'Udržuj summary stručné a prehľadné (2 až 4 vety).',
    'Ak sú priložené odborné metodické podklady, prirodzene aplikuj ich psychologické a mediačné postupy v praxi bez akademického žargónu a bez menovania interných súborov.',
    'Ak sa v rozhovore objaví násilie, vyhrážanie, nátlak alebo ohrozenie bezpečia, nastav safety_alert na true, pace_status na "slow_down" a v summary odporuč prerušenie rozhovoru a tiesňovú pomoc.',
    'V poli agreement_proposal vráť prázdny reťazec "", ak teraz dohodu nenavrhuješ.',
  ].join(' ');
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
      description: 'Návrh bodov dohody oddelených novým riadkom, alebo prázdny reťazec ak dohoda ešte nie je navrhnutá.',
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
    'detected_patterns',
    'participant_perspectives',
    'suggested_reframe',
    'agreement_proposal',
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

  const safety_alert = obj.safety_alert === true;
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
    detected_patterns: safety_alert ? [] : detected_patterns,
    participant_perspectives: safety_alert ? [] : participant_perspectives,
    suggested_reframe: safety_alert ? '' : suggested_reframe,
    agreement_proposal: safety_alert ? null : agreement_proposal,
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
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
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
  app.use(express.json({ limit: '96kb' }));

  app.use('/api', (req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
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
    if (action === 'analyze_transcript' && transcriptText.length < 10) {
      res.status(400).json({ error: 'Vložte aspoň krátky úryvok rozhovoru (min. 10 znakov).' });
      return;
    }

    const limit = rateLimiter.check(uid, action);


    if (!limit.allowed) {

      res.status(429).json({
        error: 'Mediátora môžete požiadať znova o chvíľu.',
        retry_after: limit.retryAfter,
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

    const participants = Array.isArray(body.participants)
      ? body.participants
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim().slice(0, 60))
          .slice(0, 8)
      : [];

    const messages = Array.isArray(body.messages)
      ? (body.messages as IncomingMessage[])
          .filter((m) => m && typeof m.message === 'string' && m.message.trim().length > 0)
          .slice(-25)
          .map((m) => ({
            sender: typeof m.sender_name === 'string' ? m.sender_name.trim().slice(0, 60) : 'Účastník',
            text: String(m.message).trim().slice(0, 1500),
            isMediator: Boolean(m.is_mediator),
          }))
      : [];

    const memory = (body.caseMemory && typeof body.caseMemory === 'object' ? body.caseMemory : {}) as IncomingCaseMemory;
    const existingFacts = Array.isArray(memory.facts)
      ? memory.facts.filter((f): f is string => typeof f === 'string').slice(0, 10)
      : [];
    const existingQuestions = Array.isArray(memory.open_questions)
      ? memory.open_questions.filter((q): q is string => typeof q === 'string').slice(0, 10)
      : [];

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

    const promptLines =
      action === 'analyze_transcript'
        ? [
            'Skopírovaný rozhovor na nestrannú mediačnú analýzu:',
            transcriptText,
            ...(userQuestion ? ['', `Osobitná otázka alebo cieľ používateľa: ${userQuestion}`] : []),
            ...(knowledgeContext ? ['', knowledgeContext] : []),
          ]
        : [
            `Téma rozhovoru: ${title}`,
            `Účastníci: ${participants.join(', ') || 'Účastník 1, Účastník 2'}`,
            `Doteraz zaznamenané fakty: ${existingFacts.join(' | ') || 'žiadne'}`,
            `Otvorené otázky: ${existingQuestions.join(' | ') || 'žiadne'}`,
            '',
            'História posledných správ:',
            transcript,
            ...(action === 'private_coach'
              ? ['', `Koncept správy na súkromnú konzultáciu: ${draftMessage || '(prázdny koncept)'}`]
              : userQuestion
                ? ['', `Priama otázka pre mediátora: ${userQuestion}`]
                : []),
            ...(knowledgeContext ? ['', knowledgeContext] : []),
          ];

    rateLimiter.mark(uid, action);

    try {
      const jsonText = await generateWithRetry(
        ai,
        promptLines.join('\n'),
        buildSystemInstruction(action, mode),
      );
      const parsed = JSON.parse(jsonText) as unknown;
      const result = sanitizeMediatorOutput(parsed, existingFacts, existingQuestions);
      res.json({ ok: true, result });
    } catch (error) {
      rateLimiter.release(uid, action);
      const mapped = classifyGeminiError(error);
      console.error('[mediate] Gemini error:', mapped.status, error instanceof Error ? error.message : error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  const CASE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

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
