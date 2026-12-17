import {
  MAX_PLAYLISTS,
  playlistIdSchema,
  playlistNameSchema,
  type Library,
} from "./demo-library.ts";

export type PlaylistAction =
  | { type: "create"; id: string; name: string; videoId?: string }
  | { type: "rename"; id: string; name: string }
  | { type: "delete"; id: string }
  | { type: "membership"; id: string; videoId: string; checked: boolean };

export function updatePlaylist(library: Library, action: PlaylistAction) {
  const lists = library.playlists ?? [];
  const parsedId = playlistIdSchema.safeParse(action.id);
  if (!parsedId.success) return { error: "missing" } as const;
  const id = parsedId.data;
  const list = lists.find((item) => item.id === id);

  if (
    "videoId" in action &&
    action.videoId !== undefined &&
    !library.videos.some((video) => video.id === action.videoId)
  ) {
    return { error: "missing" } as const;
  }

  if (action.type === "create") {
    if (lists.length >= MAX_PLAYLISTS) return { error: "limit" } as const;
    if (list) return { error: "missing" } as const;
  } else if (!list) {
    return { error: "missing" } as const;
  } else if (action.type === "delete") {
    return {
      library: { ...library, playlists: lists.filter((item) => item !== list) },
    };
  } else if (action.type === "membership") {
    const { videoId, checked } = action;
    if (list.videoIds.includes(videoId) === checked) return { library };
    const videoIds = checked
      ? [...list.videoIds, videoId]
      : list.videoIds.filter((id) => id !== videoId);
    return {
      library: {
        ...library,
        playlists: lists.map((item) =>
          item === list ? { ...item, videoIds } : item,
        ),
      },
    };
  }

  const parsed = playlistNameSchema.safeParse(action.name);
  if (!parsed.success) return { error: "invalidName" } as const;
  const name = parsed.data;
  if (
    lists.some(
      (item) => item !== list && item.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    return { error: "duplicate" } as const;
  }
  if (name === list?.name) return { library };
  const playlists =
    action.type === "create"
      ? [
          {
            id,
            name,
            videoIds: action.videoId ? [action.videoId] : [],
          },
          ...lists,
        ]
      : lists.map((item) => (item === list ? { ...item, name } : item));
  return { library: { ...library, playlists } };
}
