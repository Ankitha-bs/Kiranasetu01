import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Language,
  NearbyGoogleShop,
  RegisteredShopDirectoryEntry,
  UserLocation,
} from '../types';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION = '&copy; OpenStreetMap contributors';
const CARTO_TILE_URL =
  'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
const CARTO_ATTRIBUTION = '&copy; OpenStreetMap contributors &copy; CARTO';

function buildPrimaryPinIcon(mode: 'shop' | 'customer', lang: Language): L.DivIcon {
  const pinColor = mode === 'shop' ? '#B84A27' : '#1D4ED8';
  const pinLabel =
    mode === 'shop'
      ? lang === 'kn'
        ? 'ಹೊಸ ಅಂಗಡಿ ಪಿನ್'
        : 'NEW SHOP PIN'
      : lang === 'kn'
        ? 'ನಿಮ್ಮ ವಿಳಾಸ ಪಿನ್'
        : 'YOUR DELIVERY PIN';

  return L.divIcon({
    className: '',
    iconSize: [130, 34],
    iconAnchor: [65, 32],
    html: `<div style="display:flex;flex-direction:column;align-items:center;pointer-events:auto;">
      <div style="background:${pinColor};color:#fff;border:2px solid #fff;border-radius:9999px;padding:3px 10px;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.3);">${escapeHtml(pinLabel)}</div>
      <div style="width:9px;height:9px;margin-top:-5px;transform:rotate(45deg);background:${pinColor};border-right:2px solid #fff;border-bottom:2px solid #fff;"></div>
    </div>`,
  });
}

export interface LeafletFallbackMapProps {
  mode: 'shop' | 'customer';
  lang: Language;
  pin: UserLocation;
  cameraTrigger: number;
  existingShops: RegisteredShopDirectoryEntry[];
  discoveredShops?: NearbyGoogleShop[];
  selectedExistingShopId?: string | null;
  selectedDiscoveredShopId?: string | null;
  heightClassName?: string;
  onPinMoved?: (lat: number, lng: number) => void;
  onSelectExistingShop?: (shopId: string) => void;
  onSelectDiscoveredShop?: (shop: NearbyGoogleShop) => void;
  draggablePin?: boolean;
}

