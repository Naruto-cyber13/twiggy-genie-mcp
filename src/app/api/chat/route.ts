import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  safeValidateUIMessages,
  streamText,
  toUIMessageStream,
} from "ai";
import { z } from "zod";
import { errorResponse, unauthenticatedResponse } from "@/lib/api-response";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  addSafeStreamFallback,
  buildGenieInstructions,
  createGenieTools,
  makeGenieModels,
  type GenieUIMessage,
} from "@/lib/agent/genie";

export const maxDuration = 60;

const chatRequestSchema = z.object({
  messages: z.array(z.unknown()).min(1).max(50),
});

export async function POST(request: Request): Promise<Response> {
  const user = await getAuthenticatedUser(request);
  if (!user) return unauthenticatedResponse();

  try {
    const body = await request.json().catch(() => null);
    const parsed = chatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error_code: "INVALID_INPUT", message: "Provide a valid chat message history." },
        { status: 400 },
      );
    }

    const tools = createGenieTools(user.id);
    const validated = await safeValidateUIMessages({
      messages: parsed.data.messages,
      tools,
    });
    if (!validated.success) {
      return Response.json(
        { error_code: "INVALID_MESSAGES", message: "The chat message history is invalid." },
        { status: 400 },
      );
    }
    const messages = validated.data as GenieUIMessage[];
    const modelOptions = makeGenieModels();
    const result = streamText({
      model: modelOptions.model,
      instructions: buildGenieInstructions(user),
      messages: await convertToModelMessages(messages),
      tools,
      toolApproval: {
        place_order: async ({ confirm_high_value }) => ({
          type: "user-approval" as const,
          reason:
            confirm_high_value === true
              ? "Review the displayed order total above ₹2,000, then explicitly confirm placement."
              : "Please review the order preview above and explicitly confirm placement.",
        }),
      },
      stopWhen: isStepCount(8),
      onError: () => {
        console.error("Genie model stream failed.");
      },
    });

    const stream = toUIMessageStream<typeof tools, GenieUIMessage>({
      stream: result.stream,
      originalMessages: messages,
      messageMetadata: () => ({ provider: modelOptions.fallbackState.provider }),
      onError: () => "Genie could not complete that request. Please try again.",
    });
    return createUIMessageStreamResponse({
      stream: addSafeStreamFallback(stream),
      headers: { "X-Genie-Provider": modelOptions.fallbackState.provider },
    });
  } catch (error) {
    const response = errorResponse(error);
    if (response.status < 500) return response;
    console.error("Genie request could not start.");
    return Response.json(
      {
        error_code: "GENIE_UNAVAILABLE",
        message: "Genie chat is temporarily unavailable. Try again shortly.",
      },
      { status: 503 },
    );
  }
}
