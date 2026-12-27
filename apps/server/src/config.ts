import { withSmtpDefaults } from './infra/smtp-defaults.js';

export interface Config {
  designQuoteEnabled?: boolean;
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: string;
  databaseUrl: string;
  redisUrl: string;
  corsOrigins: string[];
  sessionSecret: string;
  aiModelEncryptionKey: string;
  sessionTtlSeconds: number;
  csVisitorCookieSecure: boolean;
  externalApiUrl: string;
  designRenderer: ReturnType<typeof rendererConfig>;
  s3: { endpoint: string; publicEndpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string };
  projectNotificationWebhook?: { url: string; secret: string };
  // 反向代理信任范围：false 时 request.ip 为直连地址；部署在代理后必须配置，否则按 IP 的限流会共用代理地址
  trustProxy: false | number | string[];
  receiptEmail?: { smtp: SmtpConfig; clientPublicUrl: string };
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
}

const proxyKeywords = ['loopback', 'linklocal', 'uniquelocal'];

function parseTrustProxy(value: string | undefined): Config['trustProxy'] {
  const raw = value?.trim();
  if (!raw) return false;
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    if (hops < 1 || hops > 10) throw new Error('Invalid TRUST_PROXY');
    return hops;
  }
  const entries = raw
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean);
  if (!entries.length || entries.some(entry => !proxyKeywords.includes(entry) && !/^[0-9a-fA-F:.]+(\/\d{1,3})?$/.test(entry)))
    throw new Error('Invalid TRUST_PROXY');
  return entries;
}

