// MediNexa frontend — connected to the Flask API.
// All real inventory, orders, suppliers and activities are loaded from SQLite.

let inventory = [];
let orders = [];
let suppliers = [];
let activities = [];
let demoMode = false;
let currentUser = null;

const API_BASE = "";
async function apiRequest(endpoint, options = {}) {
    const response = await fetch(`${API_BASE}${endpoint}`, {
        method: options.method || "GET",
        headers: options.body ? { "Content-Type": "application/json" } : {},
        credentials: "same-origin",
        body: options.body ? JSON.stringify(options.body) : undefined
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.message || `Request failed (${response.status}).`);
        error.status = response.status;
        throw error;
    }
    return data;
}

function showMessage(selector, message, type = "") {
    const element = document.querySelector(selector);
    if (!element) return;
    element.textContent = message;
    element.className = `${element.classList.contains("auth-message") ? "auth-message" : "form-message"} ${type}`.trim();
}

function setButtonLoading(button, loading, label) {
    button.disabled = loading;
    button.textContent = loading ? "Please wait…" : label;
}

function normalizeDashboard(data) {
    inventory = (data.inventory || []).map(item => ({
        id: Number(item.id), name: item.name, code: item.code,
        category: item.category, quantity: Number(item.quantity),
        unit: item.unit, minimum: Number(item.minimum)
    }));
    orders = (data.orders || []).map(order => ({
        id: Number(order.id),
        itemId: Number(order.itemId ?? order.item_id),
        quantity: Number(order.quantity),
        status: order.status,
        item_name: order.item_name
    }));
    suppliers = data.suppliers || [];
    activities = (data.activities || []).map(activity => ({
        title: activity.title, detail: activity.detail,
        time: activity.time || activity.created_at || ""
    }));
}

async function loadDashboard() {
    const data = await apiRequest("/api/dashboard");
    normalizeDashboard(data);
    refreshDashboard();
}

// 1. Find elements in the HTML so JavaScript can update them.
// 2. Find elements in the HTML so JavaScript can update them.
const inventoryTable = document.querySelector("#inventory-table-body");
const inventorySearch = document.querySelector("#inventory-search");
const inventoryEmpty = document.querySelector("#inventory-empty");
const alertsList = document.querySelector("#alerts-list");
const activityList = document.querySelector("#activity-list");
const usageItem = document.querySelector("#usage-item");
const orderItem = document.querySelector("#order-item");

// 3. Decide the stock label based on the item's quantity.
function getStockStatus(item) {
    if (item.quantity === 0) {
        return { text: "Out of stock", className: "critical" };
    }

    if (item.quantity <= item.minimum) {
        return { text: "Low stock", className: "low" };
    }

    return { text: "In stock", className: "good" };
}

// 4. Draw the inventory table using the current inventory array.
function renderInventory(searchText = "") {
    const search = searchText.toLowerCase();

    const matchingItems = inventory.filter(function (item) {
        return item.name.toLowerCase().includes(search) ||
               item.category.toLowerCase().includes(search);
    });

    inventoryTable.innerHTML = "";

    matchingItems.forEach(function (item) {
        const status = getStockStatus(item);
        const row = document.createElement("tr");

        row.innerHTML = `
            <td>
                <span class="item-name">${item.name}</span>
                <small class="item-code">${item.code}</small>
            </td>
            <td>${item.category}</td>
            <td><strong>${item.quantity}</strong> ${item.unit}</td>
            <td><span class="badge ${status.className}">${status.text}</span></td>
        `;

        inventoryTable.appendChild(row);
    });

    inventoryEmpty.hidden = matchingItems.length !== 0;
}

// 5. Update the low-stock panel.
function renderAlerts() {
    const lowStockItems = inventory.filter(function (item) {
        return item.quantity <= item.minimum;
    });

    document.querySelector("#alert-count").textContent = lowStockItems.length;
    alertsList.innerHTML = "";

    if (lowStockItems.length === 0) {
        alertsList.innerHTML = '<p class="empty-message">All items are above their minimum stock level.</p>';
        return;
    }

    lowStockItems.forEach(function (item) {
        const status = getStockStatus(item);
        const alert = document.createElement("div");
        alert.className = "alert-item";

        alert.innerHTML = `
            <span class="alert-mark ${item.quantity === 0 ? "critical-mark" : "warning-mark"}">!</span>
            <div class="alert-copy">
                <strong>${item.name}</strong>
                <small>${item.quantity} ${item.unit} remaining</small>
            </div>
            <span class="alert-level">${item.quantity === 0 ? "Critical" : "Low"}</span>
        `;

        alertsList.appendChild(alert);
    });
}

