import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Expected } from '../../../../modules/design/bom-rules/repository.js';
import { ruleService } from '../../../../modules/design/bom-rules/service.js';
import { listSystems, systemByCode } from '../../../../modules/design/product-systems/index.js';
import { adminUserId } from '../../../authentication.js';
import { bomRowSchema, ruleIssueSchema } from '../../../design/bom-schema.js';
import { successResponse } from '../../../schemas.js';
import { requireAdminPermission } from '../../authorization.js';

function object(properties: Record<string, unknown>) {
  return { type: 'object', properties, additionalProperties: false, required: Object.keys(properties) };
}
const text = { type: 'string' };
const integer = { type: 'integer', minimum: 1, maximum: 2147483647 };
const query = { productSystem: { type: 'string', minLength: 1, maxLength: 128 } };
const expected = { expectedVersion: integer, expectedRevision: { ...integer, minimum: 0 } };
const description = { ...text, maxLength: 500 };
const settings = { type: 'object', additionalProperties: true };
const messages = { type: 'array', items: ruleIssueSchema };
const validation = object({ errors: messages, warnings: messages });
const version = object({
  version: integer,
  schemaVersion: integer,
  settings,
  description,
  createdBy: { type: ['string', 'null'] },
  createdAt: { type: 'string', format: 'date-time' },
});
const saved = object({ baseVersion: integer, revision: integer, schemaVersion: integer, validation, settings, description });
const params = object({ version: integer });

const schema = (data: object) => ({ tags: ['admin-design'], querystring: object(query), response: { 200: successResponse(data) } });
const read = { permissions: ['design-bom-rules.read'] } as const;
const write = { permissions: ['design-bom-rules.write'] } as const;
const release = { permissions: ['design-bom-rules.publish'] } as const;
const ok = <T>(data: T) => ({ code: 0, data });
type Path = { Params: { version: number } };
type Simulation = Expected & { source: 'case' | 'bom' | 'design'; id: string };

export function registerRuleRoutes(app: FastifyInstance, pool: pg.Pool) {
  const path = '/design/bom/rules';
  type Query = { Querystring: { productSystem: string } };
  const service = async (q: Query['Querystring']) => ruleService(pool, await systemByCode(pool, q.productSystem));
  const systems = object({
    id: text,
    name: text,
    productSystemCode: text,
    schemaVersion: { type: ['integer', 'null'] },
    initialized: { type: 'boolean' },
    capabilities: object({ bomRules: { type: 'boolean' }, model: { type: 'boolean' }, simulation: { type: 'boolean' } }),
    cases: { type: 'array', items: object({ id: text, name: text }) },
  });
  app.get(
    path + '/systems',
    { config: read, schema: { tags: ['admin-design'], response: { 200: successResponse({ type: 'array', items: systems }) } } },
    async () => ok(await listSystems(pool)),
  );
  app.post<Query>(path + '/initialize', { config: release, schema: schema(version) }, async r =>
    ok(await (await service(r.query)).initialize(adminUserId(r))),
  );
  app.get<Query>(path, { config: read, schema: schema(version) }, async r => ok(await (await service(r.query)).current()));
  app.get<Query>(path + '/versions', { config: read, schema: schema({ type: 'array', items: version }) }, async r =>
    ok(await (await service(r.query)).history()),
  );
  app.get<Query & Path>(path + '/versions/:version', { config: read, schema: { ...schema(version), params } }, async r =>
    ok(await (await service(r.query)).current(r.params.version)),
  );
  app.get<Query>(path + '/draft', { config: read, schema: schema({ anyOf: [saved, { type: 'null' }] }) }, async r =>
    ok(await (await service(r.query)).draft()),
  );
  app.put<Query & { Body: Expected & { settings: unknown; description: string } }>(
    path + '/draft',
    { config: write, schema: { ...schema(saved), body: object({ ...expected, settings, description }) } },
    async r => ok(await (await service(r.query)).save(r.body, adminUserId(r), r.body)),
  );
  app.delete<Query & { Querystring: Expected }>(
    path + '/draft',
    { config: write, schema: { ...schema({ type: 'boolean' }), querystring: object({ ...query, ...expected }) } },
    async r => ok(await (await service(r.query)).discard(r.query)),
  );
  app.post<Query & Path & { Body: Expected }>(
    path + '/versions/:version/restore',
    { config: release, schema: { ...schema(saved), params, body: object(expected) } },
    async r => ok(await (await service(r.query)).save(r.body, adminUserId(r), r.params.version)),
  );
  app.post<Query & { Body: Expected }>(
    path + '/validate',
    { config: read, schema: { ...schema(object({ errors: messages, warnings: messages, reviewToken: text })), body: object(expected) } },
    async r => ok(await (await service(r.query)).validate(r.body)),
  );
  const differences = { type: 'array', items: object({ kind: text, label: text, before: text, after: text }) };
  const materials = {
    type: 'array',
    items: object({
      key: text,
      item: bomRowSchema,
      current: { type: 'number' },
      draft: { type: 'number' },
      delta: { type: 'number' },
      sources: {
        type: 'array',
        items: object({ version: { type: 'string', enum: ['current', 'draft'] }, row: bomRowSchema }),
      },
    }),
  };
  app.post<Query & { Body: Simulation }>(
    path + '/simulate',
    {
      config: { permissions: ['design-bom-rules.simulate'] },
      schema: {
        ...schema(object({ current: settings, draft: settings, layout: settings, differences, materials })),
        body: object({
          ...expected,
          source: { type: 'string', enum: ['case', 'bom', 'design'] },
          id: { ...text, maxLength: 36, minLength: 1 },
        }),
      },
    },
    async request => {
      const { source } = request.body;
      if (source === 'design') requireAdminPermission(request, 'design-records.detail');
      if (source === 'bom') requireAdminPermission(request, 'design-bom.read');
      return ok(await (await service(request.query)).simulate(request.body));
    },
  );
  app.post<Query & { Body: Expected & { reviewToken: string } }>(
    path + '/publish',
    {
      config: release,
      schema: {
        ...schema(version),
        body: object({ ...expected, confirmed: { type: 'boolean', const: true }, reviewToken: { ...text, minLength: 1, maxLength: 64 } }),
      },
    },
    async r => ok(await (await service(r.query)).publish(r.body, adminUserId(r))),
  );
}
