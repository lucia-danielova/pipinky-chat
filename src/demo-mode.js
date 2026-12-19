import { detectClientCrisisSignal } from './conflict-tools.js';

export function createDemoScenario() {
  const now = Date.now();
  const demoCase = {
    id: 'demo-case',
    case_code: 'MED-DEMO01',
    title: 'Ukážka: Domácnosť a čas',
    participants: ['Lucia', 'Peter'],
    phase: 'exploration',
    pace_status: 'active',
    case_memory: {
      facts: [
        'Obaja mali náročný pracovný týždeň a chýba jasná dohoda o rozdelení domácich úloh.',
      ],
      needs: {
        Peter: 'Potrebuje uznanie a pocit, že na domácnosť nie je sám.',
        Lucia: 'Potrebuje po práci krátky oddych a rozhovor bez výčitiek.',
      },
      open_questions: ['Ako si férovo rozdeliť domáce úlohy na najbližší týždeň?'],
    },
  };

  const demoMessages = [
    {
      id: 1,
      case_id: demoCase.id,
      sender_id: 'demo-partner',
      sender_name: 'Peter',
      message: 'Mám pocit, že posledný týždeň riešim všetko okolo domácnosti sám a vôbec ťa to nezaujíma.',
      is_mediator: false,
      message_type: 'chat',
      structured_data: null,
      agreement_id: null,
      created_at: new Date(now - 180_000).toISOString(),
    },
    {
      id: 2,
      case_id: demoCase.id,
      sender_id: 'demo-user',
      sender_name: 'Lucia',
      message: 'To vôbec nie je pravda, chodím z práce vyčerpaná a hneď na mňa vybehneš s výčitkami!',
      is_mediator: false,
      message_type: 'chat',
      structured_data: null,
      agreement_id: null,
      created_at: new Date(now - 120_000).toISOString(),
    },
    {
      id: 3,
      case_id: demoCase.id,
      sender_id: null,
      sender_name: 'AI Mediátor',
      message: 'Obaja teraz nesiete veľkú únavu — Peter túži po uznaní a podpore, Lucia po chvíľke pokoja po práci.',
      is_mediator: true,
      message_type: 'mediator',
      structured_data: {
        summary:
          'Obaja teraz nesiete veľkú únavu — Peter túži po uznaní a férovej podpore v domácnosti, Lucia potrebuje po práci krátky oddych bez výčitiek.',
        detected_patterns: ['Kritika a obranná reakcia'],
        participant_perspectives: [
          { name: 'Peter', underlying_need: 'Uznanie a pocit, že na domácnosť nie je sám' },
          { name: 'Lucia', underlying_need: 'Krátky oddych po práci a pokojný tón rozhovoru' },
        ],
        suggested_reframe:
          'Cítim sa po práci vyčerpaná a potrebujem 20 minút pokoja. Potom si spolu v kľude rozdelíme domáce úlohy tak, aby to bolo fér pre oboch.',
        safety_alert: false,
      },
      agreement_id: null,
      created_at: new Date(now - 60_000).toISOString(),
    },
  ];

  return {
    caseData: demoCase,
    messages: demoMessages,
    user: {
      id: 'demo-user',
      email: '',
      user_metadata: { display_name: 'Lucia' },
    },
    participantName: 'Lucia',
    partnerName: 'Peter',
  };
}

export function softenDemoDraft(rawText) {
  const input = String(rawText || '').trim();
  if (!input) return '';

  const splitRequested = /najviac 3|3 prehľadn|3 bod/i.test(input);
  const cleaned = input
    .replace(/^Zhrň prosím tento koncept do najviac 3[^:]*:\s*/i, '')
    .trim();

  if (splitRequested) {
    return [
      '1. Vnímam, že obaja máme teraz veľa povinností a únavy.',
      '2. Potrebujem, aby sme sa o tom rozprávali pokojne bez výčitiek.',
      '3. Navrhujem si ešte dnes dohodnúť jednoduchý a férový plán na tento týždeň.',
    ].join('\n');
  }

  if (/(nikdy|vždy len|tvoja vina|kašleš|klameš|hlúpy|neschopn|!!)/i.test(cleaned)) {
    return 'Cítim sa v tejto situácii preťažená a záleží mi na tom, aby sme sa navzájom vypočuli. Potrebujem, aby sme si pokojne povedali, čo každý z nás teraz potrebuje.';
  }

  if (/(nie je pravda|ale ty|zase začínaš|preháňaš)/i.test(cleaned)) {
    return 'Rozumiem, že to vnímaš inak. Chcem ti pokojne povedať aj môj pohľad, aby sme našli riešenie, ktoré bude fungovať pre oboch.';
  }

  return `Záleží mi na tom, aby sme našli spoločné riešenie. ${cleaned.replace(/!+/g, '.').replace(/\s+/g, ' ')}`;
}

