/**
 * How a stored web page is served and drawn: the viewer route (`server/http/routes.ts`) and the page thumbnailer
 * (`server/brain/page-render.ts`) both show the same bytes, so the rule lives here.
 */

/**
 * claude.ai's page skeleton: it wraps a stored file that has no doctype at publish time, so the route
 * does the same at serve time (the stored bytes are never changed).
 */
export const PAGE_SKELETON_HEAD =
  '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
  '<style>body{margin:0;font:14px system-ui,-apple-system,sans-serif}img{max-width:100%}[hidden]{display:none}</style>\n' +
  '</head>\n<body>\n';
export const PAGE_SKELETON_FOOT = '\n</body>\n</html>\n';

/** The page as served: as stored when it starts with a doctype (after a BOM or spaces), else inside the skeleton. */
export function wrapPage(data: Buffer): Buffer {
  const head = data
    .subarray(0, 512)
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (/^<!doctype\s/i.test(head)) return data;
  return Buffer.concat([Buffer.from(PAGE_SKELETON_HEAD), data, Buffer.from(PAGE_SKELETON_FOOT)]);
}
