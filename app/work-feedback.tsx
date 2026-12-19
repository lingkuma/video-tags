import { useEffect, useState } from "react";
import type { DemoVideo } from "@/lib/demo-library";
import {
  listWorkReviews,
  setWorkNote,
  setWorkReview,
  type WorkReview,
} from "@/lib/supabase/feedback";
import { VideoFeedback } from "./video-feedback";

// The parent keys this component by account, route and video. Never issue a
// catalogue request for a private link, even if it also has a public copy.
export function WorkFeedback({
  video,
  isPrivate,
  canEditNote,
  canReview,
  onNoteChanged,
  savePrivate,
}: {
  video: DemoVideo;
  isPrivate: boolean;
  canEditNote: boolean;
  canReview: boolean;
  onNoteChanged: (id: string, note: string) => void;
  savePrivate: (video: DemoVideo) => Promise<void>;
}) {
  const [reviews, setReviews] = useState<WorkReview[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const id = video.id;
  useEffect(() => {
    if (isPrivate) return;
    let active = true;
    listWorkReviews(id).then(
      (rows) => {
        if (active) setReviews(rows);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [id, isPrivate, attempt]);

  const personal: WorkReview[] = video.privateReview
    ? [
        {
          body: video.privateReview,
          visibility: "private",
          author: "",
          mine: true,
          updatedAt: "",
        },
      ]
    : [];

  return (
    <VideoFeedback
      isPrivate={isPrivate}
      canEditNote={canEditNote}
      canReview={canReview}
      note={video.note ?? ""}
      reviews={isPrivate ? personal : (reviews ?? [])}
      loading={!isPrivate && !reviews && !failed}
      loadError={failed}
      onRetry={() => {
        setFailed(false);
        setAttempt((value) => value + 1);
      }}
      onSaveNote={async (note) => {
        if (!canEditNote) throw new Error();
        if (isPrivate) return savePrivate({ ...video, note });
        await setWorkNote(id, note);
        onNoteChanged(id, note);
      }}
      onSaveReview={async (visibility, body) => {
        if (!canReview) throw new Error();
        if (isPrivate) {
          if (visibility !== "private") throw new Error();
          return savePrivate({ ...video, privateReview: body });
        }
        await setWorkReview(id, visibility, body);
        setReviews((current) => {
          const others = (current ?? []).filter(
            (entry) => !entry.mine || entry.visibility !== visibility,
          );
          if (!body) return others;
          return [
            {
              body,
              visibility,
              mine: true,
              author: "",
              updatedAt: new Date().toISOString(),
            },
            ...others,
          ];
        });
      }}
    />
  );
}
