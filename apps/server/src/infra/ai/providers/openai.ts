import { assertPublicEndpoint } from '../endpoint.js';
import { fetchModelListing, ModelDiscoveryError } from '../discovery.js';
import { ImageGenerationError, imageMimeType, providerEndpoint, providerJson } from '../image.js';
import type { DiscoveredModel, ImageModelAdapter, ParamField, TextModelAdapter } from '../types.js';

// OpenAI and every service exposing the same REST surface (DeepSeek, DashScope compatible mode, relays).

export const openAiChatParams: ParamField[] = [
  {
    key: 'temperature',
    label: '温度',
    description: '0 表示输出最稳定；GPT-5 及以上的推理模型只接受 1',
    type: 'number',
    default: 0,
    min: 0,
    max: 2,
    step: 0.1,
  },
  {
    key: 'jsonMode',
    label: 'JSON 模式',
    description: '供应商不支持 response_format 时关闭，仍会在提示词中要求 JSON',
    type: 'select',
    default: 'on',
    options: [
      { label: '开启', value: 'on' },
      { label: '关闭', value: 'off' },
    ],
  },
];

export const openAiChat: TextModelAdapter = {
  async complete(model, { messages, maxTokens, json, signal }) {
    await assertPublicEndpoint(model.baseUrl);
    const response = await fetch(`${model.baseUrl}/chat/completions`, {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: { Authorization: `Bearer ${model.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model.model,
        temperature: Number(model.params.temperature ?? 0),
        max_completion_tokens: maxTokens,
        ...(json && model.params.jsonMode !== 'off' ? { response_format: { type: 'json_object' } } : {}),
        messages: messages.map(message => ({
          ...message,
          content: Array.isArray(message.content)
            ? message.content.map(part =>
                part.type === 'image_url' ? { type: 'image_url', image_url: part.image_url } : { type: 'text', text: part.text },
              )
            : message.content,
        })),
      }),
    });
    // 状态码供调用方区分鉴权、限流与供应商故障，不含响应正文
    if (!response.ok) throw Object.assign(new Error('Model unavailable'), { status: response.status });
    const payload: unknown = await response.json();
    const content = (payload as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('Invalid model response');
    return content;
  },
};

export const openAiImageParams: ParamField[] = [
  {
    key: 'quality',
    label: '换主题画质',
    description: '四面素材固定使用 high 以满足 16:9 高清交付标准',
    type: 'select',
    default: 'auto',
    options: ['auto', 'low', 'medium', 'high'].map(value => ({ label: value, value })),
  },
];

// 两条边均为 16 的倍数且严格 16:9；需模型支持自定义尺寸（如 gpt-image-2），仅支持固定尺寸的旧模型无法满足 16:9。
const IMAGE_SIZE = { scheme_theme: '1792x1008', scheme_artwork: '2048x1152', design_concept: '1792x1008' } as const;
// 四面素材以 JPEG 95 返回：同尺寸 PNG 的 base64 约 4 MB，服务器经跨境链路下载很慢；入库时统一转为 PNG。
const ARTWORK_OUTPUT = { format: 'jpeg', compression: '95' } as const;

// https://platform.openai.com/docs/api-reference/images/createEdit — gpt-image takes up to 16 input images as `image[]`;
// a single image keeps the plain `image` field that every relay accepts. The mask applies to the first image.
export const openAiImage: ImageModelAdapter = {
  maxImagesPerRequest: 10,
  maxReferenceImages: 16,
  downloadHosts: ['openai.com', 'blob.core.windows.net'],
  async edit(model, { reference, references = [], prompt, count, deadline, mask, onProviderRequest }) {
    const url = await providerEndpoint(model.baseUrl, reference ? '/images/edits' : '/images/generations');
    const artwork = model.purpose === 'scheme_artwork';
    const quality = artwork ? 'high' : String(model.params.quality ?? 'auto');
    const form = new FormData();
    form.set('model', model.model);
    const images = reference ? [reference, ...references] : [];
    const headers: Record<string, string> = { Authorization: `Bearer ${model.apiKey}` };
    let requestBody: BodyInit;
    for (const [index, image] of images.entries()) {
      const type = await imageMimeType(image);
      // 部分中转按文件扩展名判断格式，扩展名须与实际编码一致
      const extension = type === 'image/jpeg' ? 'jpg' : type.slice('image/'.length);
      form.append(
        images.length > 1 ? 'image[]' : 'image',
        new Blob([new Uint8Array(image)], { type }),
        `${index ? `reference-${index}` : 'source'}.${extension}`,
      );
    }
    form.set('prompt', prompt);
    form.set('n', String(count));
    form.set(
      'size',
      IMAGE_SIZE[
        model.purpose === 'scheme_artwork' ? 'scheme_artwork' : model.purpose === 'design_concept' ? 'design_concept' : 'scheme_theme'
      ],
    );
    if (quality !== 'auto') form.set('quality', quality);
    if (artwork) {
      form.set('output_format', ARTWORK_OUTPUT.format);
      form.set('output_compression', ARTWORK_OUTPUT.compression);
    }
    if (mask && reference) form.set('mask', new Blob([new Uint8Array(mask)], { type: 'image/png' }), 'mask.png');
    if (reference) {
      requestBody = form;
    } else {
      headers['Content-Type'] = 'application/json';
      requestBody = JSON.stringify({
        model: model.model,
        prompt,
        n: count,
        size: IMAGE_SIZE[
          model.purpose === 'scheme_artwork' ? 'scheme_artwork' : model.purpose === 'design_concept' ? 'design_concept' : 'scheme_theme'
        ],
        ...(quality !== 'auto' ? { quality } : {}),
        ...(artwork ? { output_format: ARTWORK_OUTPUT.format, output_compression: Number(ARTWORK_OUTPUT.compression) } : {}),
      });
    }
    const body = (await providerJson(
      url,
      {
        method: 'POST',
        headers,
        body: requestBody,
      },
      deadline,
      true,
      onProviderRequest,
    )) as { data?: { b64_json?: string; url?: string }[] };
    if (!Array.isArray(body?.data)) throw new ImageGenerationError('PROVIDER_OUTCOME_UNKNOWN', false, true);
    return body.data.flatMap(item =>
      typeof item?.b64_json === 'string' && item.b64_json
        ? [`data:image/${artwork ? ARTWORK_OUTPUT.format : 'png'};base64,${item.b64_json}`]
        : typeof item?.url === 'string' && item.url
          ? [item.url]
          : [],
    );
  },
};

const NON_GENERATIVE = /(embed|tts|whisper|moderation|transcribe|audio|realtime|search|rerank)/i;

export async function listOpenAiModels(baseUrl: string, apiKey: string): Promise<DiscoveredModel[]> {
  const body = (await fetchModelListing(baseUrl, '/models', { Authorization: `Bearer ${apiKey}` })) as { data?: { id?: unknown }[] };
  if (!Array.isArray(body?.data)) throw new ModelDiscoveryError('BAD_RESPONSE');
  return body.data.flatMap(item =>
    typeof item?.id === 'string' && item.id
      ? [
          {
            id: item.id,
            ...(/(image|dall-e)/i.test(item.id)
              ? { kind: 'image' as const }
              : NON_GENERATIVE.test(item.id)
                ? {}
                : { kind: 'text' as const }),
          },
        ]
      : [],
  );
}
