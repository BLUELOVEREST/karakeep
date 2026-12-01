import { ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import LoadingSpinner from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  X,
} from "lucide-react";

import { useBookmarkLists } from "@karakeep/shared-react/hooks/lists";
import { ZBookmarkList } from "@karakeep/shared/types/lists";
import {
  listNameFromPath,
  listTreeRowsFromPaths,
} from "@karakeep/shared/utils/listUtils";

import { getTreeListRowAction } from "./bookmarkListSelectorBehavior";

interface DataProps {
  isPending: boolean;
  allPaths?: ZBookmarkList[][];
}

interface ListSelectorComponentProps extends DataProps {
  onSelect: (value: string) => void;
  isItemSelected: (id: string) => boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
  displayMode?: "flat" | "tree";
  selectedIds?: string[];
}

interface SingleSelectionProps {
  value?: string | null;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  multiSelect?: false;
  disabled?: boolean;
  displayMode?: "flat" | "tree";
}

interface MultiSelectionProps {
  value: string[] | null;
  onChange: (value: string[]) => void;
  multiSelect: true;
  placeholder?: string;
  className?: string;
  displayMode?: "flat" | "tree";
}

interface SelectionProps {
  hideSubtreeOf?: string;
  hideBookmarkIds?: string[];
  ownedOnly?: boolean;
  listTypes?: ZBookmarkList["type"][];
  disabled?: boolean;
  displayMode?: "flat" | "tree";
}

type BookmarkListSelectorProps = SelectionProps &
  (SingleSelectionProps | MultiSelectionProps);

