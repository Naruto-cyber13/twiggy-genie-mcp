export const CITIES = [
  "Bengaluru",
  "Chennai",
  "Delhi",
  "Hyderabad",
  "Mumbai",
  "Pune",
] as const;

export type City = (typeof CITIES)[number];

export const CITY_CENTERS: Readonly<Record<City, { lat: number; lng: number }>> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export const DELIVERY_FEE_INR = 0;
export const HIGH_VALUE_THRESHOLD_INR = 2000;

const cityByLowerName = new Map<string, City>(
  CITIES.map((city) => [city.toLowerCase(), city]),
);

export function normalizeCity(input: unknown): City | null {
  if (typeof input !== "string") return null;
  const normalized = input.trim().toLowerCase();
  if (normalized === "bangalore") return "Bengaluru";
  return cityByLowerName.get(normalized) ?? null;
}
