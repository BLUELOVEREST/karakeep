"use client";

import { useId, useState } from "react";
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
import type {
  UserAIModel,
  UserAIProfile,
  VideoPipeline,
  VideoPipelineSave,
} from "@karakeep/shared/types/userAI";
import { dashScopeTokenPlanEndpoint } from "@karakeep/shared/types/userAI";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingsSection } from "./SettingsPage";
import { ModelPicker } from "./UserAIConnection";

type Profile = VideoPipeline & {
  revision: number;
  transcriptionKeyConfigured: boolean;
};

function InputLimits({
  values,
  durationLabel,
  sizeLabel,
  maxSeconds,
  onChange,
}: {
  values: VideoPipeline["video"];
  durationLabel: string;
  sizeLabel: string;
  maxSeconds: number;
  onChange: (patch: VideoPipeline["video"]) => void;
}) {
  const id = useId();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field>
        <FieldLabel htmlFor={id + "-duration"}>{durationLabel}</FieldLabel>
        <Input
          id={id + "-duration"}
          type="number"
          min={5}
          max={maxSeconds}
          required
          value={values.maxSeconds || ""}
          onChange={(event) =>
            onChange({ ...values, maxSeconds: +event.target.value })
          }
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={id + "-size"}>{sizeLabel}</FieldLabel>
        <Input
          id={id + "-size"}
          type="number"
          min={1}
          max={32}
          required
          value={values.maxMiB || ""}
          onChange={(event) =>
            onChange({ ...values, maxMiB: +event.target.value })
          }
        />
      </Field>
    </div>
  );
}

