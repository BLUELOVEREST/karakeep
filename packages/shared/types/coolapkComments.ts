import { z } from "zod";

export function isCoolapkFeedUrl(value: string) {
  try {
    const url = new URL(value);
    return (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      (url.hostname === "coolapk.com" ||
        url.hostname.endsWith(".coolapk.com")) &&
      (/^\/feed\/\d+\/?$/.test(url.pathname) ||
        /^\d+$/.test(url.searchParams.get("id") ?? ""))
    );
  } catch {
    return false;
  }
}

export const coolapkCommentSchema = z.object({
  id: z.string().regex(/^\d{1,32}$/),
  parentId: z
    .string()
    .regex(/^\d{1,32}$/)
    .nullable(),
  author: z.string().max(160),
  message: z.string().max(8000),
  links: z.array(z.url({ protocol: /^https?$/ }).max(2048)).max(30),
});

export type CoolapkComment = z.infer<typeof coolapkCommentSchema>;
