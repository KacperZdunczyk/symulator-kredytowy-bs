"""Single-process web entry point for Render."""
import os
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from time import monotonic

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session

from app.auth import account, token_hash
from app.db import Administrator, Base, engine
from app.main import app as api

ROOT = Path(__file__).parent
password = os.environ["SITE_PASSWORD"]
admin = os.environ["ADMIN_PASSWORD"]
if password == admin or not all(16 <= len(x) <= 128 and x.strip() == x for x in (password, admin)):
    raise RuntimeError("Ustaw dwa różne hasła o długości 16–128 znaków, bez spacji na końcach.")

sessions = {}
failures = []
ttl = 3600
cookie = "__Host-simulator"
login_page = (ROOT / "login.html").read_text(encoding="utf-8")


@asynccontextmanager
async def startup(app):
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.merge(Administrator(id=1, data=account(admin)))
        db.commit()
    yield
    sessions.clear()
    engine.dispose()


app = FastAPI(lifespan=startup, openapi_url=None, docs_url=None, redoc_url=None)


@app.middleware("http")
async def gate(req: Request, call_next):
    path = req.url.path
    key = token_hash(req.cookies.get(cookie, ""))
    if path not in {"/healthz", "/login"} and sessions.get(key, 0) <= monotonic():
        if path.startswith("/api"):
            response = JSONResponse({"detail":"Zaloguj się do aplikacji."}, status_code=401,
                                    headers={"X-Access-Expired":"1"})
        else:
            response = RedirectResponse("/login", status_code=303)
    else:
        response = await call_next(req)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"
    return response


@app.get("/healthz")
def health():
    return {"ok": True}


@app.get("/login")
def show_login():
    return HTMLResponse(login_page.replace("{{warning}}", ""))


@app.post("/login")
async def login(req: Request):
    form = await req.form()
    supplied = str(form.get("password", ""))
    now = monotonic()
    failures[:] = [t for t in failures if now - t < 60]
    if len(failures) >= 15:
        return HTMLResponse(login_page.replace("{{warning}}", "Zbyt wiele prób. Odczekaj minutę."), 429)
    if not secrets.compare_digest(supplied.encode(), password.encode()):
        failures.append(now)
        return HTMLResponse(login_page.replace("{{warning}}", "Nieprawidłowe hasło dostępu."), 401)
    for k in list(sessions):
        if sessions[k] <= now:
            del sessions[k]
    sessions.pop(token_hash(req.cookies.get(cookie, "")), None)
    value = secrets.token_urlsafe(32)
    sessions[token_hash(value)] = now + ttl
    response = RedirectResponse("/", status_code=303)
    response.delete_cookie("admin_session", secure=True)
    response.set_cookie(cookie, value, max_age=ttl, httponly=True, secure=True, samesite="strict")
    return response


@app.post("/logout")
async def logout(req: Request):
    sessions.pop(token_hash(req.cookies.get(cookie, "")), None)
    response = RedirectResponse("/login", status_code=303)
    response.delete_cookie(cookie, secure=True)
    response.delete_cookie("admin_session", secure=True)
    return response


app.mount("/api", api)
app.mount("/", StaticFiles(directory=ROOT / "dist", html=True))
