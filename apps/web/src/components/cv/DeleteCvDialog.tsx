"use client";

import { Trash2 } from "lucide-react";
import { Button, Dialog, ErrorText, IconTile, ModalActions } from "../ui";
import { useDeleteCv } from "./hooks";
import { haptic } from "@/lib/telegram";

/**
 * "Delete this CV?" Deleting hides it for good, but it still counts as made
 * (the API keeps it soft-deleted), so it never gives a CV back to the plan,
 * a pack or the free first CV.
 */
export function DeleteCvDialog({ id, title, onClose, onDeleted }: { id: string; title: string; onClose: () => void; onDeleted?: () => void }) {
  const del = useDeleteCv();
  return (
    <Dialog
      labelId="cv-delete-title"
      onClose={del.isPending ? undefined : onClose}
      icon={
        <IconTile tone="neutral">
          <Trash2 className="size-5" />
        </IconTile>
      }
      title="Delete this CV?"
      body={
        <>
          <span className="font-semibold text-text">{title}</span> will be gone for good. It still counts as one of your CVs, so deleting it doesn&apos;t give a CV back.
        </>
      }
    >
      <ModalActions>
        {del.error && <ErrorText>{del.error.message}</ErrorText>}
        <Button
          className="!bg-red-600"
          disabled={del.isPending}
          onClick={() =>
            del.mutate(id, {
              onSuccess: () => {
                haptic.success();
                onClose();
                onDeleted?.();
              },
              onError: () => haptic.error(),
            })
          }
        >
          {del.isPending ? "Deleting…" : "Delete CV"}
        </Button>
        <Button variant="secondary" disabled={del.isPending} onClick={onClose}>
          Keep it
        </Button>
      </ModalActions>
    </Dialog>
  );
}
