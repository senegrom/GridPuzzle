# Vendored third-party licence texts

The ready-made programs (`.github/workflows/programs.yml`) come with the texts in `blood/`, because parts of Blood's library are
compiled into them, and on Linux with musl's.

`scripts/build_web.cjs` ships a licence text for every browser dependency it
self-hosts, and refuses to build when a pinned package has none. Most packages
bring their own licence file. The texts here fill the gaps for the ones that do
not, and are copied into `_site/licenses/` next to the packages' own files. Only
`tesseract.js/bundled-packages.txt` is not: it ends `THIRD_PARTY_NOTICES.txt`.

| File | Covers | Taken from |
|---|---|---|
| `blood/LICENSE`, `blood/THIRD-PARTY-NOTICES`, `blood/UNICODE-LICENSE.txt` | The runtime and standard library of Blood, the language of the solver, as far as they are compiled into `blood/solver.wasm`, MIT. The notices list the works its library derives from. | `LICENSE`, `THIRD-PARTY-NOTICES.md` and `UNICODE-LICENSE.txt` at the anomalyco/blood tag `v0.0.21`, the version `blood/package.blood` names; the notices stored without the `.md` extension so that CI's documentation-only path filters do not skip a change to them |
| `tesseract.js-data-eng/LICENSE` | The English `best_int` model from `@tesseract.js-data/eng`, Apache-2.0. The package ships no licence file; its metadata says MIT, but its repository, naptha/tessdata, and the tesseract-ocr/tessdata_best model it redistributes are both Apache-2.0. | `LICENSE` on the `gh-pages` branch of naptha/tessdata |

## Packages inside the OCR worker

`worker.min.js` of tesseract.js contains the code of nine more packages, and the
notice beside it names four of them without the texts of their licences.
`tesseract.js/bundled-packages.txt` has all nine, in the versions of the
`package-lock.json` at the naptha/tesseract.js tag `v6.0.1`. The texts of
base64-js, buffer and ieee754 are from their repositories (beatgammit/base64-js,
feross/buffer and feross/ieee754) at the tags of these versions, the others from
the packages that npm installs beside tesseract.js.

## Libraries inside the WebAssembly runtimes

The two Tesseract core loaders are compiled C and C++ programs that statically
link third-party libraries, so the site ships those libraries' licences as well.
What they link comes from the pinned upstream build files: `build.sh`,
`build-scripts/` and the `third_party/` submodule commits at the
naptha/tesseract.js-core tag `v6.0.0`.

| File | Covers | Taken from |
|---|---|---|
| `tesseract.js-core/leptonica-license.txt` | Leptonica 1.83. | `leptonica-license.txt` at DanBloomberg/leptonica commit `4af068b56a9674da915debea4ed7e1b9885b17e8` |
| `tesseract.js-core/libjpeg-README` | IJG libjpeg 9a; its LEGAL ISSUES section is the licence, and it requires the credit the notices file carries. | `README` at LuaDist/libjpeg commit `6c0fcb8ddee365e7abc4d332662b06900612e923` |
| `tesseract.js-core/libpng-LICENSE` | libpng 1.6.38. | `LICENSE` at glennrp/libpng commit `a37d4836519517bdce6cb9d956092321eca3e73b` |
| `tesseract.js-core/libtiff-COPYRIGHT` | libtiff 4.3.0. | `COPYRIGHT` at libtiff/libtiff (gitlab.com) commit `b51bb157123264e26d34c09cc673d213aea61fc7` |
| `tesseract.js-core/giflib-COPYING` | giflib 5.1.4. | `COPYING` at mirrorer/giflib commit `fa37672085ce4b3d62c51627ab3c8cf2dda8009a` |
| `tesseract.js-core/libwebp-COPYING`, `tesseract.js-core/libwebp-PATENTS` | libwebp 1.2.2, BSD with Google's patent grant. | `COPYING` and `PATENTS` at webmproject/libwebp commit `20ef03ee351d4ff03fc5ff3ec4804a879d1b9d5c` |
| `tesseract.js-core/openlibm-LICENSE` | openlibm 0.8.0. | `LICENSE.md` at JuliaMath/openlibm commit `ae2d91698508701c83cab83714d42a1146dccf85`, stored without the `.md` extension so that CI's documentation-only path filters do not skip a change to it |
| `tesseract.js-core/zlib-README` | zlib 1.2.12; that release has no separate licence file, and the README carries the notice. | `README` at madler/zlib commit `21767c654d31d2dccdde4330529775c6c5fd5389` |
| `emscripten/emscripten-LICENSE`, `emscripten/musl-COPYRIGHT` | The Emscripten runtime and musl libc compiled into them (Emscripten 3.1.38). | `LICENSE` and `system/lib/libc/musl/COPYRIGHT` at the emscripten-core/emscripten tag `5.0.3`; both files are byte-identical at `3.1.38` |

Tesseract itself is Apache-2.0 like the tesseract.js-core package, whose own
`LICENSE` covers it. The LLVM runtime
libraries Emscripten links (libc++, libc++abi, compiler-rt) are Apache-2.0
with the LLVM exception, which waives the notice requirement for compiled
object code.

When a version in `package.json`, or the Blood version, moves, check
whether these texts changed, whether the package now ships its own, and
whether the binaries link a different set of libraries.
