import { File } from 'expo-file-system';

import { ApiError, request } from '@/lib/api';
import { nowISO } from '@/lib/date';
import { uploadFileToSignedUrl } from '@/lib/media';
import { repo } from '@/lib/storage';
import type { Entry, Media, Template } from '@/types';

/**
 * Local-first synchronisation.
 *
 * The app never waits on the network: writes land in AsyncStorage immediately
 * and are marked `dirty`. Sync then does three things in a fixed order —
 *
 *   1. push local changes   (entries must exist server-side before their media)
 *   2. upload pending media (presign → PUT to R2 → confirm)
 *   3. pull remote changes  (brings back the merged truth, including deletions)
 *
 * Conflicts resolve last-write-wins on `updatedAt`, matching the server.
 */

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
};

export interface SyncResult {
  pushed: number;
  pulled: number;
  uploaded: number;
  failed: number;
}

/* ------------------------------------------------------------------ wire ---- */

/** Local entry → the shape POST /api/sync expects. */
function toWireEntry(entry: Entry): Record<string, unknown> {
  if (entry.deletedAt) {
    // A tombstone carries no content — sending the body of a deleted entry
    // would just be noise the server throws away.
    return { id: entry.id, updatedAt: entry.updatedAt, deletedAt: entry.deletedAt };
  }

  return {
    id: entry.id,
    updatedAt: entry.updatedAt,
    date: entry.date,
    text: entry.text,
    templateId: entry.templateId ?? null,
    templateName: entry.templateName ?? null,
    sections: entry.sections ?? null,
    location: entry.location
      ? {
          latitude: entry.location.latitude,
          longitude: entry.location.longitude,
          placeName: entry.location.placeName ?? null,
          localityName: entry.location.localityName ?? null,
          administrativeArea: entry.location.administrativeArea ?? null,
          country: entry.location.country ?? null,
          altitude: entry.location.altitude ?? null,
          auto: entry.location.auto ?? true,
        }
      : null,
    weather: entry.weather ?? null,
    tags: entry.tags ?? [],
    starred: entry.starred,
    meta: entry.meta ?? null,
  };
}

function toWireTemplate(template: Template): Record<string, unknown> {
  if (template.deletedAt) {
    return { id: template.id, updatedAt: template.updatedAt, deletedAt: template.deletedAt };
  }

  return {
    id: template.id,
    updatedAt: template.updatedAt,
    name: template.name,
    description: template.description ?? null,
    icon: template.icon,
    fields: template.fields,
    builtIn: template.builtIn ?? false,
  };
}

/**
 * Server entry → local entry.
 *
 * `existing` matters: the server does not know about this device's local file
 * paths, so already-downloaded media must keep its `uri` rather than be
 * replaced by a signed URL that will expire.
 */
function fromWireEntry(payload: any, existing?: Entry): Entry {
  const localMedia = new Map((existing?.media ?? []).map((m) => [m.id, m]));

  const remote: Media[] = (payload.media ?? [])
    .filter((m: any) => !m.deletedAt)
    .map((m: any): Media => {
      const local = localMedia.get(m.id);

      return {
        id: m.id,
        kind: m.kind,
        // Keep the on-device file when we have one; otherwise the UI falls back
        // to the signed URL and expo-image caches it.
        uri: local?.uri ?? '',
        remoteKey: m.remoteKey ?? null,
        remoteUrl: m.url ?? null,
        // The pull does not say how long its URLs last, so leave it unknown
        // and let refreshRemoteUrls() sign them with a known expiry.
        remoteUrlExpiresAt: null,
        width: m.width ?? undefined,
        height: m.height ?? undefined,
        date: m.date ?? undefined,
        md5: m.md5 ?? undefined,
        mime: m.mime ?? undefined,
        sizeBytes: m.sizeBytes ?? undefined,
      };
    });

  // Media added on this device but not yet uploaded is not in the server's
  // answer. Taking the remote list verbatim would delete those photos — the
  // very ones sitting in the upload queue.
  const remoteIds = new Set(remote.map((m) => m.id));
  const pending = (existing?.media ?? []).filter(
    (m) => !m.remoteKey && !remoteIds.has(m.id)
  );

  const media = [...remote, ...pending];

  return {
    id: payload.id,
    date: payload.date,
    text: payload.text ?? '',
    templateId: payload.templateId ?? undefined,
    templateName: payload.templateName ?? undefined,
    sections: payload.sections ?? undefined,
    media,
    location: payload.location
      ? {
          latitude: Number(payload.location.latitude),
          longitude: Number(payload.location.longitude),
          placeName: payload.location.placeName ?? undefined,
          localityName: payload.location.localityName ?? undefined,
          administrativeArea: payload.location.administrativeArea ?? undefined,
          country: payload.location.country ?? undefined,
          altitude: payload.location.altitude ?? undefined,
          auto: payload.location.auto ?? true,
        }
      : undefined,
    weather: payload.weather ?? undefined,
    tags: payload.tags ?? [],
    starred: Boolean(payload.starred),
    createdAt: payload.createdAt ?? payload.date,
    updatedAt: payload.updatedAt,
    deletedAt: payload.deletedAt ?? null,
    dirty: false,
    meta: payload.meta ?? undefined,
  };
}

