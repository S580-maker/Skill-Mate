// The provider profile dialog: identity, evidence before booking, services,
// education and skills with a private CV link, work samples and reviews.
// Ported from openProviderProfile and loadProviderCv in provider-profile.js
// and the #provider-detail-modal click handler in user.js. Booking, messages,
// offers and reports use their own dialogs; group requests move later. Request
// booking hands over to the booking request dialog.
import { useCallback, useEffect, useRef, useState } from "react";
import { safeImageUrl } from "../../lib/marketplace-utils";
import { useAccount } from "../account/state";
import { useActions } from "../actions";
import { useBookingRequest } from "../bookings/BookingRequest";
import { useMessages } from "../messages/state";
import { useNegotiation } from "../negotiation/state";
import { useDashboard } from "../Dashboard";
import { getCategoryIcon } from "./catalog";
import type { MarketplaceClient } from "./data";
import { Avatar, detailLabel, priceLabel } from "./parts";
import { useMarketplace } from "./state";

const CV_PATH = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/i;
const CV_TIMEOUT_MS = 20000;

type CvClient = { storage: { from(bucket: string): { createSignedUrl(path: string, seconds: number): PromiseLike<{ data: { signedUrl: string } | null; error: unknown }> } } };
type CvState = { state: "loading" } | { state: "ready"; url: string } | { state: "failed" };

function withTimeout<T>(request: PromiseLike<T>, milliseconds = CV_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Request timed out")), milliseconds);
    Promise.resolve(request).then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}

function negotiationLabel(service: { priceType: string; negotiationMode: string }): string {
  if (service.priceType === "range") return "Price range · custom quote required";
  return service.negotiationMode === "fixed" ? "Fixed Price" : service.negotiationMode === "hybrid" ? "Custom price & scope" : "Negotiation · price only";
}

// Signed links expire after 15 minutes, so each opening asks for a fresh one.
function ProviderCv({ client, path, name }: { client: MarketplaceClient; path: string; name: string }) {
  const [cv, setCv] = useState<CvState>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const region = useRef<HTMLDivElement>(null);
  const focusNext = useRef(false);
  useEffect(() => {
    let current = true;
    setCv({ state: "loading" });
    withTimeout((client as unknown as CvClient).storage.from("provider-cvs").createSignedUrl(path, 900)).then(({ data, error }) => {
      if (error) throw error;
      const url = new URL(data?.signedUrl || "");
      if (!["https:", "http:"].includes(url.protocol)) throw new Error("Invalid CV link");
      if (current) setCv({ state: "ready", url: url.href });
    }).catch(error => {
      if (!current) return;
      console.error("Could not create a signed provider CV link.", error);
      setCv({ state: "failed" });
    });
    return () => { current = false; };
  }, [client, path, attempt]);
  useEffect(() => {
    if (cv.state === "loading" || !focusNext.current) return;
    focusNext.current = false;
    region.current?.querySelector<HTMLElement>("a, button")?.focus();
  }, [cv.state]);
  const retry = () => { focusNext.current = true; setAttempt(count => count + 1); };
  return (
    <div className="showcase-cv-status" data-provider-cv ref={region} role={cv.state === "failed" ? "alert" : "status"} aria-busy={cv.state === "loading" || undefined}>
      {cv.state === "loading" && "Loading professional CV…"}
      {cv.state === "ready" && <a className="showcase-cv-link" href={cv.url} target="_blank" rel="noopener noreferrer"><span aria-hidden="true">↗</span><span><strong>View professional CV</strong><small>{name || "PDF document"} · Secure link expires in 15 minutes</small></span></a>}
      {cv.state === "failed" && <><span>The CV is unavailable. You can still book or message this student.</span><button type="button" className="button button-small button-outline" onClick={retry}>Retry CV</button></>}
    </div>
  );
}

function WorkSample({ work, category }: { work: { title: string; description: string; image: string }; category: string }) {
  const image = safeImageUrl(work.image);
  const [failed, setFailed] = useState(false);
  return (
    <article className="showcase-work-card">
      {image && !failed ? <img src={image} alt={work.title} loading="lazy" decoding="async" onError={() => setFailed(true)} /> : <div className="portfolio-placeholder" aria-hidden="true">{getCategoryIcon(category)}</div>}
      <div><strong>{work.title}</strong>{work.description && <p>{work.description}</p>}</div>
    </article>
  );
}

