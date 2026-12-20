// Demo data, sample reports and diagnostics appear only with ?dev=1.
export const DEV = new URLSearchParams(globalThis.location?.search).has("dev");
