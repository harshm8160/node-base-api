import { execSync } from 'node:child_process';

/** Creates a separate test.db, so the tests never touch dev.db. Each test clears its own rows. */
export default function setup() {
  execSync('npx prisma db push --skip-generate', {
    env: { ...process.env, DATABASE_URL: 'file:./test.db' },
    stdio: 'pipe',
  });
}
