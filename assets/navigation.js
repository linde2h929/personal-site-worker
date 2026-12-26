import "./hangar.js";
import { focusWithoutScrolling, loadShortcutIcons, localPage, readPage } from "./page.js";
import { syncList } from "./workspace-list.js";
import { formProblem, submitWorkspace } from "./workspace-forms.js";

const root = document.documentElement;
const main = document.getElementById("main");
const positions = new Map();
const listPositions = new Map();
let shown = new URL(location.href);
let entry = history.state?.siteEntry ?? crypto.randomUUID();
let pending;
let submission;

history.replaceState({ ...history.state, siteEntry: entry }, "");
history.scrollRestoration = "manual";

function samePage(left, right) {
  return left.pathname === right.pathname && left.search === right.search;
}

function listKey(url) {
  // Match the server's filters. Form redirects drop unrelated query parameters.
  if (url.pathname === "/workspace/tasks/") {
    return url.pathname + (url.searchParams.get("status") === "completed" ? "?status=completed" : "");
  }
  if (["/", "/workspace/", "/workspace/links/"].includes(url.pathname)) return url.pathname;
  return url.pathname + url.search;
}

function scrollPosition() {
  return { x: window.scrollX, y: window.scrollY };
}

function savePosition() {
  const position = scrollPosition();
  positions.set(entry, position);
  if (main.querySelector("[data-workspace-list]")) listPositions.set(listKey(shown), position);
}

function replacePage(page) {
  const links = document.querySelector(".header-links");
  if (!links.isEqualNode(page.links)) links.replaceWith(page.links);
  for (const selector of [".brand-name", ".site-name"]) {
    const text = page.document.querySelector(selector)?.textContent;
    const element = document.querySelector(selector);
    if (element && text != null && element.textContent !== text) element.textContent = text;
  }
  main.replaceChildren(...page.content.childNodes);
  loadShortcutIcons(main);
  document.title = page.document.title;
  const metadata = 'meta[name="robots"], meta[name="description"], meta[property^="og:"], meta[name="twitter:card"]';
  for (const meta of document.head.querySelectorAll(metadata)) meta.remove();
  document.head.append(...page.document.head.querySelectorAll(metadata));
  document.body.className = page.document.body.className;
}

loadShortcutIcons(main);

function clearLoading() {
  root.removeAttribute("data-site-loading");
  main.removeAttribute("aria-busy");
}

function hashTarget(url) {
  try {
    return url.hash ? document.getElementById(decodeURIComponent(url.hash.slice(1))) : null;
  } catch {
    return null;
  }
}

function showLocation(url, fromHistory, newContent) {
  // Back/Forward changes the address before its page loads. A click can
  // cancel that load and return to the page still visible on screen.
  if (fromHistory || location.href === url.href) {
    entry = history.state?.siteEntry ?? crypto.randomUUID();
    if (!history.state?.siteEntry) history.replaceState({ ...history.state, siteEntry: entry }, "");
  } else {
    entry = crypto.randomUUID();
    history.pushState({ siteEntry: entry }, "", url);
  }
  shown = url;

  const target = hashTarget(url);
  const position = fromHistory ? positions.get(entry) : null;
  if (position) {
    window.scrollTo(position.x, position.y);
  } else if (target) {
    target.scrollIntoView();
  } else {
    window.scrollTo(0, 0);
  }

  if (target || newContent) {
    focusWithoutScrolling(target ?? main.querySelector("h1") ?? main);
  }
}

async function visit(url, fromHistory = false) {
  // A cancelled visit may have superseded the update for the visible page.
  const refresh = pending?.afterWrite;
  pending?.controller.abort();
  pending = undefined;
  clearLoading();
  savePosition();

  if (!refresh && samePage(url, shown)) {
    showLocation(url, fromHistory, false);
    return;
  }

  const controller = new AbortController();
  pending = { controller, url, fromHistory, afterWrite: refresh || Boolean(submission) };
  root.setAttribute("data-site-loading", "");
  main.setAttribute("aria-busy", "true");

  try {
    // Read the destination only after the server has handled the form.
    if (submission) await submission;
    if (controller.signal.aborted) return;
    const response = await fetch(url, {
      mode: "same-origin", credentials: "same-origin", cache: "no-store",
      redirect: "error", signal: controller.signal,
    });
    if (!response.ok) throw new Error("Navigation requires a full page");
    const next = await readPage(response);
    if (controller.signal.aborted) return;
    replacePage(next);
    showLocation(url, fromHistory, true);
  } catch {
    if (!controller.signal.aborted) {
      if (fromHistory) location.replace(url);
      else location.assign(url);
    }
  } finally {
    if (pending?.controller === controller) {
      pending = undefined;
      clearLoading();
    }
  }
}

function applyMutation(page, destination, notice, settings) {
  const current = main.querySelector("[data-workspace-list]");
  const next = page.content.querySelector("[data-workspace-list]");
  if (!next && !(settings && page.content.querySelector("[data-workspace-settings]"))) {
    throw new Error("Updated content is unavailable");
  }
  if (current && listKey(shown) === listKey(destination)) {
    const position = scrollPosition();
    syncList(current, next);
    window.scrollTo(position.x, position.y);
  } else {
    const position = listPositions.get(listKey(destination)) ?? { x: 0, y: 0 };
    history.replaceState({ ...history.state, siteEntry: entry }, "", destination);
    shown = destination;
    replacePage(page);
    focusWithoutScrolling(main.querySelector("h1") ?? main);
    window.scrollTo(position.x, position.y);
  }
  if (notice) {
    const feedback = document.createElement("p");
    feedback.className = "workspace-notice";
    feedback.setAttribute("role", "status");
    feedback.textContent = notice;
    main.querySelector("[data-workspace-list]").before(feedback);
  }
}

document.addEventListener("submit", event => {
  const form = event.target;
  if (event.defaultPrevented || !(form instanceof HTMLFormElement) ||
      !form.hasAttribute("data-workspace-action")) return;
  event.preventDefault();
  // During back/forward navigation the address changes before the old editor
  // leaves the DOM. Ignore input to that editor until the new page is ready.
  if (!samePage(new URL(location.href), shown)) return;
  if (submission) {
    if (!form.hasAttribute("aria-busy")) formProblem(form, "本次未提交，请稍后重试。");
    return;
  }

  const button = event.submitter ?? form.querySelector("button[name]");
  const stillHere = () => !pending && form.isConnected;
  submission = submitWorkspace(form, button, stillHere, applyMutation)
    .finally(() => { submission = undefined; });
  // Restart any pre-submit read. Only the last requested page may render.
  if (pending) void visit(pending.url, pending.fromHistory);
});

document.addEventListener("click", event => {
  if (event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest("a[href]");
  if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
  const url = new URL(link.href);
  if (!localPage(url)) return;
  event.preventDefault();
  void visit(url);
});

window.addEventListener("popstate", () => {
  const url = new URL(location.href);
  if (localPage(url)) void visit(url, true);
});
