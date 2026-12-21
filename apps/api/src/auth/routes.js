import { Router } from 'express';
import {
  evalTokenSchema,
  loginSchema,
  signupSchema,
  updateProfileSchema,
  validateBody,
} from './validation.js';

export function createAuthRouter({ service, requireAuth }) {
  const router = Router();

  router.post('/api/auth/signup', async (req, res) => {
    const data = validateBody(signupSchema, req.body);
    const result = await service.signup(data);
    res.status(201).json(result);
  });

  router.post('/api/auth/login', async (req, res) => {
    const data = validateBody(loginSchema, req.body);
    const result = await service.login(data);
    res.status(200).json(result);
  });

  router.post('/api/auth/logout', requireAuth, async (req, res) => {
    await service.logout(req.auth.session.id);
    res.status(204).end();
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
