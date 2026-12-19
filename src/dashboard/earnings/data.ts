// Earnings and payouts data: the /api/payouts wallet API, the saved
// withdrawal retry key, and the labels the wallet uses. Ported from
// payoutApiRequest, the payout intent helpers, payoutStatusLabel,
// payoutStatusMessage, payoutLedgerLabel and payoutBankTypeMatches in user.js.

export type Recipient = { id: string; name: string; recipient_type: string; bank_name: string; account_last_four: string };
export type Withdrawal = { reference: string; recipient_id: string; amount_minor: number | string; status: string; created_at: string; gateway_message?: string | null };
export type LedgerEntry = { entry_type: string; amount_minor: number | string; created_at: string; reference: string };
export type PayoutState = {
  availableMinor: number; earnedMinor: number; reservedMinor: number; pendingMinor: number; withdrawnMinor: number;
  recipients: Recipient[]; withdrawals: Withdrawal[]; ledger?: LedgerEntry[];
  transfersEnabled: boolean; testMode: boolean;
};
export type Bank = { code: string; name: string; type?: string };
export type PayoutType = "nuban" | "mobile_money";
export type PayoutIntent = { recipientId: string; amountMinor: number; idempotencyKey: string; reference?: string };
export type PayoutError = Error & { statusCode?: number; reference?: string; status?: string };

export const FINAL_STATUSES = ["successful", "failed", "reversed"];
export const OPEN_STATUSES = ["pending", "processing"];

export async function payoutApi<T>(method: "GET" | "POST" = "GET", body?: Record<string, unknown>, fetcher: typeof fetch = fetch): Promise<T> {
  const response = await fetcher("/api/payouts", {
    method, cache: "no-store",
    ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(result.error || "Payout details are temporarily unavailable."), {
      statusCode: response.status, reference: result.reference, status: result.status,
    });
  }
  return result as T;
}

// The retry key survives reloads so a resubmitted withdrawal reuses it and
// the server cannot pay twice.
const intentKey = (userId: string) => `skillmate:payout-intent:${userId || "current"}`;

export function readIntent(userId: string): PayoutIntent | null {
  try {
    const value = localStorage.getItem(intentKey(userId));
    return value ? JSON.parse(value) : null;
  } catch (error) {
    console.error("Could not read the saved withdrawal retry key.", error);
    return null;
  }
}

// Throws when storage is unavailable; the caller must not submit then.
export function writeIntent(userId: string, intent: PayoutIntent): void {
  localStorage.setItem(intentKey(userId), JSON.stringify(intent));
}

export function clearIntent(userId: string, reference?: string): void {
  const intent = readIntent(userId);
  if (intent && (!reference || intent.reference === reference)) localStorage.removeItem(intentKey(userId));
}

// Matches the saved intent to the server's withdrawals: keeps the reference
// while it is open, drops it once it is final.
export function reconcileIntent(userId: string, state: PayoutState): void {
  const intent = readIntent(userId);
  if (!intent) return;
  const withdrawal = state.withdrawals.find(item => item.reference === intent.reference)
    || state.withdrawals.find(item => item.recipient_id === intent.recipientId
      && Number(item.amount_minor) === Number(intent.amountMinor) && OPEN_STATUSES.includes(item.status));
  if (!withdrawal) return;
  if (OPEN_STATUSES.includes(withdrawal.status)) writeIntent(userId, { ...intent, reference: withdrawal.reference });
  else clearIntent(userId, withdrawal.reference);
}

export function statusLabel(status: string): string {
  return ({ pending: "Pending", processing: "Processing", successful: "Successful", failed: "Failed", reversed: "Reversed" } as Record<string, string>)[status] || "Unknown";
}

export function statusMessage(status: string): string {
  return ({
    pending: "Your withdrawal is pending. The amount is reserved.",
    processing: "Paystack is processing your withdrawal. The amount remains reserved until settlement.",
    successful: "Paystack confirmed your withdrawal.",
    failed: "The withdrawal failed. The reserved amount has been returned to your available balance.",
    reversed: "Paystack reversed your withdrawal. The amount has been returned to your available balance.",
  } as Record<string, string>)[status] || `Withdrawal status: ${statusLabel(status)}.`;
}

export function ledgerLabel(entryType: string): string {
  return ({
    payment_deposit: "Customer payment recorded · not withdrawable",
    pending_earning: "Earning pending verification",
    pending_earning_settled: "Pending earnings verified",
    pending_earning_reversed: "Pending earning reversed",
    earning_credit: "Verified earning credited",
    earning_reversal: "Earning reversed",
    withdrawal_reserved: "Withdrawal reserved",
    withdrawal_release: "Failed withdrawal returned",
    withdrawal_reversal: "Reversed withdrawal returned",
    balance_adjustment: "Balance adjustment",
  } as Record<string, string>)[entryType] || "Wallet transaction";
}

export function bankMatches(bank: Bank, type: PayoutType): boolean {
  const isMobile = bank.type === "mobile_money" || /mobile|mtn|airteltigo|airtel|tigo|telecel|vodafone|momo/i.test(bank.name);
  return type === "mobile_money" ? isMobile : !isMobile;
}

// The available-balance note under the wallet card.
export function availableNote(state: PayoutState | null): string {
  if (!state) return "Loading your verified available balance…";
  if (state.transfersEnabled && state.testMode) return "Sandbox balance · no real money moves.";
  if (!state.transfersEnabled) return "Withdrawal setup is required before funds can be transferred.";
  const available = Number(state.availableMinor);
  return available < 0 ? "A refund or transfer reversal has created a negative wallet balance. Withdrawals are paused while this is resolved."
    : available > 0 ? "Verified funds ready for withdrawal." : "Paid work waiting for verification is not available to withdraw.";
}

// The panel's status line once the wallet has loaded.
export function walletFeedback(state: PayoutState, formatMoney: (amount: number) => string): string {
  if (state.transfersEnabled && state.testMode) return "Paystack test mode is connected. Test transfers are simulated and do not move real money; test withdrawals do not reduce your real available balance.";
  if (!state.transfersEnabled) return "Paystack transfers are disabled. Configure PAYSTACK_TRANSFERS_ENABLED=true with a matching server-only test or live PAYSTACK_TRANSFER_SECRET_KEY, then restart this server.";
  const balance = Number(state.availableMinor || 0);
  return balance < 0 ? "Withdrawals are paused because a refund or reversal created a negative wallet balance. Contact Skillmate support."
    : `${formatMoney(Math.max(0, balance) / 100)} is available to withdraw. Paystack may apply transfer fees.`;
}
