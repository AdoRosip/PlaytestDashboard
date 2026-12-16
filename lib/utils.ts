import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { Severity, Priority, QuestionType, Response, Tester } from './types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function severityColor(severity: Severity | Priority): string {
  switch (severity) {
    case 'Critical': return 'text-red-400 bg-red-400/10 border-red-400/30';
    case 'High':     return 'text-orange-400 bg-orange-400/10 border-orange-400/30';
    case 'Medium':   return 'text-yellow-400 bg-yellow-400/10 border-yellow-400/30';
    case 'Low':      return 'text-green-400 bg-green-400/10 border-green-400/30';
  }
}

// Both take an already-normalized 0–100 score (higher = better; inverse-scored
// questions are flipped in lib/scoring.ts), so they can read polarity directly.
//
// These stay as three hardcoded buckets rather than calling the ramp in
// lib/chartColors.ts because Tailwind only emits arbitrary-value classes it can
// see as literal strings in the source — a computed `text-[${hex}]` would
// silently produce no CSS at all. The hexes are the ramp's own green/yellow/red.
export function scoreColor(score: number): string {
  if (score >= 70) return 'text-[#3adf3a]';
  if (score >= 45) return 'text-[#dfdf3a]';
  return 'text-[#df3a3a]';
}

export function scoreBgColor(score: number): string {
  if (score >= 70) return 'bg-[#3adf3a]';
  if (score >= 45) return 'bg-[#dfdf3a]';
  return 'bg-[#df3a3a]';
}

export function questionTypeLabel(type: QuestionType): string {
  const map: Record<QuestionType, string> = {
    rating_1_5: '1–5 Rating',
    rating_1_10: '1–10 Rating',
    yes_no: 'Yes / No',
    multiple_choice: 'Multiple Choice',
    free_text: 'Free Text',
    duration: 'Duration',
    file_upload: 'File Upload',
    ranking: 'Ranking',
    timestamp: 'Timestamp',
    internal_admin: 'Internal',
    unknown: 'Unknown',
  };
  return map[type] ?? type;
}

/** An answer as shown to people; charts keep grouping by `rawAnswer`, so "Other" stays one bar. */
export function answerLabel(r: Pick<Response, 'rawAnswer' | 'ownAnswer'>): string {
  return r.ownAnswer ? `${r.rawAnswer}: ${r.ownAnswer}` : r.rawAnswer;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

export { formatTesterId, formatTesterLabel } from './testerIdentity';

export interface SegmentRow {
  label: string;
  count: number;
  pct: number;
}

export interface TesterSegmentSummary {
  ageGroups: SegmentRow[];
  hardwareTiers: SegmentRow[];
  gamerTypes: SegmentRow[];
}

function segmentDistribution(values: string[], total: number): SegmentRow[] {
  const counts = new Map<string, number>();
  for (const v of values) {
    const label = v.trim() || 'Unknown';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([label, count]) => ({
      label,
      count,
      pct: total > 0 ? Math.round((count / total) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function computeTesterSegments(testers: Tester[]): TesterSegmentSummary {
  const total = testers.length;

  const ageGroups = segmentDistribution(
    testers.map(t => t.segments.age_group || t.ageGroup || ''),
    total,
  );
  const hardwareTiers = segmentDistribution(
    testers.map(t => t.segments.hardware_tier || t.hardware || ''),
    total,
  );
  const gamerTypes = segmentDistribution(
    testers.flatMap(t => {
      const raw = t.segments.gamer_type || t.gamingProfile || '';
      return raw.split(',').map(v => v.trim()).filter(Boolean);
    }),
    Math.max(testers.length, 1),
  );

  return { ageGroups, hardwareTiers, gamerTypes };
}

export function computeRatingDistribution(
  responses: { numericValue: number | null }[],
  scale: 5 | 10,
): { value: number; count: number; pct: number }[] {
  const buckets = Array.from({ length: scale }, (_, i) => ({ value: i + 1, count: 0, pct: 0 }));
  for (const r of responses) {
    if (r.numericValue !== null) {
      const idx = Math.round(r.numericValue) - 1;
      if (idx >= 0 && idx < scale) buckets[idx].count++;
    }
  }
  const total = buckets.reduce((s, b) => s + b.count, 0);
  if (total > 0) {
    for (const b of buckets) b.pct = Math.round((b.count / total) * 100);
  }
  return buckets;
}
