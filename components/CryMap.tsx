/** A small map of one person's cries, for their profile. */
import { useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import MapView, { type Region } from 'react-native-maps';
import Supercluster from 'supercluster';
import { DARK_MAP_STYLE } from '../lib/map-style';
import { selection } from '../lib/haptics';
import { byCountry, fanOut, fitsOneMap, regionFor, startRegion, type ProfileCry } from '../lib/profile-cries';
import { TEXT_PRIMARY, TEXT_SECONDARY } from '../lib/colors';
import { EmotionPin } from './MapMarkers';

/** Closest it zooms by itself: past this, cries at one address never come apart. */
const MAX_ZOOM = 16;

/** The most drops drawn in one pile. Past this they are only a blob. */
const PILE = 40;

export function CryMap({ cries, height, onOpen, onOpenMany }: {
  cries: ProfileCry[];
  height: number;
  onOpen: (cry: ProfileCry) => void;
  /** Several cries on the same spot, which no zoom can separate. */
  onOpenMany: (cries: ProfileCry[]) => void;
}) {
  const { width } = useWindowDimensions();
  const mapRef = useRef<MapView>(null);
  const placed = useMemo(() => cries.filter(c => c.latitude && c.longitude), [cries]);
  const [first] = useState(() => startRegion(placed));
  const [region, setRegion] = useState<Region>(first);

  // Every cry is its own drop, never a number: these are all one person's.
  // Cries that would cover each other are found with the same grouping the big
  // map uses, and then fanned out instead of counted.
  const index = useMemo(() => {
    const i = new Supercluster<{ cry: ProfileCry }>({ radius: 24, maxZoom: 18, minPoints: 2 });
    i.load(placed.map(cry => ({
      type: 'Feature', properties: { cry },
      geometry: { type: 'Point', coordinates: [cry.longitude, cry.latitude] },
    })));
    return i;
  }, [placed]);

  const drops = useMemo(() => {
    const zoom = Math.round(Math.log2(360 / Math.max(region.longitudeDelta, 0.0001)));
    const perX = region.longitudeDelta / (width - 40), perY = region.latitudeDelta / height;
    return index.getClusters([
      region.longitude - region.longitudeDelta / 2, region.latitude - region.latitudeDelta / 2,
      region.longitude + region.longitudeDelta / 2, region.latitude + region.latitudeDelta / 2,
    ], Math.min(Math.max(zoom, 0), 20)).flatMap(spot => {
      const [longitude, latitude] = spot.geometry.coordinates;
      const p = spot.properties;
      if (!('cluster' in p)) return [{ cry: p.cry, latitude, longitude, press: () => onOpen(p.cry) }];
      const press = () => openPile(p.cluster_id, latitude, longitude);
      return index.getLeaves(p.cluster_id, PILE).map((leaf, i) => {
        const { x, y } = fanOut(i);
        return { cry: leaf.properties.cry, latitude: latitude + y * perY, longitude: longitude + x * perX, press };
      });
    });
  }, [index, region, width, height, onOpen]);

  function openPile(id: number, latitude: number, longitude: number) {
    const zoom = index.getClusterExpansionZoom(id);
    if (zoom > MAX_ZOOM) {
      onOpenMany(index.getLeaves(id, Infinity).map(l => l.properties.cry));
      return;
    }
    // One step further than where they split: the map widens the view to fit its
    // own shape, and landing exactly on the edge left them together.
    const delta = 360 / Math.pow(2, zoom + 1);
    mapRef.current?.animateToRegion({ latitude, longitude, latitudeDelta: delta, longitudeDelta: delta }, 400);
  }

  // More than one country: a way to each, so none is out of sight unnoticed.
  const countries = useMemo(() => byCountry(placed), [placed]);
  const chips = countries.length < 2 ? [] : [
    ...(fitsOneMap(placed) ? [{ name: 'All', cries: placed }] : []), ...countries,
  ];

  return (
    <View style={[s.box, { height }]}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={first}
        customMapStyle={DARK_MAP_STYLE}
        userInterfaceStyle="dark"   // Apple Maps ignores the style above
        showsUserLocation={false}
        showsMyLocationButton={false}
        toolbarEnabled={false}
        moveOnMarkerPress={false}
        rotateEnabled={false}
        pitchEnabled={false}
        onRegionChangeComplete={setRegion}
      >
        {drops.map(d => (
          <EmotionPin
            key={d.cry.id} latitude={d.latitude} longitude={d.longitude}
            emotion={d.cry.emotion} scale={0.8} onPress={d.press}
          />
        ))}
      </MapView>
      {chips.length ? (
        <ScrollView
          horizontal showsHorizontalScrollIndicator={false}
          style={s.chips} contentContainerStyle={s.chipsRow}
        >
          {chips.map(c => (
            <TouchableOpacity
              key={c.name} style={s.chip} activeOpacity={0.8}
              onPress={() => { selection(); mapRef.current?.animateToRegion(regionFor(c.cries), 700); }}
              accessibilityRole="button"
              accessibilityLabel={`Show ${c.name}, ${c.cries.length} ${c.cries.length === 1 ? 'cry' : 'cries'}`}
            >
              <Text style={s.chipName}>{c.name}</Text>
              <Text style={s.chipCount}>{c.cries.length}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  chips: { position: 'absolute', top: 0, left: 0, right: 0, flexGrow: 0 },
  chipsRow: { gap: 8, padding: 12 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36,
    paddingHorizontal: 13, borderRadius: 18,
    backgroundColor: 'rgba(13,17,23,0.92)', borderWidth: 1, borderColor: '#1f2937',
  },
  chipName: { color: TEXT_PRIMARY, fontSize: 13, fontWeight: '600' },
  chipCount: { color: TEXT_SECONDARY, fontSize: 13 },
  box: {
    marginHorizontal: 20, marginTop: 14, overflow: 'hidden',
    borderRadius: 16, borderWidth: 1, borderColor: '#1f2937', backgroundColor: '#1a2233',
  },
});
