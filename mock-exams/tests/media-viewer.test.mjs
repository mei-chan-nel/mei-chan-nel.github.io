import test from "node:test";
import assert from "node:assert/strict";
import {
  computeEffectiveDimensions,
  computeFitScale,
  clampOffsets,
  computeZoomAt,
  computePinchTransform,
  computeInitialView,
} from "../ui/media-viewer.mjs";

test("computeEffectiveDimensions swaps width and height when rotated", () => {
  assert.deepEqual(computeEffectiveDimensions(800, 400, false), {
    width: 800,
    height: 400,
  });
  assert.deepEqual(computeEffectiveDimensions(800, 400, true), {
    width: 400,
    height: 800,
  });
});

test("computeFitScale fits content inside viewport with padding", () => {
  const scale = computeFitScale(1000, 500, 424, 624, 12);
  // usable = 400 x 600 => min(0.4, 1.2) = 0.4
  assert.equal(scale, 0.4);
  const tallScale = computeFitScale(400, 1000, 424, 524, 12);
  // usable = 400 x 500 => min(1.0, 0.5) = 0.5
  assert.equal(tallScale, 0.5);
});

test("clampOffsets centers content smaller than viewport and clamps larger content", () => {
  assert.deepEqual(clampOffsets(50, -40, 200, 200, 1, 400, 400), {
    offsetX: 0,
    offsetY: 0,
  });
  assert.deepEqual(clampOffsets(300, -300, 800, 600, 1, 400, 400), {
    offsetX: 200,
    offsetY: -100,
  });
  assert.deepEqual(clampOffsets(-500, 40, 800, 600, 1, 400, 400), {
    offsetX: -200,
    offsetY: 40,
  });
});

test("computeZoomAt preserves point under pointer and respects scale bounds", () => {
  const res = computeZoomAt({
    pointerX: 100,
    pointerY: -50,
    currentScale: 1,
    targetScale: 2,
    minScale: 0.5,
    maxScale: 4,
    offsetX: 0,
    offsetY: 0,
    effW: 600,
    effH: 400,
    viewportW: 400,
    viewportH: 400,
  });
  assert.equal(res.scale, 2);
  // Point (100,-50) at scale 1 should map to same screen position at scale 2: 100 - 100*2 = -100, -50 - (-50)*2 = 50
  assert.equal(res.offsetX, -100);
  assert.equal(res.offsetY, 50);

  const clamped = computeZoomAt({
    pointerX: 0,
    pointerY: 0,
    currentScale: 1,
    targetScale: 99,
    minScale: 0.5,
    maxScale: 3.5,
    offsetX: 0,
    offsetY: 0,
    effW: 400,
    effH: 400,
    viewportW: 400,
    viewportH: 400,
  });
  assert.equal(clamped.scale, 3.5);
});

test("computePinchTransform scales proportionally around midpoint", () => {
  const res = computePinchTransform({
    startDistance: 100,
    currentDistance: 200,
    startScale: 1,
    minScale: 0.5,
    maxScale: 4,
    contentPointX: 50,
    contentPointY: 25,
    midpointX: 10,
    midpointY: -20,
    effW: 600,
    effH: 600,
    viewportW: 400,
    viewportH: 400,
  });
  assert.equal(res.scale, 2);
  // midpoint - content*2 = (-90, -70), within maxX=400 maxY=400
  assert.equal(res.offsetX, -90);
  assert.equal(res.offsetY, -70);
});

test("computeInitialView uses readable top-left start for wide tables on mobile", () => {
  const view = computeInitialView({
    natW: 800,
    natH: 300,
    viewportW: 375,
    viewportH: 680,
    kind: "table",
    rotated: false,
  });
  assert.ok(view.scale > view.fitScale, "wide table should start zoomed past fitScale");
  assert.ok(view.offsetX > 0, "wide table should align to column 1 (left edge)");
  assert.equal(view.offsetY, 0);

  const tallTable = computeInitialView({
    natW: 800,
    natH: 1200,
    viewportW: 375,
    viewportH: 680,
    kind: "table",
    rotated: false,
  });
  assert.ok(tallTable.offsetX > 0);
  assert.ok(tallTable.offsetY > 0, "tall wide table should start at row 1 (top edge)");

  const rotatedTable = computeInitialView({
    natW: 800,
    natH: 300,
    viewportW: 375,
    viewportH: 680,
    kind: "table",
    rotated: true,
  });
  assert.equal(rotatedTable.scale, rotatedTable.fitScale);
  assert.equal(rotatedTable.offsetX, 0);
  assert.equal(rotatedTable.offsetY, 0);
});

test("computeInitialView boosts panoramic figures on mobile and fits standard figures", () => {
  const pano = computeInitialView({
    natW: 1170,
    natH: 204,
    viewportW: 375,
    viewportH: 700,
    kind: "visual",
    inlineWidth: 323,
    rotated: false,
  });
  assert.ok(pano.scale > pano.fitScale, "panoramic figure should start zoomed for readability");
  assert.ok(pano.offsetX > 0, "panoramic figure should start left-aligned");
  assert.equal(pano.offsetY, 0);

  const normal = computeInitialView({
    natW: 600,
    natH: 500,
    viewportW: 375,
    viewportH: 700,
    kind: "visual",
    inlineWidth: 323,
    rotated: false,
  });
  assert.equal(normal.scale, normal.fitScale);
  assert.equal(normal.offsetX, 0);
  assert.equal(normal.offsetY, 0);

  const smallDesktop = computeInitialView({
    natW: 200,
    natH: 150,
    viewportW: 1200,
    viewportH: 800,
    kind: "visual",
    inlineWidth: 200,
    rotated: false,
  });
  assert.equal(smallDesktop.scale, 1.5);
  assert.equal(smallDesktop.offsetX, 0);
});
