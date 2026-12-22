import type { FutureCase, Geometry } from '@prisma/orm-extension-postgis/geojson';

declare const geometry: Geometry;

export const type = geometry.type;

export const tagged = { type: geometry.type, types: [geometry.type] };

export function laterGeometry(value: Geometry) {
  switch (value.type) {
    case 'Point':
    case 'LineString':
    case 'Polygon':
    case 'MultiPoint':
    case 'MultiLineString':
    case 'MultiPolygon':
      return undefined;
    default: {
      const later: FutureCase = value.type;
      return { later, value };
    }
  }
}
