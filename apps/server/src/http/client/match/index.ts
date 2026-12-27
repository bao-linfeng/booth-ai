import { canDeriveDesign } from '../../../modules/design-promotion/derivation.js';
import type { TypeProvider } from '../../type-provider.js';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import type { Config } from '../../../config.js';
import type { createStorage } from '../../../infra/storage.js';
import {
  getSchemeCoverUrl,
  getMatchCatalog,
  getMatchScheme,
  createMatchRecord,
  parseMatchRequirement,
} from '../../../modules/match/service.js';
import { requestMessageLocale } from '../../locale.js';
import { recordMatchEvent } from '../../../modules/match/analytics/events.js';
import { getProvidedVisitorId, getVisitorId } from './identity.js';
import { rateLimit } from '../../rate-limits.js';
import { catalogRouteSchema, coverRouteSchema, matchRouteSchema, parseRouteSchema, schemeRouteSchema } from './schema.js';

/** 匹配/解析结果里的提示文案跟随 Accept-Language，缺省或不支持的语言回退中文。 */

export async function registerMatchRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
  config: Config,
) {
  await app.register(async plugin => {
    const routes = plugin.withTypeProvider<TypeProvider>();
    routes.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      await rateLimit(redis, 'selection')(request, reply);
    });

    routes.get('/catalog/options', { schema: catalogRouteSchema }, async request => {
      const locale = request.query.locale ?? request.headers['accept-language']?.split(',')[0]?.split(';')[0]?.trim() ?? 'zh-CN';
      return { code: 0, data: await getMatchCatalog(pool, locale) } as const;
    });

    routes.post('/match/requirements/parse', { schema: parseRouteSchema }, async request => {
      const visitorId = getVisitorId(request);
      const userId = request.principal?.localId ?? null;
      const data = await parseMatchRequirement(pool, config, request.body, { visitorId, userId }, requestMessageLocale(request));
      request.log.info({ attemptId: data.attemptId, parseId: data.parseId, degraded: data.degraded }, 'requirement parsed');
      return { code: 0, data } as const;
    });

    routes.post('/match/records', { schema: matchRouteSchema }, async request => {
      const visitorId = getVisitorId(request);
      const userId = request.principal?.localId ?? null;
      const data = await createMatchRecord(pool, storage, request.body, { visitorId, userId }, requestMessageLocale(request));

      request.log.info(
        {
          rulesVersion: data.rulesVersion,
          candidateCount: data.diagnostics.ready,
          counts: data.counts,
          diagnostics: data.diagnostics,
        },
        'match completed',
      );

      request.log.info({ attemptId: data.attemptId, matchId: data.matchId }, 'match recorded');
      return { code: 0, data } as const;
    });

    // 地址固定、每次重新签名，可长期放在 <img> 里（客服会话中的方案卡片）；浏览器缓存短于签名有效期
    routes.get('/schemes/:code/cover', { schema: coverRouteSchema }, async (request, reply) => {
      const url = await getSchemeCoverUrl(pool, storage, request.params.code, 300);
      reply.header('Cache-Control', 'private, max-age=240');
      return reply.redirect(url, 302);
    });

    routes.get('/schemes/:code', { schema: schemeRouteSchema }, async request => {
      const { candidate, availability } = await getMatchScheme(pool, storage, request.params.code);
      if (request.query.matchId) {
        await recordMatchEvent(
          pool,
          request.query.matchId,
          candidate.code,
          'detail',
          request.principal?.localId ?? null,
          getProvidedVisitorId(request),
        ).catch(() => request.log.warn('Match detail tracking failed'));
      }

      return {
        code: 0,
        data: {
          code: candidate.code,
          canDeriveDesign: await canDeriveDesign(pool, candidate.code),
          images: candidate.images,
          specifications: candidate.specifications,
          description: candidate.description,
          resources: {
            model: availability.model,
            glb: availability.glb,
            framework: availability.framework,
            bom: true,
            renderings: candidate.images.length > 0,
            masks: candidate.images.length === 3,
            drawings: availability.drawing,
            artworks: availability.artwork,
          },
          actions: {
            theme: 'available',
            bom: 'available',
            drawings: availability.drawing ? 'available' : 'unavailable',
            artworks: availability.artwork ? 'available' : 'unavailable',
            quote: 'available',
            modelDownload: availability.model ? 'available' : 'unavailable',
          },
        },
      } as const;
    });
  });
}
