import type { BackupReason } from "./autosave";

const TOKEN_KEY = "kladodraw-token";

export const EXTENSION = ".kladodraw";

export type Theme = "light" | "dark";

export interface AppState {
  folder: string;
  lastDrawing: string;
  theme: Theme | "";
  /** The folder of the last run, when it cannot be opened now. */
  savedFolder?: string;
}

export interface Drawing {
  name: string;
  modified: string;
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

const request = async (method: string, path: string, options: { body?: string; headers?: Record<string, string> } = {}) => {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      body: options.body,
      headers: { ...options.headers, Authorization: `Bearer ${sessionStorage.getItem(TOKEN_KEY) ?? ""}` },
    });
  } catch {
    throw new ApiError("offline", "Kladodraw is not running.");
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
const drawingPath = (name: string) => `/api/drawings/${encodeURIComponent(name)}`;

export const api = {
  state: () => json<AppState>("GET", "/api/state"),
  updateSettings: (change: Partial<Pick<AppState, "lastDrawing" | "theme">>) =>
    request("PATCH", "/api/settings", { body: JSON.stringify(change) }),
  folders: (path: string) => json<FolderList>("GET", `/api/folders?path=${encodeURIComponent(path)}`),
  chooseFolder: (path: string, create: boolean) => json<AppState>("PUT", "/api/folder", { path, create }),
  list: () => json<Drawing[]>("GET", "/api/drawings"),
  read: async (name: string) => {
    const response = await request("GET", drawingPath(name));
    return { content: await response.text(), revision: revisionOf(response) };
  },
  revision: async (name: string) => revisionOf(await request("GET", `${drawingPath(name)}/revision`)),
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
