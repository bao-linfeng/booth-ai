import type pg from 'pg';
import type { Config } from '../../config.js';
import { activeAiModels } from '../../infra/ai/config.js';
import type { createStorage } from '../../infra/storage.js';
import { deliverableAvailability } from '../assets/deliverables.js';
import { signImage } from '../media/links.js';
import { getActivePromptTemplate } from '../prompts/service.js';
import { PROMPT_DEFAULT_VERSION } from '../prompts/template.js';
import { ensureAttempt, recordParse, recordMatch } from './analytics/recording.js';
import type { MatchIdentity } from './analytics/types.js';
import { validateRequirement, type Requirement } from './domain.js';
import { parseWithModels } from './requirements/llm.js';
import { gapReasons, matchSchemes } from './records/match.js';
import { DEFAULT_MESSAGE_LOCALE, type MessageLocale } from './messages/index.js';
import { parseRequirement } from './requirements/parse.js';
import { buildSelectionMessages } from './requirements/prompt.js';
import { loadCandidatePool, loadCatalog, signImages, signMatchItems } from './records/repository.js';

export interface ParseRequirementInput {
  attemptId?: string;
  text: string;
  form: Requirement;
}

export interface MatchRequestInput {
  attemptId?: string;
  parseId?: string;
  mode: 'random' | 'filtered';
  inputContext: { textProvided: boolean; text?: string; degradedParse?: boolean };
  requirement: Requirement;
}

export async function matchDependency<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error && typeof error === 'object' && 'statusCode' in error) throw error;
    throw Object.assign(new Error('Selection dependency unavailable'), { statusCode: 503 });
  }
}

export function getMatchCatalog(pool: pg.Pool, locale = 'zh-CN') {
  return matchDependency(() => loadCatalog(pool, locale));
}

export async function parseMatchRequirement(
  pool: pg.Pool,
  config: Pick<Config, 'aiModelEncryptionKey'>,
  input: ParseRequirementInput,
  identity: MatchIdentity,
  locale: MessageLocale = DEFAULT_MESSAGE_LOCALE,
) {
  const startedAt = performance.now();
  const attemptId = await ensureAttempt(pool, input.attemptId, identity);
  const catalog = await getMatchCatalog(pool);
  const form = validateRequirement(input.form, catalog);
  const models = await matchDependency(() => activeAiModels(pool, 'match_parse', config.aiModelEncryptionKey));
  const template = models.length ? await matchDependency(() => getActivePromptTemplate(pool, 'match_parse')) : null;
  const promptSnapshot = models.length
    ? {
        source: template ? 'template' : 'default',
        templateId: template?.id ?? null,
        revision: template?.revision ?? null,
        defaultVersion: PROMPT_DEFAULT_VERSION,
        messages: buildSelectionMessages(input.text, catalog, template?.body),
      }
    : null;
  const { result: parsed, attempts } = models.length
    ? await parseWithModels(input.text, form, catalog, models, undefined, template?.body, locale)
    : { result: parseRequirement(input.text, form, catalog, [], locale), attempts: null };
  const data = { ...parsed, parser: parsed.parser as 'llm' | 'rules' | 'none', dictionaryVersion: catalog.dictionaryVersion };
  const parseId = await recordParse(pool, {
    attemptId,
    identity,
    inputText: input.text,
    formRequirement: form,
    result: data,
    promptSnapshot,
    llmAttempts: attempts,
    durationMs: performance.now() - startedAt,
  });
  return { ...data, attemptId, parseId, visitorId: identity.visitorId };
}

export async function createMatchRecord(
  pool: pg.Pool,
  storage: Pick<ReturnType<typeof createStorage>, 'signDownload'>,
  input: MatchRequestInput,
  identity: MatchIdentity,
  locale: MessageLocale = DEFAULT_MESSAGE_LOCALE,
) {
  const startedAt = performance.now();
  const attemptId = await ensureAttempt(pool, input.attemptId, identity);
  const catalog = await getMatchCatalog(pool);
  const requirement = validateRequirement(input.requirement, catalog);
  const { candidates, diagnostics, blocked, invalidTags, changedAssets } = await matchDependency(() => loadCandidatePool(pool, catalog));
  const result = matchSchemes(
    candidates,
    requirement,
    input.mode,
    input.inputContext.textProvided,
    diagnostics,
    catalog.boothSpaces,
    locale,
  );
  // Only the returned items (at most three) need presigned image URLs.
  const items = await matchDependency(() => signMatchItems(storage, result.items));
  const data = {
    ...result,
    items,
    status: result.status as 'matched' | 'no_match' | 'needs_clarification',
    dictionaryVersion: catalog.dictionaryVersion,
    attemptId,
    visitorId: identity.visitorId,
  };
  // 尝试被重建或 parseId 不属于该尝试时，recordMatch 不会关联该解析记录
  const matchId = await recordMatch(pool, {
    attemptId,
    parseId: input.parseId ?? null,
    identity,
    mode: input.mode,
    inputText: input.inputContext.text ?? '',
    catalog,
    result: {
      ...data,
      diagnostics: {
        ...data.diagnostics,
        invalidTags,
        changedAssets,
        gapReasons: data.status === 'no_match' ? gapReasons(blocked, requirement, catalog.boothSpaces) : [],
      },
    },
    degradedParse: input.inputContext.degradedParse ?? false,
    durationMs: performance.now() - startedAt,
  });
  return { ...data, matchId };
}

export async function getMatchScheme(pool: pg.Pool, storage: Pick<ReturnType<typeof createStorage>, 'signDownload'>, code: string) {
  const catalog = await getMatchCatalog(pool);
  const {
    candidates: [candidate],
  } = await matchDependency(() => loadCandidatePool(pool, catalog, code));
  if (!candidate) throw Object.assign(new Error('Scheme not visible'), { statusCode: 404 });
  const [images, availability] = await matchDependency(() =>
    Promise.all([signImages(storage, candidate.images), deliverableAvailability(pool, candidate.code)]),
  );
  return { candidate: { ...candidate, images }, availability };
}

/** 方案封面（第一张效果图预览图）的短时地址；可见性与方案详情一致，供客服卡片等长期展示的位置按需换签 */
export async function getSchemeCoverUrl(
  pool: pg.Pool,
  storage: Pick<ReturnType<typeof createStorage>, 'signDownload'>,
  code: string,
  expiresIn: number,
) {
  const catalog = await getMatchCatalog(pool);
  const {
    candidates: [candidate],
  } = await matchDependency(() => loadCandidatePool(pool, catalog, code));
  const cover = candidate?.images.toSorted((left, right) => left.order - right.order)[0];
  if (!cover) throw Object.assign(new Error('Scheme not visible'), { statusCode: 404 });
  return matchDependency(() => signImage(storage, cover, 'preview', expiresIn));
}
