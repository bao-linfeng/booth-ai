import type { FastifyRequest } from 'fastify';
import { optionalClientUserId } from '../../authentication.js';

function browserCookies(request: FastifyRequest) {
  return Object.fromEntries((request.headers.cookie ?? '').split(';').map(part => part.trim().split('=')));
}
export function designBrowser(request: FastifyRequest) {
  if (request.headers['x-design-browser'] === '1') return browserCookies(request).booth_design_browser;
}
export function designIdentity(request: FastifyRequest) {
  if (request.headers['x-design-browser'] !== '1')
    throw Object.assign(new Error('Browser header required'), { statusCode: 400, reason: 'DESIGN_BROWSER_REQUIRED' });
  const cookies = browserCookies(request);
  return { browser: cookies.booth_design_browser, guest: cookies.booth_design_guest, userId: optionalClientUserId(request) };
}

export function draftAccess(request: FastifyRequest, revision?: number) {
  if (revision === undefined) return;
  return { browser: designIdentity(request).browser, revision };
}
