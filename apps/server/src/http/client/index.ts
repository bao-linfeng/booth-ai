import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { Config } from '../../config.js';
import { registerClientAuthRoutes } from './auth/index.js';
import type { createStorage } from '../../infra/storage.js';
import { registerMatchRoutes } from './match/index.js';
import { registerClientBomRoutes } from './schemes/bom/index.js';
import { registerThemeModelRoutes } from './scheme-theme-jobs/index.js';
import { registerClientSchemeAssetRoutes } from './schemes/index.js';
import { registerArtworkJobRoutes } from './scheme-artwork-jobs/index.js';
import { registerClientCustomRequestRoutes } from './custom-requests/index.js';
import { registerClientCreditRoutes } from './credits/index.js';
import { registerDesignQuotes } from './design-quotes/index.js';
import { registerQuoteRequestRoutes } from './quote-requests/index.js';
import { registerClientProjectRoutes } from './projects/index.js';
import { registerClientMatchHistoryRoutes } from './match/records/index.js';
import { registerAuthentication } from '../authentication.js';
import { registerClientCustomerServiceRoutes } from './customer-service/index.js';
import { registerBoothDesignRoutes } from './design/concept-jobs/index.js';
import { registerClientCanvasTemplateRoutes } from './design/canvas-templates/index.js';
import { registerCanvasArtworkJobRoutes } from './design/background-jobs/index.js';
import { registerClientDesignRecordRoutes } from './design/records/index.js';
import { registerDraftRoutes } from './design/drafts/index.js';
import { registerClientDesignBomRoutes } from './design/bom/index.js';
export async function registerClientModule(
  app: FastifyInstance,
  config: Config,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
): Promise<void> {
  await app.register(
    async client => {
      registerAuthentication(client, pool, redis, 'client');
      await registerClientAuthRoutes(client, config, pool, redis);
      await registerClientCreditRoutes(client, pool);
      await registerQuoteRequestRoutes(client, pool, redis);
      if (config.designQuoteEnabled) await registerDesignQuotes(client, pool, redis, storage);
      await registerClientProjectRoutes(client, pool, storage);
      await registerClientMatchHistoryRoutes(client, pool, storage);
      await registerMatchRoutes(client, pool, redis, storage, config);
      await registerClientCustomRequestRoutes(client, pool, redis);
      await registerClientBomRoutes(client, pool);
      await registerClientSchemeAssetRoutes(client, pool, storage);
      await registerThemeModelRoutes(client, pool, redis, storage);
      await registerArtworkJobRoutes(client, pool, redis, storage);
      await registerClientCustomerServiceRoutes(client, config, pool, redis, storage);
      await registerBoothDesignRoutes(client, pool, redis, storage);
      await registerClientCanvasTemplateRoutes(client, pool);
      await registerCanvasArtworkJobRoutes(client, pool, redis, storage);
      await registerClientDesignRecordRoutes(client, pool, storage);
      await registerDraftRoutes(client, pool, redis, config.nodeEnv === 'production', storage);
      await registerClientDesignBomRoutes(client, pool, redis, storage, config);
    },
    { prefix: '/api/v1/client' },
  );
}
