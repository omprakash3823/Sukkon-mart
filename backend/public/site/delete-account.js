const ask = document.getElementById("ask"), confirm = document.getElementById("confirm"), message = document.getElementById("message");
const say = (text, bad = false) => { message.textContent = text; message.className = bad ? "bad" : ""; };
async function post(path, body) {
  let r;
  try { r = await fetch(`/api/v1${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); }
  catch { throw new Error("Can't connect. Check your internet and try again."); }
  const b = await r.json().catch(() => null);
  if (!r.ok) throw new Error(b?.error?.message ?? "Something went wrong. Please try again.");
  return b;
}
const onSubmit = (form, work) => form.addEventListener("submit", async (e) => {
  e.preventDefault(); say("Please wait…");
  const buttons = [...form.querySelectorAll("button")]; buttons.forEach((b) => (b.disabled = true));
  try { await work(); } catch (x) { say(x.message, true); } finally { buttons.forEach((b) => (b.disabled = false)); }
});
onSubmit(ask, async () => {
  const { devCode } = await post("/account/delete/code", { email: ask.elements.email.value });
  ask.hidden = true; confirm.hidden = false; confirm.elements.code.value = ""; confirm.elements.code.focus();
  say(devCode ? `Test server: your code is ${devCode}` : "");
});
onSubmit(confirm, async () => {
  await post("/account/delete", { email: ask.elements.email.value, code: confirm.elements.code.value });
  confirm.hidden = true; say("Your account has been deleted.");
});
document.getElementById("back").addEventListener("click", () => { confirm.hidden = true; ask.hidden = false; say(""); });
