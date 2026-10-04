const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

async function main() {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) {
    console.error('ADMIN_PASSWORD is required');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  const existing = await prisma.user.findUnique({ where: { username: 'admin' } });
  if (existing) {
    console.log('admin user already exists');
    await prisma.$disconnect();
    return;
  }

  await prisma.user.create({
    data: {
      username: 'admin',
      password: await bcrypt.hash(password, 10),
      role: 'ADMIN',
    },
  });
  console.log('admin user created');
  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  process.exit(1);
});
