// The two-step "Add a service" / "Edit your service" dialog: details, then a
// preview, then save through the save_service_listing RPC. Ported from
// service-form.js and the #service-modal markup in index.html.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import * as utils from "../../lib/service-form-utils";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { getCategoryIcon, serviceCategories } from "../marketplace/catalog";
import type { MarketService, MarketplaceClient } from "../marketplace/data";
import { coverUrl, currency } from "../marketplace/parts";
import { useMarketplace } from "../marketplace/state";

type DbError = { code?: string; message?: string } | null;
// The writes the editor needs on top of the marketplace reads.
export type EditorClient = Omit<MarketplaceClient, "storage"> & {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: DbError }>;
  storage: { from(bucket: string): ReturnType<MarketplaceClient["storage"]["from"]> & {
    upload(path: string, file: Blob, options: Record<string, unknown>): PromiseLike<{ error: DbError }>;
    remove(paths: string[]): PromiseLike<{ error: DbError }>;
  } };
};

type Mode = "" | "fixed" | "negotiation" | "range";
type Draft = {
  title: string; category: string; description: string; price: string; groups: boolean;
  deliveryMethod: string; estimatedDelivery: string; negotiationMode: Mode; minimumPrice: string;
};
// A listing that is still being written shows as "Saving...". onSaved gets
// the optimistic copy first, then null once the save ends either way.
export type OwnListing = MarketService & { pending?: boolean };
export type ServiceEditorHandle = { open(service?: MarketService): void };

const needsMinimum = (mode: Mode) => mode === "negotiation" || mode === "range";
const modeTags: Record<string, string> = { fixed: "Fixed Price", negotiation: "Negotiable", range: "Price range" };

function draftFrom(service?: MarketService): Draft {
  const stored = utils.normalizeNegotiationMode(service?.negotiationMode);
  return {
    title: service?.title || "", category: service?.category || serviceCategories[0], description: service?.description || "",
    price: service ? String(service.price ?? "") : "", groups: Boolean(service?.groups),
    deliveryMethod: service?.deliveryMethod || "", estimatedDelivery: service?.estimatedDelivery || "",
    // The form offers three choices; a stored "hybrid" listing edits as "Negotiable".
    negotiationMode: !service ? "" : service.priceType === "range" ? "range" : stored === "hybrid" ? "negotiation" : stored,
    minimumPrice: service?.minimumPrice === null || service?.minimumPrice === undefined ? "" : String(service.minimumPrice),
  };
}

// "range" is stored as hybrid with a range price type, and a hybrid listing
// edited as "Negotiable" keeps its hybrid mode.
function savedMode(draft: Draft, existing?: MarketService): string {
  if (draft.negotiationMode === "range") return "hybrid";
  if (existing?.negotiationMode === "hybrid" && existing.priceType !== "range" && draft.negotiationMode === "negotiation") return "hybrid";
  return draft.negotiationMode;
}

function priceHint(mode: Mode): string {
  if (mode === "range") return "This is the high end of your public range. The service description should explain what this estimate covers.";
  if (mode === "fixed") return "The price covers the scope described above.";
  return "This is the listed price. Your minimum stays private.";
}

