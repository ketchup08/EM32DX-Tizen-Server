// Samsung's and Tizen's APIs, where the page has them. Any of them may be
// missing, and any call may throw: go through call() (result.ts).
export const apis: WebApis = typeof webapis !== "undefined" ? webapis : {};
export const tizenApis: Tizen | null = typeof tizen !== "undefined" ? tizen : null;
export const ep: EpaperApi | null = apis.epaper || null;
