import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { Config } from '../../config.js';
import { createStorage } from '../../infra/storage.js';
import { registerAuthentication } from '../authentication.js';
import { registerAdminAuthRoutes } from './auth/index.js';
import { registerAdminMeRoutes } from './me/index.js';
import { registerAdminUserRoutes } from './users/index.js';
import { registerAdminSchemesRoutes } from './schemes/index.js';
import { registerAdminSchemeImportsRoutes } from './scheme-imports/index.js';
import { registerAdminAssetsRoutes } from './assets/index.js';
import { registerAdminBomRoutes } from './bill-of-materials/index.js';
import { registerAdminReviewsRoutes } from './reviews/index.js';
import { registerAdminDictionariesRoutes } from './dictionaries/index.js';
import { registerAdminAuditLogsRoutes } from './audit-logs/index.js';
import { registerAdminAiModelRoutes } from './ai-models/index.js';
import { registerAdminPromptTemplateRoutes } from './prompt-templates/index.js';
import { registerAdminProjectRoutes } from './projects/index.js';
import { registerAdminProjectNotificationRoutes } from './project-notifications/index.js';
import { registerAdminSchemeSearchesRoutes } from './scheme-searches/index.js';
import { registerAdminCreditRoutes } from './credits/index.js';
import { registerAdminGenerationJobRoutes } from './generation-jobs/index.js';
import { registerAdminAuthorization } from './authorization.js';
import { registerAdminRoleRoutes } from './roles/index.js';
import { registerAdminDashboardRoutes } from './dashboard/index.js';
import { registerAdminBoothDesignRoutes } from './booth-design/index.js';
import { registerAdminFs62DesignRoutes } from './fs62-designs/index.js';
import { registerAdminFs62BomRoutes } from './fs62-bom/index.js';
import { registerAdminCustomerServiceRoutes } from './customer-service/index.js';
import { registerAdminCanvasTemplateRoutes } from './canvas-templates/index.js';
import { registerAdminArtworkJobRoutes } from './artwork-jobs/index.js';
import { registerAdminFixtureModelRoutes } from './fixture-models/index.js';
import { registerAdminFs62RendererAssetRoutes } from './fs62-renderer-assets/index.js';

export async function registerAdminModule(
  app: FastifyInstance,
  config: Config,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
): Promise<void> {
  await app.register(
    async admin => {
      registerAuthentication(admin, pool, redis, 'admin');
      registerAdminAuthorization(admin);
      await registerAdminRoleRoutes(admin, pool);
      await registerAdminAuthRoutes(admin, config, pool, redis);
      await registerAdminMeRoutes(admin, pool);
      await registerAdminDashboardRoutes(admin, pool);
      await registerAdminCreditRoutes(admin, pool);
      await registerAdminUserRoutes(admin, pool);
      await registerAdminSchemesRoutes(admin, pool);
      await registerAdminSchemeImportsRoutes(admin, pool);
      await registerAdminAssetsRoutes(admin, pool, storage);
      await registerAdminBomRoutes(admin, pool, storage);
      await registerAdminReviewsRoutes(admin, pool);
      await registerAdminDictionariesRoutes(admin, pool);
      await registerAdminAuditLogsRoutes(admin, pool);
      await registerAdminProjectRoutes(admin, pool, storage);
      await registerAdminProjectNotificationRoutes(admin, pool);
      await registerAdminSchemeSearchesRoutes(admin, pool);
      await registerAdminAiModelRoutes(admin, pool, redis, config.aiModelEncryptionKey);
      await registerAdminPromptTemplateRoutes(admin, pool);
      await registerAdminGenerationJobRoutes(admin, pool, storage, redis);
      await registerAdminBoothDesignRoutes(admin, pool, storage);
      await registerAdminFs62DesignRoutes(admin, pool, storage);
      await registerAdminFs62BomRoutes(admin, pool, storage);
      await registerAdminCustomerServiceRoutes(admin, pool, redis);
      await registerAdminCanvasTemplateRoutes(admin, pool);
      await registerAdminArtworkJobRoutes(admin, pool, storage);
      await registerAdminFixtureModelRoutes(admin, pool, storage);
      await registerAdminFs62RendererAssetRoutes(admin, pool, storage);
    },
    { prefix: '/api/v1/admin' },
  );
}
