import React, { useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { Link, router, Stack, useLocalSearchParams } from "expo-router";
import {
  byListPathName,
  ListPicker,
  listPathToPickerOption,
} from "@/components/lists/list-picker";
import { RowSeparator } from "@/components/ui/GroupedList";
import { Text } from "@/components/ui/Text";
import QueryPageState from "@/components/QueryPageState";
import { HeaderTextButton } from "@/components/ui/SheetHeader";
import { useToast } from "@/components/ui/Toast";
import { useCommonStrings, useTranslation } from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronRight, Plus } from "lucide-react-native";
import { useHeaderHeight } from "expo-router/react-navigation";

import type { ZBookmarkList } from "@karakeep/shared/types/lists";
import {
  filterAssignableListPaths,
  listTreeRowsFromPaths,
} from "@karakeep/shared/utils/listUtils";
import {
  useAddBookmarkToList,
  useBookmarkLists,
  useRemoveBookmarkFromList,
} from "@karakeep/shared-react/hooks/lists";
import { useTRPC } from "@karakeep/shared-react/trpc";

const ListPickerPage = () => {
  const headerHeight = useHeaderHeight();
  const api = useTRPC();
  const { slug: bookmarkId } = useLocalSearchParams();
  const { colors } = useColorScheme();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const { t } = useTranslation();
  const strings = useCommonStrings();

  if (typeof bookmarkId !== "string") {
    throw new Error("Unexpected param type");
  }

  const { toast } = useToast();
  const onError = () => {
    toast({
      message: strings.somethingWentWrong,
      variant: "destructive",
      showProgress: false,
    });
  };

  const {
    data: existingLists,
    error: existingListsError,
    refetch: refetchExistingLists,
  } = useQuery(
    api.lists.getListsOfBookmark.queryOptions(
      { bookmarkId },
      {
        select: (data: { lists: ZBookmarkList[] }) =>
          new Set(data.lists.map((l) => l.id)),
      },
    ),
  );

  const { data, error: listsError, refetch: refetchLists } = useBookmarkLists();

  const {
    mutate: addToList,
    isPending: isAddingToList,
    variables: addVariables,
  } = useAddBookmarkToList({
    onError,
  });

  const {
    mutate: removeToList,
    isPending: isRemovingFromList,
    variables: removeVariables,
  } = useRemoveBookmarkFromList({
    onError,
  });

  const toggleList = (listId: string) => {
    if (!existingLists) return;
    if (existingLists.has(listId)) {
      removeToList({ bookmarkId, listId });
    } else {
      addToList({ bookmarkId, listId });
    }
  };

  const isListLoading = (listId: string) => {
    return (
      (isAddingToList && addVariables?.listId === listId) ||
      (isRemovingFromList && removeVariables?.listId === listId)
    );
  };

  const rows = useMemo(() => {
    if (!data?.allPaths) {
      return undefined;
    }
    return listTreeRowsFromPaths(
      filterAssignableListPaths(data.allPaths),
      expandedIds,
    );
  }, [data?.allPaths, expandedIds]);
  const [search, setSearch] = useState("");
  const options = filterAssignableListPaths(data?.allPaths ?? [])
    .sort(byListPathName)
    .map((path) => {
      const option = listPathToPickerOption(path);
      return {
        ...option,
        state: isListLoading(option.id)
          ? ("loading" as const)
          : existingLists?.has(option.id)
            ? ("selected" as const)
            : undefined,
      };
    });

  const toggleExpanded = (listId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(listId)) {
        next.delete(listId);
      } else {
        next.add(listId);
      }
      return next;
    });
  };

  const needle = search.trim().toLowerCase();
  const matchingOptions = needle
    ? options.filter((option) => option.label.toLowerCase().includes(needle))
    : options;
  // Lists it's already in come first, in the order they had when the sheet
  // opened: rows that jump on tap would move out from under your finger.
  const openingAttached = useRef<Set<string> | null>(null);
  if (existingLists && !openingAttached.current) {
    openingAttached.current = new Set(existingLists);
  }
  const orderedOptions = [
    ...matchingOptions.filter((o) => openingAttached.current?.has(o.id)),
    ...matchingOptions.filter((o) => !openingAttached.current?.has(o.id)),
  ];

  if (!existingLists || !data) {
    return (
      <QueryPageState
        error={existingListsError ?? listsError}
        onRetry={() => {
          void refetchExistingLists();
          void refetchLists();
        }}
      />
    );
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          headerTransparent: false,
          headerTitle: t("headers.manage_lists"),
          headerSearchBarOptions: {
            placeholder: t("lists.search_lists_placeholder"),
            onChangeText: (event) => setSearch(event.nativeEvent.text),
            autoCapitalize: "none",
            hideWhenScrolling: false,
          },
          headerLeft: () => (
            <Link href="/dashboard/lists/new" asChild>
              <Pressable
                accessibilityLabel={t("lists_tab.new_list")}
                accessibilityRole="button"
                hitSlop={8}
                className="px-2"
              >
                <Plus size={22} color={colors.primary} strokeWidth={2.5} />
              </Pressable>
            </Link>
          ),
          headerRight: () => (
            <HeaderTextButton
              label={t("actions.done")}
              emphasized
              onPress={() => router.back()}
            />
          ),
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          padding: 16,
          gap: 20,
          paddingBottom: 40 + headerHeight,
        }}
        className="flex-1"
      >
        {needle ? (
          <ListPicker
            options={orderedOptions}
            onSelect={toggleList}
            emptyMessage={
              needle
                ? t("manage_lists.no_matching")
                : t("manage_lists.no_lists")
            }
          />
        ) : rows && rows.length > 0 ? (
          <View
            className="overflow-hidden rounded-xl bg-card"
            style={{ borderCurve: "continuous" }}
          >
            {rows.map((row, index) => {
              const listId = row.id;
              const isLoading = isListLoading(listId);
              const isChecked = existingLists?.has(listId);
              const isExpanded = expandedIds.has(listId);

              return (
                <React.Fragment key={listId}>
                  {index > 0 && <RowSeparator />}
                  <Pressable
                    onPress={() => !isLoading && toggleList(listId)}
                    disabled={isLoading}
                    className="flex-row items-center justify-between py-3 pr-4 active:opacity-70"
                    style={{ paddingLeft: 16 + row.depth * 18 }}
                  >
                    <View className="min-w-0 flex-1 flex-row items-center gap-3">
                      <Pressable
                        disabled={!row.hasChildren}
                        onPress={(event) => {
                          event.stopPropagation();
                          toggleExpanded(listId);
                        }}
                        className="h-7 w-7 items-center justify-center"
                      >
                        {row.hasChildren ? (
                          isExpanded ? (
                            <ChevronDown size={18} color={colors.grey} />
                          ) : (
                            <ChevronRight size={18} color={colors.grey} />
                          )
                        ) : (
                          <View className="h-7 w-7" />
                        )}
                      </Pressable>
                      <Text className="min-w-0 flex-1 pr-3" numberOfLines={1}>
                        {row.item.icon} {row.item.name}
                      </Text>
                    </View>
                    {isLoading ? (
                      <ActivityIndicator size="small" />
                    ) : isChecked ? (
                      <Check
                        size={20}
                        color={colors.primary}
                        strokeWidth={2.5}
                      />
                    ) : null}
                  </Pressable>
                </React.Fragment>
              );
            })}
          </View>
        ) : (
          <View className="items-center py-12">
            <Text color="tertiary">No lists available</Text>
          </View>
        )}
      </ScrollView>
    </>
  );
};

export default ListPickerPage;
