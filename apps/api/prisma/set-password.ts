/**
 * Sets a user's password from the command line.
 * Usage (from apps/api):  npx ts-node --transpile-only prisma/set-password.ts <username>
 * The new password is read from the NEW_PASSWORD environment variable so it never appears in shell history.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

async function main() {
  const username = (process.argv[2] ?? '').trim().toLowerCase();
  const password = process.env.NEW_PASSWORD ?? '';
  if (!username) throw new Error('Give the username, e.g. admin');
  if (password.length < 8) throw new Error('NEW_PASSWORD must be at least 8 characters');
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.update({
      where: { username },
      data: { passwordHash: await bcrypt.hash(password, 10), isActive: true },
    });
    console.log(`Password updated for user "${user.username}".`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
