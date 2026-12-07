import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import type { DB } from "@karakeep/db";
import { userAIConfigs } from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";
import type {
  UserAIDraft,
  UserAIProfile,
  UserAISettings,
  VideoPipeline,
  VideoPipelineSave,
} from "@karakeep/shared/types/userAI";
import { defaultVideoInputLimits } from "@karakeep/shared/types/userAI";
import { normalizeUserAIBaseUrl } from "@karakeep/shared/userAINetwork";
import { decryptAIKey, encryptAIKey, readAIEncryptionKey } from "./crypto";
import { UserAIError, sanitizeUserAIError } from "./errors";

export interface ResolvedUserAI {
  settings: UserAISettings;
  apiKey: string | null;
  fingerprint: string;
}

const defaults: UserAISettings = {
  enabled: false,
  provider: "openai",
  baseUrl: "",
  textModel: "",
  imageModel: null,
  outputSchema: "structured",
  useMaxCompletionTokens: false,
};
const context = (userId: string, settings: UserAISettings) =>
  JSON.stringify([userId, settings.provider, settings.baseUrl]);
const audioContext = (
  userId: string,
  settings: NonNullable<VideoPipeline["transcription"]>,
) =>
  JSON.stringify([
    "transcription",
    userId,
    settings.protocol,
    settings.endpoint,
  ]);

export class UserAIProfiles {
  constructor(
    private readonly db: DB,
    private readonly masterKey = serverConfig.userAI.encryptionKey,
  ) {}

  private row(userId: string) {
    return this.db
      .select()
      .from(userAIConfigs)
      .where(eq(userAIConfigs.userId, userId))
      .get();
  }

  getVideoPipeline(userId: string) {
    const row = this.row(userId);
    return {
      ...(row?.videoPipeline ?? {
        video: defaultVideoInputLimits,
        transcription: null,
      }),
      revision: row?.videoPipeline?.revision ?? 0,
      transcriptionKeyConfigured: !!row?.encryptedTranscriptionKey,
    };
  }

  saveVideoPipeline(userId: string, draft: VideoPipelineSave) {
    return this.db.transaction(() => {
      const row = this.row(userId);
      if (!row) throw new UserAIError("UNCONFIGURED");
      if ((row.videoPipeline?.revision ?? 0) !== draft.revision)
        throw new UserAIError("CONFLICT");
      const transcription = draft.transcription
        ? {
            ...draft.transcription,
            endpoint: normalizeUserAIBaseUrl(draft.transcription.endpoint),
          }
        : null;
      let encryptedTranscriptionKey = transcription
        ? row.encryptedTranscriptionKey
        : null;
      if (transcription) {
        if (!transcription.endpoint.startsWith("https://"))
          throw new UserAIError("INVALID_URL");
        if (draft.transcriptionKey) {
          encryptedTranscriptionKey = encryptAIKey(
            draft.transcriptionKey,
            audioContext(userId, transcription),
            this.masterKey,
          );
        } else {
          if (!encryptedTranscriptionKey) throw new UserAIError("KEY_REQUIRED");
          const previous = row.videoPipeline?.transcription;
          if (
            !previous ||
            audioContext(userId, previous) !==
              audioContext(userId, transcription)
          )
            throw new UserAIError("KEY_REENTRY_REQUIRED");
        }
      }
      this.db
        .update(userAIConfigs)
        .set({
          videoPipeline: {
            video: draft.video,
            transcription,
            revision: draft.revision + 1,
          },
          encryptedTranscriptionKey,
        })
        .where(eq(userAIConfigs.userId, userId))
        .run();
      return this.getVideoPipeline(userId);
    });
  }

  resolveTranscription(userId: string) {
    const row = this.row(userId);
    const settings = row?.videoPipeline?.transcription;
    if (!settings || !row.encryptedTranscriptionKey) return null;
    return {
      ...settings,
      apiKey: decryptAIKey(
        row.encryptedTranscriptionKey,
        audioContext(userId, settings),
        this.masterKey,
      ),
    };
  }

