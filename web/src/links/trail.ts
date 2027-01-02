import type { Storage } from "../api";

/** Where the user was in a drawing. */
export interface View {
  scrollX: number;
  scrollY: number;
  zoom: number;
}

export interface Step {
  name: string;
  storage: Storage;
  view: View;
}

/** The drawings that the user came from, with the first one at the start. */
export type Trail = readonly Step[];

export const MAX_STEPS = 10;

export const isFull = (trail: Trail) => trail.length >= MAX_STEPS;

export const renameIn = (trail: Trail, storage: Storage, from: string, to: string): Trail =>
  trail.map((step) => (step.name === from && step.storage === storage ? { ...step, name: to } : step));
