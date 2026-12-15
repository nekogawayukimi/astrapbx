import { execSync } from 'node:child_process';
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://astrapbx:astrapbx@localhost:5432/astrapbx_test';
  execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
}