export const ServiceEditor = forwardRef<ServiceEditorHandle, { onSaved?(pending: OwnListing | null, id: string): void }>(function ServiceEditor({ onSaved }, ref) {
  const { profile } = useDashboard();
  const { client: readClient, putOwnService, refresh } = useMarketplace();
  const client = readClient as unknown as EditorClient | null;
  const { showToast } = useActions();
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const generation = useRef(0);
  const unusedCovers = useRef(new Set<string>());

  const [existing, setExisting] = useState<MarketService | undefined>();
  const [draftId, setDraftId] = useState("");
  const [draft, setDraft] = useState<Draft>(draftFrom());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ message: string; state: string }>({ message: "", state: "error" });
  const [reviewing, setReviewing] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(true);
  const [schema, setSchema] = useState<{ checking: boolean; extended: boolean; ready: boolean; status: string }>({ checking: false, extended: false, ready: false, status: "" });
  const [cover, setCover] = useState<{ path: string | null; file: Blob | null; url: string }>({ path: null, file: null, url: "" });
  const [imageBusy, setImageBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const blobUrl = useRef("");
  const fileInput = useRef<HTMLInputElement>(null);
  const focusAfter = useRef<string | null>(null);

  const releaseBlob = () => { if (blobUrl.current) URL.revokeObjectURL(blobUrl.current); blobUrl.current = ""; };
  const extended = schema.extended;
  const blocked = busy || imageBusy || schema.checking || !schema.ready;

  const checkSchema = useCallback(async (token: number) => {
    if (!client) return;
    setSchema({ checking: true, extended: false, ready: false, status: "Checking listing and negotiation setup…" });
    try {
      const { error } = await client.from("services").select("cover_image_path, delivery_method, estimated_delivery, price_type, negotiation_mode").limit(0);
      let settingsError = error;
      if (!settingsError) settingsError = (await client.from("service_negotiation_settings").select("service_id").limit(0)).error;
      if (token !== generation.current) return;
      setSchema({ checking: false, extended: !error, ready: !settingsError, status: settingsError
        ? "Price negotiation setup is required before you can publish or edit a service. Apply the latest Supabase migration, then reopen this form." : "" });
    } catch {
      if (token !== generation.current) return;
      setSchema({ checking: false, extended: false, ready: false, status: "Could not verify price negotiation setup. Check your connection and reopen this form." });
    }
  }, [client]);

  // Removes covers replaced by an acknowledged save, once no listing uses them.
  const cleanUnusedCovers = useCallback(async () => {
    if (!client) return;
    for (const path of [...unusedCovers.current]) {
      if (!path.startsWith(`${profile.id}/`)) continue;
      try {
        const { data, error } = await client.from("services").select("id").eq("cover_image_path", path).limit(1);
        if (error) continue;
        if (!data?.length && (await client.storage.from("service-covers").remove([path])).error) continue;
        unusedCovers.current.delete(path);
      } catch { /* Leave uncertain files intact; cleanup can be retried later. */ }
    }
  }, [client, profile.id]);

  useImperativeHandle(ref, () => ({
    open(service?: MarketService) {
      const token = ++generation.current;
      opener.current = document.activeElement as HTMLElement | null;
      releaseBlob();
      setExisting(service);
      setDraftId(service?.id || crypto.randomUUID());
      setDraft(draftFrom(service));
      setErrors({});
      setFeedback({ message: "", state: "error" });
      setReviewing(false);
      setOptionsOpen(true);
      setImageBusy(false);
      setBusy(false);
      setCover({ path: service?.coverImagePath || null, file: null, url: coverUrl(client, service?.coverImagePath) });
      if (fileInput.current) fileInput.current.value = "";
      dialog.current?.showModal();
      void checkSchema(token);
      if (client && service?.id) {
        void Promise.resolve(client.from("service_negotiation_settings").select("minimum_price").eq("service_id", service.id).maybeSingle())
          .then(({ data, error }) => {
            if (token !== generation.current) return;
            if (error) { setFeedback({ message: "Your private minimum price could not be loaded. Reopen the form and try again.", state: "error" }); return; }
            setDraft(current => ({ ...current, minimumPrice: data?.minimum_price === null || data?.minimum_price === undefined ? "" : String(data.minimum_price) }));
          });
      }
    },
  }), [client, checkSchema]);

  useEffect(() => releaseBlob, []);
  useEffect(() => {
    if (!focusAfter.current) return;
    const id = focusAfter.current;
    focusAfter.current = null;
    const target = id === "negotiation-mode" ? dialog.current?.querySelector<HTMLElement>('[name="service-negotiation-mode"]') : document.getElementById(`service-${id}`);
    target?.focus({ preventScroll: id === "review-title" || id === "title" });
    if (body.current && (id === "review-title" || id === "title")) body.current.scrollTop = 0;
  });

  const update = <K extends keyof Draft>(key: K, value: Draft[K], errorIds: string[]) => {
    setDraft(current => ({ ...current, [key]: value }));
    setErrors(current => { const next = { ...current }; errorIds.forEach(id => delete next[id]); return next; });
  };
  const trimmed = (): utils.ServiceDraft => ({
    ...draft, title: draft.title.trim(), description: draft.description.trim(), estimatedDelivery: extended ? draft.estimatedDelivery.trim() : existing?.estimatedDelivery || "",
    deliveryMethod: extended ? draft.deliveryMethod : existing?.deliveryMethod || "",
  });

  const close = () => { if (!busy) dialog.current?.close(); };
  const onClose = () => {
    generation.current++;
    releaseBlob();
    setCover(current => ({ ...current, file: null }));
    void cleanUnusedCovers();
    const target = opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('[data-open="service-modal"]');
    target?.focus();
  };

  const pickCover = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const token = generation.current;
    setImageBusy(true);
    setErrors(current => { const next = { ...current }; delete next.cover; return next; });
    setFeedback({ message: "Preparing your cover image…", state: "loading" });
    try {
      // Check type, signature, size and dimensions, then re-encode to drop
      // the original metadata and upload a bounded, browser-made image.
      const output = await utils.compressImageFile(file, { quality: 0.88 });
      if (token !== generation.current) return;
      releaseBlob();
      blobUrl.current = URL.createObjectURL(output);
      setCover(current => ({ ...current, file: output, url: blobUrl.current }));
      setFeedback({ message: "Cover image ready for your preview.", state: "success" });
    } catch (error) {
      if (token !== generation.current) return;
      setErrors(current => ({ ...current, cover: (error as Error).message || "This image could not be read. Choose another image." }));
      setFeedback({ message: "", state: "error" });
      input.value = "";
    } finally {
      if (token === generation.current) setImageBusy(false);
    }
  };
  const removeCover = () => {
    releaseBlob();
    setCover({ path: null, file: null, url: "" });
    if (fileInput.current) fileInput.current.value = "";
    setErrors(current => { const next = { ...current }; delete next.cover; return next; });
  };

  const showReview = (on: boolean, focus = true) => {
    setReviewing(on);
    if (focus) focusAfter.current = on ? "review-title" : "title";
  };
  const validate = () => {
    const found = utils.validate(trimmed(), serviceCategories, extended);
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) {
      showReview(false, false);
      if (first === "delivery" || first === "estimate") setOptionsOpen(true);
      focusAfter.current = first;
      setFeedback({ message: "Check the highlighted fields before continuing.", state: "error" });
    } else {
      setFeedback({ message: "", state: "error" });
    }
    return !first;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (blocked || !validate()) return;
    if (!reviewing) { showReview(true); return; }
    if (!client) return;
    const values = trimmed();
    const operation = generation.current;
    const mode = savedMode(draft, existing);
    const minimum = needsMinimum(draft.negotiationMode) ? Number(draft.minimumPrice) : null;
    onSaved?.({ ...(existing as MarketService), ...values, id: draftId, providerId: profile.id, price: Number(values.price), groups: draft.groups,
      active: existing?.active ?? true, negotiationMode: mode, priceType: draft.negotiationMode === "range" ? "range" : "fixed",
      minimumPrice: minimum, coverImagePath: cover.path, createdAt: existing?.createdAt || new Date().toISOString(), pending: true }, draftId);
    setBusy(true);
    setFeedback({ message: "Saving your service…", state: "loading" });
    try {
      let path = cover.path;
      if (extended && cover.file) {
        const upload = `${profile.id}/${crypto.randomUUID()}.${cover.file.type === "image/png" ? "png" : "webp"}`;
        const { error } = await client.storage.from("service-covers").upload(upload, cover.file, { contentType: cover.file.type, upsert: false });
        if (error) throw new Error("The cover could not be uploaded. Check your connection and listing-image setup, then try again.");
        // Keep the path for retries: an interrupted save may have committed.
        path = upload;
        setCover(current => ({ ...current, path: upload, file: null }));
      }
      const payload = utils.payload(values, profile.id, path, extended);
      const { data: result, error } = await client.rpc("save_service_listing", {
        p_service_id: draftId, p_title: payload.title, p_category: payload.category, p_description: payload.description,
        p_price: payload.price, p_accepts_groups: payload.accepts_groups, p_cover_image_path: payload.cover_image_path || null,
        p_delivery_method: payload.delivery_method || null, p_estimated_delivery: payload.estimated_delivery || null,
        p_price_type: payload.price_type || "fixed", p_mode: mode, p_minimum_price: minimum,
      });
      const row = (Array.isArray(result) ? result[0] : result) as Record<string, any> | null; // eslint-disable-line @typescript-eslint/no-explicit-any
      if (error || !row) throw new Error("We couldn't save your service and negotiation settings. Check your connection and try again. Your details are still here.");
      const saved: MarketService = {
        id: row.id, providerId: profile.id, title: row.title, category: row.category, price: Number(row.price), description: row.description,
        currency: row.currency || "GHS", createdAt: row.created_at || existing?.createdAt || new Date().toISOString(),
        groups: row.accepts_groups, active: row.is_active, ...utils.metadata(row),
        negotiationMode: mode, minimumPrice: minimum,
      };
      if (saved.coverImagePath) unusedCovers.current.delete(saved.coverImagePath);
      if (existing?.coverImagePath && existing.coverImagePath !== saved.coverImagePath) unusedCovers.current.add(existing.coverImagePath);
      putOwnService(saved);
      onSaved?.(null, draftId);
      setBusy(false);
      dialog.current?.close();
      showToast(existing ? "Service updated." : "Your service is now listed.");
      // Saved already. A failed refresh must not invite a duplicate insert.
      void refresh();
    } catch (error) {
      onSaved?.(null, draftId);
      if (operation === generation.current) {
        setBusy(false);
        setFeedback({ message: (error as Error).message || "Could not save your service. Your details are still here.", state: "error" });
        feedbackRef.current?.focus?.();
      }
    }
  };

  const [exampleTitle, exampleDescription] = utils.example(draft.category);
  const mode = draft.negotiationMode;
  const isRange = mode === "range";
  const fieldError = (id: string) => errors[id] ? <small id={`service-${id}-error`} className="service-field-error">{errors[id]}</small> : <small id={`service-${id}-error`} className="service-field-error" hidden></small>;
  const invalid = (id: string) => errors[id] ? true : undefined;
  const extendedDisabled = !extended || busy || imageBusy;
  const tags = [utils.deliveryLabels[trimmed().deliveryMethod], trimmed().estimatedDelivery, draft.groups && "Groups welcome", modeTags[mode]].filter(Boolean) as string[];

  return (
    <dialog ref={dialog} className="app-modal service-editor" id="service-modal" aria-labelledby="service-modal-title" aria-describedby="service-modal-description"
      onCancel={event => { if (busy) event.preventDefault(); }} onClose={onClose}
      onClick={event => { if (event.target === dialog.current) close(); }}>
      <form className="modal-frame service-editor-form" id="service-form" noValidate aria-busy={busy} onSubmit={submit}>
        <header className="service-editor-header">
          <div><p className="eyebrow">Your skill. Someone’s solution.</p><h2 id="service-modal-title">{existing ? "Edit your service" : "Add a service"}</h2></div>
          <button className="modal-close" type="button" data-close aria-label="Close service editor" disabled={busy} onClick={close}>&times;</button>
          <p id="service-modal-description">Give students a clear picture of what you offer.</p>
          <p className="service-editor-step" id="service-editor-step">{reviewing ? "2 of 2 · Review your listing" : "1 of 2 · Service details"}</p>
        </header>
        <div className="service-editor-body" ref={body}>
          <p id="service-schema-status" className="service-helper" role="status" hidden={!schema.status}>{schema.status}</p>
          <fieldset id="service-fields" className="service-fields" hidden={reviewing} disabled={busy}>
            <legend className="sr-only">Service details</legend>
            <div className="service-field"><label htmlFor="service-title">Service title</label>
              <input id="service-title" required minLength={3} maxLength={100} placeholder={`e.g. ${exampleTitle}`} aria-describedby="service-title-error" aria-invalid={invalid("title")}
                value={draft.title} onChange={event => update("title", event.target.value, ["title"])} />{fieldError("title")}</div>
            <div className="service-field"><label htmlFor="service-category">Category</label>
              <select id="service-category" required aria-describedby="service-category-error" aria-invalid={invalid("category")}
                value={draft.category} onChange={event => update("category", event.target.value, ["category"])}>
                {serviceCategories.map(category => <option key={category}>{category}</option>)}
              </select>{fieldError("category")}</div>
            <div className="service-field"><div className="service-label-row"><label htmlFor="service-description">What will students get?</label><span id="service-description-count">{draft.description.length.toLocaleString()} / 2,000</span></div>
              <textarea id="service-description" rows={4} required minLength={10} maxLength={2000} placeholder={exampleDescription} aria-describedby="service-description-hint service-description-count service-description-error"
                aria-invalid={invalid("description")} value={draft.description} onChange={event => update("description", event.target.value, ["description"])}></textarea>
              <small className="service-helper" id="service-description-hint"><em>A little detail builds trust. Include the scope, deliverables and any extras.</em></small>{fieldError("description")}</div>
            <div className="service-field"><label htmlFor="service-delivery">Delivery method</label>
              <select id="service-delivery" disabled={extendedDisabled} aria-describedby="service-delivery-error" aria-invalid={invalid("delivery")}
                value={draft.deliveryMethod} onChange={event => update("deliveryMethod", event.target.value, ["delivery"])}>
                <option value="">Choose how you work</option><option value="online">Online</option><option value="in_person">In person</option><option value="both">Both</option>
              </select>{fieldError("delivery")}</div>
            <div className="service-field"><label htmlFor="service-price" id="service-price-label">{isRange ? "Highest price (GH₵)" : "Listed price (GH₵)"}</label>
              <input id="service-price" type="number" inputMode="decimal" min="0.01" max="99999999.99" step="0.01" required placeholder="50.00" aria-describedby="service-price-hint service-price-error"
                aria-invalid={invalid("price")} value={draft.price} onChange={event => update("price", event.target.value, ["price"])} />{fieldError("price")}</div>
            <small className="service-helper" id="service-price-hint">{priceHint(mode)}</small>
            <fieldset className="service-negotiation">
              <legend>Pricing</legend>
              {([["fixed", "Fixed Price", "This is the final price for the listed service. No price discussion or proposal actions appear in chat."],
                ["negotiation", "Negotiable", "Discuss the price in chat or make formal offers. The agreed service stays as listed."],
                ["range", "Price range", "Show a low-to-high estimate for the scope listed. Customers can request extras and you’ll send a quote for them to accept before booking."]] as const).map(([value, title, text]) => (
                <label key={value} className="service-negotiation-choice"><input id={`service-negotiation-mode-${value}`} name="service-negotiation-mode" type="radio" value={value} required
                  aria-invalid={invalid("negotiation-mode")} checked={mode === value} onChange={() => update("negotiationMode", value, ["negotiation-mode", "minimum-price"])} />
                  <span><strong>{title}</strong><small>{text}</small></span></label>))}
              {fieldError("negotiation-mode")}
              <div id="service-minimum-price-field" className="service-field" hidden={!needsMinimum(mode)}>
                <label htmlFor="service-minimum-price" id="service-minimum-price-label">{isRange ? "Lowest price in range (GH₵)" : "Minimum acceptable price (GH₵)"}</label>
                <input id="service-minimum-price" type="number" inputMode="decimal" min="0.01" max="99999999.99" step="0.01" placeholder="30.00" required={needsMinimum(mode)}
                  aria-describedby="service-minimum-price-hint service-minimum-price-error" aria-invalid={invalid("minimum-price")}
                  value={draft.minimumPrice} onChange={event => update("minimumPrice", event.target.value, ["minimum-price"])} />
                <small id="service-minimum-price-hint" className="service-helper">{isRange ? "Public. Students will see this as the low end of your range." : "Private. Offers below this amount cannot be accepted."}</small>
                {fieldError("minimum-price")}
              </div>
            </fieldset>
            <details className="service-options" id="service-options" open={optionsOpen} onToggle={event => setOptionsOpen(event.currentTarget.open)}>
              <summary>Show your work <span>Add a photo, delivery estimate &amp; group options</span></summary>
              <div className="service-options-content">
                <div className="service-field"><label htmlFor="service-cover">Cover image <span className="service-optional">Optional</span></label>
                  <div className="service-cover-picker">
                    {cover.url && <img id="service-cover-preview" alt="Selected service cover" src={cover.url} />}
                    <div><strong>Let students see what you can do</strong><p className="service-helper">Add a photo of your braids, designs, food, repairs or other work.<br />JPG, PNG or WebP &middot; up to 5 MB. Use your own work.</p>
                      <input ref={fileInput} id="service-cover" type="file" accept="image/jpeg,image/png,image/webp" disabled={extendedDisabled} aria-describedby="service-cover-error" aria-invalid={invalid("cover")} onChange={pickCover} />
                      {cover.url && <button id="service-cover-remove" type="button" className="subtle-button" disabled={extendedDisabled} onClick={removeCover}>Remove image</button>}
                    </div>
                  </div>{fieldError("cover")}</div>
                <div className="service-field"><label htmlFor="service-estimate">Estimated delivery time <span className="service-optional">Optional</span></label>
                  <input id="service-estimate" maxLength={80} placeholder="e.g. 2 working days, or a 1-hour session" disabled={extendedDisabled} aria-describedby="service-estimate-error" aria-invalid={invalid("estimate")}
                    value={draft.estimatedDelivery} onChange={event => update("estimatedDelivery", event.target.value, ["estimate"])} />{fieldError("estimate")}</div>
                <label className="service-group-option" htmlFor="service-group"><input id="service-group" type="checkbox" checked={draft.groups} onChange={event => update("groups", event.target.checked, [])} />
                  <span><strong>Welcome group bookings</strong><small>Let students book your skill together.</small></span></label>
              </div>
            </details>
          </fieldset>
          <section id="service-review" className="service-review" aria-labelledby="service-review-title" hidden={!reviewing}>
            <h3 id="service-review-title" tabIndex={-1}>Your listing preview</h3><p className="service-helper"><em>A quick look before your skill goes live.</em></p>
            <article className="service-preview-card">
              <div className="service-preview-cover">{cover.url ? <img id="service-review-cover" alt="Service cover" src={cover.url} /> : <span id="service-review-symbol" aria-hidden="true">{getCategoryIcon(draft.category)}</span>}</div>
              <div className="service-preview-copy"><p className="eyebrow" id="service-review-category">{draft.category}</p><h4 id="service-review-name">{draft.title.trim()}</h4>
                <p id="service-review-description">{draft.description.trim()}</p>
                <div className="service-preview-tags" id="service-review-tags">{tags.map(tag => <span key={tag}>{tag}</span>)}</div>
                <strong id="service-review-price">{isRange ? `${currency(draft.minimumPrice)}–${currency(draft.price)}` : currency(draft.price)}</strong></div>
            </article>
          </section>
        </div>
        <footer className="service-editor-footer">
          <p className="modal-feedback" id="service-form-feedback" role="status" aria-live="polite" tabIndex={-1} ref={feedbackRef} data-state={feedback.state} hidden={!feedback.message}>{feedback.message}</p>
          <div className="service-editor-actions">
            {reviewing && <button className="button button-outline" id="service-back" type="button" disabled={busy} onClick={() => { setErrors({}); showReview(false); }}>Back to details</button>}
            {!reviewing && <span className="service-helper" id="service-footer-hint"><em>Clear details. Confident bookings.</em></span>}
            <button className="button button-primary" id="service-submit" type="submit" disabled={blocked}>
              {busy ? "Saving…" : reviewing ? (existing ? "Save changes" : "Publish service") : "Preview service →"}</button>
          </div>
        </footer>
      </form>
    </dialog>
  );
});
