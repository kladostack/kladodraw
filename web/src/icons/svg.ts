const ACTIVE = "script, foreignObject, iframe, object, embed, audio, video";
const LINKS = ["href", "xlink:href", "src"];

const isLocal = (link: string) => /^\s*(#|data:(image|font)\/)/i.test(link);
/** Style text that loads something from outside the file. */
const loadsMore = (style: string) =>
  /@import/i.test(style) || [...style.matchAll(/url\(\s*["']?([^"')]*)/gi)].some(([, link]) => !isLocal(link));

const lengthOf = (value: string | null) => {
  const match = /^\s*(\d*\.?\d+)\s*(px)?\s*$/.exec(value ?? "");
  return match ? Number(match[1]) : 0;
};

/**
 * Removes scripts and links to other places, and finds the size. The text stays
 * exactly as it was when there is nothing to remove. Returns null when it is not
 * an SVG image.
 */
export const cleanSvg = (text: string): { text: string; width: number; height: number } | null => {
  const document = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = document.documentElement;
  if (svg.localName !== "svg" || document.querySelector("parsererror")) {
    return null;
  }
  let changed = false;
  const remove = (action: () => void) => {
    action();
    changed = true;
  };

  document.querySelectorAll(ACTIVE).forEach((element) => remove(() => element.remove()));
  for (const element of [svg, ...svg.querySelectorAll("*")]) {
    if (element.localName === "style" && loadsMore(element.textContent ?? "")) {
      remove(() => element.remove());
    }
    for (const { name, value } of [...element.attributes]) {
      const active = /^on/i.test(name) || (LINKS.includes(name) ? !isLocal(value) : !name.startsWith("xmlns") && loadsMore(value));
      if (active) {
        remove(() => element.removeAttribute(name));
      }
    }
  }

  const box = (svg.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const [boxWidth, boxHeight] = box.length === 4 && box[2] > 0 && box[3] > 0 ? [box[2], box[3]] : [0, 0];
  let width = lengthOf(svg.getAttribute("width"));
  let height = lengthOf(svg.getAttribute("height"));
  if (!width || !height) {
    [width, height] = [boxWidth || 64, boxHeight || 64];
    // Not every browser draws an image without a size on a canvas.
    remove(() => {
      svg.setAttribute("width", String(width));
      svg.setAttribute("height", String(height));
    });
  }
  return { text: changed ? new XMLSerializer().serializeToString(document) : text, width, height };
};
