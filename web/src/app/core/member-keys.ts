import { Injectable, inject } from '@angular/core';
import { GroupApi, MEMBER_KEY_HEADER, type MemberKey, NEW_MEMBER_KEY_HEADER, unwrap } from './api';
import { DeviceGroups, type PersonalLink, type SavedGroup, memberKeyOf, personalLinkUrl } from './device-groups';

// Protezione facoltativa del proprio nome con una chiave segreta salvata su questo dispositivo.
// La chiave la genera il dispositivo, va al server una volta sola (in un header: il server ne salva solo
// l'hash) e resta in localStorage accanto al token del gruppo. Da quel momento accompagna
// X-PandaCount-Member in ogni richiesta. Non finisce mai in un URL, nei log o in Cache Storage.

/** Byte casuali di una chiave: 32 = 256 bit, come il token del gruppo. */
export const MEMBER_KEY_BYTES = 32;

/** Chiave nuova: 256 bit da `crypto.getRandomValues`, in base64url senza padding (43 caratteri). */
export function generateMemberKey(random: Pick<Crypto, 'getRandomValues'> = crypto): string {
  const bytes = random.getRandomValues(new Uint8Array(MEMBER_KEY_BYTES));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Un nome protetto si può scegliere in "Chi sei?" solo se questo dispositivo ne ha la chiave. */
export function canUseMember(group: Pick<SavedGroup, 'memberKeys'> | null, member: { id: string; isProtected?: boolean }): boolean {
  return !member.isProtected || memberKeyOf(group, member.id) !== null;
}

@Injectable({ providedIn: 'root' })
export class MemberKeys {
  private readonly api = inject(GroupApi);
  private readonly devices = inject(DeviceGroups);

  /** Chiave di questo dispositivo per un membro del gruppo attivo, se c'è. */
  keyFor(memberId: string): string | null {
    return memberKeyOf(this.devices.active(), memberId);
  }

  /**
   * Protegge il nome scelto in "Chi sei?" su questo dispositivo: genera la chiave, la registra e la salva.
   * La chiave si salva solo dopo il sì del server; una risposta persa si può ripetere con la stessa chiave.
   */
  async protect(label: string): Promise<void> {
    const group = this.devices.active();
    if (!group?.memberId) throw new Error('Prima scegli chi sei.');
    const key = generateMemberKey();
    await unwrap(
      this.api.client.POST('/api/members/{id}/keys', {
        params: { path: { id: group.memberId }, header: { [NEW_MEMBER_KEY_HEADER]: key } },
        body: { label: label.trim() || null, kind: 'device' },
      }),
    );
    this.devices.setMemberKey(group.groupId, group.memberId, key);
  }

  /**
   * Link personale per un altro dispositivo: il link del gruppo con in coda il membro e una chiave monouso.
   * La chiave del link non è quella di questo dispositivo: chi apre il link ne registra una sua e il link
   * smette di valere. Non si salva da nessuna parte: esiste solo nel link mostrato.
   */
  async createPersonalLink(origin: string): Promise<string> {
    const group = this.devices.active();
    if (!group?.memberId) throw new Error('Prima scegli chi sei.');
    const linkKey = generateMemberKey();
    await unwrap(
      this.api.client.POST('/api/members/{id}/keys', {
        params: { path: { id: group.memberId }, header: { [NEW_MEMBER_KEY_HEADER]: linkKey } },
        body: { kind: 'link' },
      }),
    );
    return personalLinkUrl(origin, group.token, group.memberId, linkKey);
  }

  /**
   * Apertura di un link personale su questo dispositivo: con la chiave monouso del link registra una chiave
   * nuova, tutta di questo dispositivo, e la salva. Il token è esplicito: il gruppo può non essere ancora
   * quello attivo, e la richiesta non deve dichiarare un altro membro.
   */
  async redeem(group: Pick<SavedGroup, 'groupId' | 'token'>, link: PersonalLink, label = ''): Promise<void> {
    const key = generateMemberKey();
    await unwrap(
      this.api.client.POST('/api/members/{id}/keys', {
        params: { path: { id: link.memberId }, header: { [NEW_MEMBER_KEY_HEADER]: key } },
        headers: { Authorization: `Bearer ${group.token}`, [MEMBER_KEY_HEADER]: link.key },
        body: { label: label.trim() || null, kind: 'device' },
      }),
    );
    this.devices.setMemberKey(group.groupId, link.memberId, key);
  }

  /** Dispositivi e link personali in sospeso del membro scelto (solo con la sua chiave). */
  list(memberId: string): Promise<MemberKey[]> {
    return unwrap(this.api.client.GET('/api/members/{id}/keys', { params: { path: { id: memberId } } }));
  }

  /** Toglie una chiave del membro; se è quella di questo dispositivo, la elimina anche da qui. */
  async remove(memberId: string, key: MemberKey): Promise<void> {
    const group = this.devices.active();
    await unwrap(this.api.client.DELETE('/api/members/{id}/keys/{keyId}', { params: { path: { id: memberId, keyId: key.id } } }));
    if (group && key.isCurrent) this.devices.setMemberKey(group.groupId, memberId, null);
  }
}
