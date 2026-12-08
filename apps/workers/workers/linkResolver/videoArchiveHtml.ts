function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildVideoArchiveHtml({
  title,
  author,
  description,
  coverPath,
  videoPath,
}: {
  title: string | null;
  author: string | null;
  description?: string | null;
  coverPath?: string | null;
  videoPath?: string | null;
}) {
  // Retain the existing video class for older mobile readers.
  const html: string[] = [
    '<article class="resolver-video-archive">',
    "<style>.resolver-video-archive{max-width:760px;margin:0 auto}.douyin-video{margin:0 0 24px}.douyin-video video{display:block;width:100%;max-height:80vh;border-radius:12px;background:#000}.resolver-video-meta{color:inherit;font-size:14px}</style>",
  ];
  if (title) html.push(`<h1>${escapeHtml(title)}</h1>`);
  if (author)
    html.push(`<p class="resolver-video-meta">${escapeHtml(author)}</p>`);
  if (videoPath) {
    const poster = coverPath ? ` poster="${escapeHtml(coverPath)}"` : "";
    html.push(
      `<figure class="douyin-video"><video src="${escapeHtml(videoPath)}"${poster} controls preload="metadata" playsinline></video></figure>`,
    );
  } else if (coverPath) {
    html.push(
      `<figure><img src="${escapeHtml(coverPath)}" alt="${escapeHtml(title ?? "")}"></figure>`,
    );
  }
  if (description)
    html.push(`<p>${escapeHtml(description).replace(/\r?\n/g, "<br>")}</p>`);
  html.push("</article>");
  return html.join("");
}
