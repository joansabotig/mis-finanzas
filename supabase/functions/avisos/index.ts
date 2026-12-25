import { handle } from './handler.ts';

Deno.serve((req) =>
  handle(req, {
    secret: Deno.env.get('AVISOS_SECRET') ?? '',
    keys: {
      // La pública es la misma que está en web/src/environments/environment.ts.
      publicKey: 'BOTGItlHWztcl8AZ_yhDsullfz6piLNjwG6Gsv3asKX_a-H6wn4i2gEX22AKuRZ4mL5OSL-PJiKDdJ5gRY9uzUI',
      privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
      subject: 'https://mis-finanzas-a8l.pages.dev',
    },
  }),
);
