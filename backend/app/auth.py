"""Single local administrator. Session tokens never enter application JSON."""

import hashlib
import hmac
import secrets
from getpass import getpass
from threading import Lock
from time import time

from fastapi import APIRouter, Cookie, Depends, Header, HTTPException, Response
from pydantic import BaseModel, SecretStr
from sqlalchemy.orm import Session

from .db import Administrator, Base, engine, session

TTL = 1800
login_lock = Lock()


class Credentials(BaseModel):
    username: str
    password: SecretStr


def derive(password, salt):
    return hashlib.scrypt(
        password.encode(),
        salt=bytes.fromhex(salt),
        n=2**15,
        r=8,
        p=3,
        maxmem=128 * 1024 * 1024,
    ).hex()


def account(password):
    if not 12 <= len(password) <= 256 or not password.strip():
        raise ValueError("Hasło musi mieć od 12 do 256 znaków.")
    salt = secrets.token_hex(16)
    return dict(salt=salt, digest=derive(password, salt))


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def active(row, token):
    return bool(
        row
        and token
        and row.data.get("expires", 0) > time()
        and hmac.compare_digest(token_hash(token), row.data.get("session", ""))
    )


def require_admin(db=Depends(session), admin_session: str | None = Cookie(None)):
    if not active(db.get(Administrator, 1), admin_session):
        raise HTTPException(401, "Zaloguj się do panelu administratora.")


def origin_guard(x_simulator: str = Header("")):
    if x_simulator != "local":
        raise HTTPException(403, "Otwórz panel w aplikacji.")


protected = [Depends(require_admin), Depends(origin_guard)]
router = APIRouter(prefix="/admin")


@router.get("/session")
def status(
    response: Response, db=Depends(session), admin_session: str | None = Cookie(None)
):
    response.headers["Cache-Control"] = "no-store"
    row = db.get(Administrator, 1)
    return dict(configured=bool(row), authenticated=active(row, admin_session))


@router.post("/login", dependencies=[Depends(origin_guard)])
def login(body: Credentials, response: Response, db=Depends(session)):
    with login_lock:
        row = db.get(Administrator, 1)
        if not row:
            raise HTTPException(409, "Najpierw skonfiguruj konto administratora.")
        data = row.data
        if data.get("blocked", 0) > time():
            raise HTTPException(429, "Zbyt wiele prób. Odczekaj minutę.")
        password = body.password.get_secret_value()
        if (
            len(password) > 256
            or not hmac.compare_digest(derive(password, data["salt"]), data["digest"])
            or body.username != "admin"
        ):
            attempts = data.get("attempts", 0) + 1
            row.data = data | dict(
                attempts=attempts % 5, blocked=time() + 60 if attempts >= 5 else 0
            )
            db.commit()
            raise HTTPException(401, "Nieprawidłowy login lub hasło.")
        token = secrets.token_urlsafe(32)
        row.data = data | dict(
            session=token_hash(token), expires=int(time()) + TTL, attempts=0, blocked=0
        )
        db.commit()
        response.set_cookie(
            "admin_session", token, max_age=TTL, secure=True, httponly=True, samesite="strict"
        )
        return {"authenticated": True}


@router.post("/logout", dependencies=[Depends(origin_guard)])
def logout(
    response: Response, db=Depends(session), admin_session: str | None = Cookie(None)
):
    row = db.get(Administrator, 1)
    if active(row, admin_session):
        row.data = row.data | dict(session="", expires=0)
        db.commit()
    response.delete_cookie("admin_session")
    return {"authenticated": False}


def reset():
    Base.metadata.create_all(engine)
    print("Baza:", engine.url.render_as_string(hide_password=True))
    password = getpass("Nowe hasło administratora (minimum 12 znaków): ")
    if password != getpass("Powtórz hasło: "):
        raise SystemExit("Hasła nie są identyczne. Nic nie zmieniono.")
    try:
        data = account(password)
    except ValueError as exc:
        raise SystemExit(str(exc))
    with Session(engine) as db:
        db.merge(Administrator(id=1, data=data))
        db.commit()
    print("Zmieniono hasło konta admin i zakończono poprzednią sesję.")


if __name__ == "__main__":
    reset()
