import type { TypeProvider } from '../../type-provider.js';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { clientUserId } from '../../authentication.js';
import { successResponse } from '../../schemas.js';
import { getCreditBalance, signInForCredits } from '../../../modules/credits/account-service.js';

const balanceSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['balance', 'reserved', 'available'],
  properties: {
    balance: { type: 'integer', description: '账面积分' },
    reserved: { type: 'integer', description: '任务预占积分' },
    available: { type: 'integer', description: '扣除预占后的可用积分' },
  },
} as const;
const signInSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['amount', ...balanceSchema.required],
  properties: { amount: { type: 'integer', description: '本次签到获得的积分' }, ...balanceSchema.properties },
} as const;

export async function registerClientCreditRoutes(app: FastifyInstance, pool: pg.Pool): Promise<void> {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/credits/balance',
    { schema: { tags: ['client-credits'], response: { 200: successResponse(balanceSchema) } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const userId = clientUserId(request);
      return { code: 0, data: await getCreditBalance(pool, userId) } as const;
    },
  );

  routes.post(
    '/credits/sign-in',
    { schema: { tags: ['client-credits'], response: { 200: successResponse(signInSchema) } } },
    async request => {
      const userId = clientUserId(request);
      return { code: 0, data: await signInForCredits(pool, userId) } as const;
    },
  );
}
