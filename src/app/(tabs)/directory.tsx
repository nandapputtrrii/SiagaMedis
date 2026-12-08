import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  FlatList,
  TouchableOpacity,
  Linking,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { BehaviorSubject, combineLatest, of, Subject, Subscription } from 'rxjs';
import {
  debounceTime,
  distinctUntilChanged,
  filter,
  map,
  startWith,
  switchMap,
  catchError,
  tap,
} from 'rxjs/operators';

import { useEmergencyStore } from '../../stores/emergencyStore';
import { useLocationStore } from '../../stores/locationStore';
import { calculateHaversineDistance, formatDistance, calculateEtaMinutes } from '../../utils/haversine';
import { MedicalFacility } from '../../types/spatial';
import { FacilityDataService } from '../../services/facilityDataService';
import { FacilityRealtimeChange, RealtimeService } from '../../services/realtimeService';
import { NetworkService } from '../../services/networkService';

export default function DirectoryScreen() {
  const insets = useSafeAreaInsets();

  const facilities = useEmergencyStore((state) => state.facilities);
  const selectFacility = useEmergencyStore((state) => state.selectFacility);
  const currentLocation = useLocationStore((state) => state.currentLocation);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(facilities);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);

  const searchSubject$ = useMemo(() => new Subject<string>(), []);
  const facilitiesSubject$ = useMemo(
    () => new BehaviorSubject<MedicalFacility[]>([]),
    []
  );

  useEffect(() => {
    const subscription = combineLatest([
      searchSubject$.pipe(
        debounceTime(300),
        map((query) => {
          const normalizedQuery = query.trim().toLowerCase();
          return normalizedQuery.length === 1 ? '' : normalizedQuery;
        }),
        distinctUntilChanged(),
        // Pencarian hanya dijalankan untuk query kosong atau minimal dua karakter.
        filter((query) => query.length === 0 || query.length >= 2),
        startWith('')
      ),
      facilitiesSubject$,
    ])
      .pipe(
        switchMap(([query, currentFacilities]) => {
          setIsSearching(true);
          setSearchError(null);

          return FacilityDataService.searchFacilities(query, currentFacilities).pipe(
            // Catch di dalam switchMap menjaga stream pencarian tetap aktif setelah error.
            catchError((error: unknown) => {
              console.error('Gagal mencari fasilitas medis:', error);
              setSearchError('Pencarian gagal. Silakan coba lagi.');
              return of([]);
            }),
            tap((results) => {
              setSearchResults(results);
              setIsSearching(false);
            })
          );
        })
      )
      .subscribe();

    return () => {
      subscription.unsubscribe();
      searchSubject$.complete();
      facilitiesSubject$.complete();
    };
  }, [facilitiesSubject$, searchSubject$]);

  useEffect(() => {
    facilitiesSubject$.next(facilities);
  }, [facilities, facilitiesSubject$]);

  useEffect(() => {
    let active = true;
    let realtimeSubscription: Subscription | null = null;

    const updateSnapshot = (snapshot: {
      facilities: MedicalFacility[];
      lastUpdatedAt: number | null;
    }) => {
      useEmergencyStore.getState().setFacilities(snapshot.facilities);
      setLastUpdatedAt(snapshot.lastUpdatedAt);
    };

    const refreshFacilities = async () => {
      try {
        const snapshot = await FacilityDataService.fetchFacilities();
        if (!active) return;
        updateSnapshot(snapshot);
        setDataError(null);
      } catch (error) {
        console.error('Gagal menyegarkan fasilitas dari Supabase:', error);
        if (active) {
          setDataError('Data daring tidak tersedia. Menampilkan data terakhir yang tersimpan.');
        }
      }
    };

    const applyRealtimeChange = (change: FacilityRealtimeChange) => {
      if (change.type === 'connection-error') {
        setDataError(change.message);
        return;
      }

      const currentFacilities = useEmergencyStore.getState().facilities;
      const nextFacilities =
        change.type === 'delete'
          ? currentFacilities.filter((facility) => facility.id !== change.facilityId)
          : [
              ...currentFacilities.filter((facility) => facility.id !== change.facility.id),
              change.facility,
            ];
      useEmergencyStore.getState().setFacilities(nextFacilities);
      const updatedAt = Date.now();
      setLastUpdatedAt(updatedAt);
      void FacilityDataService.cacheFacilities(nextFacilities, updatedAt);
      setDataError(null);
    };

    const cacheReady = FacilityDataService.loadCachedSnapshot().then((snapshot) => {
      if (active && snapshot) updateSnapshot(snapshot);
      if (active) {
        realtimeSubscription = RealtimeService.observeFacilityChanges().subscribe({
          next: applyRealtimeChange,
          error: (error: unknown) => {
            console.error('Channel Supabase Realtime berhenti:', error);
            setDataError('Pembaruan real-time tidak tersedia saat ini.');
          },
        });
      }
    });

    const onlineSubscription = NetworkService.online$.subscribe({
      next: (online) => {
        setIsOnline(online);
        if (online) void cacheReady.then(() => refreshFacilities());
      },
      error: (error: unknown) => {
        console.error('Status jaringan tidak tersedia:', error);
        setIsOnline(false);
      },
    });

    return () => {
      active = false;
      realtimeSubscription?.unsubscribe();
      onlineSubscription.unsubscribe();
    };
  }, []);

  const handleSearchChange = (text: string) => {
    setSearchQuery(text);
    searchSubject$.next(text);
  };

  const filteredFacilities = useMemo(() => {
    const coords = currentLocation || { latitude: -7.7956, longitude: 110.3695 };

    return searchResults
      .map((facility) => {
        const distanceKm = calculateHaversineDistance(coords, facility.coordinates);
        return { ...facility, distanceKm };
      })
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }, [searchResults, currentLocation]);

  const handleSelectAndNavigate = useCallback(
    (facility: MedicalFacility) => {
      selectFacility(facility);
      router.push('/(tabs)');
    },
    [selectFacility]
  );

  const handleCall = useCallback((phone: string) => {
    Linking.openURL(`tel:${phone.replace(/[^0-9]/g, '')}`);
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: MedicalFacility & { distanceKm: number } }) => {
      const eta = calculateEtaMinutes(item.distanceKm);

      return (
        <View style={styles.facilityCard}>
          <View style={styles.cardHeader}>
            <View style={styles.badgeRow}>
              <View style={styles.typeBadge}>
                <Text style={styles.typeText}>{item.type}</Text>
              </View>
              {item.isIgd24Hours && (
                <View style={styles.igdBadge}>
                  <Text style={styles.igdText}>IGD 24 JAM</Text>
                </View>
              )}
            </View>
            <View style={styles.bedBadge}>
              <Ionicons name="bed-outline" size={13} color="#16A34A" />
              <Text style={styles.bedText}>{item.emergencyBedsAvailable} Bed Kosong</Text>
            </View>
          </View>

          <Text style={styles.facilityName}>{item.name}</Text>
          <Text style={styles.facilityAddress} numberOfLines={2}>
            {item.address}
          </Text>

          <View style={styles.metricsRow}>
            <View style={styles.metricItem}>
              <Ionicons name="navigate-outline" size={14} color="#0284C7" />
              <Text style={styles.metricText}>
                {formatDistance(item.distanceKm)} (Haversine)
              </Text>
            </View>
            <View style={styles.metricItem}>
              <Ionicons name="time-outline" size={14} color="#EA580C" />
              <Text style={styles.metricText}>~{eta} menit perjalanan</Text>
            </View>
          </View>

          <View style={styles.cardActions}>
            <TouchableOpacity
              style={styles.callButton}
              onPress={() => handleCall(item.phone)}
              activeOpacity={0.8}
            >
              <Ionicons name="call" size={14} color="#FFFFFF" />
              <Text style={styles.callButtonText}>Telepon IGD</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.mapButton}
              onPress={() => handleSelectAndNavigate(item)}
              activeOpacity={0.8}
            >
              <Ionicons name="map-outline" size={14} color="#0284C7" />
              <Text style={styles.mapButtonText}>Lihat di Peta</Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    },
    [handleCall, handleSelectAndNavigate]
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top + 16 }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Direktori Fasilitas IGD</Text>
        <Text style={styles.subtitle}>
          Daftar rumah sakit rujukan dengan ketersediaan bed darurat real-time.
        </Text>
      </View>

      {isOnline === false && (
        <View style={styles.offlineBanner} accessibilityRole="alert">
          <Ionicons name="cloud-offline-outline" size={16} color="#92400E" />
          <View style={styles.offlineMessage}>
            <Text style={styles.offlineTitle}>Koneksi terputus</Text>
            <Text style={styles.offlineDetail}>
              Menampilkan data tersimpan. {lastUpdatedAt
                ? `Terakhir diperbarui ${new Date(lastUpdatedAt).toLocaleString()}.`
                : 'Belum ada data tersinkron; menampilkan data lokal.'}
            </Text>
          </View>
        </View>
      )}

      {/* Reactive Search Bar (RxJS Debounced) */}
      <View style={styles.searchBar}>
        <Ionicons name="search" size={18} color="#64748B" />
        <TextInput
          style={styles.searchInput}
          placeholder="Cari nama rumah sakit, puskesmas, atau tipe..."
          placeholderTextColor="#94A3B8"
          value={searchQuery}
          onChangeText={handleSearchChange}
          clearButtonMode="while-editing"
        />
        {searchQuery.length > 0 && (
          <TouchableOpacity onPress={() => handleSearchChange('')}>
            <Ionicons name="close-circle" size={16} color="#94A3B8" />
          </TouchableOpacity>
        )}
      </View>

      {searchError && (
        <Text accessibilityRole="alert" style={styles.errorText}>
          {searchError}
        </Text>
      )}
      {dataError && (
        <Text accessibilityRole="alert" style={styles.errorText}>
          {dataError}
        </Text>
      )}
      {isSearching && (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color="#0284C7" />
          <Text style={styles.emptyText}>Memuat hasil pencarian...</Text>
        </View>
      )}

      <FlatList
        data={filteredFacilities}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="search-outline" size={40} color="#CBD5E1" />
            <Text style={styles.emptyText}>Tidak ada faskes yang cocok dengan pencarian.</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 16,
  },
  header: {
    marginBottom: 14,
  },
  title: {
    fontSize: 20,
    fontWeight: '900',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
  },
  listContent: {
    paddingBottom: 24,
    gap: 12,
  },
  facilityCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  badgeRow: {
    flexDirection: 'row',
    gap: 6,
  },
  typeBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  typeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#475569',
  },
  igdBadge: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  igdText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#DC2626',
  },
  bedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  bedText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#16A34A',
  },
  facilityName: {
    fontSize: 15,
    fontWeight: 'bold',
    color: '#0F172A',
    marginBottom: 4,
  },
  facilityAddress: {
    fontSize: 11,
    color: '#64748B',
    marginBottom: 10,
    lineHeight: 15,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 16,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#F8FAFC',
    marginBottom: 10,
  },
  metricItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metricText: {
    fontSize: 11,
    color: '#334155',
    fontWeight: '600',
  },
  cardActions: {
    flexDirection: 'row',
    gap: 10,
  },
  callButton: {
    flex: 1,
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingVertical: 8,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  callButtonText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  mapButton: {
    flex: 1,
    backgroundColor: '#E0F2FE',
    borderRadius: 8,
    paddingVertical: 8,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  mapButtonText: {
    color: '#0284C7',
    fontSize: 11,
    fontWeight: '700',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
    gap: 10,
  },
  emptyText: {
    fontSize: 13,
    color: '#94A3B8',
  },
  errorText: {
    color: '#B91C1C',
    fontSize: 12,
    marginBottom: 8,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF3C7',
    borderColor: '#FCD34D',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  offlineMessage: {
    flex: 1,
    gap: 2,
  },
  offlineTitle: {
    color: '#92400E',
    fontSize: 12,
    fontWeight: '700',
  },
  offlineDetail: {
    color: '#92400E',
    fontSize: 11,
  },
});

