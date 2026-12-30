// DOMPurify behind a path of our own, so its chunk can be named in
// OFFLINE_LAZY_MODULES (script/lib/precacheManifest.ts); its node_modules path
// changes with every version. Load it only with `import()`.
export { default } from "dompurify";
