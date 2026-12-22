import { gridQuality } from './scan-quality.js';
import { findGrid, warp, estimateGrid, sharpness } from "./geometry.js";
import { prepareScan } from "./scan-analysis.js";
self.onmessage = ({ data }) => {
  try {
    let result;
    if (data.op === "detect") {
      const live = data.thorough === false, { rows, cols } = data;
      result = { ...findGrid(data.image, { thorough: !live, rows, cols }), sharpness: sharpness(data.image) };
      // A live frame without a grid is judged at the size that the controls hold.
      result.quality = gridQuality(data.image, result.corners, result.rows || (live && rows), result.cols || (live && cols));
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