// 6. Update the numbers at the top of the dashboard.
function renderSummary() {
    document.querySelector("#total-items").textContent = inventory.length;

    const lowStockCount = inventory.filter(function (item) {
        return item.quantity <= item.minimum;
    }).length;

    const pendingCount = orders.filter(function (order) {
        return order.status === "Pending";
    }).length;

    document.querySelector("#low-stock-count").textContent = lowStockCount;
    document.querySelector("#pending-orders-count").textContent = pendingCount;
    document.querySelector("#supplier-count").textContent = suppliers.length;
}

// 7. Fill the item dropdowns in the forms.
function renderItemOptions() {
    const options = inventory.map(function (item) {
        return `<option value="${item.id}">${item.name} (${item.quantity} ${item.unit})</option>`;
    }).join("");

    usageItem.innerHTML = options;
    orderItem.innerHTML = options;
}

// 8. Show recent actions on the dashboard.
function renderActivities() {
    activityList.innerHTML = "";

    activities.slice(0, 5).forEach(function (activity) {
        const row = document.createElement("div");
        row.className = "activity-row";
        row.innerHTML = `
            <span class="activity-icon teal">✓</span>
            <div><strong>${activity.title}</strong><small>${activity.detail}</small></div>
            <time>${activity.time}</time>
        `;
        activityList.appendChild(row);
    });
}

// 9. Show purchase orders in a table.
function renderOrders() {
    const tableBody = document.querySelector("#orders-table-body");
    tableBody.innerHTML = "";

    if (orders.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="5">No purchase orders yet.</td></tr>';
        return;
    }

    orders.forEach(function (order) {
        const item = inventory.find(function (entry) {
            return entry.id === order.itemId;
        });

        const row = document.createElement("tr");
        row.innerHTML = `
            <td><strong>PO-2026-${String(order.id).padStart(3, "0")}</strong></td>
            <td>${item ? item.name : "Unknown item"}</td>
            <td>${order.quantity}</td>
            <td><span class="badge ${order.status === "Pending" ? "low" : "good"}">${order.status}</span></td>
            <td>${order.status === "Pending" ? `<button class="small-button" data-order-id="${order.id}">Mark received</button>` : "Complete"}</td>
        `;
        tableBody.appendChild(row);
    });
}

// 10. Show supplier cards.
function renderSuppliers() {
    const list = document.querySelector("#suppliers-list");
    list.innerHTML = "";

    suppliers.forEach(function (supplier) {
        const card = document.createElement("article");
        card.className = "supplier-card";
        card.innerHTML = `
            <div class="supplier-avatar">${supplier.name.charAt(0).toUpperCase()}</div>
            <div><strong>${supplier.name}</strong><p>${supplier.email}</p></div>
        `;
        list.appendChild(card);
    });
}

// 11. Add an activity message at the top of the recent activity list.
function addActivity(title, detail) {
    activities.unshift({ title: title, detail: detail, time: "Just now" });
}

// 12. Re-render the parts of the page that depend on our data.
function refreshDashboard() {
    renderInventory(inventorySearch.value);
    renderAlerts();
    renderSummary();
    renderItemOptions();
    renderActivities();
    renderOrders();
    renderSuppliers();
}

// Search inventory as the user types.
inventorySearch.addEventListener("input", function () {
    renderInventory(inventorySearch.value);
});

