# Boostly JavaScript SDK

Official Node.js SDK for the Boostly Telegram bot monetization and advertising API. Includes TypeScript declarations and has no runtime dependencies.

**Development preview:** A public npm beta is available. The SDK implements 45 routes; live API compatibility and full response-model parity are not yet verified. Do not use this preview for production payouts.

- [Boostly website](https://www.boostlyofficial.online/)
- [Telegram bot](https://t.me/boostly_official_bot)
- [Python SDK](https://github.com/boostly-official/boostly-python)

## Requirements

Node.js 18 or newer (use a currently supported Node.js LTS release for production).

## Installation

```sh
npm install boostly-sdk@beta
```

## Local development

```sh
git clone https://github.com/boostly-official/boostly-js.git
cd boostly-js
npm test
```

## Example

```js
import { Boostly } from 'boostly-sdk';

const client = new Boostly(process.env.BOOSTLY_API_KEY);
const page = await client.tasks(123456789, { languageCode: 'en' });
console.log(page.tasks.map(({ id, title }) => ({ id, title })));
```

Keep API keys on your server, not in browsers or Telegram Mini App frontend code. Never commit tokens. Use the task URL supplied by the API without modifying it.

## API surface

- Tasks and individual or batched verification
- Mandatory subscription gate
- Event polling, webhook management, delivery history, replay and sandbox tests
- Webhook HMAC signature verification
- Ad display and bot statistics
- Factory client for connected bot management
- Advertiser client for balances, campaigns, catalog and factory keys

The client exposes a reward eligibility helper; production rewards must also be deduplicated and validated against the server's authoritative response before crediting users. Do not treat a successful HTTP response as proof that a payout is due.

## Account keys and monetary operations

```js
import { BoostlyAdvertiser, usdToMinor, formatUsd } from 'boostly-sdk';

const advertiser = new BoostlyAdvertiser(); // BOOSTLY_ADVERTISER_KEY
const balance = await advertiser.balance();
console.log(formatUsd(balance.available_minor));
const amountMinor = usdToMinor('1.2345'); // 12345
```

All amounts are integer minor units (1/10000 USD). Convert decimal strings with usdToMinor, not floating-point USD values. Transfer, campaign creation and funding send an Idempotency-Key. The client does not automatically retry any requests. If a financial request has an uncertain outcome, retain its idempotency key and reconcile with Boostly before repeating with the same key. Never send a new key just because a response was lost.

Use BOOSTLY_API_KEY for the platform client, BOOSTLY_FACTORY_KEY for the factory, and BOOSTLY_ADVERTISER_KEY for the advertiser. The factory requires explicit consent: true when connecting a bot. See the [API guide](https://www.boostlyofficial.online/docs) and [API reference](https://www.boostlyofficial.online/docs/api).

## Verification

Run npm test with Node.js. The tests use mocked responses and do not call production or move real money. CI tests Node.js 22 and 24 and checks the package contents. Raw JSON response shapes are retained; they are not identical to the Python SDK's parsed models.

## Release process

Releases are staged by the manually dispatched `stage-npm.yml` workflow on `main` using npm Trusted Publishing (OIDC). No permanent npm token is required. A maintainer reviews the staged package and approves it with 2FA on npmjs.com. Beta releases use the `beta` dist-tag; live API compatibility is not yet fully verified.

## License

MIT. See [LICENSE](LICENSE).
