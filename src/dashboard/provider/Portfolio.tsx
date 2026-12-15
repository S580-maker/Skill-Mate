// "Your portfolio" on My listings: the student's work samples, the add dialog
// and removal. Ported from renderPortfolio and the #portfolio-form and
// #portfolio-grid handlers in user.js, and the #portfolio-modal markup in
// index.html.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { compressImageFile } from "../../lib/service-form-utils";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { getCategoryIcon } from "../marketplace/catalog";
import type { PortfolioItem } from "../marketplace/data";
import { useMarketplace } from "../marketplace/state";
import type { EditorClient } from "./ServiceEditor";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_UPLOAD_BYTES = 1_000_000;

type Shown = PortfolioItem & { pending?: boolean };

function WorkCard({ item, onRemove }: { item: Shown; onRemove(): void }) {
  const [failed, setFailed] = useState(false);
  return (
    <article className="portfolio-item">
      {item.image && !failed
        ? <img className="portfolio-art portfolio-image" src={item.image} alt="" width={96} height={72} loading="lazy" decoding="async" onError={() => setFailed(true)} />
        : <span className="portfolio-art">{getCategoryIcon("Design")}</span>}
      <div><strong>{item.title}</strong><small>{item.description}</small></div>
      <button type="button" className="portfolio-remove" disabled={item.pending} aria-busy={item.pending || undefined} data-remove-work={item.id} aria-label={`Remove ${item.title}`} onClick={onRemove}>×</button>
    </article>
  );
}

export function Portfolio() {
  const { profile } = useDashboard();
  const { load, client: readClient, ownPortfolio, setOwnPortfolio, refresh } = useMarketplace();
  const client = readClient as unknown as EditorClient | null;
  const { run, showToast } = useActions();
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  // Items being added, shown first until the reload after saving has them.
  const [adding, setAdding] = useState<Shown[]>([]);
  const previews = useRef(new Set<string>());
  useEffect(() => () => previews.current.forEach(url => URL.revokeObjectURL(url)), []);

  const items: Shown[] = [...adding.filter(item => !ownPortfolio.some(saved => saved.id === item.id)), ...ownPortfolio];

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    const fields = event.currentTarget.elements;
    const title = fields.namedItem("portfolio-title") as HTMLInputElement;
    const description = fields.namedItem("portfolio-description") as HTMLTextAreaElement;
    const file = (fields.namedItem("portfolio-image") as HTMLInputElement).files?.[0];
    if (!event.currentTarget.reportValidity()) return;
    if (file && !IMAGE_TYPES.includes(file.type)) { showToast("Choose a JPG, PNG or WebP image for your portfolio."); return; }
    if (file && file.size > MAX_UPLOAD_BYTES) { showToast("Please choose an image smaller than 1 MB."); return; }
    const preview = file ? URL.createObjectURL(file) : "";
    if (preview) previews.current.add(preview);
    const pendingItem: Shown = { id: crypto.randomUUID(), title: title.value.trim(), description: description.value.trim(), imagePath: "", image: preview, pending: true };
    const forget = () => {
      setAdding(current => current.filter(item => item.id !== pendingItem.id));
      if (preview) { URL.revokeObjectURL(preview); previews.current.delete(preview); }
    };
    void run(async () => {
      let imagePath: string | null = null;
      if (file) {
        const compressed = await compressImageFile(file, { maxDimension: 1600, quality: 0.84, maxInputBytes: 5_000_000, maxOutputBytes: 1_000_000 });
        imagePath = `${profile.id}/${crypto.randomUUID()}.webp`;
        const { error: uploadError } = await client.storage.from("portfolio-images").upload(imagePath, compressed, { contentType: compressed.type, upsert: false });
        if (uploadError) throw uploadError;
      }
      const { error } = await client.from("portfolio_items").insert({
        id: pendingItem.id, provider_id: profile.id, title: pendingItem.title, description: pendingItem.description, image_path: imagePath,
      });
      if (error) {
        if (imagePath) {
          const { error: cleanupError } = await client.storage.from("portfolio-images").remove([imagePath]);
          if (cleanupError) console.error("Could not clean up an uploaded portfolio image.", cleanupError);
        }
        throw error;
      }
      // Saved. A failed reload keeps the item and only asks for a reload.
      await refresh();
      forget();
      dialog.current?.close();
      form.current?.reset();
      showToast("Portfolio item added to your profile.");
    }, "Could not add this portfolio item.", {
      loadingMessage: "Adding portfolio item…",
      optimistic: () => setAdding(current => [pendingItem, ...current]),
      rollback: forget,
    });
  };

  const remove = (item: Shown) => {
    if (!client || item.pending) return;
    const index = ownPortfolio.findIndex(saved => saved.id === item.id);
    void run(async () => {
      const { data, error } = await client.from("portfolio_items").delete().eq("id", item.id).eq("provider_id", profile.id).select("id");
      if (error) throw error;
      if (!data?.length) {
        throw Object.assign(new Error("This portfolio item could not be removed. Refresh and try again."), {
          userMessage: "This portfolio item could not be removed. Refresh and try again.",
        });
      }
      if (item.imagePath) {
        const { error: storageError } = await client.storage.from("portfolio-images").remove([item.imagePath]);
        if (storageError) console.error("Portfolio item was removed, but its image could not be deleted.", storageError);
      }
      await refresh();
      showToast("Portfolio item removed.");
    }, "Could not remove this portfolio item.", {
      loadingMessage: "Removing portfolio item…",
      optimistic: () => setOwnPortfolio(current => current.filter(saved => saved.id !== item.id)),
      rollback: () => setOwnPortfolio(current => current.some(saved => saved.id === item.id) ? current
        : [...current.slice(0, Math.max(0, index)), item, ...current.slice(Math.max(0, index))]),
    });
  };

  return (
    <>
      <div className="portfolio-panel panel">
        <div className="panel-heading"><div><h2>Your portfolio</h2><p>Show students what you can do.</p></div>
          <button className="button button-outline button-small" type="button" data-open="portfolio-modal" disabled={load.state !== "ready"} onClick={() => dialog.current?.showModal()}>＋ Add work</button></div>
        <div className="portfolio-grid" id="portfolio-grid">
          {items.length ? items.map(item => <WorkCard key={item.id} item={item} onRemove={() => remove(item)} />)
            : <div className="empty-card"><strong>Your portfolio is ready to grow</strong><small>Add examples of your best work.</small></div>}
        </div>
      </div>
      <dialog ref={dialog} className="app-modal" id="portfolio-modal" aria-labelledby="portfolio-modal-title">
        <form ref={form} className="modal-frame" id="portfolio-form" noValidate onSubmit={submit}>
          <button className="modal-close" type="button" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
          <p className="eyebrow">Show your work</p><h2 id="portfolio-modal-title">Add to your portfolio</h2>
          <p className="modal-description">Add a project title and a short description to showcase your skills.</p>
          <label>Project title<input id="portfolio-title" name="portfolio-title" required maxLength={50} placeholder="e.g. Society event poster" /></label>
          <label>What did you create?<textarea id="portfolio-description" name="portfolio-description" rows={3} required maxLength={180} placeholder="Tell students about the project..."></textarea></label>
          <label>Choose an image (optional)<input id="portfolio-image" name="portfolio-image" type="file" accept="image/*" /></label>
          <button className="button button-primary modal-submit" type="submit">Add portfolio item</button>
        </form>
      </dialog>
    </>
  );
}