// Record supply usage and reduce the stock quantity.
document.querySelector("#usage-form").addEventListener("submit", function (event) {
    event.preventDefault();

    const itemId = Number(usageItem.value);
    const quantityUsed = Number(document.querySelector("#usage-quantity").value);
    const department = document.querySelector("#usage-department").value;
    const item = inventory.find(function (entry) {
        return entry.id === itemId;
    });
    const message = document.querySelector("#usage-message");

    if (!item || quantityUsed <= 0) {
        message.textContent = "Please select an item and enter a valid quantity.";
        message.className = "form-message error";
        return;
    }

    if (quantityUsed > item.quantity) {
        message.textContent = "There isn't enough stock for that usage amount.";
        message.className = "form-message error";
        return;
    }

    item.quantity -= quantityUsed;
    addActivity("Usage recorded", `${item.name} · ${quantityUsed} ${item.unit} used by ${department}`);
    message.textContent = `Recorded successfully. ${item.name} now has ${item.quantity} ${item.unit} left.`;
    message.className = "form-message success";
    this.reset();
    refreshDashboard();
});

// Create a new purchase order.
document.querySelector("#order-form").addEventListener("submit", function (event) {
    event.preventDefault();

    const itemId = Number(orderItem.value);
    const quantity = Number(document.querySelector("#order-quantity").value);
    const item = inventory.find(function (entry) {
        return entry.id === itemId;
    });
    const message = document.querySelector("#order-message");

    if (!item || quantity <= 0) {
        message.textContent = "Please select an item and enter a valid quantity.";
        message.className = "form-message error";
        return;
    }

    orders.unshift({ id: nextOrderId, itemId: itemId, quantity: quantity, status: "Pending" });
    addActivity("Purchase order created", `${quantity} ${item.unit} of ${item.name} requested`);
    nextOrderId++;

    message.textContent = "Purchase order created.";
    message.className = "form-message success";
    this.reset();
    refreshDashboard();
});

// Mark an order as received. This also adds its quantity to inventory.
document.querySelector("#orders-table-body").addEventListener("click", function (event) {
    if (!event.target.matches("[data-order-id]")) return;

    const orderId = Number(event.target.dataset.orderId);
    const order = orders.find(function (entry) {
        return entry.id === orderId;
    });

    if (!order || order.status !== "Pending") return;

    const item = inventory.find(function (entry) {
        return entry.id === order.itemId;
    });

    if (item) {
        item.quantity += order.quantity;
        order.status = "Received";
        addActivity("Order received", `${order.quantity} ${item.unit} of ${item.name} added to stock`);
        refreshDashboard();
    }
});

// Add a supplier to the directory.
document.querySelector("#supplier-form").addEventListener("submit", function (event) {
    event.preventDefault();

    const nameInput = document.querySelector("#supplier-name");
    const emailInput = document.querySelector("#supplier-email");
    const message = document.querySelector("#supplier-message");

    suppliers.push({
        id: nextSupplierId,
        name: nameInput.value.trim(),
        email: emailInput.value.trim()
    });
    nextSupplierId++;

    addActivity("Supplier added", nameInput.value.trim());
    message.textContent = "Supplier added to the directory.";
    message.className = "form-message success";
    this.reset();
    refreshDashboard();
});

// Highlight the sidebar link for the section being viewed.
document.querySelectorAll(".nav-link").forEach(function (link) {
    link.addEventListener("click", function () {
        document.querySelectorAll(".nav-link").forEach(function (navLink) {
            navLink.classList.remove("active");
        });
        this.classList.add("active");
    });
});


// ---------- Backend-connected dashboard actions ----------

inventorySearch.addEventListener("input", () => renderInventory(inventorySearch.value));

document.querySelector("#usage-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    const itemId = Number(usageItem.value);
    const quantity = Number(document.querySelector("#usage-quantity").value);
    const department = document.querySelector("#usage-department").value;
    const button = this.querySelector('button[type="submit"]');
    const item = inventory.find(entry => entry.id === itemId);
    if (!item || !Number.isInteger(quantity) || quantity < 1 || !department) {
        showMessage("#usage-message", "Please enter valid usage details.", "error");
        return;
    }
    setButtonLoading(button, true, "Record usage");
    try {
        const result = await apiRequest("/api/usage", {
            method: "POST", body: { item_id: itemId, quantity, department }
        });
        this.reset();
        await loadDashboard();
        showMessage("#usage-message", result.message || "Usage recorded successfully.", "success");
    } catch (error) {
        showMessage("#usage-message", error.message, "error");
    } finally {
        setButtonLoading(button, false, "Record usage");
    }
});

