import { useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useCommonActions, useSharedTranslation } from "@/lib/i18n/hooks";
import { ChevronRight, FileText, Pencil, Sparkles } from "lucide-react-native";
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
  const { close, cancel } = useCommonActions();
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
  const pendingLabel = result
    ? t("video_summary.pending_with_result")
    : t("video_summary.pending");
  const cancelEditing = () => {
    setEditing(false);
    setDraft(undefined);
  };
  const generate = () => {
    if (pending || query.isLoading || (result && !editing)) return;
    Keyboard.dismiss();
    start.mutate({ bookmarkId, prompt });
    cancelEditing();
  };
  const onClose = () => {
    setOpen(false);
    cancelEditing();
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
      <View className="border-b border-border bg-background">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("video_summary.title")}
          className="min-h-11 flex-row items-center gap-3 px-4 py-2"
          onPress={() => setOpen(true)}
        >
          <FileText size={19} className="text-foreground" />
          <View className="min-w-0 flex-1">
            <Text variant="subhead" className="font-semibold">
              {t("video_summary.title")}
            </Text>
            {(!query.isLoading || pending || result) && (
              <Text
                accessibilityLiveRegion="polite"
                variant="footnote"
                color="secondary"
              >
                {pending
                  ? pendingLabel
                  : result
                    ? status
                    : !error && t("video_summary.not_generated")}
              </Text>
            )}
          </View>
          <ChevronRight size={19} className="text-muted-foreground" />
        </Pressable>
        {error && (
          <Text
            accessibilityLiveRegion="polite"
            variant="footnote"
            className="px-4 pb-2 text-destructive"
          >
            {error}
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
            {!result && !pending && (
              <View className="gap-2 px-4 pb-2">
                <Text color="secondary" variant="footnote">
                  {t("video_summary.disclosure")}
                </Text>
                <Button
                  accessibilityRole="button"
                  accessibilityState={{ expanded: editing }}
                  variant="plain"
                  size="sm"
                  className="min-h-11 self-start"
                  onPress={() => (editing ? cancelEditing() : setEditing(true))}
                >
                  <Pencil size={16} className="text-foreground" />
                  <Text>{t("video_summary.customize")}</Text>
                </Button>
              </View>
            )}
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
                    {pendingLabel}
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
                {result && !editing && (
                  <Button
                    accessibilityRole="button"
                    accessibilityState={{ expanded: editing }}
                    variant="secondary"
                    size="sm"
                    className="min-h-11"
                    disabled={pending || query.isLoading}
                    onPress={() => setEditing(true)}
                  >
                    <Pencil size={16} className="text-foreground" />
                    <Text>{t("video_summary.regenerate")}</Text>
                  </Button>
                )}
                {result && editing && (
                  <Button
                    accessibilityRole="button"
                    variant="plain"
                    size="sm"
                    className="min-h-11"
                    onPress={cancelEditing}
                  >
                    <Text>{cancel}</Text>
                  </Button>
                )}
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
              {(!result || editing) && (
                <Button
                  accessibilityRole="button"
                  className="min-h-11"
                  disabled={pending || query.isLoading}
                  onPress={generate}
                >
                  <Sparkles size={16} color="#fff" />
                  <Text>
                    {result
                      ? t("video_summary.confirm_regenerate")
                      : t("video_summary.start")}
                  </Text>
                </Button>
              )}
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </>
  );
}
