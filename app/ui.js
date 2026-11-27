// Small DOM, icon and animation helpers.
import { t } from "./i18n.js";

export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue; // setAttribute("disabled", null) would still disable
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false && k !== "") e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}

const PATHS = {
  play: '<path d="M8 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 8 5.2z" fill="currentColor" stroke="none"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" stroke="none"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
  check: '<path d="M4.5 12.5l5 5 10-11"/>',
  trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>',
  lock: '<rect x="5.5" y="11" width="13" height="9" rx="2.5"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>',
  up: '<path d="M6 14l6-6 6 6"/>',
  back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  next: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
};

export function icon(name) {
  const e = document.createElement("span");
  e.className = "icon";
  e.setAttribute("aria-hidden", "true");
  e.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`;
  return e;
}

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export const scrollBehavior = () => (calm() ? "auto" : "smooth");

// Motion is optional decoration: with reduced motion, or without the library, jump to the end.
export function animate(target, keyframes, options) {
  if (calm() || !window.Motion) return null;
  return window.Motion.animate(target, keyframes, options);
}

// Bottom sheet built on <dialog>, so focus trapping and Escape come for free.
export function openSheet(title, ...kids) {
  const close = h("button", { type: "button", class: "round quiet", "aria-label": t("common.close") }, icon("close"));
  const panel = h("div", { class: "sheet-panel" }, h("div", { class: "sheet-head" }, h("h2", {}, title), close), kids);
  const dialog = h("dialog", { class: "sheet", "aria-label": title }, panel);
  close.onclick = () => dialog.close();
  let pressed = false; // only a press that starts on the backdrop closes the sheet
  dialog.onpointerdown = (e) => (pressed = e.target === dialog);
  dialog.onclick = (e) => pressed && e.target === dialog && dialog.close();
  dialog.onclose = () => {
    dialog.remove();
    dialog.dispatchEvent(new Event("gone"));
  };
  document.body.append(dialog);
  dialog.showModal();
  animate(panel, { transform: ["translateY(100%)", "translateY(0%)"] }, { type: "spring", bounce: 0.15, duration: 0.45 });
  return dialog;
}
