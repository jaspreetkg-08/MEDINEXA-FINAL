"""Simple Flask backend for the MediNexa college project."""

import sqlite3
import os
import json
from pathlib import Path
from datetime import datetime

from flask import Flask, g, jsonify, request, session, send_from_directory
from werkzeug.security import generate_password_hash, check_password_hash
from dotenv import load_dotenv
from groq import Groq

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

print("ENV FILE EXISTS:", (BASE_DIR / ".env").exists())
print("GROQ KEY LOADED:", bool(os.environ.get("GROQ_API_KEY")))
print("GROQ MODEL:", os.environ.get("GROQ_MODEL", "openai/gpt-oss-20b"))

app = Flask(__name__)
# Change this to a private random value before using the app beyond local study.
app.secret_key = os.environ.get("MEDINEXA_SECRET_KEY", "medinexa-local-dev-key-change-before-deployment")
DATABASE = str(BASE_DIR / "medinexa.db")


# ---------- Database helpers ----------

def get_db():
    """Open one database connection for this request."""
    if "db" not in g:
        g.db = sqlite3.connect(DATABASE)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


@app.teardown_appcontext
def close_db(error=None):
    """Close the connection after Flask finishes the request."""
    database = g.pop("db", None)
    if database is not None:
        database.close()


def create_tables():
    """Create all tables if this is the first time the app is run."""
    database = sqlite3.connect(DATABASE)
    database.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS inventory (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            code TEXT NOT NULL,
            category TEXT NOT NULL,
            quantity INTEGER NOT NULL,
            unit TEXT NOT NULL,
            minimum INTEGER NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS suppliers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            email TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            item_id INTEGER NOT NULL,
            quantity INTEGER NOT NULL,
            status TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id),
            FOREIGN KEY (item_id) REFERENCES inventory(id)
        );
        CREATE TABLE IF NOT EXISTS activities (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            detail TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        );
    """)
    database.commit()
    database.close()


def add_activity(title, detail):
    """Save a dashboard activity for the signed-in user."""
    get_db().execute(
        "INSERT INTO activities (user_id, title, detail, created_at) VALUES (?, ?, ?, ?)",
        (session["user_id"], title, detail, datetime.now().strftime("%Y-%m-%d %H:%M"))
    )


def login_required():
    """Return an error if no user is signed in."""
    if "user_id" not in session:
        return jsonify(message="Please log in to continue."), 401
    return None


def add_sample_data(user_id):
    """Give each new account a small set of example records."""
    database = get_db()
    exists = database.execute(
        "SELECT id FROM inventory WHERE user_id = ?", (user_id,)
    ).fetchone()
    if exists:
        return

    samples = [
        ("Surgical gloves", "MED-001", "Protection", 240, "boxes", 50),
        ("Syringes (5 ml)", "MED-014", "Injection", 32, "packs", 40),
        ("Face masks", "MED-006", "Protection", 185, "boxes", 50),
        ("IV infusion sets", "MED-022", "IV supplies", 18, "packs", 25),
    ]
    for item in samples:
        database.execute(
            """INSERT INTO inventory
            (user_id, name, code, category, quantity, unit, minimum)
            VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (user_id, *item)
        )

    suppliers = [
        ("City Medical Supplies", "citymed@example.com"),
        ("NorthCare Distributors", "orders@northcare.example"),
        ("Prime Health Products", "sales@primehealth.example"),
    ]
    for name, email in suppliers:
        database.execute(
            "INSERT INTO suppliers (user_id, name, email) VALUES (?, ?, ?)",
            (user_id, name, email)
        )

    item = database.execute(
        "SELECT id FROM inventory WHERE user_id = ? AND code = 'MED-014'", (user_id,)
    ).fetchone()
    database.execute(
        "INSERT INTO orders (user_id, item_id, quantity, status) VALUES (?, ?, ?, ?)",
        (user_id, item["id"], 50, "Pending")
    )
    database.commit()


# ---------- Website pages ----------

@app.route("/")
def home():
    return send_from_directory(BASE_DIR, "index.html")


@app.route("/<path:filename>")
def frontend_file(filename):
    # Allow Flask to serve the frontend CSS and JavaScript files.
    if filename.startswith("css/") or filename.startswith("js/"):
        return send_from_directory(BASE_DIR, filename)
    return jsonify(message="Page not found."), 404


# ---------- Account routes ----------

