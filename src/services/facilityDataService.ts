import { defer, Observable, of } from 'rxjs';
import { map } from 'rxjs/operators';
import { Platform } from 'react-native';
import { supabase } from '../config/supabase';
import { FacilityType, MedicalFacility } from '../types/spatial';
import { HospitalFacilityRow } from '../types/supabase';

export interface FacilitySnapshot {
  facilities: MedicalFacility[];
  lastUpdatedAt: number | null;
  source: 'remote' | 'cache' | 'local';
}

interface CachedFacilitySnapshot {
  facilities: MedicalFacility[];
  lastUpdatedAt: number;
}

const CACHE_FILE_NAME = 'hospital-facilities-cache.json';
const CACHE_KEY = 'siagamedis.hospital-facilities-cache';
const FACILITY_TYPES: FacilityType[] = [
  'RSUP',
  'RSUD',
  'RS Swasta',
  'Puskesmas',
  'Klinik 24 Jam',
];

export const FacilityDataService = {
  async loadCachedSnapshot(): Promise<FacilitySnapshot | null> {
    try {
      const cached = await readCache();
      if (!cached) return null;

      return { ...cached, source: 'cache' };
    } catch (error) {
      console.error('Gagal membaca cache fasilitas lokal:', error);
      return null;
    }
  },

  async fetchFacilities(): Promise<FacilitySnapshot> {
    const { data, error } = await supabase
      .from('hospital_facilities')
      .select('*')
      .order('name');

    if (error) {
      throw new Error(`Gagal memuat data fasilitas dari Supabase: ${error.message}`);
    }

    const lastUpdatedAt = Date.now();
    const snapshot: FacilitySnapshot = {
      facilities: data.map(mapFacilityRow),
      lastUpdatedAt,
      source: 'remote',
    };
    await this.cacheFacilities(snapshot.facilities, lastUpdatedAt);
    return snapshot;
  },

  async cacheFacilities(
    facilities: MedicalFacility[],
    lastUpdatedAt: number = Date.now()
  ): Promise<void> {
    try {
      await writeCache({ facilities, lastUpdatedAt });
    } catch (error) {
      console.error('Gagal menyimpan cache fasilitas lokal:', error);
    }
  },

  searchFacilities(
    query: string,
    facilities: MedicalFacility[]
  ): Observable<MedicalFacility[]> {
    return defer(() => of(facilities)).pipe(
      map((items) => {
        if (!query) return items;

        const normalizedQuery = query.toLowerCase();
        return items.filter(
          (facility) =>
            facility.name.toLowerCase().includes(normalizedQuery) ||
            facility.address.toLowerCase().includes(normalizedQuery) ||
            facility.type.toLowerCase().includes(normalizedQuery)
        );
      })
    );
  },
};

async function readCache(): Promise<CachedFacilitySnapshot | null> {
  let serialized: string | null = null;
  if (Platform.OS === 'web') {
    if (typeof localStorage === 'undefined') return null;
    serialized = localStorage.getItem(CACHE_KEY);
  } else {
    const FileSystem = await import('expo-file-system/legacy');
    if (!FileSystem.documentDirectory) {
      throw new Error('Direktori dokumen lokal tidak tersedia pada perangkat ini.');
    }
    const fileUri = `${FileSystem.documentDirectory}${CACHE_FILE_NAME}`;
    const info = await FileSystem.getInfoAsync(fileUri);
    if (!info.exists) return null;
    serialized = await FileSystem.readAsStringAsync(fileUri);
  }

  if (!serialized) return null;
  const parsed: unknown = JSON.parse(serialized);
  if (!isCachedSnapshot(parsed)) {
    throw new Error('Format cache fasilitas tidak valid.');
  }
  return parsed;
}

async function writeCache(snapshot: CachedFacilitySnapshot): Promise<void> {
  const serialized = JSON.stringify(snapshot);
  if (Platform.OS === 'web') {
    if (typeof localStorage === 'undefined') {
      throw new Error('Penyimpanan browser tidak tersedia.');
    }
    localStorage.setItem(CACHE_KEY, serialized);
    return;
  }

  const FileSystem = await import('expo-file-system/legacy');
  if (!FileSystem.documentDirectory) {
    throw new Error('Direktori dokumen lokal tidak tersedia pada perangkat ini.');
  }
  const fileUri = `${FileSystem.documentDirectory}${CACHE_FILE_NAME}`;
  await FileSystem.writeAsStringAsync(fileUri, serialized, {
    encoding: FileSystem.EncodingType.UTF8,
  });
}

function isCachedSnapshot(value: unknown): value is CachedFacilitySnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const snapshot = value as Partial<CachedFacilitySnapshot>;
  return (
    Array.isArray(snapshot.facilities) &&
    typeof snapshot.lastUpdatedAt === 'number' &&
    Number.isFinite(snapshot.lastUpdatedAt) &&
    snapshot.facilities.every(isMedicalFacility)
  );
}

function isMedicalFacility(value: unknown): value is MedicalFacility {
  if (typeof value !== 'object' || value === null) return false;
  const facility = value as Partial<MedicalFacility>;
  return (
    typeof facility.id === 'string' &&
    typeof facility.name === 'string' &&
    typeof facility.type === 'string' &&
    FACILITY_TYPES.some((type) => type === facility.type) &&
    typeof facility.address === 'string' &&
    typeof facility.phone === 'string' &&
    typeof facility.coordinates?.latitude === 'number' &&
    typeof facility.coordinates?.longitude === 'number' &&
    Number.isFinite(facility.coordinates.latitude) &&
    Number.isFinite(facility.coordinates.longitude) &&
    Math.abs(facility.coordinates.latitude) <= 90 &&
    Math.abs(facility.coordinates.longitude) <= 180 &&
    typeof facility.emergencyBedsAvailable === 'number' &&
    Number.isInteger(facility.emergencyBedsAvailable) &&
    facility.emergencyBedsAvailable >= 0 &&
    typeof facility.isIgd24Hours === 'boolean'
  );
}

export function mapFacilityRow(row: HospitalFacilityRow): MedicalFacility {
  return {
    id: row.facility_id,
    name: row.name,
    type: row.facility_type,
    address: row.address,
    phone: row.phone,
    coordinates: {
      latitude: row.latitude,
      longitude: row.longitude,
    },
    emergencyBedsAvailable: row.emergency_beds_available,
    isIgd24Hours: row.is_igd_24_hours,
  };
}
