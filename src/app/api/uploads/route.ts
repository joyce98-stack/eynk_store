import { requireAuth } from "@/lib/auth";
import { saveUploadedImage } from "@/lib/products";
import { ApiError, handleApiError } from "@/lib/utils";

export async function POST(req: Request) {
  try {
    await requireAuth(req, ["owner", "staff"]);
    const form = await req.formData();
    const all = form.getAll("files");
    const files = all.filter((f): f is File => typeof f !== "string");
    const single = form.get("file");
    if (single && typeof single !== "string") files.push(single);
    if (!files.length) throw new ApiError(400, "Choose at least one photo to upload.");
    if (files.length > 8) throw new ApiError(400, "Upload up to 8 photos at a time.");
    const paths: string[] = [];
    for (const f of files) {
      paths.push(await saveUploadedImage(f));
    }
    return Response.json({ ok: true, paths }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
