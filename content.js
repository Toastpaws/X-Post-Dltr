// Runs on x.com. Does nothing unless you pressed "Run deletion" in the popup.
(async () => {
  "use strict";

  const job = await browser.runtime.sendMessage({ type: "hello" });
  if (!job) return;
  const { posts, reposts, all, amount, test } = job.options;
  const limit = all ? Infinity : amount;

  // ---------------------------------------------------------------- settings
  const CONFIG = {
    PAUSE_MS: 5000,         // pause after each removal
    STEP_MS: 400,           // pause before each click so menus can open fully
    WAIT_MS: 5000,          // max. wait for a menu, button or post to react
    SCROLL_WAIT_MS: 2000,   // wait for new posts after scrolling
    MAX_EMPTY_SCROLLS: 8,   // end of timeline after this many empty scrolls
    MAX_FAILS: 3,           // stop after this many failures in a row
  };

  // Texts on X's buttons. Add your language if it is missing.
  const DELETE_LABELS = ["Delete", "Löschen"];
  const UNDO_LABELS = ["Undo repost", "Repost rückgängig machen"];

  // All page hooks in one place. Fix them here if X changes its page.
  const SEL = {
    myProfileLink: 'a[aria-label="Profile"], a[aria-label="Profil"]',
    ownProfile: '[data-testid="editProfileButton"]',
    post: 'article',
    author: '[id$="-author"] a[href^="/"]',
    permalink: 'a[id$="-time"]',
    menuButton: 'button[aria-label="More"], button[aria-label="Mehr"]',
    menuItem: '[role="menu"][data-open] [role="menuitem"]',
    dialogButton: '[role="dialog"][data-open] [data-slot="xds-modal-footer-actions"] button',
    reposted: '[data-engagement-action="retweet"] button[aria-pressed="true"]',
  };

  // ----------------------------------------------------------------- helpers
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  // Set as soon as you press Stop or X shows its error. Ends all waiting.
  let haltReason = null;
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const sleep = async (ms) => {
    const end = Date.now() + ms;
    while (!haltReason && Date.now() < end) await pause(Math.min(100, end - Date.now()));
  };

  // Check every 100 ms until check() is truthy. Returns null on timeout.
  const waitFor = async (check, timeout = CONFIG.WAIT_MS) => {
    const end = Date.now() + timeout;
    while (!haltReason && Date.now() < end) {
      const result = check();
      if (result) return result;
      await sleep(100);
    }
    return null;
  };

  // A post's ID is its permalink, e.g. "/name/status/123". Ads have none.
  const idOf = (post) => $(SEL.permalink, post)?.getAttribute("href") ?? null;

  // First open menu item or dialog button with one of these texts
  const byText = (selector, labels) =>
    $$(selector).find((el) => labels.includes(el.textContent.trim()));

  const closeMenu = async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(300);
  };

  // ------------------------------------------------------------- status panel
  $("#remover-panel")?.remove();
  const panel = document.createElement("div");
  panel.id = "remover-panel";
  panel.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;" +
    "background:#111;color:#fff;padding:12px 16px;border-radius:10px;" +
    "font:14px sans-serif;max-width:300px;white-space:pre-line";
  const status = document.createElement("div");
  const button = document.createElement("button");
  button.textContent = "Stop";
  button.style.cssText = "margin-top:8px;padding:4px 14px;cursor:pointer";
  button.onclick = () => { haltReason = "You pressed Stop."; };
  status.textContent = "Opening your Replies tab...";
  panel.append(status, button);
  document.body.append(panel);

  // Show why it ended; the button now closes the box.
  const finish = (text) => {
    status.textContent = text;
    button.textContent = "Close";
    button.onclick = () => panel.remove();
    console.log(text);
  };

  // ----------------------------------------------- go to your own Replies tab
  const claim = () => browser.runtime.sendMessage({ type: "claim" });
  const giveUp = async (text) => { await claim(); finish("Stopped: " + text); };

  const profileLink = await waitFor(() => $(SEL.myProfileLink), 20000);
  if (!profileLink) return giveUp("Profile link not found. Log in to X, then run again.");
  const me = profileLink.getAttribute("href").toLowerCase(); // "/name"
  const repliesPath = me + "/with_replies";

  if (location.pathname.toLowerCase() !== repliesPath) {
    if (job.loads > 2) return giveUp("Could not open your Replies tab.");
    location.assign(repliesPath); // the script starts again on that page
    return;
  }
  await claim();

  // The "Edit profile" button only exists on your own profile.
  if (!await waitFor(() => $(SEL.ownProfile), 20000)) {
    return finish("Stopped: this does not look like your own profile.");
  }
  await waitFor(() => $(SEL.post), 20000);

  const what = [posts && "posts and replies", reposts && "reposts"].filter(Boolean).join(" and ");
  const count = all ? "ALL" : `up to ${amount}`;
  if (!test && !confirm(`Permanently remove ${count} ${what} of @${me.slice(1)}?`)) {
    return finish("Stopped: you cancelled. Nothing was changed.");
  }

  // Totals shown in the popup
  const countRemoval = async (key) => {
    try {
      const saved = await browser.storage.local.get({ [key]: 0 });
      await browser.storage.local.set({ [key]: saved[key] + 1 });
    } catch (error) {
      console.warn("Could not save the counter:", error);
    }
  };

  // ------------------------------------------------------------------ actions
  const deletePost = async (post, id) => {
    const menuButton = $(SEL.menuButton, post);
    if (!menuButton) return false;
    menuButton.click();                                    // 1. open "..." menu

    const deleteItem = await waitFor(() => byText(SEL.menuItem, DELETE_LABELS));
    if (!deleteItem) { await closeMenu(); return false; }
    await sleep(CONFIG.STEP_MS);
    if (haltReason) return false;
    deleteItem.click();                                    // 2. choose Delete

    const confirmButton = await waitFor(() => byText(SEL.dialogButton, DELETE_LABELS));
    if (!confirmButton) { await closeMenu(); return false; }
    await sleep(CONFIG.STEP_MS);
    if (haltReason) return false;
    confirmButton.click();                                 // 3. confirm

    // 4. success only if the post disappears from the page
    return Boolean(await waitFor(() => !post.isConnected || idOf(post) !== id));
  };

  const undoRepost = async (post) => {
    $(SEL.reposted, post).click();                          // 1. repost button

    const confirmButton = await waitFor(() => byText(SEL.menuItem, UNDO_LABELS));
    if (!confirmButton) { await closeMenu(); return false; }
    await sleep(CONFIG.STEP_MS);
    if (haltReason) return false;
    confirmButton.click();                                 // 2. "Undo repost"

    return Boolean(await waitFor(
      () => !post.isConnected || !$(SEL.reposted, post)));
  };

  // ------------------------------------------------- watch for X's error toast
  const X_ERROR = "Try deleting your post again";
  const watcher = new MutationObserver((changes) => {
    for (const change of changes) {
      const nodes = change.type === "characterData" ? [change.target] : change.addedNodes;
      for (const node of nodes) {
        const element = node.nodeType === 1 ? node : node.parentElement;
        // Ignore post texts that happen to contain the same words.
        if (!element || element.closest("article") || element.querySelector("article")) continue;
        if (node.textContent.includes(X_ERROR)) {
          haltReason = "X showed: \"Something went wrong. Try deleting your post " +
            "again in a minute.\" This is probably a rate limit. Wait before retrying.";
        }
      }
    }
  });
  watcher.observe(document.body, { childList: true, subtree: true, characterData: true });
  status.textContent = test ? "Test run starting..." : "Starting...";

  // ---------------------------------------------------------------- main loop
  const startPath = location.pathname;
  const seen = new Set();
  let found = 0, removed = 0, failed = 0, failsInRow = 0, emptyScrolls = 0;
  let reason = "No more posts found (end of timeline).";

  try {
    while (emptyScrolls < CONFIG.MAX_EMPTY_SCROLLS) {
      if (haltReason) break;
      if (location.pathname !== startPath) { reason = "You left the page."; break; }

      // Next post that has an ID and has not been handled yet
      const post = $$(SEL.post).find((p) => idOf(p) && !seen.has(idOf(p)));

      if (!post) {                         // nothing new: load more
        $$(SEL.post).at(-1)?.scrollIntoView();
        window.scrollBy(0, window.innerHeight);
        emptyScrolls++;
        await sleep(CONFIG.SCROLL_WAIT_MS);
        continue;
      }
      emptyScrolls = 0;

      const id = idOf(post);
      seen.add(id);

      const mine = $(SEL.author, post)?.getAttribute("href").toLowerCase() === me;
      const reposted = Boolean($(SEL.reposted, post));
      const remove = posts && mine;
      const unrepost = !remove && reposts && reposted;
      if (!remove && !unrepost) continue;  // not selected, or someone else's

      found++;
      post.scrollIntoView({ block: "center" });

      if (test) {
        post.style.outline = "3px solid red";
        console.log(remove ? "Would delete:" : "Would undo repost:", id);
        status.textContent = `Test run: ${found} found`;
        if (found >= limit) { reason = "Your number was reached."; break; }
        await sleep(150);
        continue;
      }

      await sleep(CONFIG.STEP_MS);
      // Deleting your own post also removes your repost of it.
      const ok = remove ? await deletePost(post, id) : await undoRepost(post);

      if (!ok && haltReason) break;        // interrupted, not a failure

      if (ok) {
        removed++;
        await countRemoval(remove ? "deletedPosts" : "undoneReposts");
        failsInRow = 0;
      } else {
        failed++;
        failsInRow++;
        console.warn("Failed:", id);
      }
      status.textContent = `Removed: ${removed} | Failed: ${failed}`;

      if (failsInRow >= CONFIG.MAX_FAILS) {
        reason = "3 failures in a row (rate limit or changed page?).";
        break;
      }
      await sleep(2000); // give X time to show an error message
      if (haltReason) break;
      if (removed >= limit) { reason = "Your number was reached."; break; }
      await sleep(CONFIG.PAUSE_MS);
    }
  } catch (error) {
    reason = "Script error: " + error.message;
  } finally {
    watcher.disconnect();
  }

  const result = test
    ? `Test run: ${found} found, nothing changed.`
    : `Removed: ${removed} | Failed: ${failed}`;
  finish(`${result}\nStopped: ${haltReason ?? reason}`);
})();
