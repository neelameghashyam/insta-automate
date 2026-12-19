import "@testing-library/jest-dom/vitest";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, expect } from "vitest";

// Register explicitly in every test file (the side-effect import may be cached across files).
expect.extend(matchers);
import { cleanup, configure } from "@testing-library/react";
// findBy*/waitFor default to 1s, too short when the whole suite runs in parallel.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => cleanup());

// jsdom lacks these browser APIs used by Radix and our UI.
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= RO as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
URL.createObjectURL ??= () => "blob:mock";
URL.revokeObjectURL ??= () => {};
