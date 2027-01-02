import type { BackupReason } from "./autosave";

const TOKEN_KEY = "kladodraw-token";

export const EXTENSION = ".kladodraw";

export type Storage = "folder" | "drive";

export type Theme = "light" | "dark";

export interface AppState {
  folder: string;
  lastDrawing: string;
  theme: Theme | "";
  /** The folder of the last run, when it cannot be opened now. */
  savedFolder?: string;
  storage: Storage;
  /** Where the drawings are, for the user. Empty when that has to be chosen. */
  place: string;
  placeId: string;
  /** Empty in a build that is not a release. */
  version: string;
}

/** The newest release. Its version is empty when there is none. */
export interface Update {
  latest: string;
  newer: boolean;
  link: string;
}

/** The connection to Google Drive. */
export interface GoogleState {
  available: boolean;
  /** Empty when no account is connected. */
  account: string;
  /** Google does not accept the last sign-in any more. */
  signedOut: boolean;
  remembered: boolean;
  waiting: number;
  problem?: string;
  visit: { state: "waiting" | "done" | "failed"; message?: string; drawing?: string } | null;
}

/** How far saved changes got. An empty state means that nothing is left to do. */
export type StorageState = "" | "waiting" | "offline" | "sign-in" | "full" | "no-access" | "failed";

export interface StorageStatus {
  state: StorageState;
  readOnly: boolean;
}

export interface Drawing {
  name: string;
  modified: string;
  /** Some changes are only on this computer. */
  waiting?: boolean;
}

export interface Backup {
  id: string;
  time: string;
  reason: BackupReason;
}

export interface FolderList {
  path: string;
  parent: string;
  folders: string[];
}

/** `code` is "offline" when the app did not answer at all. */
export class ApiError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/** Takes the token out of the start link, so it does not stay in the address. */
export const takeToken = () => {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
    history.replaceState(null, "", location.pathname);
  }
};

const authorization = () => `Bearer ${sessionStorage.getItem(TOKEN_KEY) ?? ""}`;

let leaveTab: (() => void) | null = null;
let onReplaced: (() => Promise<void>) | null = null;

/** Another version of the app takes over. The page saves, and then lets this one go. */
export const whenReplaced = (save: () => Promise<void>) => {
  onReplaced = save;
};

/** Tells the app that this page is open, because it stops after the last one. */
export const reportTab = () => {
  if (leaveTab) {
    return;
  }
  const path = `/api/tabs/${crypto.randomUUID()}`;
  const report = (method: "PUT" | "DELETE") =>
    // the browser finishes this one even when the page is gone
    void fetch(path, { method, keepalive: true, headers: { Authorization: authorization() } }).catch(() => {});
  report("PUT");
  leaveTab = () => report("DELETE");
  window.addEventListener("pagehide", () => report("DELETE"));
  // "Back" can show this page again without loading it
  window.addEventListener("pageshow", (event) => event.persisted && report("PUT"));
};

let place = "";
/** Names the place of the open drawings, so that another window cannot swap it. */
export const setPlace = (id: string) => {
  place = id;
};

const request = async (method: string, path: string, options: { body?: string; headers?: Record<string, string> } = {}) => {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      body: options.body,
      headers: { ...options.headers, "X-Place": place, Authorization: authorization() },
    });
  } catch {
    throw new ApiError("offline", "Kladodraw is not running.");
  }
  if (response.headers.has("X-Replaced") && onReplaced) {
    const save = onReplaced;
    onReplaced = null; // the save asks the app again
    void save().then(() => leaveTab?.(), () => {});
  }
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new ApiError(failure?.code ?? "failed", failure?.message ?? "Something went wrong.");
  }
  return response;
};

const json = async <T>(method: string, path: string, value?: unknown): Promise<T> =>
  (await request(method, path, { body: value === undefined ? undefined : JSON.stringify(value) })).json();

