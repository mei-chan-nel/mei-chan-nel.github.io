import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  clampOffsets,
  computeFitScale,
  computePinchTransform,
  computeZoomAt,
} from "../assets/term-image-lightbox.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function collectSvgs(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectSvgs(fullPath));
    else if (entry.isFile() && entry.name.endsWith(".svg")) results.push(fullPath);
  }
  return results.sort();
}

function parseDimension(value) {
  const match = /^(\d+(?:\.\d+)?)(?:px|pt)?$/.exec(value ?? "");
  return match ? Number(match[1]) : NaN;
}

test("computeFitScale fits large images inside the padded viewport and enlarges small images", () => {
  const wideScale = computeFitScale(800, 420, 375, 812, 8);
  assert.ok(Math.abs(wideScale - (359 / 800)) < 1e-9);

  const smallScale = computeFitScale(340, 296, 375, 812, 8);
  assert.ok(smallScale > 1);
  assert.ok(Math.abs(smallScale - (359 / 340)) < 1e-9);

  const tallScale = computeFitScale(400, 1000, 375, 600, 8);
  assert.ok(Math.abs(tallScale - (584 / 1000)) < 1e-9);
});

test("clampOffsets centers image when smaller than viewport and clamps edges when zoomed", () => {
  assert.deepEqual(clampOffsets(120, -80, 800, 420, 0.4, 375, 812), {
    offsetX: 0,
    offsetY: 0,
  });

  // 800 * 1.5 = 1200 -> maxX = (1200 - 375) / 2 = 412.5
  // 420 * 1.5 = 630 -> smaller than 812 -> maxY = 0
  assert.deepEqual(clampOffsets(600, 50, 800, 420, 1.5, 375, 812), {
    offsetX: 412.5,
    offsetY: 0,
  });
  assert.deepEqual(clampOffsets(-600, -50, 800, 420, 1.5, 375, 812), {
    offsetX: -412.5,
    offsetY: 0,
  });
});

test("computeZoomAt anchors zoom around pointer and respects min/max bounds", () => {
  const zoomed = computeZoomAt({
    pointerX: 50,
    pointerY: -20,
    currentScale: 1,
    targetScale: 2,
    minScale: 0.5,
    maxScale: 4,
    offsetX: 0,
    offsetY: 0,
    natWidth: 800,
    natHeight: 600,
    viewportWidth: 375,
    viewportHeight: 812,
  });
  assert.equal(zoomed.scale, 2);
  // imagePoint = (50, -20) -> new offset = pointer - imagePoint * 2 = (-50, 20)
  assert.equal(zoomed.offsetX, -50);
  assert.equal(zoomed.offsetY, 20);

  const clampedMax = computeZoomAt({
    pointerX: 0,
    pointerY: 0,
    currentScale: 2,
    targetScale: 10,
    minScale: 0.5,
    maxScale: 4,
    offsetX: 0,
    offsetY: 0,
    natWidth: 800,
    natHeight: 600,
    viewportWidth: 375,
    viewportHeight: 812,
  });
  assert.equal(clampedMax.scale, 4);

  const clampedMin = computeZoomAt({
    pointerX: 0,
    pointerY: 0,
    currentScale: 1,
    targetScale: 0.1,
    minScale: 0.5,
    maxScale: 4,
    offsetX: 0,
    offsetY: 0,
    natWidth: 800,
    natHeight: 600,
    viewportWidth: 375,
    viewportHeight: 812,
  });
  assert.equal(clampedMin.scale, 0.5);
});

test("computePinchTransform scales from pinch midpoint and clamps to viewport", () => {
  const result = computePinchTransform({
    startDistance: 100,
    currentDistance: 250,
    startScale: 0.5,
    minScale: 0.45,
    maxScale: 4,
    imagePointX: 40,
    imagePointY: -10,
    midpointX: 60,
    midpointY: 20,
    natWidth: 800,
    natHeight: 420,
    viewportWidth: 375,
    viewportHeight: 812,
  });
  assert.equal(result.scale, 1.25);
  // midpointX - imagePointX * 1.25 = 60 - 50 = 10 (within maxX = (1000 - 375)/2 = 312.5)
  assert.equal(result.offsetX, 10);
  // 420 * 1.25 = 525 < 812 -> offsetY clamped to 0
  assert.equal(result.offsetY, 0);
});

test("all term SVGs have matching numeric dimensions and no clipping root styles", () => {
  const files = [
    ...collectSvgs(path.join(ROOT, "terms")),
    ...collectSvgs(path.join(ROOT, "assets", "terms")),
  ];
  assert.ok(files.length > 0, "Expected term SVG files to be present");

  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const text = fs.readFileSync(file, "utf8");
    const rootMatch = /<svg\b[^>]*>/s.exec(text);
    assert.ok(rootMatch, `${rel}: missing <svg> root tag`);
    const tag = rootMatch[0];

    const viewBoxMatch = /\bviewBox="([^"]+)"/.exec(tag);
    assert.ok(viewBoxMatch, `${rel}: missing viewBox`);
    const vbParts = viewBoxMatch[1].trim().split(/[\s,]+/).map(Number);
    assert.equal(vbParts.length, 4, `${rel}: invalid viewBox ${viewBoxMatch[1]}`);
    const [, , vbW, vbH] = vbParts;
    assert.ok(vbW > 0 && vbH > 0, `${rel}: non-positive viewBox dimensions`);

    const widthMatch = /\bwidth="([^"]+)"/.exec(tag);
    const heightMatch = /\bheight="([^"]+)"/.exec(tag);
    assert.ok(widthMatch && heightMatch, `${rel}: missing explicit width/height attributes`);
    const w = parseDimension(widthMatch[1]);
    const h = parseDimension(heightMatch[1]);
    assert.ok(Number.isFinite(w) && w > 0, `${rel}: invalid width ${widthMatch[1]}`);
    assert.ok(Number.isFinite(h) && h > 0, `${rel}: invalid height ${heightMatch[1]}`);

    const ratioDiff = Math.abs((w / h) - (vbW / vbH));
    assert.ok(ratioDiff < 0.01, `${rel}: aspect ratio mismatch (${w}x${h} vs viewBox ${vbW}x${vbH})`);

    const styleMatch = /\bstyle="([^"]*)"/.exec(tag);
    if (styleMatch) {
      const style = styleMatch[1].toLowerCase();
      assert.ok(!/\bmargin\b/.test(style), `${rel}: forbidden margin in root <svg style>`);
      assert.ok(!/\bmax-width\b/.test(style), `${rel}: forbidden max-width in root <svg style>`);
    }
  }
});
