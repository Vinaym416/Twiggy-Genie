import { describe, it, expect } from 'vitest';
import { recommendationInstructions, recommendationRequestSchema } from '../lib/recommendation-policy';

const profile = { city: 'Mumbai', diet: 'jain', allergens: ['dairy', 'peanut'], budget: 700 };

describe('AI recommendation constraints', () => {
  it('passes city, budget and dietary restrictions explicitly', () => {
    const instructions = recommendationInstructions(profile);
    expect(instructions).toContain(JSON.stringify(profile));
    expect(instructions).toContain('root vegetables');
    expect(instructions).toContain('Never relax');
  });

  it('does not claim allergy or commerce authority', () => {
    const instructions = recommendationInstructions(profile);
    expect(instructions).toContain('Never assert allergen safety');
    expect(instructions).toContain('Never invent restaurants, prices');
  });

  it('rejects unsupported city and diet', () => {
    expect(recommendationRequestSchema.safeParse({ message: 'Lunch', profile: { ...profile, city: 'London' } }).success).toBe(false);
    expect(recommendationRequestSchema.safeParse({ message: 'Lunch', profile: { ...profile, diet: 'anything' } }).success).toBe(false);
  });

  it('strips identifying profile fields', () => {
    const data = recommendationRequestSchema.parse({
      message: 'Lunch',
      profile: { ...profile, email: 'private@example.com', address: 'Private address' },
    });
    expect(data.profile).not.toHaveProperty('email');
    expect(data.profile).not.toHaveProperty('address');
  });

  it('rejects blank requests and unbounded history', () => {
    expect(recommendationRequestSchema.safeParse({ message: ' ', profile }).success).toBe(false);
    expect(
      recommendationRequestSchema.safeParse({
        message: 'Lunch',
        profile,
        history: Array(9).fill({ role: 'user', text: 'Lunch' }),
      }).success,
    ).toBe(false);
  });
});