function ListSelectorComponent({
  onSelect,
  children,
  isItemSelected,
  open,
  setOpen,
  isPending,
  allPaths,
  disabled,
  displayMode = "flat",
  selectedIds = [],
}: ListSelectorComponentProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [searchValue, setSearchValue] = useState("");

  useEffect(() => {
    if (displayMode !== "tree" || !open) {
      return;
    }
    const expanded = new Set(expandedIds);
    allPaths
      ?.filter((path) => selectedIds.includes(path[path.length - 1].id))
      .forEach((path) => {
        path.slice(0, -1).forEach((ancestor) => expanded.add(ancestor.id));
      });
    setExpandedIds(expanded);
    // Only run when the popover opens or the current selection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayMode, open, selectedIds.join(","), allPaths]);

  if (isPending) {
    return <LoadingSpinner />;
  }

  const isTree = displayMode === "tree";
  const rows = isTree
    ? listTreeRowsFromPaths(allPaths ?? [], expandedIds, searchValue)
    : undefined;
  const toggleExpanded = (id: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <Popover
      open={disabled ? false : open}
      onOpenChange={(nextOpen) => {
        if (!disabled) {
          setOpen(nextOpen);
          if (!nextOpen) {
            setSearchValue("");
          }
        }
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        className="w-[--radix-popover-trigger-width] p-0"
        onWheel={(e) => e.stopPropagation()}
      >
        <Command>
          <CommandInput
            placeholder="Search lists..."
            value={searchValue}
            onValueChange={setSearchValue}
          />
          {isTree && (
            <p className="border-b px-3 py-2 text-xs text-muted-foreground">
              Select a list name to save there. Use arrows to expand nested
              lists.
            </p>
          )}
          <CommandList>
            <CommandEmpty>
              {allPaths && allPaths.length === 0
                ? "You don't currently have any lists."
                : "No lists found."}
            </CommandEmpty>
            <CommandGroup className="max-h-60 overflow-y-auto">
              {isTree
                ? rows?.map((row) => {
                    const isExpanded = expandedIds.has(row.id);
                    return (
                      <CommandItem
                        key={row.id}
                        value={row.id}
                        keywords={[row.item.name, row.item.icon, row.label]}
                        onSelect={(value) => {
                          if (
                            getTreeListRowAction({
                              trigger: "row",
                              hasChildren: row.hasChildren,
                            }) === "toggle"
                          ) {
                            toggleExpanded(row.id);
                            return;
                          }
                          onSelect(value);
                        }}
                        className="cursor-pointer"
                      >
                        <Check
                          className={cn(
                            "h-4 w-4",
                            isItemSelected(row.id)
                              ? "opacity-100"
                              : "opacity-0",
                          )}
                        />
                        <button
                          type="button"
                          aria-label={
                            isExpanded
                              ? `Collapse ${row.item.name}`
                              : `Expand ${row.item.name}`
                          }
                          className={cn(
                            "flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground",
                            !row.hasChildren && "pointer-events-none opacity-0",
                          )}
                          style={{ marginLeft: `${row.depth * 1}rem` }}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (
                              getTreeListRowAction({
                                trigger: "expand",
                                hasChildren: row.hasChildren,
                              }) === "toggle"
                            ) {
                              toggleExpanded(row.id);
                            }
                          }}
                        >
                          {isExpanded ? (
                            <ChevronDown className="size-4" />
                          ) : (
                            <ChevronRight className="size-4" />
                          )}
                        </button>
                        <span className="min-w-0 flex-1 truncate">
                          {searchValue.trim()
                            ? row.label
                            : `${row.item.icon} ${row.item.name}`}
                        </span>
                      </CommandItem>
                    );
                  })
                : allPaths?.map((path) => {
                    const l = path[path.length - 1];
                    const name = listNameFromPath(path);
                    return (
                      <CommandItem
                        key={l.id}
                        value={l.id}
                        keywords={[l.name, l.icon]}
                        onSelect={onSelect}
                        className="cursor-pointer"
                      >
                        <Check
                          className={cn(
                            "mr-2 h-4 w-4",
                            isItemSelected(l.id) ? "opacity-100" : "opacity-0",
                          )}
                        />
                        {name}
                      </CommandItem>
                    );
                  })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function BookmarkListSingleSelector({
  placeholder = "Select a list",
  className,
  onChange,
  value,
  isPending,
  allPaths,
  disabled,
  displayMode,
}: SingleSelectionProps & DataProps) {
  const [open, setOpen] = useState(false);
  const onSelect = (currentValue: string) => {
    onChange(currentValue);
    setOpen(false);
  };

  const isItemSelected = (id: string) => id === value;

  // Find the selected list's display name
  const selectedListPath = allPaths?.find(
    (path) => path[path.length - 1].id === value,
  );
  const selectedListName = selectedListPath
    ? listNameFromPath(selectedListPath)
    : null;
  return (
    <ListSelectorComponent
      onSelect={onSelect}
      open={open}
      isItemSelected={isItemSelected}
      setOpen={setOpen}
      isPending={isPending}
      allPaths={allPaths}
      disabled={disabled}
      displayMode={displayMode}
      selectedIds={value ? [value] : []}
    >
      <Button
        variant="outline"
        role="combobox"
        aria-expanded={open}
        className={cn("w-full min-w-0 justify-between", className)}
        disabled={disabled}
      >
        <span className="truncate">{selectedListName || placeholder}</span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
      </Button>
    </ListSelectorComponent>
  );
}

function BookmarkListMultiSelector({
  placeholder = "Select lists",
  onChange,
  value,
  isPending,
  allPaths,
  className,
  disabled,
  displayMode,
}: MultiSelectionProps & DataProps & { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const onSelect = (currentValue: string) => {
    if (disabled) {
      return;
    }
    const newValue = value?.includes(currentValue)
      ? value.filter((id) => id !== currentValue)
      : [...(value ?? []), currentValue];
    onChange(newValue);
  };
  const removeSelection = (removedId?: string) => {
    if (!disabled && value && removedId) {
      onChange(value.filter((id) => id !== removedId));
    }
  };

  const isItemSelected = (id: string) => !!value?.includes(id);

  const selectedListsPaths = allPaths?.filter((path) =>
    value?.includes(path[path.length - 1].id),
  );
  return (
    <ListSelectorComponent
      onSelect={onSelect}
      open={open}
      isItemSelected={isItemSelected}
      setOpen={setOpen}
      isPending={isPending}
      allPaths={allPaths}
      disabled={disabled}
      displayMode={displayMode}
      selectedIds={value ?? []}
    >
      <div
        role="combobox"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-expanded={disabled ? false : open}
        className={cn(
          "relative flex min-h-10 w-full cursor-pointer flex-wrap items-center gap-2 rounded-md border border-input bg-background px-3 py-1 text-sm transition-[color,box-shadow] focus-visible:border-ring focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30",
          disabled && "cursor-not-allowed opacity-50",
          className,
        )}
        onKeyDown={(e) => {
          if (disabled) {
            return;
          }
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((prev) => !prev);
          }
        }}
      >
        {selectedListsPaths && selectedListsPaths.length > 0 ? (
          <>
            {selectedListsPaths.map((path) => {
              const listName = listNameFromPath(path);
              const listId = path.at(-1)?.id;
              return (
                <div
                  key={listId}
                  className="flex min-h-7 space-x-1 rounded bg-accent px-2 dark:bg-input"
                >
                  <div className="m-auto flex gap-2">
                    {listName}
                    <button
                      type="button"
                      disabled={disabled}
                      className="cursor-pointer rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeSelection(listId);
                      }}
                    >
                      <X className="h-3 w-3" />
                      <span className="sr-only">Remove {listName}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </>
        ) : (
          placeholder
        )}
      </div>
    </ListSelectorComponent>
  );
}
export function BookmarkListSelector(props: BookmarkListSelectorProps) {
  const { data, isPending } = useBookmarkLists();
  const {
    hideSubtreeOf,
    hideBookmarkIds = [],
    ownedOnly = false,
    listTypes = ["manual", "smart"],
    ...selectorProps
  } = props;
  let { allPaths } = data ?? {};
  allPaths = allPaths?.filter((path) => {
    const lastItem = path[path.length - 1];
    if (hideBookmarkIds.includes(lastItem.id)) {
      return false;
    }
    if (!listTypes.includes(lastItem.type)) {
      return false;
    }
    // Hide lists where user is a viewer (can't add/remove bookmarks)
    if (lastItem.userRole === "viewer") {
      return false;
    }
    if (ownedOnly && lastItem.userRole !== "owner") {
      return false;
    }
    if (!hideSubtreeOf) {
      return true;
    }
    return !path.map((p) => p.id).includes(hideSubtreeOf);
  });

  return selectorProps.multiSelect ? (
    <BookmarkListMultiSelector
      {...selectorProps}
      isPending={isPending}
      allPaths={allPaths}
    />
  ) : (
    <BookmarkListSingleSelector
      {...selectorProps}
      isPending={isPending}
      allPaths={allPaths}
    />
  );
}