const revisionOf = (response: Response) => response.headers.get("ETag") ?? "";
const statusOf = (response: Response): StorageStatus => ({
  state: (response.headers.get("X-State") ?? "") as StorageState,
  readOnly: response.headers.has("X-Read-Only"),
});
const storagePath = (storage: Storage) => `/api/storages/${storage}/drawings`;
const drawingPath = (name: string) => `/api/drawings/${encodeURIComponent(name)}`;

export const api = {
  state: () => json<AppState>("GET", "/api/state"),
  updateSettings: (change: Partial<Pick<AppState, "lastDrawing" | "theme">>) =>
    request("PATCH", "/api/settings", { body: JSON.stringify(change) }),
  folders: (path: string) => json<FolderList>("GET", `/api/folders?path=${encodeURIComponent(path)}`),
  chooseFolder: (path: string, create: boolean) => json<AppState>("PUT", "/api/folder", { path, create }),
  /** Contacts GitHub, so it is only for a click of the user. */
  checkForUpdates: () => json<Update>("POST", "/api/updates"),
  google: () => json<GoogleState>("GET", "/api/google"),
  signIn: async (pick: boolean) => (await json<{ link: string }>("POST", "/api/google/sign-in", { pick })).link,
  useDrive: () => json<AppState>("POST", "/api/google/use"),
  disconnect: (force: boolean) => json<AppState>("POST", "/api/google/disconnect", { force }),
  list: () => json<Drawing[]>("GET", "/api/drawings"),
  read: async (name: string) => {
    const response = await request("GET", drawingPath(name));
    return { content: await response.text(), revision: revisionOf(response), ...statusOf(response) };
  },
  /** What replaced the version `known`. The base is null when that version is it. */
  newer: (name: string, known: string) =>
    json<{ content: string; revision: string; base: string | null }>(
      "GET",
      `${drawingPath(name)}/newer?known=${encodeURIComponent(known)}`,
    ),
  revision: async (name: string) => {
    const response = await request("GET", `${drawingPath(name)}/revision`);
    return { revision: revisionOf(response), ...statusOf(response) };
  },
  /** The next three work in either storage, also in the one that is not in use. */
  listIn: async (storage: Storage) => {
    const response = await request("GET", storagePath(storage));
    return { drawings: (await response.json()) as Drawing[], isOffline: response.headers.get("X-State") === "offline" };
  },
  /** Rejects when the drawing cannot be opened there. */
  checkIn: (storage: Storage, name: string) => request("GET", `${storagePath(storage)}/${encodeURIComponent(name)}`),
  createIn: (storage: Storage, name: string, content: string) =>
    request("PUT", `${storagePath(storage)}/${encodeURIComponent(name)}`, { body: content }),
  remove: (name: string, base: string) => request("DELETE", drawingPath(name), { headers: { "If-Match": base } }),
  backups: (name: string) => json<Backup[]>("GET", `${drawingPath(name)}/backups`),
  backup: async (name: string, id: string) => (await request("GET", `${drawingPath(name)}/backups/${id}`)).text(),
  saveBackup: (name: string, reason: BackupReason, content: string) =>
    request("POST", `${drawingPath(name)}/backups?reason=${reason}`, { body: content }),
  create: async (name: string, content: string) =>
    revisionOf(await request("PUT", drawingPath(name), { body: content, headers: { "If-None-Match": "*" } })),
  write: async (name: string, content: string, base: string) =>
    revisionOf(await request("PUT", drawingPath(name), { body: content, headers: { "If-Match": base } })),
  rename: (from: string, to: string) => request("POST", `${drawingPath(from)}/rename`, { body: JSON.stringify({ name: to }) }),
  library: () => json<unknown>("GET", "/api/library"),
  iconSets: () => json<string[]>("GET", "/api/icons"),
  iconSet: (id: string) => json<unknown>("GET", `/api/icons/${id}`),
  saveIconSet: (id: string, value: unknown) => request("PUT", `/api/icons/${id}`, { body: JSON.stringify(value) }),
  deleteIconSet: (id: string) => request("DELETE", `/api/icons/${id}`),
  saveLibrary: (value: unknown) => request("PUT", "/api/library", { body: JSON.stringify(value) }),
};

export type Api = typeof api;
