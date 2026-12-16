import { IntersectionMeta, TrafficRecord } from '../types';

export const HYDERABAD_INTERSECTIONS: IntersectionMeta[] = [
  {
    id: 'HYD-INT-01',
    name: 'Cyber Towers Junction',
    area: 'HITEC City',
    city: 'Hyderabad',
    lat: 17.4504,
    lng: 78.3808,
    corridor: 'HITEC City – Madhapur IT Corridor',
    approaches: {
      North: { road_name: 'HITEC City Main Rd', lanes: 3, speed_limit: 50 },
      South: { road_name: 'Mindspace Rd', lanes: 3, speed_limit: 50 },
      East: { road_name: 'Madhapur Main Rd', lanes: 2, speed_limit: 40 },
      West: { road_name: 'HICC Novotel Rd', lanes: 2, speed_limit: 40 },
    },
  },
  {
    id: 'HYD-INT-02',
    name: 'Gachibowli Flyover X Roads',
    area: 'Gachibowli',
    city: 'Hyderabad',
    lat: 17.4401,
    lng: 78.3489,
    corridor: 'Outer Ring Road – Financial District Belt',
    approaches: {
      North: { road_name: 'Outer Ring Road Access', lanes: 4, speed_limit: 60 },
      South: { road_name: 'Old Mumbai Highway', lanes: 3, speed_limit: 50 },
      East: { road_name: 'Financial District Rd', lanes: 3, speed_limit: 50 },
      West: { road_name: 'IIIT Hyderabad Rd', lanes: 2, speed_limit: 40 },
    },
  },
  {
    id: 'HYD-INT-03',
    name: 'Jubilee Hills Checkpost',
    area: 'Jubilee Hills',
    city: 'Hyderabad',
    lat: 17.4325,
    lng: 78.4071,
    corridor: 'Jubilee Hills – Banjara Hills Arterial',
    approaches: {
      North: { road_name: 'Road No. 36', lanes: 3, speed_limit: 50 },
      South: { road_name: 'Road No. 45 Link', lanes: 3, speed_limit: 50 },
      East: { road_name: 'Film Nagar Rd', lanes: 2, speed_limit: 40 },
      West: { road_name: 'Banjara Hills Rd No. 12', lanes: 2, speed_limit: 40 },
    },
  },
  {
    id: 'HYD-INT-04',
    name: 'Begumpet Airport Junction',
    area: 'Begumpet',
    city: 'Hyderabad',
    lat: 17.4452,
    lng: 78.4682,
    corridor: 'Sardar Patel Road Expressway Corridor',
    approaches: {
      North: { road_name: 'Sardar Patel Rd (Secunderabad)', lanes: 3, speed_limit: 60 },
      South: { road_name: 'Rashtrapati Rd Link', lanes: 2, speed_limit: 50 },
      East: { road_name: 'Paradise Circle Rd', lanes: 3, speed_limit: 50 },
      West: { road_name: 'Somajiguda Flyover Rd', lanes: 3, speed_limit: 50 },
    },
  },
  {
    id: 'HYD-INT-05',
    name: 'LB Nagar Circle',
    area: 'LB Nagar',
    city: 'Hyderabad',
    lat: 17.3457,
    lng: 78.5522,
    corridor: 'NH-65 Vijayawada Highway Junction',
    approaches: {
      North: { road_name: 'Nagole Rd', lanes: 3, speed_limit: 50 },
      South: { road_name: 'Sagar Ring Rd', lanes: 3, speed_limit: 50 },
      East: { road_name: 'Vijayawada Highway (NH-65)', lanes: 4, speed_limit: 60 },
      West: { road_name: 'Dilsukhnagar Main Rd', lanes: 3, speed_limit: 50 },
    },
  },
  {
    id: 'HYD-INT-06',
    name: 'Punjagutta X Roads',
    area: 'Punjagutta',
    city: 'Hyderabad',
    lat: 17.4265,
    lng: 78.4526,
    corridor: 'Ameerpet – Somajiguda Urban Trunk',
    approaches: {
      North: { road_name: 'Ameerpet Metro Corridor', lanes: 3, speed_limit: 50 },
      South: { road_name: 'Raj Bhavan Rd', lanes: 3, speed_limit: 50 },
      East: { road_name: 'Khairatabad Flyover Rd', lanes: 3, speed_limit: 50 },
      West: { road_name: 'Nagarjuna Circle Rd', lanes: 2, speed_limit: 40 },
    },
  },
];

