import assert from "node:assert/strict";
import test from "node:test";
import { submitAccount } from "../app/account-form.ts";

const redirectTo = "https://example.org/";
const email = "demo@example.org";
const password = "  example pass  ";

function fields(address = email, secret = password) {
  const form = new FormData();
  form.set("email", address);
  form.set("password", secret);
  return form;
}

test("rejects invalid email and short new passwords before contacting Auth", async () => {
  const auth = {};
  for (const [action, form, error] of [
    ["login", fields("invalid"), "badEmail"],
    ["login", fields(email, ""), "missingPassword"],
    ["forgot", fields(""), "badEmail"],
    ["signup", fields(email, "short"), "shortPassword"],
    ["reset", fields(email, "short"), "shortPassword"],
  ]) {
    assert.deepEqual(await submitAccount(auth, action, form, redirectTo), {
      error,
    });
  }
});

test("login trims only the email and accepts passwords from legacy accounts", async () => {
  const received = [];
  const auth = {
    signInWithPassword(data) {
      received.push(data);
      return { error: null };
    },
  };
  for (const secret of [password, "short"]) {
    assert.deepEqual(
      await submitAccount(
        auth,
        "login",
        fields(" " + email, secret),
        redirectTo,
      ),
      { done: true },
    );
    assert.deepEqual(received.at(-1), { email, password: secret });
  }
});

test("signup distinguishes inbox confirmation from an active session", async () => {
  for (const session of [null, {}]) {
    const auth = {
      signUp(data) {
        assert.deepEqual(data, {
          email,
          password,
          options: { emailRedirectTo: redirectTo },
        });
        return { error: null, data: { session } };
      },
    };
    assert.deepEqual(
      await submitAccount(auth, "signup", fields(), redirectTo),
      session ? { done: true } : { notice: "confirmEmail" },
    );
  }
});

test("recovery and update send only the fields each step needs", async () => {
  const auth = {
    resetPasswordForEmail(address, options) {
      assert.equal(address, email);
      assert.deepEqual(options, { redirectTo });
      return { error: null };
    },
    updateUser(data) {
      assert.deepEqual(data, { password });
      return { error: null };
    },
  };
  assert.deepEqual(await submitAccount(auth, "forgot", fields(), redirectTo), {
    notice: "resetSent",
  });
  assert.deepEqual(await submitAccount(auth, "reset", fields(), redirectTo), {
    notice: "updated",
  });
});

test("Google returns to this site and sign-out stays on this device", async () => {
  const auth = {
    signInWithOAuth(data) {
      assert.deepEqual(data, { provider: "google", options: { redirectTo } });
      return { error: null };
    },
    signOut(data) {
      assert.deepEqual(data, { scope: "local" });
      return { error: null };
    },
  };
  for (const action of ["google", "logout"]) {
    assert.deepEqual(
      await submitAccount(auth, action, new FormData(), redirectTo),
      { done: true },
    );
  }
});

test("errors map to safe localized messages and never leak provider details", async () => {
  for (const [error, key] of [
    [{ code: "invalid_credentials" }, "invalidCredentials"],
    [{ code: "email_not_confirmed" }, "unconfirmed"],
    [{ status: 429 }, "rateLimit"],
    [{ name: "AuthRetryableFetchError" }, "network"],
    [{ message: "internal details" }, "failed"],
  ]) {
    const auth = { signInWithPassword: () => ({ error }) };
    assert.deepEqual(await submitAccount(auth, "login", fields(), redirectTo), {
      error: key,
    });
  }
  const auth = {
    signOut: async () => {
      throw new Error("temporary failure");
    },
  };
  assert.deepEqual(
    await submitAccount(auth, "logout", new FormData(), redirectTo),
    { error: "network" },
  );
});
