import type pg from 'pg';

export type AdminArtworkJobFilters = {
  userId?: string;
  status?: string;
  schemeCode?: string;
  purpose?: 'scheme_artwork' | 'design_background';
  page: number;
  pageSize: number;
};

export type AdminArtworkJobRow = {
  jobId: string;
  userId: string;
  userEmail: string | null;
  purpose: 'scheme_artwork' | 'design_background';
  schemeCode: string | null;
  status: string;
  deliveryStatus: string;
  unitCredits: number | null;
  createdAt: Date;
  completedAt: Date | null;
};

function buildWhere(filters: Array<[unknown, string]>) {
  const values: unknown[] = [];
  const clauses: string[] = [];
  for (const [value, expression] of filters) {
    if (value !== undefined) {
      values.push(value);
      clauses.push(expression.replace('$?', `$${values.length}`));
    }
  }
  return { condition: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '', values };
}

export async function listAdminArtworkJobs(database: Pick<pg.Pool, 'query'>, filters: AdminArtworkJobFilters) {
  const includeArtwork = filters.purpose !== 'design_background';
  const includeCanvas = filters.purpose !== 'scheme_artwork' && !filters.schemeCode;
  const artworkWhere = buildWhere([
    [filters.userId || undefined, 'j.user_id = $?'],
    [filters.status || undefined, 'j.status = $?'],
    [filters.schemeCode || undefined, 'j.scheme_code = $?'],
  ]);
  const canvasWhere = buildWhere([
    [filters.userId || undefined, 'j.user_id = $?'],
    [filters.status || undefined, 'j.status = $?'],
  ]);

  const [artworkCount, canvasCount] = await Promise.all([
    includeArtwork
      ? database.query<{ total: string }>(
          `SELECT count(*) AS total FROM scheme_artwork_jobs j${artworkWhere.condition}`,
          artworkWhere.values,
        )
      : Promise.resolve({ rows: [{ total: '0' }] }),
    includeCanvas
      ? database.query<{ total: string }>(
          `SELECT count(*) AS total FROM design_background_jobs j${canvasWhere.condition}`,
          canvasWhere.values,
        )
      : Promise.resolve({ rows: [{ total: '0' }] }),
  ]);
  const total = Number(artworkCount.rows[0]?.total ?? 0) + Number(canvasCount.rows[0]?.total ?? 0);

  const [artworkRows, canvasRows] = await Promise.all([
    includeArtwork
      ? database.query<AdminArtworkJobRow>(
          `SELECT j.id AS "jobId", j.user_id AS "userId", u.email AS "userEmail", 'scheme_artwork' AS purpose,
             j.scheme_code AS "schemeCode", j.status, j.delivery_status AS "deliveryStatus",
             j.unit_credits AS "unitCredits", j.created_at AS "createdAt", j.completed_at AS "completedAt"
           FROM scheme_artwork_jobs j LEFT JOIN users u ON u.id = j.user_id${artworkWhere.condition}`,
          artworkWhere.values,
        )
      : Promise.resolve({ rows: [] as AdminArtworkJobRow[] }),
    includeCanvas
      ? database.query<AdminArtworkJobRow>(
          `SELECT j.id AS "jobId", j.user_id AS "userId", u.email AS "userEmail", 'design_background' AS purpose,
             NULL AS "schemeCode", j.status, j.delivery_status AS "deliveryStatus",
             j.unit_credits AS "unitCredits", j.created_at AS "createdAt", j.completed_at AS "completedAt"
           FROM design_background_jobs j LEFT JOIN users u ON u.id = j.user_id${canvasWhere.condition}`,
          canvasWhere.values,
        )
      : Promise.resolve({ rows: [] as AdminArtworkJobRow[] }),
  ]);

  const items = [...artworkRows.rows, ...canvasRows.rows]
    .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
    .slice((filters.page - 1) * filters.pageSize, filters.page * filters.pageSize);
  return { items, total };
}

export type AdminArtworkJobDetail = {
  userId: string;
  userEmail: string | null;
  schemeCode: string;
  status: string;
  deliveryStatus: string;
  unitCredits: number | null;
  snapshot: { source?: { objectKey: string; versionId: string } } | null;
  createdAt: Date;
  completedAt: Date | null;
};

export async function getAdminArtworkJob(database: Pick<pg.Pool, 'query'>, jobId: string) {
  const job = (
    await database.query<AdminArtworkJobDetail>(
      `SELECT j.user_id AS "userId", u.email AS "userEmail", j.scheme_code AS "schemeCode",
         j.status, j.delivery_status AS "deliveryStatus", j.unit_credits AS "unitCredits",
         j.generation_snapshot AS snapshot, j.created_at AS "createdAt", j.completed_at AS "completedAt"
       FROM scheme_artwork_jobs j LEFT JOIN users u ON u.id = j.user_id
       WHERE j.id = $1`,
      [jobId],
    )
  ).rows[0];
  if (!job) return null;

  const directions = (
    await database.query<{ direction: string; status: string; reason: string | null }>(
      'SELECT direction, status, reason FROM scheme_artwork_job_directions WHERE job_id = $1',
      [jobId],
    )
  ).rows;
  return { ...job, directions };
}

export type AdminCanvasArtworkJobDetail = {
  userId: string;
  userEmail: string | null;
  prompt: string | null;
  status: string;
  deliveryStatus: string;
  unitCredits: number | null;
  createdAt: Date;
  completedAt: Date | null;
};

export type AdminCanvasArtworkDirection = {
  direction: string;
  status: string;
  reason: string | null;
  objectKey: string;
  filename: string;
  byteSize: string;
  widthPx: number;
  heightPx: number;
  renditions: unknown;
};

export async function getAdminCanvasArtworkJob(database: Pick<pg.Pool, 'query'>, jobId: string) {
  const job = (
    await database.query<AdminCanvasArtworkJobDetail>(
      `SELECT j.user_id AS "userId", u.email AS "userEmail",
         j.generation_snapshot->>'prompt' AS prompt,
         j.status, j.delivery_status AS "deliveryStatus", j.unit_credits AS "unitCredits",
         j.created_at AS "createdAt", j.completed_at AS "completedAt"
       FROM design_background_jobs j LEFT JOIN users u ON u.id = j.user_id
       WHERE j.id = $1`,
      [jobId],
    )
  ).rows[0];
  if (!job) return null;

  const [directions, files] = await Promise.all([
    database.query<{ direction: string; status: string; reason: string | null }>(
      'SELECT direction, status, reason FROM design_background_job_directions WHERE job_id = $1',
      [jobId],
    ),
    database.query<Omit<AdminCanvasArtworkDirection, 'status' | 'reason'>>(
      `SELECT direction, object_key AS "objectKey", original_filename AS filename,
         byte_size AS "byteSize", width_px AS "widthPx", height_px AS "heightPx", renditions
       FROM design_background_job_results WHERE job_id = $1`,
      [jobId],
    ),
  ]);
  return { ...job, directions: directions.rows, files: files.rows };
}
