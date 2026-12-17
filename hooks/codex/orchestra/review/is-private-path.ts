export function isPrivatePath(path: string): boolean {
  return /(^|\/)(\.env(?:\.|$)|\.envrc$|\.yapus\/(?:sessions|memory|afk)\/)|\.(?:pem|key)$/i.test(path);
}
