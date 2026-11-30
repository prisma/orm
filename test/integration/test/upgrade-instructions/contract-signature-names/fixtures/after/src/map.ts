import type { Contract } from '@prisma/orm-postgres/static';
import { createMarker, hash } from './geo';

export interface MapPin {
  readonly marker: { readonly lat: number; readonly lng: number };
}

let currentMarker: MapPin['marker'] | undefined;

export function pin(map: unknown) {
  const marker = createMarker(map);
  const markerHash = hash(marker.position);
  return { marker, markerHash };
}

export class Legend {}

export function show(pin: MapPin, contract: Contract): string {
  currentMarker = pin.marker;
  return `${contract.storage.storageHash}:${markerHash(pin)}`;
}

export function markerHash(pin: MapPin): string {
  return `${pin.marker.lat},${pin.marker.lng}`;
}
