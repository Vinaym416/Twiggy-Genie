import { createServerFn } from '@tanstack/react-start';
import { recommendationRequestSchema } from './recommendation-policy';
import { recommendFood } from './recommendations.server';
// Public app feature: only caller-supplied preferences, never account/private data.
export const getFoodRecommendation = createServerFn({ method: 'POST' })
  .inputValidator(recommendationRequestSchema)
  .handler(async ({ data }) => recommendFood(data));