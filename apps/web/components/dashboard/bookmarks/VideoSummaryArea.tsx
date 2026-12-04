"use client";

import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/sonner";
import { Textarea } from "@/components/ui/textarea";
import { useTranslation } from "@/lib/i18n/client";
import {
  ChevronRight,
  Copy,
  FileText,
  Pencil,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { useVideoSummary } from "@karakeep/shared-react/hooks/videoSummary";
import {
  describeVideoSummaryCoverage,
  VIDEO_SUMMARY_MAX_PROMPT,
} from "@karakeep/shared/types/videoSummary";

export default function VideoSummaryArea({
  bookmarkId,
}: {
  bookmarkId: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [editingInReader, setEditingInReader] = useState(false);
  const [draft, setDraft] = useState<string>();
  const statusId = useId();
  const readerId = useId();
  const body = useRef<HTMLDivElement>(null);
  const { query, start } = useVideoSummary(bookmarkId);
  const result = query.data?.result;
  const prompt = draft ?? result?.prompt ?? "";
  const coverage =
    result?.coverage && describeVideoSummaryCoverage(result.coverage);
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
    setEditingInReader(false);
    setDraft(undefined);
  };
  const generate = () => {
    if (pending || query.isLoading || (result && !editingInReader)) return;
    start.mutate({ bookmarkId, prompt });
    cancelEditing();
  };
  const renderEditor = (id: string, visible: boolean) => (
    <div id={id} hidden={!visible} className="space-y-1.5">
      <label htmlFor={`${id}-input`} className="text-sm font-medium">
        {t("video_summary.prompt")}
      </label>
      <Textarea
        id={`${id}-input`}
        value={prompt}
        maxLength={VIDEO_SUMMARY_MAX_PROMPT}
        disabled={pending}
        onChange={(event) => setDraft(event.target.value)}
      />
    </div>
  );

  const copy = async () => {
    const text = body.current?.innerText || result?.summary;
    if (!text) return;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      } else {
        // The local test server and some self-hosted installs use LAN HTTP.
        const previous = document.activeElement;
        const field = document.createElement("textarea");
        field.value = text;
        field.setAttribute("readonly", "");
        field.style.position = "fixed";
        field.style.opacity = "0";
        body.current?.append(field);
        try {
          field.select();
          if (!document.execCommand("copy")) throw Error("Copy unavailable");
        } finally {
          field.remove();
          if (previous instanceof HTMLElement) previous.focus();
        }
      }
      toast({ description: t("video_summary.copied") });
    } catch {
      toast({
        description: t("video_summary.copy_failed"),
        variant: "destructive",
      });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (!value) cancelEditing();
      }}
    >
      <section className="flex min-w-0 flex-col gap-2">
        <DialogTrigger asChild>
          <Button
            variant="outline"
            aria-label={t("video_summary.title")}
            aria-describedby={statusId}
            className="h-auto min-h-11 w-full justify-start gap-3 px-3 py-2 text-left"
          >
            <FileText className="size-4" />
            <span className="min-w-0 flex-1 whitespace-normal">
              <span className="block">{t("video_summary.title")}</span>
              {(!query.isLoading || pending || result) && (
                <span
                  id={statusId}
                  className="block text-xs font-normal text-muted-foreground"
                >
                  {pending
                    ? pendingLabel
                    : result
                      ? status
                      : !error && t("video_summary.not_generated")}
                </span>
              )}
            </span>
            <ChevronRight className="size-4 text-muted-foreground" />
          </Button>
        </DialogTrigger>
        {error && (
          <p role="alert" className="break-words text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogContent
          sheetOnPhone
          className="sm:max-w-[800px]"
          aria-describedby={undefined}
        >
          <DialogHeader className="text-left">
            <DialogTitle>{t("video_summary.title")}</DialogTitle>
            {result && (
              <p className="text-sm text-muted-foreground">{status}</p>
            )}
            {pending && (
              <p role="status" className="text-sm text-muted-foreground">
                {pendingLabel}
              </p>
            )}
          </DialogHeader>
          <DialogBody className="space-y-4">
            {!result && !pending && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  {t("video_summary.disclosure")}
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={editingInReader}
                  aria-controls={readerId}
                  onClick={() =>
                    editingInReader ? cancelEditing() : setEditingInReader(true)
                  }
                >
                  <Pencil className="size-4" />
                  {t("video_summary.customize")}
                </Button>
              </div>
            )}
            {error && (
              <p
                role="alert"
                className="wrap-anywhere text-sm text-destructive"
              >
                {error}
              </p>
            )}
            {result && (
              <>
                {coverage ? (
                  <div className="space-y-1 text-sm text-muted-foreground">
                    {coverage.missingVideo && (
                      <p>
                        {t("video_summary.missing_video", {
                          ranges: coverage.missingVideo,
                        })}
                      </p>
                    )}
                    {coverage.missingAudio && (
                      <p>
                        {t("video_summary.missing_audio", {
                          ranges: coverage.missingAudio,
                        })}
                      </p>
                    )}
                    {coverage.sampledVideo && (
                      <p>
                        {t("video_summary.sampled_video", {
                          ranges: coverage.sampledVideo,
                        })}
                      </p>
                    )}
                    {coverage.noAudioTrack && (
                      <p>{t("video_summary.no_audio_track")}</p>
                    )}
                  </div>
                ) : (
                  <p className="text-muted-foreground">
                    {result.audioSeconds === null
                      ? t("video_summary.frames_only", {
                          frames: result.frameCount,
                        })
                      : t("video_summary.frames_and_audio", {
                          frames: result.frameCount,
                          seconds: Math.round(result.audioSeconds),
                        })}
                  </p>
                )}
                <div
                  ref={body}
                  className="wrap-anywhere prose mx-auto w-full max-w-[68ch] dark:prose-invert"
                >
                  <Markdown
                    remarkPlugins={[remarkGfm]}
                    skipHtml
                    disallowedElements={["img"]}
                  >
                    {result.summary}
                  </Markdown>
                </div>
              </>
            )}
          </DialogBody>
          {renderEditor(readerId, editingInReader)}
          <DialogFooter className="border-t pt-3">
            {result && (
              <Button size="sm" variant="outline" onClick={() => void copy()}>
                <Copy className="size-4" />
                {t("video_summary.copy")}
              </Button>
            )}
            {result && !editingInReader && (
              <Button
                size="sm"
                variant="outline"
                aria-controls={readerId}
                aria-expanded={editingInReader}
                disabled={pending || query.isLoading}
                onClick={() => setEditingInReader(true)}
              >
                <RefreshCw className="size-4" />
                {t("video_summary.regenerate")}
              </Button>
            )}
            {result && editingInReader && (
              <Button size="sm" variant="outline" onClick={cancelEditing}>
                {t("actions.cancel")}
              </Button>
            )}
            {(!result || editingInReader) && (
              <Button
                size="sm"
                disabled={pending || query.isLoading}
                onClick={generate}
              >
                <Sparkles className="size-4" />
                {result
                  ? t("video_summary.confirm_regenerate")
                  : t("video_summary.start")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </section>
    </Dialog>
  );
}
