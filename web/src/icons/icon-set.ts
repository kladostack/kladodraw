import { api } from "../api";
import type { ShapeIcon } from "./shape-icon";
import { cleanSvg } from "./svg";
import { listZip } from "./zip";
import type { SourceFile } from "./zip";

export interface Icon {
  name: string;
  /** The folder it came from, or "" for a single file. */
  category: string;
  width: number;
  height: number;
  dataURL: string;
  /** Set when the user made the icon from shapes. */
  shape?: ShapeIcon;
}

export interface IconSet {
  id: string;
  name: string;
  icons: Icon[];
}

export const MAX_ICON_BYTES = 1024 * 1024;
const MAX_ICONS = 10_000;
/** Icons that are read side by side. */
const AT_ONCE = 64;
/** Icons that were chosen one by one share this set. */
export const SINGLE_FILES: Pick<IconSet, "id" | "name"> = { id: "my-icons", name: "My icons" };

const SIZE_IN_NAME = /[_-](16|24|32|48|64|96|128|256|512)(?:x\1)?(?:@(\d)x)?$/;
/** Folders that only sort one icon by size or format. */
const SORTING_FOLDER = /^(\d+(x\d+)?(@\dx)?|svg|png)$/i;

const readable = (text: string) => text.replace(/[_\s-]+/g, " ").trim();

interface Candidate {
  file: SourceFile;
  name: string;
  category: string;
  vector: boolean;
  size: number;
}

const candidateOf = (file: SourceFile): (Candidate & { key: string }) | null => {
  const parts = file.path.split(/[\\/]/).filter(Boolean);
  const type = /\.(svg|png)$/i.exec(file.path);
  const hidden = parts.some((part) => part.startsWith(".") || part === "__MACOSX");
  if (!type || hidden || file.size > MAX_ICON_BYTES) {
    return null;
  }
  const title = parts.pop()!.slice(0, -type[0].length);
  const size = SIZE_IN_NAME.exec(title);
  const folders = parts.filter((part) => !SORTING_FOLDER.test(part));
  const name = readable(title.replace(SIZE_IN_NAME, "")) || title;
  return {
    file,
    name,
    category: readable(folders.at(-1) ?? ""),
    vector: type[1].toLowerCase() === "svg",
    size: size ? Number(size[1]) * Number(size[2] ?? 1) : 0,
    key: [...folders, name].join("/").toLowerCase(),
  };
};

/** Keeps one file per icon. A drawing scales it, so SVG wins, then the largest. */
export const pickFiles = (files: SourceFile[]): Candidate[] => {
  const best = new Map<string, Candidate>();
  for (const file of files) {
    const next = candidateOf(file);
    if (!next) {
      continue;
    }
    const { key, ...candidate } = next;
    const known = best.get(key);
    const better =
      !known ||
      (candidate.vector !== known.vector ? candidate.vector : candidate.size > known.size);
    if (better) {
      best.set(key, candidate);
    }
  }
  return [...best.values()];
};

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
};

export const svgDataURL = (text: string) => `data:image/svg+xml;base64,${toBase64(new TextEncoder().encode(text))}`;

const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const readImage = (bytes: Uint8Array, vector: boolean): Pick<Icon, "width" | "height" | "dataURL"> | null => {
  if (vector) {
    const svg = cleanSvg(new TextDecoder().decode(bytes));
    return svg && {
      width: svg.width,
      height: svg.height,
      dataURL: svgDataURL(svg.text),
    };
  }
  if (bytes.length < 24 || PNG_START.some((byte, index) => bytes[index] !== byte)) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  return width && height ? { width, height, dataURL: `data:image/png;base64,${toBase64(bytes)}` } : null;
};

/** `skipped` counts icons that are damaged. */
export const readIcons = async (files: SourceFile[]): Promise<{ icons: Icon[]; skipped: number }> => {
  const picked = pickFiles(files);
  if (picked.length > MAX_ICONS) {
    throw new Error("This holds too many icons. Choose a smaller part of it.");
  }
  const icons: Icon[] = [];
  for (let start = 0; start < picked.length; start += AT_ONCE) {
    const part = picked.slice(start, start + AT_ONCE).map(async ({ file, name, category, vector }) => {
      const image = await file.read().then((bytes) => readImage(bytes, vector)).catch(() => null);
      return image && { name, category, ...image };
    });
    icons.push(...(await Promise.all(part)).filter((icon) => icon !== null));
  }
  const skipped = picked.length - icons.length;
  const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  icons.sort((a, b) => order.compare(a.category, b.category) || order.compare(a.name, b.name));
  return { icons, skipped };
};

const asSource = (file: File): SourceFile => ({
  path: file.webkitRelativePath || file.name,
  size: file.size,
  read: async () => new Uint8Array(await file.arrayBuffer()),
});

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * Turns the chosen files into the sets to save. A ZIP file or a folder becomes a
 * set of its own and replaces an earlier one with the same name. Icons that the
 * user made from shapes stay, because no file holds them.
 */
export const loadIcons = async (files: File[], current: IconSet[]): Promise<{ sets: IconSet[]; skipped: number }> => {
  const sets: IconSet[] = [];
  let skipped = 0;
  const add = async (name: string, sources: SourceFile[]) => {
    const result = await readIcons(sources);
    skipped += result.skipped;
    if (result.icons.length) {
      const earlier = current.find((set) => set.name === name);
      const made = earlier?.icons.filter(({ shape }) => shape) ?? [];
      sets.push({ id: earlier?.id ?? newId(), name, icons: [...result.icons, ...made] });
    }
  };

  const folders = new Map<string, File[]>();
  const singles: File[] = [];
  for (const file of files) {
    if (/\.zip$/i.test(file.name) && !file.webkitRelativePath) {
      await add(file.name.slice(0, -4), await listZip(file));
    } else if (file.webkitRelativePath) {
      const [folder] = file.webkitRelativePath.split("/");
      const members = folders.get(folder);
      if (members) {
        members.push(file);
      } else {
        folders.set(folder, [file]);
      }
    } else {
      singles.push(file);
    }
  }
  for (const [folder, members] of folders) {
    await add(folder, members.map(asSource));
  }
  if (singles.length) {
    const { icons, skipped: damaged } = await readIcons(singles.map(asSource));
    skipped += damaged;
    if (icons.length) {
      const names = new Set(icons.map(({ name }) => name));
      const kept = current.find(({ id }) => id === SINGLE_FILES.id)?.icons.filter(({ name, shape }) => shape || !names.has(name));
      sets.push({ ...SINGLE_FILES, icons: [...(kept ?? []), ...icons] });
    }
  }
  if (!sets.length) {
    throw new Error("No SVG or PNG icons were found.");
  }
  return { sets, skipped };
};

/** Returns null for a file that this version cannot read. */
export const asIconSet = (id: string, value: unknown): IconSet | null => {
  const set = value as Partial<IconSet> | null;
  if (typeof set?.name !== "string" || !Array.isArray(set.icons)) {
    return null;
  }
  const icons = set.icons.filter((icon) => /^data:image\/(svg\+xml|png);base64,/.test(icon?.dataURL));
  return { id, name: set.name, icons };
};

export const fetchSets = async () => {
  const sets = await Promise.all((await api.iconSets()).map(async (id) => asIconSet(id, await api.iconSet(id))));
  return {
    sets: sets.filter((set) => set !== null).sort((a, b) => a.name.localeCompare(b.name)),
    unreadable: sets.some((set) => set === null),
  };
};
