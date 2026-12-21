// Price negotiation: negotiations and offers, the offer decisions and the
// start of a price discussion from a service. Ported from
// refreshPriceNegotiations, mapPriceNegotiationRows, submitPriceOfferDecision,
// openServiceDiscussion and the #price-offer-form handler in user.js.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useActions, type ActionError } from "../actions";
import { useDashboard } from "../Dashboard";
import type { MarketplaceClient } from "../marketplace/data";
import { useMarketplace } from "../marketplace/state";
import { useMessages } from "../messages/state";

export type Offer = { id: string; proposerId: string; amount: number; message: string; status: string; createdAt: string };
export type Negotiation = {
  id: string; serviceId: string; providerId: string; customerId: string; conversationId: string;
  listedPrice: number; state: string; agreedPrice: number | null; agreedScope: string; acceptedOfferId: string | null; offers: Offer[];
};
type DbError = { message?: string; details?: string; code?: string };
type Client = MarketplaceClient & { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: DbError | null }> };
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// Missing tables or columns mean the migration is not applied yet.
const MISSING_SCHEMA = ["42P01", "42703", "PGRST205"];

export function toNegotiations(rows: Row[], offers: Row[]): Negotiation[] {
  return rows.map(item => ({
    id: item.id, serviceId: item.service_id, providerId: item.provider_id, customerId: item.customer_id, conversationId: item.conversation_id,
    listedPrice: Number(item.listed_price), state: item.state, agreedPrice: item.agreed_price === null || item.agreed_price === undefined ? null : Number(item.agreed_price),
    agreedScope: item.agreed_scope_snapshot || "", acceptedOfferId: item.accepted_offer_id ?? null,
    offers: offers.filter(offer => offer.negotiation_id === item.id).map(offer => ({
      id: offer.id, proposerId: offer.proposer_id, amount: Number(offer.amount), message: offer.message || "", status: offer.status, createdAt: offer.created_at,
    })),
  }));
}

function isStaleOfferError(error: DbError) {
  return /this offer has already been answered|this price offer could not be found/i.test([error?.message, error?.details].filter(Boolean).join(" "));
}
// Database messages from the price RPCs are written for people; show them.
function exposed(error: DbError): ActionError {
  const result = Object.assign(new Error(error?.message || "Price action failed."), error) as ActionError;
  if (typeof error?.message === "string" && error.message.trim()) result.userMessage = error.message.trim().slice(0, 240);
  return result;
}

export type OfferForm = {
  providerId: string; serviceId: string; action: "initial" | "proposal" | "counter";
  negotiationId?: string; offerId?: string; conversationId?: string; description?: string; chatProposal?: boolean;
};

type NegotiationValue = {
  // False when the migration is missing; price actions then explain that.
  available: boolean;
  negotiations: Negotiation[];
  // The conversation whose discussion is still opening.
  opening: string;
  offerForm: OfferForm | null;
  openOfferForm(form: OfferForm): void;
  closeOfferForm(): void;
  // Sends the offer form; resolves true when saved.
  submitOffer(form: OfferForm, amount: number, message: string): Promise<boolean>;
  decide(negotiationId: string, offerId: string, action: "accept" | "reject"): void;
  // Opens the chat with a service's provider and starts its price discussion;
  // a quote request sends its message into the chat too.
  discuss(providerId: string, serviceId: string, quoteRequest?: string): Promise<void>;
};

const NegotiationContext = createContext<NegotiationValue | null>(null);
export function useNegotiation(): NegotiationValue {
  const value = useContext(NegotiationContext);
  if (!value) throw new Error("useNegotiation must be used inside <NegotiationProvider>.");
  return value;
}