document.querySelector("#order-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    const itemId = Number(orderItem.value);
    const quantity = Number(document.querySelector("#order-quantity").value);
    const button = this.querySelector('button[type="submit"]');
    if (!inventory.some(item => item.id === itemId) || !Number.isInteger(quantity) || quantity < 1) {
        showMessage("#order-message", "Please choose an item and enter a valid whole-number quantity.", "error");
        return;
    }
    setButtonLoading(button, true, "Create order");
    try {
        const result = await apiRequest("/api/orders", {
            method: "POST", body: { item_id: itemId, quantity }
        });
        this.reset();
        await loadDashboard();
        showMessage("#order-message", result.message || "Purchase order created.", "success");
    } catch (error) {
        showMessage("#order-message", error.message, "error");
    } finally {
        setButtonLoading(button, false, "Create order");
    }
});

document.querySelector("#orders-table-body").addEventListener("click", async event => {
    const button = event.target.closest("[data-order-id]");
    if (!button) return;
    const orderId = Number(button.dataset.orderId);
    button.disabled = true;
    try {
        const result = await apiRequest(`/api/orders/${orderId}/receive`, { method: "POST", body: {} });
        await loadDashboard();
        showMessage("#order-message", result.message || "Order marked received.", "success");
    } catch (error) {
        showMessage("#order-message", error.message, "error");
        button.disabled = false;
    }
});

document.querySelector("#supplier-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    const nameInput = document.querySelector("#supplier-name");
    const emailInput = document.querySelector("#supplier-email");
    const button = this.querySelector('button[type="submit"]');
    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    if (name.length < 2 || !emailInput.checkValidity()) {
        showMessage("#supplier-message", "Enter a supplier name and valid email.", "error");
        return;
    }
    setButtonLoading(button, true, "Add supplier");
    try {
        const result = await apiRequest("/api/suppliers", {
            method: "POST", body: { name, email }
        });
        this.reset();
        await loadDashboard();
        showMessage("#supplier-message", result.message || "Supplier added.", "success");
    } catch (error) {
        showMessage("#supplier-message", error.message, "error");
    } finally {
        setButtonLoading(button, false, "Add supplier");
    }
});

// Highlight the sidebar link for the section being viewed.
document.querySelectorAll(".nav-link").forEach(link => {
    link.addEventListener("click", function () {
        document.querySelectorAll(".nav-link").forEach(navLink => navLink.classList.remove("active"));
        this.classList.add("active");
    });
});

// ---------- Authentication ----------

const authScreen = document.querySelector("#auth-screen");
const appShell = document.querySelector("#app-shell");
const loginForm = document.querySelector("#login-form");
const signupForm = document.querySelector("#signup-form");

function setAuthMode(mode) {
    const isLogin = mode === "login";
    loginForm.hidden = !isLogin;
    signupForm.hidden = isLogin;
    document.querySelector("#login-tab").classList.toggle("active", isLogin);
    document.querySelector("#signup-tab").classList.toggle("active", !isLogin);
    document.querySelector("#login-tab").setAttribute("aria-selected", String(isLogin));
    document.querySelector("#signup-tab").setAttribute("aria-selected", String(!isLogin));
    document.querySelector("#auth-title").textContent = isLogin ? "Welcome back" : "Create your account";
    document.querySelector("#auth-subtitle").textContent = isLogin
        ? "Sign in to continue to your inventory dashboard."
        : "Set up your MediNexa workspace access.";
    showMessage("#login-message", "");
    showMessage("#signup-message", "");
}

function showDashboard(user, isDemo = false) {
    currentUser = user || { name: "MediNexa User", email: "" };
    demoMode = isDemo;
    authScreen.hidden = true;
    appShell.hidden = false;
    const name = currentUser.name || currentUser.full_name || currentUser.email || "MediNexa User";
    document.querySelector("#profile-name").textContent = name;
    document.querySelector("#profile-role").textContent = isDemo ? "Demo access" : (currentUser.role || "Inventory manager");
    document.querySelector("#profile-avatar").textContent = name.split(/\s+/).map(part => part[0]).join("").slice(0, 2).toUpperCase();
}

