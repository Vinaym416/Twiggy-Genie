import { HttpError } from './errors.js';
import { hashToken } from './tokens.js';

export const SESSION_COOKIE = 'twiggy_session';

export function browserToken(req) {
  const cookies = (req.get('Cookie') || '').split(';').map(value => value.trim());
  const match = cookies.find(value => value.startsWith(SESSION_COOKIE + '='));
  const token = match?.slice(SESSION_COOKIE.length + 1);
  return /^web_[A-Za-z0-9_-]{43}$/.test(token || '') ? token : null;
}

export function createRequireAuth({ db, now = () => new Date() }) {
  return async function requireAuth(req, res, next) {
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? header.match(/^Bearer\s+(.+)$/i) : null;
    const bearer = match?.[1]?.trim();
    const token = bearer || (!header && req.path !== '/mcp' ? browserToken(req) : null);
    const cookieAuth = Boolean(token && !bearer);
    const invalid = () => new HttpError(401, 'UNAUTHENTICATED', 'Invalid or expired session');
    if (!token || (bearer && token.startsWith('web_')) ||
        (token.startsWith('mcp_') && req.path !== '/mcp')) throw invalid();

    const session = await db.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { include: { profile: true } } },
    });
    const currentTime = now();
    if (!session || session.revokedAt || session.expiresAt <= currentTime) throw invalid();

    if (token.startsWith('mcp_')) {
      const parentId = token.split('_')[1];
      const parent = await db.session.findUnique({ where: { id: parentId } });
      if (!parent || parent.userId !== session.userId || parent.revokedAt || parent.expiresAt <= currentTime) throw invalid();
    }

    // A tab that still displays another account must not mutate the current
    // cookie's account after an account switch in a different tab.
    if (cookieAuth && req.path !== '/api/auth/session' &&
        req.get('X-Twiggy-Session') !== session.id) throw invalid();

    req.auth = { session, user: session.user, cookieAuth };
    next();
  };
}
