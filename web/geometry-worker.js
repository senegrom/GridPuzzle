import { gridQuality } from './scan-quality.js';
import { findGrid, warp, estimateGrid, sharpness } from "./geometry.js";
import { prepareScan } from "./scan-analysis.js";
self.onmessage = ({ data }) => {
  try {
    let result;
    if (data.op === "detect") {
      // A closer look at a live frame comes with the frame's usual copy (`judged`):
      // sharpness and size depend on the scale, so they are judged on that one.
      const { image, judged = image, thorough, rows, cols } = data, close = judged !== image, live = thorough === false || close;
      result = { ...findGrid(image, { thorough: thorough !== false, rows, cols, copies: !close }), sharpness: sharpness(judged) };
      const corners = close ? result.corners.map(({ x, y }) => ({ x: x * (judged.width - 1) / (image.width - 1), y: y * (judged.height - 1) / (image.height - 1) })) : result.corners;
      // A live frame without a grid is judged at the size that the controls hold.
      result.quality = gridQuality(judged, corners, result.rows || (live && rows), result.cols || (live && cols));
    }
    else if (data.op === "warp" || data.op === "prepare") {
      const image = warp(data.image, data.corners, data.width, data.height);
      result =
        data.op === "prepare"
          ? prepareScan(image, data.type, data.rows, data.cols, data.known)
          : { image, meta: estimateGrid(image) };
    } else throw Error("Unknown image task");
    const transfer = result.image
      ? [
          result.image.data.buffer,
          ...(result.mask ? [result.mask.buffer, result.g.buffer] : []),
        ]
      : [];
    self.postMessage({ result }, transfer);
  } catch (error) {
    self.postMessage({ error: error?.message || String(error) });
  }
};