function showAuthentication() {
    appShell.hidden = true;
    authScreen.hidden = false;
    currentUser = null;
    demoMode = false;
    setAuthMode("login");
}

document.querySelector("#login-tab").addEventListener("click", () => setAuthMode("login"));
document.querySelector("#signup-tab").addEventListener("click", () => setAuthMode("signup"));
document.querySelectorAll("[data-auth-switch]").forEach(button => {
    button.addEventListener("click", () => setAuthMode(button.dataset.authSwitch));
});

document.querySelectorAll("[data-toggle-password]").forEach(button => {
    button.addEventListener("click", () => {
        const input = document.getElementById(button.dataset.togglePassword);
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        button.textContent = show ? "Hide" : "Show";
        button.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
});

document.querySelector("#signup-password").addEventListener("input", event => {
    const value = event.target.value;
    let score = 0;
    if (value.length >= 8) score++;
    if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score++;
    if (/\d/.test(value)) score++;
    if (/[^A-Za-z0-9]/.test(value)) score++;
    const bar = document.querySelector("#password-strength-bar");
    bar.style.width = `${score * 25}%`;
    bar.style.background = score <= 1 ? "#ff929b" : score <= 2 ? "#f2c46e" : "#35d6a1";
    document.querySelector("#password-hint").textContent = value.length === 0
        ? "Use at least 8 characters with a mix of letters and numbers."
        : ["Too short or weak", "Could be stronger", "Good password", "Strong password", "Very strong password"][score];
});

loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = loginForm.querySelector(".auth-submit");
    const email = document.querySelector("#login-email").value.trim();
    const password = document.querySelector("#login-password").value;
    showMessage("#login-message", "");
    if (!document.querySelector("#login-email").checkValidity() || password.length < 8) {
        showMessage("#login-message", "Enter a valid email and a password of at least 8 characters.", "error");
        return;
    }
    setButtonLoading(button, true, "Login to MediNexa →");
    try {
        const data = await apiRequest("/api/auth/login", { method: "POST", body: { email, password } });
        await loadDashboard();
        showDashboard(data.user, false);
    } catch (error) {
        showMessage("#login-message", error.message, "error");
    } finally {
        setButtonLoading(button, false, "Login to MediNexa →");
    }
});

signupForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = signupForm.querySelector(".auth-submit");
    const name = document.querySelector("#signup-name").value.trim();
    const email = document.querySelector("#signup-email").value.trim();
    const password = document.querySelector("#signup-password").value;
    const confirm = document.querySelector("#signup-confirm").value;
    showMessage("#signup-message", "");
    if (name.length < 2 || !document.querySelector("#signup-email").checkValidity()) {
        showMessage("#signup-message", "Enter your name and a valid email address.", "error");
        return;
    }
    if (password.length < 8) {
        showMessage("#signup-message", "Your password must contain at least 8 characters.", "error");
        return;
    }
    if (password !== confirm) {
        showMessage("#signup-message", "The passwords do not match.", "error");
        return;
    }
    setButtonLoading(button, true, "Create account →");
    try {
        const data = await apiRequest("/api/auth/register", {
            method: "POST", body: { name, email, password }
        });
        await loadDashboard();
        showDashboard(data.user, false);
    } catch (error) {
        showMessage("#signup-message", error.message, "error");
    } finally {
        setButtonLoading(button, false, "Create account →");
    }
});

document.querySelector("#forgot-password").addEventListener("click", () => {
    showMessage("#login-message", "Password reset is not configured in this academic prototype. Contact the administrator to reset an account.", "error");
});

