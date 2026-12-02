import type { DB } from "@karakeep/db";
import serverConfig from "@karakeep/shared/config";
import { createUserAIInferenceClient } from "./client";
import { UserAIProfiles } from "./profiles";

export { UserAIProfiles } from "./profiles";
export { UserAIError, sanitizeUserAIError } from "./errors";
export { discoverUserAIModels, testUserAIConnection } from "./probes";

export function getVideoSummaryAI(db: DB, userId: string) {
  const resolved = new UserAIProfiles(db).resolveEnabled(userId);
  if (!resolved) return null;
  const { settings, apiKey } = resolved;
  const model = settings.videoSummaryModel ?? settings.imageModel;
  if (!model) return null;
  return {
    client: createUserAIInferenceClient(
      { ...settings, imageModel: model, textModel: model },
      apiKey,
      serverConfig.userAI.allowedPrivateOrigins,
      90,
    ),
    tryNativeVideo: settings.provider === "openai",
    tokenPlanKey:
      settings.provider === "openai" &&
      settings.baseUrl ===
        "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1" &&
      apiKey?.startsWith("sk-sp-")
        ? apiKey
        : null,
  };
}

export async function getUserAIClient(
  db: DB,
  userId: string,
  modality: "text" | "vision" = "text",
) {
  const resolved = new UserAIProfiles(db).resolveEnabled(userId, modality);
  if (!resolved) return null;
  return createUserAIInferenceClient(
    resolved.settings,
    resolved.apiKey,
    serverConfig.userAI.allowedPrivateOrigins,
  );
}
