/**
 * The piece on the page: `<arcapush-helper endpoint="/api/helper">`. It holds no key and knows only what the server sends.
 * Add `inline` to set it in the page, always open, instead of floating in the corner.
 * Everything is set with textContent, never as HTML, so no answer can run code. It lives in its own shadow root, so the site's
 * styles and the helper's never touch each other.
 */

type Setup = { on: boolean; ai: boolean; name: string; color: string; product: string; contact: string; listingUrl: string; questions: Array<{ id: string; question: string }> };
type Reply = { answer: string | null; from: "listing" | "team" | "ai" | "unknown" };

const CSS = `
:host { position: fixed; right: max(16px, env(safe-area-inset-right)); bottom: max(16px, env(safe-area-inset-bottom)); z-index: 2147483000; font: 400 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #17211f; }
*, *::before { box-sizing: border-box; }
[hidden] { display: none !important; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; }
:focus-visible { outline: 3px solid var(--c); outline-offset: 2px; }
.open { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 6px 20px 6px 8px; border: 0; border-radius: 999px; background: var(--c); color: var(--on); font-weight: 700; box-shadow: 0 10px 30px rgba(10, 25, 22, .28); }
.panel { display: flex; flex-direction: column; width: min(392px, calc(100vw - 32px)); height: min(620px, calc(100dvh - 32px)); border-radius: 22px; overflow: hidden; background: #fff; box-shadow: 0 18px 50px rgba(10, 25, 22, .28); }
header { display: flex; align-items: center; gap: 12px; padding: 14px 12px 14px 16px; background: var(--c); color: var(--on); }
header div { flex: 1; min-width: 0; }
h2 { margin: 0; font-size: 18px; line-height: 1.25; }
header p { margin: 1px 0 0; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.x { flex: none; width: 44px; height: 44px; border: 0; border-radius: 12px; background: transparent; }
header :focus-visible { outline-color: var(--on); }
.log { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 18px; display: flex; flex-direction: column; gap: 12px; }
.log p { margin: 0; max-width: 92%; overflow-wrap: anywhere; white-space: pre-line; }
.log .q { align-self: flex-end; max-width: 84%; padding: 9px 14px; border-radius: 16px 16px 4px 16px; background: #edf1f0; }
.log .from { margin-top: -8px; font-size: 13px; color: #52615d; }
.log a { align-self: flex-start; display: inline-flex; align-items: center; min-height: 44px; padding: 0 16px; border: 1px solid #52615d; border-radius: 12px; color: #17211f; font-weight: 700; text-decoration: none; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 18px 14px; }
.chips button { min-height: 44px; padding: 0 14px; border: 1px solid #b4c2be; border-radius: 999px; background: #fff; font-size: 14px; font-weight: 600; text-align: left; }
.asked .chips { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding-top: 4px; }
.asked .chips button { flex: none; white-space: nowrap; }
form { display: flex; gap: 8px; margin: 0; padding: 0 18px 14px; }
input { flex: 1; min-width: 0; height: 48px; padding: 0 14px; border: 1px solid #7d8d88; border-radius: 13px; background: #fff; }
.send { flex: none; width: 48px; height: 48px; border: 0; border-radius: 13px; background: var(--c); color: var(--on); display: grid; place-items: center; }
.busy .send, .busy .chips button { opacity: .55; }
.by { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; border-top: 1px solid #e3e9e7; font-size: 13px; font-weight: 600; color: #4a5753; text-decoration: none; }
:host([inline]) { position: static; display: block; z-index: auto; }
:host([inline]) .panel { width: 100%; height: var(--helper-height, 560px); }
@media (max-width: 480px) { :host(.is-open) { left: 10px; right: 10px; bottom: 10px; } .panel { width: 100%; height: min(620px, calc(100dvh - 20px)); } }
`;

const SVG = "http://www.w3.org/2000/svg";
function svg(size: number, box: number, shapes: Array<[string, Record<string, string>]>): SVGSVGElement {
  const root = document.createElementNS(SVG, "svg");
  for (const [key, value] of Object.entries({ width: String(size), height: String(size), viewBox: `0 0 ${box} ${box}`, "aria-hidden": "true", fill: "none" })) root.setAttribute(key, value);
  for (const [tag, attributes] of shapes) {
    const shape = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
    root.append(shape);
  }
  return root;
}
const line = (d: string): [string, Record<string, string>] => ["path", { d, stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" }];
const face = (size: number) => svg(size, 48, [
  ["path", { d: "M24 3C38 3 45 11 45 24S38 45 24 45S3 37 3 24S10 3 24 3Z", fill: "rgba(0,0,0,.28)" }],
  ["path", { d: "M3 24C3 11 10 3 24 3C31 3 36 5 39.5 9C30 10 14 13 3.5 29Z", fill: "#f3b63f" }],
  ["circle", { cx: "17", cy: "26", r: "3.6", fill: "#fff" }],
  ["circle", { cx: "31", cy: "26", r: "3.6", fill: "#fff" }],
  ["path", { d: "M18 34Q24 38.5 30 34", stroke: "#fff", "stroke-width": "2.8", "stroke-linecap": "round" }],
]);

/** Arcapush's own mark, unchanged. */
const arcapush = () => {
  const mark = svg(20, 20, []);
  mark.setAttribute("viewBox", "60 60 493 332");
  for (const d of [
    "M 6 332 C 1 332 -2 328 1 323 L 74 198 C 106 142 146 111 229 94 C 234 93 237 95 235 101 C 218 142 207 191 191 246 C 175 306 159 332 121 332 Z",
    "M 365 0 L 390 0 C 397 0 399 5 394 13 C 375 45 376 81 386 118 C 402 171 440 242 491 322 C 495 329 492 332 486 332 L 367 332 C 333 332 309 299 288 255 C 265 207 257 160 259 119 C 261 73 276 36 310 15 C 326 5 344 0 365 0 Z",
  ]) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "#7B54FF");
    path.setAttribute("transform", "translate(60 60)");
    mark.append(path);
  }
  return mark;
};

