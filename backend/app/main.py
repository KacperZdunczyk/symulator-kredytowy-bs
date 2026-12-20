from contextlib import asynccontextmanager
from datetime import UTC, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, HTTPException, Query, UploadFile
from fastapi import Request as HTTPRequest
from fastapi.encoders import jsonable_encoder
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError

from .auth import origin_guard, protected, router
from .db import Base, Customer, Offer, Settings, Simulation, Variant, engine, session
from .domain import annual_rates, area_check, evaluate, schedule, validate_access
from .imports import FIELD_ERRORS, describe, import_rows
from .rates import nbp_quote, quotes
from .schemas import (
    BUSINESS,
    COUNTIES,
    REGIONS,
    Client,
    Policy,
    Product,
    Request,
    normalize_budget,
)


@asynccontextmanager
async def lifespan(app):
    Base.metadata.create_all(engine)
    yield


app = FastAPI(title="Kredyt • symulator", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)


@app.exception_handler(RequestValidationError)
async def validation(request, exc):
    if request.url.path.removeprefix('/api').startswith(("/clients", "/simulations/clients")):
        return JSONResponse({"detail": describe(exc)}, 422)
    if request.url.path.removeprefix('/api').startswith(
        ("/products", "/simulations/evaluate", "/admin/settings")
    ):
        messages = []
        for item in exc.errors():
            key = item["loc"][-1]
            message = item["msg"].removeprefix("Value error, ")
            if item["type"] != "value_error":
                message = {
                    "limit_pct": "Wpisz procent obciążenia większy od 0 i nie większy niż 100.",
                    "min_surplus": "Podaj dodatnią nadwyżkę z dokładnością do grosza.",
                    "max_age": "Wpisz wiek od 18 do 120 lat.",
                    "term_months": "Podaj okres od 1 do 1200 miesięcy.",
                    "target_payment": "Podaj dodatnią ratę z dokładnością do grosza.",
                    "purchase_price": "Sprawdź cenę zakupu.",
                    "requested_amount": "Podaj dodatnią kwotę kredytu z dokładnością do grosza.",
                }.get(key, FIELD_ERRORS.get(key, message))
            messages.append(message)
        return JSONResponse({"detail": " • ".join(messages)}, 422)
    return await request_validation_exception_handler(request, exc)


@app.exception_handler(IntegrityError)
async def conflict(request, exc):
    if request.url.path.removeprefix('/api').startswith(("/clients", "/simulations/clients")):
        return JSONResponse(
            {"detail": "Klient o tym numerze PESEL lub NIP już istnieje w kartotece."},
            409,
        )
    return JSONResponse({"detail": "Konflikt zapisu. Sprawdź unikalność danych."}, 409)


def find(db, table, id):
    record = db.get(table, id)
    if not record:
        raise HTTPException(404, "Nie znaleziono rekordu")
    return record


def label(data):
    return data.get("company_name") or (data["first_name"] + " " + data["last_name"])


def business_day():
    return datetime.now(ZoneInfo("Europe/Warsaw")).date()


def view(record):
    data = dict(id=record.id, **record.data)
    if isinstance(record, Customer):
        data = normalize_budget(data)
        data.setdefault("living_costs", "0")
        data.setdefault("credit_limits", "0")
        data.setdefault(
            "home_region", COUNTIES.get(data.pop("home_county", None), {}).get("region")
        )
        data.pop("work_county", None)
        data["missing_credit_data"] = (
            data.get("monthly_obligations") is None
            or data.get("annual_income" if data.get("farmer") else "monthly_income")
            is None
        )
        data["label"] = label(data)
    if isinstance(record, Offer):
        if data.get("fixed_pct") is not None:
            data["member_fixed_pct"] = str(
                annual_rates(Product(**record.data), member=True)["nominal_pct"]
            )
        data["availability"] = Product(**record.data).availability(business_day())
        data["audience"] = (
            "COMPANY" if data["product_category"] in BUSINESS else "PERSON"
        )
        if (
            data["product_category"] == "MORTGAGE"
            and data.get("min_down_payment_pct") is None
        ):
            data["min_down_payment_pct"] = str(
                Product(**record.data).min_down_payment_pct
            )
        data["ratio_type"] = (
            "DSTI" if data.get("product_category") == "MORTGAGE" else "DTI"
        )
    return data


