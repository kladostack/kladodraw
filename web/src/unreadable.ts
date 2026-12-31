export class UnreadableDrawing extends Error {
  constructor() {
    super("This file is not a drawing that Kladodraw can read. It was left as it is.");
  }
}
