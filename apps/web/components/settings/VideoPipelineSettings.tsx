"use client";

import { useState } from "react";
import { ActionButton } from "@/components/ui/action-button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";
import { useTRPC } from "@karakeep/shared-react/trpc";
import type { VideoPipeline } from "@karakeep/shared/types/userAI";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingsSection } from "./SettingsPage";

type Profile = VideoPipeline & {
  revision: number;
  transcriptionKeyConfigured: boolean;
};

function PipelineForm({
  profile,
  canSave,
}: {
  profile: Profile;
  canSave: boolean;
}) {
  const { t } = useTranslation();
  const api = useTRPC();
  const client = useQueryClient();
  const [video, setVideo] = useState(profile.video);
  const [enabled, setEnabled] = useState(profile.transcription !== null);
  const [audio, setAudio] = useState<
    NonNullable<VideoPipeline["transcription"]>
  >(
    profile.transcription ?? {
      protocol: "dashscope",
      endpoint: "",
      model: "",
      maxSeconds: 300,
      maxMiB: 8,
    },
  );
  const [key, setKey] = useState("");
  const save = useMutation(
    api.userAI.saveVideoPipeline.mutationOptions({
      onSuccess: (result) => {
        setKey("");
        client.setQueryData(api.userAI.videoPipeline.queryKey(), result);
        toast.success(t("video_pipeline.saved"));
      },
    }),
  );

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({
          revision: profile.revision,
          video,
          transcription: enabled ? audio : null,
          transcriptionKey: enabled ? key : undefined,
        });
      }}
    >
      <fieldset disabled={save.isPending} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="video-input-limit">
              {t("video_pipeline.video_seconds")}
            </FieldLabel>
            <Input
              id="video-input-limit"
              type="number"
              min={5}
              max={300}
              required
              value={video.maxSeconds || ""}
              onChange={(event) =>
                setVideo({ ...video, maxSeconds: +event.target.value })
              }
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="video-input-size">
              {t("video_pipeline.video_size")}
            </FieldLabel>
            <Input
              id="video-input-size"
              type="number"
              min={1}
              max={32}
              required
              value={video.maxMiB || ""}
              onChange={(event) =>
                setVideo({ ...video, maxMiB: +event.target.value })
              }
            />
          </Field>
        </div>
        <div className="flex items-center justify-between gap-3 border-t pt-4">
          <FieldLabel htmlFor="audio-transcription">
            {t("video_pipeline.transcription")}
          </FieldLabel>
          <Switch
            id="audio-transcription"
            checked={enabled}
            onCheckedChange={setEnabled}
          />
        </div>
        {enabled && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="audio-transcription-format">
                {t("video_pipeline.protocol")}
              </FieldLabel>
              <Select
                value={audio.protocol}
                disabled={save.isPending}
                onValueChange={(value: typeof audio.protocol) =>
                  setAudio({ ...audio, protocol: value })
                }
              >
                <SelectTrigger id="audio-transcription-format">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="dashscope">DashScope</SelectItem>
                  <SelectItem value="openai">
                    OpenAI Audio Transcriptions
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="audio-transcription-model">
                {t("video_pipeline.model")}
              </FieldLabel>
              <Input
                id="audio-transcription-model"
                required
                maxLength={256}
                value={audio.model}
                onChange={(event) =>
                  setAudio({ ...audio, model: event.target.value })
                }
              />
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="audio-transcription-endpoint">
                {t("video_pipeline.endpoint")}
              </FieldLabel>
              <Input
                id="audio-transcription-endpoint"
                type="url"
                required
                maxLength={2048}
                value={audio.endpoint}
                onChange={(event) =>
                  setAudio({ ...audio, endpoint: event.target.value })
                }
              />
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="audio-transcription-key">API Key</FieldLabel>
              <Input
                id="audio-transcription-key"
                type="password"
                autoComplete="new-password"
                required={!profile.transcriptionKeyConfigured}
                placeholder={
                  profile.transcriptionKeyConfigured ? "********" : undefined
                }
                value={key}
                onChange={(event) => setKey(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="audio-input-limit">
                {t("video_pipeline.audio_seconds")}
              </FieldLabel>
              <Input
                id="audio-input-limit"
                type="number"
                min={5}
                max={1800}
                required
                value={audio.maxSeconds || ""}
                onChange={(event) =>
                  setAudio({ ...audio, maxSeconds: +event.target.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="audio-input-size">
                {t("video_pipeline.audio_size")}
              </FieldLabel>
              <Input
                id="audio-input-size"
                type="number"
                min={1}
                max={32}
                required
                value={audio.maxMiB || ""}
                onChange={(event) =>
                  setAudio({ ...audio, maxMiB: +event.target.value })
                }
              />
            </Field>
          </div>
        )}
      </fieldset>
      {save.error && (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message}
        </p>
      )}
      <ActionButton
        type="submit"
        disabled={!canSave || save.isPending}
        loading={save.isPending}
      >
        {t("video_pipeline.save")}
      </ActionButton>
    </form>
  );
}

export default function VideoPipelineSettings() {
  const { t } = useTranslation();
  const api = useTRPC();
  const profile = useQuery(api.userAI.videoPipeline.queryOptions());
  const connection = useQuery(api.userAI.get.queryOptions());
  return (
    <SettingsSection title={t("video_pipeline.title")}>
      {profile.data && (
        <PipelineForm
          key={profile.data.revision}
          profile={profile.data}
          canSave={!!connection.data?.revision}
        />
      )}
      {profile.error && (
        <p role="alert" className="text-sm text-destructive">
          {profile.error.message}
        </p>
      )}
    </SettingsSection>
  );
}