// Validate names, never include supplied values (which may contain credentials).
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  env = withSmtpDefaults(env);
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing environment variable: ${name}`);
    return value;
  };
  const url = (name: string, protocols: string[]): string => {
    const value = required(name);
    try {
      if (!protocols.includes(new URL(value).protocol)) throw new Error();
    } catch {
      throw new Error(`Invalid URL environment variable: ${name}`);
    }
    return value;
  };
  const nodeEnv = env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'production'].includes(nodeEnv)) throw new Error('Invalid NODE_ENV');
  const csVisitorCookieSecure = env.CS_VISITOR_COOKIE_SECURE?.trim();
  if (csVisitorCookieSecure && !['true', 'false'].includes(csVisitorCookieSecure)) throw new Error('Invalid CS_VISITOR_COOKIE_SECURE');
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const logLevel = env.LOG_LEVEL ?? 'info';
  if (!['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'].includes(logLevel)) throw new Error('Invalid LOG_LEVEL');
  const sessionSecret = required('SESSION_SECRET');
  if (Buffer.byteLength(sessionSecret, 'utf8') < 32) throw new Error('Invalid SESSION_SECRET');
  const sessionTtlSeconds = Number(env.SESSION_TTL_SECONDS ?? 86400);
  const aiModelEncryptionKey = required('AI_MODEL_ENCRYPTION_KEY');
  if (!/^[a-fA-F0-9]{64}$/.test(aiModelEncryptionKey)) throw new Error('Invalid AI_MODEL_ENCRYPTION_KEY');
  if (!Number.isInteger(sessionTtlSeconds) || sessionTtlSeconds < 1 || sessionTtlSeconds > 2592000)
    throw new Error('Invalid SESSION_TTL_SECONDS');
  const corsOrigins = (env.CORS_ORIGINS ?? '')
    .split(',')
    .map(v => v.trim())
    .filter(Boolean);
  for (const origin of corsOrigins) {
    try {
      const parsed = new URL(origin);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) throw new Error();
    } catch {
      throw new Error('Invalid CORS_ORIGINS: explicit origins required');
    }
  }
  // The notification channel is optional; without it project events stay pending in the outbox.
  let projectNotificationWebhook: Config['projectNotificationWebhook'];
  if (env.PROJECT_NOTIFICATION_WEBHOOK_URL?.trim()) {
    const secret = required('PROJECT_NOTIFICATION_WEBHOOK_SECRET');
    if (Buffer.byteLength(secret, 'utf8') < 32) throw new Error('Invalid PROJECT_NOTIFICATION_WEBHOOK_SECRET');
    projectNotificationWebhook = {
      url: url('PROJECT_NOTIFICATION_WEBHOOK_URL', nodeEnv === 'production' ? ['https:'] : ['http:', 'https:']),
      secret,
    };
  }
  // 回执邮件可选；未配置 SMTP 时邮件停留在 project_receipt_emails 待发送
  let receiptEmail: Config['receiptEmail'];
  if (env.SMTP_HOST?.trim()) {
    const portValue = env.SMTP_PORT?.trim();
    const secureValue = env.SMTP_SECURE?.trim();
    if (secureValue && !['true', 'false'].includes(secureValue)) throw new Error('Invalid SMTP_SECURE');
    const secure = secureValue ? secureValue === 'true' : (portValue ? Number(portValue) : 465) === 465;
    const smtpPort = portValue ? Number(portValue) : secure ? 465 : 587;
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) throw new Error('Invalid SMTP_PORT');
    const user = env.SMTP_USER?.trim();
    const from = required('SMTP_FROM');
    if (!/^(?:[^<>]*<)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(from)) throw new Error('Invalid SMTP_FROM');
    const allowHttp = env.ALLOW_HTTP_CLIENT_PUBLIC_URL?.trim();
    if (allowHttp && !['true', 'false'].includes(allowHttp)) throw new Error('Invalid ALLOW_HTTP_CLIENT_PUBLIC_URL');
    const clientPublicUrl = url(
      'CLIENT_PUBLIC_URL',
      nodeEnv === 'production' && allowHttp !== 'true' ? ['https:'] : ['http:', 'https:'],
    ).replace(/\/+$/, '');
    receiptEmail = {
      clientPublicUrl,
      smtp: { host: env.SMTP_HOST.trim(), port: smtpPort, secure, from, ...(user ? { user, password: required('SMTP_PASSWORD') } : {}) },
    };
  }
  return {
    designQuoteEnabled: (env.DESIGN_QUOTE_ENABLED ?? String(nodeEnv !== 'production')) === 'true',
    nodeEnv: nodeEnv as Config['nodeEnv'],
    host: env.HOST ?? '0.0.0.0',
    port,
    logLevel,
    databaseUrl: url('DATABASE_URL', ['postgres:', 'postgresql:']),
    redisUrl: url('REDIS_URL', ['redis:', 'rediss:']),
    corsOrigins,
    sessionSecret,
    aiModelEncryptionKey,
    sessionTtlSeconds,
    csVisitorCookieSecure: csVisitorCookieSecure ? csVisitorCookieSecure === 'true' : nodeEnv === 'production',
    externalApiUrl: url('EXTERNAL_API_URL', ['http:', 'https:']),
    designRenderer: rendererConfig(env),
    s3: {
      endpoint: url('S3_ENDPOINT', ['http:', 'https:']),
      publicEndpoint: url('S3_PUBLIC_ENDPOINT', ['http:', 'https:']),
      region: env.S3_REGION ?? 'us-east-1',
      bucket: required('S3_BUCKET'),
      accessKeyId: required('S3_ACCESS_KEY'),
      secretAccessKey: required('S3_SECRET_KEY'),
    },
    ...(projectNotificationWebhook ? { projectNotificationWebhook } : {}),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    ...(receiptEmail ? { receiptEmail } : {}),
  };
}

export function rendererConfig(env: NodeJS.ProcessEnv) {
  function int(key: string, fallback: number, limit = 86_400_000) {
    const value = Number(env[key]?.trim() || fallback);
    if (!Number.isSafeInteger(value) || value < 1 || value > limit) throw new Error('Invalid ' + key);
    return value;
  }
  const bridgeUrl = env.FS62_BRIDGE_URL?.trim() || '';
  const mode = env.DESIGN_RENDER_MODE?.trim() || (bridgeUrl ? 'bridge' : 'direct');
  if (!['bridge', 'direct'].includes(mode) || (mode === 'bridge' && !bridgeUrl))
    throw new Error('Invalid DESIGN_RENDER_MODE or FS62_BRIDGE_URL');
  const timeoutMs = int('DESIGN_RENDER_TIMEOUT_MS', 1_200_000);
  const processTimeoutMs = int('BLENDER_PROCESS_TIMEOUT_MS', 900_000);
  const heartbeatMs = int('DESIGN_RENDER_HEARTBEAT_MS', 15_000);
  const leaseMs = int('DESIGN_RENDER_LEASE_MS', 90_000);
  if (timeoutMs <= processTimeoutMs || leaseMs < 3 * heartbeatMs || leaseMs >= timeoutMs) throw new Error('Invalid design render timeouts');
  return {
    concurrency: int('DESIGN_RENDER_CONCURRENCY', 1, 32),
    maxAttempts: int('DESIGN_RENDER_MAX_ATTEMPTS', 3, 10),
    retryDelayMs: int('DESIGN_RENDER_RETRY_DELAY_MS', 10_000, 600_000),
    timeoutMs,
    processTimeoutMs,
    heartbeatMs,
    leaseMs,
    blenderExecutable: env.FS62_BLENDER_EXE?.trim() || 'blender',
    assetsDirectory: env.FS62_ASSETS_DIR?.trim() || '/app/fs62-renderer',
    bridgeUrl: mode === 'bridge' ? bridgeUrl : '',
    bridgeTokenFile: env.FS62_BRIDGE_TOKEN_FILE?.trim() || '/run/secrets/fs62_bridge_token',
    enabled: env.FS62_RENDER_ENABLED?.trim() === 'true',
  };
}