export const LeafletFallbackMap: React.FC<LeafletFallbackMapProps> = ({
  mode,
  lang,
  pin,
  cameraTrigger,
  existingShops,
  discoveredShops = [],
  selectedExistingShopId = null,
  selectedDiscoveredShopId = null,
  heightClassName = 'h-[245px]',
  onPinMoved,
  onSelectExistingShop,
  onSelectDiscoveredShop,
  draggablePin = true,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const pinMarkerRef = useRef<L.Marker | null>(null);
  const existingLayerRef = useRef<L.LayerGroup | null>(null);
  const discoveredLayerRef = useRef<L.LayerGroup | null>(null);
  const lastTriggerRef = useRef<number>(0);
  const tileFallbackUsedRef = useRef(false);
  const tileErrorCountRef = useRef(0);
  const [tilesUnavailable, setTilesUnavailable] = useState(false);

  const onPinMovedRef = useRef(onPinMoved);
  onPinMovedRef.current = onPinMoved;
  const onSelectExistingRef = useRef(onSelectExistingShop);
  onSelectExistingRef.current = onSelectExistingShop;
  const onSelectDiscoveredRef = useRef(onSelectDiscoveredShop);
  onSelectDiscoveredRef.current = onSelectDiscoveredShop;
  const draggablePinRef = useRef(draggablePin);
  draggablePinRef.current = draggablePin;
  const initialPinRef = useRef(pin);
  const initialModeRef = useRef(mode);
  const initialLangRef = useRef(lang);

  // Initialize Leaflet map once and keep it alive across lang/mode toggles
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    tileFallbackUsedRef.current = false;
    tileErrorCountRef.current = 0;
    setTilesUnavailable(false);

    const map = L.map(el, {
      center: [initialPinRef.current.lat, initialPinRef.current.lng],
      zoom: 15,
      zoomControl: true,
    });

    const attachTileLayer = (url: string, attribution: string) => {
      const layer = L.tileLayer(url, {
        attribution,
        maxZoom: 19,
        crossOrigin: true,
      });

      layer.on('load', () => {
        tileErrorCountRef.current = 0;
        setTilesUnavailable(false);
      });

      layer.on('tileerror', () => {
        tileErrorCountRef.current += 1;
        if (tileErrorCountRef.current >= 3) {
          if (!tileFallbackUsedRef.current) {
            tileFallbackUsedRef.current = true;
            tileErrorCountRef.current = 0;
            if (tileLayerRef.current) {
              map.removeLayer(tileLayerRef.current);
            }
            tileLayerRef.current = attachTileLayer(CARTO_TILE_URL, CARTO_ATTRIBUTION);
          } else {
            setTilesUnavailable(true);
          }
        }
      });

      layer.addTo(map);
      return layer;
    };

    tileLayerRef.current = attachTileLayer(OSM_TILE_URL, OSM_ATTRIBUTION);

    const existingLayer = L.layerGroup().addTo(map);
    const discoveredLayer = L.layerGroup().addTo(map);

    const primaryMarker = L.marker(
      [initialPinRef.current.lat, initialPinRef.current.lng],
      {
        icon: buildPrimaryPinIcon(initialModeRef.current, initialLangRef.current),
        draggable: draggablePinRef.current,
        zIndexOffset: 900,
      }
    ).addTo(map);

    primaryMarker.on('dragend', () => {
      if (!draggablePinRef.current) return;
      const pos = primaryMarker.getLatLng();
      onPinMovedRef.current?.(
        Number(pos.lat.toFixed(6)),
        Number(pos.lng.toFixed(6))
      );
    });

    map.on('click', (ev: L.LeafletMouseEvent) => {
      if (!draggablePinRef.current) return;
      onPinMovedRef.current?.(
        Number(ev.latlng.lat.toFixed(6)),
        Number(ev.latlng.lng.toFixed(6))
      );
    });

    mapRef.current = map;
    pinMarkerRef.current = primaryMarker;
    existingLayerRef.current = existingLayer;
    discoveredLayerRef.current = discoveredLayer;

    // Ensure Leaflet recalculates container dimensions cleanly inside modals, lazy Suspense boundaries, & responsive layouts
    const rafId = window.requestAnimationFrame(() => map.invalidateSize({ animate: false }));
    const t1 = window.setTimeout(() => map.invalidateSize({ animate: false }), 150);
    const t2 = window.setTimeout(() => map.invalidateSize({ animate: false }), 450);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        map.invalidateSize({ animate: false });
      });
      observer.observe(el);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      pinMarkerRef.current = null;
      existingLayerRef.current = null;
      discoveredLayerRef.current = null;
    };
  }, []);

  // Update primary pin icon & draggability in-place without recreating the map
  useEffect(() => {
    const marker = pinMarkerRef.current;
    if (!marker) return;
    marker.setIcon(buildPrimaryPinIcon(mode, lang));
    if (marker.dragging) {
      if (draggablePin) {
        marker.dragging.enable();
      } else {
        marker.dragging.disable();
      }
    }
  }, [mode, lang, draggablePin]);

  useEffect(() => {
    const marker = pinMarkerRef.current;
    const map = mapRef.current;
    if (!marker || !map) return;
    marker.setLatLng([pin.lat, pin.lng]);
    if (cameraTrigger > 0 && cameraTrigger !== lastTriggerRef.current) {
      lastTriggerRef.current = cameraTrigger;
      map.invalidateSize({ animate: false });
      map.setView([pin.lat, pin.lng], Math.max(map.getZoom(), 16), {
        animate: true,
      });
    }
  }, [pin.lat, pin.lng, cameraTrigger]);

  useEffect(() => {
    const layer = existingLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const shop of existingShops) {
      const isSelected = selectedExistingShopId === shop.shopId;
      const icon = L.divIcon({
        className: '',
        iconSize: [120, 28],
        iconAnchor: [60, 26],
        html: `<div style="display:flex;flex-direction:column;align-items:center;">
          <div style="background:${isSelected ? '#14532D' : '#236B48'};color:#fff;border:2px solid #fff;border-radius:9999px;padding:2px 8px;font-size:10px;font-weight:700;white-space:nowrap;max-width:125px;overflow:hidden;text-overflow:ellipsis;box-shadow:0 3px 8px rgba(0,0,0,0.28);">${escapeHtml(shop.nameEn)}</div>
          <div style="width:7px;height:7px;margin-top:-4px;transform:rotate(45deg);background:${isSelected ? '#14532D' : '#236B48'};border-right:1.5px solid #fff;border-bottom:1.5px solid #fff;"></div>
        </div>`,
      });
      const marker = L.marker([shop.lat, shop.lng], {
        icon,
        zIndexOffset: isSelected ? 500 : 250,
      });
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectExistingRef.current?.(shop.shopId);
      });
      marker.bindTooltip(`${shop.nameEn} (Registered KiranaSetu Shop)`);
      marker.addTo(layer);
    }
  }, [existingShops, selectedExistingShopId]);

  useEffect(() => {
    const layer = discoveredLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const shop of discoveredShops) {
      const isSelected = selectedDiscoveredShopId === shop.id;
      const isSupermarket = shop.category === 'supermarket';
      const accent = isSupermarket ? '#4338CA' : '#0F766E';
      const bg = isSelected ? accent : isSupermarket ? '#EEF2FF' : '#F0FDFA';
      const fg = isSelected ? '#FFFFFF' : isSupermarket ? '#3730A3' : '#115E59';
      const shortName =
        shop.name.length > 18 ? `${shop.name.slice(0, 17).trimEnd()}…` : shop.name;

      const icon = L.divIcon({
        className: '',
        iconSize: [120, 24],
        iconAnchor: [60, 12],
        html: `<div style="display:flex;align-items:center;justify-content:center;">
          <div style="background:${bg};color:${fg};border:1.5px solid ${accent};border-radius:9999px;padding:2px 8px;font-size:10px;font-weight:600;white-space:nowrap;box-shadow:0 2px 8px rgba(15,23,42,0.25);">${escapeHtml(shortName)}</div>
        </div>`,
      });
      const marker = L.marker([shop.lat, shop.lng], {
        icon,
        zIndexOffset: isSelected ? 650 : 120,
      });
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectDiscoveredRef.current?.(shop);
      });
      marker.bindTooltip(
        `${shop.name}${shop.primaryTypeDisplayName ? ` (${shop.primaryTypeDisplayName})` : ''}`
      );
      marker.addTo(layer);
    }
  }, [discoveredShops, selectedDiscoveredShopId]);

  return (
    <div className={`relative w-full ${heightClassName}`}>
      <div
        ref={containerRef}
        className="h-full w-full z-0"
        aria-label="Interactive neighborhood map"
      />
      {tilesUnavailable && (
        <div className="pointer-events-none absolute inset-x-2 bottom-2 z-[450] rounded-lg border border-amber-200 bg-amber-50/95 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 shadow-xs">
          {lang === 'kn'
            ? 'ನಕ್ಷೆಯ ಚಿತ್ರಗಳು ಲೋಡ್ ಆಗಲು ವಿಳಂಬವಾಗುತ್ತಿದೆ — ನೀವು ಇನ್ನೂ ಪಿನ್ ಅನ್ನು ಇರಿಸಬಹುದು ಅಥವಾ ವಿಳಾಸವನ್ನು ಕೈಯಾರೆ ನಮೂದಿಸಬಹುದು.'
            : 'Map background tiles are temporarily slow to load — you can still click/drag the pin or type your address manually.'}
        </div>
      )}
    </div>
  );
};
