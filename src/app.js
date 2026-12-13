import { getUser, handleAuthCallback, login, logout, requestPasswordRecovery, signup, updateUser } from "@netlify/identity";
import { deliveryTotals, RATES } from "./delivery-rules.js";

const $ = id => document.getElementById(id);
const formatNumber = value => Number(value).toLocaleString("en-KE", { maximumFractionDigits: 2 });
const money = value => `KSh ${formatNumber(value)}`;
const legacyKey = "myTractorRecordsV1";
const viewId = new URLSearchParams(location.hash.slice(1)).get("view");
const viewOnly = viewId !== null;
const dateLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
let entries = [];
let working = false;
let authMode = "login";

function notice(message, error = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", error);
  $("status").hidden = !message;
}

function dateISO(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

const today = dateISO(new Date());

function renderDashboard() {
  const weekDate = new Date(`${$("weekPicker").value || today}T12:00:00`);
  const start = new Date(weekDate);
  start.setDate(weekDate.getDate() - ((weekDate.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const list = entries.filter(entry => entry.date >= dateISO(start) && entry.date <= dateISO(end));
  const total = (rows, key) => rows.reduce((sum, entry) => sum + entry[key], 0);
  const income = total(list, "income");
  const expense = total(list, "expense");
  const profit = total(list, "profit");
  const tonnes = formatNumber(total(list, "tonnes"));
  const allIncome = total(entries, "income");
  const allExpense = total(entries, "expense");
  const values = {
    weekRange: `Monday to Sunday: ${dateLabel.format(start)} – ${dateLabel.format(end)}`,
    headIncome: money(income), headExpenses: money(expense), headProfit: money(profit),
    headCount: `${list.length} ${list.length === 1 ? "delivery" : "deliveries"} · ${tonnes} tonnes supplied`,
    dashIncome: money(income), dashWorkers: money(total(list, "workers")), dashFuel: money(total(list, "fuel")),
    dashExpenses: money(expense), dashCount: list.length, dashTonnes: tonnes, dashProfit: money(profit),
    allIncome: money(allIncome), allExpenses: money(allExpense), allProfit: money(allIncome - allExpense),
  };
  for (const [id, value] of Object.entries(values)) $(id).textContent = value;
  $("dashProfit").className = `bigprofit ${profit >= 0 ? "positive" : "negative"}`;
}

function renderHistory() {
  const list = $("historyList");
  list.replaceChildren();
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "card empty";
    empty.textContent = viewOnly ? "No deliveries have been recorded yet." : "No deliveries yet. Use Add to record your first delivery.";
    list.append(empty);
  }
  for (const entry of entries) {
    const card = $("entryTemplate").content.cloneNode(true);
    const values = {
      date: entry.date, zone: `Zone ${entry.zone}`, tonnes: formatNumber(entry.tonnes),
      income: money(entry.income), workers: money(entry.workers), fuel: money(entry.fuel), profit: money(entry.profit),
    };
    for (const [key, value] of Object.entries(values)) card.querySelector(`[data-record="${key}"]`).textContent = value;
    card.querySelector('[data-record="profit"]').className = entry.profit >= 0 ? "positive" : "negative";
    const button = card.querySelector("button");
    button.hidden = viewOnly;
    if (!viewOnly) button.addEventListener("click", () => deleteEntry(entry.id, button));
    list.append(card);
  }
  $("exportCsv").disabled = !entries.length;
}

function showPage(page) {
  if (viewOnly && page === "add") return;
  document.querySelectorAll(".page").forEach(section => { section.hidden = section.id !== page; });
  document.querySelectorAll("nav button").forEach(button => button.classList.toggle("active", button.dataset.page === page));
  window.scrollTo(0, 0);
}

function previewCalculation() {
  const rate = RATES.find(item => item.z === $("zone").value).r;
  const tonnes = Math.max(0, Number($("tonnes").value) || 0);
  const fuel = Math.max(0, Number($("dieselCost").value) || 0);
  const { workerRate, workers, income, expense, profit } = deliveryTotals(tonnes, fuel, rate);
  $("workerRate").value = workerRate;
  $("workerRule").textContent = workerRate === 0 ? "Below 6 tonnes: workers are not paid."
    : workerRate === 160 ? "6 to under 10 tonnes: KSh 160 per tonne." : "10 tonnes and above: KSh 190 per tonne.";
  const values = {
    rateDisplay: `${money(rate)} / tonne`, incomeDisplay: money(income), calcIncome: money(income),
    calcWorkers: money(workers), calcFuel: money(fuel), calcExpenses: money(expense), calcProfit: money(profit),
  };
  for (const [id, value] of Object.entries(values)) $(id).textContent = value;
  $("calcProfit").className = `bigprofit ${profit >= 0 ? "positive" : "negative"}`;
}

async function api(path, { method = "GET", body } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (viewOnly) headers["X-Record-Book"] = viewId;
  const result = await fetch(path, { method, headers, body: JSON.stringify(body), credentials: viewOnly ? "omit" : "same-origin" });
  const data = await result.json().catch(() => ({}));
  if (result.status === 401 && !viewOnly) showAccount();
  if (!result.ok) throw new Error(data.error || "Could not reach the online record book. Please try again.");
  return data;
}

async function perform(button, action) {
  if (working) return;
  working = true;
  button.disabled = true;
  notice("");
  try {
    await action();
  } catch (error) {
    const message = error instanceof TypeError ? "Could not connect. Check your internet connection and try again." : error.message;
    notice(message || "Something went wrong. Please try again.", true);
    window.scrollTo(0, 0);
  } finally {
    working = false;
    button.disabled = false;
  }
}

function renderLink(shareId) {
  $("createLink").hidden = !!shareId;
  $("linkDetails").hidden = !shareId;
  $("shareLink").value = shareId ? new URL(`/#view=${shareId}`, location.origin).href : "";
}

function readLegacyEntries() {
  try {
    const raw = localStorage.getItem(legacyKey);
    const records = JSON.parse(raw || "[]");
    if (Array.isArray(records) && records.length) return { raw, records };
  } catch {
    return null;
  }
  return null;
}

function renderImport() {
  const count = readLegacyEntries()?.records.length || 0;
  $("legacyImport").hidden = !count;
  $("importDescription").textContent = `${count} ${count === 1 ? "delivery is" : "deliveries are"} saved on this device. Import into this account to access these records online.`;
}

async function loadRecords() {
  const data = await api(viewOnly ? "/api/shared-records" : "/api/records");
  if (!Array.isArray(data.entries)) throw new Error("Could not load the online record book. Please try again.");
  entries = data.entries;
  renderDashboard();
  renderHistory();
  if (!viewOnly) {
    renderLink(data.shareId);
    renderImport();
  }
}

async function openBook() {
  await loadRecords();
  $("account").hidden = true;
  $("recordBook").hidden = false;
  $("summary").hidden = false;
  $("sharing").hidden = viewOnly;
  $("signOut").hidden = viewOnly;
  $("openAdd").hidden = viewOnly;
  document.querySelector('[data-page="add"]').hidden = viewOnly;
  $("bookTitle").textContent = viewOnly ? "Shared record book" : "Your online record book";
  $("bookDescription").textContent = viewOnly ? "View only · no sign-in required" : "Deliveries are saved across devices.";
  $("retry").hidden = true;
  showPage(viewOnly ? "history" : "dashboard");
}

function showAccount(mode = "login") {
  authMode = mode;
  $("summary").hidden = true;
  $("recordBook").hidden = true;
  $("retry").hidden = true;
  entries = [];
  renderLink(null);
  renderHistory();
  renderDashboard();
  const labels = {
    login: ["Sign in to your record book", "Sign in to save deliveries online. You can create a view-only link for others once you’re signed in.", "Sign in"],
    signup: ["Create a record book account", "Your account keeps the book private until you create a sharing link.", "Create account"],
    recovery: ["Reset your password", "Enter the email address you use for your record book.", "Send reset email"],
    reset: ["Set a new password", "Choose a new password for your record book account.", "Save password"],
  };
  const [title, description, submit] = labels[mode];
  $("accountTitle").textContent = title;
  $("accountDescription").textContent = description;
  $("authSubmit").textContent = submit;
  $("account").hidden = false;
  $("emailField").hidden = mode === "reset";
  $("email").required = mode !== "reset";
  $("passwordField").hidden = mode === "recovery";
  $("password").required = mode !== "recovery";
  $("password").value = "";
  $("password").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("password").minLength = mode === "login" ? 0 : 8;
  $("showSignup").hidden = mode !== "login";
  $("showRecovery").hidden = mode !== "login";
  $("showLogin").hidden = mode === "login" || mode === "reset";
}

async function start() {
  notice("Opening the online record book…");
  $("retry").hidden = true;
  try {
    if (viewOnly) {
      await openBook();
    } else {
      const callback = await handleAuthCallback();
      if (callback?.type === "recovery") showAccount("reset");
      else if (await getUser()) await openBook();
      else showAccount();
    }
    notice("");
  } catch (error) {
    if (!viewOnly && !(await getUser())) showAccount();
    else $("retry").hidden = false;
    notice(error.message || "Could not open the online record book.", true);
  }
}

function deleteEntry(id, button) {
  if (!working && confirm("Delete this delivery from the online record book?")) {
    perform(button, async () => {
      await api(`/api/records?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      entries = entries.filter(entry => entry.id !== id);
      renderHistory();
      renderDashboard();
      notice("Delivery deleted.");
    });
  }
}

function exportCSV() {
  const rows = [["Date", "Zone", "Tonnes", "Rate per tonne", "Transport income", "Workers payment", "Diesel expense", "Total expenses", "Profit"],
    ...entries.map(entry => [entry.date, entry.zone, entry.tonnes, entry.rate, entry.income, entry.workers, entry.fuel, entry.expense, entry.profit])];
  const csv = rows.map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "my-tractor-business-records.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

for (const rate of RATES) {
  const option = document.createElement("option");
  option.value = rate.z;
  option.textContent = `Zone ${rate.z} · ${rate.d}`;
  $("zone").add(option);
  const row = $("rateRows").insertRow();
  for (const value of [rate.z, rate.d, money(rate.r)]) row.insertCell().textContent = value;
}
$("deliveryDate").value = today;
$("weekPicker").value = today;
$("zone").value = "A";
$("deliveryForm").addEventListener("input", previewCalculation);
previewCalculation();
document.querySelectorAll("nav button").forEach(button => button.addEventListener("click", () => showPage(button.dataset.page)));
$("openAdd").addEventListener("click", () => showPage("add"));
$("weekPicker").addEventListener("change", renderDashboard);
for (const [id, offset] of [["prevWeek", -7], ["nextWeek", 7]]) {
  $(id).addEventListener("click", () => {
    const date = new Date(`${$("weekPicker").value || today}T12:00:00`);
    date.setDate(date.getDate() + offset);
    $("weekPicker").value = dateISO(date);
    renderDashboard();
  });
}
$("retry").addEventListener("click", start);
window.addEventListener("hashchange", () => location.reload());
$("exportCsv").addEventListener("click", exportCSV);
$("refreshRecords").addEventListener("click", event => perform(event.currentTarget, async () => {
  try {
    await loadRecords();
    notice("Record book refreshed.");
  } catch (error) {
    if (viewOnly) {
      $("recordBook").hidden = true;
      $("summary").hidden = true;
      $("retry").hidden = false;
    }
    throw error;
  }
}));

if (!viewOnly) {
  for (const [id, mode] of [["showSignup", "signup"], ["showRecovery", "recovery"], ["showLogin", "login"]]) {
    $(id).addEventListener("click", () => {
      if (working) return;
      notice("");
      showAccount(mode);
    });
  }
  $("authForm").addEventListener("submit", event => {
    event.preventDefault();
    perform($("authSubmit"), async () => {
      const email = $("email").value.trim();
      const password = $("password").value;
      if (authMode === "recovery") {
        await requestPasswordRecovery(email);
        showAccount();
        notice("If an account uses that email address, a password reset link is on its way.");
        return;
      }
      if (authMode === "signup") {
        const user = await signup(email, password);
        if (!user.emailVerified) {
          showAccount();
          notice("Check your email and confirm your account before signing in.");
          return;
        }
      } else if (authMode === "reset") {
        await updateUser({ password });
      } else {
        await login(email, password);
      }
      $("password").value = "";
      $("account").hidden = true;
      try {
        await openBook();
      } catch (error) {
        if ($("account").hidden) $("retry").hidden = false;
        throw error;
      }
    });
  });
  $("signOut").addEventListener("click", event => perform(event.currentTarget, async () => {
    try {
      await logout();
    } finally {
      showAccount();
    }
    notice("You’re signed out.");
  }));
  $("deliveryForm").addEventListener("submit", event => {
    event.preventDefault();
    perform($("saveDelivery"), async () => {
      const date = $("deliveryDate").value;
      const entry = await api("/api/records", { method: "POST", body: {
        date, zone: $("zone").value, tonnes: $("tonnes").valueAsNumber, fuel: $("dieselCost").valueAsNumber,
      } });
      entries = [entry, ...entries].sort((first, second) => second.date.localeCompare(first.date));
      $("weekPicker").value = date;
      renderDashboard();
      renderHistory();
      showPage("history");
      notice("Delivery saved online.");
    });
  });
  $("createLink").addEventListener("click", event => perform(event.currentTarget, async () => {
    const { shareId } = await api("/api/record-link", { method: "POST" });
    renderLink(shareId);
    notice("View-only link created.");
  }));
  $("copyLink").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("shareLink").value);
      notice("View-only link copied.");
    } catch {
      $("shareLink").select();
      notice("Copy the selected text to share the link.");
    }
  });
  $("disableLink").addEventListener("click", event => perform(event.currentTarget, async () => {
    await api("/api/record-link", { method: "DELETE" });
    renderLink(null);
    notice("Sharing is off. The old link no longer opens this book.");
  }));
  $("importRecords").addEventListener("click", event => perform(event.currentTarget, async () => {
    const legacy = readLegacyEntries();
    if (!legacy) return renderImport();
    for (let offset = 0; offset < legacy.records.length; offset += 200) {
      await api("/api/records/import", { method: "POST", body: legacy.records.slice(offset, offset + 200) });
    }
    await loadRecords();
    if (localStorage.getItem(legacyKey) === legacy.raw) localStorage.removeItem(legacyKey);
    renderImport();
    showPage("history");
    notice("Browser records are now saved online.");
  }));
}

start();
