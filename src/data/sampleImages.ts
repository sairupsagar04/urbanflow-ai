/**
 * Bundled real photographs for detector evaluation.
 * These are DIFFERENT locations, not four approaches of one junction;
 * the UI labels them that way. All via Wikimedia Commons, CC BY-SA.
 * The previous cartoon SVG "camera presets" were removed in Phase 1:
 * a vehicle detector cannot detect drawn rectangles, and presenting
 * them as camera feeds was misleading.
 */
export interface SamplePhoto {
  id: string;
  label: string;
  src: string;
  credit: string;
  licence: string;
  sourceUrl: string;
  note: string;
}

export const SAMPLE_PHOTOS: SamplePhoto[] = [
  {
    id: 'madhapur-congestion',
    label: 'Congestion at Madhapur, Hyderabad',
    src: '/samples/madhapur-congestion.jpg',
    credit: 'CityOrdinary',
    licence: 'CC BY-SA 4.0',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Congestion_at_Madhapur.jpg',
    note: 'Daylight, mixed Indian traffic including auto-rickshaws (no COCO class).',
  },
  {
    id: 'hyderabad-motorcycles',
    label: 'Motorcycle traffic, Hyderabad',
    src: '/samples/hyderabad-motorcycles.jpg',
    credit: 'Oleg Yunakov',
    licence: 'CC BY-SA 4.0',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Hyderabad_motorcycle_traffic.jpg',
    note: 'Dense two-wheeler flow; tests the motorcycle class and occlusion handling.',
  },
  {
    id: 'gachibowli-traffic-laden',
    label: 'Traffic-laden flyover towards Gachibowli',
    src: '/samples/gachibowli-traffic-laden.jpg',
    credit: 'Tushar0034',
    licence: 'CC BY-SA 4.0',
    sourceUrl:
      'https://commons.wikimedia.org/wiki/File:Traffic_laden_flyover,_opened_towards_Gachibowli_to_ease_morning_office_going_traffic,_Nov_2025.jpg',
    note: 'Elevated camera angle, smaller vehicles.',
  },
  {
    id: 'kolkata-khana-crossing',
    label: 'Khana Crossing traffic jam, Kolkata',
    src: '/samples/kolkata-khana-crossing.jpg',
    credit: 'Sumit Surai',
    licence: 'CC BY-SA 4.0',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Calcutta_Traffic_Jam_Khana_Crossing.jpg',
    note: 'Street-level queue; buses and cars at close range.',
  },
  {
    id: 'cyber-towers-night',
    label: 'Cyber Towers Junction at night, Hyderabad',
    src: '/samples/cyber-towers-junction.jpg',
    credit: 'Tushar0034',
    licence: 'CC BY-SA 4.0',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Cyber_Towers_Junction,_Nov_2025.jpg',
    note: 'Night + headlight glare: an expected weak case, included deliberately.',
  },
  {
    id: 'tarnaka-empty',
    label: 'Tarnaka Junction, near-empty approach',
    src: '/samples/tarnaka-junction.jpg',
    credit: 'Adbh266',
    licence: 'CC BY-SA 4.0',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Tarnaka_Junction.jpg',
    note: 'Near-empty road: density should come out near zero.',
  },
];
