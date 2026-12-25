// node --experimental-strip-types --test supabase/functions/avisos/avisos.test.ts
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { handle } from './handler.ts';
import { b64urlDecode, b64urlEncode, encrypt, vapidHeader } from './webpush.ts';

// Ejemplo del RFC 8291, apéndice A.
const RFC = {
  sub: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  publicKey: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};
const keys = { publicKey: RFC.publicKey, privateKey: RFC.privateKey, subject: 'https://ejemplo.test' };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test('cifra igual que el ejemplo del RFC 8291', async () => {
  assert.equal(b64urlEncode(await encrypt(RFC.sub, 'When I grow up, I want to be a watermelon', RFC)), RFC.body);
});

test('la firma VAPID se verifica con la clave pública', async () => {
  const header = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys, 0);
  const [, jwt] = /^vapid t=(.+), k=.+$/.exec(header)!;
  const [h, c, s] = jwt.split('.');
  const pub = await crypto.subtle.importKey('raw', b64urlDecode(keys.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, b64urlDecode(s), new TextEncoder().encode(`${h}.${c}`)));
  assert.deepEqual(JSON.parse(Buffer.from(c, 'base64url').toString()), { aud: 'https://fcm.googleapis.com', exp: 43200, sub: 'https://ejemplo.test' });
});

const request = (secret: string) =>
  new Request('https://f.test', {
    method: 'POST',
    headers: { 'x-avisos-secret': secret },
    body: JSON.stringify({
      subscriptions: ['ok', 'gone', 'caido'].map((n) => ({ endpoint: 'https://push.test/' + n, ...RFC.sub })),
      notice: { title: 'Mañana vence Luz', body: '$ 10', url: '/fijos', tag: 't' },
    }),
  });

test('sin la clave no manda nada', async () => {
  globalThis.fetch = async () => assert.fail('no tendría que enviar');
  assert.equal((await handle(request('otra'), { secret: 's', keys })).status, 401);
  assert.equal((await handle(request(''), { secret: '', keys })).status, 500);
});

test('manda a cada dispositivo e informa los que ya no existen', async () => {
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('caido')) throw new Error('sin red');
    return new Response(null, { status: String(url).endsWith('gone') ? 410 : 201 });
  };
  const res = await handle(request('s'), { secret: 's', keys });
  assert.deepEqual(await res.json(), { sent: 1, failed: [410, 0], gone: ['https://push.test/gone'] });
});
