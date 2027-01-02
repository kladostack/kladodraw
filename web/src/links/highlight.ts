const ORANGE = "#f76707";
const GREEN = "#2f9e44";

/** Hues in degrees that are hard to tell from orange. */
const CLOSE_TO_ORANGE = { from: 5, to: 55 };
const LEAST_CHROMA = 60;

/** Orange, or green for a border that is close to orange itself. */
export const highlightFor = (color: string | null): string => {
  const hex = color?.match(/^#([0-9a-f]{6}|[0-9a-f]{3})/i)?.[1];
  if (!hex) {
    return color === "orange" ? GREEN : ORANGE;
  }
  const digits = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  const [red, green, blue] = [0, 2, 4].map((start) => parseInt(digits.slice(start, start + 2), 16));
  const most = Math.max(red, green, blue);
  const chroma = most - Math.min(red, green, blue);
  // other hues have another strongest channel
  const hue = most === red && chroma ? 60 * ((green - blue) / chroma) : -1;
  return chroma >= LEAST_CHROMA && hue >= CLOSE_TO_ORANGE.from && hue <= CLOSE_TO_ORANGE.to ? GREEN : ORANGE;
};
