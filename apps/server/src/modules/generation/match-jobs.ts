import type pg from 'pg';
import type { createStorage } from '../../infra/storage.js';
import { signImageLinks } from '../media/links.js';
import type { Renditions } from '../media/renditions.js';

interface SearchTheme {
  jobId: string;
  status: string;
  createdAt: string;
  thumbnailUrl: string | null;
  previewUrl: string | null;
}

interface SearchArtwork {
  jobId: string;
  status: string;
  deliveryStatus: string;
  createdAt: string;
  views: Array<{ direction: string; thumbnailUrl: string; previewUrl: string }>;
}

interface SearchGeneration {
  theme: SearchTheme;
  artwork: SearchArtwork | null;
}

export async function listMatchJobs(
  pool: pg.Pool,
  storage: Pick<ReturnType<typeof createStorage>, 'signDownload'>,
  userId: string,
  matchIds: string[],
): Promise<Map<string, Map<string, SearchGeneration>>> {
  const searches = new Map<string, Map<string, SearchGeneration>>();
  if (!matchIds.length) return searches;
  const result = await pool.query<{
    matchId: string;
    schemeCode: string;
    jobId: string;
    status: string;
    createdAt: string;
    objectKey: string | null;
    renditions: Renditions | null;
    artworkJobId: string | null;
    artworkStatus: string;
    deliveryStatus: string;
    artworkCreatedAt: string;
    views: Array<{ direction: string; objectKey: string; renditions: Renditions | null }>;
  }>(
    `WITH latest_theme AS (
       SELECT DISTINCT ON (match_id, scheme_code) * FROM scheme_theme_jobs
       WHERE user_id = $1 AND match_id = ANY($2::uuid[])
       ORDER BY match_id, scheme_code, created_at DESC, id DESC
     )
     SELECT t.match_id AS "matchId", t.scheme_code AS "schemeCode", t.id AS "jobId", t.status::text,
       t.created_at AS "createdAt", preview.object_key AS "objectKey", preview.renditions, a.id AS "artworkJobId",
       a.status::text AS "artworkStatus", a.delivery_status AS "deliveryStatus", a.created_at AS "artworkCreatedAt",
       COALESCE(views.items, '[]'::jsonb) AS views
     FROM latest_theme t
     LEFT JOIN LATERAL (
       SELECT v.object_key, v.renditions FROM scheme_theme_job_results r JOIN asset_versions v ON v.id = r.asset_version_id AND v.asset_id = r.asset_id
       WHERE r.job_id = t.id AND (t.selected_result_id IS NULL OR r.id = t.selected_result_id)
       ORDER BY r.ordinal, r.id LIMIT 1
     ) preview ON true
     LEFT JOIN LATERAL (
       SELECT * FROM scheme_artwork_jobs WHERE user_id = $1 AND scheme_code = t.scheme_code AND theme_job_id = t.id
         AND theme_result_id = t.selected_result_id AND theme_selection_revision = t.selection_revision
       ORDER BY created_at DESC, id DESC LIMIT 1
     ) a ON true
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(jsonb_build_object('direction', r.direction, 'objectKey', v.object_key, 'renditions', v.renditions)
         ORDER BY CASE r.direction WHEN 'front' THEN 1 WHEN 'back' THEN 2 WHEN 'left' THEN 3 WHEN 'right' THEN 4 END) AS items
       FROM scheme_artwork_job_results r JOIN asset_versions v ON v.id = r.asset_version_id AND v.asset_id = r.asset_id
       WHERE r.job_id = a.id AND r.direction IS NOT NULL
     ) views ON true`,
    [userId, matchIds],
  );
  await Promise.all(
    result.rows.map(async row => {
      const schemeJobs = searches.get(row.matchId) ?? new Map<string, SearchGeneration>();
      searches.set(row.matchId, schemeJobs);
      const theme = {
        jobId: row.jobId,
        status: row.status,
        createdAt: row.createdAt,
        ...(row.objectKey
          ? await signImageLinks(storage, { objectKey: row.objectKey, renditions: row.renditions }, 900)
          : { thumbnailUrl: null, previewUrl: null }),
      };
      const artwork = row.artworkJobId
        ? {
            jobId: row.artworkJobId,
            status: row.artworkStatus,
            deliveryStatus: row.deliveryStatus,
            createdAt: row.artworkCreatedAt,
            views: await Promise.all(
              row.views.map(async view => ({ direction: view.direction, ...(await signImageLinks(storage, view, 900)) })),
            ),
          }
        : null;
      schemeJobs.set(row.schemeCode, { theme, artwork });
    }),
  );
  return searches;
}
