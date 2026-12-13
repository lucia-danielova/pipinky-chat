import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import {
  loadKnowledgeBase,
  normalizeText,
  selectRelevantKnowledge,
  splitMarkdownIntoChunks,
  tokenize,
} from '../server-lib/knowledge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const KNOWLEDGE_DIR = path.resolve(__dirname, '../knowledge');

test('normalizeText, tokenize, and splitMarkdownIntoChunks handle Slovak diacritics cleanly', () => {
  assert.equal(normalizeText('Nenásilná komunikácia — Riešenie!'), 'nenasilna komunikacia riesenie');
  const tokens = tokenize('Ako povedať svoju potrebu bez kritiky a mlčania');
  assert.ok(tokens.includes('povedat'));
  assert.ok(tokens.includes('potrebu'));
  assert.ok(tokens.includes('kritiky'));
  assert.ok(!tokens.includes('ako'));

  const chunks = splitMarkdownIntoChunks(
    '# Kniha\n\n## Prvý princíp\nText o empatii.\n\n## Druhý princíp\nText o dohode.',
    'test.md',
  );
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].title, 'Kniha');
  assert.equal(chunks[0].section, 'Prvý princíp');
  assert.equal(chunks[1].section, 'Druhý princíp');
});

test('loadKnowledgeBase loads foundation docs and ignores README and missing paths', () => {
  const chunks = loadKnowledgeBase(KNOWLEDGE_DIR);
  assert.ok(chunks.length >= 10);
  const sources = new Set(chunks.map((c) => c.source));
  assert.ok(!sources.has('README.md'));
  assert.ok(sources.has('01-nenasilna-komunikacia-nvc.md'));
  assert.ok(sources.has('02-parova-komunikacia-gottman.md'));
  assert.ok(sources.has('03-harvardske-vyjednavanie-a-dohody.md'));
  assert.ok(sources.has('04-deeskalacia-hranice-a-bezpecie.md'));
  assert.ok(sources.has('05-mediacne-fazy-a-aktivne-pocuvanie.md'));

  assert.deepEqual(loadKnowledgeBase(path.resolve(__dirname, '../does-not-exist-kb')), []);
});

test('selectRelevantKnowledge retrieves matching methodology for Gottman, NVC, agreements, and safety', () => {
  const chunks = loadKnowledgeBase(KNOWLEDGE_DIR);

  const gottman = selectRelevantKnowledge(chunks, {
    queryText: 'Stále ma len kritizuješ, si sarkastický a potom mlčíš a odchádzaš z izby.',
    mode: 'auto',
  });
  assert.ok(gottman.selected.some((c) => c.source === '02-parova-komunikacia-gottman.md'));

  const nvc = selectRelevantKnowledge(chunks, {
    queryText: 'Ako povedať svoju potrebu bez obviňovania v súkromnej konzultácii?',
    action: 'private_coach',
    mode: 'reframe',
  });
  assert.ok(nvc.selected.some((c) => c.source === '01-nenasilna-komunikacia-nvc.md'));

  const agreement = selectRelevantKnowledge(chunks, {
    queryText: 'Chceme uzavrieť férovú dohodu o termínoch, peniazoch a pravidlách.',
    mode: 'agreement',
  });
  assert.ok(agreement.selected.some((c) => c.source === '03-harvardske-vyjednavanie-a-dohody.md'));

  const safety = selectRelevantKnowledge(chunks, {
    queryText: 'Vyhráža sa mi, kontroluje mi mobil a manipuluje ma, mám strach.',
    mode: 'auto',
  });
  assert.ok(safety.selected.some((c) => c.source === '04-deeskalacia-hranice-a-bezpecie.md'));
  assert.ok(safety.formatted.includes('0800 212 212'));

  const capped = selectRelevantKnowledge(chunks, {
    queryText: 'kritika dohoda potreba deeskalácia mediácia',
    maxChunks: 2,
    maxChars: 900,
  });
  assert.ok(capped.selected.length <= 2);
  assert.ok(capped.formatted.length <= 900);
});
