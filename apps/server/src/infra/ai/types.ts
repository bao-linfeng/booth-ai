export type AiPurpose =
  | 'match_parse'
  | 'scheme_theme'
  | 'scheme_artwork'
  | 'design_concept'
  | 'design_layout'
  | 'cs_translation'
  | 'design_background';
/** Text purposes call text models and never charge credits (`unitCredits` is null). */
export const TEXT_PURPOSES = ['match_parse', 'design_layout', 'cs_translation'] as const;
export type TextPurpose = (typeof TEXT_PURPOSES)[number];
export type ImagePurpose = Exclude<AiPurpose, TextPurpose>;
export function isTextPurpose(purpose: AiPurpose): purpose is TextPurpose {
  return (TEXT_PURPOSES as readonly AiPurpose[]).includes(purpose);
}
export type ModelKind = 'text' | 'image';
export type ProviderProtocol = 'openai' | 'gemini' | 'qwen-image' | 'ark';
export type ModelParams = Record<string, string | number>;

/** A model assigned to a purpose, without secrets; safe for snapshots, offers and listings. */
export interface AssignedAiModel {
  id: string;
  kind: ModelKind;
  /** Model id sent to the provider. */
  model: string;
  params: ModelParams;
  /** Bumped on every model edit; snapshots pin it so edits invalidate offers and in-flight jobs. */
  revision: number;
  purpose: AiPurpose;
  /** 1-based order inside the purpose: primary first, then fallbacks. */
  position: number;
  /** Credits per image (theme) or per direction (artwork); null for text purposes. */
  unitCredits: number | null;
  protocol: ProviderProtocol;
  providerName: string;
}

export interface ActiveAiModel extends AssignedAiModel {
  baseUrl: string;
  apiKey: string;
}

export type ProviderRequestObserver = (requestId: string) => Promise<void> | void;

export interface ImageEditRequest {
  /** Validated PNG/JPEG/WebP bytes of the image to edit; omitted for text-to-image generation. */
  reference?: Buffer;
  /** Supplementary images sent after `reference` in order (e.g. structural drawings); at most `maxReferenceImages - 1`. */
  references?: Buffer[];
  prompt: string;
  /** Images wanted from this single call; never above the adapter's `maxImagesPerRequest`. */
  count: number;
  deadline: Date;
  /** Transparent pixels mark the editable region; adapters without mask support ignore it. */
  mask?: Buffer;
  onProviderRequest?: ProviderRequestObserver;
}

/**
 * Image adapters return generated images as `data:` URLs or trusted HTTPS URLs and must throw
 * `ImageGenerationError` with retryable/outcomeUnknown set so callers can decide on retries and billing.
 */
export interface ImageModelAdapter {
  maxImagesPerRequest: number;
  /** Input images one call accepts, counting `reference` and `references`. */
  maxReferenceImages: number;
  /** HTTPS host suffixes this provider may return result URLs on; `data:` URLs need none. */
  downloadHosts: readonly string[];
  edit(model: ActiveAiModel, request: ImageEditRequest): Promise<string[]>;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[];
}

export interface TextCompletionRequest {
  messages: ChatMessage[];
  maxTokens: number;
  /** The caller needs a single JSON object; adapters request JSON mode when the model params allow it. */
  json?: boolean;
  signal: AbortSignal;
}

export interface TextModelAdapter {
  /** Returns the raw assistant text; callers own parsing and validation. */
  complete(model: ActiveAiModel, request: TextCompletionRequest): Promise<string>;
}

export interface DiscoveredModel {
  id: string;
  name?: string;
  /** Best-effort guess from the provider listing; admins can still pick another kind. */
  kind?: ModelKind;
}

export type ParamField =
  | { key: string; label: string; description?: string; type: 'number'; default: number; min: number; max: number; step?: number }
  | { key: string; label: string; description?: string; type: 'select'; default: string; options: { label: string; value: string }[] };
