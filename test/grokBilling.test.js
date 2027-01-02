const test = require('node:test');
const assert = require('node:assert/strict');
const { validateManagementKey, getPrepaidBalance, BillingError } = require('../ai/grokBilling');
const { sanitize, redactText } = require('../logging');

const key = 'fixture-billing-token';
const origin = 'https://management-api.x.ai';
const previewAcl = 'team-token:endpoint:GetAmountToPay';
const ledgerAcl = 'team-token:endpoint:ListPrepaidBalanceChanges';
const team = { scope: 'SCOPE_TEAM', scopeId: 'team-a', teamId: 'ignored', acls: [previewAcl] };

test('validation runs before every balance request, with fixed URLs, a deadline and no redirects', async t => {
  const calls = [];
  let coreInvoice;
  t.mock.method(global, 'fetch', async (url, opts) => {
    calls.push({ url, opts });
    return Response.json(url.endsWith('/validation') ? team : { coreInvoice, total: { val: '-232' }, changes: [key] });
  });
  for (const [before, used, usd] of [
    ['-232', '-29', '2.03'], ['-232', '29', '2.03'], ['-203', '0', '2.03'],
    ['0', '0', '0.00'], ['-0', '-0', '0.00'], ['-232', '-232', '0.00'],
    ['-232', '300', '0.00'], ['0', '5', '0.00'], ['-100', '99', '0.01'],
    ['-9007199254740993', '-9', '90071992547409.84'],
  ]) {
    coreInvoice = {
      prepaidCredits: { val: before }, prepaidCreditsUsed: { val: used },
      amountAfterVat: '700', vatCost: '51', totalWithCorr: { val: '600' }, lines: [{ description: key }],
    };
    const result = await getPrepaidBalance(key);
    assert.deepEqual(result, { usd, checkedAt: result.checkedAt });
    assert.deepEqual(calls.map(call => call.url), [origin + '/auth/management-keys/validation',
      origin + '/v1/billing/teams/team-a/postpaid/invoice/preview']);
    for (const { opts } of calls) {
      assert.equal(opts.method, 'GET');
      assert.equal(opts.redirect, 'error');
      assert.ok(opts.signal instanceof AbortSignal && opts.signal === calls[0].opts.signal);
      assert.ok(opts.headers.Authorization === 'Bearer ' + key);
    }
    calls.length = 0;
  }
});

test('missing or malformed preview never falls back to the posted ledger or a false zero', async t => {
  let coreInvoice;
  const calls = t.mock.method(global, 'fetch', async url => Response.json(
    url.endsWith('/validation') ? team : { coreInvoice, total: { val: '-232' } }
  ));
  const valid = { prepaidCredits: { val: '-232' }, prepaidCreditsUsed: { val: '29' } };
  const invalid = [undefined, null, {}, { prepaidCredits: valid.prepaidCredits }, { prepaidCreditsUsed: valid.prepaidCreditsUsed }];
  for (const val of [undefined, null, '', '  ', '1.2', '1e3', '12USD', '1'.repeat(20), '9223372036854775808', 0, [], false]) {
    invalid.push({ ...valid, prepaidCredits: { val } }, { ...valid, prepaidCreditsUsed: { val } });
  }
  for (coreInvoice of invalid) {
    await assert.rejects(getPrepaidBalance(key), { code: 'GROK_BAD_RESPONSE' });
  }
  assert.equal(calls.mock.callCount(), invalid.length * 2);
  assert.ok(calls.mock.calls.every(call => !call.arguments[0].includes('/prepaid/balance')));
});

test('only team-scoped billing reads including invoice preview are accepted, unknown grants fail closed', async t => {
  let info;
  const mock = t.mock.method(global, 'fetch', async () => Response.json(info));
  for (const bad of [null, '', 'a\r\nb', 'a b', 'x'.repeat(2049)]) {
    await assert.rejects(validateManagementKey(bad), { code: 'GROK_KEY_INVALID' });
  }
  assert.equal(mock.mock.callCount(), 0);
  for (const acls of [[previewAcl], ['team-token:endpoint:BillingRead'], [previewAcl, ledgerAcl,
    ...['GetBillingInfo', 'ListPaymentMethods', 'AnalyzeBillingItems',
      'ListInvoices', 'GetSpendingLimits'].map(name => 'team-token:endpoint:' + name)]]) {
    info = { ...team, acls };
    assert.equal(await validateManagementKey(key), 'team-a');
  }
  for (const invalid of [{ scope: 'SCOPE_ORGANIZATION' }, { scope: null }, { scopeId: undefined },
    { scopeId: '../other' }, { scopeId: 'a?b' }, { scopeId: 1 }]) {
    info = { ...team, ...invalid };
    await assert.rejects(getPrepaidBalance(key), { code: 'GROK_TEAM_REQUIRED' });
  }
  for (const acls of [null, [], previewAcl, [ledgerAcl], ['team-token:endpoint:GetBillingInfo'],
    ...['*', 'team-token:endpoint:*', 'team-token:endpoint:ListApiKeys', 'team-token:endpoint:SetBillingInfo',
      'team-token:endpoint:TopUpOrGetExistingPendingChange', 'team-token:endpoint:BillingWrite',
      'team-token:endpoint:GetUnknownBillingInfo', 'billing:read:write', {}].map(extra => [previewAcl, extra])]) {
    info = { ...team, acls };
    await assert.rejects(getPrepaidBalance(key), { code: 'GROK_BILLING_READ_REQUIRED' });
  }
  assert.ok(mock.mock.calls.every(call => call.arguments[0].endsWith('/validation')));
});

test('transport, permission, timeout and JSON errors never propagate provider details', async t => {
  let failure;
  t.mock.method(global, 'fetch', async url => {
    if (url.endsWith('/validation')) return Response.json(team);
    if (failure instanceof Error) throw failure;
    return new Response(key, { status: failure, headers: { 'X-Private': key } });
  });
  for (const [problem, code] of [[401, 'GROK_KEY_INVALID'], [403, 'GROK_ACCESS_DENIED'], [429, 'GROK_RATE_LIMIT'],
    [500, 'GROK_UNAVAILABLE'], [200, 'GROK_BAD_RESPONSE'], [new TypeError(key), 'GROK_UNAVAILABLE'],
    [new DOMException(key, 'TimeoutError'), 'GROK_TIMEOUT']]) {
    failure = problem;
    await assert.rejects(getPrepaidBalance(key), error =>
      error instanceof BillingError && error.code === code && !String(error.stack).includes(key));
  }
  const body = { grok_management_api_key: key };
  assert.ok(!JSON.stringify(sanitize(body)).includes(key));
  assert.ok(!redactText(JSON.stringify(body)).includes(key));
});
