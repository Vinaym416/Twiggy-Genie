import { Router } from 'express';
import { HttpError } from '../auth/errors.js';
import { validateMenuQuery, validateSearchBody } from './validation.js';

function profileFromRequest(req) {
  const profile = req.auth?.user?.profile;
  if (!profile) {
    throw new HttpError(404, 'NOT_FOUND', 'Profile not found');
  }
  return profile;
}

export function createCommerceRouter({ service, requireAuth }) {
  const router = Router();

  router.post('/api/commerce/search', requireAuth, async (req, res) => {
    const filters = validateSearchBody(req.body);
    const result = await service.search(profileFromRequest(req), filters);
    res.status(200).json(result);
  });

  router.get('/api/commerce/restaurants/:id/menu', requireAuth, async (req, res) => {
    const filters = validateMenuQuery({ ...req.query });
    const result = await service.getMenu(
      profileFromRequest(req),
      req.params.id,
      filters
    );
    res.status(200).json(result);
  });

  return router;
}
