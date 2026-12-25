import { CommerceError } from "@/lib/commerce";

export function errorResponse(error: unknown): Response {
  if (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    error.digest === "NEXT_PRERENDER_INTERRUPTED"
  ) {
    throw error;
  }
  if (error instanceof CommerceError) {
    return Response.json(
      { error_code: error.error_code, message: error.message },
      { status: error.status },
    );
  }
  console.error("API request failed:", error);
  return Response.json(
    { error_code: "INTERNAL_ERROR", message: "An unexpected server error occurred." },
    { status: 500 },
  );
}

export function unauthenticatedResponse(): Response {
  return Response.json(
    { error_code: "UNAUTHENTICATED", message: "Authentication is required." },
    { status: 401 },
  );
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new CommerceError("INVALID_JSON", "Request body must be valid JSON.", 400);
  }
}
