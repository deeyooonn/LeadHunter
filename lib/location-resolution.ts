export function requireGeocodeResult<T>(responseOk: boolean, results: T[], query: string): T {
  if (!responseOk) throw new Error('Location lookup is temporarily unavailable. Please try again later.');
  const result = results[0];
  if (!result) throw new Error(`No location matched “${query}”. Try a more specific place name.`);
  return result;
}
