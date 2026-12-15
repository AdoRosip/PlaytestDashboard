export type QuestionType =
  | 'rating_1_5'
  | 'rating_1_10'
  | 'yes_no'
  | 'multiple_choice'
  | 'free_text'
  | 'duration'
  | 'file_upload'
  | 'ranking'
  | 'timestamp'
  | 'internal_admin'
  | 'unknown';

export type SegmentKey =
  | 'age_group'
  | 'gender'
  | 'country'
  | 'employment'
  | 'availability'
  | 'platform'
  | 'gamer_type'
  | 'gaming_pref'
  | 'gaming_hours'
  | 'industry'
  | 'hardware_tier'
  | 'has_controller'
  | 'has_mic'
  | 'genres'
  | 'playstyles';

export type TesterSegments = Partial<Record<SegmentKey, string>>;

export const SEGMENT_LABELS: Record<SegmentKey, string> = {
  age_group:      'Age Group',
  gender:         'Gender',
  country:        'Country',
  employment:     'Employment',
  availability:   'Availability',
  platform:       'Platform',
  gamer_type:     'Gamer Type',
  gaming_pref:    'Gaming Prefs',
  gaming_hours:   'Hours / week',
  industry:       'Industry',
  hardware_tier:  'Hardware Tier',
  has_controller: 'Controller',
  has_mic:        'Microphone',
  genres:         'Genres',
  playstyles:     'Playstyles',
};

export type Severity = 'Low' | 'Medium' | 'High' | 'Critical';
export type Priority = 'Low' | 'Medium' | 'High' | 'Critical';
export type MatchStatus = 'matched' | 'unmatched' | 'needs_check';

// ── Tester data-quality / outlier flags ──────────────────────────────────────
// Two distinct concepts: sentiment outliers (harsh / overly positive raters —
// usually legitimate feedback you want to *read*) and quality outliers
// (straight-liners — low-information noise you may want to *exclude*).
export type TesterFlagType = 'harsh_critic' | 'overly_positive' | 'straight_liner';

export interface TesterFlag {
  type: TesterFlagType;
  detail: string; // human-readable reason, e.g. "Scored 38 vs 67 group · 2.8σ below"
}

export interface TesterQuality {
  benchmarkN: number;            // number of benchmark rating responses
  avgNorm?: number;              // mean normalized (0–100) benchmark score
  avgRating?: number;            // avgNorm on a 1–5 display scale
  severity?: number;            // shrunk per-question deviation (rater leniency/severity)
  robustZ?: number;             // severity standardized via median + MAD
  sentiment: 'harsh' | 'generous' | 'typical';
  straightLining: boolean;
  flags: TesterFlag[];
}

export interface Tester {
  id: string;
  testerId: string;
  anonymous?: boolean;
  username?: string;
  submittedAt?: string;
  profile?: TesterRegistryProfile;
  files?: TesterFile[];
  comments?: { text: string; createdAt: string }[];
  /** Stable cross-game registry id from Playlytix (absent for unmatched testers). */
  playlytixId?: number;
  /**
   * Whether this tester's email was found in the Playlytix registry.
   * `true` = matched, `false` = looked up but NOT found (email not in registry),
   * `undefined` = not looked up (registry backend off or lookup failed) — so we
   * don't falsely flag everyone as unmatched when we simply didn't check.
   */
  inRegistry?: boolean;
  email: string;
  discord: string;
  segments: TesterSegments;
  // convenience fields derived from segments for filtering / export
  ageGroup: string;
  country: string;
  gamingProfile: string;
  hardware: string;
  similarGamesPlayed: string[];
  rawProfileJson: Record<string, unknown>;
  // derived
  avgRating?: number;
  isOutlier?: boolean; // convenience: harsh critic OR straight-liner (the "concerning" flags)
  quality?: TesterQuality;
}

export interface Category {
  id: string;
  projectId: string;
  name: string;
  description: string;
  order: number;
  color: string;
}

export interface Question {
  displayOrder?: number;
  description?: string;
  id: string;
  projectId: string;
  text: string;
  type: QuestionType;
  categoryId: string | null;
  sourceColumn: string;
  scaleMin?: number;
  scaleMax?: number;
  // Answer options in the form's own order, when the source provides them.
  options?: string[];
  // When true, a high numeric answer is *negative* (e.g. "how frustrated were
  // you?"). Score normalization and outlier math invert these.
  isInverseScored?: boolean;
  // derived
  avgScore?: number;
  responseCount?: number;
  lowScorePct?: number;
}