def searchable(column):
    # SQLite lower() folds ASCII only. Normalize Polish names on both sides.
    for source, target in zip("ąćęłńóśźżĄĆĘŁŃÓŚŹŻ", "acelnoszzacelnoszz"):
        column = func.replace(column, source, target)
    return func.lower(column)


class IdentityQuery(BaseModel):
    exclude_id: int | None = Field(default=None, gt=0)
    pesel: str | None = Field(default=None, pattern=r"^[0-9]{11}$")
    nip: str | None = Field(default=None, pattern=r"^[0-9]{10}$")


def identity_matches(db, identity, exclude_id=None):
    criteria = [
        Customer.data[key].as_string() == getattr(identity, key)
        for key in ("pesel", "nip")
        if getattr(identity, key)
    ]
    if not criteria:
        return []
    stmt = select(Customer).where(or_(*criteria))
    if exclude_id is not None:
        stmt = stmt.where(Customer.id != exclude_id)
    return db.scalars(stmt.order_by(Customer.id)).all()


@app.post("/clients/lookup", dependencies=protected)
@app.post("/simulations/clients/lookup", dependencies=[Depends(origin_guard)])
def lookup(identity: IdentityQuery, db=Depends(session)):
    return [
        dict(
            id=row.id,
            label=label(row.data),
            matched=[
                key.upper()
                for key in ("pesel", "nip")
                if getattr(identity, key)
                and row.data.get(key) == getattr(identity, key)
            ],
        )
        for row in identity_matches(db, identity, identity.exclude_id)
    ]


@app.get("/regions")
def regions():
    return REGIONS


def client_view(db, record):
    data = view(record)
    if isinstance(record, Customer):
        client = Client(**{k: v for k, v in data.items() if k in Client.model_fields})
        data.update(area_check(client, settings(db)))
        data.setdefault("member", False)
    return data


def catalog(path, table, schema, key):
    def save(db, body, record):
        if table == Customer and identity_matches(db, body, record.id):
            raise HTTPException(
                409, "Klient o tym numerze PESEL lub NIP już istnieje w kartotece."
            )
        record.key = getattr(body, key)
        record.data = body.model_dump(mode="json")
        db.add(record)
        db.flush()
        result = client_view(db, record)
        db.commit()
        return result

    @app.get(path, dependencies=protected)
    @app.get("/simulations" + path)
    def listing(
        request: HTTPRequest,
        page: int = Query(1, ge=1),
        q: str = "",
        db=Depends(session),
    ):
        stmt = select(table)
        if table == Customer:
            if q:
                import re

                if re.fullmatch(r"[0-9 -]+", q):
                    q = re.sub(r"[ -]", "", q)
                q = q.lower().translate(str.maketrans("ąćęłńóśźż", "acelnoszz"))
                for word in q.split()[:5]:
                    stmt = stmt.where(
                        or_(
                            table.key.contains(word, autoescape=True),
                            table.data["pesel"]
                            .as_string()
                            .contains(word, autoescape=True),
                            *[
                                searchable(table.data[k].as_string()).contains(
                                    word, autoescape=True
                                )
                                for k in ("first_name", "last_name", "company_name")
                            ],
                        )
                    )
            stmt = stmt.offset((page - 1) * 25).limit(25)
        rows = [view(r) for r in db.scalars(stmt.order_by(table.id.desc()))]
        if table == Offer and request.url.path.removeprefix('/api').startswith("/simulations/"):
            return [r for r in rows if r["availability"] == "ACTIVE"]
        return rows

    @app.post(path, status_code=201, dependencies=protected)
    def create(body: schema, db=Depends(session)):
        return save(db, body, table())

    @app.post(path + "/import-csv", dependencies=protected)
    def upload(
        file: UploadFile,
        preview: bool = False,
        db=Depends(session),
    ):
        return import_rows(db, table, schema, key, file.file.read(50_000_001), preview)

    @app.get(path + "/{id}", dependencies=protected)
    def detail(id: int, db=Depends(session)):
        return client_view(db, find(db, table, id))

    @app.put(path + "/{id}", dependencies=protected)
    def update(id: int, body: schema, db=Depends(session)):
        return save(db, body, find(db, table, id))

    if table == Customer:
        app.add_api_route(
            "/simulations/clients",
            create,
            methods=["POST"],
            status_code=201,
            dependencies=[Depends(origin_guard)],
            name="advisor_create",
        )
        for method, handler in [("GET", detail), ("PUT", update)]:
            app.add_api_route(
                "/simulations/clients/{id}",
                handler,
                methods=[method],
                dependencies=[Depends(origin_guard)],
                name="advisor_" + handler.__name__,
            )

    @app.delete(path + "/{id}", status_code=204, dependencies=protected)
    def remove(id: int, db=Depends(session)):
        db.delete(find(db, table, id))
        db.commit()


