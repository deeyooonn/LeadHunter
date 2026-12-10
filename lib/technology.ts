export function getTechnologyOverpassFilters(spatialFilter: string): string[] {
  return [
    `nw["office"="it"]${spatialFilter};`,
    `nw["shop"~"computer|electronics|mobile_phone"]${spatialFilter};`,
    `nw["craft"="electronics_repair"]${spatialFilter};`,
  ];
}