@app.route("/api/auth/register", methods=["POST"])
def register():
    data = request.get_json() or {}
    name = data.get("name", "").strip()
    email = data.get("email", "").strip().lower()
    password = data.get("password", "")

    if len(name) < 2 or "@" not in email or len(password) < 8:
        return jsonify(message="Enter a name, valid email, and password of at least 8 characters."), 400

    try:
        database = get_db()
        result = database.execute(
            "INSERT INTO users (name, email, password) VALUES (?, ?, ?)",
            (name, email, generate_password_hash(password))
        )
        database.commit()
    except sqlite3.IntegrityError:
        return jsonify(message="An account with that email already exists."), 409

    session["user_id"] = result.lastrowid
    add_sample_data(result.lastrowid)
    return jsonify(authenticated=True, user={"name": name, "email": email,
                                             "role": "Inventory manager"}), 201


@app.route("/api/auth/login", methods=["POST"])
def login():
    data = request.get_json() or {}
    email = data.get("email", "").strip().lower()
    password = data.get("password", "")
    user = get_db().execute(
        "SELECT * FROM users WHERE email = ?", (email,)
    ).fetchone()

    if user is None or not check_password_hash(user["password"], password):
        return jsonify(message="Email or password is incorrect."), 401

    session["user_id"] = user["id"]
    add_sample_data(user["id"])
    return jsonify(authenticated=True, user={"name": user["name"],
                                             "email": user["email"],
                                             "role": "Inventory manager"})


@app.route("/api/auth/me")
def who_am_i():
    if "user_id" not in session:
        return jsonify(authenticated=False, user=None)
    user = get_db().execute(
        "SELECT name, email FROM users WHERE id = ?", (session["user_id"],)
    ).fetchone()
    if user is None:
        session.clear()
        return jsonify(authenticated=False, user=None)
    return jsonify(authenticated=True, user={"name": user["name"],
                                             "email": user["email"],
                                             "role": "Inventory manager"})


