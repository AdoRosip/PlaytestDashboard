import { describe, it, expect } from 'vitest';
import type { FilterState, Question, Response, Tester } from './types';
import {
  computeFilteredTesterIds,
  filterResponsesByTesterIds,
  filterTestersByIds,
  hasActiveFilters,
  countActiveFilters,
  sentimentBand,
} from './filtering';
import { computeNormalizedScore } from './scoring';

// ─── Fixture builders ────────────────────────────────────────────────────────

function tester(id: string, overrides: Partial<Tester> = {}): Tester {
  return {
    id,
    testerId: id,
    email: '',
    discord: '',
    segments: {},
    ageGroup: '',
    country: '',
    gamingProfile: '',
    hardware: '',
    similarGamesPlayed: [],
    rawProfileJson: {},
    ...overrides,
  };
}

function question(id: string, text: string, overrides: Partial<Question> = {}): Question {
  return {
    id,
    projectId: 'p',
    text,
    type: 'rating_1_5',
    categoryId: null,
    sourceColumn: id,
    ...overrides,
  };
}

function response(testerId: string | null, questionId: string, overrides: Partial<Response> = {}): Response {
  return {
    id: `${testerId}_${questionId}_${Math.random()}`,
    projectId: 'p',
    testerId,
    questionId,
    rawAnswer: '',
    numericValue: null,
    normalizedScore: null,
    submittedAt: '',
    matchStatus: 'matched',
    ...overrides,
  };
}

const noFilters: FilterState = {
  ageGroups: [],
  genders: [],
  continents: [],
  hardwareTiers: [],
  sessionPlaytime: null,
  playerSentiment: null,
  playedFactorio: false,
  playedSatisfactory: false,
  playsSimilarGames: false,
  excludeStraightLiners: false,
  excludeSentimentOutliers: false,
};

const f = (patch: Partial<FilterState>): FilterState => ({ ...noFilters, ...patch });

function ids(input: ReturnType<typeof computeFilteredTesterIds>): string[] {
  return input === null ? [] : [...input].sort();
}

// ─── hasActiveFilters / countActiveFilters ───────────────────────────────────

describe('hasActiveFilters', () => {
  it('is false for the empty filter state', () => {
    expect(hasActiveFilters(noFilters)).toBe(false);
  });

  it('is true when any single dimension is set', () => {
    expect(hasActiveFilters(f({ ageGroups: ['25-34'] }))).toBe(true);
    expect(hasActiveFilters(f({ sessionPlaytime: '1-3h' }))).toBe(true);
    expect(hasActiveFilters(f({ playedFactorio: true }))).toBe(true);
  });
});

describe('countActiveFilters', () => {
  it('counts each selected value plus each toggle', () => {
    expect(countActiveFilters(noFilters)).toBe(0);
    expect(
      countActiveFilters(
        f({ ageGroups: ['18-24', '25-34'], continents: ['Europe'], sessionPlaytime: '6h+', playedFactorio: true }),
      ),
    ).toBe(2 + 1 + 1 + 1);
  });
});

// ─── computeFilteredTesterIds ────────────────────────────────────────────────

