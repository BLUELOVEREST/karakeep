import type { DB } from "@karakeep/db";
import serverConfig from "@karakeep/shared/config";
import { createUserAIInferenceClient } from "./client";
import { UserAIProfiles } from "./profiles";

export { UserAIProfiles } from "./profiles";
export { UserAIError, sanitizeUserAIError } from "./errors";
export { discoverUserAIModels, testUserAIConnection } from "./probes";
export {
  requestTranscription,
  testTranscriptionConnection,
} from "./transcription";

export function getVideoSummaryAI(db: DB, userId: string) {
  const profiles = new UserAIProfiles(db);
  const resolved = profiles.resolveEnabled(userId);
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
    video: profiles.getVideoPipeline(userId).video,
    transcription: profiles.resolveTranscription(userId),
    allowedPrivateOrigins: serverConfig.userAI.allowedPrivateOrigins,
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
