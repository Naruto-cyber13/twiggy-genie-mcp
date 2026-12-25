import { z } from "zod";
import { createOrderPreview } from "@/lib/commerce";
import { errorResponse, readJson, unauthenticatedResponse } from "@/lib/api-response";
import { getAuthenticatedUser } from "@/lib/auth";

const previewSchema = z.object({}).strict();

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    const parsed = previewSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return Response.json(
        {
          error_code: "INVALID_INPUT",
          message: "Order preview takes no address or other caller-controlled overrides.",
        },
        { status: 400 },
      );
    }
    return Response.json(await createOrderPreview(user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
