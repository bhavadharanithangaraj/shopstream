import bcrypt from 'bcryptjs';
import type { Logger } from '@shopstream/common';
import { User } from './models/user';

/** Creates the demo accounts if they don't exist yet. Passwords come from .env, never from code. */
export async function seedUsers(adminPassword: string | undefined, customerPassword: string | undefined, rounds: number, logger: Logger) {
  const accounts = [
    { email: 'admin@shopstream.test', name: 'Ada Admin', role: 'admin' as const, password: adminPassword },
    { email: 'alice@example.com', name: 'Alice Shopper', role: 'customer' as const, password: customerPassword },
    { email: 'bob@example.com', name: 'Bob Buyer', role: 'customer' as const, password: customerPassword },
    { email: 'carol@example.com', name: 'Carol Customer', role: 'customer' as const, password: customerPassword },
  ];
  for (const a of accounts) {
    if (!a.password || (await User.exists({ email: a.email }))) continue;
    await User.create({ email: a.email, name: a.name, role: a.role, passwordHash: await bcrypt.hash(a.password, rounds) });
    logger.info({ email: a.email }, 'Seeded demo user');
  }
}
