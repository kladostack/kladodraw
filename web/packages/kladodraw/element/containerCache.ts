import type { KladodrawTextContainer } from "./types";

export const originalContainerCache: {
  [id: KladodrawTextContainer["id"]]:
    | {
        height: KladodrawTextContainer["height"];
      }
    | undefined;
} = {};

export const updateOriginalContainerCache = (
  id: KladodrawTextContainer["id"],
  height: KladodrawTextContainer["height"],
) => {
  const data =
    originalContainerCache[id] || (originalContainerCache[id] = { height });
  data.height = height;
  return data;
};

export const resetOriginalContainerCache = (
  id: KladodrawTextContainer["id"],
) => {
  if (originalContainerCache[id]) {
    delete originalContainerCache[id];
  }
};

export const getOriginalContainerHeightFromCache = (
  id: KladodrawTextContainer["id"],
) => {
  return originalContainerCache[id]?.height ?? null;
};