function fromWireTemplate(payload: any): Template {
  return {
    id: payload.id,
    name: payload.name,
    description: payload.description ?? undefined,
    icon: payload.icon ?? 'sunny-outline',
    fields: payload.fields ?? [],
    builtIn: payload.builtIn ?? false,
    createdAt: payload.createdAt ?? nowISO(),
    updatedAt: payload.updatedAt,
    deletedAt: payload.deletedAt ?? null,
    dirty: false,
  };
}

/* ------------------------------------------------------------------ media --- */

function mimeOf(media: Media): string {
  if (media.mime) return media.mime;
  const extension = media.uri.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXTENSION[extension] ?? (media.kind === 'video' ? 'video/mp4' : 'image/jpeg');
}

/**
 * Uploads one file and registers it against its entry.
 *
 * Returns the R2 key, or null when the local file has gone missing — that is
 * not worth failing a whole sync over, and retrying would never succeed.
 */
async function uploadMedia(entryId: string, media: Media): Promise<string | null> {
  const file = new File(media.uri);
  if (!media.uri || !file.exists) {
    console.warn('[lumen] local file missing, skipping upload', media.id);
    return null;
  }

  const mime = mimeOf(media);

  const presigned = await request<{ url: string; key: string; headers: Record<string, unknown> }>(
    'media/presign',
    { method: 'POST', body: { mime } }
  );

  await uploadFileToSignedUrl(media.uri, presigned.url, {
    ...presigned.headers,
    'Content-Type': mime,
  });

  await request('media', {
    method: 'POST',
    body: {
      id: media.id,
      entryId,
      key: presigned.key,
      kind: media.kind,
      mime,
      width: media.width ?? null,
      height: media.height ?? null,
      sizeBytes: file.size ?? null,
      date: media.date ?? null,
      md5: media.md5 ?? null,
    },
  });

  return presigned.key;
}

/**
 * Re-signs the download URLs of media this device has no file for.
 *
 * Signed URLs expire (an hour by default), but a pull only carries entries that
 * changed since the last one. Anything pulled once and never edited again — the
 * whole Day One import, typically — would keep its long-dead URL forever, and
 * every photo expo-image had not cached in that first hour would never load.
 *
 * Returns new entry objects for the ones it touched, so screens holding the old
 * media objects re-render and retry. Failure is logged, not thrown: stale URLs
 * are no reason to report the sync itself as failed.
 */
const URL_BATCH = 200; // the server's max per request
/** refresh a little early, so a URL does not die halfway through a scroll */
const URL_MARGIN_MS = 10 * 60 * 1000;

function needsFreshUrl(media: Media, cutoff: number): boolean {
  if (media.uri || !media.remoteKey) return false;
  const expires = media.remoteUrlExpiresAt ? Date.parse(media.remoteUrlExpiresAt) : 0;
  return !media.remoteUrl || expires <= cutoff;
}

/**
 * Fresh signed download URLs for the given media ids, in batches the server
 * accepts. Ids the server does not know (or cannot sign) are simply absent.
 * Stops at the first failed batch and returns what it has so far.
 */
export async function signMediaUrls(
  ids: string[]
): Promise<Map<string, { url: string; expiresAt: string }>> {
  const fresh = new Map<string, { url: string; expiresAt: string }>();

  for (let i = 0; i < ids.length; i += URL_BATCH) {
    const chunk = ids.slice(i, i + URL_BATCH);
    try {
      const requestedAt = Date.now();
      const answer = await request<{ urls: Record<string, string | null>; expiresIn: number }>(
        'media/urls',
        { method: 'POST', body: { ids: chunk } }
      );
      const expiresAt = new Date(requestedAt + answer.expiresIn * 1000).toISOString();
      chunk.forEach((id) => {
        const url = answer.urls[id];
        if (url) fresh.set(id, { url, expiresAt });
      });
    } catch (err) {
      console.warn('[lumen] could not sign media URLs', err);
      break;
    }
  }

  return fresh;
}

async function refreshRemoteUrls(entries: Entry[]): Promise<Entry[]> {
  const cutoff = Date.now() + URL_MARGIN_MS;
  const ids = [
    ...new Set(
      entries.flatMap((entry) =>
        entry.deletedAt ? [] : entry.media.filter((m) => needsFreshUrl(m, cutoff)).map((m) => m.id)
      )
    ),
  ];
  if (!ids.length) return entries;

  const fresh = await signMediaUrls(ids);
  if (!fresh.size) return entries;

  return entries.map((entry) =>
    entry.media.some((m) => fresh.has(m.id))
      ? {
          ...entry,
          media: entry.media.map((m) => {
            const update = fresh.get(m.id);
            return update
              ? { ...m, remoteUrl: update.url, remoteUrlExpiresAt: update.expiresAt }
              : m;
          }),
        }
      : entry
  );
}

