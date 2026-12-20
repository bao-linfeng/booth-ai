import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import { designFixtureModelsSchema } from '../../../design/bom-schema.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
import { listEnabledFixtureModels } from '../../../../modules/design/fixtures/service.js';

type FixtureModel = {
  id: string;
  kind: 'counter' | 'display' | 'meeting' | 'other';
  name: string;
  width: number;
  depth: number;
  height: number;
  group?: string;
  publisher?: string;
  license?: string;
  sku?: string;
  thumbnail?: string;
};

export function registerClientDesignFixturesRoutes(app: FastifyInstance, pool: pg.Pool, storage: ReturnType<typeof createStorage>) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    `/design/fixtures`,
    { schema: { tags: ['design'], response: { 200: successResponse(designFixtureModelsSchema) } } },
    async () => {
      const models = await listEnabledFixtureModels(pool, storage);
      return { code: 0 as const, data: { models: models as FixtureModel[] } };
    },
  );
}