describe('computeFilteredTesterIds', () => {
  it('returns null (no filtering) when no filter is active', () => {
    const testers = [tester('a'), tester('b')];
    expect(computeFilteredTesterIds({ testers, responses: [], questions: [], filters: noFilters })).toBeNull();
  });

  it('matches age group with OR semantics within the dimension', () => {
    const testers = [
      tester('a', { ageGroup: '18-24' }),
      tester('b', { ageGroup: '25-34' }),
      tester('c', { ageGroup: '35-44' }),
    ];
    const result = computeFilteredTesterIds({
      testers, responses: [], questions: [], filters: f({ ageGroups: ['18-24', '25-34'] }),
    });
    expect(ids(result)).toEqual(['a', 'b']);
  });

  it('uses tester.country, falling back to segments.country for regions', () => {
    const testers = [
      tester('a', { country: 'Germany' }),
      tester('b', { segments: { country: 'Germany' } }),
      tester('c', { country: 'France' }),
    ];
    const result = computeFilteredTesterIds({
      testers, responses: [], questions: [], filters: f({ continents: ['Europe'] }),
    });
    expect(ids(result)).toEqual(['a', 'b', 'c']);
  });

  it('treats a missing hardware tier as "Unknown"', () => {
    const testers = [
      tester('a', { segments: { hardware_tier: 'High' } }),
      tester('b', {}), // no hardware tier → Unknown
    ];
    expect(
      ids(computeFilteredTesterIds({ testers, responses: [], questions: [], filters: f({ hardwareTiers: ['Unknown'] }) })),
    ).toEqual(['b']);
    expect(
      ids(computeFilteredTesterIds({ testers, responses: [], questions: [], filters: f({ hardwareTiers: ['High'] }) })),
    ).toEqual(['a']);
  });

  it('excludes testers with no gender when a gender filter is active', () => {
    const testers = [
      tester('a', { segments: { gender: 'Male' } }),
      tester('b', {}), // no gender
    ];
    expect(
      ids(computeFilteredTesterIds({ testers, responses: [], questions: [], filters: f({ genders: ['Male'] }) })),
    ).toEqual(['a']);
  });

  it('AND-combines dimensions: a tester must satisfy every active dimension', () => {
    const testers = [
      tester('a', { ageGroup: '25-34', country: 'Germany' }),
      tester('b', { ageGroup: '25-34', country: 'Japan' }),
      tester('c', { ageGroup: '18-24', country: 'Germany' }),
    ];
    const result = computeFilteredTesterIds({
      testers, responses: [], questions: [],
      filters: f({ ageGroups: ['25-34'], continents: ['Europe'] }),
    });
    expect(ids(result)).toEqual(['a']);
  });

  describe('session playtime', () => {
    const q = question('q_play', 'Approximately how many hours did you play?');
    const testers = [
      tester('a'), tester('b'), tester('c'), tester('d'), tester('e'),
    ];
    const responses = [
      response('a', 'q_play', { numericValue: 0.5 }),
      response('b', 'q_play', { numericValue: 1 }),   // boundary: 1-3h (inclusive lower)
      response('c', 'q_play', { numericValue: 3 }),   // boundary: 1-3h (inclusive upper)
      response('d', 'q_play', { numericValue: 6 }),   // boundary: 3-6h (inclusive upper)
      response('e', 'q_play', { numericValue: 7 }),
    ];

    it('buckets numeric playtime at the correct boundaries', () => {
      const run = (bucket: FilterState['sessionPlaytime']) =>
        ids(computeFilteredTesterIds({ testers, responses, questions: [q], filters: f({ sessionPlaytime: bucket }) }));
      expect(run('<1h')).toEqual(['a']);
      expect(run('1-3h')).toEqual(['b', 'c']);
      expect(run('3-6h')).toEqual(['d']);
      expect(run('6h+')).toEqual(['e']);
    });

    it('drops testers whose playtime answer is non-numeric or absent', () => {
      // "3h 10m" style answers parse to numericValue null and are silently excluded.
      const t = [tester('x'), tester('y')];
      const r = [
        response('x', 'q_play', { rawAnswer: '3h 10m', numericValue: null }),
        // y did not answer the playtime question at all
        response('y', 'q_other', { numericValue: 5 }),
      ];
      const result = computeFilteredTesterIds({ testers: t, responses: r, questions: [q], filters: f({ sessionPlaytime: '3-6h' }) });
      expect(ids(result)).toEqual([]);
    });

    it('reads a Portal Duration question as minutes, whatever its wording', () => {
      const dq = question('q_dur', 'Roughly how long did you play in total?', { type: 'duration' });
      const t = [tester('a'), tester('b'), tester('c'), tester('d')];
      const r = [
        response('a', 'q_dur', { rawAnswer: '45' }),
        response('b', 'q_dur', { rawAnswer: '180' }),  // exactly 3h → 1-3h
        response('c', 'q_dur', { rawAnswer: '320' }),
        response('d', 'q_dur', { rawAnswer: '540' }),
      ];
      const run = (bucket: FilterState['sessionPlaytime']) =>
        ids(computeFilteredTesterIds({ testers: t, responses: r, questions: [dq], filters: f({ sessionPlaytime: bucket }) }));
      expect(run('<1h')).toEqual(['a']);
      expect(run('1-3h')).toEqual(['b']);
      expect(run('3-6h')).toEqual(['c']);
      expect(run('6h+')).toEqual(['d']);
    });
  });

  describe('played-game background filter', () => {
    // Question must live in cat_01 to be recognised.
    const fq = question('q_fac', 'How many hours do you have on Factorio?', { categoryId: 'cat_01' });

    it('includes testers with a positive numeric answer and excludes 0/no/none', () => {
      const testers = [tester('a'), tester('b'), tester('c'), tester('d')];
      const responses = [
        response('a', 'q_fac', { numericValue: 120 }),
        response('b', 'q_fac', { rawAnswer: 'yes', numericValue: null }),
        response('c', 'q_fac', { rawAnswer: 'no', numericValue: null }),
        response('d', 'q_fac', { rawAnswer: '0', numericValue: 0 }),
      ];
      const result = computeFilteredTesterIds({ testers, responses, questions: [fq], filters: f({ playedFactorio: true }) });
      expect(ids(result)).toEqual(['a', 'b']);
    });

    it('matches nobody when the background question is not in cat_01', () => {
      const wrongCat = question('q_fac', 'How many hours do you have on Factorio?', { categoryId: 'cat_99' });
      const testers = [tester('a')];
      const responses = [response('a', 'q_fac', { numericValue: 120 })];
      const result = computeFilteredTesterIds({ testers, responses, questions: [wrongCat], filters: f({ playedFactorio: true }) });
      expect(ids(result)).toEqual([]);
    });
  });

  it('keeps only testers with Steam hours in the similar games', () => {
    const steam = (similarHours?: number) => ({ profile: { steam: { match: { genreHours: 0, similarHours } } } });
    const testers = [tester('plays', steam(30)), tester('owns-only', steam(0)), tester('no-data', steam(undefined)), tester('no-steam')];
    const result = computeFilteredTesterIds({ testers, responses: [], questions: [], filters: f({ playsSimilarGames: true }) });
    expect(ids(result)).toEqual(['plays']);
  });

  describe('data-quality exclusions', () => {
    const sl = tester('sl', {
      quality: { benchmarkN: 10, sentiment: 'typical', straightLining: true, flags: [{ type: 'straight_liner', detail: '' }] },
    });
    const harsh = tester('harsh', {
      quality: { benchmarkN: 10, sentiment: 'harsh', straightLining: false, flags: [{ type: 'harsh_critic', detail: '' }] },
    });
    const generous = tester('generous', {
      quality: { benchmarkN: 10, sentiment: 'generous', straightLining: false, flags: [{ type: 'overly_positive', detail: '' }] },
    });
    const normal = tester('normal', {
      quality: { benchmarkN: 10, sentiment: 'typical', straightLining: false, flags: [] },
    });
    const all = [sl, harsh, generous, normal];

    it('excludeStraightLiners drops only straight-liners', () => {
      const result = computeFilteredTesterIds({ testers: all, responses: [], questions: [], filters: f({ excludeStraightLiners: true }) });
      expect(ids(result)).toEqual(['generous', 'harsh', 'normal']);
    });

    it('excludeSentimentOutliers drops outliers in both directions (harsh + generous)', () => {
      const result = computeFilteredTesterIds({ testers: all, responses: [], questions: [], filters: f({ excludeSentimentOutliers: true }) });
      expect(ids(result)).toEqual(['normal', 'sl']);
    });

    it('both exclusions combine', () => {
      const result = computeFilteredTesterIds({ testers: all, responses: [], questions: [], filters: f({ excludeStraightLiners: true, excludeSentimentOutliers: true }) });
      expect(ids(result)).toEqual(['normal']);
    });
  });

  describe('player sentiment band', () => {
    // Bands key off the "overall enjoyment" question, displayed on its 1–5 scale:
    // <3 detractors · 3–4 almost believers · >4 believers.
    const enjoyQ = question('enjoy', 'How much did you enjoy the game overall?', {
      scaleMin: 1,
      scaleMax: 5,
    });
    const testers = [
      tester('det'), tester('low_edge'), tester('mid'),
      tester('high_edge'), tester('bel'), tester('unrated'),
    ];
    const scoredResponse = (testerId: string, rating: number) => response(testerId, 'enjoy', {
      numericValue: rating,
      normalizedScore: computeNormalizedScore(enjoyQ, rating),
    });
    const responses = [
      scoredResponse('det', 2.1),
      scoredResponse('low_edge', 3),
      scoredResponse('mid', 3.5),
      scoredResponse('high_edge', 4),
      scoredResponse('bel', 4.8),
      // 'unrated' never answered the enjoyment question → unclassified
    ];
    const questions = [enjoyQ];

    it('selects only the almost-believers band (3–4 inclusive)', () => {
      const result = computeFilteredTesterIds({
        testers, responses, questions, filters: f({ playerSentiment: 'almost_believers' }),
      });
      expect(ids(result)).toEqual(['high_edge', 'low_edge', 'mid']);
    });

    it('selects detractors and believers, excluding unrated testers', () => {
      expect(
        ids(computeFilteredTesterIds({ testers, responses, questions, filters: f({ playerSentiment: 'detractors' }) })),
      ).toEqual(['det']);
      expect(
        ids(computeFilteredTesterIds({ testers, responses, questions, filters: f({ playerSentiment: 'believers' }) })),
      ).toEqual(['bel']);
    });
  });
});

