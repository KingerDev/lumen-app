import {
  CategoryValueSleepAnalysis,
  isHealthDataAvailable,
  queryCategorySamples,
  queryStatisticsCollectionForQuantity,
  queryWorkoutSamples,
  requestAuthorization,
  WorkoutActivityType,
} from '@kingstinct/react-native-healthkit';
import { Platform } from 'react-native';

import { dayKey } from '@/lib/date';

/**
 * Apple Health → daily summaries for the AI companion.
 *
 * HealthKit can only be read on the phone, so the app condenses the last few
 * days into one small record per day and sends that to the server; the raw
 * samples never leave the device. Read-only: Lumen never writes to Health.
 *
 * A day's sleep is the night that ended that morning, which is the night the
 * evening entry would talk about ("how did I sleep").
 */

export interface HealthDaySummary {
  day: string;
  sleep?: {
    asleepMin?: number;
    inBedMin?: number;
    deepMin?: number;
    remMin?: number;
    awakeMin?: number;
    bedtime?: string;
    wake?: string;
  };
  steps?: number;
  activeKcal?: number;
  restingHr?: number;
  hrv?: number;
  workouts?: { type: string; minutes: number; kcal?: number }[];
}

const READ = [
  'HKCategoryTypeIdentifierSleepAnalysis',
  'HKQuantityTypeIdentifierStepCount',
  'HKQuantityTypeIdentifierActiveEnergyBurned',
  'HKQuantityTypeIdentifierRestingHeartRate',
  'HKQuantityTypeIdentifierHeartRateVariabilitySDNN',
  'HKWorkoutTypeIdentifier',
] as const;

export const healthAvailable = (): boolean => Platform.OS === 'ios' && isHealthDataAvailable();

/**
 * Shows the Health permission sheet (only the first time; iOS remembers the
 * answer). iOS never says whether reading was allowed: a denied type simply
 * returns no data, so `true` only means the sheet was handled.
 */