  get(userId: string): UserAIProfile {
    const row = this.row(userId);
    let encryptionAvailable = true;
    try {
      readAIEncryptionKey(this.masterKey);
    } catch {
      encryptionAvailable = false;
    }
    return {
      enabled: row?.enabled ?? defaults.enabled,
      provider: row?.provider ?? defaults.provider,
      baseUrl: row?.baseUrl ?? "",
      textModel: row?.textModel ?? "",
      imageModel: row?.imageModel ?? null,
      videoSummaryModel: row?.videoSummaryModel ?? null,
      outputSchema: row?.outputSchema ?? defaults.outputSchema,
      useMaxCompletionTokens: row?.useMaxCompletionTokens ?? false,
      revision: row?.revision ?? 0,
      keyConfigured: !!row?.encryptedApiKey,
      encryptionAvailable,
      updatedAt: row?.updatedAt ?? null,
    };
  }

  private normalize(draft: UserAIDraft): UserAISettings {
    try {
      return {
        enabled: draft.enabled,
        provider: draft.provider,
        baseUrl: normalizeUserAIBaseUrl(draft.baseUrl),
        textModel: draft.textModel,
        imageModel: draft.imageModel,
        videoSummaryModel: draft.videoSummaryModel,
        outputSchema: draft.outputSchema,
        useMaxCompletionTokens: draft.useMaxCompletionTokens,
      };
    } catch (error) {
      throw sanitizeUserAIError(error);
    }
  }

  resolveDraft(userId: string, draft: UserAIDraft): ResolvedUserAI {
    const row = this.row(userId);
    if (draft.revision !== undefined && draft.revision !== (row?.revision ?? 0))
      throw new UserAIError("CONFLICT");
    const settings = this.normalize(draft);
    let apiKey = draft.apiKey?.trim() || null;
    if (!apiKey && row?.encryptedApiKey) {
      if (
        row.provider !== settings.provider ||
        row.baseUrl !== settings.baseUrl
      )
        throw new UserAIError("KEY_REENTRY_REQUIRED");
      apiKey = decryptAIKey(
        row.encryptedApiKey,
        context(userId, settings),
        this.masterKey,
      );
    }
    if (settings.provider === "openai" && !apiKey)
      throw new UserAIError("KEY_REQUIRED");
    const fingerprint = createHmac(
      "sha256",
      readAIEncryptionKey(this.masterKey),
    )
      .update(JSON.stringify([userId, settings, apiKey]))
      .digest("hex");
    return { settings, apiKey, fingerprint };
  }

  save(
    userId: string,
    draft: UserAIDraft & { revision: number },
  ): UserAIProfile {
    readAIEncryptionKey(this.masterKey);
    this.db.transaction(() => {
      const row = this.row(userId);
      if (draft.revision !== (row?.revision ?? 0))
        throw new UserAIError("CONFLICT");
      const settings = this.normalize(draft);
      if (settings.enabled && !settings.textModel)
        throw new UserAIError("UNCONFIGURED");
      let encryptedApiKey = row?.encryptedApiKey ?? null;
      if (draft.apiKey?.trim())
        encryptedApiKey = encryptAIKey(
          draft.apiKey.trim(),
          context(userId, settings),
          this.masterKey,
        );
      else if (
        encryptedApiKey &&
        (row!.provider !== settings.provider ||
          row!.baseUrl !== settings.baseUrl)
      )
        throw new UserAIError("KEY_REENTRY_REQUIRED");
      if (
        settings.enabled &&
        settings.provider === "openai" &&
        !encryptedApiKey
      )
        throw new UserAIError("KEY_REQUIRED");
      const values = {
        userId,
        ...settings,
        encryptedApiKey,
        revision: draft.revision + 1,
        updatedAt: new Date(),
      };
      this.db
        .insert(userAIConfigs)
        .values(values)
        .onConflictDoUpdate({ target: userAIConfigs.userId, set: values })
        .run();
    });
    return this.get(userId);
  }

  clearKey(userId: string, revision: number): UserAIProfile {
    this.db.transaction(() => {
      const row = this.row(userId);
      if (revision !== (row?.revision ?? 0)) throw new UserAIError("CONFLICT");
      if (row)
        this.db
          .update(userAIConfigs)
          .set({
            encryptedApiKey: null,
            enabled: false,
            revision: revision + 1,
            updatedAt: new Date(),
          })
          .where(eq(userAIConfigs.userId, userId))
          .run();
    });
    return this.get(userId);
  }

  resolveEnabled(
    userId: string,
    modality: "text" | "vision" = "text",
  ): ResolvedUserAI | null {
    const row = this.row(userId);
    if (
      !row?.enabled ||
      !row.textModel ||
      (modality === "vision" && !row.imageModel)
    )
      return null;
    if (row.provider === "openai" && !row.encryptedApiKey) return null;
    return this.resolveDraft(userId, row);
  }
}
