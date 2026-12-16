import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { HYDERABAD_INTERSECTIONS } from '../data/demoDataset';
import { BottleneckItem, IntersectionMeta, SignalRecommendation } from '../types';
import { Crosshair, Layers, MapPin } from 'lucide-react';
import {
  PageHeader,
  Panel,
  SeverityChip,
  ProvenanceTag,
  EmptyState,
  severityFromVc,
  fmtInt,
  fmtVc,
  type Severity,
} from './ui';

interface MapViewProps {
  bottlenecks: BottleneckItem[];
  recommendations: SignalRecommendation[];
  onSelectIntersection?: (id: string) => void;
}

const SEV_HEX: Record<Severity, string> = {
  critical: '#e5484d',
  high: '#e07b39',
  moderate: '#d9a441',
  low: '#3d9d74',
  info: '#6b93c4',
  neutral: '#6e7b8c',
};

const SEV_LABEL: Record<Severity, string> = {
  critical: 'Severe',
  high: 'High',
  moderate: 'Moderate',
  low: 'Low',
  info: 'Info',
  neutral: 'Not flagged',
};

interface JunctionRisk {
  meta: IntersectionMeta;
  worst: BottleneckItem | null;
  flaggedCount: number;
  severity: Severity;
  recommendation?: SignalRecommendation;
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function popupHtml(j: JunctionRisk): string {
  const { meta, worst, recommendation: rec } = j;
  const color = SEV_HEX[j.severity];
  const rows = worst
    ? `
      <div style="display:flex;justify-content:space-between;gap:16px;">
        <span style="color:#a3aebc;">Worst approach</span>
        <strong>${escapeHtml(worst.approach)} · ${escapeHtml(worst.road_name)}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;gap:16px;margin-top:3px;">
        <span style="color:#a3aebc;">Peak V/C ratio</span>
        <strong style="color:${color};font-family:'IBM Plex Mono',monospace;">${fmtVc(worst.vc_ratio)}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;gap:16px;margin-top:3px;">
        <span style="color:#a3aebc;">Avg delay</span>
        <strong style="font-family:'IBM Plex Mono',monospace;">${fmtInt(worst.avg_delay_sec)}s</strong>
      </div>
      <div style="display:flex;justify-content:space-between;gap:16px;margin-top:3px;">
        <span style="color:#a3aebc;">Demand</span>
        <strong style="font-family:'IBM Plex Mono',monospace;">${fmtInt(worst.vehicles_per_min)} veh/min</strong>
      </div>`
    : `<div style="color:#a3aebc;">No approach at this junction is flagged as a bottleneck in the current dataset.</div>`;

  const recHtml = rec
    ? `<div style="margin-top:10px;padding-top:8px;border-top:1px solid #232e3d;font-size:11.5px;color:#a3aebc;">
         <span style="color:#e8ebef;font-weight:600;">Recommended green split</span><br/>
         <span style="font-family:'IBM Plex Mono',monospace;">
           N ${rec.recommended_timing.north_green}s · S ${rec.recommended_timing.south_green}s ·
           E ${rec.recommended_timing.east_green}s · W ${rec.recommended_timing.west_green}s
         </span>
         <span style="color:#6e7b8c;"> (${rec.recommended_timing.total_cycle_sec}s cycle, ${escapeHtml(rec.confidence.toLowerCase())} confidence)</span>
       </div>`
    : '';

  return `
    <div style="min-width:248px;max-width:300px;padding:14px 16px;font-family:Inter,system-ui,sans-serif;color:#e8ebef;">
      <div style="font-family:'IBM Plex Mono',monospace;font-size:10px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:#6e7b8c;">
        ${escapeHtml(meta.area)} · Hyderabad
      </div>
      <div style="font-size:15px;font-weight:650;letter-spacing:-.01em;margin-top:3px;">${escapeHtml(meta.name)}</div>
      <div style="font-size:11.5px;color:#a3aebc;margin-top:2px;">${escapeHtml(meta.corridor)}</div>
      <div style="margin-top:10px;">
        <span style="display:inline-flex;align-items:center;gap:6px;font-family:'IBM Plex Mono',monospace;font-size:10.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:${color};border:1px solid ${color};border-radius:3px;padding:2px 8px;">
          <span style="width:6px;height:6px;border-radius:50%;background:${color};"></span>${SEV_LABEL[j.severity]}${worst ? ` · ${escapeHtml(worst.congestion_level)} congestion` : ''}
        </span>
      </div>
      <div style="margin-top:10px;background:#0c1016;border:1px solid #1a222e;border-radius:4px;padding:9px 11px;font-size:11.5px;">
        ${rows}
      </div>
      ${recHtml}
      <div style="margin-top:10px;font-family:'IBM Plex Mono',monospace;font-size:9.5px;letter-spacing:.08em;text-transform:uppercase;color:#6e7b8c;">
        Synthetic demo dataset · not live traffic
      </div>
    </div>`;
}

export const MapView: React.FC<MapViewProps> = ({
  bottlenecks,
  recommendations,
  onSelectIntersection,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const labelLayerRef = useRef<L.LayerGroup | null>(null);
  const markersByIdRef = useRef<Map<string, L.Marker>>(new Map());
  const onSelectRef = useRef(onSelectIntersection);
  onSelectRef.current = onSelectIntersection;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showMarkers, setShowMarkers] = useState(true);
  const [showOverlay, setShowOverlay] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  const junctions: JunctionRisk[] = useMemo(
    () =>
      HYDERABAD_INTERSECTIONS.map((meta) => {
        const matches = bottlenecks.filter((b) => b.intersection_id === meta.id);
        const worst = matches.length
          ? matches.reduce((a, b) => (b.vc_ratio > a.vc_ratio ? b : a), matches[0])
          : null;
        return {
          meta,
          worst,
          flaggedCount: matches.length,
          severity: worst ? severityFromVc(worst.vc_ratio) : ('neutral' as Severity),
          recommendation: recommendations.find((r) => r.intersection_id === meta.id),
        };
      }),
    [bottlenecks, recommendations],
  );

  const ranked = useMemo(
    () =>
      [...junctions].sort(
        (a, b) => (b.worst?.vc_ratio ?? -1) - (a.worst?.vc_ratio ?? -1),
      ),
    [junctions],
  );

  const selected =
    junctions.find((j) => j.meta.id === selectedId) ?? ranked[0] ?? null;

  /* ---- Map initialisation (once).
     Basemap: OpenStreetMap standard tiles (keyless) with a CSS dark
     filter. CARTO's basemaps now serve "API KEY REQUIRED" watermark
     tiles to unauthenticated referers (the tiles load successfully, so
     a tileerror fallback never fires) — do not reintroduce them without
     a CARTO API key. ---- */
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [17.42, 78.43],
      zoom: 12,
      zoomControl: true,
      zoomSnap: 0.5,
      wheelPxPerZoomLevel: 90,
      scrollWheelZoom: true,
    });
    mapInstanceRef.current = map;

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
      className: 'uf-dark-tiles',
    }).addTo(map);

    overlayLayerRef.current = L.layerGroup().addTo(map);
    markerLayerRef.current = L.layerGroup().addTo(map);
    labelLayerRef.current = L.layerGroup().addTo(map);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markerLayerRef.current = null;
      overlayLayerRef.current = null;
      labelLayerRef.current = null;
      markersByIdRef.current.clear();
    };
  }, []);

  /* ---- Layer rebuild on data / toggle change ---- */
  useEffect(() => {
    const map = mapInstanceRef.current;
    const markerLayer = markerLayerRef.current;
    const overlayLayer = overlayLayerRef.current;
    const labelLayer = labelLayerRef.current;
    if (!map || !markerLayer || !overlayLayer || !labelLayer) return;

    markerLayer.clearLayers();
    overlayLayer.clearLayers();
    labelLayer.clearLayers();
    markersByIdRef.current.clear();

    junctions.forEach((j) => {
      const { meta, worst } = j;
      const color = SEV_HEX[j.severity];
      const latLng: L.LatLngExpression = [meta.lat, meta.lng];

      if (worst) {
        L.circle(latLng, {
          radius: 350 + worst.vc_ratio * 550,
          color,
          weight: 1,
          opacity: 0.55,
          fillColor: color,
          fillOpacity: 0.1,
          interactive: false,
        }).addTo(overlayLayer);
      }

      const size = j.severity === 'critical' ? 30 : 26;
      const icon = L.divIcon({
        className: 'uf-junction-marker',
        html: `<div role="img" aria-label="${escapeHtml(meta.name)} — ${SEV_LABEL[j.severity]}" style="
                 width:${size}px;height:${size}px;border-radius:50%;
                 background:#0f1319;border:2px solid ${color};
                 display:flex;align-items:center;justify-content:center;cursor:pointer;
                 box-shadow:0 4px 14px rgba(0,0,0,.55);">
                 <span style="width:9px;height:9px;border-radius:50%;background:${color};"></span>
               </div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      const marker = L.marker(latLng, { icon, keyboard: true, title: meta.name })
        .bindPopup(popupHtml(j), { closeButton: true, maxWidth: 320 })
        .on('click', () => {
          setSelectedId(meta.id);
          onSelectRef.current?.(meta.id);
        });
      marker.addTo(markerLayer);
      markersByIdRef.current.set(meta.id, marker);

      const label = L.marker(latLng, {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: 'uf-junction-label',
          html: `<div style="
                   transform:translate(-50%,-190%);white-space:nowrap;
                   font-family:'IBM Plex Mono',monospace;font-size:10px;font-weight:600;
                   letter-spacing:.04em;color:#e8ebef;background:rgba(11,14,19,.88);
                   border:1px solid #232e3d;border-radius:3px;padding:2px 6px;">
                   ${escapeHtml(meta.name.replace(' Junction', '').replace(' Flyover X Roads', ''))}
                   ${worst ? `<span style="color:${color};"> ${fmtVc(worst.vc_ratio)}</span>` : ''}
                 </div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        }),
      });
      label.addTo(labelLayer);
    });

    const sync = (layer: L.LayerGroup, visible: boolean) => {
      if (visible && !map.hasLayer(layer)) layer.addTo(map);
      if (!visible && map.hasLayer(layer)) map.removeLayer(layer);
    };
    sync(markerLayer, showMarkers);
    sync(overlayLayer, showOverlay);
    sync(labelLayer, showLabels);
  }, [junctions, showMarkers, showOverlay, showLabels]);

  const selectJunction = (j: JunctionRisk, fly: boolean) => {
    setSelectedId(j.meta.id);
    onSelectIntersection?.(j.meta.id);
    const map = mapInstanceRef.current;
    if (fly && map) {
      map.flyTo([j.meta.lat, j.meta.lng], Math.max(map.getZoom(), 14), { duration: 0.9 });
      const marker = markersByIdRef.current.get(j.meta.id);
      if (marker && showMarkers) {
        window.setTimeout(() => marker.openPopup(), 950);
      }
    }
  };

  const resetView = () => {
    mapInstanceRef.current?.flyTo([17.42, 78.43], 12, { duration: 0.9 });
    mapInstanceRef.current?.closePopup();
  };

  const layerToggles: {
    label: string;
    pressed: boolean;
    toggle: () => void;
  }[] = [
    { label: 'Junction markers', pressed: showMarkers, toggle: () => setShowMarkers((v) => !v) },
    { label: 'Congestion overlay', pressed: showOverlay, toggle: () => setShowOverlay((v) => !v) },
    { label: 'Labels', pressed: showLabels, toggle: () => setShowLabels((v) => !v) },
  ];

  return (
    <div className="uf-page">
      <PageHeader
        eyebrow="Geospatial intelligence · Greater Hyderabad"
        title="Corridor congestion map"
        description="Severity-coloured junctions across the monitored corridors. Select a junction on the map or from the ranked list to inspect its worst approach and recommended signal split."
        provenance="synthetic"
        provenanceLabel="Synthetic demo dataset"
        actions={
          <button type="button" className="uf-btn" onClick={resetView}>
            <Crosshair className="h-3.5 w-3.5" aria-hidden />
            Reset view
          </button>
        }
      />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* ---------- Map panel ---------- */}
        <section aria-label="Hyderabad junction congestion map" className="uf-panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Map layers">
              <span className="uf-eyebrow mr-1 flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5" aria-hidden /> Layers
              </span>
              {layerToggles.map((t) => (
                <button
                  key={t.label}
                  type="button"
                  aria-pressed={t.pressed}
                  onClick={t.toggle}
                  className="uf-btn"
                  style={
                    t.pressed
                      ? { borderColor: 'var(--color-signal-dim)', color: 'var(--color-signal)' }
                      : { color: 'var(--color-faint)' }
                  }
                >
                  {t.label}
                </button>
              ))}
            </div>
            <span className="uf-num text-[11px] text-faint">
              'Base map: OpenStreetMap (dark-filtered, keyless)'
              {' · '}
              {junctions.length} junctions
            </span>
          </div>

          <div
            ref={mapContainerRef}
            className="h-[calc(100vh-300px)] min-h-[520px] w-full bg-graphite-950"
            role="application"
            aria-label="Interactive map of Hyderabad junctions coloured by congestion severity. Use the ranked junction list beside the map as a keyboard-accessible alternative."
          />

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line-soft px-4 py-3 text-xs text-steel">
            <span className="uf-eyebrow">Worst-approach V/C</span>
            {(
              [
                ['critical', 'Severe ≥ 0.92'],
                ['high', 'High 0.82–0.91'],
                ['moderate', 'Moderate 0.65–0.81'],
                ['low', 'Low < 0.65'],
                ['neutral', 'Not flagged'],
              ] as [Severity, string][]
            ).map(([sev, label]) => (
              <span key={sev} className="flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 flex-none rounded-full border-2 bg-graphite-850"
                  style={{ borderColor: SEV_HEX[sev] }}
                  aria-hidden
                />
                {label}
              </span>
            ))}
            <span className="ml-auto flex items-center gap-2">
              <ProvenanceTag kind="synthetic" />
              <span className="text-faint">Overlay radius scales with V/C; not a measured queue footprint.</span>
            </span>
          </div>
        </section>

        {/* ---------- Ranked list + selected detail ---------- */}
        <div className="space-y-4">
          <Panel
            eyebrow="Ranked by worst-approach V/C"
            title="Junctions by risk"
            pad={false}
          >
            {ranked.length === 0 ? (
              <EmptyState title="No junctions" detail="No intersection metadata is available." />
            ) : (
              <ul className="divide-y divide-line-soft" aria-label="Junctions ranked by congestion risk">
                {ranked.map((j, i) => {
                  const isSelected = selected?.meta.id === j.meta.id;
                  return (
                    <li key={j.meta.id}>
                      <button
                        type="button"
                        onClick={() => selectJunction(j, true)}
                        aria-current={isSelected ? 'true' : undefined}
                        aria-label={`${j.meta.name}, ${j.meta.area}. ${
                          j.worst
                            ? `${j.worst.congestion_level} congestion, V/C ${fmtVc(j.worst.vc_ratio)} on the ${j.worst.approach} approach`
                            : 'No bottleneck flagged'
                        }. Fly to junction on map.`}
                        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-graphite-700/50"
                        style={
                          isSelected
                            ? { background: 'rgba(233,161,59,0.06)', boxShadow: 'inset 2px 0 0 var(--color-signal)' }
                            : undefined
                        }
                      >
                        <span className="uf-num w-6 flex-none text-xs text-faint">
                          {String(i + 1).padStart(2, '0')}
                        </span>
                        <span
                          className="h-3 w-3 flex-none rounded-full border-2 bg-graphite-850"
                          style={{ borderColor: SEV_HEX[j.severity] }}
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-paper">
                            {j.meta.name}
                          </span>
                          <span className="block truncate text-xs text-steel">
                            {j.meta.area}
                            {j.worst ? ` · ${j.worst.approach} approach` : ' · no bottleneck flagged'}
                          </span>
                        </span>
                        <span className="uf-num flex-none text-sm font-semibold" style={{ color: SEV_HEX[j.severity] }}>
                          {j.worst ? fmtVc(j.worst.vc_ratio) : '—'}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          {selected && (
            <Panel eyebrow={`${selected.meta.area} · ${selected.meta.id}`} title="Selected junction">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="flex items-center gap-2 text-base font-semibold tracking-tight text-paper">
                    <MapPin className="h-4 w-4 flex-none text-signal" aria-hidden />
                    {selected.meta.name}
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-steel">{selected.meta.corridor}</p>
                </div>
                <SeverityChip
                  severity={selected.severity}
                  label={
                    selected.worst
                      ? `${selected.worst.congestion_level} congestion`
                      : 'Not flagged'
                  }
                />
              </div>

              {selected.worst ? (
                <dl className="uf-inset mt-4 grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-3.5 text-xs">
                  <div>
                    <dt className="uf-eyebrow">Worst approach</dt>
                    <dd className="mt-1 text-[13px] text-paper">
                      {selected.worst.approach} · {selected.worst.road_name}
                    </dd>
                  </div>
                  <div>
                    <dt className="uf-eyebrow">Peak V/C</dt>
                    <dd className="uf-num mt-1 text-[13px] font-semibold" style={{ color: SEV_HEX[selected.severity] }}>
                      {fmtVc(selected.worst.vc_ratio)}
                    </dd>
                  </div>
                  <div>
                    <dt className="uf-eyebrow">Avg delay</dt>
                    <dd className="uf-num mt-1 text-[13px] text-paper">
                      {fmtInt(selected.worst.avg_delay_sec)}s
                    </dd>
                  </div>
                  <div>
                    <dt className="uf-eyebrow">Demand / capacity</dt>
                    <dd className="uf-num mt-1 text-[13px] text-paper">
                      {fmtInt(selected.worst.vehicles_per_min)} / {fmtInt(selected.worst.capacity_per_min)} veh/min
                    </dd>
                  </div>
                  <div>
                    <dt className="uf-eyebrow">Queue growth</dt>
                    <dd className="uf-num mt-1 text-[13px] text-paper">
                      {fmtInt(selected.worst.queue_growth_rate)} veh/min
                    </dd>
                  </div>
                  <div>
                    <dt className="uf-eyebrow">Flagged approaches</dt>
                    <dd className="uf-num mt-1 text-[13px] text-paper">{selected.flaggedCount}</dd>
                  </div>
                  {selected.worst.incident && selected.worst.incident !== 'None' && (
                    <div className="col-span-2">
                      <dt className="uf-eyebrow">Incident</dt>
                      <dd className="mt-1 text-[13px] text-sev-high">{selected.worst.incident}</dd>
                    </div>
                  )}
                </dl>
              ) : (
                <p className="mt-4 text-[13px] leading-relaxed text-steel">
                  No approach at this junction is flagged as a bottleneck in the current dataset,
                  so no V/C or delay figure is shown rather than an assumed one.
                </p>
              )}

              {selected.recommendation && (
                <div className="mt-4 border-t border-line-soft pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="uf-eyebrow">Recommended green split</span>
                    <ProvenanceTag kind="estimated" label={`${selected.recommendation.confidence} confidence`} />
                  </div>
                  <p className="uf-num mt-2 text-[13px] text-paper">
                    N {selected.recommendation.recommended_timing.north_green}s · S{' '}
                    {selected.recommendation.recommended_timing.south_green}s · E{' '}
                    {selected.recommendation.recommended_timing.east_green}s · W{' '}
                    {selected.recommendation.recommended_timing.west_green}s
                    <span className="text-faint">
                      {' '}
                      ({selected.recommendation.recommended_timing.total_cycle_sec}s cycle)
                    </span>
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-steel">
                    Critical movement: {selected.recommendation.critical_movement}
                  </p>
                </div>
              )}

              <div className="mt-4 border-t border-line-soft pt-4">
                <span className="uf-eyebrow">Approaches</span>
                <ul className="mt-2 space-y-1.5 text-xs text-steel">
                  {(Object.entries(selected.meta.approaches) as [string, { road_name: string; lanes: number; speed_limit: number }][]).map(([dir, a]) => (
                    <li key={dir} className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate">
                        <span className="text-paper">{dir}</span> · {a.road_name}
                      </span>
                      <span className="uf-num flex-none text-faint">
                        {a.lanes} lanes · {a.speed_limit} km/h
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
};
