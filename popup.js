const el = (id) => document.getElementById(id);

// Totals saved by content.js
browser.storage.local.get({ deletedPosts: 0, undoneReposts: 0 }).then((totals) => {
  for (const [key, value] of Object.entries(totals)) el(key).textContent = value;
});

el("all").addEventListener("change", () => {
  el("amount").disabled = el("all").checked; // greyed out
});

el("run").addEventListener("click", async () => {
  const options = {
    posts: el("posts").checked,
    reposts: el("reposts").checked,
    all: el("all").checked,
    amount: Number(el("amount").value),
    test: el("test").checked,
  };
  if (!options.posts && !options.reposts) {
    el("error").textContent = "Tick posts, reposts or both.";
  } else if (!options.all && !Number.isInteger(options.amount) || options.amount < 1) {
    el("error").textContent = "Enter a whole number, 1 or more.";
  } else {
    await browser.runtime.sendMessage({ type: "start", options });
    window.close();
  }
});
