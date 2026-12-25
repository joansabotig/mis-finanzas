import { inject, Injectable } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../environments/environment';
import { DataService } from './data.service';

export type NoticesState = 'unsupported' | 'denied' | 'off' | 'on';

/** Avisos de vencimientos en este dispositivo (Web Push). */
@Injectable({ providedIn: 'root' })
export class NoticesService {
  private readonly push = inject(SwPush);
  private readonly data = inject(DataService);

  private get supported() {
    return this.push.isEnabled && 'Notification' in window && 'PushManager' in window;
  }

  private subscription(): Promise<PushSubscription | null> {
    return firstValueFrom(this.push.subscription.pipe(timeout(10_000)));
  }

  async state(): Promise<NoticesState> {
    if (!this.supported) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    const sub = await this.subscription().catch(() => null);
    // Tiene que estar también en la base: el dispositivo pudo quedar de otro usuario.
    return sub && (await this.data.hasPushSubscription(sub.endpoint)) ? 'on' : 'off';
  }

  async enable(): Promise<void> {
    const sub = await this.push.requestSubscription({ serverPublicKey: environment.vapidPublicKey });
    const { p256dh, auth } = sub.toJSON().keys ?? {};
    if (!p256dh || !auth) throw new Error('el navegador no entregó las claves del aviso.');
    await this.data.savePushSubscription({ endpoint: sub.endpoint, p256dh, auth });
  }

  /** Deja de avisar en este dispositivo. */
  async disable(): Promise<void> {
    if (!this.supported) return;
    const sub = await this.subscription();
    if (!sub) return;
    await this.data.deletePushSubscription(sub.endpoint);
    await sub.unsubscribe();
  }
}
