// The kinds of location, in words. One list for the Locations page and every
// screen that names a location's type (F18-7: the item page showed RACK).
export type LocationType = 'RACK' | 'STOREROOM' | 'SHOP_FLOOR_AREA' | 'CONTAINER' | 'OFF_SITE';

export const LOCATION_TYPES: { value: LocationType; label: string }[] = [
  { value: 'STOREROOM', label: 'Storeroom' },
  { value: 'RACK', label: 'Rack' },
  { value: 'SHOP_FLOOR_AREA', label: 'Shop floor area' },
  { value: 'CONTAINER', label: 'Container' },
  { value: 'OFF_SITE', label: 'Off-site' },
];

/** "Rack" for RACK; a type the list doesn't know is shown as the server sent it. */
export function locationTypeLabel(type: string | null | undefined): string {
  if (!type) return '';
  return LOCATION_TYPES.find((t) => t.value === type)?.label ?? type;
}
