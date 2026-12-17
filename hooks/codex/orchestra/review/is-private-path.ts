export function isPrivatePath(path: string): boolean {
  return /(^|\/)(\.env(?:\.|$)|\.yapus\/(?:sessions|memory|afk)\/)|\.(?:pem|key)$/i.test(path);
}
