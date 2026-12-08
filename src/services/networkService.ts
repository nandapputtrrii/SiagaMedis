import * as Network from 'expo-network';
import { Observable, distinctUntilChanged, shareReplay } from 'rxjs';

function isInternetAvailable(state: Network.NetworkState): boolean {
  return state.isConnected === true && state.isInternetReachable !== false;
}

export const NetworkService = {
  online$: new Observable<boolean>((subscriber) => {
    let receivedNetworkEvent = false;

    const subscription = Network.addNetworkStateListener((state) => {
      receivedNetworkEvent = true;
      subscriber.next(isInternetAvailable(state));
    });

    void Network.getNetworkStateAsync().then(
      (state) => {
        if (!receivedNetworkEvent) {
          subscriber.next(isInternetAvailable(state));
        }
      },
      (error: unknown) => {
        console.error('Gagal membaca status jaringan:', error);
        if (!receivedNetworkEvent) subscriber.next(false);
      }
    );

    return () => subscription.remove();
  }).pipe(
    distinctUntilChanged(),
    shareReplay({ bufferSize: 1, refCount: true })
  ),
};
