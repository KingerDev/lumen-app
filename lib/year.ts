import { dayKey, toDate } from '@/lib/date';
import { mediaSource } from '@/lib/media';
import { computeStreak } from '@/lib/streak';
import type { Entry, Media } from '@/types';

/**
 * A finished year in numbers.
 *
 * Everything here is counted on the phone from entries it already has, so the
 * yearly story works offline and for accounts without the AI companion; the
 * companion's review only adds to it.
 */

/** Below this there is no year to talk about. The server uses the same limit. */
export const MIN_ENTRIES = 10;

/** What one page of a paperback holds, for turning words into something imaginable. */
const WORDS_PER_PAGE = 300;

export interface YearPhoto {
  media: Media;
  entry: Entry;
}

export interface YearStats {
  year: number;
  entries: number;
  /** distinct days with an entry */
  days: number;
  daysInYear: number;
  /** keys ("2026-08-15") of days with an entry; true when one of them is starred */
  lit: Map<string, boolean>;
  words: number;
  pages: number;
  /** words by month, January first */
  monthWords: number[];
  /** the entry with the most words */
  longest: { entry: Entry; words: number } | null;
  longestStreak: number;
  /** entries by local hour, 0–23 */
  hours: number[];
  /** hour most entries were written in */
  peakHour: number;
  /** 0 = Sunday, like Date.getDay() */
  peakWeekday: number;
  /** towns by number of days written there, most first */
  places: { name: string; days: number }[];
  countries: number;
  photos: YearPhoto[];
}

const yearOf = (entry: Entry) => toDate(entry.date).getFullYear();

export const entriesIn = (entries: Entry[], year: number) =>
  entries.filter((entry) => yearOf(entry) === year);

/** Years that are over and have enough entries to look back on, newest first. */
export function finishedYears(entries: Entry[], today: Date = new Date()): number[] {
  const counts = new Map<number, number>();
  for (const entry of entries) counts.set(yearOf(entry), (counts.get(yearOf(entry)) ?? 0) + 1);

  return [...counts]
    .filter(([year, count]) => year < today.getFullYear() && count >= MIN_ENTRIES)
    .map(([year]) => year)
    .sort((a, b) => b - a);
}

/** What the writer wrote, without the template's own prompts. */
function ownText(entry: Entry): string {
  if (entry.sections?.length) return entry.sections.map((s) => s.value).join(' ');
  return entry.text;
}

const countWords = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

const indexOfMax = (values: number[]) => values.indexOf(Math.max(...values));

export function computeYear(all: Entry[], year: number): YearStats {
  const entries = entriesIn(all, year);

  const lit = new Map<string, boolean>();
  const hours = Array<number>(24).fill(0);
  const weekdays = Array<number>(7).fill(0);
  const monthWords = Array<number>(12).fill(0);
  const places = new Map<string, Set<string>>();
  const countries = new Set<string>();
  const photos: YearPhoto[] = [];
  let words = 0;
  let longest: YearStats['longest'] = null;

  for (const entry of entries) {
    const date = toDate(entry.date);
    const day = dayKey(date);

    lit.set(day, (lit.get(day) ?? false) || entry.starred);
    hours[date.getHours()]++;
    weekdays[date.getDay()]++;

    const count = countWords(ownText(entry));
    words += count;
    monthWords[date.getMonth()] += count;
    if (count > (longest?.words ?? 0)) longest = { entry, words: count };

    const town = entry.location?.localityName?.trim();
    if (town) places.set(town, (places.get(town) ?? new Set()).add(day));
    if (entry.location?.country) countries.add(entry.location.country);

    for (const media of entry.media) {
      if (media.kind === 'photo' && mediaSource(media)) photos.push({ media, entry });
    }
  }

  return {
    year,
    entries: entries.length,
    days: lit.size,
    daysInYear: new Date(year, 1, 29).getMonth() === 1 ? 366 : 365,
    lit,
    words,
    pages: Math.round(words / WORDS_PER_PAGE),
    monthWords,
    longest,
    longestStreak: computeStreak(entries).longest,
    hours,
    peakHour: indexOfMax(hours),
    peakWeekday: indexOfMax(weekdays),
    places: [...places]
      .map(([name, days]) => ({ name, days: days.size }))
      .sort((a, b) => b.days - a.days),
    countries: countries.size,
    photos,
  };
}

/** Days written per year, oldest first, up to and including `year`. */
export function daysPerYear(entries: Entry[], year: number): { year: number; days: number }[] {
  const days = new Map<number, Set<string>>();
  for (const entry of entries) {
    const key = yearOf(entry);
    if (key <= year) days.set(key, (days.get(key) ?? new Set()).add(dayKey(entry.date)));
  }
  return [...days].map(([y, set]) => ({ year: y, days: set.size })).sort((a, b) => a.year - b.year);
}

/**
 * `count` photos that stand for the year: favourites first, the rest spread
 * evenly over it so one holiday does not fill the whole collage.
 */
export function pickPhotos(photos: YearPhoto[], count: number): YearPhoto[] {
  const oldestFirst = [...photos].sort((a, b) => a.entry.date.localeCompare(b.entry.date));
  const spread = (list: YearPhoto[], n: number) =>
    n >= list.length ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]);

  // One per entry while there are enough entries to go round.
  const seen = new Set<string>();
  const perEntry = oldestFirst.filter(({ entry }) => !seen.has(entry.id) && seen.add(entry.id));
  const pool = perEntry.length >= count ? perEntry : oldestFirst;

  const starred = spread(pool.filter(({ entry }) => entry.starred), count);
  const rest = spread(pool.filter(({ entry }) => !entry.starred), count - starred.length);
  return [...starred, ...rest].sort((a, b) => a.entry.date.localeCompare(b.entry.date));
}

/** The entry written on a day the review mentions — one with a photo, if there is one. */
export function entryOn(entries: Entry[], day: string): Entry | undefined {
  const onDay = entries.filter((entry) => dayKey(entry.date) === day);
  return onDay.find(coverOf) ?? onDay[0];
}

export function coverOf(entry: Entry): Media | undefined {
  return entry.media.find((media) => media.kind === 'photo' && mediaSource(media));
}