export function buildDemoMediatorReply({ mode = 'auto', userQuestion = '', currentPhase = 'exploration' } = {}) {
  const isNeutralityCheck = /jednostrann/i.test(String(userQuestion || ''));
  const phaseOrder = ['exploration', 'needs', 'compromise', 'resolved'];
  const currentIdx = Math.max(0, phaseOrder.indexOf(currentPhase));
  const nextPhase = phaseOrder[Math.min(phaseOrder.length - 1, currentIdx + 1)];

  if (isNeutralityCheck) {
    return {
      nextPhase: currentPhase,
      paceStatus: 'calm',
      structured_data: {
        summary:
          'Ďakujem za upozornenie — chcem zostať úplne nestranný. Tvoj pohľad a potreba byť vypočutá sú rovnako dôležité ako pohľad druhej strany.',
        detected_patterns: ['Obnovenie rovnováhy v rozhovore'],
        participant_perspectives: [
          { name: 'Lucia', underlying_need: 'Rešpekt, vypočutie bez súdenia a priestor na vlastné tempo' },
          { name: 'Peter', underlying_need: 'Jasnosť v tom, ako si spoločne rozdelíte každodenné úlohy' },
        ],
        suggested_reframe:
          'Potrebujem, aby sme si najprv vypočuli, ako túto situáciu prežívam ja, skôr než budeme hľadať konkrétny plán.',
        safety_alert: false,
      },
    };
  }

  if (mode === 'agreement' || nextPhase === 'resolved') {
    return {
      nextPhase: 'resolved',
      paceStatus: 'calm',
      structured_data: {
        summary:
          'Pripravil som konkrétny návrh férovej dohody, ktorý zohľadňuje potreby oboch strán.',
        detected_patterns: ['Spoločné hľadanie riešenia'],
        participant_perspectives: [
          { name: 'Lucia', underlying_need: '20 minút pokoja po príchode z práce' },
          { name: 'Peter', underlying_need: 'Zdieľaná zodpovednosť za domácnosť počas týždňa' },
        ],
        suggested_reframe:
          'Súhlasím s týmto rozdelením na skúšobný týždeň a v nedeľu si povieme, ako nám funguje.',
        agreement_proposal:
          '1. Po príchode z práce má každý 20 minút bez riešenia povinností.\n2. V pondelok, stredu a piatok rieši večeru a kuchyňu Peter; v utorok, štvrtok a sobotu Lucia.\n3. V nedeľu večer si za 10 minút pokojne povieme, či rozdelenie vyhovuje obom.',
        safety_alert: false,
      },
    };
  }

  if (mode === 'needs' || nextPhase === 'needs') {
    return {
      nextPhase: 'needs',
      paceStatus: 'calm',
      structured_data: {
        summary:
          'Posunuli sme sa k jadru: pod výčitkami sa skrýva spoločná túžba po pokoji, férovosti a vzájomnej opore.',
        detected_patterns: ['Prechod od výčitiek k potrebám'],
        participant_perspectives: [
          { name: 'Lucia', underlying_need: 'Oddych po práci a rešpektujúci tón bez tlaku' },
          { name: 'Peter', underlying_need: 'Istota, že na domácnosť nie je sám a jeho snaha je videná' },
        ],
        suggested_reframe:
          'Vážim si, koľko toho doma robíš. Poďme si dnes nastaviť rozdelenie tak, aby sme mali obaja čas aj na oddych.',
        safety_alert: false,
      },
    };
  }

  return {
    nextPhase: 'compromise',
    paceStatus: 'calm',
    structured_data: {
      summary:
        'Obaja ste už pomenovali, čo potrebujete. Teraz môžeme navrhnúť jeden konkrétny malý krok na najbližší týždeň.',
      detected_patterns: ['Konštruktívny krok ku kompromisu'],
      participant_perspectives: [
        { name: 'Lucia', underlying_need: 'Jasný čas na vydýchnutie po práci' },
        { name: 'Peter', underlying_need: 'Jasný plán domácich povinností bez pripomínania' },
      ],
      suggested_reframe:
        'Navrhujem skúsiť na tento týždeň striedanie varenia a upratovania po dňoch. Ako ti to znie?',
      safety_alert: false,
    },
  };
}

export function buildDemoTranscriptAnalysis(transcript) {
  const text = String(transcript || '').trim();
  const crisis = detectClientCrisisSignal(text);
  const plain = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const sharp = /(nikdy|vzdy|vina|klame|vycit|obvin)/i.test(plain);
  return {
    summary: crisis.triggered
      ? 'V úryvku je signál ohrozenia. Mediácia sa v takom prípade zastaví a má prednosť bezpečie.'
      : sharp
        ? 'V úryvku je cítiť napätie a vzájomné obviňovanie. Obe strany potrebujú spomaliť a pomenovať, čo im chýba, bez útoku.'
        : 'V úryvku je priestor na pokojnejší rozhovor. Dá sa z neho vytiahnuť spoločný cieľ a jeden malý konkrétny krok.',
    safety_alert: crisis.triggered,
    detected_patterns: sharp ? ['Obviňovanie a obrana'] : ['Hľadanie dohody'],
    participant_perspectives: [
      { name: 'Prvá strana', underlying_need: 'Byť vypočutá a mať férový podiel na riešení' },
      { name: 'Druhá strana', underlying_need: 'Pokoj, rešpekt a jasný plán bez tlaku' },
    ],
    suggested_reframe:
      'Chcem, aby sme si najprv povedali, čo každý z nás teraz potrebuje, a potom si dohodli jeden konkrétny krok na tento týždeň.',
    agreement_proposal:
      '1. Najbližších 20 minút hovoríme bez výčitiek.\n2. Vyberieme jednu konkrétnu úlohu, ktorú si rozdelíme.\n3. V nedeľu si povieme, či nám to funguje.',
  };
}

export function buildDemoPartnerReply(userText) {
  const text = String(userText || '').trim();
  if (/(prepáč|prepac|vážim|vazim|rozumiem|skúsme|skusme|navrhujem|dohodn)/i.test(text)) {
    return 'Ďakujem, že to hovoríš takto pokojne. Keď si dáme po práci chvíľu pauzu a rozdelíme si dni, bude to pre mňa oveľa ľahšie.';
  }
  return 'Chápem, že si po práci unavená. Nechcem sa hádať — len by mi pomohlo vedieť, s čím presne môžem počítať.';
}
