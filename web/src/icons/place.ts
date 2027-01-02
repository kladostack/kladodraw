import { CaptureUpdateAction, convertToKladodrawElements, viewportCoordsToSceneCoords } from "@kladodraw/kladodraw";
import type { FileId, KladodrawElement } from "@kladodraw/kladodraw/element/types";
import type { BinaryFileData, KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import type { Icon } from "./icon-set";
import type { Picture } from "./shape-icon";

/** Marks a dragged icon. The icon itself stays in the page. */
export const ICON_TYPE = "application/vnd.kladodraw.icon";

const LONGEST_SIDE = 80;

const idOf = async (dataURL: string) => {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(dataURL));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("") as FileId;
};

/** The same picture always gets the same id, so copies share one file. */
export const toFile = async (dataURL: string): Promise<BinaryFileData> => ({
  id: await idOf(dataURL),
  mimeType: dataURL.slice("data:".length, dataURL.indexOf(";")) as BinaryFileData["mimeType"],
  dataURL: dataURL as BinaryFileData["dataURL"],
  created: Date.now(),
});

type ImageFields = Partial<KladodrawElement> & Pick<KladodrawElement, "x" | "y" | "width" | "height"> & Partial<Pick<Picture, "shape" | "dataURL">>;

export const newImage = (fileId: FileId, { shape, dataURL: _, customData, ...fields }: ImageFields) => {
  const data = { ...customData, ...(shape && { shapeIcon: { ...shape, file: fileId } }) };
  const [image] = convertToKladodrawElements([
    {
      ...fields,
      type: "image",
      fileId,
      status: "saved",
      ...(Object.keys(data).length && { customData: data }),
    } as any,
  ]);
  // The engine makes every new image without a stroke.
  return { ...image, ...shape?.shown };
};

/** Adds an icon as a normal image, with its center at this place. */
export const placeIcon = async (
  editor: KladodrawImperativeAPI,
  icon: Icon,
  { clientX, clientY }: { clientX: number; clientY: number },
) => {
  const appState = editor.getAppState();
  const center = viewportCoordsToSceneCoords({ clientX, clientY }, appState);
  const file = await toFile(icon.dataURL);
  // An icon made from shapes is stored in the size of a native shape.
  const scale = icon.shape ? 1 : LONGEST_SIDE / Math.max(icon.width, icon.height);
  const [width, height] = [icon.width * scale, icon.height * scale];

  editor.addFiles([file]);
  const image = newImage(file.id, {
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height,
    opacity: appState.currentItemOpacity,
    shape: icon.shape,
    customData: appState.currentItemKeepColors ? { keepColors: true } : undefined,
  });
  editor.setActiveTool({ type: "selection" });
  editor.updateScene({
    elements: [...editor.getSceneElementsIncludingDeleted(), image],
    appState: { selectedElementIds: { [image.id]: true }, selectedGroupIds: {} },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
};
