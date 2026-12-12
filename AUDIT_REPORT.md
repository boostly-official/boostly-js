# JavaScript SDK audit

Scope: initial JavaScript client versus the documented API routes in boostly-official/boostly-python (README and src/boostly/_endpoints.py). All tests use mocked responses. No production keys or real monetary operations were used.

## Addressed

- Missing advertiser API: all 20 documented routes added; 45 documented route requests covered by mock assertions.
- HTTPS validation and blocked redirects; API key hidden from ordinary enumeration.
- Empty/malformed responses, oversized response bodies (8 MiB), network errors during response reads.
- Webhook body/timestamp checks and signature-verified event parsing.
- Task IDs, safe integer identifiers, factory settings and campaign amounts validated.
- Explicit consent for connecting bots; separate environment keys.
- Money conversion uses decimal strings and integer arithmetic. Transfers, funding, and campaign creation always send an idempotency key and expose it on transport errors. No request is automatically retried.
- Event iteration rejects a non-advancing cursor.
- Added TypeScript declarations, import smoke test, and CI for Node 22/24.

## Verification

Run 49002937223 passed the runtime test and npm pack dry-run on both Node versions, including the mock request checks for all 42 routes. The subsequent CI run additionally compiles the public TypeScript declarations. Review the current PR checks before merging.

The subsequent audit added sandbox/history/replay, financial response validation and preservation of idempotency keys on malformed success responses. Runtime and TypeScript checks passed in run 49014499336.

## Remaining release gates

- Validate current production API behavior against official docs or a sandbox using non-financial test credentials. Mock tests do not establish live service compatibility.
- Complete response-schema validation and model parity with Python; the JS SDK currently returns raw JSON rather than Python's typed parsed models.
- Review financial response validation and ambiguous-outcome reconciliation. No real transfers, ad shows or campaigns were tested.
- Check npm package name availability, complete registration, and configure a secure publication workflow.
- Keep package.json private=true in source. The manual staging workflow removes the flag only in its build workspace; the beta requires explicit approval on npm. No direct-publish workflow is enabled.
- Independent review is recommended before production use.

This PR does not change the main Boostly bot or its deployment.
