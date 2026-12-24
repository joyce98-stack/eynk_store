import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { auditLogs } from '@/db/schema';
import { DEMO_ACCOUNTS } from '@/lib/demo';
import { getSettings } from '@/lib/settings';
import { ApiError, handleApiError, readJson } from '@/lib/utils';
import { POST as login } from '../auth/login/route';

async function enabled() {
  if (process.env.SHOW_DEMO_ACCOUNTS === 'false') return false;
  const seeded = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(eq(auditLogs.action, 'seed.demo'))
    .limit(1);
  if (!seeded.length) return false;
  const settings = await getSettings();
  return (process.env.MPESA_ENV || settings.mpesaEnv) !== 'production';
}

export async function GET() {
  try {
    return Response.json({ available: await enabled() });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: Request) {
  try {
    const { role } = await readJson(req);
    const demo = DEMO_ACCOUNTS.find((account) => account.role === role);
    if (!demo || !(await enabled())) throw new ApiError(403, "Demo sign-in isn't available.");
    return login(new Request(req.url, { method: 'POST', body: JSON.stringify(demo) }));
  } catch (error) {
    return handleApiError(error);
  }
}
