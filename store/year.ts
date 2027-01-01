import { create } from 'zustand';

import { ApiError, request } from '@/lib/api';
import { dayKey } from '@/lib/date';
import { collectHealthRange } from '@/lib/health';
import { t } from '@/lib/i18n';
import { repo } from '@/lib/storage';
import { entriesIn, finishedYears } from '@/lib/year';
import { useAuth } from '@/store/auth';
import { useCompanion } from '@/store/companion';
import { useJournal } from '@/store/journal';
import type { Entry } from '@/types';

/**
 * Yearly reviews by the AI companion, as the app sees them.
 *
 * The server does the reading and writing in its own time (see `status`); the
 * app asks for a review, hands over the answers and polls. Reviews are cached,
 * so last year can be reread on a plane, and answers live here until they are
 * sent, so leaving the screen halfway loses nothing.
 */

export interface YearQuestion {
  id: string;
  text: string;
  why: string;
  /** suggestions to tap; empty when the question wants words */
  options: string[];
}

export interface YearReviewText {
  title: string;
  opening: string;
  /** mood 1 (hard) to 5 (great), the model's reading of the month's entries */
  months: { month: number; mood: number; word: string; text: string }[];
  chapters: { title: string; from: number; to: number; text: string }[];
  themes: { title: string; text: string }[];
  people: { name: string; text: string }[];
  moments: { day: string; title: string; text: string }[];
  /** word for word from the journal; the server checks it */
  quote: { day: string; text: string } | null;
  patterns: { text: string; evidence: string }[];
  change: { before: string; after: string; text: string } | null;
  /** memory against journal, by question id */
  answers: { id: string; text: string }[];
  letter: string;
  question: string;
}

export interface YearHealth {
  days: number;
  sleepAvgMin?: number;
  steps?: number;
  workouts?: number;
  workoutMin?: number;
}

export interface YearReview {
  year: number;
  /** reading → questions → writing → ready; the server works during reading and writing */
  status: 'reading' | 'questions' | 'writing' | 'ready' | 'failed';
  questions: YearQuestion[];
  answers: Record<string, string>;
  /** stays filled while a rewrite with new answers is under way */
  review: YearReviewText | null;
  health: YearHealth | null;
  /** a note to oneself; `text` comes only once it may be opened */
  capsule: { opensOn: string; text: string | null } | null;
}

interface Snapshot {
  reviews: YearReview[];
  /** answers being typed, by question id, and the unsealed note */
  drafts: Record<string, string>;
  /** newest year whose card was dismissed from the journal */
  dismissedCard: number | null;
}

interface YearState extends Snapshot {
  fetchedAt: number;
  hydrate: () => Promise<void>;
  refresh: (force?: boolean) => Promise<void>;
  /** Asks for a review, or retries the step that failed. Throws ApiError. */
  start: (year: number) => Promise<void>;
  setDraft: (questionId: string, value: string) => void;
  /** Sends the drafts as answers and has the review written. Throws ApiError. */
  submit: (year: number) => Promise<void>;
  /** Seals a note for the next review. Throws ApiError. */
  seal: (year: number, text: string) => Promise<void>;
  dismissCard: (year: number) => void;
  reset: () => void;
}

const REFRESH_MS = 15 * 60_000;
const DRAFT_SAVE_MS = 600;

const EMPTY: Snapshot = { reviews: [], drafts: {}, dismissedCard: null };

/** Draft key of the note being written for the next review. */
export const capsuleDraft = (year: number) => `capsule-${year}`;

export const isPending = (review?: YearReview) =>
  review?.status === 'reading' || review?.status === 'writing';

/**
 * Sends the whole year of Health summaries, a month at a time (the server's
 * limit). The nightly push covers only the last week, so without this the
 * review would know the sleep and movement of a few December days.
 */
async function pushHealthYear(year: number): Promise<void> {
  if (!useCompanion.getState().healthEnabled) return;
  for (let month = 0; month < 12; month++) {
    const days = await collectHealthRange(
      new Date(year, month, 1),
      new Date(year, month + 1, 0, 23, 59, 59)
    );
    if (days.length) await request('health', { method: 'POST', body: { days } });
  }
}

