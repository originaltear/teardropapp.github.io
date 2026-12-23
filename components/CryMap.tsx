/** A small map of one person's cries, for their profile. */
import { useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import MapView, { type Region } from 'react-native-maps';
import Supercluster from 'supercluster';
import { DARK_MAP_STYLE } from '../lib/map-style';
import { isQuickEmotion } from '../lib/emotions';
import { selection } from '../lib/haptics';
import { byCountry, fitsOneMap, regionFor, startRegion, type ProfileCry } from '../lib/profile-cries';
import { TEXT_PRIMARY, TEXT_SECONDARY } from '../lib/colors';
import { ClusterPin, EmotionPin } from './MapMarkers';

/** Closest it zooms by itself: past this, cries at one address never come apart. */
const MAX_ZOOM = 16;

type Tally = Record<string, number>;

export function CryMap({ cries, height, onOpen, onOpenMany }: {
  cries: ProfileCry[];
  height: number;
  onOpen: (cry: ProfileCry) => void;
  /** Several cries on the same spot, which no zoom can separate. */
  onOpenMany: (cries: ProfileCry[]) => void;
}) {
  const mapRef = useRef<MapView>(null);
  const placed = useMemo(() => cries.filter(c => c.latitude && c.longitude), [cries]);
  const [first] = useState(() => startRegion(placed));
  const [region, setRegion] = useState<Region>(first);

  const index = useMemo(() => {
    const i = new Supercluster<{ cry: ProfileCry }, { tally: Tally }>({
      // Half of what the big map uses. These are all one person's, so each cry
      // gets its own drop, and only those that would cover each other are counted.
      radius: 24, maxZoom: 18, minPoints: 2,
      map: ({ cry }) => ({ tally: (isQuickEmotion(cry.emotion) ? {} : { [cry.emotion]: 1 }) as Tally }),
      reduce: (acc, props) => {
        for (const [k, v] of Object.entries(props.tally)) acc.tally[k] = (acc.tally[k] ?? 0) + v;
      },
    });
    i.load(placed.map(cry => ({
      type: 'Feature', properties: { cry },
      geometry: { type: 'Point', coordinates: [cry.longitude, cry.latitude] },
    })));
    return i;
  }, [placed]);

  const pins = useMemo(() => {
    const zoom = Math.round(Math.log2(360 / Math.max(region.longitudeDelta, 0.0001)));
    return index.getClusters([
      region.longitude - region.longitudeDelta / 2, region.latitude - region.latitudeDelta / 2,
      region.longitude + region.longitudeDelta / 2, region.latitude + region.latitudeDelta / 2,
    ], Math.min(Math.max(zoom, 0), 20));
  }, [index, region]);

  function openCluster(id: number, latitude: number, longitude: number) {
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
        {pins.map(pin => {
          const [longitude, latitude] = pin.geometry.coordinates;
          const p = pin.properties;
          return 'cluster' in p ? (
            <ClusterPin
              key={`cluster-${p.cluster_id}`} latitude={latitude} longitude={longitude}
              count={p.point_count} tally={p.tally}
              onPress={() => openCluster(p.cluster_id, latitude, longitude)}
            />
          ) : (
            <EmotionPin
              key={p.cry.id} latitude={latitude} longitude={longitude}
              emotion={p.cry.emotion} onPress={() => onOpen(p.cry)}
            />
          );
        })}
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
