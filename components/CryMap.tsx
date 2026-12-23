/** A small map of one person's cries, for their profile. */
import { useMemo, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import MapView, { type Region } from 'react-native-maps';
import Supercluster from 'supercluster';
import { DARK_MAP_STYLE } from '../lib/map-style';
import { isQuickEmotion } from '../lib/emotions';
import { regionFor, type ProfileCry } from '../lib/profile-cries';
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
  const [first] = useState(() => regionFor(placed));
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
    </View>
  );
}

const s = StyleSheet.create({
  box: {
    marginHorizontal: 20, marginTop: 14, overflow: 'hidden',
    borderRadius: 16, borderWidth: 1, borderColor: '#1f2937', backgroundColor: '#1a2233',
  },
});
