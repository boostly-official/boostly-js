# Boostly JavaScript SDK

Official Node.js SDK for the Boostly Telegram bot monetization and advertising API. Includes TypeScript declarations and has no runtime dependencies.

**Development preview:** The npm package is not published yet. API coverage and security checks are in progress. Do not use this preview for production payouts.

- [Boostly website](https://www.boostlyofficial.online/)
- [Telegram bot](https://t.me/boostly_official_bot)
- [Python SDK](https://github.com/boostly-official/boostly-python)

## Requirements

Node.js 18 or newer (use a currently supported Node.js LTS release for production).

## Local development

```sh
git clone https://github.com/boostly-official/boostly-js.git
cd boostly-js
npm test
```

## Example

```js
import { Boostly } from './boostly.mjs';

const client = new Boostly(process.env.BOOSTLY_KEY);
const page = await client.tasks(123456789, { languageCode: 'en' });
console.log(page.tasks.map(({ id, title }) => ({ id, title })));
```

Keep API keys on your server, not in browsers or Telegram Mini App frontend code. Never commit tokens. Use the task URL supplied by the API without modifying it.

## Current API surface

- Tasks and individual or batched verification
- Mandatory subscription gate
- Event polling and webhook management
- Webhook HMAC signature verification
- Ad display and bot statistics
- Factory client for connected bot management

The client exposes a reward eligibility helper; production rewards must also be deduplicated and validated against the server's authoritative response before crediting users. Do not treat a successful HTTP response as proof that a payout is due.

## License

MIT. See [LICENSE](LICENSE).