export async function requestHealthAccess(): Promise<boolean> {
  if (!healthAvailable()) return false;
  return requestAuthorization({ toRead: READ });
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes());
const hhmm = (date: Date) =>
  `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

/**
 * Minutes covered by a set of intervals, overlaps counted once. iPhone and
 * Apple Watch both record sleep, so the same night often arrives twice.
 */
function unionMinutes(intervals: { start: number; end: number }[]): number {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  let total = 0;
  let current: { start: number; end: number } | null = null;

  for (const interval of sorted) {
    if (!current || interval.start > current.end) {
      if (current) total += current.end - current.start;
      current = { ...interval };
    } else if (interval.end > current.end) {
      current.end = interval.end;
    }
  }
  if (current) total += current.end - current.start;

  return Math.round(total / 60_000);
}

/** 24:00 − 18:00: shifts an evening end time onto the next day. */
const NIGHT_SHIFT_MS = 6 * 3_600_000;

const ASLEEP = new Set<number>([
  CategoryValueSleepAnalysis.asleepUnspecified,
  CategoryValueSleepAnalysis.asleepCore,
  CategoryValueSleepAnalysis.asleepDeep,
  CategoryValueSleepAnalysis.asleepREM,
]);

async function sleepByDay(from: Date, to: Date): Promise<Map<string, HealthDaySummary['sleep']>> {
  // The first night in range starts the evening before `from`.
  const samples = await queryCategorySamples('HKCategoryTypeIdentifierSleepAnalysis', {
    limit: 0,
    filter: { date: { startDate: addDays(from, -1), endDate: to } },
  });

  const nights = new Map<string, typeof samples[number][]>();
  for (const sample of samples) {
    // A night belongs to the morning it ends on. Samples are pieces of the
    // night (23:30–00:10 is one), so the day boundary is moved to 18:00:
    // anything ending after it belongs to the next day's night. A daytime
    // nap counts toward that day.
    const key = dayKey(new Date(sample.endDate.getTime() + NIGHT_SHIFT_MS));
    nights.set(key, [...(nights.get(key) ?? []), sample]);
  }

  const result = new Map<string, HealthDaySummary['sleep']>();
  for (const [day, night] of nights) {
    const spans = (match: (value: number) => boolean) =>
      night
        .filter((s) => match(s.value))
        .map((s) => ({ start: s.startDate.getTime(), end: s.endDate.getTime() }));

    const asleep = spans((v) => ASLEEP.has(v));
    const inBed = spans((v) => v === CategoryValueSleepAnalysis.inBed);
    const main = asleep.length ? asleep : inBed;
    if (!main.length) continue;

    const minutes = (list: { start: number; end: number }[]) => (list.length ? unionMinutes(list) : undefined);

    result.set(day, {
      asleepMin: minutes(asleep),
      inBedMin: minutes(inBed),
      deepMin: minutes(spans((v) => v === CategoryValueSleepAnalysis.asleepDeep)),
      remMin: minutes(spans((v) => v === CategoryValueSleepAnalysis.asleepREM)),
      awakeMin: minutes(spans((v) => v === CategoryValueSleepAnalysis.awake)),
      bedtime: hhmm(new Date(Math.min(...main.map((s) => s.start)))),
      wake: hhmm(new Date(Math.max(...main.map((s) => s.end)))),
    });
  }

  return result;
}

/** One value per local day from a statistics collection (HealthKit dedupes sources). */
async function dailyStatistic(
  identifier:
    | 'HKQuantityTypeIdentifierStepCount'
    | 'HKQuantityTypeIdentifierActiveEnergyBurned'
    | 'HKQuantityTypeIdentifierRestingHeartRate'
    | 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN',
  option: 'cumulativeSum' | 'discreteAverage',
  unit: string,
  from: Date,
  to: Date
): Promise<Map<string, number>> {
  const buckets = await queryStatisticsCollectionForQuantity(identifier, [option], from, { day: 1 }, {
    filter: { date: { startDate: from, endDate: to } },
    unit,
  });

  const result = new Map<string, number>();
  for (const bucket of buckets) {
    const quantity = option === 'cumulativeSum' ? bucket.sumQuantity : bucket.averageQuantity;
    if (bucket.startDate && quantity && quantity.quantity > 0) {
      result.set(dayKey(bucket.startDate), Math.round(quantity.quantity));
    }
  }
  return result;
}

async function workoutsByDay(from: Date, to: Date): Promise<Map<string, NonNullable<HealthDaySummary['workouts']>>> {
  const proxies = await queryWorkoutSamples({
    limit: 0,
    filter: { date: { startDate: from, endDate: to } },
  });

  const result = new Map<string, NonNullable<HealthDaySummary['workouts']>>();
  for (const proxy of proxies) {
    const workout = proxy.toJSON();
    proxy.dispose();

    const seconds = (workout.endDate.getTime() - workout.startDate.getTime()) / 1000;
    const energy = workout.totalEnergyBurned;
    const kcal = energy && energy.unit === 'kcal' ? Math.round(energy.quantity) : undefined;

    const day = dayKey(workout.startDate);
    result.set(day, [
      ...(result.get(day) ?? []),
      {
        type: WorkoutActivityType[workout.workoutActivityType] ?? 'other',
        minutes: Math.round(seconds / 60),
        ...(kcal ? { kcal } : {}),
      },
    ]);
  }
  return result;
}

/**
 * Summaries for the last `days` days, today included (today is partial and
 * gets re-sent, complete, on later runs). Each kind of data is read on its
 * own: one the user did not allow just comes back empty.
 */
export async function collectHealthDays(days = 7): Promise<HealthDaySummary[]> {
  const to = new Date();
  return collectHealthRange(startOfDay(addDays(to, -(days - 1))), to);
}

/** Summaries for every day from `from` (a local midnight) to `to`, both included. */
export async function collectHealthRange(from: Date, to: Date): Promise<HealthDaySummary[]> {
  if (!healthAvailable()) return [];

  const settle = async <T,>(promise: Promise<T>, empty: T): Promise<T> => {
    try {
      return await promise;
    } catch (err) {
      console.warn('[lumen] health read failed', err);
      return empty;
    }
  };

  const [sleep, steps, kcal, resting, hrv, workouts] = await Promise.all([
    settle(sleepByDay(from, to), new Map()),
    settle(dailyStatistic('HKQuantityTypeIdentifierStepCount', 'cumulativeSum', 'count', from, to), new Map()),
    settle(dailyStatistic('HKQuantityTypeIdentifierActiveEnergyBurned', 'cumulativeSum', 'kcal', from, to), new Map()),
    settle(dailyStatistic('HKQuantityTypeIdentifierRestingHeartRate', 'discreteAverage', 'count/min', from, to), new Map()),
    settle(dailyStatistic('HKQuantityTypeIdentifierHeartRateVariabilitySDNN', 'discreteAverage', 'ms', from, to), new Map()),
    settle(workoutsByDay(from, to), new Map()),
  ]);

  const summaries: HealthDaySummary[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const day = dayKey(date);
    const summary: HealthDaySummary = {
      day,
      sleep: sleep.get(day),
      steps: steps.get(day),
      activeKcal: kcal.get(day),
      restingHr: resting.get(day),
      hrv: hrv.get(day),
      workouts: workouts.get(day),
    };
    const { day: _day, ...data } = summary;
    if (Object.values(data).some((value) => value !== undefined)) summaries.push(summary);
  }
  return summaries;
}