export interface Response {
  id: string;
  projectId: string;
  testerId: string | null;
  questionId: string;
  rawAnswer: string;
  numericValue: number | null;
  normalizedScore: number | null; // 0–100
  /** A ranking answer: the question's options, best first. Absent for every other type. */
  ranking?: string[];
  /** A multi-select answer: every option the tester picked. Absent for every other type. */
  choices?: string[];
  /** What the tester typed after picking "Other" on a choice question. */
  ownAnswer?: string;
  submittedAt: string;
  matchStatus: MatchStatus;
}

export interface Theme {
  id: string;
  projectId: string;
  categoryId: string | null;
  questionId: string | null;
  label: string;
  summary: string;
  frequency: number;
  severity: Severity;
  confidence: number; // 0–1
  representativeQuotes: string[];
  linkedResponseIds: string[];
  affectedCategory?: string;
  affectedQuestions?: string[];
  priority?: Priority;
}

export interface Project {
  id: string;
  name: string;
  gameName: string;
  /** Id of the GameConfig used to parse this project; projects saved before it existed resolve by gameName. */
  gameConfigId?: string;
  playtestName: string;
  createdAt: string;
  totalResponses: number;
  matchedTesters: number;
  unmatchedTesters: number;
  steamMatchGenres?: string[];
  steamMatchModes?: string[];
  /** Names of the Steam games the Portal compares this test to (`test.steamSimilarGames`). */
  steamSimilarGames?: string[];
}

/** Explicit client-facing registry allowlist; never copy the raw Portal profile. */
export interface TesterRegistryProfile {
  testedBefore?: string;
  avoidedGenres?: string[];
  languages?: string[];
  steam?: {
    gameCount?: number;
    totalHours?: number;
    /** Steam hours in the test's target genres / modes, computed by the Portal (its matchmaking numbers). */
    match?: { genreHours: number; modeHours?: number; partial?: boolean;
      /** Hours in / copies owned of the test's similar games; undefined when the test names none. */
      similarHours?: number; similarOwned?: number };
  };
  sessionLength?: string;
  playTimes?: string;
  motivations?: string;
  usesVoiceChat?: string;
  gpu?: string;
  cpu?: string;
  ram?: string;
  hasVR?: string;
  hasScreenRecorder?: string;
  internetQuality?: string;
  monthlySpend?: string;
  typicalGamePrice?: string;
  buyTiming?: string;
  wishlistHabit?: string;
  playsEarlyAccess?: string;
  mtxSpending?: string;
  discoveryChannels?: string;
  trustedVoices?: string;
  watchesReviews?: string;
  steamReviews?: string;
  gameStores?: string;
  backsCrowdfunding?: string;
}

export interface TesterFile {
  id: string;
  url?: string;
  name?: string;
  title?: string;
  mimeType?: string;
  uploadedAt?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  thumbnailUrl?: string;
  questionId?: string;
  responseId?: string;
  /**
   * Portal videos are served as a muted copy: `ready` = `url` points at it,
   * `preparing` = not made yet (`url` is absent until a later load),
   * `unavailable` = it can never be made. Absent for images and older payloads.
   */
  videoState?: 'ready' | 'preparing' | 'unavailable';
  /** Present when the Portal has a parsed .srt for this video; the cues load on demand. */
  transcript?: VideoTranscriptRef;
}

/** Where to fetch a video's transcript from the Portal, plus its size. */
export interface VideoTranscriptRef {
  testId: string;
  /** Portal submission id (the API's responseId). */
  submissionId: number;
  fileId: number;
  cues: number;
  durationSec?: number;
}

/** One subtitle line; times are seconds from the start of its video. */
export interface TranscriptCue {
  start: number;
  end: number;
  text: string;
}

// Player sentiment bands, derived from each tester's avg experience rating.
// Detractors rate low, "Almost Believers" sit on the fence (3–4), Believers
// rate high. Used to read feedback from one mindset at a time.
export type SentimentBand = 'detractors' | 'almost_believers' | 'believers';

export interface FilterState {
  ageGroups: string[];
  genders: string[];
  // Continent groups (Europe, Asia, …).
  continents: string[];
  hardwareTiers: string[];
  sessionPlaytime: null | '<1h' | '1-3h' | '3-6h' | '6h+';
  // Restrict to a single player-sentiment band (null = all bands).
  playerSentiment: SentimentBand | null;
  playedFactorio: boolean;
  playedSatisfactory: boolean;
  // Has Steam hours in the Portal test's similar games.
  playsSimilarGames: boolean;
  // Data-quality exclusions (default off — removing testers changes headline scores)
  excludeStraightLiners: boolean;
  // Drops sentiment outliers in *both* directions (harsh critics + overly positive).
  excludeSentimentOutliers: boolean;
}