@app.route("/api/auth/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify(message="Logged out.")


# ---------- Dashboard data ----------

@app.route("/api/dashboard")
def dashboard():
    error = login_required()
    if error:
        return error
    user_id = session["user_id"]
    database = get_db()

    inventory = database.execute(
        "SELECT * FROM inventory WHERE user_id = ? ORDER BY id", (user_id,)
    ).fetchall()
    orders = database.execute("""
        SELECT orders.id, orders.item_id AS itemId, orders.quantity,
               orders.status, inventory.name AS item_name
        FROM orders JOIN inventory ON orders.item_id = inventory.id
        WHERE orders.user_id = ? ORDER BY orders.id DESC
    """, (user_id,)).fetchall()
    suppliers = database.execute(
        "SELECT * FROM suppliers WHERE user_id = ? ORDER BY id DESC", (user_id,)
    ).fetchall()
    activities = database.execute("""
        SELECT title, detail, created_at FROM activities
        WHERE user_id = ? ORDER BY id DESC LIMIT 10
    """, (user_id,)).fetchall()

    activity_list = []
    for activity in activities:
        activity_list.append({"title": activity["title"],
                              "detail": activity["detail"],
                              "time": activity["created_at"]})

    return jsonify(inventory=[dict(row) for row in inventory],
                   orders=[dict(row) for row in orders],
                   suppliers=[dict(row) for row in suppliers],
                   activities=activity_list)


@app.route("/api/inventory", methods=["POST"])
def add_inventory_item():
    """Add any user-defined hospital supply to the signed-in user's inventory."""
    error = login_required()
    if error:
        return error
    data = request.get_json() or {}
    name = str(data.get("name", "")).strip()
    category = str(data.get("category", "")).strip()
    code = str(data.get("code", "")).strip().upper()
    unit = str(data.get("unit", "")).strip()
    try:
        quantity = int(data.get("quantity"))
        minimum = int(data.get("minimum"))
    except (TypeError, ValueError):
        return jsonify(message="Quantity and minimum stock must be whole numbers."), 400

    if not name or not category or not unit or len(name) > 100 or len(category) > 60 or len(unit) > 24:
        return jsonify(message="Enter a valid supply name, category and unit."), 400
    if quantity < 0 or minimum < 0:
        return jsonify(message="Quantity and minimum stock cannot be negative."), 400

    database = get_db()
    user_id = session["user_id"]
    if not code:
        next_number = database.execute(
            "SELECT COUNT(*) + 1 AS next_number FROM inventory WHERE user_id = ?", (user_id,)
        ).fetchone()["next_number"]
        code = f"MNX-{int(next_number):04d}"
        while database.execute(
            "SELECT 1 FROM inventory WHERE user_id = ? AND code = ?", (user_id, code)
        ).fetchone():
            next_number += 1
            code = f"MNX-{int(next_number):04d}"
    elif len(code) > 30:
        return jsonify(message="Item code must be 30 characters or fewer."), 400

    duplicate = database.execute(
        "SELECT 1 FROM inventory WHERE user_id = ? AND code = ?", (user_id, code)
    ).fetchone()
    if duplicate:
        return jsonify(message="That item code already exists. Use a different code."), 409

    database.execute(
        """INSERT INTO inventory (user_id, name, code, category, quantity, unit, minimum)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (user_id, name, code, category, quantity, unit, minimum)
    )
    add_activity("Supply added", f"{name} · {quantity} {unit} added to inventory")
    database.commit()
    return jsonify(message=f"{name} added to inventory.", code=code), 201


@app.route("/api/usage", methods=["POST"])
def record_usage():
    error = login_required()
    if error:
        return error
    data = request.get_json() or {}
    try:
        item_id = int(data.get("item_id"))
        quantity = int(data.get("quantity"))
    except (TypeError, ValueError):
        return jsonify(message="Enter an item and a whole number quantity."), 400

    department = data.get("department", "").strip()
    database = get_db()
    item = database.execute(
        "SELECT * FROM inventory WHERE id = ? AND user_id = ?",
        (item_id, session["user_id"])
    ).fetchone()
    if item is None or quantity < 1 or not department:
        return jsonify(message="Enter valid usage details."), 400
    if quantity > item["quantity"]:
        return jsonify(message="There isn't enough stock for that usage amount."), 400

    database.execute("UPDATE inventory SET quantity = quantity - ? WHERE id = ?",
                     (quantity, item_id))
    add_activity("Usage recorded", f"{item['name']} · {quantity} {item['unit']} used by {department}")
    database.commit()
    return jsonify(message="Usage recorded successfully.")


@app.route("/api/orders", methods=["POST"])
def create_order():
    error = login_required()
    if error:
        return error
    data = request.get_json() or {}
    try:
        item_id = int(data.get("item_id"))
        quantity = int(data.get("quantity"))
    except (TypeError, ValueError):
        return jsonify(message="Enter an item and a whole number quantity."), 400

    database = get_db()
    item = database.execute(
        "SELECT * FROM inventory WHERE id = ? AND user_id = ?",
        (item_id, session["user_id"])
    ).fetchone()
    if item is None or quantity < 1:
        return jsonify(message="Choose a valid item and quantity."), 400

    database.execute(
        "INSERT INTO orders (user_id, item_id, quantity, status) VALUES (?, ?, ?, ?)",
        (session["user_id"], item_id, quantity, "Pending")
    )
    add_activity("Purchase order created", f"{quantity} {item['unit']} of {item['name']} requested")
    database.commit()
    return jsonify(message="Purchase order created."), 201


@app.route("/api/orders/<int:order_id>/receive", methods=["POST"])
def receive_order(order_id):
    error = login_required()
    if error:
        return error
    database = get_db()
    order = database.execute("""
        SELECT orders.*, inventory.name, inventory.unit FROM orders
        JOIN inventory ON orders.item_id = inventory.id
        WHERE orders.id = ? AND orders.user_id = ?
    """, (order_id, session["user_id"])).fetchone()
    if order is None:
        return jsonify(message="Order not found."), 404
    if order["status"] != "Pending":
        return jsonify(message="This order was already received."), 409

    database.execute("UPDATE inventory SET quantity = quantity + ? WHERE id = ?",
                     (order["quantity"], order["item_id"]))
    database.execute("UPDATE orders SET status = 'Received' WHERE id = ?", (order_id,))
    add_activity("Order received", f"{order['quantity']} {order['unit']} of {order['name']} added to stock")
    database.commit()
    return jsonify(message="Order marked received.")


@app.route("/api/suppliers", methods=["POST"])
def add_supplier():
    error = login_required()
    if error:
        return error
    data = request.get_json() or {}
    name = data.get("name", "").strip()
    email = data.get("email", "").strip().lower()
    if len(name) < 2 or "@" not in email:
        return jsonify(message="Enter a supplier name and valid email."), 400

    database = get_db()
    database.execute("INSERT INTO suppliers (user_id, name, email) VALUES (?, ?, ?)",
                     (session["user_id"], name, email))
    add_activity("Supplier added", name)
    database.commit()
    return jsonify(message="Supplier added."), 201




# ---------- MediNexa AI assistant ----------

@app.route("/api/ai/chat", methods=["POST"])
def ai_chat():
    error = login_required()
    if error:
        return error

    api_key = os.environ.get("GROQ_API_KEY", "").strip()
    if not api_key:
        return jsonify(message="AI is not configured yet. Add your Groq API key to the .env file and restart MediNexa."), 503

    data = request.get_json(silent=True) or {}
    incoming = data.get("messages", [])
    if not isinstance(incoming, list) or not incoming:
        return jsonify(message="Send a message to start chatting."), 400

    # Accept only a small, clean conversation history from this signed-in session.
    safe_messages = []
    for message in incoming[-10:]:
        if not isinstance(message, dict):
            continue
        role = message.get("role")
        content = message.get("content")
        if role not in ("user", "assistant") or not isinstance(content, str):
            continue
        content = content.strip()[:1500]
        if content:
            safe_messages.append({"role": role, "content": content})

    if not safe_messages or safe_messages[-1]["role"] != "user":
        return jsonify(message="Please enter a valid message."), 400

    database = get_db()
    user_id = session["user_id"]
    inventory_rows = database.execute(
        "SELECT name, code, category, quantity, unit, minimum FROM inventory WHERE user_id = ? ORDER BY name",
        (user_id,)
    ).fetchall()
    order_rows = database.execute("""
        SELECT inventory.name AS item_name, orders.quantity, orders.status
        FROM orders JOIN inventory ON orders.item_id = inventory.id
        WHERE orders.user_id = ? ORDER BY orders.id DESC LIMIT 20
    """, (user_id,)).fetchall()
    supplier_count = database.execute(
        "SELECT COUNT(*) AS count FROM suppliers WHERE user_id = ?", (user_id,)
    ).fetchone()["count"]

    inventory_context = [dict(row) for row in inventory_rows]
    low_stock = [
        item for item in inventory_context
        if int(item["quantity"]) <= int(item["minimum"])
    ]
    system_prompt = (
        "You are MediNexa AI, a helpful assistant inside a student-built hospital supplies inventory "
        "management prototype. Be friendly, concise, practical, and explain things in beginner-friendly "
        "language. You may analyze the live inventory, purchase orders, and supplier count provided below. "
        "Use only this supplied data for claims about this account. If information is missing, say so. "
        "Never claim you changed stock, created orders, contacted suppliers, or performed an action. "
        "You are an informational assistant, not a medical professional: do not give patient-specific "
        "medical advice or treatment recommendations. For restocking, explain your reasoning and let the "
        "human user create the order in the Purchase Orders section. Use clear bullets when useful.\\n\\n"
        f"LIVE INVENTORY: {json.dumps(inventory_context, ensure_ascii=False)}\\n"
        f"LOW-STOCK ITEMS (quantity <= minimum): {json.dumps(low_stock, ensure_ascii=False)}\\n"
        f"RECENT PURCHASE ORDERS: {json.dumps([dict(row) for row in order_rows], ensure_ascii=False)}\\n"
        f"SUPPLIER COUNT: {supplier_count}"
    )

   
    try:
        client = Groq(api_key=api_key)

        model_name = os.environ.get(
            "GROQ_MODEL", "openai/gpt-oss-20b"
        ).strip()

        completion = client.chat.completions.create(
            model=model_name,
            messages=[{"role": "system", "content": system_prompt}] + safe_messages,
            max_completion_tokens=700,
            temperature=0.4,
            timeout=30.0
        )

        reply = (
            completion.choices[0].message.content
            or "I couldn't generate a response. Please try again."
        )

        return jsonify(reply=reply)

    except Exception as exc:
        app.logger.exception("MediNexa AI request failed")

        # Give a useful error without exposing the API key.
        error_type = type(exc).__name__

        if error_type == "AuthenticationError":
            message = "Groq rejected the API key. Check your GROQ_API_KEY in .env."
        elif error_type == "RateLimitError":
            message = "Groq API rate limit reached. Please try again later."
        elif error_type == "NotFoundError":
            message = "The selected Groq model was not found. Check GROQ_MODEL."
        elif error_type == "APIConnectionError":
            message = "Could not connect to Groq. Check your internet connection."
        else:
            message = f"AI request failed ({error_type}). Check the VS Code terminal for details."

        return jsonify(message=message), 502



# Make the database ready when the app starts.
create_tables()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)

