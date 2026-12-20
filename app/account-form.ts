import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export type Action =
  "login" | "signup" | "forgot" | "reset" | "logout" | "google";

const email = z.string().trim().max(254).pipe(z.email());
const password = z.string().min(1);
const newPassword = password.min(8);
const inviteCode = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/)
  .toUpperCase();

export async function registrationStatus(client: SupabaseClient | null) {
  if (!client) return "failed";
  try {
    const { data, error } = await client.rpc("registration_status");
    const status = z.object({ enabled: z.boolean() }).safeParse(data);
    if (error || !status.success) return "failed";
    return status.data.enabled ? "enabled" : "paused";
  } catch {
    return "failed";
  }
}

const request = z.discriminatedUnion("action", [
  z.object({ action: z.literal("login"), email, password }),
  z.object({
    action: z.literal("signup"),
    email,
    password: newPassword,
    inviteCode,
  }),
  z.object({ action: z.literal("forgot"), email }),
  z.object({ action: z.literal("reset"), password: newPassword }),
  z.object({ action: z.literal("logout") }),
  z.object({ action: z.literal("google") }),
]);

function errorKey(error: { code?: string; status?: number; name?: string }) {
  switch (error.code) {
    case "invalid_credentials":
      return "invalidCredentials";
    case "email_not_confirmed":
      return "unconfirmed";
    case "email_address_invalid":
      return "badEmail";
    case "user_already_exists":
    case "email_exists":
      return "existing";
    case "weak_password":
      return "weak";
    case "same_password":
      return "samePassword";
    case "signup_disabled":
    case "email_provider_disabled":
    case "provider_disabled":
      return "unavailable";
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return "rateLimit";
    case "session_not_found":
    case "session_expired":
    case "otp_expired":
      return "expired";
    default:
      if (error.status === 429) return "rateLimit";
      if (error.name === "AuthRetryableFetchError") return "network";
      return "failed";
  }
}

export async function submitAccount(
  auth: SupabaseClient["auth"],
  action: Action,
  fields: FormData,
  redirectTo: string,
) {
  const result = request.safeParse({
    action,
    email: fields.get("email"),
    password: fields.get("password"),
    inviteCode: fields.get("invite_code"),
  });
  if (!result.success) {
    const field = result.error.issues[0].path[0];
    if (field === "email") return { error: "badEmail" } as const;
    if (field === "inviteCode") return { error: "badInvite" } as const;
    return {
      error: action === "login" ? "missingPassword" : "shortPassword",
    } as const;
  }

  const data = result.data;
  try {
    switch (data.action) {
      case "login": {
        const { error } = await auth.signInWithPassword({
          email: data.email,
          password: data.password,
        });
        if (error) return { error: errorKey(error) } as const;
        break;
      }
      case "signup": {
        const { error, data: signup } = await auth.signUp({
          email: data.email,
          password: data.password,
          options: {
            emailRedirectTo: redirectTo,
            data: { invite_code: data.inviteCode },
          },
        });
        // Auth masks database trigger failures, including rejected invites.
        if (error?.code === "unexpected_failure")
          return { error: "signupFailed" } as const;
        if (error) return { error: errorKey(error) } as const;
        if (!signup.session) return { notice: "confirmEmail" } as const;
        break;
      }
      case "forgot": {
        const { error } = await auth.resetPasswordForEmail(data.email, {
          redirectTo,
        });
        if (error) return { error: errorKey(error) } as const;
        return { notice: "resetSent" } as const;
      }
      case "reset": {
        const { error } = await auth.updateUser({ password: data.password });
        if (error) return { error: errorKey(error) } as const;
        return { notice: "updated" } as const;
      }
      case "logout": {
        const { error } = await auth.signOut({ scope: "local" });
        if (error) return { error: errorKey(error) } as const;
        break;
      }
      case "google": {
        const { error } = await auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo },
        });
        if (error) return { error: errorKey(error) } as const;
        break;
      }
    }
    return { done: true } as const;
  } catch {
    return { error: "network" } as const;
  }
}
