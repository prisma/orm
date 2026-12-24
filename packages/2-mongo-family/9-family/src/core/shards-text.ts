/** `shard s1`, or `shards s1, s2`. */
export function shardsText(shards: readonly string[]): string {
  return `${shards.length === 1 ? 'shard' : 'shards'} ${shards.join(', ')}`;
}
