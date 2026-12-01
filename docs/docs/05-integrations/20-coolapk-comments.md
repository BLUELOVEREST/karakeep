---
title: Coolapk comments
---

Coolapk bookmarks save a comment snapshot separately from the main post.
Open the bookmark's Web Reader View to see the archived comments and links.
Older bookmarks can use the comment section's Refresh button to take their
first snapshot. Links are saved as references, not as separate bookmarks.

Auto-refresh is off by default. Enable it in the comment section for an
individual bookmark to check roughly every six hours. The admin maintenance
worker must be enabled. Refreshing comments does not recrawl the post or
download its media. Existing comments are updated by ID; missing comments
are not removed. An unsuccessful refresh does not replace the old snapshot.

Deploy a Coolapk resolver that supports `POST /api/coolapk/comments` alongside
this Karakeep version. The API may limit access to the full thread; in that
case public hot comments, their inline replies, and comments embedded in the
post detail are saved when available and marked partial. Older comments are
only updated if encountered in the bounded
fetch window. Each bookmark retains at most 1,000 comments.