/* ------------------------------------------------------------------- sync --- */

export interface SyncContext {
  entries: Entry[];
  templates: Template[];
  /** applies the merged result back into the store */
  commit: (entries: Entry[], templates: Template[]) => Promise<void>;
}

export async function runSync(context: SyncContext): Promise<SyncResult> {
  const result: SyncResult = { pushed: 0, pulled: 0, uploaded: 0, failed: 0 };

  let entries = [...context.entries];
  let templates = [...context.templates];

  /* 1 — push local changes ------------------------------------------------ */

  const dirtyEntries = entries.filter((entry) => entry.dirty);
  const dirtyTemplates = templates.filter((template) => template.dirty);

  if (dirtyEntries.length || dirtyTemplates.length) {
    await request('sync', {
      method: 'POST',
      body: {
        entries: dirtyEntries.map(toWireEntry),
        templates: dirtyTemplates.map(toWireTemplate),
      },
    });

    result.pushed = dirtyEntries.length + dirtyTemplates.length;

    const pushedEntries = new Set(dirtyEntries.map((e) => e.id));
    const pushedTemplates = new Set(dirtyTemplates.map((t) => t.id));

    // Tombstones have done their job once the server knows; keeping them would
    // grow the local store forever.
    entries = entries
      .filter((entry) => !(entry.deletedAt && pushedEntries.has(entry.id)))
      .map((entry) => (pushedEntries.has(entry.id) ? { ...entry, dirty: false } : entry));

    templates = templates
      .filter((template) => !(template.deletedAt && pushedTemplates.has(template.id)))
      .map((template) =>
        pushedTemplates.has(template.id) ? { ...template, dirty: false } : template
      );
  }

  /* 2 — upload media the server has never seen ---------------------------- */

  for (const entry of entries) {
    if (entry.deletedAt) continue;

    // Still dirty means step 1 did not manage to push it, so the server has no
    // row to attach media to — trying would just 404 on every future sync.
    if (entry.dirty) continue;

    for (const media of entry.media) {
      if (media.remoteKey) continue;

      try {
        const key = await uploadMedia(entry.id, media);
        if (key) {
          media.remoteKey = key;
          result.uploaded++;
        }
      } catch (err) {
        // One bad file must not stop the rest of the library uploading.
        console.warn('[lumen] media upload failed', media.id, err);
        result.failed++;
      }
    }
  }

  /* 3 — pull remote changes ----------------------------------------------- */

  const PAGE = 500;
  /** Safety valve: 50 pages is 25 000 records, far past any real journal. */
  const MAX_PAGES = 50;

  const since = await repo.loadSyncCursor();
  const remoteEntries: any[] = [];
  const remoteTemplates: any[] = [];
  let cursor: string | undefined;
  let serverTime: string | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await request<{
      serverTime: string;
      entries: any[];
      templates: any[];
      hasMore: boolean;
      nextCursor: string | null;
    }>('sync', {
      query: { since: since ?? undefined, cursor, limit: PAGE },
    });

    remoteEntries.push(...batch.entries);
    // Templates come whole on every page, so only the first one is new.
    if (page === 0) remoteTemplates.push(...batch.templates);

    serverTime = batch.serverTime;

    if (!batch.hasMore || !batch.nextCursor) break;
    cursor = batch.nextCursor;
  }

  const byId = new Map(entries.map((entry) => [entry.id, entry]));

  remoteEntries.forEach((payload) => {
    const local = byId.get(payload.id);

    // A local edit made after the server's copy wins and will be pushed next
    // round; overwriting it here would silently discard the user's typing.
    if (local?.dirty && local.updatedAt > payload.updatedAt) return;

    if (payload.deletedAt) {
      byId.delete(payload.id);
      return;
    }

    byId.set(payload.id, fromWireEntry(payload, local));
    result.pulled++;
  });

  const templatesById = new Map(templates.map((template) => [template.id, template]));

  remoteTemplates.forEach((payload) => {
    const local = templatesById.get(payload.id);
    if (local?.dirty && local.updatedAt > payload.updatedAt) return;

    if (payload.deletedAt) {
      templatesById.delete(payload.id);
      return;
    }

    templatesById.set(payload.id, fromWireTemplate(payload));
    result.pulled++;
  });

  /* 4 — re-sign expired download URLs ------------------------------------ */

  const merged = await refreshRemoteUrls([...byId.values()]);

  await context.commit(merged, [...templatesById.values()]);

  // Only advance the cursor once every page landed and the merge succeeded —
  // a crash mid-sweep must re-deliver the same window rather than skip it.
  if (serverTime) await repo.saveSyncCursor(serverTime);

  return result;
}

export { ApiError };
