import { films, posters } from "../media";

const film = /^\/shots\/(flow|demo-ask|demo-draft)-(?:light|dark)(?:-(?:uhd|phone))?\.mp4$/;
const poster = /^\/shots\/(flow|demo-draft)-(?:light|dark)(?:@[23]x)?\.webp$/;

export function versionedMedia(url: URL): boolean {
  const name = film.exec(url.pathname)?.[1] as keyof typeof films | undefined;
  const image = poster.exec(url.pathname.replace(/%40/g, "@"))?.[1] as keyof typeof posters | undefined;
  const version = name ? films[name] : image ? posters[image] : undefined;
  return version !== undefined && url.search === `?v=${version}`;
}

// Static assets may ignore Range. Only the small, locally shipped films need this fallback.
export async function serveFilm(req: Request, res: Response, path: string): Promise<Response> {
  if (res.status !== 200 || !film.test(path) || !res.headers.get("content-type")?.startsWith("video/mp4")) return res;
  const headers = new Headers(res.headers);
  headers.set("Accept-Ranges", "bytes");
  const range = /^bytes=(\d*)-(\d*)$/i.exec(req.headers.get("range") ?? "");
  const validator = req.headers.get("if-range");
  if (req.method !== "GET" || !range || (!range[1] && !range[2]) ||
      (validator && (!validator.startsWith('"') || validator !== headers.get("etag")))) {
    return new Response(res.body, { headers });
  }

  // Keep the common bytes=0- request streaming. A partial read needs random access.
  const length = Number(headers.get("content-length"));
  const data = length && range[1] === "0" && !range[2] ? null : await res.arrayBuffer();
  const size = data?.byteLength ?? length;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) {
    headers.set("Content-Range", `bytes */${size}`);
    headers.delete("Content-Length");
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(data ? new Uint8Array(data, start, end - start + 1) : res.body, { status: 206, headers });
}
