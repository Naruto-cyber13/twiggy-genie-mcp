import { cancelOrder, getOrder } from "@/lib/commerce";
import { errorResponse, unauthenticatedResponse } from "@/lib/api-response";
import { getAuthenticatedUser } from "@/lib/auth";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    const { id } = await context.params;
    return Response.json(await getOrder(user.id, id));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return cancel(request, context);
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return cancel(request, context);
}

async function cancel(request: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    const { id } = await context.params;
    return Response.json(await cancelOrder(user.id, id));
  } catch (error) {
    return errorResponse(error);
  }
}