// Demo mode is deliberately local-only and clearly separate from real accounts.
document.querySelector("#demo-access").addEventListener("click", () => {
    inventory = [
        { id: 1, name: "Surgical gloves", code: "MED-001", category: "Protection", quantity: 240, unit: "boxes", minimum: 50 },
        { id: 2, name: "Syringes (5 ml)", code: "MED-014", category: "Injection", quantity: 32, unit: "packs", minimum: 40 },
        { id: 3, name: "Face masks", code: "MED-006", category: "Protection", quantity: 185, unit: "boxes", minimum: 50 },
        { id: 4, name: "IV infusion sets", code: "MED-022", category: "IV supplies", quantity: 18, unit: "packs", minimum: 25 }
    ];
    orders = [{ id: 1, itemId: 2, quantity: 50, status: "Pending" }];
    suppliers = [
        { id: 1, name: "City Medical Supplies", email: "citymed@example.com" },
        { id: 2, name: "NorthCare Distributors", email: "orders@northcare.example" },
        { id: 3, name: "Prime Health Products", email: "sales@primehealth.example" }
    ];
    activities = [
        { title: "Stock received", detail: "Face masks · 50 boxes added", time: "Today" },
        { title: "Usage recorded", detail: "Surgical gloves · 12 boxes used", time: "Today" }
    ];
    refreshDashboard();
    showDashboard({ name: "Demo Admin", role: "Inventory manager" }, true);
});

document.querySelector("#logout-button").addEventListener("click", async () => {
    if (!demoMode) {
        try { await apiRequest("/api/auth/logout", { method: "POST", body: {} }); }
        catch (error) { console.warn("Logout failed:", error.message); }
    }
    showAuthentication();
});

(async function restoreAuthentication() {
    try {
        const data = await apiRequest("/api/auth/me");
        if (data.authenticated && data.user) {
            await loadDashboard();
            showDashboard(data.user, false);
        }
    } catch (error) {
        // Stay on the login screen when no active session/backend is available.
        console.info("No active MediNexa session:", error.message);
    }
})();


// ---------- MediNexa AI chat UI ----------
const aiPanel = document.querySelector("#ai-chat-panel");
const aiLauncher = document.querySelector("#ai-chat-launcher");
const aiClose = document.querySelector("#ai-chat-close");
const aiChatForm = document.querySelector("#ai-chat-form");
const aiChatInput = document.querySelector("#ai-chat-input");
const aiChatMessages = document.querySelector("#ai-chat-messages");
const aiChatSend = document.querySelector("#ai-chat-send");
const aiSuggestions = document.querySelector("#ai-suggestions");
let aiConversation = [];

function openAiChat() {
    aiPanel.hidden = false;
    aiLauncher.hidden = true;
    aiChatInput.focus();
}
function closeAiChat() {
    aiPanel.hidden = true;
    aiLauncher.hidden = false;
}
function appendAiMessage(role, content, extraClass = "") {
    const wrapper = document.createElement("div");
    wrapper.className = `ai-message ${role} ${extraClass}`.trim();
    const bubble = document.createElement("div");
    bubble.className = "ai-bubble";
    bubble.textContent = content;
    wrapper.appendChild(bubble);
    aiChatMessages.appendChild(wrapper);
    aiChatMessages.scrollTop = aiChatMessages.scrollHeight;
    return wrapper;
}
async function sendAiMessage(message) {
    const cleanMessage = message.trim();
    if (!cleanMessage || aiChatSend.disabled) return;
    aiSuggestions.hidden = true;
    appendAiMessage("user", cleanMessage);
    aiConversation.push({ role: "user", content: cleanMessage });
    aiChatInput.value = "";
    aiChatSend.disabled = true;
    const typing = appendAiMessage("assistant", "MediNexa AI is thinking…", "typing");
    try {
        const result = await apiRequest("/api/ai/chat", {
            method: "POST",
            body: { messages: aiConversation.slice(-10) }
        });
        typing.remove();
        const answer = result.reply || "I couldn't create a response. Please try again.";
        appendAiMessage("assistant", answer);
        aiConversation.push({ role: "assistant", content: answer });
        aiConversation = aiConversation.slice(-10);
    } catch (error) {
        typing.remove();
        appendAiMessage("assistant", error.message || "I couldn't connect to the AI service. Please try again.");
    } finally {
        aiChatSend.disabled = false;
        aiChatInput.focus();
    }
}
aiLauncher.addEventListener("click", openAiChat);
aiClose.addEventListener("click", closeAiChat);
aiChatForm.addEventListener("submit", event => {
    event.preventDefault();
    sendAiMessage(aiChatInput.value);
});
aiSuggestions.addEventListener("click", event => {
    const button = event.target.closest("[data-ai-prompt]");
    if (button) sendAiMessage(button.dataset.aiPrompt);
});
