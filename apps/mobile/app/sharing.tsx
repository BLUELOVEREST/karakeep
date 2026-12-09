import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Platform, Pressable, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useFocusEffect, useRouter } from "expo-router";
import { useShareIntentContext } from "expo-share-intent";
import { Check, Clock } from "lucide-react-native";
import ErrorAnimation from "@/components/sharing/ErrorAnimation";
import LoadingAnimation from "@/components/sharing/LoadingAnimation";
import SuccessAnimation from "@/components/sharing/SuccessAnimation";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { getBookmarkDisplayTitle } from "@/lib/bookmarkDisplay";
import { useTranslation } from "@/lib/i18n/hooks";
import {
  isKnownUnreachable,
  isUnreachableError,
  queuePendingBookmark,
} from "@/lib/pendingBookmarks";
import type { PendingBookmarkInput } from "@/lib/pendingBookmarks";
import useAppSettings, { useSettings } from "@/lib/settings";
import { useUploadAsset } from "@/lib/upload";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useColorScheme } from "nativewind";
import { z } from "zod";

import { useTRPC } from "@karakeep/shared-react/trpc";
import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";

type Mode =
  | { type: "idle" }
  | { type: "success" | "alreadyExists"; bookmarkId: string; title: string }
  // Kept on the device until the server can be reached.
  | { type: "queued" }
  | { type: "error"; message: string };

