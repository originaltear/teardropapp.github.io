/**
 * Places whose country is disputed, and what they are called here: by their own
 * name, not under one of the sides.
 *
 * Phones cannot be left to it. Neither Google's map nor Apple's says which
 * country these are in (asked on 23 December 2026), and Google's silence fails
 * the whole lookup. A phone sold in one of the countries may still take a side,
 * so an answer that names the area is overruled too. The outlines below are rough on purpose: they only tell the areas
 * apart once the phone has declined to answer, so they never decide on which
 * side of a border someone is. Western Sahara's are the real, straight ones.
 */

/** Kashmir has no code of its own. X-codes are set aside for private use. */
export const KASHMIR = 'XJ';

type Point = [lat: number, lng: number];

const AREAS: { code: string; name: string; outline: Point[] }[] = [
  {
    code: KASHMIR, name: 'Kashmir',
    outline: [
      [32.2, 75.3], [32.6, 74.3], [33.0, 73.4], [34.0, 73.2], [35.0, 73.0], [35.6, 72.4], [36.8, 72.5],
      [37.1, 74.6], [36.9, 75.6], [36.0, 76.8], [35.6, 80.4], [33.0, 79.8], [32.2, 78.6], [32.9, 77.0], [32.2, 76.2],
    ],
  },
  { code: 'PS', name: 'Palestine', outline: [[31.2, 34.1], [31.2, 34.4], [31.6, 34.65], [31.7, 34.5], [31.4, 34.15]] },
  {
    code: 'PS', name: 'Palestine',
    outline: [[31.3, 34.8], [31.7, 34.9], [32.3, 34.9], [32.6, 35.1], [32.6, 35.6], [31.7, 35.6], [31.3, 35.5]],
  },
];

const WESTERN_SAHARA: Point[] = [
  [27.6667, -14.5], [27.6667, -8.6667], [26, -8.6667], [26, -12], [23.45, -12], [23, -13], [21.3333, -13], [21.3333, -17.05],
  [20.77, -17.05], [20.77, -18], [27.6667, -18],
];

function inside([lat, lng]: Point, outline: Point[]): boolean {
  let within = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [a, b] = [outline[i], outline[j]];
    if ((a[0] > lat) !== (b[0] > lat) && lng < ((b[1] - a[1]) * (lat - a[0])) / (b[0] - a[0]) + a[1]) within = !within;
  }
  return within;
}

/** The biggest cities, for a phone that says nothing. Others are just the area. */
const CITIES: [name: string, lat: number, lng: number][] = [
  ['Srinagar', 34.0837, 74.7973], ['Jammu', 32.7266, 74.8570], ['Leh', 34.1526, 77.5771], ['Kargil', 34.5539, 76.1349],
  ['Muzaffarabad', 34.37, 73.4711], ['Mirpur', 33.1478, 73.7519], ['Gilgit', 35.9208, 74.3089], ['Skardu', 35.2971, 75.6333],
  ['Gaza', 31.5017, 34.4668], ['Khan Yunis', 31.3462, 34.3063], ['Rafah', 31.2968, 34.2435], ['Ramallah', 31.9038, 35.2034],
  ['Hebron', 31.5326, 35.0998], ['Bethlehem', 31.7054, 35.2024], ['Nablus', 32.2211, 35.2544], ['Jericho', 31.8667, 35.45],
  ['Jenin', 32.4594, 35.3009], ['Tulkarm', 32.3104, 35.0286], ['Jerusalem', 31.785, 35.237],
];

/** The nearest of them within about 7 km. */
function cityNear(lat: number, lng: number): string | undefined {
  const near = CITIES
    .map(([name, a, b]) => ({ name, km: 111 * Math.hypot(a - lat, (b - lng) * Math.cos((lat * Math.PI) / 180)) }))
    .sort((x, y) => x.km - y.km)[0];
  return near.km <= 7 ? near.name : undefined;
}

export interface Area { code: string; name: string; city?: string }

/**
 * The area's own name, when this is one of them. `answer` is what the phone
 * said: its country code and region, or null when it had no country to give.
 */
export function disputedArea(
  lat: number, lng: number, answer: { code?: string | null; region?: string | null } | null,
): Area | null {
  const code = answer?.code?.toUpperCase();
  if ((!code || code === 'MA' || code === 'EH') && inside([lat, lng], WESTERN_SAHARA)) {
    return { code: 'EH', name: 'Western Sahara' };
  }
  if (code) {
    const kashmir = (code === 'IN' || code === 'PK')
      && /kashmir|ladakh|gilgit|baltistan/i.test(answer?.region ?? '');
    return kashmir ? { code: KASHMIR, name: 'Kashmir', city: cityNear(lat, lng) } : null;
  }
  const area = AREAS.find(a => inside([lat, lng], a.outline));
  return area ? { code: area.code, name: area.name, city: cityNear(lat, lng) } : null;
}
