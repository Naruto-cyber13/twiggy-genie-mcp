import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { setSessionCookie, toPublicUser, verifyPassword } from "@/lib/auth";

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error_code: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error_code: "INVALID_INPUT", message: "Provide a valid email and password." },
      { status: 400 },
    );
  }

  const email = parsed.data.email.toLowerCase();
  const [user] = await getDb().select().from(users).where(eq(users.email, email)).limit(1);
  if (!user?.passwordHash || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    return Response.json(
      { error_code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." },
      { status: 401 },
    );
  }

  await setSessionCookie(user.id);
  return Response.json({ user: toPublicUser(user) });
}
