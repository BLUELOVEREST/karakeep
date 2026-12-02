import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "../trpc";

export function useVideoSummary(bookmarkId: string, enabled = true) {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const input = { bookmarkId };
  const query = useQuery(
    api.bookmarks.videoSummary.queryOptions(input, {
      enabled,
      retry: false,
      refetchInterval: (query) =>
        query.state.data?.status === "pending" ? 3000 : false,
    }),
  );
  const start = useMutation(
    api.bookmarks.summarizeVideo.mutationOptions({
      onSettled: () =>
        queryClient.invalidateQueries({
          queryKey: api.bookmarks.videoSummary.queryKey(input),
        }),
    }),
  );
  return { query, start };
}
