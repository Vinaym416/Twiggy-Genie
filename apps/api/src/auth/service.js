import { HttpError } from './errors.js';
import { hashPassword, verifyPassword } from './password.js';
import { generateToken, hashToken } from './tokens.js';
import { CITY_CENTERS } from './validation.js';

export function toSafeProfile(profile) {
  return {
    diet: profile.diet,
    allergens: profile.allergens,
    city: profile.city,
    budget: profile.defaultBudget,
    address: profile.address,
    lat: profile.lat,
    lng: profile.lng,
  };
}

export function createAuthService({ db, config, now = () => new Date() }) {
  const sessionTtlMs = config.TOKEN_TTL_HOURS * 60 * 60 * 1000;

  function buildTokenRecord() {
    const token = generateToken();
    const tokenHash = hashToken(token);
    const expiresAt = new Date(now().getTime() + sessionTtlMs);
    return { token, tokenHash, expiresAt };
  }

  async function signup({ email, password, profile }) {
    const passwordHash = await hashPassword(password);
    const { token, tokenHash, expiresAt } = buildTokenRecord();

    try {
      const user = await db.user.create({
        data: {
          email,
          passwordHash,
          isEval: false,
          profile: {
            create: {
              diet: profile.diet,
              allergens: profile.allergens,
              defaultBudget: profile.budget,
              city: profile.city,
              address: profile.address,
              lat: profile.lat,
              lng: profile.lng,
            },
          },
          cart: {
            create: { version: 0 },
          },
          sessions: {
            create: {
              tokenHash,
              expiresAt,
            },
          },
        },
        include: { profile: true },
      });

      return {
        token,
        profile: toSafeProfile(user.profile),
      };
    } catch (err) {
      if (err?.code === 'P2002') {
        throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
      }
      throw err;
    }
  }

  async function login({ email, password }) {
    const user = await db.user.findUnique({
      where: { email },
      include: { profile: true },
    });

    if (!user || !user.passwordHash) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const passwordValid = await verifyPassword(password, user.passwordHash);
    if (!passwordValid) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    if (!user.profile) {
      throw new HttpError(404, 'NOT_FOUND', 'Profile not found');
    }

    const { token, tokenHash, expiresAt } = buildTokenRecord();
    await db.session.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    return {
      token,
      profile: toSafeProfile(user.profile),
    };
  }

  async function logout(sessionId) {
    await db.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: now() },
    });
  }

  async function createEvalToken({ diet, allergens, city, budget }) {
    const { token, tokenHash, expiresAt } = buildTokenRecord();
    const center = CITY_CENTERS[city];

    await db.user.create({
      data: {
        email: null,
        passwordHash: null,
        isEval: true,
        profile: {
          create: {
            diet,
            allergens,
            defaultBudget: budget,
            city,
            address: `Simulated eval address - ${city} city centre (approximate)`,
            lat: center.lat,
            lng: center.lng,
          },
        },
        cart: {
          create: { version: 0 },
        },
        sessions: {
          create: {
            tokenHash,
            expiresAt,
          },
        },
      },
    });

    return { token };
  }

  async function getProfile(userId) {
    const profile = await db.profile.findUnique({ where: { userId } });
    if (!profile) {
      throw new HttpError(404, 'NOT_FOUND', 'Profile not found');
    }
    return { profile: toSafeProfile(profile) };
  }

  async function updateProfile(userId, patch) {
    const updateData = {};
    if (patch.diet !== undefined) updateData.diet = patch.diet;
    if (patch.allergens !== undefined) updateData.allergens = patch.allergens;
    if (patch.city !== undefined) updateData.city = patch.city;
    if (patch.budget !== undefined) updateData.defaultBudget = patch.budget;
    if (patch.address !== undefined) updateData.address = patch.address;
    if (patch.lat !== undefined) updateData.lat = patch.lat;
    if (patch.lng !== undefined) updateData.lng = patch.lng;

    const changedAt = now();

    const result = await db.$transaction(async (tx) => {
      const profile = await tx.profile.update({
        where: { userId },
        data: updateData,
      });

      const existingCart = await tx.cart.findUnique({ where: { userId } });
      let cartVersion;
      if (existingCart) {
        const cart = await tx.cart.update({
          where: { userId },
          data: { version: { increment: 1 } },
        });
        cartVersion = cart.version;
      } else {
        const cart = await tx.cart.create({
          data: { userId, version: 1 },
        });
        cartVersion = cart.version;
      }

      await tx.confirmation.updateMany({
        where: {
          userId,
          consumedAt: null,
          supersededAt: null,
        },
        data: { supersededAt: changedAt },
      });

      return { profile, cartVersion };
    });

    return {
      profile: toSafeProfile(result.profile),
      cartInvalidated: true,
      cartVersion: result.cartVersion,
    };
  }

  return {
    signup,
    login,
    logout,
    createEvalToken,
    getProfile,
    updateProfile,
  };
}
