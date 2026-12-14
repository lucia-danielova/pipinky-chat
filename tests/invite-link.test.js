import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PUBLIC_APP_ORIGIN,
  PUBLIC_APP_PATHNAME,
  buildInviteUrl,
  isLocalOrAppOrigin,
  parseInviteFromLocation,
  parseInviteInput,
  resolvePublicShareBase,
} from '../src/invite-link.js';
import { createLocalSupabaseClient } from '../src/local-supabase.js';

test('buildInviteUrl puts code and encoded password in hash fragment only', () => {
  const url = buildInviteUrl('https://mediacia.example', '/app/', 'med-a1b2c3', 'most#24&a=b č');
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://mediacia.example');
  assert.equal(parsed.pathname, '/app/');
  assert.equal(parsed.search, '');
  assert.ok(parsed.hash.startsWith('#invite=MED-A1B2C3&p='));

  const decoded = parseInviteFromLocation(parsed);
  assert.deepEqual(decoded, {
    code: 'MED-A1B2C3',
    password: 'most#24&a=b č',
    source: 'hash',
  });
});

test('parseInviteFromLocation supports legacy ?case= links', () => {
  const decoded = parseInviteFromLocation({ search: '?case=med-deadbe', hash: '' });
  assert.deepEqual(decoded, {
    code: 'MED-DEADBE',
    password: '',
    source: 'query',
  });
});

test('parseInviteInput extracts code and password from pasted shareable URL or multi-line text', () => {
  const shareUrl = buildInviteUrl('https://mediacia.example', '/', 'MED-1234AB', 'pokoj-99');
  assert.deepEqual(parseInviteInput(shareUrl), {
    code: 'MED-1234AB',
    password: 'pokoj-99',
  });

  const textInvite = `Pozvánka do mediačného prípadu\nOdkaz: ${shareUrl}\nKód prípadu: MED-1234AB\nHeslo: pokoj-99`;
  assert.deepEqual(parseInviteInput(textInvite), {
    code: 'MED-1234AB',
    password: 'pokoj-99',
  });

  const manualText = 'Kód prípadu: MED-FFEEDD\nHeslo: svetlo-42';
  assert.deepEqual(parseInviteInput(manualText), {
    code: 'MED-FFEEDD',
    password: 'svetlo-42',
  });
});

test('buildInviteUrl and parseInviteFromLocation preserve optional title and inviter in hash', () => {
  const url = buildInviteUrl('https://example.com', '/pipinky-chat/', 'MED-ABCDEF', 'pokoj-12', {
    title: 'Rodičovská dohoda',
    inviter: 'Lucia',
  });
  const parsed = parseInviteFromLocation(new URL(url));
  assert.equal(parsed.code, 'MED-ABCDEF');
  assert.equal(parsed.password, 'pokoj-12');
  assert.equal(parsed.title, 'Rodičovská dohoda');
  assert.equal(parsed.inviter, 'Lucia');
});

test('resolvePublicShareBase replaces Capacitor/localhost origins with public web URL', () => {
  assert.equal(isLocalOrAppOrigin('https://localhost'), true);
  assert.equal(isLocalOrAppOrigin('http://localhost:3000'), true);
  assert.equal(isLocalOrAppOrigin('capacitor://localhost'), true);
  assert.equal(isLocalOrAppOrigin('https://lucia-danielova.github.io'), false);

  assert.deepEqual(resolvePublicShareBase('https://localhost', '/'), {
    origin: PUBLIC_APP_ORIGIN,
    pathname: PUBLIC_APP_PATHNAME,
  });
  assert.deepEqual(resolvePublicShareBase('http://127.0.0.1:3000', '/'), {
    origin: PUBLIC_APP_ORIGIN,
    pathname: PUBLIC_APP_PATHNAME,
  });
  assert.deepEqual(resolvePublicShareBase('https://lucia-danielova.github.io', '/pipinky-chat/'), {
    origin: 'https://lucia-danielova.github.io',
    pathname: '/pipinky-chat/',
  });
  assert.deepEqual(
    resolvePublicShareBase('https://localhost', '/', {
      publicBaseUrl: 'https://mediator.example/app/',
    }),
    { origin: 'https://mediator.example', pathname: '/app/' },
  );
});