function PipelineForm({
  profile,
  connection,
}: {
  profile: Profile;
  connection: UserAIProfile;
}) {
  const { t } = useTranslation();
  const api = useTRPC();
  const client = useQueryClient();
  const [video, setVideo] = useState(profile.video);
  const [model, setModel] = useState(connection.videoSummaryModel ?? "");
  const [models, setModels] = useState<UserAIModel[]>();
  const [enabled, setEnabled] = useState(profile.transcription !== null);
  const [audio, setAudio] = useState<
    NonNullable<VideoPipeline["transcription"]>
  >(
    profile.transcription ?? {
      source: connection.provider === "openai" ? "connection" : "custom",
      protocol: "dashscope",
      endpoint: dashScopeTokenPlanEndpoint,
      model: "",
      maxSeconds: 300,
      maxMiB: 8,
    },
  );
  const [key, setKey] = useState("");
  const [copyKey, setCopyKey] = useState(false);
  const inherited = audio.source === "connection";
  const endpoint = audio.endpoint.trim();
  const keyOnFile =
    profile.transcriptionKeyConfigured &&
    endpoint === profile.transcription?.endpoint &&
    audio.protocol === profile.transcription?.protocol;
  const validKey =
    !enabled ||
    (inherited
      ? connection.provider === "openai" && connection.keyConfigured
      : !!key.trim() || copyKey || keyOnFile);
  const payload = (): VideoPipelineSave => ({
    revision: profile.revision,
    connectionRevision: connection.revision,
    videoSummaryModel: model.trim() || null,
    video,
    transcription: !enabled
      ? null
      : inherited
        ? { ...audio, protocol: "openai", endpoint: "" }
        : audio,
    transcriptionKey: enabled && !inherited && !copyKey ? key : undefined,
    reuseConnectionKey: enabled && !inherited && copyKey,
  });
  const list = useMutation(
    api.userAI.models.mutationOptions({
      onSuccess(result) {
        if (result.errorCode)
          toast({
            title: t(`settings.ai.user_ai.errors.${result.errorCode}`),
            variant: "destructive",
          });
        else setModels(result.models);
      },
      onError: (error) =>
        toast({ title: error.message, variant: "destructive" }),
    }),
  );
  const test = useMutation(
    api.userAI.testTranscription.mutationOptions({
      onSuccess: () => toast({ title: t("video_pipeline.test_passed") }),
      onError: (error) =>
        toast({ title: error.message, variant: "destructive" }),
    }),
  );
  const save = useMutation(
    api.userAI.saveVideoPipeline.mutationOptions({
      onSuccess: (result) => {
        client.setQueryData(api.userAI.get.queryKey(), {
          ...connection,
          videoSummaryModel: model.trim() || null,
          revision: connection.revision + 1,
        });
        client.setQueryData(api.userAI.videoPipeline.queryKey(), result);
        void client.invalidateQueries({ queryKey: api.userAI.get.queryKey() });
        toast({ title: t("video_pipeline.saved") });
      },
    }),
  );

  function resetCredential() {
    setKey("");
    setCopyKey(false);
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (validKey) save.mutate(payload());
      }}
    >
      <fieldset
        disabled={save.isPending || test.isPending}
        className="space-y-4"
      >
        <div className="max-w-xl space-y-3">
          <ModelPicker
            kind="video_summary"
            value={model}
            models={models ?? []}
            loaded={!!models}
            onChange={setModel}
          />
          <ActionButton
            type="button"
            variant="outline"
            loading={list.isPending}
            onClick={() => list.mutate(connection)}
          >
            {t("video_pipeline.load_models")}
          </ActionButton>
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
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="audio-source">
                {t("video_pipeline.source")}
              </FieldLabel>
              <Select
                value={inherited ? "connection" : "custom"}
                onValueChange={(source: "connection" | "custom") => {
                  setAudio({
                    ...audio,
                    source,
                    endpoint:
                      audio.endpoint ||
                      (audio.protocol === "dashscope"
                        ? dashScopeTokenPlanEndpoint
                        : ""),
                  });
                  resetCredential();
                }}
              >
                <SelectTrigger id="audio-source">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem
                    value="connection"
                    disabled={connection.provider !== "openai"}
                  >
                    {t("video_pipeline.reuse_connection")}
                  </SelectItem>
                  <SelectItem value="custom">
                    {t("video_pipeline.custom_connection")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {!inherited && (
              <Field>
                <FieldLabel htmlFor="audio-protocol">
                  {t("video_pipeline.protocol")}
                </FieldLabel>
                <Select
                  value={audio.protocol}
                  onValueChange={(protocol: "dashscope" | "openai") => {
                    setAudio({
                      ...audio,
                      protocol,
                      endpoint:
                        protocol === "dashscope"
                          ? dashScopeTokenPlanEndpoint
                          : "",
                    });
                    resetCredential();
                  }}
                >
                  <SelectTrigger id="audio-protocol">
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
            )}
            <Field>
              <FieldLabel htmlFor="audio-model">
                {t("video_pipeline.model")}
              </FieldLabel>
              <Input
                id="audio-model"
                required
                maxLength={256}
                value={audio.model}
                onChange={(event) =>
                  setAudio({ ...audio, model: event.target.value })
                }
              />
            </Field>
            {!inherited && (
              <>
                <Field className="sm:col-span-2">
                  <FieldLabel htmlFor="audio-endpoint">
                    {t("video_pipeline.endpoint")}
                  </FieldLabel>
                  <Input
                    id="audio-endpoint"
                    type="url"
                    required
                    maxLength={2048}
                    value={audio.endpoint}
                    onChange={(event) => {
                      setAudio({ ...audio, endpoint: event.target.value });
                      resetCredential();
                    }}
                  />
                </Field>
                <Field className="sm:col-span-2">
                  <FieldLabel htmlFor="audio-key">API Key</FieldLabel>
                  <Input
                    id="audio-key"
                    type="password"
                    autoComplete="new-password"
                    maxLength={4096}
                    required={!copyKey && !keyOnFile}
                    disabled={copyKey}
                    placeholder={keyOnFile ? "********" : undefined}
                    value={key}
                    onChange={(event) => setKey(event.target.value)}
                  />
                </Field>
                {connection.keyConfigured && (
                  <label className="flex items-center gap-2 text-sm sm:col-span-2">
                    <Switch
                      checked={copyKey}
                      onCheckedChange={(value) => {
                        setKey("");
                        setCopyKey(value);
                      }}
                    />
                    {t("video_pipeline.copy_connection_key")}
                  </label>
                )}
              </>
            )}
            <div className="sm:col-span-2">
              <ActionButton
                type="button"
                variant="outline"
                disabled={!validKey}
                loading={test.isPending}
                onClick={(event) => {
                  if (event.currentTarget.form?.reportValidity())
                    test.mutate(payload());
                }}
              >
                {t("video_pipeline.test")}
              </ActionButton>
            </div>
          </div>
        )}
        <details className="space-y-3 border-t pt-3">
          <summary className="cursor-pointer text-sm font-medium">
            {t("video_pipeline.limits")}
          </summary>
          <InputLimits
            values={video}
            maxSeconds={300}
            durationLabel={t("video_pipeline.video_seconds")}
            sizeLabel={t("video_pipeline.video_size")}
            onChange={setVideo}
          />
          {enabled && (
            <InputLimits
              values={audio}
              maxSeconds={1800}
              durationLabel={t("video_pipeline.audio_seconds")}
              sizeLabel={t("video_pipeline.audio_size")}
              onChange={(limits) => setAudio({ ...audio, ...limits })}
            />
          )}
        </details>
      </fieldset>
      {save.error && (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message}
        </p>
      )}
      <ActionButton
        type="submit"
        disabled={!validKey || save.isPending || test.isPending}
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
      {profile.data && connection.data && connection.data.revision > 0 && (
        <PipelineForm
          key={`${profile.data.revision}:${connection.data.revision}`}
          profile={profile.data}
          connection={connection.data}
        />
      )}
      {connection.data?.revision === 0 && (
        <p className="text-sm text-muted-foreground">
          {t("video_pipeline.configure_connection")}
        </p>
      )}
      {profile.error && (
        <p role="alert" className="text-sm text-destructive">
          {profile.error.message}
        </p>
      )}
    </SettingsSection>
  );
}
