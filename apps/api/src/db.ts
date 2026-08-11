import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.ts';
import { env } from './env.ts';

/**
 * Prisma 7 talks to Postgres through a driver adapter rather than its own
 * bundled engine, so the connection string is supplied here instead of in
 * schema.prisma.
 */
const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

export const prisma = new PrismaClient({
  adapter,
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

export type Db = typeof prisma;

export async function disconnectDb(): Promise<void> {
  await prisma.$disconnect();
}
