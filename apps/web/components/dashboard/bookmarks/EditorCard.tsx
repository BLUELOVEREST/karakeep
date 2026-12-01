import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTranslation } from "@/lib/i18n/client";
import { useBookmarkLayoutSwitch } from "@/lib/userLocalSettings/bookmarksLayout";
import { cn } from "@/lib/utils";

import BookmarkEditorForm from "./BookmarkEditorForm";

export default function EditorCard({
  className,
  showListSelector = false,
  dialog,
}: {
  className?: string;
  showListSelector?: boolean;
  dialog?: { open: boolean; onOpenChange: (open: boolean) => void };
}) {
  const { t } = useTranslation();
  const cardHeight = useBookmarkLayoutSwitch({
    grid: "h-96",
    masonry: "h-48",
    list: undefined,
    compact: undefined,
  });

  if (dialog) {
    return (
      <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("editor.new_item")}</DialogTitle>
          </DialogHeader>
          <BookmarkEditorForm
            compact
            showListSelector
            onSaved={() => dialog.onOpenChange(false)}
          />
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <BookmarkEditorForm
      className={cn(className, "rounded-xl bg-card p-4", cardHeight)}
      showHeader={true}
      showListSelector={showListSelector}
    />
  );
}
