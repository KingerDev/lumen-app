import { create } from 'zustand';

import { request } from '@/lib/api';
import { dayKey } from '@/lib/date';
import { collectHealthDays, requestHealthAccess } from '@/lib/health';
import { repo } from '@/lib/storage';
import type { Entry, EntrySection } from '@/types';

/**
 * The AI companion, as the app sees it.
 *
 * Everything is computed on the server overnight (the API key never reaches
 * the phone); the app only fetches the result, caches it for offline use and
 * turns tomorrow's questions into extra fields of the next entry.
 */

export interface CompanionQuestion {
  id: string;
  text: string;
  why: string;
}

export interface CompanionInsight {
  day: string;
  text: string;
}

export interface CompanionProfile {
  content: string;
  source: 'seed' | 'weekly' | 'user';
  updatedAt: string;
}

interface Snapshot {
  enabled: boolean;
  profile: CompanionProfile | null;
  questions: { forDay: string; items: CompanionQuestion[] } | null;
  insights: CompanionInsight[];
  /** Newest insight day the user has dismissed from the journal screen. */
  dismissedInsight: string | null;
  /** Apple Health summaries are sent along (opt-in, on this device). */
  healthEnabled: boolean;
  /** Newest Health day the server has, as it reported. */
  healthLastDay: string | null;
}

interface CompanionState extends Snapshot {
  loaded: boolean;
  fetchedAt: number;
  hydrate: () => Promise<void>;
  refresh: (force?: boolean) => Promise<void>;
  saveProfile: (content: string) => Promise<void>;
  dismissInsight: (day: string) => void;
  setHealthEnabled: (on: boolean) => Promise<void>;
  reset: () => void;
}

/** Questions arrive once a night; checking more often than this is waste. */
const REFRESH_MS = 15 * 60_000;

/** Questions stay on offer for a few days in case an evening was skipped. */
const QUESTION_DAYS = 3;

/** Health is re-read at most this often; the nightly run needs it once a day. */
const HEALTH_PUSH_MS = 30 * 60_000;
let healthPushedAt = 0;

/** Field ids of companion questions; entries carry them like any other prompt. */
export const AI_FIELD_PREFIX = 'ai-';

const EMPTY: Snapshot = {
  enabled: false,
  profile: null,
  questions: null,
  insights: [],
  dismissedInsight: null,
  healthEnabled: false,
  healthLastDay: null,
};

export const useCompanion = create<CompanionState>((set, get) => {
  const persist = () => {
    const { enabled, profile, questions, insights, dismissedInsight, healthEnabled, healthLastDay } = get();
    repo
      .saveCompanion({ enabled, profile, questions, insights, dismissedInsight, healthEnabled, healthLastDay })
      .catch(() => {});
  };

  /** Sends the last week of Health summaries; failures wait for the next refresh. */
  const pushHealth = async (force = false) => {
    if (!get().enabled || !get().healthEnabled) return;
    if (!force && Date.now() - healthPushedAt < HEALTH_PUSH_MS) return;
    try {
      const days = await collectHealthDays();
      if (days.length) await request('health', { method: 'POST', body: { days } });
      healthPushedAt = Date.now();
    } catch (err) {
      console.warn('[lumen] health push failed', err);
    }
  };

  return {
    ...EMPTY,
    loaded: false,
    fetchedAt: 0,

    async hydrate() {
      const cached = await repo.loadCompanion<Snapshot>();
      set({ ...EMPTY, ...cached, loaded: true });
    },

    async refresh(force = false) {
      await pushHealth(force);
      if (!force && Date.now() - get().fetchedAt < REFRESH_MS) return;
      try {
        const data = await request<Omit<Snapshot, 'dismissedInsight' | 'healthEnabled'>>('ai');
        set({
          enabled: data.enabled,
          profile: data.profile ?? null,
          questions: data.questions ?? null,
          insights: data.insights ?? [],
          healthLastDay: data.healthLastDay ?? null,
          fetchedAt: Date.now(),
        });
        persist();
      } catch {
        // Offline or server hiccup: the cached snapshot stays in place.
      }
    },

    async saveProfile(content) {
      const profile = await request<CompanionProfile>('ai/profile', {
        method: 'PUT',
        body: { content },
      });
      set({ profile });
      persist();
    },

    dismissInsight(day) {
      set({ dismissedInsight: day });
      persist();
    },

    async setHealthEnabled(on) {
      if (on) await requestHealthAccess();
      set({ healthEnabled: on });
      persist();
      if (on) await get().refresh(true);
    },

    reset() {
      healthPushedAt = 0;
      set({ ...EMPTY, fetchedAt: 0 });
    },
  };
});

/**
 * The companion's questions to append to a new entry dated `date`, or none.
 *
 * Offered from the day they are meant for and a few days after (an evening
 * can be skipped, or written after midnight), but never twice: once any entry
 * carries one of them, they count as asked.
 */
export function questionsFor(date: string, entries: Entry[]): EntrySection[] {
  const { enabled, questions } = useCompanion.getState();
  if (!enabled || !questions?.items.length) return [];

  const day = dayKey(date);
  const last = dayKey(new Date(new Date(`${questions.forDay}T12:00:00`).getTime() + (QUESTION_DAYS - 1) * 86_400_000));
  if (day < questions.forDay || day > last) return [];

  const ids = new Set(questions.items.map((q) => AI_FIELD_PREFIX + q.id));
  const alreadyAsked = entries.some((entry) => entry.sections?.some((s) => ids.has(s.fieldId)));
  if (alreadyAsked) return [];

  return questions.items.map((q) => ({
    fieldId: AI_FIELD_PREFIX + q.id,
    label: q.text,
    value: '',
    hint: q.why,
  }));
}

/** The insight the journal screen should show, if any is new and undismissed. */
export function freshInsight({
  enabled,
  insights,
  dismissedInsight,
}: Pick<Snapshot, 'enabled' | 'insights' | 'dismissedInsight'>): CompanionInsight | null {
  const latest = insights[0];
  if (!enabled || !latest) return null;
  if (dismissedInsight && latest.day <= dismissedInsight) return null;
  const weekAgo = dayKey(new Date(Date.now() - 7 * 86_400_000));
  return latest.day >= weekAgo ? latest : null;
}

export const isCompanionField = (section: EntrySection) =>
  section.fieldId.startsWith(AI_FIELD_PREFIX);
