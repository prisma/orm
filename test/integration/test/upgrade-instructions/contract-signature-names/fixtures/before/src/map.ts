import { createMarker, hash } from './geo';

export function pin(map: unknown) {
  const marker = createMarker(map);
  const markerHash = hash(marker.position);
  return { marker, markerHash };
}
