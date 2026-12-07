import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { NO_COMPRESSION, zip } from 'react-native-zip-archive';

import { dayKey, formatLongDate, formatTime, toDate } from '@/lib/date';
import { signMediaUrls } from '@/lib/sync';
import type { Entry, Media, Template } from '@/types';

/**
 * Exports the whole journal as one ZIP:
 *
 *   entries/2026/2026-08-15-2312-ab12cd.md   one readable file per zápisok
 *   entries.json                              everything, for a later import
 *   media/<id>.jpg                            only when photos were asked for
 *
 * Markdown is what a person (or Obsidian) reads; the JSON keeps every field so
 * nothing is lost. Photos are stored uncompressed — they are JPEG/HEIC already,
 * and deflating 2 GB of them would only make the phone hot for no gain.
 *
 * Everything is built in the cache directory and removed again once the share
 * sheet closes, so a 2 GB export does not linger on the phone.
 */

export type ExportPhase = 'prepare' | 'media' | 'zip' | 'share';

export interface ExportProgress {
  phase: ExportPhase;
  done: number;
  total: number;
}

export interface ExportResult {
  entries: number;
  media: number;
  /** media that could not be read or downloaded and is missing from the ZIP */
  missing: number;
}

export class ExportError extends Error {
  constructor(
    readonly code: 'noSpace' | 'cancelled' | 'shareUnavailable',
    /** bytes the export needs, for `noSpace` */
    readonly needed?: number
  ) {
    super(code);
    this.name = 'ExportError';
  }
}

const ROOT = 'lumen-export';
const DOWNLOAD_CONCURRENCY = 4;
/** used for disk-space estimates when a file never told us its size */
const FALLBACK_BYTES = 4 * 1024 * 1024;
const SPACE_MARGIN = 200 * 1024 * 1024;

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/heic': 'heic',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

const pad = (n: number) => String(n).padStart(2, '0');

function extensionOf(media: Media): string {
  const fromPath = (path?: string | null) => /\.([a-zA-Z0-9]{2,5})(?:\?|$)/.exec(path ?? '')?.[1];
  return (
    fromPath(media.uri) ??
    fromPath(media.remoteKey) ??
    (media.mime ? EXTENSION_BY_MIME[media.mime] : undefined) ??
    (media.kind === 'video' ? 'mp4' : 'jpg')
  ).toLowerCase();
}

function mediaPath(media: Media): string {
  return `media/${media.id}.${extensionOf(media)}`;
}

/** "2026/2026-08-15-2312-ab12cd.md" — sorts by date, never collides. */
function entryPath(entry: Entry): string {
  const d = toDate(entry.date);
  const stamp = `${dayKey(d)}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  return `${d.getFullYear()}/${stamp}-${entry.id.slice(0, 6)}.md`;
}

/** Plain filesystem path, which the zip module wants instead of a file:// URI. */
function plainPath(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//, ''));
}

/* --------------------------------------------------------------- markdown --- */

/** JSON strings are valid YAML scalars, which spares us YAML's quoting rules. */
const yaml = (value: unknown) => JSON.stringify(value);

function toMarkdown(entry: Entry, mediaFiles: Map<string, string>): string {
  const front: string[] = [`id: ${yaml(entry.id)}`, `date: ${yaml(entry.date)}`];

  if (entry.templateName) front.push(`template: ${yaml(entry.templateName)}`);
  if (entry.location) {
    const { placeName, localityName, administrativeArea, country, latitude, longitude } =
      entry.location;
    const place = [placeName, localityName, administrativeArea, country].filter(Boolean).join(', ');
    if (place) front.push(`place: ${yaml(place)}`);
    front.push(`latitude: ${latitude}`, `longitude: ${longitude}`);
  }
  if (entry.weather) {
    const { conditionsDescription, temperatureCelsius } = entry.weather;
    const weather = [
      conditionsDescription,
      temperatureCelsius != null ? `${Math.round(temperatureCelsius)} °C` : null,
    ]
      .filter(Boolean)
      .join(', ');
    if (weather) front.push(`weather: ${yaml(weather)}`);
  }
  if (entry.tags.length) front.push(`tags: ${yaml(entry.tags)}`);
  if (entry.starred) front.push('starred: true');

  const body: string[] = [`# ${formatLongDate(entry.date)}, ${formatTime(entry.date)}`];

  const sections = (entry.sections ?? []).filter((section) => section.value?.trim());
  if (sections.length) {
    sections.forEach((section) => body.push(`## ${section.label}\n\n${section.value.trim()}`));
  } else if (entry.text.trim()) {
    body.push(entry.text.trim());
  }

  const images = entry.media
    .map((media) => mediaFiles.get(media.id))
    .filter((path): path is string => Boolean(path))
    // The .md sits two folders deep: entries/<year>/.
    .map((path) => `![](../../${path})`);
  if (images.length) body.push(images.join('\n'));

  return `---\n${front.join('\n')}\n---\n\n${body.join('\n\n')}\n`;
}

/** The store's shape minus what only means something on this device. */
function toJsonEntry(entry: Entry, mediaFiles: Map<string, string>) {
  const { dirty: _dirty, deletedAt: _deletedAt, ...rest } = entry;
  return {
    ...rest,
    media: entry.media.map(
      ({ uri: _uri, remoteUrl: _url, remoteUrlExpiresAt: _exp, ...media }) => ({
        ...media,
        file: mediaFiles.get(media.id) ?? null,
      })
    ),
  };
}

/* ------------------------------------------------------------------ media --- */

