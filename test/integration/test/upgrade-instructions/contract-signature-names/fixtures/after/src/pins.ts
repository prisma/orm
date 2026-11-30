import { type MapPin, markerHash } from './map';

export const label = (pin: MapPin): string => markerHash(pin);
