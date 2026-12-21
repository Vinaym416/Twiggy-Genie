import { HttpError } from './errors.js';
import { hashToken } from './tokens.js';

export function createRequireAuth({ db, now = () => new Date() }) {
  return async function requireAuth(req, res, next) {
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? header.match(/^Bearer\s+(.+)$/i) : null;
    const token = match?.[1]?.trim();

    if (!token) {
      throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication required');
    }

    const session = await db.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { include: { profile: true } } },
    });

    const currentTime = now();
    if (!session || session.revokedAt || session.expiresAt <= currentTime) {
      throw new HttpError(401, 'UNAUTHENTICATED', 'Invalid or expired token');
    }

    req.auth = {
      session,
      user: session.user,
    };
    next();
  };
}
