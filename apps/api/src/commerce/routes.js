import { Router } from 'express';
import { HttpError } from '../auth/errors.js';
import { validateMenuQuery, validateSearchBody } from './validation.js';
import { validateCartMutation } from './cart-validation.js';
import {
  validatePlaceOrder,
  validatePreviewOrder,
} from './checkout-validation.js';
import { validateCancelOrderBody } from './order-validation.js';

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

  router.get('/api/commerce/suggestions', requireAuth, async (req,res) => {
    res.json(await service.suggestMeals(profileFromRequest(req)));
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

  router.get('/api/commerce/cart', requireAuth, async (req, res) => {
    const result = await service.getCart(req.auth.user.id);
    res.status(200).json(result);
  });

  router.post('/api/commerce/cart/items', requireAuth, async (req, res) => {
    const data = validateCartMutation(req.body);
    const result = await service.mutateCart(req.auth.user.id, data);
    res.status(200).json(result);
  });

  router.post('/api/commerce/orders/preview', requireAuth, async (req, res) => {
    validatePreviewOrder(req.body);
    const result = await service.previewOrder(req.auth.user.id);
    res.status(200).json(result);
  });

  router.post('/api/commerce/orders/place', requireAuth, async (req, res) => {
    const data = validatePlaceOrder(req.body);
    const result = await service.placeOrder(req.auth.user.id, data);
    res.status(200).json(result);
  });

  router.get('/api/commerce/orders', requireAuth, async (req, res) => {
    const result = await service.listOrders(req.auth.user.id);
    res.status(200).json(result);
  });

  router.get('/api/commerce/orders/:id', requireAuth, async (req, res) => {
    const result = await service.getOrder(req.auth.user.id, req.params.id);
    res.status(200).json(result);
  });

  router.post('/api/commerce/orders/:id/cancel', requireAuth, async (req, res) => {
    validateCancelOrderBody(req.body);
    const result = await service.cancelOrder(req.auth.user.id, req.params.id);
    res.status(200).json(result);
  });

  return router;
}
