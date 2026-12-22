import type pg from 'pg';

export interface CanvasTemplate {
  id: string;
  key: string;
  name: string;
  description: string;
  paper: string;
  ink: string;
  accent: string;
  marks: string;
  sortOrder: number;
  enabled: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTemplateInput {
  key: string;
  name: string;
  description?: string;
  paper: string;
  ink: string;
  accent: string;
  marks: string;
  sortOrder?: number;
  enabled?: boolean;
}

export interface UpdateTemplateInput {
  name?: string;
  description?: string;
  paper?: string;
  ink?: string;
  accent?: string;
  marks?: string;
  sortOrder?: number;
  enabled?: boolean;
  expectedRevision: number;
}

type TemplateRow = Omit<CanvasTemplate, 'createdAt' | 'updatedAt'> & { createdAt: Date; updatedAt: Date };

const columns = `id, key, name, description, paper, ink, accent, marks,
  sort_order AS "sortOrder", enabled, revision,
  created_at AS "createdAt", updated_at AS "updatedAt"`;

function toTemplate(row: TemplateRow): CanvasTemplate {
  return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

export async function listCanvasTemplates(
  pool: pg.Pool,
  filters: { enabled?: boolean; page: number; pageSize: number },
): Promise<{ items: CanvasTemplate[]; total: number }> {
  const where: string[] = [];
  const values: unknown[] = [];
  if (filters.enabled !== undefined) {
    values.push(filters.enabled);
    where.push(`enabled = $${values.length}`);
  }
  const condition = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const total = await pool.query<{ total: string }>(`SELECT count(*) AS total FROM design_canvas_templates${condition}`, values);
  const items = await pool.query<TemplateRow>(
    `SELECT ${columns} FROM design_canvas_templates${condition} ORDER BY sort_order ASC, id ASC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, filters.pageSize, (filters.page - 1) * filters.pageSize],
  );
  return { items: items.rows.map(toTemplate), total: Number(total.rows[0]?.total ?? 0) };
}

export async function listEnabledCanvasTemplates(pool: pg.Pool) {
  type PublicTemplate = Pick<CanvasTemplate, 'id' | 'key' | 'name' | 'description' | 'paper' | 'ink' | 'accent' | 'marks' | 'sortOrder'>;
  const result = await pool.query<PublicTemplate>(
    `SELECT id, key, name, description, paper, ink, accent, marks, sort_order AS "sortOrder"
     FROM design_canvas_templates WHERE enabled = true ORDER BY sort_order ASC, id ASC`,
  );
  return result.rows;
}

export async function getCanvasTemplate(pool: pg.Pool, id: string): Promise<CanvasTemplate | null> {
  const result = await pool.query<TemplateRow>(`SELECT ${columns} FROM design_canvas_templates WHERE id = $1`, [id]);
  return result.rows[0] ? toTemplate(result.rows[0]) : null;
}

export async function createCanvasTemplate(pool: pg.Pool, input: CreateTemplateInput, adminId: string): Promise<CanvasTemplate> {
  const existing = await pool.query('SELECT id FROM design_canvas_templates WHERE key = $1', [input.key]);
  if (existing.rows[0])
    throw Object.assign(new Error('Canvas template key already exists'), { statusCode: 409, reason: 'CANVAS_TEMPLATE_KEY_CONFLICT' });
  const result = await pool.query<TemplateRow>(
    `INSERT INTO design_canvas_templates (key, name, description, paper, ink, accent, marks, sort_order, enabled, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) RETURNING ${columns}`,
    [
      input.key,
      input.name,
      input.description ?? '',
      input.paper,
      input.ink,
      input.accent,
      input.marks,
      input.sortOrder ?? 0,
      input.enabled ?? true,
      adminId,
    ],
  );
  return toTemplate(result.rows[0]!);
}

export async function updateCanvasTemplate(
  pool: pg.Pool,
  id: string,
  input: UpdateTemplateInput,
  adminId: string,
): Promise<CanvasTemplate> {
  const current = await getCanvasTemplate(pool, id);
  if (!current) throw Object.assign(new Error('Canvas template not found'), { statusCode: 404 });
  if (current.revision !== input.expectedRevision)
    throw Object.assign(new Error('Canvas template revision conflict'), { statusCode: 409, reason: 'CANVAS_TEMPLATE_REVISION_CONFLICT' });
  const result = await pool.query<TemplateRow>(
    `UPDATE design_canvas_templates SET
      name = COALESCE($1, name),
      description = COALESCE($2, description),
      paper = COALESCE($3, paper),
      ink = COALESCE($4, ink),
      accent = COALESCE($5, accent),
      marks = COALESCE($6, marks),
      sort_order = COALESCE($7, sort_order),
      enabled = COALESCE($8, enabled),
      revision = revision + 1,
      updated_by = $9,
      updated_at = now()
    WHERE id = $10 AND revision = $11 RETURNING ${columns}`,
    [
      input.name ?? null,
      input.description ?? null,
      input.paper ?? null,
      input.ink ?? null,
      input.accent ?? null,
      input.marks ?? null,
      input.sortOrder ?? null,
      input.enabled ?? null,
      adminId,
      id,
      input.expectedRevision,
    ],
  );
  if (result.rows[0]) return toTemplate(result.rows[0]);
  throw Object.assign(new Error('Canvas template revision conflict'), { statusCode: 409 });
}
