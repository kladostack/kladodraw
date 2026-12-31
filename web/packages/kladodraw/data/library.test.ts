import { validateLibraryUrl } from "./library";

describe("validateLibraryUrl", () => {
  it("should validate hostname & pathname", () => {
    // valid hostnames
    // -------------------------------------------------------------------------
    expect(
      validateLibraryUrl("https://www.kladodraw.example", ["kladodraw.example"]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://kladodraw.example", ["kladodraw.example"]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://library.kladodraw.example", ["kladodraw.example"]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://library.kladodraw.example", [
        "library.kladodraw.example",
      ]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://kladodraw.example/", ["kladodraw.example/"]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://kladodraw.example", ["kladodraw.example/"]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://kladodraw.example/", ["kladodraw.example"]),
    ).toBe(true);

    // valid pathnames
    // -------------------------------------------------------------------------
    expect(
      validateLibraryUrl("https://kladodraw.example/path", ["kladodraw.example"]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://kladodraw.example/path/", ["kladodraw.example"]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://kladodraw.example/specific/path", [
        "kladodraw.example/specific/path",
      ]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://kladodraw.example/specific/path/", [
        "kladodraw.example/specific/path",
      ]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://kladodraw.example/specific/path", [
        "kladodraw.example/specific/path/",
      ]),
    ).toBe(true);
    expect(
      validateLibraryUrl("https://kladodraw.example/specific/path/other", [
        "kladodraw.example/specific/path",
      ]),
    ).toBe(true);

    // invalid hostnames
    // -------------------------------------------------------------------------
    expect(() =>
      validateLibraryUrl("https://xkladodraw.example", ["kladodraw.example"]),
    ).toThrow();
    expect(() =>
      validateLibraryUrl("https://x-kladodraw.example", ["kladodraw.example"]),
    ).toThrow();
    expect(() =>
      validateLibraryUrl("https://kladodraw.examplex", ["kladodraw.example"]),
    ).toThrow();
    expect(() =>
      validateLibraryUrl("https://kladodraw.examplex", ["kladodraw.example"]),
    ).toThrow();
    expect(() =>
      validateLibraryUrl("https://kladodraw.example.mx", ["kladodraw.example"]),
    ).toThrow();
    // protocol must be https
    expect(() =>
      validateLibraryUrl("http://kladodraw.example.mx", ["kladodraw.example"]),
    ).toThrow();

    // invalid pathnames
    // -------------------------------------------------------------------------
    expect(() =>
      validateLibraryUrl("https://kladodraw.example/specific/other/path", [
        "kladodraw.example/specific/path",
      ]),
    ).toThrow();
    expect(() =>
      validateLibraryUrl("https://kladodraw.example/specific/paths", [
        "kladodraw.example/specific/path",
      ]),
    ).toThrow();
    expect(() =>
      validateLibraryUrl("https://kladodraw.example/specific/path-s", [
        "kladodraw.example/specific/path",
      ]),
    ).toThrow();
    expect(() =>
      validateLibraryUrl("https://kladodraw.example/some/specific/path", [
        "kladodraw.example/specific/path",
      ]),
    ).toThrow();
  });
});
