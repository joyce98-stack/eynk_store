import { requireAuth } from "@/lib/auth";
import { diagnoseEmail } from "@/lib/email";
import { handleApiError } from "@/lib/utils";

export async function POST(req: Request) {
  try {
    await requireAuth(req, ["owner"]);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const result = await diagnoseEmail(body.to ? String(body.to) : undefined);
    return Response.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
