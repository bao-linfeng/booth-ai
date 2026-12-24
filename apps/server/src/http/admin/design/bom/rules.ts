import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import {
  currentRules,
  draft,
  saveDraft,
  versions,
  withRules,
  discard,
  publish,
  missing,
  type Expected,
} from '../../../../modules/design/bom-rules/repository.js';
import { simulate, simulationLayout, validate } from '../../../../modules/design/bom-rules/simulation.js';
import { fs62SettingsSchema as settings, type Fs62BomRuleSettings } from '../../../../modules/design/product-systems/fs62/bom-rules.js';
import { adminUserId } from '../../../authentication.js';
import { designBomSchema, layout } from '../../../design/bom-schema.js';
import { successResponse } from '../../../schemas.js';
import { requireAdminPermission } from '../../authorization.js';

function object(properties: Record<string, unknown>) {
  return { type: 'object', properties, additionalProperties: false, required: Object.keys(properties) };
}
const text = { type: 'string' };
const integer = { type: 'integer', minimum: 1, maximum: 2147483647 };
const query = { productSystem: { type: 'string', enum: ['fs62_fabric'] } };
const expected = { expectedVersion: integer, expectedRevision: { ...integer, minimum: 0 } };
const description = { ...text, maxLength: 500 };
const version = object({
  version: integer,
  settings,
  description,
  createdBy: { type: ['string', 'null'] },
  createdAt: { type: 'string', format: 'date-time' },
});
const saved = object({ baseVersion: integer, revision: integer, settings, description });
const params = object({ version: integer });
const messages = { type: 'array', items: text };
const schema = (data: object) => ({ tags: ['admin-design'], querystring: object(query), response: { 200: successResponse(data) } });
const read = { permissions: ['design-bom-rules.read'] } as const;
const write = { permissions: ['design-bom-rules.write'] } as const;
const release = { permissions: ['design-bom-rules.publish'] } as const;
const ok = <T>(data: T) => ({ code: 0, data });
type Path = { Params: { version: number } };
type Simulation = Expected & { source: 'case' | 'bom' | 'design'; id: string };

export function registerRuleRoutes(app: FastifyInstance, pool: pg.Pool) {
  const path = '/design/bom/rules';
  app.get(path, { config: read, schema: schema(version) }, async () => ok(await currentRules(pool)));
  app.get(path + '/versions', { config: read, schema: schema({ type: 'array', items: version }) }, async () => ok(await versions(pool)));
  app.get<Path>(path + '/versions/:version', { config: read, schema: { ...schema(version), params } }, async request =>
    ok(await currentRules(pool, request.params.version)),
  );
  app.get(path + '/draft', { config: read, schema: schema({ anyOf: [saved, { type: 'null' }] }) }, async () => ok(await draft(pool)));
  app.put<{ Body: Expected & { settings: Fs62BomRuleSettings; description: string } }>(
    path + '/draft',
    { config: write, schema: { ...schema(saved), body: object({ ...expected, settings, description }) } },
    async request => ok(await saveDraft(pool, request.body, adminUserId(request), request.body)),
  );
  app.delete<{ Querystring: Expected }>(
    path + '/draft',
    { config: write, schema: { ...schema({ type: 'boolean' }), querystring: object({ ...query, ...expected }) } },
    async request => ok(await withRules(pool, request.query, discard)),
  );
  app.post<Path & { Body: Expected }>(
    path + '/versions/:version/restore',
    { config: release, schema: { ...schema(saved), params, body: object(expected) } },
    async request => ok(await saveDraft(pool, request.body, adminUserId(request), request.params.version)),
  );
  app.post<{ Body: Expected }>(
    path + '/validate',
    { config: read, schema: { ...schema(object({ errors: messages, warnings: messages })), body: object(expected) } },
    async request =>
      ok(
        await withRules(pool, request.body, async (_client, _id, current, snapshot) => validate(current, (snapshot ?? missing()).settings)),
      ),
  );
  app.post<{ Body: Simulation }>(
    path + '/simulate',
    {
      config: { permissions: ['design-bom-rules.simulate'] },
      schema: {
        ...schema(object({ current: designBomSchema, draft: designBomSchema, layout })),
        body: object({
          ...expected,
          source: { type: 'string', enum: ['case', 'bom', 'design'] },
          id: { ...text, maxLength: 36, minLength: 1 },
        }),
      },
    },
    async request => {
      const { source, id } = request.body;
      if (source === 'design') requireAdminPermission(request, 'design-records.detail');
      if (source === 'bom') requireAdminPermission(request, 'design-bom.read');
      return ok(
        await withRules(pool, request.body, async (client, systemId, current, snapshot) => {
          const config = (snapshot ?? missing()).settings;
          ensureValid(validate(current, config).errors);
          return simulate(await simulationLayout(client, systemId, source, id), current, config);
        }),
      );
    },
  );
  app.post<{ Body: Expected }>(
    path + '/publish',
    { config: release, schema: { ...schema(version), body: object({ ...expected, confirmed: { type: 'boolean', const: true } }) } },
    async request =>
      ok(
        await withRules(pool, request.body, async (client, id, current, snapshot) => {
          if (!snapshot) return missing();
          ensureValid(validate(current, snapshot.settings).errors);
          return publish(client, id, snapshot, adminUserId(request));
        }),
      ),
  );
}
function ensureValid(errors: string[]) {
  if (errors.length)
    throw Object.assign(new Error('Invalid BOM rules'), { statusCode: 400, reason: 'FS62_BOM_RULES_INVALID', details: { errors } });
}
