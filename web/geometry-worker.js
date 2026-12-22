import { gridQuality } from './scan-quality.js';
import { findGrid, warp, estimateGrid, sharpness } from "./geometry.js";
import { prepareScan } from "./scan-analysis.js";
self.onmessage = ({ data }) => {
  try {
    let result;
    if (data.op === "detect") {
      result = { ...findGrid(data.image, { thorough: data.thorough !== false, rows: data.rows, cols: data.cols }), sharpness: sharpness(data.image) };
      result.quality = gridQuality(data.image, result.corners, result.rows || data.rows, result.cols || data.cols);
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