// Helper to generate realistic 24-hour time-series data with morning and evening peaks
export function generateHyderabadDemoData(): TrafficRecord[] {
  const records: TrafficRecord[] = [];
  const hours = [
    '06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30',
    '10:00', '10:30', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00',
    '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00'
  ];

  HYDERABAD_INTERSECTIONS.forEach((intersection) => {
    Object.entries(intersection.approaches).forEach(([approach, meta]) => {
      hours.forEach((time) => {
        const [h, m] = time.split(':').map(Number);
        const floatHour = h + m / 60;

        // Morning Peak: 08:00 to 10:30 (Peak at 09:00)
        const morningPeakFactor = Math.exp(-Math.pow(floatHour - 9.0, 2) / 1.5);
        // Evening Peak: 17:30 to 20:30 (Peak at 18:45)
        const eveningPeakFactor = Math.exp(-Math.pow(floatHour - 18.75, 2) / 1.8);
        
        const baseDemand = meta.lanes * 12; // Base vehicles per minute
        
        // Directional asymmetry (e.g. IT Corridors have heavy inbound North/East in morning, South/West in evening)
        let directionMultiplier = 1.0;
        if (approach === 'North' || approach === 'East') {
          directionMultiplier = morningPeakFactor > 0.4 ? 1.4 : (eveningPeakFactor > 0.4 ? 0.8 : 1.0);
        } else {
          directionMultiplier = morningPeakFactor > 0.4 ? 0.8 : (eveningPeakFactor > 0.4 ? 1.4 : 1.0);
        }

        // Cyber Towers and Gachibowli experience heavier IT commute peaks
        let locationFactor = 1.0;
        if (intersection.id === 'HYD-INT-01' || intersection.id === 'HYD-INT-02') {
          locationFactor = 1.25;
        } else if (intersection.id === 'HYD-INT-05') {
          locationFactor = 1.15;
        }

        const peakEffect = Math.max(morningPeakFactor, eveningPeakFactor);
        const noise = (Math.sin(floatHour * 7 + (approach === 'North' ? 1 : 2)) * 0.1);
        
        let vpm = Math.round(baseDemand * (1 + peakEffect * 1.6 * directionMultiplier) * locationFactor * (1 + noise));
        vpm = Math.max(5, vpm);

        // Simulated turning ratios
        let leftRatio = 0.20;
        let rightRatio = 0.25;
        let straightRatio = 0.55;

        if (approach === 'North') { leftRatio = 0.30; straightRatio = 0.50; rightRatio = 0.20; }
        if (approach === 'West') { leftRatio = 0.15; straightRatio = 0.50; rightRatio = 0.35; }

        // Introduce synthetic incident flags during peak windows for realism
        let incident = 'None';
        if (intersection.id === 'HYD-INT-01' && approach === 'North' && time >= '08:30' && time <= '09:30') {
          incident = 'Roadwork on Left Lane';
          vpm = Math.round(vpm * 1.15); // Artificial congestion bump
        } else if (intersection.id === 'HYD-INT-02' && approach === 'East' && time >= '18:00' && time <= '19:00') {
          incident = 'Vehicle Breakdown';
          vpm = Math.round(vpm * 1.2);
        } else if (intersection.id === 'HYD-INT-05' && approach === 'South' && time >= '17:30' && time <= '18:30') {
          incident = 'Minor Collision';
          vpm = Math.round(vpm * 1.18);
        }

        records.push({
          timestamp: time,
          intersection_id: intersection.id,
          intersection_name: intersection.name,
          approach: approach,
          road_name: meta.road_name,
          vehicles_per_minute: vpm,
          lanes: meta.lanes,
          speed_limit: meta.speed_limit,
          left_turn_ratio: leftRatio,
          straight_ratio: straightRatio,
          right_turn_ratio: rightRatio,
          incident: incident,
        });
      });
    });
  });

  return records;
}

export function convertRecordsToCSV(records: TrafficRecord[]): string {
  const headers = [
    'timestamp',
    'intersection_id',
    'approach',
    'vehicles_per_minute',
    'lanes',
    'speed_limit',
    'left_turn_ratio',
    'straight_ratio',
    'right_turn_ratio',
    'incident'
  ];

  const rows = records.map((r) => [
    r.timestamp,
    r.intersection_id,
    r.approach,
    r.vehicles_per_minute,
    r.lanes,
    r.speed_limit,
    r.left_turn_ratio,
    r.straight_ratio,
    r.right_turn_ratio,
    r.incident
  ].join(','));

  return [headers.join(','), ...rows].join('\n');
}

export const INITIAL_DEMO_RECORDS = generateHyderabadDemoData();
export const INITIAL_DEMO_CSV = convertRecordsToCSV(INITIAL_DEMO_RECORDS);