catalog("/clients", Customer, Client, "identifier")
catalog("/products", Offer, Product, "name")


@app.get("/admin/settings", dependencies=protected)
def settings(db=Depends(session)) -> Policy:
    row = db.get(Settings, 1)
    return (
        Policy(
            **{
                k: v
                for k, v in row.data.items()
                if k in Policy.model_fields or k == "counties"
            }
        )
        if row
        else Policy()
    )


@app.put("/admin/settings", dependencies=protected)
def configure(body: Policy, db=Depends(session)) -> Policy:
    db.merge(Settings(id=1, data=body.model_dump(mode="json")))
    db.commit()
    return body


@app.get("/nbp")
def reference_rate():
    try:
        return jsonable_encoder(nbp_quote(), custom_encoder={Decimal: str})
    except (OSError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(
            503,
            "Nie udało się pobrać stopy referencyjnej NBP. Spróbuj ponownie później.",
        ) from exc


@app.get("/wibor")
def rates():
    try:
        return jsonable_encoder(quotes(), custom_encoder={Decimal: str})
    except (OSError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(
            503, "Brak aktualnej tabeli WIBOR. Spróbuj ponownie później."
        ) from exc


@app.get("/product-rates")
def product_rates(
    product_id: int | None = None, client_id: int | None = None, db=Depends(session)
):
    member = bool(client_id and find(db, Customer, client_id).data.get("member"))
    records = (
        [find(db, Offer, product_id)]
        if product_id is not None
        else db.scalars(select(Offer))
    )
    sources = {}
    result = {}
    for record in records:
        if record.data.get("rate_type") == "FIXED":
            continue
        product = Product(**record.data)
        provider = reference_rate if product.tenor == "NBP" else rates
        if provider not in sources:
            try:
                sources[provider] = provider()
            except HTTPException as exc:
                sources[provider] = {"error": exc.detail}
        quote = sources[provider]
        if "error" in quote:
            result[record.id] = quote
            continue
        base = Decimal(quote["values"][product.tenor])
        result[record.id] = dict(
            day=quote["day"],
            source=quote["source"],
            base_pct=base,
            **annual_rates(product, base, member),
        )
    return jsonable_encoder(result, custom_encoder={Decimal: str})


@app.post("/simulations/evaluate")
def simulate(body: Request, db=Depends(session)):
    if body.case_id is not None:
        root = find(db, Simulation, body.case_id)
        mapping = db.get(Variant, root.id)
        if (
            not mapping
            or mapping.case_id != root.id
            or root.data["snapshot"]["request"]["client_id"] != body.client_id
        ):
            raise HTTPException(409, "Nie można dopisać wariantu do tego wniosku.")
    client = view(find(db, Customer, body.client_id))
    changes = (
        body.overrides.model_dump(exclude_unset=True, exclude_none=True)
        if body.overrides
        else {}
    )
    if ("annual_income" in changes and not client.get("farmer")) or (
        "monthly_income" in changes and client.get("farmer")
    ):
        raise HTTPException(422, "Sprawdź okres, za który podano dochód.")
    c = Client(
        **({k: v for k, v in client.items() if k in Client.model_fields} | changes)
    )
    p = Product(**find(db, Offer, body.product_id).data)
    if p.availability(business_day()) != "ACTIVE":
        raise HTTPException(
            422, "Produkt jest poza okresem dostępności. Wybierz inną ofertę."
        )
    policy = settings(db)
    try:
        validate_access(c, p, policy)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    quote = None
    if body.rate_type == "VARIABLE" and p.tenor:
        quote = reference_rate() if p.tenor == "NBP" else rates()
    try:
        base = Decimal(quote["values"][p.tenor]) if quote and p.tenor else None
        result = jsonable_encoder(
            evaluate(c, p, policy, body, base), custom_encoder={Decimal: str}
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    snapshot = dict(
        version=8,
        quote=quote,
        client_name=c.label,
        applicant_type="FARMER"
        if c.farmer
        else "JDG"
        if c.pesel and c.nip
        else "COMPANY"
        if c.nip
        else "PERSON",
        policy=policy.model_dump(mode="json"),
        request=body.model_dump(mode="json", exclude_unset=False),
        client=c.model_dump(
            mode="json",
            exclude={"first_name", "last_name", "pesel", "nip", "company_name"},
        ),
        product=p.model_dump(mode="json"),
    )
    if body.overrides:
        snapshot["request"]["overrides"] = body.overrides.model_dump(
            mode="json", exclude_unset=True
        )
    row = Simulation(
        data=dict(
            **result,
            snapshot=snapshot,
            created_at=datetime.now(UTC).isoformat(),
        )
    )
    db.add(row)
    db.flush()
    case_id = body.case_id or row.id
    db.add(Variant(simulation_id=row.id, case_id=case_id))
    db.flush()
    response = view(row)
    response["case_id"] = case_id
    response["variant_number"] = db.scalar(
        select(func.count())
        .select_from(Variant)
        .where(Variant.case_id == case_id, Variant.simulation_id <= row.id)
    )
    db.commit()
    return response


@app.get("/simulations")
def history(page: int = Query(1, ge=1), db=Depends(session), q: str = ""):
    key = func.coalesce(Variant.case_id, Simulation.id)
    words = q.lower().translate(str.maketrans("ąćęłńóśźż", "acelnoszz")).split()
    if len(words) > 12 or len(q) > 150:
        raise HTTPException(422, "Skróć zapytanie do 12 słów i 150 znaków.")
    groups = (
        select(
            key.label("case_id"),
            func.max(Simulation.id).label("latest"),
            func.count().label("size"),
            func.count(Variant.simulation_id).label("mapped"),
        )
        .outerjoin(Variant, Variant.simulation_id == Simulation.id)
        .group_by(key)
    )
    if words:
        # Find whole cases, even when the client's name changed between variants.
        snap = Simulation.data["snapshot"]
        current = func.coalesce(
            Customer.data["company_name"].as_string(),
            Customer.data["first_name"].as_string()
            + " "
            + Customer.data["last_name"].as_string(),
            "Klient archiwalny",
        )
        name = searchable(func.coalesce(snap["client_name"].as_string(), current))
        matches = (
            select(key)
            .select_from(Simulation)
            .outerjoin(Variant, Variant.simulation_id == Simulation.id)
            .outerjoin(
                Customer, Customer.id == snap["request"]["client_id"].as_integer()
            )
            .where(*(name.contains(word, autoescape=True) for word in words))
        )
        groups = groups.where(key.in_(matches))
    groups = groups.subquery()
    records = db.execute(
        select(Simulation, groups.c.case_id, groups.c.size, groups.c.mapped)
        .join(groups, groups.c.latest == Simulation.id)
        .order_by(groups.c.latest.desc())
        .offset((page - 1) * 25)
        .limit(25)
    ).all()
    # Fetch only ordered decisions for the visible cases, without loading snapshots.
    statuses = {case_id: [] for _, case_id, _, mapped in records if mapped}
    if statuses:
        decisions = (
            select(Variant.case_id, Simulation.data["status"].as_string())
            .join(Simulation, Simulation.id == Variant.simulation_id)
            .where(Variant.case_id.in_(statuses))
            .order_by(Variant.case_id, Variant.simulation_id)
        )
        for case_id, status in db.execute(decisions):
            statuses[case_id].append(status)
    items = []
    for record, case_id, size, mapped in records:
        item = view(record)
        snap = item["snapshot"]
        if "client_name" not in snap:
            row = db.get(Customer, snap["request"]["client_id"])
            snap["client_name"] = label(row.data) if row else "Klient archiwalny"
        items.append(
            dict(
                item,
                case_id=case_id,
                variant_count=size,
                archived=not mapped,
                variant_statuses=statuses.get(case_id, [item["status"]]),
            )
        )
    return dict(
        items=items,
        total=db.scalar(select(func.count()).select_from(groups)),
        page=page,
    )


@app.get("/simulations/{id}/variants")
def variants(id: int, page: int = Query(1, ge=1), db=Depends(session)):
    root = find(db, Simulation, id)
    mapping = db.get(Variant, id)
    if not mapping:
        return dict(
            total=1, items=[dict(view(root), variant_number=1)] if page == 1 else []
        )
    offset = (page - 1) * 25
    stmt = (
        select(Simulation)
        .join(Variant, Variant.simulation_id == Simulation.id)
        .where(Variant.case_id == mapping.case_id)
    )
    rows = db.scalars(stmt.order_by(Simulation.id).offset(offset).limit(25))
    return dict(
        total=db.scalar(
            select(func.count())
            .select_from(Variant)
            .where(Variant.case_id == mapping.case_id)
        ),
        items=[
            dict(view(row), variant_number=i) for i, row in enumerate(rows, offset + 1)
        ],
    )


class LegacyGroup(BaseModel):
    ids: list[int] = Field(min_length=2, max_length=25)


@app.post("/simulations/group", dependencies=[Depends(origin_guard)])
def group_archived(body: LegacyGroup, db=Depends(session)):
    ids = sorted(set(body.ids))
    if len(ids) != len(body.ids) or db.scalar(
        select(Variant.simulation_id).where(Variant.simulation_id.in_(ids))
    ):
        raise HTTPException(409, "Wybierz osobne, wcześniej niegrupowane wyniki.")
    rows = [find(db, Simulation, i) for i in ids]
    clients = {
        (
            r.data["snapshot"]["request"]["client_id"],
            r.data["snapshot"].get("client_name"),
        )
        for r in rows
    }
    if len(clients) != 1:
        raise HTTPException(422, "Warianty muszą dotyczyć tego samego klienta.")
    db.add_all([Variant(simulation_id=i, case_id=ids[0]) for i in ids])
    db.commit()
    return dict(case_id=ids[0])


@app.get("/simulations/{id}")
def history_item(id: int, db=Depends(session)):
    return view(find(db, Simulation, id))


@app.get("/simulations/{id}/schedule")
def amortization(id: int, db=Depends(session)):
    record = find(db, Simulation, id).data
    snap = record["snapshot"]
    if not record.get("payment_count"):
        raise HTTPException(422, "Brak harmonogramu dla tego wyniku.")
    rows = schedule(
        Decimal(record["amount"]),
        Request(**snap["request"]),
        Policy(**snap["policy"]),
        Decimal(record["nominal_pct"]),
        version=snap.get("version", 5),
    )
    return jsonable_encoder(rows, custom_encoder={Decimal: str})
