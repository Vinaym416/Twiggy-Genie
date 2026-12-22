const EARTH_RADIUS_KM = 6371;
const MINUTES_PER_KM = 2.5; // 24 km/h => 60 / 24 minutes per km

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

function assertCoordinate(coord, label) {
  if (
    !coord ||
    typeof coord.lat !== 'number' ||
    typeof coord.lng !== 'number' ||
    !Number.isFinite(coord.lat) ||
    !Number.isFinite(coord.lng) ||
    coord.lat < -90 ||
    coord.lat > 90 ||
    coord.lng < -180 ||
    coord.lng > 180
  ) {
    throw new RangeError(`${label} must have valid lat/lng`);
  }
}

export function haversineKm(from, to) {
  assertCoordinate(from, 'from');
  assertCoordinate(to, 'to');

  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const a =
    sinLat * sinLat +
    Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const clamped = Math.min(1, Math.max(0, a));
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(clamped));
}

export function calculateTravelMinutes(distanceKm) {
  if (
    typeof distanceKm !== 'number' ||
    !Number.isFinite(distanceKm) ||
    distanceKm < 0
  ) {
    throw new RangeError('distanceKm must be a non-negative finite number');
  }
  return Math.ceil(distanceKm * MINUTES_PER_KM);
}

export function calculateEta(distanceKm, prepMinutes) {
  if (
    typeof prepMinutes !== 'number' ||
    !Number.isFinite(prepMinutes) ||
    prepMinutes < 0
  ) {
    throw new RangeError('prepMinutes must be a non-negative finite number');
  }
  return calculateTravelMinutes(distanceKm) + prepMinutes;
}
