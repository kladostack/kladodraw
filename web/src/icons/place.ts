import { CaptureUpdateAction, convertToKladodrawElements, viewportCoordsToSceneCoords } from "@kladodraw/kladodraw";
import type { FileId } from "@kladodraw/kladodraw/element/types";
import type { BinaryFileData, KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import type { Icon } from "./icon-set";

/** Marks a dragged icon. The icon itself stays in the page. */
export const ICON_TYPE = "application/vnd.kladodraw.icon";

const LONGEST_SIDE = 80;

const idOf = async (dataURL: string) => {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(dataURL));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("") as FileId;
};

/** Adds an icon as a normal image, with its center where it was dropped. */
export const placeIcon = async (
  editor: KladodrawImperativeAPI,
  icon: Icon,
  { clientX, clientY }: { clientX: number; clientY: number },
) => {
  const appState = editor.getAppState();
  const center = viewportCoordsToSceneCoords({ clientX, clientY }, appState);
  const fileId = await idOf(icon.dataURL);
  const scale = LONGEST_SIDE / Math.max(icon.width, icon.height);
  const [width, height] = [icon.width * scale, icon.height * scale];

  const mimeType = icon.dataURL.slice("data:".length, icon.dataURL.indexOf(";")) as BinaryFileData["mimeType"];
  editor.addFiles([{ id: fileId, mimeType, dataURL: icon.dataURL as BinaryFileData["dataURL"], created: Date.now() }]);
  const [image] = convertToKladodrawElements([
    {
      type: "image",
      fileId,
      status: "saved",
      x: center.x - width / 2,
      y: center.y - height / 2,
      width,
      height,
      opacity: appState.currentItemOpacity,
      ...(appState.currentItemKeepColors ? { customData: { keepColors: true } } : {}),
    },
  ]);
  editor.setActiveTool({ type: "selection" });
  editor.updateScene({
    elements: [...editor.getSceneElementsIncludingDeleted(), image],
    appState: { selectedElementIds: { [image.id]: true }, selectedGroupIds: {} },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
};