test('end-to-end: create new chat, generate shareable link, join via link, and exchange messages', async () => {
  const sharedStorage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (sharedStorage.has(k) ? sharedStorage.get(k) : null),
    setItem: (k, v) => sharedStorage.set(k, String(v)),
    removeItem: (k) => sharedStorage.delete(k),
  };

  // Session 1: Creator (Anna) creates a new chat
  const sessionA = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (sessionA.has(k) ? sessionA.get(k) : null),
    setItem: (k, v) => sessionA.set(k, String(v)),
    removeItem: (k) => sessionA.delete(k),
  };
  const clientA = createLocalSupabaseClient();
  const authA = await clientA.auth.signInAnonymously({ options: { data: { display_name: 'Anna' } } });
  assert.equal(authA.error, null);

  const roomPassword = 'most-47';
  const created = await clientA.rpc('create_conflict_case', {
    p_title: 'Dohoda o domácich povinnostiach',
    p_password: roomPassword,
    p_participants: ['Anna', 'Boris'],
    p_creator_name: 'Anna',
  });
  assert.equal(created.error, null);
  assert.match(created.data.case_code, /^MED-[A-F0-9]{6}$/);

  // Generate shareable invite link
  const shareUrl = buildInviteUrl('http://127.0.0.1:3000', '/', created.data.case_code, roomPassword);
  const parsedUrl = new URL(shareUrl);
  assert.equal(parsedUrl.search, '');
  assert.ok(parsedUrl.hash.includes('invite=MED-'));

  // Anna posts first message
  const msgA = await clientA.from('chat_messages').insert({
    case_id: created.data.id,
    sender_id: authA.data.user.id,
    sender_name: 'Anna',
    message: 'Chcela by som sa pokojne dohodnúť na upratovaní cez týždeň.',
  });
  assert.equal(msgA.error, null);

  // Session 2: Recipient (Boris) opens the shareable invite link
  const sessionB = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (sessionB.has(k) ? sessionB.get(k) : null),
    setItem: (k, v) => sessionB.set(k, String(v)),
    removeItem: (k) => sessionB.delete(k),
  };
  const clientB = createLocalSupabaseClient();
  const authB = await clientB.auth.signInAnonymously();
  assert.equal(authB.error, null);

  const incomingInvite = parseInviteFromLocation(parsedUrl);
  assert.ok(incomingInvite);
  assert.equal(incomingInvite.code, created.data.case_code);
  assert.equal(incomingInvite.password, roomPassword);

  // Step 1: auto-verify via invite link
  const preview = await clientB.rpc('join_conflict_case', {
    p_case_code: incomingInvite.code,
    p_password: incomingInvite.password,
  });
  assert.equal(preview.error, null);
  assert.equal(preview.data.title, 'Dohoda o domácich povinnostiach');
  assert.deepEqual(preview.data.participants, ['Anna', 'Boris']);
  assert.deepEqual(preview.data.occupied_names, ['Anna']);

  // Step 2: Boris picks his name and enters
  const joined = await clientB.rpc('join_conflict_case', {
    p_case_code: incomingInvite.code,
    p_password: incomingInvite.password,
    p_participant_name: 'Boris',
  });
  assert.equal(joined.error, null);

  // Boris reads Anna's message and replies
  const history = await clientB
    .from('chat_messages')
    .select('sender_name, message')
    .eq('case_id', created.data.id)
    .order('created_at', { ascending: true });
  assert.equal(history.error, null);
  assert.equal(history.data.length, 1);
  assert.equal(history.data[0].sender_name, 'Anna');

  const msgB = await clientB.from('chat_messages').insert({
    case_id: created.data.id,
    sender_id: authB.data.user.id,
    sender_name: 'Boris',
    message: 'Súhlasím, navrhujem rozdeliť si dni tak, aby to vyhovovalo obom.',
  });
  assert.equal(msgB.error, null);

  const updatedHistory = await clientB
    .from('chat_messages')
    .select('sender_name, message')
    .eq('case_id', created.data.id)
    .order('created_at', { ascending: true });
  assert.equal(updatedHistory.data.length, 2);
  assert.equal(updatedHistory.data[1].sender_name, 'Boris');
});

test('buildInviteUrl with token + e2eeKey omits password from URL and round-trips in hash', () => {
  const url = buildInviteUrl('https://mediacia.example', '/', 'MED-CAFE01', 'tajne-heslo', {
    token: 'tkn_24h_secret_value',
    e2eeKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    title: 'Financie',
    inviter: 'Lucia',
  });
  const parsedUrl = new URL(url);
  assert.equal(parsedUrl.search, '');
  assert.ok(!parsedUrl.hash.includes('tajne-heslo'));

  const parsed = parseInviteFromLocation(parsedUrl);
  assert.equal(parsed.code, 'MED-CAFE01');
  assert.equal(parsed.password, '');
  assert.equal(parsed.token, 'tkn_24h_secret_value');
  assert.equal(parsed.e2eeKey, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');

  const inputParsed = parseInviteInput(url);
  assert.equal(inputParsed.token, 'tkn_24h_secret_value');
  assert.equal(inputParsed.e2eeKey, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
});

test('joining with custom p_display_name overrides generic slot label', async () => {
  const sharedStorage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (sharedStorage.has(k) ? sharedStorage.get(k) : null),
    setItem: (k, v) => sharedStorage.set(k, String(v)),
    removeItem: (k) => sharedStorage.delete(k),
  };
  const sessionA = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (sessionA.has(k) ? sessionA.get(k) : null),
    setItem: (k, v) => sessionA.set(k, String(v)),
    removeItem: (k) => sessionA.delete(k),
  };

  const creator = createLocalSupabaseClient();
  await creator.auth.signInAnonymously({ options: { data: { display_name: 'Lucia' } } });
  const created = await creator.rpc('create_conflict_case', {
    p_title: 'Domácnosť',
    p_password: 'most-11',
    p_participants: ['Lucia', 'Účastník 2'],
    p_creator_name: 'Lucia',
  });
  assert.equal(created.error, null);

  const sessionB = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (sessionB.has(k) ? sessionB.get(k) : null),
    setItem: (k, v) => sessionB.set(k, String(v)),
    removeItem: (k) => sessionB.delete(k),
  };
  const guest = createLocalSupabaseClient();
  const guestAuth = await guest.auth.signInAnonymously();
  const joined = await guest.rpc('join_conflict_case', {
    p_case_code: created.data.case_code,
    p_password: 'most-11',
    p_participant_name: 'Účastník 2',
    p_display_name: 'Peter',
  });
  assert.equal(joined.error, null);
  assert.equal(joined.data.display_name, 'Peter');

  const msg = await guest.from('chat_messages').insert({
    case_id: created.data.id,
    sender_id: guestAuth.data.user.id,
    sender_name: 'Peter',
    message: 'Ahoj Lucia, som tu.',
  });
  assert.equal(msg.error, null);
  assert.equal(msg.data.sender_name, 'Peter');
});
