import { Router } from 'express';
import { HttpError } from './errors.js';
import { browserToken, SESSION_COOKIE } from './middleware.js';
import {
  evalTokenSchema,
  loginSchema,
  signupSchema,
  updateProfileSchema,
  validateBody,
} from './validation.js';

export function createAuthRouter({ service, requireAuth, config }) {
  const router = Router();
  const cookieOptions = { httpOnly: true, secure: config.NODE_ENV === 'production', sameSite: 'lax', path: '/api' };

  async function sendLogin(req, res, result, status) {
    if (req.get('X-Twiggy-Web') !== '1') return res.status(status).json(result);
    const session = await service.getBrowserSession(result.token);
    await service.revokeBrowserToken(browserToken(req));
    res.cookie(SESSION_COOKIE, result.token, { ...cookieOptions, expires: new Date(session.expiresAt) });
    res.status(status).json(session);
  }

  router.post('/api/auth/signup', async (req, res) => {
    const data = validateBody(signupSchema, req.body);
    const result = await service.signup(data, req.get('X-Twiggy-Web') === '1');
    await sendLogin(req, res, result, 201);
  });

  router.post('/api/auth/login', async (req, res) => {
    const data = validateBody(loginSchema, req.body);
    const result = await service.login(data, req.get('X-Twiggy-Web') === '1');
    await sendLogin(req, res, result, 200);
  });

  router.post('/api/auth/logout', requireAuth, async (req, res) => {
    await service.logout(req.auth.session.id);
    if (req.auth.cookieAuth) res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.status(204).end();
  });

  router.get('/api/auth/session', requireAuth, (req, res) => {
    if (!req.auth.cookieAuth) throw new HttpError(401, 'UNAUTHENTICATED', 'Browser session required');
    res.json(service.browserSession(req.auth.session));
  });

  router.post('/api/auth/mcp-token', requireAuth, async (req, res) => {
    if (!req.auth.cookieAuth) throw new HttpError(401, 'UNAUTHENTICATED', 'Browser session required');
    const { token, expiresAt } = await service.createMcpToken(req.auth.session);
    res.status(201).json({ token, expiresAt });
  });

  router.post('/api/eval/token', async (req, res) => {
    const data = validateBody(evalTokenSchema, req.body);
    const result = await service.createEvalToken(data);
    res.status(200).json(result);
  });

  router.get('/api/profile', requireAuth, async (req, res) => {
    const result = await service.getProfile(req.auth.user.id);
    res.status(200).json(result);
  });

  router.patch('/api/profile', requireAuth, async (req, res) => {
    const data = validateBody(updateProfileSchema, req.body);
    const result = await service.updateProfile(req.auth.user.id, data);
    res.status(200).json(result);
  });

  return router;
}