export function ProviderProfile() {
  const { profile } = useDashboard();
  const { load, entries, client, profileTarget, closeProfile, providerServices, reviewSummary } = useMarketplace();
  const { showToast } = useActions();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const data = load.state === "ready" ? load.data : null;
  const provider = profileTarget ? entries.find(entry => entry.id === profileTarget.providerId) : undefined;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (provider && !element.open) {
      opener.current = document.activeElement as HTMLElement | null;
      element.showModal();
      element.querySelector<HTMLElement>(".modal-close")?.focus();
    } else if (!provider && element.open) element.close();
  }, [provider]);
  // Runs on the close event (Escape) and from the close button; a second run does nothing.
  const onClose = useCallback(() => {
    closeProfile();
    const target = opener.current;
    opener.current = null;
    if (target?.isConnected) target.focus();
  }, [closeProfile]);
  useEffect(() => {
    const element = dialog.current;
    element?.addEventListener("close", onClose);
    return () => element?.removeEventListener("close", onClose);
  }, [onClose]);

  const { openBooking } = useBookingRequest();
  const { openWith } = useMessages();
  const { openOfferForm, discuss } = useNegotiation();
  const closeForAction = () => { opener.current = null; dialog.current?.close(); closeProfile(); };
  const { openReport } = useAccount();
  const later = () => showToast("This opens in a later step of the React dashboard.");
  const jump = (heading: string) => {
    const target = [...(content.current?.querySelectorAll("h3") || [])].find(item => item.textContent === heading);
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start", behavior: "auto" });
  };

  const services = provider ? providerServices(provider.id) : [];
  const selected = services.find(service => service.id === profileTarget?.serviceId) || services[0];
  const rating = provider ? reviewSummary(provider) : { rating: "New", count: 0 };
  const reviews = provider && data ? data.reviews.filter(review => review.providerId === provider.id)
    .sort((left, right) => (Date.parse(right.date) || 0) - (Date.parse(left.date) || 0)) : [];
  const skills = (provider?.skills || []).filter(Boolean);
  const hasCv = Boolean(client && provider?.cvPath && CV_PATH.test(provider.cvPath) && provider.cvPath.startsWith(`${provider.id}/`));
  const timezone = provider && data?.scheduled.get(provider.id);
  const summary = provider && data?.scheduled.has(provider.id)
    ? `Published appointment hours · ${timezone}. Choose a date to check current slots.`
    : "Ask the provider about available times. Your requested appointment needs their confirmation.";
  const evidence = selected || provider;

  return (
    <dialog ref={dialog} className="app-modal provider-detail-modal" id="provider-detail-modal" aria-labelledby="provider-detail-title">
      <div className="modal-frame">
        <button className="modal-close" type="button" aria-label="Close" onClick={() => { dialog.current?.close(); onClose(); }}>×</button>
        <p className="eyebrow">SKILLMATE PROVIDER PROFILE</p>
        <h2 id="provider-detail-title">{selected?.title || provider?.service || "Provider details"}</h2>
        <div id="provider-detail-content" ref={content}>
          {provider && evidence && <>
            <header className="showcase-hero">
              <div className="showcase-orbit" aria-hidden="true"></div>
              <div className="showcase-identity"><Avatar provider={provider} /><div><span className="showcase-kicker">{provider.verified ? "✦ CAMPUS VERIFIED" : "SKILL FLEX PROVIDER"}</span><h2>{provider.name}</h2><p>{provider.course || "Student provider"} · {provider.campus}</p></div></div>
              <p className="showcase-bio">{provider.bio || provider.description || "A student sharing their skills with the campus community."}</p>
              <div className="showcase-stats"><div><strong>{rating.rating}</strong><span>{rating.count} {rating.count === 1 ? "review" : "reviews"}</span></div><i></i><div><strong>{Number(provider.bookings) || 0}</strong><span>completed works</span></div><i></i><div><strong>{services.length}</strong><span>{services.length === 1 ? "service" : "services"}</span></div></div>
            </header>
            <section className="provider-evidence" aria-label="Before you book">
              <div><strong>{selected?.title || provider.service}</strong><span>{priceLabel({ priceType: evidence.priceType || "fixed", minimumPrice: evidence.minimumPrice ?? null, price: evidence.price })}</span><small>{detailLabel({ deliveryMethod: evidence.deliveryMethod || "", estimatedDelivery: evidence.estimatedDelivery || "" })}</small></div>
              <p>{provider.verified ? "Campus verification: a student ID was reviewed by the Skill Flex team. This does not guarantee service quality." : "Campus identity has not been verified. Review work samples and discuss the details before booking."}</p>
              <p>{summary}</p>
              <div className="provider-evidence-links"><button type="button" className="subtle-button" onClick={() => jump("Selected work")}>{provider.portfolio.length} work samples</button><button type="button" className="subtle-button" onClick={() => jump("Student reviews")}>{rating.count} reviews · newest first</button></div>
            </section>
            <section className="detail-section showcase-section"><div className="showcase-section-heading"><span>01</span><h3>Services</h3></div>
              {services.map(service => (
                <div className="detail-service" key={service.id}><span><strong>{service.title}</strong><small>{service.category} · {priceLabel(service)}</small><small>{detailLabel(service)}</small>
                  {service.providerId !== profile.id && <><small>{negotiationLabel(service)}</small>
                    {service.negotiationMode !== "fixed" && <span className="detail-negotiation-actions"><button className="button button-small button-outline" type="button" onClick={() => { closeForAction(); openOfferForm({ providerId: service.providerId, serviceId: service.id, action: "initial", description: "Make a formal price offer. The provider must explicitly accept, reject or counter." }); }}>Make an offer</button><button className="button button-small button-outline" type="button" onClick={() => { closeForAction(); void discuss(service.providerId, service.id); }}>Discuss price</button></span>}</>}
                </span>{service.groups && <span className="detail-group-tag">Group bookings welcome</span>}</div>
              ))}
            </section>
            <section className="detail-section showcase-section"><div className="showcase-section-heading"><span>02</span><h3>Education &amp; skills</h3></div>
              <p className="showcase-education"><strong>{provider.course || "Student"}</strong><span>{provider.campus}</span></p>
              <div className="showcase-skills">{skills.length ? skills.map(skill => <span key={skill}>{skill}</span>) : <span>Skills and specialities shared through listed services</span>}</div>
              {hasCv && client && <ProviderCv key={provider.id} client={client} path={provider.cvPath} name={provider.cvName} />}
            </section>
            <section className="detail-section showcase-section"><div className="showcase-section-heading"><span>03</span><h3>Selected work</h3></div>
              <div className="showcase-work-grid">{provider.portfolio.length ? provider.portfolio.map((work, index) => <WorkSample key={`${work.title}-${index}`} work={work} category={provider.category} />)
                : <p className="detail-empty">No work samples added yet. Ask the provider about their experience.</p>}</div>
            </section>
            <section className="detail-section showcase-section"><div className="showcase-section-heading"><span>04</span><h3>Student reviews</h3><span className="showcase-review-score">{rating.count ? `★ ${rating.rating}` : "NEW"}</span></div>
              <div className="showcase-review-list">{reviews.length ? reviews.map(review => (
                <article className="showcase-review-card" key={review.bookingId}><div className="showcase-review-heading"><span aria-label={`${Number(review.rating)} out of 5 stars`}>{"★".repeat(Number(review.rating))}{"☆".repeat(5 - Number(review.rating))}</span><time>{new Date(review.date).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</time></div><p>{review.text}</p><small>Verified completed booking</small></article>
              )) : <p className="detail-empty">No reviews yet. Completed work can be reviewed by the customer.</p>}</div>
            </section>
            {services.some(service => service.groups) && <section className="detail-section group-detail-callout"><div><h3>Need help as a group?</h3><p>This provider welcomes group requests.</p></div><button className="button button-outline" type="button" onClick={later}>Book with friends</button></section>}
          </>}
        </div>
        <div className="detail-actions">
          <button className="button button-outline" id="provider-detail-report" type="button" disabled={!provider} onClick={() => { if (provider) openReport({ id: provider.id, name: provider.name }); }}>Report</button>
          <button className="button button-outline" id="provider-detail-message" type="button" disabled={!provider} onClick={() => { if (!provider) return; opener.current = null; dialog.current?.close(); closeProfile(); void openWith(provider.id, provider.name); }}>Message</button>
          <button className="button button-primary" id="provider-detail-book" type="button" disabled={!provider} onClick={() => { if (!profileTarget) return; const { providerId, serviceId } = profileTarget; opener.current = null; dialog.current?.close(); closeProfile(); openBooking(providerId, serviceId); }}>Request booking</button>
        </div>
      </div>
    </dialog>
  );
}
