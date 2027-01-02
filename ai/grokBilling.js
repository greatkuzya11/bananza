// Validation examples use team-token:endpoint:<RPC>. xAI doesn't document
// the console preset's exact expansion. Accept its literal BillingRead label
// or the invoice preview RPC with read-only siblings from xai-org/xai-proto's
// proto/xai/management_api/v1/billing.proto. Never match by verb alone.
const PREVIEW_ACL = 'team-token:endpoint:GetAmountToPay';
const BILLING_READ_ACL = 'team-token:endpoint:BillingRead';
const READ_ACLS = new Set([
  PREVIEW_ACL,
  BILLING_READ_ACL,
  'team-token:endpoint:GetBillingInfo',
  'team-token:endpoint:ListPaymentMethods',
  'team-token:endpoint:ListPrepaidBalanceChanges',
  'team-token:endpoint:AnalyzeBillingItems',
  'team-token:endpoint:ListInvoices',
  'team-token:endpoint:GetSpendingLimits',
]);

class BillingError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

async function request(path, key, signal) {
  try {
    const response = await fetch('https://management-api.x.ai' + path, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401) throw new BillingError('GROK_KEY_INVALID');
      if (response.status === 403) throw new BillingError('GROK_ACCESS_DENIED');
      if (response.status === 429) throw new BillingError('GROK_RATE_LIMIT', 429);
      throw new BillingError('GROK_UNAVAILABLE', 502);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof BillingError) throw error;
    if (signal.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new BillingError('GROK_TIMEOUT', 504);
    }
    if (error instanceof SyntaxError) throw new BillingError('GROK_BAD_RESPONSE', 502);
    throw new BillingError('GROK_UNAVAILABLE', 502);
  }
}

async function validateManagementKey(key, signal = AbortSignal.timeout(10000)) {
  if (typeof key !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(key)) {
    throw new BillingError('GROK_KEY_INVALID');
  }
  const info = await request('/auth/management-keys/validation', key, signal);
  if (info?.scope !== 'SCOPE_TEAM' || typeof info.scopeId !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(info.scopeId)) {
    throw new BillingError('GROK_TEAM_REQUIRED');
  }
  const { acls } = info;
  if (!Array.isArray(acls) || !acls.every(acl => READ_ACLS.has(acl)) ||
      !(acls.includes(PREVIEW_ACL) || acls.includes(BILLING_READ_ACL))) {
    throw new BillingError('GROK_BILLING_READ_REQUIRED');
  }
  return info.scopeId;
}

function parseCents(cents) {
  if (typeof cents !== 'string' || !/^-?\d{1,19}$/.test(cents)) {
    throw new BillingError('GROK_BAD_RESPONSE', 502);
  }
  const amount = BigInt(cents);
  if (BigInt.asIntN(64, amount) !== amount) throw new BillingError('GROK_BAD_RESPONSE', 502);
  return amount;
}

async function getPrepaidBalance(key) {
  const signal = AbortSignal.timeout(10000);
  const team = await validateManagementKey(key, signal);
  const preview = await request('/v1/billing/teams/' + team + '/postpaid/invoice/preview', key, signal);
  // Both amounts must come from the same invoice. The posted ledger can lag
  // current usage or already include it. Never subtract usage from that ledger.
  const invoice = preview?.coreInvoice;
  const availableBeforeInvoice = -parseCents(invoice?.prepaidCredits?.val);
  const used = parseCents(invoice?.prepaidCreditsUsed?.val);
  const remaining = availableBeforeInvoice - (used < 0n ? -used : used);
  // Exhausted prepaid credit is zero. Postpaid debt is a separate amount.
  const digits = (remaining > 0n ? remaining : 0n).toString().padStart(3, '0');
  const usd = digits.slice(0, -2) + '.' + digits.slice(-2);
  return { usd, checkedAt: new Date().toISOString() };
}

module.exports = { BillingError, validateManagementKey, getPrepaidBalance };
