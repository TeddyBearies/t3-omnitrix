import {
  type ChatAttachment,
  type DesktopOmnitrixBridge,
  type EnvironmentId,
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts";

import type {
  ComposerFileAttachment,
  ComposerImageAttachment,
  ComposerThreadTarget,
} from "../../composerDraftStore";
import { releaseAttachmentUpload, startAttachmentUpload } from "../../lib/attachmentUploadQueue";
import { randomUUID } from "../../lib/utils";
import { prepareTurnAttachments } from "../chat/chatViewSend";

/**
 * Turns the clips a notch message carries into what a turn sends: text clips join the message,
 * files become attachments the same way the composer sends them (uploaded first when the server
 * takes uploads, otherwise images inline as data URLs).
 */
export async function buildNotchTurnContent(input: {
  readonly readClips: DesktopOmnitrixBridge["readClips"];
  readonly clipIds: ReadonlyArray<string>;
  readonly text: string;
  readonly environmentId: EnvironmentId;
  readonly supportsAttachmentUploads: boolean;
  readonly draftTarget: ComposerThreadTarget;
}): Promise<{ readonly text: string; readonly attachments: ChatAttachment[] }> {
  const ids = [...new Set(input.clipIds)];
  if (ids.length === 0) return { text: input.text, attachments: [] };
  if (!input.readClips) throw new Error("Clips are unavailable.");
  const contents = await input.readClips(ids);
  if (contents.files.length + contents.texts.length !== ids.length) {
    throw new Error("Some clips are no longer available.");
  }
  if (contents.files.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
    throw new Error(`Send up to ${PROVIDER_SEND_TURN_MAX_ATTACHMENTS} files at once.`);
  }
  const text = [input.text, ...contents.texts].filter((part) => part.trim()).join("\n\n");
  const pending: Array<ComposerImageAttachment | ComposerFileAttachment> = contents.files.map(
    (clip) => {
      const file = new File([new Uint8Array(clip.data)], clip.name, { type: clip.mimeType });
      const base = {
        id: randomUUID(),
        name: clip.name,
        mimeType: clip.mimeType,
        sizeBytes: file.size,
        file,
      };
      if (isProviderSendTurnSupportedImageMimeType(clip.mimeType)) {
        if (file.size > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
          throw new Error(`${clip.name} is larger than 10 MB.`);
        }
        return { ...base, type: "image" as const, previewUrl: "" };
      }
      return { ...base, type: "file" as const };
    },
  );
  if (input.supportsAttachmentUploads) {
    for (const image of pending) startAttachmentUpload({ environmentId: input.environmentId, image });
  }
  try {
    const attachments = await prepareTurnAttachments({
      environmentId: input.environmentId,
      attachments: pending,
      usesAttachmentUploads: input.supportsAttachmentUploads,
      draftTarget: input.draftTarget,
    });
    return { text, attachments };
  } catch (error) {
    for (const image of pending) releaseAttachmentUpload(image.id);
    throw error;
  }
}
