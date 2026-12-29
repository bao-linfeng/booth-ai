import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import type { LayoutSnapshot } from '../../../../modules/design/product-systems/types.js';
import { previewDesignBom, getDesignBomVersion, saveDesignBom, type ExpectedBom } from '../../../../modules/design/bom/bom-versions.js';
import { DESIGN_BOM_XLSX, designBomWorkbook } from '../../../../modules/design/bom/bom-workbook.js';
import { clientUserId } from '../../../authentication.js';
import {
  designBomDraftExportBody,
  designBomPreviewBody,
  designBomSaveBody,
  designBomSavedSchema,
  designBomPreviewSchema,
  bomVersionParams,
} from '../../../design/bom-schema.js';
import { rateLimit } from '../../../rate-limits.js';
import { fileResponse, successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
import type { Config } from '../../../../config.js';
import { registerClientDesignFixturesRoutes } from '../fixtures/index.js';
import { registerClientDesignModelJobsRoutes } from '../model-jobs/index.js';
import { registerClientDesignRenderingsRoutes } from '../renderings/index.js';
import { designIdentity } from '../browser.js';

function bomSource(request: FastifyRequest, { designId, draftId }: { designId?: string; draftId?: string }) {
  if (draftId && designId) throw Object.assign(new Error('Ambiguous BOM source'), { statusCode: 400, reason: 'INVALID_REQUEST' });
  if (draftId) return { draftId, identity: designIdentity(request) };
  if (designId) return { id: designId, userId: clientUserId(request) };
}

export async function registerClientDesignBomRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
  config: Config,
) {
  const routes = app.withTypeProvider<TypeProvider>();
  const prefix = '/design/bom';
  registerClientDesignFixturesRoutes(app, pool, storage);
  registerClientDesignModelJobsRoutes(app, pool, redis, storage, config);
  registerClientDesignRenderingsRoutes(app, pool, redis, storage);
  routes.post(
    `${prefix}/preview`,
    {
      preHandler: rateLimit(redis, 'designBomPreview'),
      schema: { tags: ['design'], body: designBomPreviewBody, response: { 200: successResponse(designBomPreviewSchema) } },
    },
    async request =>
      ({
        code: 0,
        data: await previewDesignBom(pool, request.body.layout, bomSource(request, request.body)),
      }) as const,
  );
  routes.post(
    `${prefix}/versions`,
    {
      preHandler: rateLimit(redis, 'designBomSave'),
      schema: { tags: ['design'], body: designBomSaveBody, response: { 200: successResponse(designBomSavedSchema) } },
    },
    async request => {
      const { designId, name, layout } = request.body;
      return {
        code: 0,
        data: await saveDesignBom(pool, clientUserId(request), designId, name.trim(), layout, request.body.designRevision),
      } as const;
    },
  );
  app.post<{ Body: ExpectedBom & { designId?: string; draftId?: string; name: string; layout: LayoutSnapshot } }>(
    `${prefix}/export`,
    {
      preHandler: rateLimit(redis, 'designBomExport'),
      schema: { tags: ['design'], body: designBomDraftExportBody, response: fileResponse(DESIGN_BOM_XLSX) },
    },
    async (request, reply) => {
      const { name, layout } = request.body;
      const bom = await previewDesignBom(pool, layout, bomSource(request, request.body), request.body);
      return reply
        .type(DESIGN_BOM_XLSX)
        .header('Content-Disposition', 'attachment; filename="design-bom.xlsx"')
        .header('Cache-Control', 'private, no-store')
        .send(await designBomWorkbook(name.trim(), layout, bom));
    },
  );
  app.get<{ Params: { bomVersionId: string } }>(
    `${prefix}/versions/:bomVersionId/export`,
    {
      preHandler: rateLimit(redis, 'designBomExport'),
      schema: { tags: ['design'], params: bomVersionParams, response: fileResponse(DESIGN_BOM_XLSX) },
    },
    async (request, reply) => {
      const saved = await getDesignBomVersion(pool, request.params.bomVersionId, clientUserId(request));
      return reply
        .type(DESIGN_BOM_XLSX)
        .header('Content-Disposition', 'attachment; filename="design-bom.xlsx"')
        .header('Cache-Control', 'private, no-store')
        .send(await designBomWorkbook(saved.name, saved.layout, saved.bom, saved));
    },
  );
}
