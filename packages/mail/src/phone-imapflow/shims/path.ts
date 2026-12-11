// Plan 387: node:path's parse, the one part mailsplit uses (an attachment's extension from its file name).
export function parse(name: string) {
  const base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot) : "";
  return { root: "", dir: "", base, ext, name: ext ? base.slice(0, -ext.length) : base };
}

export default { parse };
