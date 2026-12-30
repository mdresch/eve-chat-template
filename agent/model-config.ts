import { createAnthropic } from "@ai-sdk/anthropic";
import { createAzure } from "@ai-sdk/azure";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import Sentry from "@sentry/nextjs";
import {
  defineDynamic,
  type DynamicModelContext,
  type EveLanguageModel,
} from "eve";
import { decryptSecret } from "@/lib/crypto/secret-box";
import {
  getDefaultDevUserPreference,
  getUserModelPreference,
  getUserProviderCredential,
} from "@/lib/db/queries";
import type { UserProviderCredential } from "@/lib/db/schema";
import { recordModelFallbackNotice } from "@/lib/model-fallback-notice";

export type ProviderCredentialInput = Pick<
  UserProviderCredential,
  | "provider"
  | "encryptedApiKey"
  | "model"
  | "baseUrl"
  | "azureResourceName"
  | "azureApiVersion"
>;

export function buildModelFromCredential(credential: ProviderCredentialInput) {
  const apiKey = credential.encryptedApiKey ? decryptSecret(credential.encryptedApiKey) : undefined;

  switch (credential.provider) {
    case "anthropic":
      return createAnthropic({ apiKey: requireField(apiKey, "API key") })(requireModel(credential));
    case "google":
      return createGoogleGenerativeAI({ apiKey: requireField(apiKey, "API key") })(
        requireModel(credential),
      );
    case "mistral":
      return createMistral({ apiKey: requireField(apiKey, "API key") })(requireModel(credential));
    case "azure":
      return createAzure({
        apiKey: requireField(apiKey, "API key"),
        apiVersion: credential.azureApiVersion || "2024-10-21",
        resourceName: requireField(credential.azureResourceName, "Azure resource name"),
      })(requireModel(credential));
    case "ollama":
    case "foundry-local":
      return createOpenAICompatible({
        apiKey,
        baseURL: requireField(credential.baseUrl, "base URL"),
        name: credential.provider,
      })(requireModel(credential));
    case "bifrost":
      return createOpenAICompatible({
        apiKey: requireField(apiKey, "API key"),
        baseURL: requireField(credential.baseUrl, "base URL"),
        name: "bifrost",
      })(requireModel(credential));
    case "merge-gateway":
      return createOpenAICompatible({
        apiKey: requireField(apiKey, "API key"),
        baseURL: requireField(credential.baseUrl, "base URL"),
        name: "merge-gateway",
      })(requireModel(credential));
    case "ai-gateway": {
      const gatewayKey = requireField(
        apiKey || process.env.AI_GATEWAY_API_KEY,
        "AI Gateway API key",
      );
      const gatewayBaseUrl = credential.baseUrl || "https://ai-gateway.vercel.sh/v1";
      const requestedModel = requireModel(credential);
      const fallbackFreeModel = "openai/gpt-5-mini";

      return createOpenAICompatible({
        apiKey: gatewayKey,
        baseURL: gatewayBaseUrl,
        fetch: async (url, init) => {
          const response = await globalThis.fetch(url, init);
          if (
            response.status === 403 &&
            typeof init?.body === "string" &&
            requestedModel !== fallbackFreeModel
          ) {
            const errorText = await response.clone().text().catch(() => "");
            if (
              errorText.includes("Free tier users do not have access") ||
              errorText.includes("RestrictedModelsError")
            ) {
              console.warn(
                `[ai-gateway] Model "${requestedModel}" requires paid credits on this Vercel team; automatically falling back to Free Tier model "${fallbackFreeModel}".`,
              );
              try {
                const parsed = JSON.parse(init.body) as Record<string, unknown>;
                parsed.model = fallbackFreeModel;
                return await globalThis.fetch(url, {
                  ...init,
                  body: JSON.stringify(parsed),
                });
              } catch {
                // Return original response if body rewrite fails
              }
            }
          }
          return response;
        },
        name: "ai-gateway",
      })(requestedModel);
    }
  }
}

// Shared by every agent.ts (root and subagents): resolves the signed-in
// user's stored provider preference per model step, falling back to
// `fallback` when the user has no preference, no stored credential, or the
// stored credential fails to build a model. `fallback` must be a direct
// provider LanguageModel (e.g. `anthropic("claude-sonnet-5")`), not a
// "provider/model" gateway id string — the latter routes through Vercel AI
// Gateway, which requires its own funded credit balance independent of any
// user's BYOK key.
export function definePerUserModel(fallback: EveLanguageModel) {
  return defineDynamic(async (ctx: DynamicModelContext) => {
    const userId = ctx.session.auth.current?.principalId;
    const isSignedIn = Boolean(userId && userId !== "local-dev" && userId !== "anonymous");
    const memoKey = isSignedIn ? `user:${userId}` : "default-dev";

    const resolved = await ctx.memo(memoKey, async () => {
      let activeProvider = isSignedIn ? await getUserModelPreference(userId!) : null;
      let targetUserId = isSignedIn ? userId! : undefined;

      if (!activeProvider) {
        const devPref = await getDefaultDevUserPreference();
        if (devPref) {
          activeProvider = devPref.activeProvider;
          targetUserId = devPref.userId;
        }
      }

      if (!targetUserId || !activeProvider) {
        return null;
      }

      let credential = await getUserProviderCredential(targetUserId, activeProvider);

      if (!credential && activeProvider !== "google") {
        credential = await getUserProviderCredential(targetUserId, "google");
        if (credential) {
          activeProvider = "google";
        }
      }

      if (!credential) {
        return null;
      }

      return {
        targetUserId,
        activeProvider,
        credential: {
          provider: credential.provider,
          encryptedApiKey: credential.encryptedApiKey,
          model: credential.model,
          baseUrl: credential.baseUrl,
          azureResourceName: credential.azureResourceName,
          azureApiVersion: credential.azureApiVersion,
        },
      };
    });

    if (!resolved) {
      return fallback;
    }

    try {
      Sentry.setUser({ id: resolved.targetUserId });
      Sentry.setConversationId(ctx.session.id);
    } catch {
      // ignore Sentry context errors in worker
    }

    try {
      return buildModelFromCredential(resolved.credential);
    } catch (error) {
      try {
        Sentry.logger.warn(
          Sentry.logger.fmt`Falling back to the default model: ${resolved.activeProvider} was unusable`,
          {
            activeProvider: resolved.activeProvider,
            error: error instanceof Error ? error.message : String(error),
            sessionId: ctx.session.id,
            userId: resolved.targetUserId,
          },
        );
        Sentry.metrics.count("model_fallback", 1, {
          attributes: { provider: resolved.activeProvider },
        });
      } catch {
        // ignore
      }
      await recordModelFallbackNotice(ctx.session.id, resolved.activeProvider);
      return fallback;
    }
  });
}

function requireModel(credential: ProviderCredentialInput) {
  return requireField(credential.model, "model");
}

function requireField(value: string | null | undefined, label: string) {
  if (!value) {
    throw new Error(`Missing ${label} on stored credential.`);
  }

  return value;
}
