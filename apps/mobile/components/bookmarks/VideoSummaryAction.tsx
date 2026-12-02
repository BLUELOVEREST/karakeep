import { useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useCommonActions, useSharedTranslation } from "@/lib/i18n/hooks";
import { FileText, Pencil, Sparkles } from "lucide-react-native";
import BookmarkTextMarkdown from "./BookmarkTextMarkdown";

import { useVideoSummary } from "@karakeep/shared-react/hooks/videoSummary";
import {
  describeVideoSummaryCoverage,
  VIDEO_SUMMARY_MAX_PROMPT,
} from "@karakeep/shared/types/videoSummary";

export default function VideoSummaryAction({
  bookmarkId,
}: {
  bookmarkId: string;
}) {
  const { t } = useSharedTranslation();
  const { close } = useCommonActions();
  const { query, start } = useVideoSummary(bookmarkId);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"copied" | "copy_failed">();
  const [draft, setDraft] = useState<string>();
  const result = query.data?.result;
  const coverage =
    result?.coverage && describeVideoSummaryCoverage(result.coverage);
  const prompt = draft ?? result?.prompt ?? "";
  const pending = start.isPending || query.data?.status === "pending";
  const error =
    start.error?.message ?? query.data?.error ?? query.error?.message;
  const status = coverage
    ? coverage.missingVideo || coverage.missingAudio
      ? t("video_summary.partial")
      : t("video_summary.full_timeline", { ranges: coverage.timeline })
    : t("video_summary.ready");
  const generate = () => start.mutate({ bookmarkId, prompt });
  const onClose = () => {
    setOpen(false);
    setEditing(false);
    setCopyStatus(undefined);
  };
  const copy = async () => {
    if (!result) return;
    try {
      setCopyStatus(
        (await Clipboard.setStringAsync(result.summary))
          ? "copied"
          : "copy_failed",
      );
    } catch {
      setCopyStatus("copy_failed");
    }
  };

  return (
    <>
      <View className="gap-1 border-b border-border bg-background px-4 py-2">
        <View className="flex-row items-center gap-2">
          <View className="min-w-0 flex-1">
            <Text variant="subhead" className="font-semibold">
              {t("video_summary.title")}
            </Text>
            {(pending || result) && (
              <Text
                accessibilityLiveRegion="polite"
                variant="footnote"
                color="secondary"
              >
                {pending ? t("video_summary.pending") : status}
              </Text>
            )}
          </View>
          <Button
            variant={result ? "tonal" : "primary"}
            size="sm"
            className="min-h-11"
            accessibilityRole="button"
            disabled={!result && (pending || query.isLoading)}
            onPress={result ? () => setOpen(true) : generate}
          >
            <Text>
              {result ? t("video_summary.view_full") : t("video_summary.start")}
            </Text>
          </Button>
          <Button
            variant="plain"
            size="icon"
            className="min-h-11 min-w-11"
            accessibilityRole="button"
            accessibilityLabel={t("video_summary.edit_prompt")}
            onPress={() => {
              setEditing(true);
              setOpen(true);
            }}
          >
            <Pencil size={18} className="text-foreground" />
          </Button>
        </View>
        {error && (
          <Text
            accessibilityLiveRegion="polite"
            variant="footnote"
            className="text-destructive"
          >
            {error}
          </Text>
        )}
        {!result && !pending && (
          <Text color="secondary" variant="caption1">
            {t("video_summary.disclosure")}
          </Text>
        )}
      </View>
      <Modal visible={open} animationType="slide" onRequestClose={onClose}>
        <SafeAreaView className="flex-1 bg-background">
          <KeyboardAvoidingView
            className="flex-1"
            behavior={Platform.OS === "ios" ? "padding" : "height"}
          >
            <View className="flex-row items-center justify-between gap-2 px-4 py-2">
              <View className="flex-1">
                <Text variant="heading" accessibilityRole="header">
                  {t("video_summary.title")}
                </Text>
                {result && (
                  <Text color="secondary" variant="footnote">
                    {status}
                  </Text>
                )}
              </View>
              <Button
                variant="plain"
                size="sm"
                className="min-h-11"
                onPress={onClose}
                accessibilityRole="button"
              >
                <Text>{close}</Text>
              </Button>
            </View>
            {editing && (
              <View className="gap-2 px-4 pb-2">
                <Text variant="subhead">{t("video_summary.prompt")}</Text>
                <TextInput
                  className="max-h-24 min-h-16 rounded-lg border border-border p-3 text-foreground"
                  accessibilityLabel={t("video_summary.prompt")}
                  multiline
                  textAlignVertical="top"
                  editable={!pending}
                  maxLength={VIDEO_SUMMARY_MAX_PROMPT}
                  value={prompt}
                  onChangeText={setDraft}
                />
              </View>
            )}
            <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
              <View className="gap-3 px-4 py-2">
                {pending && (
                  <Text accessibilityLiveRegion="polite" color="secondary">
                    {t("video_summary.pending")}
                  </Text>
                )}
                {error && (
                  <Text
                    accessibilityLiveRegion="polite"
                    className="text-destructive"
                  >
                    {error}
                  </Text>
                )}
                {result && (
                  <>
                    {coverage ? (
                      <View className="gap-1">
                        {coverage.missingVideo && (
                          <Text color="secondary" variant="footnote">
                            {t("video_summary.missing_video", {
                              ranges: coverage.missingVideo,
                            })}
                          </Text>
                        )}
                        {coverage.missingAudio && (
                          <Text color="secondary" variant="footnote">
                            {t("video_summary.missing_audio", {
                              ranges: coverage.missingAudio,
                            })}
                          </Text>
                        )}
                        {coverage.sampledVideo && (
                          <Text color="secondary" variant="footnote">
                            {t("video_summary.sampled_video", {
                              ranges: coverage.sampledVideo,
                            })}
                          </Text>
                        )}
                        {coverage.noAudioTrack && (
                          <Text color="secondary" variant="footnote">
                            {t("video_summary.no_audio_track")}
                          </Text>
                        )}
                      </View>
                    ) : (
                      <Text color="secondary" variant="footnote">
                        {result.audioSeconds === null
                          ? t("video_summary.frames_only", {
                              frames: result.frameCount,
                            })
                          : t("video_summary.frames_and_audio", {
                              frames: result.frameCount,
                              seconds: Math.round(result.audioSeconds),
                            })}
                      </Text>
                    )}
                    <BookmarkTextMarkdown
                      text={result.summary}
                      allowImages={false}
                    />
                  </>
                )}
              </View>
            </ScrollView>
            <View className="gap-2 border-t border-border px-4 py-2">
              <View className="flex-row flex-wrap gap-2">
                {result && (
                  <Button
                    accessibilityRole="button"
                    variant="secondary"
                    size="sm"
                    className="min-h-11"
                    onPress={() => void copy()}
                  >
                    <FileText size={16} className="text-foreground" />
                    <Text>{t("video_summary.copy")}</Text>
                  </Button>
                )}
                <Button
                  accessibilityRole="button"
                  accessibilityState={{ expanded: editing }}
                  variant="secondary"
                  size="sm"
                  className="min-h-11"
                  onPress={() => setEditing(!editing)}
                >
                  <Pencil size={16} className="text-foreground" />
                  <Text>{t("video_summary.edit_prompt")}</Text>
                </Button>
              </View>
              {copyStatus && (
                <Text
                  accessibilityLiveRegion="polite"
                  color="secondary"
                  variant="footnote"
                >
                  {copyStatus === "copied"
                    ? t("video_summary.copied")
                    : t("video_summary.copy_failed")}
                </Text>
              )}
              <Button
                accessibilityRole="button"
                className="min-h-11"
                disabled={pending || query.isLoading}
                onPress={generate}
              >
                <Sparkles size={16} color="#fff" />
                <Text>
                  {result
                    ? t("video_summary.regenerate")
                    : t("video_summary.start")}
                </Text>
              </Button>
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </>
  );
}
