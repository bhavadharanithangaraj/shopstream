import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { ConflictError, NotFoundError, requireAuth, signToken, UnauthorizedError, validate } from '@shopstream/common';
import { toPublicUser, User } from '../models/user';
import { loginSchema, signupSchema } from '../schemas';

export interface AuthConfig {
  jwtSecret: string;
  bcryptRounds: number;
}

export function authRoutes(config: AuthConfig) {
  const router = Router();
  // A real hash of a random string: comparing against it when the email is unknown makes
  // "unknown email" take as long as "wrong password", so timing doesn't reveal which emails exist.
  const dummyHash = bcrypt.hashSync('not-a-real-password', config.bcryptRounds);

  const issue = (user: Parameters<typeof toPublicUser>[0]) => {
    const pub = toPublicUser(user);
    return { token: signToken({ id: pub.id, email: pub.email, role: pub.role }, config.jwtSecret), user: pub };
  };

  // POST /api/auth/signup — every new account is a customer. Admins are created by the seed only.
  router.post('/auth/signup', validate({ body: signupSchema }), async (_req, res) => {
    const { name, email, password } = res.locals.body;
    if (await User.exists({ email })) throw new ConflictError('An account with this email already exists.');
    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    const user = await User.create({ name, email, passwordHash, role: 'customer' });
    res.status(201).json(issue(user));
  });

  // POST /api/auth/login — the same message for "no such email" and "wrong password".
  router.post('/auth/login', validate({ body: loginSchema }), async (_req, res) => {
    const { email, password } = res.locals.body;
    const user = await User.findOne({ email }).select('+passwordHash');
    const ok = await bcrypt.compare(password, user?.passwordHash ?? dummyHash);
    if (!user || !ok) throw new UnauthorizedError('Email or password is incorrect.');
    res.json(issue(user));
  });

  // GET /api/users/me — who am I? (the token says who; the DB gives the current name/role)
  router.get('/users/me', requireAuth(config.jwtSecret), async (req, res) => {
    const user = await User.findById(req.user!.id);
    if (!user) throw new NotFoundError('User not found.');
    res.json(toPublicUser(user));
  });

  return router;
}
