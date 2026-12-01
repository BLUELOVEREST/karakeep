"use client";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useTranslation } from "@/lib/i18n/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { toast } from "sonner";

import { useTRPC } from "@karakeep/shared-react/trpc";

export default function CoolapkCommentsSection({
  bookmarkId,
}: {
  bookmarkId: string;
}) {
  const { t } = useTranslation();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const input = { bookmarkId };
  const query = api.bookmarks.coolapkComments.queryOptions(input);
  const { data, isPending, isError } = useQuery({
    ...query,
    refetchInterval: (query) => (query.state.data?.status ? 60_000 : 10_000),
  });
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: query.queryKey });
  const refresh = useMutation(
    api.bookmarks.refreshCoolapkComments.mutationOptions({
      onSuccess: async ({ refreshed }) => {
        await invalidate();
        if (!refreshed) toast.error(t("coolapk_comments.not_refreshed"));
      },
      onError: () => toast.error(t("common.something_went_wrong")),
    }),
  );
  const auto = useMutation(
    api.bookmarks.setCoolapkCommentsAuto.mutationOptions({
      onSuccess: invalidate,
      onError: () => toast.error(t("common.something_went_wrong")),
    }),
  );
  const ids = new Set(data?.items.map((item) => item.id));
  const replies = new Map<string, NonNullable<typeof data>["items"]>();
  for (const item of data?.items ?? []) {
    if (!item.parentId || item.parentId === item.id || !ids.has(item.parentId))
      continue;
    const group = replies.get(item.parentId) ?? [];
    group.push(item);
    replies.set(item.parentId, group);
  }
  const renderComment = (item: NonNullable<typeof data>["items"][number]) => (
    <>
      {item.author && <p className="text-sm font-medium">{item.author}</p>}
      <p className="whitespace-pre-wrap break-words">{item.message}</p>
      {item.links.map((link) => (
        <a
          key={link}
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="block break-all text-sm text-primary underline"
        >
          {link}
        </a>
      ))}
    </>
  );
  return (
    <section className="mx-auto mt-6 max-w-3xl border-t py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">
          {t("coolapk_comments.title")}
        </h2>
        {data && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <Switch
                checked={data.auto}
                disabled={auto.isPending || !data.configured}
                onCheckedChange={(enabled) =>
                  auto.mutate({ ...input, enabled })
                }
              />
              {t("coolapk_comments.auto")}
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refresh.isPending || !data.configured}
              onClick={() => refresh.mutate(input)}
            >
              <RotateCw
                className={refresh.isPending ? "size-4 animate-spin" : "size-4"}
              />
              {t("actions.refresh")}
            </Button>
          </div>
        )}
      </div>
      <div aria-live="polite" className="mt-2 text-sm text-muted-foreground">
        {isPending && t("coolapk_comments.loading")}
        {isError && t("common.something_went_wrong")}
        {data?.status === "failed" && <p>{t("coolapk_comments.failed")}</p>}
        {data?.status === "partial" && <p>{t("coolapk_comments.partial")}</p>}
        {data?.updatedAt && (
          <time dateTime={new Date(data.updatedAt).toISOString()}>
            {t("coolapk_comments.updated", {
              date: new Date(data.updatedAt).toLocaleString(),
            })}
          </time>
        )}
        {data && !data.items.length && data.status !== "failed" && (
          <p>{t("coolapk_comments.empty")}</p>
        )}
      </div>
      <ul className="mt-3 divide-y">
        {data?.items
          .filter(
            (item) =>
              !item.parentId ||
              item.parentId === item.id ||
              !ids.has(item.parentId),
          )
          .map((item) => (
            <li key={item.id} className="space-y-1 py-3">
              {renderComment(item)}
              {!!replies.get(item.id)?.length && (
                <ul className="ml-3 space-y-3 border-l pl-3">
                  {replies.get(item.id)?.map((reply) => (
                    <li key={reply.id}>{renderComment(reply)}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
      </ul>
    </section>
  );
}
