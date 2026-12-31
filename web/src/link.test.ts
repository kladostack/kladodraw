import { parseDrawing, linkOf, serializeDrawing, withLink } from "./drawing";
import { toPageLink } from "./link";

describe("link of a drawing", () => {
  it.each([
    ["https://example.com/page", "https://example.com/page"],
    [" example.com/page ", "https://example.com/page"],
    ["localhost:8080/docs", "http://localhost:8080/docs"],
    ["mailto:team@example.com", "mailto:team@example.com"],
    ["javascript:alert(1)", null],
    ["data:text/html,hi", null],
    ["file:///etc/passwd", null],
    ["two words", null],
    ["", null],
  ])("reads %j as %j", (text, link) => {
    expect(toPageLink(text)).toBe(link);
  });

  it("is saved with the drawing, and can be removed", () => {
    const scene = { elements: [], appState: {} as any, files: {} };
    const { unknown } = parseDrawing('{"type":"kladodraw","elements":[]}');
    const link = 'https://example.com/?q="$&{';
    const content = serializeDrawing(scene, withLink(unknown, link));
    const opened = parseDrawing(content);
    expect(linkOf(opened.unknown)).toBe(link);
    expect(JSON.parse(content)).toMatchObject({ type: "kladodraw", link });
    expect(JSON.parse(serializeDrawing(scene, withLink(opened.unknown, "")))).not.toHaveProperty("link");
  });
});
