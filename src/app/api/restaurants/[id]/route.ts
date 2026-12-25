import { getRestaurantMenu } from "@/lib/commerce";
import { errorResponse, unauthenticatedResponse } from "@/lib/api-response";
import { getAuthenticatedUser } from "@/lib/auth";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    const { id } = await context.params;
    const result = await getRestaurantMenu(user.id, id);
    return Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