describe('sentimentBand', () => {
  it('classifies by enjoyment rating with inclusive 3–4 almost-believers band', () => {
    expect(sentimentBand(undefined)).toBeNull();
    expect(sentimentBand(2.9)).toBe('detractors');
    expect(sentimentBand(3.0)).toBe('almost_believers');
    expect(sentimentBand(4.0)).toBe('almost_believers');
    expect(sentimentBand(4.1)).toBe('believers');
  });
});

// ─── filterResponsesByTesterIds / filterTestersByIds ─────────────────────────

describe('filterResponsesByTesterIds', () => {
  const responses = [
    response('a', 'q1'),
    response('b', 'q1'),
    response(null, 'q1'), // unattributed response
  ];

  it('returns all responses unchanged when ids is null', () => {
    expect(filterResponsesByTesterIds(responses, null)).toBe(responses);
  });

  it('keeps only matching testers when a tester filter is active', () => {
    const kept = filterResponsesByTesterIds(responses, new Set(['a']));
    expect(kept.map((r) => r.testerId)).toEqual(['a']);
  });
});

describe('filterTestersByIds', () => {
  const testers = [tester('a'), tester('b'), tester('c')];

  it('returns all testers when ids is null', () => {
    expect(filterTestersByIds(testers, null)).toBe(testers);
  });

  it('keeps only testers in the id set', () => {
    expect(filterTestersByIds(testers, new Set(['a', 'c'])).map((t) => t.id)).toEqual(['a', 'c']);
  });
});