/** Black or white, whichever is easier to read on the builder's colour. */
function readable(color: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(color.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (light + 0.05) >= (light + 0.05) / 0.05 ? "#ffffff" : "#000000";
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const FROM: Record<Reply["from"], string> = { listing: "From the product's own listing", team: "Written by the team", ai: "Written by AI from the product's own facts", unknown: "" };

if (typeof HTMLElement !== "undefined" && !customElements.get("arcapush-helper")) {
  customElements.define("arcapush-helper", class extends HTMLElement {
    #started = false;

    connectedCallback() {
      if (this.#started) return;
      this.#started = true;
      void this.#start();
    }

    async #start() {
      const endpoint = this.getAttribute("endpoint") || "/api/helper";
      let setup: Setup;
      try {
        const response = await fetch(endpoint, { headers: { Accept: "application/json" } });
        setup = await response.json() as Setup;
        if (!response.ok || !setup.on) return;
      } catch {
        return; // No helper is better than a broken one.
      }
      const root = this.attachShadow({ mode: "open" });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      root.adoptedStyleSheets = [sheet];
      this.style.setProperty("--c", setup.color);
      this.style.setProperty("--on", readable(setup.color));

      const open = el("button", "open");
      open.type = "button";
      open.setAttribute("aria-expanded", "false");
      open.append(face(44), el("span", "", `Ask ${setup.name}`));

      const panel = el("section", "panel");
      panel.hidden = true;
      // Only called AI when an AI can answer. Without one it is a set list, and visitors are told so.
      const role = `${setup.ai ? "AI helper" : "Helper"} for ${setup.product}`;
      panel.setAttribute("aria-label", `${setup.name}, ${role}`);
      const close = el("button", "x");
      close.type = "button";
      close.setAttribute("aria-label", "Close helper");
      close.append(svg(20, 24, [line("M6 6L18 18 M18 6L6 18")]));
      const title = el("div");
      title.append(el("h2", "", setup.name), el("p", "", role));
      const header = el("header");
      header.append(face(44), title, close);

      const log = el("div", "log");
      log.setAttribute("role", "log");
      log.tabIndex = 0;
      log.append(el("p", "", `Hi, I am ${setup.name}, ${setup.ai ? "an AI helper" : "an automatic helper"}. Ask me about ${setup.product}.`));

      const chips = el("div", "chips");
      const form = el("form");
      const input = el("input");
      input.setAttribute("aria-label", "Ask a question");
      input.placeholder = "Ask a question";
      input.maxLength = 300;
      input.autocomplete = "off";
      const send = el("button", "send");
      send.setAttribute("aria-label", "Send");
      send.append(svg(20, 24, [line("M12 19V5 M6 11L12 5L18 11")]));
      form.append(input, send);

      const by = el("a", "by");
      by.append(arcapush(), el("span", "", "Listed on Arcapush"));
      by.href = setup.listingUrl;
      by.target = "_blank";
      by.rel = "noopener";
      panel.append(header, log, chips, form, by);
      const inline = this.hasAttribute("inline");
      if (inline) {
        close.remove();
        panel.hidden = false;
        root.append(panel);
      } else root.append(open, panel);

      const show = (visible: boolean) => {
        panel.hidden = !visible;
        open.hidden = visible;
        open.setAttribute("aria-expanded", String(visible));
        this.classList.toggle("is-open", visible);
        // On a phone, focusing the input would throw the keyboard over the questions.
        if (visible) (matchMedia("(pointer: coarse)").matches ? close : input).focus();
        else open.focus();
      };

      let busy = false;
      const ask = async (question: string, body: { id: string } | { question: string }) => {
        if (busy) return;
        busy = true;
        panel.classList.add("busy", "asked");
        const asked = el("p", "q", question);
        const answer = el("p", "", "One moment…");
        log.append(asked, answer);
        log.scrollTop = log.scrollHeight;
        try {
          const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
          const reply = await response.json() as Partial<Reply> & { error?: string };
          if (!response.ok) answer.textContent = reply.error ?? "That did not work. Please try again.";
          else if (reply.answer && reply.from) {
            answer.textContent = reply.answer;
            log.append(el("p", "from", FROM[reply.from] ?? ""));
          } else {
            answer.textContent = "I do not know that one, and I will not guess. The team can answer you.";
            const contact = el("a", "", setup.contact.startsWith("mailto:") ? "Email the team" : "Contact the team");
            contact.href = setup.contact;
            log.append(contact);
          }
        } catch {
          answer.textContent = "I could not connect. Please try again.";
        }
        busy = false;
        panel.classList.remove("busy");
        // The question stays in view, so a long answer is read from its start.
        log.scrollTop = asked.offsetTop - log.offsetTop - 12;
      };

      for (const { id, question } of setup.questions) {
        const chip = el("button", "", question);
        chip.type = "button";
        chip.addEventListener("click", () => void ask(question, { id }));
        chips.append(chip);
      }
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const question = input.value.trim();
        if (!question || busy) return;
        input.value = "";
        void ask(question, { question });
      });
      open.addEventListener("click", () => show(true));
      close.addEventListener("click", () => show(false));
      panel.addEventListener("keydown", (event) => { if (event.key === "Escape" && !inline) show(false); });
    }
  });
}

export {};