function SaveBookmark({ setMode }: { setMode: (mode: Mode) => void }) {
  const api = useTRPC();
  const queryClient = useQueryClient();

  // They've found the share sheet, so the home tip has nothing left to say.
  // A slow save can finish after people have moved on and changed settings or
  // signed out, so write against the store as it is now.
  const markShareSheetTipSeen = () => {
    const current = useSettings.getState();
    if (!current.settings.settings.shareSheetTipSeen) {
      void current.setSettings({
        ...current.settings.settings,
        shareSheetTipSeen: true,
      });
    }
  };

  const onSaved = (d: ZBookmark & { alreadyExists: boolean }) => {
    queryClient.invalidateQueries(api.bookmarks.getBookmarks.pathFilter());
    markShareSheetTipSeen();
    setMode({
      type: d.alreadyExists ? "alreadyExists" : "success",
      bookmarkId: d.id,
      title: getBookmarkDisplayTitle(d),
    });
  };

  const { hasShareIntent, shareIntent, resetShareIntent } =
    useShareIntentContext();
  const { settings, isLoading } = useAppSettings();
  const connectionStatus = useConnectionStatus();
  const queue = (input: PendingBookmarkInput) => {
    queuePendingBookmark(settings, input);
    markShareSheetTipSeen();
    setMode({ type: "queued" });
  };
  // The server only takes web links, so anything else would be dropped when
  // the queue is sent, and signed out there's no account to send it to. Let
  // those fail as before instead.
  const canQueue = (input: PendingBookmarkInput) =>
    !!settings.apiKey &&
    (input.type === "text" || /^https?:\/\//i.test(input.url));
  const save = (input: PendingBookmarkInput) => {
    if (isKnownUnreachable(connectionStatus) && canQueue(input)) {
      queue(input);
    } else if (input.type === "link") {
      mutate({ type: BookmarkTypes.LINK, url: input.url, source: "mobile" });
    } else {
      mutate({ type: BookmarkTypes.TEXT, text: input.text, source: "mobile" });
    }
  };
  const { uploadAsset } = useUploadAsset(settings, {
    onSuccess: onSaved,
    onError: (message) => {
      setMode({ type: "error", message });
    },
  });

  useEffect(() => {
    if (isLoading) {
      return;
    }
    if (!isPending && shareIntent.webUrl) {
      save({ type: "link", url: shareIntent.webUrl });
    } else if (!isPending && shareIntent?.text) {
      const val = z.string().url();
      // This is a URL, else treated as text
      save(
        val.safeParse(shareIntent.text).success
          ? { type: "link", url: shareIntent.text }
          : { type: "text", text: shareIntent.text },
      );
    } else if (!isPending && shareIntent?.files) {
      uploadAsset({
        type: shareIntent.files[0].mimeType,
        name: shareIntent.files[0].fileName ?? "",
        uri: shareIntent.files[0].path,
      });
    }
    if (hasShareIntent) {
      resetShareIntent();
    }
  }, [isLoading]);

  const { mutate, isPending } = useMutation(
    api.bookmarks.createBookmark.mutationOptions({
      onSuccess: onSaved,
      onError: (error, variables) => {
        const input: PendingBookmarkInput | undefined =
          variables.type === BookmarkTypes.LINK &&
          typeof variables.url === "string"
            ? { type: "link", url: variables.url }
            : variables.type === BookmarkTypes.TEXT
              ? { type: "text", text: variables.text }
              : undefined;
        if (input && isUnreachableError(error) && canQueue(input)) {
          queue(input);
        } else {
          setMode({ type: "error", message: error.message });
        }
      },
    }),
  );

  return null;
}

// Saving normally settles in well under a second. If we're still idle after
// this long the save is wedged -- an empty share intent leaves nothing to
// mutate, and a request against an unreachable server can hang far longer --
// so offer a way out rather than an indefinite spinner.
const IDLE_ESCAPE_HATCH_MS = 5000;

export default function Sharing() {
  const router = useRouter();
  const { t } = useTranslation();
  const { colorScheme } = useColorScheme();
  const isAndroid = Platform.OS === "android";
  const [mode, setMode] = useState<Mode>({ type: "idle" });
  const [showIdleEscapeHatch, setShowIdleEscapeHatch] = useState(false);
  const hasResult =
    mode.type === "success" ||
    mode.type === "alreadyExists" ||
    mode.type === "queued";

  const autoCloseTimeoutId = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (mode.type !== "idle") {
      setShowIdleEscapeHatch(false);
      return;
    }
    const timeoutId = setTimeout(
      () => setShowIdleEscapeHatch(true),
      IDLE_ESCAPE_HATCH_MS,
    );
    return () => clearTimeout(timeoutId);
  }, [mode.type]);

  // Android waits for an explicit action; keep the existing flow elsewhere.
  useEffect(() => {
    if (mode.type === "idle" || isAndroid) {
      return;
    }

    autoCloseTimeoutId.current = setTimeout(
      () => {
        router.replace("/dashboard/(home)");
      },
      mode.type === "error" ? 3000 : 2500,
    );

    return () => {
      if (autoCloseTimeoutId.current) {
        clearTimeout(autoCloseTimeoutId.current);
      }
    };
  }, [isAndroid, mode.type, router]);

  const handleManage = () => {
    if (mode.type === "success" || mode.type === "alreadyExists") {
      router.replace(`/dashboard/bookmarks/${mode.bookmarkId}/info`);
      if (autoCloseTimeoutId.current) {
        clearTimeout(autoCloseTimeoutId.current);
      }
    }
  };

  const handleDismiss = useCallback(() => {
    if (autoCloseTimeoutId.current) {
      clearTimeout(autoCloseTimeoutId.current);
    }
    if (isAndroid && router.canGoBack()) {
      router.back();
    } else {
      router.replace("/dashboard/(home)");
    }
  }, [isAndroid, router]);

  const handleReturnToApp = useCallback(() => {
    handleDismiss();
    BackHandler.exitApp();
  }, [handleDismiss]);

  useFocusEffect(
    useCallback(() => {
      if (!isAndroid || !hasResult) {
        return;
      }
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          handleReturnToApp();
          return true;
        },
      );
      return () => subscription.remove();
    }, [handleReturnToApp, hasResult, isAndroid]),
  );

  if (isAndroid && hasResult) {
    const isQueued = mode.type === "queued";
    const StatusIcon = isQueued ? Clock : Check;
    return (
      <View className="flex-1 items-center justify-center bg-black/60 px-5">
        <Animated.View
          entering={FadeIn.duration(200)}
          accessibilityViewIsModal
          className="w-full max-w-[320px] gap-4 rounded-lg border border-border bg-white p-5 dark:bg-zinc-900"
        >
          <View className="items-center gap-2">
            <View className="size-9 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-950">
              <StatusIcon
                size={20}
                color={colorScheme === "dark" ? "#fcd34d" : "#92400e"}
              />
            </View>
            <Text
              accessibilityRole="header"
              accessibilityLiveRegion="polite"
              className="text-center text-lg font-semibold text-foreground"
            >
              {isQueued
                ? t("sharing.dialog_queued")
                : mode.type === "alreadyExists"
                  ? t("sharing.dialog_existing")
                  : t("sharing.dialog_saved")}
            </Text>
            <Text
              numberOfLines={isQueued ? undefined : 1}
              className="text-center text-sm text-muted-foreground"
            >
              {isQueued ? t("sharing.queued_subtitle") : mode.title}
            </Text>
          </View>
          <View className="flex-row gap-2">
            <Button
              accessibilityRole="button"
              androidRootClassName="flex-1 rounded-lg"
              className="min-h-12 bg-amber-100 px-2 py-2 dark:bg-amber-950"
              size="none"
              variant="tonal"
              onPress={handleReturnToApp}
            >
              <Text className="shrink text-center text-sm text-amber-900 dark:text-amber-200">
                {t("sharing.return_to_app")}
              </Text>
            </Button>
            <Button
              accessibilityRole="button"
              androidRootClassName="flex-1 rounded-lg"
              className="min-h-12 rounded-lg border-0 bg-muted px-2 py-2"
              size="none"
              variant="secondary"
              onPress={isQueued ? handleDismiss : handleManage}
            >
              <Text className="shrink text-center text-sm">
                {t("sharing.stay_in_karakeep")}
              </Text>
            </Button>
          </View>
        </Animated.View>
      </View>
    );
  }

  return (
    <View className="flex-1 items-center justify-center bg-background">
      {/* Hidden component that handles the save logic */}
      {mode.type === "idle" && <SaveBookmark setMode={setMode} />}

      {/* Loading State */}
      {mode.type === "idle" && (
        <View className="items-center gap-6">
          <LoadingAnimation />
          {showIdleEscapeHatch && (
            <Animated.View
              entering={FadeIn.duration(200)}
              className="items-center gap-2"
            >
              <Text variant="body" className="text-muted-foreground">
                {t("sharing.still_saving")}
              </Text>
              <Pressable
                onPress={handleDismiss}
                className="px-4 py-2 active:opacity-60"
              >
                <Text className="text-muted-foreground">
                  {t("sharing.dismiss")}
                </Text>
              </Pressable>
            </Animated.View>
          )}
        </View>
      )}

      {/* Success State */}
      {(mode.type === "success" ||
        mode.type === "alreadyExists" ||
        mode.type === "queued") && (
        <Animated.View
          entering={FadeIn.duration(200)}
          className="items-center gap-6"
        >
          <SuccessAnimation />

          <Animated.View
            entering={FadeIn.delay(400).duration(300)}
            className="items-center gap-2"
          >
            <Text variant="title1" className="font-semibold text-foreground">
              {mode.type === "queued"
                ? t("sharing.queued_title")
                : mode.type === "alreadyExists"
                  ? t("sharing.saved_existing")
                  : t("sharing.saved_new")}
            </Text>
            <Text
              variant="body"
              className="px-8 text-center text-muted-foreground"
            >
              {mode.type === "queued"
                ? t("sharing.queued_subtitle")
                : t("sharing.saved_subtitle")}
            </Text>
          </Animated.View>

          <Animated.View
            entering={FadeIn.delay(600).duration(300)}
            className="items-center gap-3 pt-2"
          >
            {mode.type !== "queued" && (
              <Button onPress={handleManage} variant="primary" size="lg">
                <Text className="font-medium text-primary-foreground">
                  {t("sharing.manage")}
                </Text>
              </Button>
            )}
            <Pressable
              onPress={handleDismiss}
              className="px-4 py-2 active:opacity-60"
            >
              <Text className="text-muted-foreground">
                {t("sharing.dismiss")}
              </Text>
            </Pressable>
          </Animated.View>
        </Animated.View>
      )}

      {/* Error State */}
      {mode.type === "error" && (
        <Animated.View
          entering={FadeIn.duration(200)}
          className="items-center gap-6"
        >
          <ErrorAnimation />

          <Animated.View
            entering={FadeIn.delay(300).duration(300)}
            className="items-center gap-2"
          >
            <Text variant="title1" className="font-semibold text-foreground">
              {t("sharing.error_title")}
            </Text>
            <Text variant="body" className="text-muted-foreground">
              {mode.message}
            </Text>
          </Animated.View>

          <Animated.View
            entering={FadeIn.delay(500).duration(300)}
            className="items-center gap-3 pt-2"
          >
            <Pressable
              onPress={handleDismiss}
              className="px-4 py-2 active:opacity-60"
            >
              <Text className="text-muted-foreground">
                {t("sharing.dismiss")}
              </Text>
            </Pressable>
          </Animated.View>
        </Animated.View>
      )}
    </View>
  );
}