export function NegotiationProvider({ children }: { children: ReactNode }) {
  const { env, navigate } = useDashboard();
  const { run, showToast } = useActions();
  const { load: marketLoad, closeProfile } = useMarketplace();
  const messages = useMessages();
  const client = (env.skillflexSupabase ?? null) as unknown as Client | null;
  const [negotiations, setNegotiations] = useState<Negotiation[]>([]);
  const [available, setAvailable] = useState(true);
  const [opening, setOpening] = useState("");
  const [offerForm, setOfferForm] = useState<OfferForm | null>(null);
  const negotiationsRef = useRef(negotiations);
  negotiationsRef.current = negotiations;

  const loadAll = useCallback(async () => {
    if (!client) return;
    const { data, error } = await client.from("price_negotiations").select("*").order("created_at", { ascending: false }).order("id", { ascending: false });
    if (error) {
      // As in user.js: only a missing schema keeps the flag on (the RPCs then explain); other errors turn it off.
      setAvailable(MISSING_SCHEMA.includes(error.code || ""));
      console.error("Could not load Skill Flex price negotiations. Apply the price negotiation migration.", error);
      return;
    }
    const rows = (data || []) as Row[];
    let offers: Row[] = [];
    if (rows.length) {
      const result = await client.from("price_offers").select("*").in("negotiation_id", rows.map(item => item.id)).order("created_at", { ascending: true });
      if (result.error) {
        setAvailable(MISSING_SCHEMA.includes(result.error.code || ""));
        console.error("Could not load Skill Flex price offers.", result.error);
        return;
      }
      offers = (result.data || []) as Row[];
    }
    setAvailable(true);
    setNegotiations(toNegotiations(rows, offers));
  }, [client]);
  useEffect(() => { void loadAll(); }, [loadAll]);

  // Reloads one negotiation; throws when it cannot be read.
  const loadOne = useCallback(async (negotiationId: string) => {
    if (!client) throw new Error("Not connected.");
    const { data: row, error } = await client.from("price_negotiations").select("*").eq("id", negotiationId).single();
    if (error) throw error;
    const { data: offers, error: offersError } = await client.from("price_offers").select("*").eq("negotiation_id", negotiationId).order("created_at", { ascending: true });
    if (offersError) throw offersError;
    const [negotiation] = toNegotiations([row as Row], (offers || []) as Row[]);
    setNegotiations(list => [negotiation, ...list.filter(item => item.id !== negotiation.id)]);
    return negotiation;
  }, [client]);

  // Refreshes after a saved price action; false means the action saved but the view may be stale.
  const refreshAfterSave = useCallback(async (negotiationId: string) => {
    let ok = true;
    try { await loadAll(); } catch (error) { console.error("The price response was saved, but account data could not be refreshed.", error); ok = false; }
    try { await loadOne(negotiationId); } catch (error) { console.error("The price response was saved, but its negotiation could not be refreshed.", error); ok = false; }
    return ok;
  }, [loadAll, loadOne]);

  const decideRpc = useCallback(async (offerId: string, action: string, negotiationId: string, counterAmount: number | null = null, message = "") => {
    if (!client) throw new Error("Not connected.");
    const { error } = await client.rpc("decide_price_offer", { p_offer_id: offerId, p_action: action, p_counter_amount: counterAmount, p_message: message });
    if (!error) return;
    if (!isStaleOfferError(error)) throw exposed(error);
    try { await loadOne(negotiationId); } catch (refreshError) {
      console.error("Could not refresh the latest state of an answered price offer.", refreshError);
      throw Object.assign(new Error("The offer state changed, but it could not be refreshed."), {
        userMessage: "This offer changed, but its latest status could not be loaded. Reload the conversation and try again." });
    }
    throw Object.assign(new Error(error.message || "This offer is no longer available."), {
      userMessage: "This offer was already answered or is no longer available. Its latest status has been refreshed." });
  }, [client, loadOne]);

  const ensureReady = useCallback((what: string) => {
    if (!client) { showToast(`${what} requires a connected Skill Flex account.`, "error"); return false; }
    if (!available) { showToast("Price negotiation is unavailable until the Supabase migration has been applied.", "error"); return false; }
    return true;
  }, [available, client, showToast]);

  const openOfferForm = useCallback((form: OfferForm) => { if (ensureReady("Price negotiation")) setOfferForm(form); }, [ensureReady]);
  const closeOfferForm = useCallback(() => setOfferForm(null), []);

  const submitOffer = useCallback((form: OfferForm, amount: number, message: string) => run(async () => {
    if (!client) throw new Error("Not connected.");
    let conversationId = form.conversationId || negotiationsRef.current.find(item => item.id === form.negotiationId)?.conversationId || "";
    let negotiationId = form.negotiationId || "";
    if (form.action === "counter") {
      await decideRpc(form.offerId || "", "counter", negotiationId, amount, message);
    } else {
      if (!conversationId) {
        const { data, error } = await client.rpc("start_conversation", { p_other_user_id: form.providerId, p_booking_id: null });
        if (error) throw exposed(error);
        conversationId = data as string;
      }
      const { data, error } = await client.rpc("create_price_negotiation", { p_service_id: form.serviceId, p_conversation_id: conversationId, p_initial_amount: amount, p_message: message });
      if (error) throw exposed(error);
      if (!data) throw new Error("The price proposal was sent, but its negotiation could not be refreshed.");
      negotiationId = data as string;
    }
    const ok = await refreshAfterSave(negotiationId);
    setOfferForm(null);
    closeProfile();
    if (conversationId) messages.setActive(conversationId);
    navigate("messages");
    showToast(!ok ? `${form.action === "counter" ? "Counteroffer" : "Price proposal"} saved. Reload the page to refresh the latest offer status.`
      : form.action === "counter" ? "Counteroffer sent." : "Price proposal sent.", ok ? "success" : "error");
  }, "Could not send this price proposal.", {
    loadingMessage: "Sending your price proposal…",
    formatFailureMessage: error => error.userMessage || "The price proposal could not be sent. Check the conversation and current offer status, then try again.",
  }), [client, closeProfile, decideRpc, messages, navigate, refreshAfterSave, run, showToast]);

  const decide = useCallback((negotiationId: string, offerId: string, action: "accept" | "reject") => {
    const before = negotiationsRef.current.find(item => item.id === negotiationId);
    const offer = before?.offers.find(item => item.id === offerId);
    void run(async () => {
      await decideRpc(offerId, action, negotiationId);
      const ok = await refreshAfterSave(negotiationId);
      showToast(!ok ? "Your response was saved. Reload the page to refresh the latest price details."
        : action === "accept" ? "Price accepted. The agreed price is now ready for booking." : "Price offer rejected.", ok ? "success" : "error");
    }, "Could not update this price offer.", {
      loadingMessage: "Updating price offer…",
      optimistic: () => {
        if (!before || !offer) return;
        setNegotiations(list => list.map(item => item.id !== negotiationId ? item : {
          ...item, ...(action === "accept" ? { state: "agreed", agreedPrice: offer.amount, acceptedOfferId: offer.id } : {}),
          offers: item.offers.map(entry => entry.id === offerId ? { ...entry, status: action === "accept" ? "accepted" : "rejected" } : entry),
        }));
      },
      rollback: () => { if (before) setNegotiations(list => list.map(item => item.id === negotiationId ? before : item)); },
    });
  }, [decideRpc, refreshAfterSave, run, showToast]);

  const discuss = useCallback(async (providerId: string, serviceId: string, quoteRequest = "") => {
    if (!ensureReady("Price discussion") || !client) return;
    const data = marketLoad.state === "ready" ? marketLoad.data : null;
    const provider = data?.providers.find(item => item.id === providerId);
    const service = data?.services.find(item => item.id === serviceId);
    await run(async () => {
      if (!provider) throw new Error("The service provider could not be found.");
      const { data: conversationId, error } = await client.rpc("start_conversation", { p_other_user_id: providerId, p_booking_id: null });
      if (error) throw error;
      const chatId = conversationId as string;
      await messages.ensureChat(chatId, providerId, provider.name);
      closeProfile();
      setOpening(chatId);
      messages.setActive(chatId);
      navigate("messages");
      let quoteSent = false;
      try {
        const { data: negotiationId, error: negotiationError } = await client.rpc("create_price_negotiation", {
          p_service_id: serviceId, p_conversation_id: chatId, p_initial_amount: null, p_message: "" });
        if (negotiationError) throw negotiationError;
        if (quoteRequest) {
          quoteSent = await messages.sendAndWait(chatId, `Custom quote request for ${service?.title || "this service"}: ${quoteRequest}`);
          if (!quoteSent) throw new Error("Quote message not confirmed.");
        }
        await loadOne(negotiationId as string);
        if (quoteRequest) showToast("Quote request sent. Accept the provider’s exact price and scope before booking.", "success");
      } catch (finishError) {
        console.error("Could not finish loading the Skill Flex price discussion.", finishError);
        showToast(quoteRequest
          ? quoteSent ? "Quote request sent, but the conversation could not refresh. Reopen it to see the provider’s response."
            : "Your quote message was not confirmed as sent. It is saved in this conversation; tap Retry to send it."
          : "Chat is open, but the price discussion could not finish loading. You can still message the provider.", "error");
      } finally { setOpening(""); }
    }, "Could not open price discussion.", {
      loadingMessage: "Opening your conversation…",
      formatFailureMessage: () => "Could not open the price discussion. Check that the migration is applied and try again.",
    });
  }, [client, closeProfile, ensureReady, loadOne, marketLoad, messages, navigate, run, showToast]);

  const value = useMemo<NegotiationValue>(() => ({ available, negotiations, opening, offerForm, openOfferForm, closeOfferForm, submitOffer, decide, discuss }),
    [available, negotiations, opening, offerForm, openOfferForm, closeOfferForm, submitOffer, decide, discuss]);
  return <NegotiationContext.Provider value={value}>{children}</NegotiationContext.Provider>;
}
