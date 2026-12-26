import type { Catalog, MatchDiagnostics, MatchItem, PublicImage, Requirement } from '../domain.js';
import type { ExtractionAttempt } from '../requirements/llm.js';

export type RecordedMatchItem = MatchItem<Pick<PublicImage, 'assetId' | 'order' | 'width' | 'height'>>;

export interface MatchIdentity {
  visitorId: string;
  userId: string | null;
}

export interface ParseRecordInput {
  attemptId: string;
  identity: MatchIdentity;
  inputText: string;
  formRequirement: Requirement;
  result: {
    requirement: Requirement;
    parser: 'llm' | 'rules' | 'none';
    degraded: boolean;
    fieldSources: unknown;
    overrides: unknown;
    clarifications: unknown;
    unhandledText: string[];
    warnings: unknown;
    rulesVersion: string;
    dictionaryVersion: string;
  };
  durationMs: number;
  /** 每次模型调用的结果；未配置模型时为 null */
  llmAttempts?: ExtractionAttempt[] | null;
  promptSnapshot?: {
    source: string;
    templateId: string | null;
    revision: number | null;
    defaultVersion: number;
    messages: { role: string; content: string }[];
  } | null;
}

export interface MatchRecordInput {
  attemptId: string;
  parseId: string | null;
  identity: MatchIdentity;
  mode: 'random' | 'filtered';
  inputText: string;
  catalog: Catalog;
  result: {
    status: 'matched' | 'no_match' | 'needs_clarification';
    requirement: Requirement;
    counts: { direct: number; reference: number; random: number; total: number };
    reasons: string[];
    diagnostics: MatchDiagnostics & { invalidTags?: number; changedAssets?: number; gapReasons?: string[] };
    items: RecordedMatchItem[];
    rulesVersion: string;
    dictionaryVersion: string;
  };
  degradedParse: boolean;
  durationMs: number;
}

export interface MatchQuery {
  page: number;
  pageSize: number;
  from?: string;
  to?: string;
  granularity?: 'date' | 'hour';
  status?: string;
  mode?: string;
  visitorId?: string;
  userId?: string;
  schemeCode?: string;
  gapDimension?: string;
  gapValue?: string;
}
