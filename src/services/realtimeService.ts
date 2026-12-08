import {
  EMPTY,
  Observable,
  catchError,
  distinctUntilChanged,
  of,
  retry,
  switchMap,
  timer,
} from 'rxjs';
import { supabase } from '../config/supabase';
import { MedicalFacility } from '../types/spatial';
import { HospitalFacilityRow } from '../types/supabase';
import { mapFacilityRow } from './facilityDataService';
import { NetworkService } from './networkService';

export type FacilityRealtimeChange =
  | { type: 'upsert'; facility: MedicalFacility }
  | { type: 'delete'; facilityId: string }
  | { type: 'connection-error'; message: string };

export const RealtimeService = {
  observeFacilityChanges(): Observable<FacilityRealtimeChange> {
    return NetworkService.online$.pipe(
      distinctUntilChanged(),
      switchMap((online) =>
        online
          ? connectWithRetry().pipe(
              catchError((error: unknown) => {
                console.error('Realtime berhenti setelah percobaan ulang:', error);
                return of({
                  type: 'connection-error' as const,
                  message: 'Pembaruan real-time tidak tersedia saat ini.',
                });
              })
            )
          : EMPTY
      )
    );
  },
};

function connectWithRetry(): Observable<FacilityRealtimeChange> {
  return new Observable<FacilityRealtimeChange>((subscriber) => {
    const channel = supabase
      .channel('hospital-facilities-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'hospital_facilities' },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const facilityId = payload.old.facility_id;
            if (typeof facilityId === 'string') {
              subscriber.next({ type: 'delete', facilityId });
            }
            return;
          }

          subscriber.next({
            type: 'upsert',
            facility: mapFacilityRow(payload.new as HospitalFacilityRow),
          });
        }
      )
      .subscribe((status, error) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          subscriber.error(error ?? new Error(`Supabase Realtime channel ${status}`));
        }
      });

    return () => {
      void supabase.removeChannel(channel).then((status) => {
        if (status === 'error') {
          console.error('Gagal menghentikan channel Supabase Realtime.');
        }
      });
    };
  }).pipe(
      retry({
        count: 4,
        delay: (error: unknown, retryCount: number) => {
          console.warn(`Realtime gagal, mencoba ulang (${retryCount}/4):`, error);
          return timer(Math.min(1000 * 2 ** (retryCount - 1), 8000));
        },
      })
  );
}
