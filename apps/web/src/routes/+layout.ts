// Static app, no server: every page is prerendered and runs client-side only.
export const prerender = true;
export const ssr = false;
// Every page is a folder with an index.html, which any static host serves without a rewrite (decision 0011).
export const trailingSlash = 'always';