/** Gets every entry of the year to the server; it can only read what it has. */
async function syncYear(year: number): Promise<void> {
  const unsent = () => entriesIn(useJournal.getState().entries, year).some((entry) => entry.dirty);

  // A sync already running took its snapshot earlier; let it finish first.
  while (useJournal.getState().syncing) await new Promise((resolve) => setTimeout(resolve, 300));
  await useJournal.getState().sync();

  if (unsent()) throw new ApiError(useJournal.getState().syncError ?? t.errors.syncFailed, 0);
}

export const useYear = create<YearState>((set, get) => {
  let draftTimer: ReturnType<typeof setTimeout> | null = null;

  // Counts local changes, so a poll that set out before one of them cannot
  // bring the older state back (or a signed-out account's reviews).
  let changes = 0;

  const persist = () => {
    const { reviews, drafts, dismissedCard } = get();
    repo.saveYears({ reviews, drafts, dismissedCard }).catch(() => {});
  };

  const put = (review: YearReview) => {
    changes++;
    const others = get().reviews.filter((r) => r.year !== review.year);
    set({ reviews: [...others, review].sort((a, b) => b.year - a.year) });
    persist();
  };

  return {
    ...EMPTY,
    fetchedAt: 0,

    async hydrate() {
      const cached = await repo.loadYears<Snapshot>();
      set({ ...EMPTY, ...cached });
    },

    async refresh(force = false) {
      if (!useCompanion.getState().enabled) return;
      const waiting = get().reviews.some(isPending);
      if (!force && !waiting && Date.now() - get().fetchedAt < REFRESH_MS) return;
      const before = changes;
      try {
        const { years } = await request<{ years: YearReview[] }>('ai/years');
        if (changes !== before) return;
        set({ reviews: years, fetchedAt: Date.now() });
        persist();
      } catch {
        // Offline or server hiccup: the cached reviews stay in place.
      }
    },

    async start(year) {
      await syncYear(year);
      try {
        await pushHealthYear(year);
      } catch (err) {
        // The journal is what matters; a review without Health beats none.
        console.warn('[lumen] yearly health push failed', err);
      }
      put(await request<YearReview>(`ai/years/${year}`, { method: 'POST' }));
    },

    setDraft(questionId, value) {
      set({ drafts: { ...get().drafts, [questionId]: value } });
      if (draftTimer) clearTimeout(draftTimer);
      draftTimer = setTimeout(persist, DRAFT_SAVE_MS);
    },

    async submit(year) {
      const review = get().reviews.find((r) => r.year === year);
      if (!review) return;

      const answers = Object.fromEntries(
        review.questions.map((q) => [q.id, (get().drafts[q.id] ?? review.answers[q.id] ?? '').trim()])
      );
      const saved = await request<YearReview>(`ai/years/${year}/answers`, {
        method: 'PUT',
        body: { answers },
      });

      const drafts = { ...get().drafts };
      review.questions.forEach((q) => delete drafts[q.id]);
      set({ drafts });
      put(saved);
    },

    async seal(year, text) {
      const saved = await request<YearReview>(`ai/years/${year}/capsule`, { method: 'PUT', body: { text } });
      const drafts = { ...get().drafts };
      delete drafts[capsuleDraft(year)];
      set({ drafts });
      put(saved);
    },

    dismissCard(year) {
      set({ dismissedCard: year });
      persist();
    },

    reset() {
      if (draftTimer) clearTimeout(draftTimer);
      changes++;
      set({ ...EMPTY, fetchedAt: 0 });
    },
  };
});

// The reviews belong to the account. Watched from here rather than called from
// the auth store, which the journal store already depends on.
useAuth.subscribe((now, before) => {
  if (before.token && !now.token) useYear.getState().reset();
});

/**
 * The year the journal should invite to look back on: the one that just ended,
 * through January, until dismissed.
 */
export function yearToOffer(
  entries: Entry[],
  dismissedCard: number | null,
  today: Date = new Date()
): number | null {
  if (today.getMonth() !== 0) return null;
  const year = today.getFullYear() - 1;
  if (dismissedCard !== null && dismissedCard >= year) return null;
  return finishedYears(entries, today).includes(year) ? year : null;
}

/** The note sealed a year ago that opens together with this year's review. */
export function openedCapsule(reviews: YearReview[], year: number): string | null {
  const today = dayKey(new Date());
  const capsule = reviews.find((r) => r.year === year - 1)?.capsule;
  return capsule?.text && capsule.opensOn <= today ? capsule.text : null;
}
