/** The Claude API key, kept in the encrypted vault. */
import Anthropic from "@anthropic-ai/sdk";
import { getSecretStore } from "./accounts.js";

const API_KEY_ACCOUNT = "anthropic-api-key";

export async function getApiKey(): Promise<string | null> {
  return (await getSecretStore().get(API_KEY_ACCOUNT)) || process.env.ANTHROPIC_API_KEY || null;
}

export async function setApiKey(key: string): Promise<void> {
  await getSecretStore().set(API_KEY_ACCOUNT, key.trim());
}

export async function clearApiKey(): Promise<void> {
  await getSecretStore().delete(API_KEY_ACCOUNT);
}

export async function apiKeyStatus() {
  const stored = await getSecretStore().get(API_KEY_ACCOUNT);
  const key = stored || process.env.ANTHROPIC_API_KEY || "";
  return { set: Boolean(key), source: stored ? "app" : key ? "environment" : null, hint: key ? `…${key.slice(-4)}` : null };
}

/** Check a key with a free call (lists models). */
export async function testApiKey(key: string): Promise<{ ok: boolean; message: string }> {
  try {
    const client = new Anthropic({ apiKey: key.trim(), maxRetries: 0, timeout: 15_000 });
    await client.models.list({ limit: 1 });
    return { ok: true, message: "Key works." };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return { ok: false, message: "That key was rejected. Check it and try again." };
    if (err instanceof Anthropic.PermissionDeniedError) return { ok: false, message: "That key is not allowed to use the API." };
    if (err instanceof Anthropic.APIConnectionError) return { ok: false, message: "Could not reach the Claude API. Check your internet connection." };
    if (err instanceof Anthropic.APIError) return { ok: false, message: `API error ${err.status}: ${err.message}` };
    return { ok: false, message: String(err) };
  }
}

export async function makeClient(): Promise<Anthropic> {
  const key = await getApiKey();
  if (!key) throw new Error("NO_API_KEY");
  return new Anthropic({ apiKey: key });
}