function estimateBytes(media: Media): number {
  if (media.uri) {
    const size = new File(media.uri).size;
    if (size) return size;
  }
  return media.sizeBytes ?? FALLBACK_BYTES;
}

/**
 * Copies or downloads every file into `dir`. Returns the ids that made it, and
 * their path inside the ZIP. A file that fails is skipped, not fatal — one dead
 * photo must not cost the user the other nine hundred.
 */
async function collectMedia(
  all: Media[],
  dir: Directory,
  onProgress: (done: number) => void,
  signal?: AbortSignal
): Promise<Map<string, string>> {
  const files = new Map<string, string>();

  // Every remote URL is re-signed here: the ones in the store may be hours old,
  // and this run can take long enough for even fresh ones to run out.
  const remoteIds = all.filter((m) => !m.uri && m.remoteKey).map((m) => m.id);
  const signed = await signMediaUrls(remoteIds);

  let next = 0;
  let done = 0;

  const worker = async () => {
    while (next < all.length) {
      if (signal?.aborted) return;
      const media = all[next++];
      const path = mediaPath(media);
      const target = new File(dir, path.slice('media/'.length));

      try {
        const local = media.uri ? new File(media.uri) : null;
        if (local?.exists) {
          await local.copy(target);
          files.set(media.id, path);
        } else {
          const url = signed.get(media.id)?.url ?? media.remoteUrl;
          if (url) {
            await File.downloadFileAsync(url, target, { idempotent: true });
            files.set(media.id, path);
          }
        }
      } catch (err) {
        console.warn('[lumen] export: could not include media', media.id, err);
      }

      onProgress(++done);
    }
  };

  await Promise.all(Array.from({ length: DOWNLOAD_CONCURRENCY }, worker));
  return files;
}

/** "1,8 GB" / "1.8 GB" — for the not-enough-space message. */
export function formatBytes(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toLocaleString(locale, { maximumFractionDigits: 1 })} ${units[unit]}`;
}

/* ----------------------------------------------------------------- export --- */

export async function exportJournal(options: {
  entries: Entry[];
  templates: Template[];
  withMedia: boolean;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}): Promise<ExportResult> {
  const { entries, templates, withMedia, onProgress, signal } = options;
  const report = (phase: ExportPhase, done = 0, total = 0) =>
    onProgress?.({ phase, done, total });
  const checkAborted = () => {
    if (signal?.aborted) throw new ExportError('cancelled');
  };

  if (!(await Sharing.isAvailableAsync())) throw new ExportError('shareUnavailable');

  report('prepare');

  const all = withMedia ? entries.flatMap((entry) => entry.media) : [];

  if (withMedia) {
    // The files and the ZIP made from them exist side by side for a moment.
    const needed = all.reduce((sum, media) => sum + estimateBytes(media), 0) * 2 + SPACE_MARGIN;
    if (Paths.availableDiskSpace < needed) throw new ExportError('noSpace', needed);
  }

  const root = new Directory(Paths.cache, ROOT);
  // Whatever an earlier, interrupted export left behind.
  if (root.exists) root.delete();
  root.create({ intermediates: true, idempotent: true });

  const now = new Date();
  const name = `Lumen-${dayKey(now)}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const folder = new Directory(root, name);
  folder.create({ intermediates: true, idempotent: true });

  try {
    let mediaFiles = new Map<string, string>();

    if (withMedia && all.length) {
      const mediaDir = new Directory(folder, 'media');
      mediaDir.create({ intermediates: true, idempotent: true });
      report('media', 0, all.length);
      mediaFiles = await collectMedia(all, mediaDir, (done) => report('media', done, all.length), signal);
      checkAborted();
    }

    const entriesDir = new Directory(folder, 'entries');
    entriesDir.create({ intermediates: true, idempotent: true });
    const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));

    sorted.forEach((entry) => {
      const path = entryPath(entry);
      const [year, file] = path.split('/');
      const yearDir = new Directory(entriesDir, year);
      if (!yearDir.exists) yearDir.create({ intermediates: true, idempotent: true });
      new File(yearDir, file).write(toMarkdown(entry, mediaFiles));
    });

    new File(folder, 'entries.json').write(
      JSON.stringify(
        {
          app: 'Lumen',
          version: Constants.expoConfig?.version ?? null,
          exportedAt: now.toISOString(),
          withMedia,
          entries: sorted.map((entry) => toJsonEntry(entry, mediaFiles)),
          templates: templates.map(({ dirty: _dirty, deletedAt: _deletedAt, ...template }) => template),
        },
        null,
        2
      )
    );

    checkAborted();
    report('zip');

    const zipFile = new File(root, `${name}.zip`);
    await zip(plainPath(folder.uri), plainPath(zipFile.uri), {
      compressionLevel: NO_COMPRESSION,
      signal,
    });
    checkAborted();

    // The ZIP is all we need now; drop the loose copy before sharing.
    folder.delete();

    report('share');
    await Sharing.shareAsync(zipFile.uri, {
      mimeType: 'application/zip',
      UTI: 'public.zip-archive',
      dialogTitle: name,
    });

    return {
      entries: sorted.length,
      media: mediaFiles.size,
      missing: all.length - mediaFiles.size,
    };
  } catch (err) {
    if (signal?.aborted) throw new ExportError('cancelled');
    throw err;
  } finally {
    // shareAsync resolves once the sheet closes, by which point the file has
    // been saved or sent wherever the user wanted it.
    try {
      if (root.exists) root.delete();
    } catch (err) {
      console.warn('[lumen] export: could not clean up', err);
    }
  }
}
